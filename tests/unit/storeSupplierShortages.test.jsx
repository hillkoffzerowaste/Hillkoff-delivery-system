import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestIdTracker, formatQty, shortageDays, shortageState, summarizeSupplierShortageRows, validateSupplierShortage } from "../../lib/storeSupplierShortages.js";
import { buildWarehouseDashboard } from "../../lib/storeWarehouseDashboard.js";
import { StoreSupplierShortagePanel } from "../../app/components/store/StoreSupplierShortagePanel.jsx";

const state = vi.hoisted(() => ({ db: null, role: "store" }));
vi.mock("../../lib/workflowAuth", () => ({
  requireProfile: async (_req, roles) => {
    if (!roles.includes(state.role)) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return { profile: { uid: `${state.role}-1`, role: state.role, name: "สโตร์หนึ่ง" }, db: state.db };
  },
  errorResponse: (error) => Response.json({ ok: false, error: error.message }, { status: error.status || 500 })
}));

const today = "2026-12-02";
const settings = { branches: [{ code: "CP", name: "สาขาช้างเผือก", active: true }, { code: "HQ", name: "สาขาสำนักงานใหญ่", active: true }, { code: "PP", name: "สาขาป่าแพ่ง", active: true }] };
const record = { shortageDate: "2026-11-20", branchCode: "CP", sku: "sy-01", productName: "ไซรัปคาราเมล", qty: "24", unit: "ขวด", supplier: "Molle", prNumber: "PR-001", prDate: "2026-11-21", poNumber: "PO-001", poDate: "2026-11-22", expectedDate: "2026-12-10", receivedDate: "", reason: "Supplier ผลิตไม่ทัน", note: "" };
const check = (patch, opts = {}) => validateSupplierShortage({ ...record, ...patch }, { settings, today, ...opts });

describe("validateSupplierShortage", () => {
  it("accepts a full record and normalizes it", () => {
    const result = check({});
    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({ sku: "SY-01", qty: 24, branchCode: "CP", branchName: "สาขาช้างเผือก", receivedDate: "" });
  });

  it("accepts a record with only the required fields", () => {
    const result = validateSupplierShortage({ shortageDate: today, branchCode: "HQ", productName: "กาแฟ", supplier: "ABC", reason: "ขาดตลาด" }, { settings, today });
    expect(result.ok).toBe(true);
    expect(result.value).toMatchObject({ qty: null, sku: "", prNumber: "", prDate: "", poDate: "", expectedDate: "" });
  });

  it.each([
    ["วันที่เริ่มขาด", { shortageDate: "" }],
    ["ชื่อสินค้า", { productName: "  " }],
    ["Supplier", { supplier: "" }],
    ["หมายเหตุที่ขาด", { reason: "" }]
  ])("requires %s", (label, patch) => {
    const result = check(patch);
    expect(result.ok).toBe(false);
    expect(result.status).toBe(400);
    expect(result.error).toContain(label);
  });

  it("requires a main branch", () => {
    expect(check({ branchCode: "" }).ok).toBe(false);
    expect(check({ branchCode: "PP" }).error).toContain("สาขาหลัก");
    // An edit may keep a branch that is no longer one of the main three.
    expect(check({ branchCode: "PP" }, { keep: { branchCode: "PP" } }).ok).toBe(true);
  });

  it("rejects future and malformed dates but allows a future expected date", () => {
    expect(check({ shortageDate: "2026-12-03" }).error).toContain("ไม่เกินวันนี้");
    expect(check({ prDate: "2026-12-03", poDate: "" }).ok).toBe(false);
    expect(check({ poDate: "2026-12-03" }).ok).toBe(false);
    expect(check({ receivedDate: "2026-12-03" }).ok).toBe(false);
    expect(check({ shortageDate: "2026-02-30" }).ok).toBe(false);
    expect(check({ expectedDate: "2027-03-01" }).ok).toBe(true);
    expect(check({ shortageDate: today, prDate: today, poDate: today, receivedDate: today }).ok).toBe(true);
  });

  it("keeps the PR → PO and shortage → received date order", () => {
    expect(check({ prDate: "2026-11-25", poDate: "2026-11-24" }).error).toContain("PO");
    expect(check({ prDate: "2026-11-25", poDate: "2026-11-25" }).ok).toBe(true);
    expect(check({ poDate: "2026-11-01", prDate: "" }).ok).toBe(true);
    expect(check({ receivedDate: "2026-11-19" }).error).toContain("ไม่ก่อนวันที่เริ่มขาด");
    expect(check({ receivedDate: "2026-11-20" }).ok).toBe(true);
  });

  it("validates the quantity", () => {
    expect(check({ qty: "0" }).ok).toBe(false);
    expect(check({ qty: -2 }).ok).toBe(false);
    expect(check({ qty: "abc" }).ok).toBe(false);
    expect(check({ qty: 1e8 }).ok).toBe(false);
    expect(check({ qty: {} }).ok).toBe(false);
    expect(check({ qty: "" }).value.qty).toBeNull();
    expect(check({ qty: "1,250.5" }).value.qty).toBe(1250.5);
  });

  it("rejects over-long text and non-string types", () => {
    expect(check({ productName: "ก".repeat(201) }).ok).toBe(false);
    expect(check({ reason: "ก".repeat(1001) }).ok).toBe(false);
    expect(check({ supplier: "ก".repeat(161) }).ok).toBe(false);
    expect(check({ prNumber: "1".repeat(61) }).ok).toBe(false);
    expect(check({ productName: "ก".repeat(200) }).ok).toBe(true);
    expect(check({ productName: 123 }).ok).toBe(false);
    expect(check({ reason: ["x"] }).ok).toBe(false);
    expect(check({ shortageDate: 20261101 }).ok).toBe(false);
    expect(validateSupplierShortage("x", { settings, today }).ok).toBe(false);
    expect(validateSupplierShortage(null, { settings, today }).ok).toBe(false);
  });

  it("rejects dates older than two years unless the stored value is kept", () => {
    expect(check({ shortageDate: "2016-11-20", prDate: "", poDate: "" }).error).toContain("2 ปี");
    expect(check({ prDate: "2020-01-01", poDate: "" }).ok).toBe(false);
    expect(check({ poDate: "2020-01-01", prDate: "" }).ok).toBe(false);
    expect(check({ shortageDate: "2024-12-02", prDate: "", poDate: "" }).ok).toBe(true);
    expect(check({ shortageDate: "2024-12-01", prDate: "", poDate: "" }).ok).toBe(false);
    expect(check({ shortageDate: "2024-01-01", prDate: "", poDate: "" }, { keep: { shortageDate: "2024-01-01" } }).ok).toBe(true);
  });

  it("rejects server-only and unknown fields", () => {
    ["createdAt", "updatedAt", "createdBy", "createdByUid", "updatedBy", "deletedAt", "history", "id", "extra"].forEach((key) => {
      expect(check({ [key]: "x" }).ok).toBe(false);
    });
  });
});

describe("request id tracker and quantity text", () => {
  it("reuses the id while the form is unchanged and issues a new one after any change", () => {
    let n = 0;
    const tracker = createRequestIdTracker(() => `req-${++n}`);
    expect(tracker.get()).toBe("req-1");
    expect(tracker.get()).toBe("req-1");
    tracker.clear();
    expect(tracker.get()).toBe("req-2");
  });

  it("shows up to two decimals without trailing zeros", () => {
    expect(formatQty(0.25)).toBe("0.25");
    expect(formatQty("24")).toBe("24");
    expect(formatQty(1250.5)).toBe("1,250.5");
    expect(formatQty(null)).toBe("—");
  });
});

describe("shortageDays / shortageState", () => {
  it("counts exclusive day difference (1 Dec to 3 Dec = 2 days)", () => {
    expect(shortageDays({ shortageDate: "2026-12-01", receivedDate: "2026-12-03" }, today)).toBe(2);
    expect(shortageDays({ shortageDate: "2026-12-01" }, "2026-12-03")).toBe(2);
  });

  it("counts to today while still short and stops at the received date", () => {
    expect(shortageDays({ shortageDate: "2026-11-22", receivedDate: "" }, today)).toBe(10);
    expect(shortageDays({ shortageDate: "2026-11-22", receivedDate: "2026-11-25" }, today)).toBe(3);
  });

  it("handles same-day, month/year boundaries and bad input", () => {
    expect(shortageDays({ shortageDate: today }, today)).toBe(0);
    expect(shortageDays({ shortageDate: "2026-12-02", receivedDate: "2026-12-02" }, today)).toBe(0);
    expect(shortageDays({ shortageDate: "2025-12-31", receivedDate: "2026-01-02" }, today)).toBe(2);
    expect(shortageDays({ shortageDate: "2026-12-05" }, today)).toBe(0);
    expect(shortageDays({ shortageDate: "" }, today)).toBeNull();
    expect(shortageDays({ shortageDate: "bad" }, today)).toBeNull();
    expect(shortageDays(null, today)).toBeNull();
  });

  it("classifies short, overdue and received", () => {
    expect(shortageState({ shortageDate: "2026-11-20" }, today)).toBe("short");
    expect(shortageState({ shortageDate: "2026-11-20", expectedDate: "2026-12-10" }, today)).toBe("short");
    expect(shortageState({ shortageDate: "2026-11-20", expectedDate: today }, today)).toBe("short");
    expect(shortageState({ shortageDate: "2026-11-20", expectedDate: "2026-12-01" }, today)).toBe("overdue");
    expect(shortageState({ shortageDate: "2026-11-20", expectedDate: "2026-12-01", receivedDate: "2026-12-02" }, today)).toBe("received");
  });
});

// In-memory Firestore with transactions, enough for the supplier shortage route.
function createDb(seed = {}) {
  const data = new Map(Object.entries(seed).flatMap(([col, docs]) => Object.entries(docs).map(([id, doc]) => [`${col}/${id}`, structuredClone(doc)])));
  const docRef = (col, id) => ({ id, path: `${col}/${id}`, async get() { const v = data.get(`${col}/${id}`); return { exists: Boolean(v), id, data: () => structuredClone(v) }; } });
  return {
    data,
    collection(col) {
      const filters = [];
      const q = {
        doc: (id) => docRef(col, id),
        where(field, op, value) { filters.push([field, op, value]); return q; },
        orderBy() { return q; },
        limit(n) { q.max = n; return q; },
        async get() {
          const docs = [...data.entries()].filter(([key]) => key.startsWith(`${col}/`)).map(([key, v]) => ({ id: key.slice(col.length + 1), v }))
            .filter(({ v }) => filters.every(([f, op, val]) => (op === ">=" ? v[f] >= val : op === "<=" ? v[f] <= val : op === "==" ? v[f] === val : false)))
            .slice(0, q.max).map(({ id, v }) => ({ id, data: () => structuredClone(v) }));
          return { docs };
        }
      };
      return q;
    },
    async runTransaction(fn) {
      const writes = [];
      const result = await fn({
        get: (ref) => ref.get(),
        set: (ref, doc) => writes.push(() => data.set(ref.path, structuredClone(doc))),
        update: (ref, patch) => writes.push(() => data.set(ref.path, { ...data.get(ref.path), ...structuredClone(patch) }))
      });
      writes.forEach((w) => w());
      return result;
    }
  };
}

const req = (url, method = "GET", body) => new Request(`http://localhost${url}`, { method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
const URL_BASE = "/api/store/supplier-shortages";
const rid = "req-abcdef123456";

describe("supplier shortages route", () => {
  beforeEach(() => {
    state.role = "store";
    state.db = createDb({ store_settings: { default: { branches: settings.branches.map((b) => ({ ...b, type: "สาขา" })) } } });
  });

  it("only lets store write and store/admin read", async () => {
    const route = await import("../../app/api/store/supplier-shortages/route.js");
    state.role = "admin";
    expect((await route.GET(req(`${URL_BASE}?from=2026-11-01&to=2026-11-30`))).status).toBe(200);
    expect((await route.POST(req(URL_BASE, "POST", { requestId: rid, record }))).status).toBe(403);
    expect((await route.PATCH(req(URL_BASE, "PATCH", { id: rid, baseUpdatedAt: "", record }))).status).toBe(403);
    expect((await route.DELETE(req(URL_BASE, "DELETE", { id: rid, reason: "x" }))).status).toBe(403);
    state.role = "driver";
    expect((await route.GET(req(URL_BASE))).status).toBe(403);
  });

  it("creates idempotently, lists open rows outside the range, edits with a conflict check and soft-deletes", async () => {
    const route = await import("../../app/api/store/supplier-shortages/route.js");
    const created = await route.POST(req(URL_BASE, "POST", { requestId: rid, record }));
    expect(created.status).toBe(200);
    const saved = (await created.json()).data;
    expect(saved).toMatchObject({ id: rid, productName: "ไซรัปคาราเมล", sku: "SY-01", createdBy: "สโตร์หนึ่ง", createdByUid: "store-1", deletedAt: "", historyCount: 1 });
    expect(saved.createdAt).toBeTruthy();
    expect(saved).not.toHaveProperty("history");

    // A retry with the same request id returns the stored record without a second document.
    const retry = await (await route.POST(req(URL_BASE, "POST", { requestId: rid, record: { ...record, productName: "อื่น" } }))).json();
    expect(retry.data.productName).toBe("ไซรัปคาราเมล");
    expect([...state.db.data.keys()].filter((k) => k.startsWith("store_supplier_shortages/"))).toHaveLength(1);

    // Open record shows even when its shortageDate is before the range; a received one only inside it.
    const old = await route.POST(req(URL_BASE, "POST", { requestId: "req-received-0001", record: { ...record, shortageDate: "2026-10-01", prDate: "", poDate: "", receivedDate: "2026-10-05", productName: "เก่า" } }));
    expect(old.status).toBe(200);
    let json = await (await route.GET(req(`${URL_BASE}?from=2026-12-01&to=2026-12-02`))).json();
    expect(json.data.items.map((r) => r.id)).toEqual([rid]);
    json = await (await route.GET(req(`${URL_BASE}?from=2026-10-01&to=2026-10-31`))).json();
    expect(json.data.items.map((r) => r.productName).sort()).toEqual(["ไซรัปคาราเมล", "เก่า"].sort());

    expect((await route.PATCH(req(URL_BASE, "PATCH", { id: rid, baseUpdatedAt: "stale", record }))).status).toBe(409);
    const edited = await route.PATCH(req(URL_BASE, "PATCH", { id: rid, baseUpdatedAt: saved.updatedAt, record: { ...record, receivedDate: "2026-12-01" } }));
    expect(edited.status).toBe(200);
    const editedRow = (await edited.json()).data;
    expect(editedRow).toMatchObject({ receivedDate: "2026-12-01", updatedBy: "สโตร์หนึ่ง", createdBy: "สโตร์หนึ่ง", historyCount: 2 });
    expect((await route.PATCH(req(URL_BASE, "PATCH", { id: rid, baseUpdatedAt: editedRow.updatedAt, record: { ...record, receivedDate: "2026-11-01" } }))).status).toBe(400);
    expect((await route.PATCH(req(URL_BASE, "PATCH", { id: "__bad__", baseUpdatedAt: "", record }))).status).toBe(404);
    expect((await route.PATCH(req(URL_BASE, "PATCH", { id: "missing-id-1", baseUpdatedAt: "", record }))).status).toBe(404);

    expect((await route.DELETE(req(URL_BASE, "DELETE", { id: rid }))).status).toBe(400);
    expect((await route.DELETE(req(URL_BASE, "DELETE", { id: rid, reason: "คีย์ผิด" }))).status).toBe(200);
    expect((await route.DELETE(req(URL_BASE, "DELETE", { id: rid, reason: "คีย์ผิด" }))).status).toBe(404);
    json = await (await route.GET(req(`${URL_BASE}?from=2026-10-01&to=2026-12-02`))).json();
    expect(json.data.items.map((r) => r.id)).not.toContain(rid);
    expect(state.db.data.get(`store_supplier_shortages/${rid}`).history.map((h) => h.event)).toEqual(["created", "updated", "deleted"]);
    // A deleted request id cannot be replayed to resurrect the record.
    expect((await route.POST(req(URL_BASE, "POST", { requestId: rid, record }))).status).toBe(409);
  });

  it("rejects client-set server fields, bad requests and invalid records", async () => {
    const route = await import("../../app/api/store/supplier-shortages/route.js");
    for (const extra of [{ createdAt: "2000-01-01" }, { createdBy: "ปลอม" }, { deletedAt: "x" }, { updatedByUid: "x" }, { receivedDate: "2026-11-01" }]) {
      expect((await route.POST(req(URL_BASE, "POST", { requestId: rid, record: { ...record, ...extra } }))).status).toBe(400);
    }
    expect((await route.POST(req(URL_BASE, "POST", { requestId: "x", record }))).status).toBe(400);
    expect((await route.POST(req(URL_BASE, "POST", { requestId: rid }))).status).toBe(400);
    expect((await route.POST(req(URL_BASE, "POST", { requestId: rid, record: { ...record, branchCode: "PP" } }))).status).toBe(400);
    expect((await route.POST(new Request(`http://localhost${URL_BASE}`, { method: "POST", body: "not json" }))).status).toBe(400);
    expect([...state.db.data.keys()].filter((k) => k.startsWith("store_supplier_shortages/"))).toHaveLength(0);
    expect((await route.GET(req(`${URL_BASE}?from=2026-01-01&to=2026-12-31`))).status).toBe(400);
  });
});

describe("warehouse dashboard supplier shortages", () => {
  const base = { from: "2026-11-01", to: "2026-11-30", today, branchList: [{ code: "CP", name: "ช้างเผือก" }, { code: "HQ", name: "สำนักงานใหญ่" }] };
  const supplierShortages = [
    { id: "a", branchCode: "CP", productName: "ก", supplier: "S1", shortageDate: "2026-11-02", expectedDate: "2026-11-20", prNumber: "PR1", reason: "ผลิตไม่ทัน" },
    { id: "b", branchCode: "HQ", productName: "ข", supplier: "S2", shortageDate: "2026-11-25", expectedDate: "2026-12-20", reason: "x" },
    { id: "c", branchCode: "CP", productName: "ค", supplier: "S1", shortageDate: "2026-11-10", receivedDate: "2026-11-14", reason: "x" },
    { id: "d", branchCode: "HQ", productName: "ง", supplier: "S1", shortageDate: "2026-10-01", receivedDate: "2026-11-04", reason: "x" },
    { id: "e", branchCode: "HQ", productName: "จ", supplier: "S1", shortageDate: "2026-09-01", receivedDate: "2026-10-04", reason: "x" },
    { id: "f", branchCode: "CP", productName: "ฉ", supplier: "S1", shortageDate: "2026-11-01", reason: "x", deletedAt: "2026-11-02T00:00:00Z" },
    { id: "a", branchCode: "CP", productName: "ก", supplier: "S1", shortageDate: "2026-11-02", reason: "duplicate id" }
  ];

  it("summarizes open, overdue, average days received in range and the longest open item", () => {
    const { supplierShortages: s } = buildWarehouseDashboard({ ...base, supplierShortages });
    expect(s.open).toBe(2);
    expect(s.overdue).toBe(1);
    expect(s.received).toBe(2);
    expect(s.avgDaysReceived).toBe(19);
    expect(s.longestOpen).toMatchObject({ id: "a", days: 30, branchCode: "CP" });
    expect(s.openRows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(s.openRows[0]).toMatchObject({ name: "ก", supplier: "S1", prNumber: "PR1", overdue: true, days: 30 });
    expect(s.openRows[1]).toMatchObject({ overdue: false, days: 7 });
  });

  it("keeps open items of a non-main branch visible and marks branch-less rows store-level", () => {
    const { supplierShortages: s, branches } = buildWarehouseDashboard({ ...base, supplierShortages: [{ id: "p", branchCode: "PP", productName: "ป", supplier: "S", shortageDate: "2026-11-20", reason: "x" }, { id: "n", productName: "น", supplier: "S", shortageDate: "2026-11-21", reason: "x" }], supplierShortagesTruncated: true });
    expect(branches.map((b) => b.code)).toContain("PP");
    expect(s.truncated).toBe(true);
    expect(s.openRows.find((r) => r.id === "n").storeLevel).toBe(true);
    expect(s.openRows.find((r) => r.id === "p").storeLevel).toBe(false);
  });

  it("returns an empty summary and lets the panel recompute KPIs for a branch scope", () => {
    const empty = buildWarehouseDashboard(base).supplierShortages;
    expect(empty).toMatchObject({ open: 0, overdue: 0, received: 0, avgDaysReceived: null, longestOpen: null, openRows: [] });
    const { supplierShortages: s } = buildWarehouseDashboard({ ...base, supplierShortages });
    const hq = summarizeSupplierShortageRows(s.openRows.filter((r) => r.branchCode === "HQ"), s.receivedRows.filter((r) => r.branchCode === "HQ"));
    expect(hq).toMatchObject({ open: 1, overdue: 0, received: 1, avgDaysReceived: 34 });
  });
});

describe("StoreSupplierShortagePanel", () => {
  it("renders the form, live day count, filters and the main branches only", () => {
    const apiFetch = async () => new Response(JSON.stringify({ ok: true, data: { items: [] } }));
    const html = renderToStaticMarkup(<StoreSupplierShortagePanel apiFetch={apiFetch} settings={settings} />);
    ["วันที่เริ่มขาด", "เลขที่ PR", "วันที่แจ้งขอสั่งซื้อ (PR)", "เลขที่ PO", "วันที่ใบสั่งซื้อ (PO)", "กำหนดการสินค้าเข้า", "สินค้าเข้าจริง", "หมายเหตุ / ขาดเนื่องจาก", "ขาด <b>0</b> วัน", "ทุกสถานะ", "ค้นหา"].forEach((text) => expect(html).toContain(text));
    expect(html).toContain("CP สาขาช้างเผือก");
    expect(html).not.toContain("PP สาขาป่าแพ่ง");
  });
});

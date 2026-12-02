import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRequestIdTracker, shortageDays, shortageState, summarizeSupplierShortageRows, validateSupplierShortage } from "../../lib/storeSupplierShortages.js";
import { buildWarehouseDashboard } from "../../lib/storeWarehouseDashboard.js";
import { StoreSupplierShortagePanel, noteOf } from "../../app/components/store/StoreSupplierShortagePanel.jsx";
import StoreCasesPanel, { filterCasesBySource } from "../../app/components/store/StoreCasesPanel.jsx";
import StoreTransferShortage from "../../app/components/store/StoreTransferShortage.jsx";

const state = vi.hoisted(() => ({ db: null, role: "store" }));
vi.mock("../../lib/workflowAuth", () => ({
  requireProfile: async (_req, roles) => {
    if (!roles.includes(state.role)) throw Object.assign(new Error("Forbidden"), { status: 403 });
    return { profile: { uid: `${state.role}-1`, role: state.role, name: "สโตร์หนึ่ง" }, db: state.db };
  },
  errorResponse: (error) => Response.json({ ok: false, error: error.message }, { status: error.status || 500 })
}));

const today = "2026-12-02";
const record = { sku: "sy-01", productName: "ไซรัปคาราเมล", prNumber: "PR-001", prDate: "2026-11-21", poNumber: "PO-001", poDate: "2026-11-22", receivedDate: "", note: "Supplier ผลิตไม่ทัน" };
const check = (patch, opts = {}) => validateSupplierShortage({ ...record, ...patch }, { today, ...opts });

describe("validateSupplierShortage", () => {
  it("accepts a full record and normalizes it", () => {
    const result = check({});
    expect(result.ok).toBe(true);
    expect(result.value).toEqual({ ...record, sku: "SY-01" });
  });

  it("leaves the received date optional but accepts it when valid", () => {
    expect(check({ receivedDate: "" }).ok).toBe(true);
    expect(check({ receivedDate: undefined }).ok).toBe(true);
    expect(check({ receivedDate: "2026-12-01" }).value.receivedDate).toBe("2026-12-01");
  });

  it.each([
    ["รหัสสินค้า", { sku: " " }],
    ["ชื่อสินค้า", { productName: "" }],
    ["เลขเอกสาร PR", { prNumber: "" }],
    ["วันที่ขอสั่งซื้อ", { prDate: "" }],
    ["เลขที่เอกสาร PO", { poNumber: "" }],
    ["วันที่สั่งซื้อสินค้า", { poDate: "" }],
    ["หมายเหตุ", { note: "  " }]
  ])("requires %s", (label, patch) => {
    const result = check(patch);
    expect(result.ok).toBe(false);
    expect(result.status).toBe(400);
    expect(result.error).toContain(label);
    expect(check({ ...patch, [Object.keys(patch)[0]]: undefined }).ok).toBe(false);
  });

  it("rejects future and malformed dates", () => {
    expect(check({ prDate: "2026-12-03", poDate: "2026-12-03" }).error).toContain("ไม่เกินวันนี้");
    expect(check({ poDate: "2026-12-03" }).ok).toBe(false);
    expect(check({ receivedDate: "2026-12-03" }).ok).toBe(false);
    expect(check({ prDate: "2026-02-30" }).ok).toBe(false);
    expect(check({ prDate: 20261101 }).ok).toBe(false);
    expect(check({ prDate: today, poDate: today, receivedDate: today }).ok).toBe(true);
  });

  it("keeps PR date <= PO date <= received date", () => {
    expect(check({ prDate: "2026-11-25", poDate: "2026-11-24" }).error).toContain("ไม่ก่อนวันที่ขอสั่งซื้อ");
    expect(check({ prDate: "2026-11-25", poDate: "2026-11-25" }).ok).toBe(true);
    expect(check({ receivedDate: "2026-11-21" }).error).toContain("ไม่ก่อนวันที่สั่งซื้อสินค้า");
    expect(check({ receivedDate: "2026-11-22" }).ok).toBe(true);
  });

  it("rejects dates older than two years unless the stored value is kept", () => {
    expect(check({ prDate: "2016-11-20", poDate: "2016-11-21" }).error).toContain("2 ปี");
    expect(check({ prDate: "2024-12-02", poDate: "2024-12-02" }).ok).toBe(true);
    expect(check({ prDate: "2024-12-01", poDate: "2024-12-02" }).ok).toBe(false);
    expect(check({ prDate: "2024-01-01", poDate: "2024-01-02" }, { keep: { prDate: "2024-01-01", poDate: "2024-01-02" } }).ok).toBe(true);
  });

  it("rejects over-long text and non-string types", () => {
    expect(check({ productName: "ก".repeat(201) }).ok).toBe(false);
    expect(check({ note: "ก".repeat(1001) }).ok).toBe(false);
    expect(check({ prNumber: "1".repeat(61) }).ok).toBe(false);
    expect(check({ sku: "1".repeat(61) }).ok).toBe(false);
    expect(check({ productName: "ก".repeat(200) }).ok).toBe(true);
    expect(check({ productName: 123 }).ok).toBe(false);
    expect(check({ note: ["x"] }).ok).toBe(false);
    expect(validateSupplierShortage("x", { today }).ok).toBe(false);
    expect(validateSupplierShortage(null, { today }).ok).toBe(false);
  });

  it("tells an old open tab to refresh when it sends legacy keys", () => {
    ["shortageDate", "branchCode", "supplier", "qty", "unit", "expectedDate", "reason"].forEach((key) => {
      expect(check({ [key]: "x" }).error).toBe("หน้านี้เป็นเวอร์ชันเก่า กรุณารีเฟรชหน้าแล้วกรอกใหม่");
    });
    expect(check({ createdAt: "x" }).error).toContain("ไม่รองรับข้อมูล");
  });

  it("rejects server-only fields and fields of the older record shape", () => {
    ["createdAt", "updatedAt", "createdBy", "createdByUid", "updatedBy", "deletedAt", "history", "id", "extra", "shortageDate", "branchCode", "supplier", "qty", "unit", "expectedDate", "reason"].forEach((key) => {
      expect(check({ [key]: "x" }).ok).toBe(false);
    });
  });
});

describe("request id tracker", () => {
  it("reuses the id while the form is unchanged and issues a new one after any change", () => {
    let n = 0;
    const tracker = createRequestIdTracker(() => `req-${++n}`);
    expect(tracker.get()).toBe("req-1");
    expect(tracker.get()).toBe("req-1");
    tracker.clear();
    expect(tracker.get()).toBe("req-2");
  });
});

describe("shortageDays / shortageState", () => {
  it("counts exclusive day difference from the PR date (1 Dec to 3 Dec = 2 days)", () => {
    expect(shortageDays({ prDate: "2026-12-01", receivedDate: "2026-12-03" }, today)).toBe(2);
    expect(shortageDays({ prDate: "2026-12-01" }, "2026-12-03")).toBe(2);
  });

  it("counts to today while still short and stops at the received date", () => {
    expect(shortageDays({ prDate: "2026-11-22", receivedDate: "" }, today)).toBe(10);
    expect(shortageDays({ prDate: "2026-11-22", receivedDate: "2026-11-25" }, today)).toBe(3);
  });

  it("handles same-day, year boundaries and a record without a PR date", () => {
    expect(shortageDays({ prDate: today }, today)).toBe(0);
    expect(shortageDays({ prDate: "2026-12-02", receivedDate: "2026-12-02" }, today)).toBe(0);
    expect(shortageDays({ prDate: "2025-12-31", receivedDate: "2026-01-02" }, today)).toBe(2);
    expect(shortageDays({ prDate: "2026-12-05" }, today)).toBe(0);
    expect(shortageDays({ shortageDate: "2026-11-01" }, today)).toBeNull();
    expect(shortageDays({ prDate: "bad" }, today)).toBeNull();
    expect(shortageDays(null, today)).toBeNull();
  });

  it("is short until a received date exists", () => {
    expect(shortageState({ prDate: "2026-11-20" })).toBe("short");
    expect(shortageState({ prDate: "2026-11-20", receivedDate: "2026-12-02" })).toBe("received");
    expect(shortageState(null)).toBe("short");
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
    state.db = createDb();
  });
  const stored = () => [...state.db.data.keys()].filter((k) => k.startsWith("store_supplier_shortages/"));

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
    expect(saved).toMatchObject({ id: rid, productName: "ไซรัปคาราเมล", sku: "SY-01", createdBy: "สโตร์หนึ่ง", createdByUid: "store-1", deletedAt: "", receivedDate: "", historyCount: 1 });
    expect(saved.createdAt).toBeTruthy();
    expect(saved).not.toHaveProperty("history");

    // A retry with the same request id returns the stored record without a second document.
    const retry = await (await route.POST(req(URL_BASE, "POST", { requestId: rid, record: { ...record, productName: "อื่น" } }))).json();
    expect(retry.data.productName).toBe("ไซรัปคาราเมล");
    expect(stored()).toHaveLength(1);

    // An open record shows even when its PR date is before the range; a received one only inside it.
    const old = await route.POST(req(URL_BASE, "POST", { requestId: "req-received-0001", record: { ...record, prDate: "2026-10-01", poDate: "2026-10-02", receivedDate: "2026-10-05", productName: "เก่า" } }));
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

  it("lists a record saved under the older shape and edits it with only the new fields", async () => {
    const route = await import("../../app/api/store/supplier-shortages/route.js");
    state.db.data.set("store_supplier_shortages/legacy-doc-0001", { shortageDate: "2026-11-10", branchCode: "CP", productName: "เดิม", supplier: "S", qty: 3, reason: "ผลิตไม่ทัน", receivedDate: "", deletedAt: "", createdAt: "2026-11-10T00:00:00.000Z", updatedAt: "2026-11-10T00:00:00.000Z", history: [] });
    const listed = (await (await route.GET(req(`${URL_BASE}?from=2026-12-01&to=2026-12-02`))).json()).data.items;
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ productName: "เดิม", reason: "ผลิตไม่ทัน" });
    expect(noteOf(listed[0])).toBe("ผลิตไม่ทัน");
    expect(shortageDays(listed[0], today)).toBeNull();
    const res = await route.PATCH(req(URL_BASE, "PATCH", { id: "legacy-doc-0001", baseUpdatedAt: listed[0].updatedAt, record: { ...record, productName: "เดิม" } }));
    expect(res.status).toBe(200);
    expect(state.db.data.get("store_supplier_shortages/legacy-doc-0001")).toMatchObject({ prNumber: "PR-001", note: "Supplier ผลิตไม่ทัน" });
  });

  it("lists an already received older-shape record by its shortageDate inside the range only", async () => {
    const route = await import("../../app/api/store/supplier-shortages/route.js");
    state.db.data.set("store_supplier_shortages/legacy-recv-01", { shortageDate: "2026-11-10", productName: "เดิมเข้าแล้ว", reason: "x", receivedDate: "2026-11-15", deletedAt: "", createdAt: "2026-11-10T00:00:00.000Z", updatedAt: "2026-11-15T00:00:00.000Z" });
    const ids = async (q) => (await (await route.GET(req(`${URL_BASE}?${q}`))).json()).data.items.map((r) => r.id);
    expect(await ids("from=2026-11-01&to=2026-11-30")).toEqual(["legacy-recv-01"]);
    expect(await ids("from=2026-12-01&to=2026-12-02")).toEqual([]);
  });

  it("rejects client-set server fields, old-shape fields, bad requests and invalid records", async () => {
    const route = await import("../../app/api/store/supplier-shortages/route.js");
    for (const extra of [{ createdAt: "2000-01-01" }, { createdBy: "ปลอม" }, { deletedAt: "x" }, { updatedByUid: "x" }, { receivedDate: "2026-11-01" }, { supplier: "S" }, { branchCode: "CP" }, { qty: 2 }]) {
      expect((await route.POST(req(URL_BASE, "POST", { requestId: rid, record: { ...record, ...extra } }))).status).toBe(400);
    }
    expect((await route.POST(req(URL_BASE, "POST", { requestId: "x", record }))).status).toBe(400);
    expect((await route.POST(req(URL_BASE, "POST", { requestId: rid }))).status).toBe(400);
    expect((await route.POST(req(URL_BASE, "POST", { requestId: rid, record: { ...record, note: "" } }))).status).toBe(400);
    expect((await route.POST(new Request(`http://localhost${URL_BASE}`, { method: "POST", body: "not json" }))).status).toBe(400);
    expect(stored()).toHaveLength(0);
    expect((await route.GET(req(`${URL_BASE}?from=2026-01-01&to=2026-12-31`))).status).toBe(400);
  });
});

describe("warehouse dashboard stock shortages", () => {
  const base = { from: "2026-11-01", to: "2026-11-30", today, branchList: [{ code: "CP", name: "ช้างเผือก" }, { code: "HQ", name: "สำนักงานใหญ่" }] };
  const row = (id, patch) => ({ id, sku: id.toUpperCase(), productName: `สินค้า ${id}`, prNumber: `PR-${id}`, poNumber: `PO-${id}`, poDate: "2026-11-05", note: "x", receivedDate: "", ...patch });
  const supplierShortages = [
    row("a", { prDate: "2026-11-02" }),
    row("b", { prDate: "2026-11-25" }),
    row("c", { prDate: "2026-11-10", receivedDate: "2026-11-14" }),
    row("d", { prDate: "2026-10-01", receivedDate: "2026-11-04" }),
    row("e", { prDate: "2026-09-01", receivedDate: "2026-10-04" }),
    row("f", { prDate: "2026-11-01", deletedAt: "2026-11-02T00:00:00Z" }),
    row("a", { prDate: "2026-11-02", note: "duplicate id" })
  ];

  it("summarizes open items, average days of items received in range and the longest open item", () => {
    const { supplierShortages: s } = buildWarehouseDashboard({ ...base, supplierShortages });
    expect(s).toMatchObject({ open: 2, received: 2, avgDaysReceived: 19, truncated: false });
    expect(s).not.toHaveProperty("overdue");
    expect(s.longestOpen).toMatchObject({ id: "a", days: 30 });
    expect(s.openRows.map((r) => r.id)).toEqual(["a", "b"]);
    expect(s.openRows[0]).toMatchObject({ sku: "A", name: "สินค้า a", prNumber: "PR-a", poNumber: "PO-a", prDate: "2026-11-02", days: 30, note: "x" });
    expect(s.openRows[1].days).toBe(7);
  });

  it("is store-wide: no branch counting, and branches carry no stock-shortage data", () => {
    const data = buildWarehouseDashboard({ ...base, supplierShortages });
    expect(data.branches.map((b) => b.code)).toEqual(["CP", "HQ"]);
    expect(data.branches.every((b) => !("supplierShortages" in b))).toBe(true);
    expect(JSON.stringify(data.supplierShortages)).not.toContain("branchCode");
  });

  it("shows an older-shape open record with unknown days and its reason as the note", () => {
    const { supplierShortages: s } = buildWarehouseDashboard({ ...base, supplierShortages: [{ id: "old", shortageDate: "2026-11-10", branchCode: "CP", productName: "เดิม", reason: "ผลิตไม่ทัน", receivedDate: "" }], supplierShortagesTruncated: true });
    expect(s.openRows[0]).toMatchObject({ name: "เดิม", note: "ผลิตไม่ทัน", days: null, prNumber: "", sku: "" });
    expect(s.longestOpen).toBeNull();
    expect(s.truncated).toBe(true);
  });

  it("returns an empty summary and recomputes KPIs from rows", () => {
    expect(buildWarehouseDashboard(base).supplierShortages).toMatchObject({ open: 0, received: 0, avgDaysReceived: null, longestOpen: null, openRows: [] });
    expect(summarizeSupplierShortageRows([{ days: 3 }, { days: 9 }], [{ days: 4 }, { days: null }])).toMatchObject({ open: 2, received: 2, avgDaysReceived: 4, longestOpen: { days: 9 } });
  });
});

describe("StoreSupplierShortagePanel", () => {
  const apiFetch = async () => new Response(JSON.stringify({ ok: true, data: { items: [] } }));
  it("renders exactly the requested fields and none of the removed ones", () => {
    const html = renderToStaticMarkup(<StoreSupplierShortagePanel apiFetch={apiFetch} />);
    const order = ["รหัสสินค้า", "ชื่อสินค้า", "เลขเอกสาร PR", "วันที่ขอสั่งซื้อ", "เลขที่เอกสาร PO", "วันที่สั่งซื้อสินค้า", "สินค้าเข้าวันที่", "หมายเหตุ"].map((label) => html.search(new RegExp(`>${label}[^<]*<input`)));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((x, y) => x - y)).toEqual(order);
    ["ทุกสถานะ", "ค้นหา", "จำนวนวันที่ขาด", "ใส่วันที่ขอสั่งซื้อเพื่อดูจำนวนวันที่ขาด"].forEach((text) => expect(html).toContain(text));
    [">Supplier<", "คลัง / สาขา", "จำนวนที่ขาด", "กำหนดการสินค้าเข้า", "เกินกำหนด", "วันที่เริ่มขาด"].forEach((text) => expect(html).not.toContain(text));
    expect(html.match(/<input[^>]* required/g)).toHaveLength(7);
  });
});

describe("transfer shortage report (StoreCasesPanel slices)", () => {
  const items = [{ id: "1", sourceType: "transfer" }, { id: "2", sourceType: "booking" }, { id: "3", sourceType: "online" }, { id: "4", sourceType: "audit" }];
  it("filters cases by source type and keeps all when no filter is given", () => {
    expect(filterCasesBySource(items, ["transfer"]).map((i) => i.id)).toEqual(["1"]);
    expect(filterCasesBySource(items, ["booking", "online", "audit"]).map((i) => i.id)).toEqual(["2", "3", "4"]);
    expect(filterCasesBySource(items, null)).toHaveLength(4);
  });

  it("uses the title for the aria label and heading, and the transfer report is closed until opened", () => {
    const apiFetch = async () => new Response("{}");
    const html = renderToStaticMarkup(<StoreCasesPanel apiFetch={apiFetch} settings={{}} sourceTypes={["transfer"]} title="สินค้าขาดตามใบโอน" />);
    expect(html).toContain('aria-label="สินค้าขาดตามใบโอน"');
    expect(html).toContain("<h2>สินค้าขาดตามใบโอน</h2>");
    const closed = renderToStaticMarkup(<StoreTransferShortage apiFetch={apiFetch} settings={{}} />);
    expect(closed).toContain("<summary>สินค้าขาดตามใบโอน</summary>");
    expect(closed).not.toContain("sc-dashboard");
    expect(closed).not.toContain("<details open");
  });
});

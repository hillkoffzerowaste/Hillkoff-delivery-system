"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Search, Trash2, TriangleAlert } from "lucide-react";
import { bangkokDateKey } from "../../../lib/operationsReporting.js";
import { isValidServiceDate } from "../../../lib/serviceDate.js";
import { addDaysToDateKey, bangkokTimeHHmm, fmt, thaiDateLabel } from "../../../lib/storeFormat.js";
import { documentPrefixes, getActiveBranches, getActiveStoreStaff, lockedNumberPrefix, lockedNumberPrefixes, lockedRequestRefPrefixes, requestRefPrefixes, sampleDocumentNumber } from "../../../lib/storeSettings.js";
import LockedNumberInput, { runningPart } from "./LockedNumberInput.jsx";
import StoreTransferShortage from "./StoreTransferShortage.jsx";
import {
  restoreTransferDraft,
  transferNumberForDate,
  REQUEST_REF_SAMPLE,
  filterTransfers,
  isBlankTransferRow,
  sortTransfersForDisplay,
  summarizeTransfers,
  transferStatus,
  transferPickingSettings,
  validateTransferRow
} from "../../../lib/storeTransfers.js";
import "./StoreTransferPanel.css";

export const TRANSFER_DRAFT_KEY = "store-transfer-draft";
export function transferDateError(serviceDate, reason, today) {
  if (!isValidServiceDate(serviceDate)) return "กรุณาเลือกวันที่ใบโอนให้ถูกต้อง";
  if (serviceDate > today) return "วันที่ใบโอนต้องไม่เป็นวันในอนาคต";
  if (serviceDate < today && !reason.trim()) return "กรุณาระบุเหตุผลในการคีย์ย้อนหลัง";
  return "";
}
const MAX_ROWS = 50;
const NO_BRANCH_TEXT = "ยังไม่มีสาขา · ไปที่ตั้งค่าสโตร์ > สาขา เพื่อเพิ่ม";
const STATUS_LABELS = { complete: "สินค้าครบ", open: "ไม่ครบ · ยังไม่แก้ไข", resolved: "ไม่ครบ · แก้ไขแล้ว" };
const CHIPS = [
  { key: "all", label: "ทั้งหมด" },
  { key: "open", label: "ยังไม่แก้ไข" },
  { key: "resolved", label: "แก้ไขแล้ว" },
  { key: "complete", label: "สินค้าครบ" }
];
// Locked fields that the preview shows without a required star.
const NO_STAR_FIELDS = ["from", "to", "receipt"];

let draftCounter = 0;
const newDraft = () => ({ key: `d${(draftCounter += 1)}`, transferNumber: "", requestRef: "", fromBranchCode: "", toBranchCode: "", fromWarehouseId: "", toWarehouseId: "", itemCount: "", preparerUid: "", receipt: "complete", note: "" });

function fieldMap(settings) {
  const fields = settings?.documents?.transfer?.fields || [];
  return Object.fromEntries(fields.map((item) => [item.id, item]));
}

function labelOf(fields, id, fallback) {
  const item = fields[id];
  const text = item?.label || fallback;
  return item?.required && !NO_STAR_FIELDS.includes(id) ? `${text} *` : text;
}

// Empty branch selections mean "first / second active branch", like the preview's defaults.
function effectiveRow(draft, branches, staff) {
  const preparer = staff.find((person) => person.uid === draft.preparerUid);
  return {
    serviceDate: draft.serviceDate,
    transferNumber: draft.transferNumber,
    requestRef: draft.requestRef,
    fromBranchCode: draft.fromBranchCode || branches[0]?.code || "",
    toBranchCode: draft.toBranchCode || branches[1]?.code || "",
    fromWarehouseId: draft.fromWarehouseId || "",
    toWarehouseId: draft.toWarehouseId || "",
    itemCount: draft.itemCount,
    preparerUid: preparer ? preparer.uid : "",
    preparerName: preparer ? preparer.name : "",
    receipt: draft.receipt,
    note: draft.note
  };
}

function rowFromItem(item) {
  return {
    key: item.id,
    serviceDate: item.serviceDate || bangkokDateKey(item.createdAt),
    transferNumber: item.transferNumber || "",
    requestRef: item.requestRef || "",
    fromBranchCode: item.fromBranchCode || "",
    toBranchCode: item.toBranchCode || "",
    fromWarehouseId: item.fromWarehouseId || "",
    toWarehouseId: item.toWarehouseId || "",
    itemCount: item.itemCount ? String(item.itemCount) : "",
    preparerUid: item.preparerUid || "",
    receipt: item.receipt || "complete",
    note: item.note || ""
  };
}

async function request(apiFetch, url, init) {
  const response = await apiFetch(url, init);
  const json = await response.json().catch(() => ({}));
  if (!response.ok || !json.ok) throw new Error(json.error || "ดำเนินการไม่สำเร็จ");
  return json.data;
}

const jsonInit = (method, body) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

// An existing number keeps its own month (e.g. editing last month's transfer).
function prefixOfNumber(value, heads, keepExisting = false) {
  const match = /^(.*-)(\d+)$/.exec(String(value || ""));
  return match && (keepExisting || heads.some((prefix) => match[1].startsWith(prefix))) ? match[1] : "";
}

function TransferFields({ row, onChange, branches, staff, fields, sample, idPrefix, cfg, today, original = null, pickingBranchCode = "", profile }) {
  const documentDate = row.serviceDate || today;
  const [requestMonth, setRequestMonth] = useState(() => {
    const match = /(\d{2})(0[1-9]|1[0-2])-\d+$/.exec(row.requestRef || "");
    return match ? `${Number(match[1]) + 2500 - 543}-${match[2]}` : documentDate.slice(0, 7);
  });
  const incomplete = row.receipt === "incomplete";
  const missingNote = incomplete && !row.note.trim();
  const value = effectiveRow(row, branches, staff);
  const branchOptions = branches.map((branch) => <option key={branch.code} value={branch.code}>{branch.name}</option>);
  const noteVisible = fields.note?.show !== false || incomplete;
  const noteLabel = incomplete ? `${fields.note?.label || "หมายเหตุสินค้าไม่ครบ"} *` : "หมายเหตุ";
  const digits = cfg?.digits || 4;
  const numberPrefixes = [...new Set([prefixOfNumber(row.transferNumber, documentPrefixes(cfg), row.transferNumber === original?.transferNumber), ...lockedNumberPrefixes(cfg, documentDate, value.fromBranchCode)].filter(Boolean))];
  const warehouseOptions = (side) => {
    const branchCode = value[`${side}BranchCode`];
    const available = (branches.find((branch) => branch.code === branchCode)?.warehouses || []).filter((item) => item.active !== false);
    const id = value[`${side}WarehouseId`];
    if (id && original?.[`${side}BranchCode`] === branchCode && original?.[`${side}WarehouseId`] === id && !available.some((item) => item.id === id)) available.push({ id, name: original[`${side}WarehouseName`] || "คลังเดิม" });
    return available;
  };
  const fromWarehouses = warehouseOptions("from");
  const toWarehouses = warehouseOptions("to");
  const changeFromBranch = (next) => {
    if (cfg?.pattern !== "branch" || !row.transferNumber) return onChange({ fromBranchCode: next, fromWarehouseId: "" });
    const previousHeads = lockedNumberPrefixes(cfg, documentDate, value.fromBranchCode);
    const previous = previousHeads.find((head) => row.transferNumber.startsWith(head));
    const index = previousHeads.indexOf(previous);
    const replacement = lockedNumberPrefixes(cfg, documentDate, next)[index];
    return onChange({ fromBranchCode: next, fromWarehouseId: "", ...(replacement ? { transferNumber: replacement + runningPart(row.transferNumber, previous) } : {}) });
  };
  // A request is often raised late last month and transferred early this month, so last month stays selectable.
  const requestDate = `${requestMonth}-01`;
  const lastMonth = addDaysToDateKey(requestDate, -1);
  const refHeads = requestRefPrefixes(cfg);
  const refPrefixes = refHeads.length ? [...new Set([prefixOfNumber(row.requestRef, refHeads), ...lockedRequestRefPrefixes(cfg, requestDate), ...lockedRequestRefPrefixes(cfg, lastMonth)].filter(Boolean))] : [];
  return (
    <div className="st-fields">
      <label className="st-field st-field-no">{labelOf(fields, "no", "เลขที่ใบโอน")}
        <LockedNumberInput id={`${idPrefix}-no`} label="เลขที่ใบโอน" value={row.transferNumber} onChange={(transferNumber) => onChange({ transferNumber })} prefixes={numberPrefixes} digits={digits} sampleText={sample} />
      </label>
      {fields.ref?.show !== false && <label className="st-field">เดือนใบขอโอน
        <input type="month" aria-label="เดือนใบขอโอน" value={requestMonth} onChange={(event) => {
          const next = event.target.value;
          if (!next) return;
          const oldPrefixes = lockedRequestRefPrefixes(cfg, requestDate);
          const newPrefixes = lockedRequestRefPrefixes(cfg, `${next}-01`);
          const index = oldPrefixes.findIndex((prefix) => row.requestRef.startsWith(prefix));
          setRequestMonth(next);
          if (index >= 0 && newPrefixes[index]) onChange({ requestRef: newPrefixes[index] + runningPart(row.requestRef, oldPrefixes[index]) });
        }} />
      </label>}
      {fields.ref?.show !== false && (
        <label className="st-field st-field-ref">{labelOf(fields, "ref", "อ้างอิงใบขอโอน")}
          <LockedNumberInput id={`${idPrefix}-ref`} label="อ้างอิงใบขอโอน" value={row.requestRef} onChange={(requestRef) => onChange({ requestRef })} prefixes={refPrefixes} digits={digits} sampleText={REQUEST_REF_SAMPLE} />
        </label>
      )}
      <label className="st-field">{labelOf(fields, "from", "ต้นทาง")}
        <select value={value.fromBranchCode} disabled={Boolean(pickingBranchCode)} onChange={(event) => changeFromBranch(event.target.value)}>{branchOptions}</select>
      </label>
      {fromWarehouses.length > 0 && <label className="st-field">คลังต้นทาง<select value={value.fromWarehouseId} onChange={(event) => onChange({ fromWarehouseId: event.target.value })}><option value="">ไม่ระบุคลัง</option>{fromWarehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select></label>}
      <label className="st-field">{labelOf(fields, "to", "ปลายทาง")}
        <select value={value.toBranchCode} onChange={(event) => onChange({ toBranchCode: event.target.value, toWarehouseId: "" })}>{branchOptions}</select>
      </label>
      {toWarehouses.length > 0 && <label className="st-field">คลังปลายทาง<select value={value.toWarehouseId} onChange={(event) => onChange({ toWarehouseId: event.target.value })}><option value="">ไม่ระบุคลัง</option>{toWarehouses.map((warehouse) => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}</select></label>}
      {fields.items?.show !== false && (
        <label className="st-field st-field-items">{labelOf(fields, "items", "จำนวนรายการที่โอน")}
          <input inputMode="numeric" maxLength={4} value={row.itemCount} onChange={(event) => onChange({ itemCount: event.target.value.replace(/\D/g, "") })} placeholder="เช่น 12" autoComplete="off" />
        </label>
      )}
      {(incomplete || fields.preparer?.show !== false) && (
        <label className="st-field">{incomplete ? "ชื่อผู้จัด *" : labelOf(fields, "preparer", "ผู้จัดใบโอน")}
          <select value={row.preparerUid} onChange={(event) => onChange({ preparerUid: event.target.value })}>
            <option value="">{incomplete ? original?.preparerName || profile?.name || profile?.email || "เลือกผู้จัด" : "เลือกผู้จัด"}</option>
            {staff.map((person) => <option key={person.uid} value={person.uid}>{person.name}</option>)}
          </select>
        </label>
      )}
      <label className="st-field">{labelOf(fields, "receipt", "ผลรับสินค้า")}
        <select value={row.receipt} onChange={(event) => onChange({ receipt: event.target.value })}>
          <option value="complete">ครบ</option>
          <option value="incomplete">ไม่ครบ</option>
        </select>
      </label>
      {noteVisible && (
        <label className={`st-field st-field-note${incomplete ? " is-required" : ""}`}>{noteLabel}
          <input className={missingNote ? "is-invalid" : ""} value={row.note} onChange={(event) => onChange({ note: event.target.value })} placeholder={incomplete ? "ระบุสินค้าที่ขาด / จำนวน" : "ไม่บังคับ"} />
        </label>
      )}
    </div>
  );
}

export default function StoreTransferPanel({ settings, ...props }) {
  const [pickingBranchCode, setPickingBranchCode] = useState("");
  const draftsByBranch = useRef(new Map());
  const picking = useMemo(() => transferPickingSettings(settings), [settings]);
  return <>
    <nav className="st-picking-branches" aria-label="สาขาจัดสินค้า">
      <button type="button" className="st-chip" aria-pressed={!pickingBranchCode} onClick={() => setPickingBranchCode("")}>ทุกสาขา</button>
      {picking.locations.map((branch) => <button type="button" key={branch.code} className="st-chip" aria-pressed={pickingBranchCode === branch.code} onClick={() => setPickingBranchCode(branch.code)}>{branch.name}</button>)}
    </nav>
    <StoreTransferBranch key={pickingBranchCode} {...props} settings={pickingBranchCode ? picking.settings : settings} pickingBranchCode={pickingBranchCode} draftsByBranch={draftsByBranch} />
  </>;
}

function StoreTransferBranch({ apiFetch, settings, profile, onUnresolvedChange, onNavigate, showHeading = true, pickingBranchCode, draftsByBranch }) {
  const cfg = settings?.documents?.transfer;
  const fields = useMemo(() => fieldMap(settings), [settings]);
  const branches = useMemo(() => {
    const active = getActiveBranches(settings);
    if (!pickingBranchCode) return active;
    const source = active.find((branch) => branch.code === pickingBranchCode);
    return source ? [source, ...active.filter((branch) => branch !== source)] : [];
  }, [settings, pickingBranchCode]);
  const branchQuery = pickingBranchCode ? `&pickingBranchCode=${encodeURIComponent(pickingBranchCode)}` : "";
  const draftKey = pickingBranchCode ? `${TRANSFER_DRAFT_KEY}:${pickingBranchCode}` : TRANSFER_DRAFT_KEY;
  const cachedDraft = draftsByBranch.current.get(pickingBranchCode);
  const sample = cfg ? sampleDocumentNumber(cfg) : "TR-0418";
  const today = useMemo(() => bangkokDateKey(), []);
  const title = (settings?.modules || []).find((module) => module.id === "store-transfer")?.name || "ใบโอนสินค้า";

  const [date, setDate] = useState(today);
  const [documentDate, setDocumentDate] = useState(() => cachedDraft?.serviceDate || today);
  const [backdateReason, setBackdateReason] = useState(() => cachedDraft?.backdateReason || "");
  const [items, setItems] = useState([]);
  const [summary, setSummary] = useState({ total: 0, complete: 0, open: 0, resolved: 0, incomplete: 0 });
  const [alerts, setAlerts] = useState({ count: 0, items: [] });
  const staff = useMemo(() => getActiveStoreStaff(settings), [settings]);
  const [drafts, setDrafts] = useState(() => cachedDraft?.rows || [newDraft()]);
  const [view, setView] = useState("day");
  const [status, setStatus] = useState("all");
  const [branchCode, setBranchCode] = useState("all");
  const [query, setQuery] = useState("");
  const [searchItems, setSearchItems] = useState([]);
  const [panel, setPanel] = useState(null);
  const [busy, setBusy] = useState("");
  const [toast, setToast] = useState(null);
  // True until the first list arrives, so an unloaded list never reads as "no documents".
  const [loading, setLoading] = useState(true);
  const busyRef = useRef(false);
  const loadSeq = useRef(0);
  const notifyRef = useRef(onUnresolvedChange);
  useEffect(() => { notifyRef.current = onUnresolvedChange; }, [onUnresolvedChange]);

  const loadDay = useCallback(async () => {
    const seq = (loadSeq.current += 1);
    setLoading(true);
    try {
      const data = await request(apiFetch, `/api/store/transfers?date=${date}${branchQuery}`);
      if (seq !== loadSeq.current) return;
      setItems(data.items || []);
      setSummary(data.summary || summarizeTransfers(data.items));
    } catch (error) {
      if (seq === loadSeq.current) setToast({ text: error.message, tone: "error" });
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [apiFetch, date, branchQuery]);

  const loadAlerts = useCallback(async () => {
    try {
      const data = await request(apiFetch, `/api/store/transfers?alerts=true${branchQuery}`);
      setAlerts({ count: data.count || 0, items: data.items || [] });
      const total = branchQuery && notifyRef.current ? await request(apiFetch, "/api/store/transfers?alerts=true") : data;
      notifyRef.current?.(total.count || 0);
    } catch {
      // The banner is advisory; a failed refresh keeps the previous count.
    }
  }, [apiFetch, branchQuery]);

  const [searchTick, setSearchTick] = useState(0);
  const refresh = useCallback(() => {
    setSearchTick((tick) => tick + 1);
    return Promise.all([loadDay(), loadAlerts()]);
  }, [loadDay, loadAlerts]);

  useEffect(() => { void loadDay(); }, [loadDay]);
  useEffect(() => { void loadAlerts(); }, [loadAlerts]);
  useEffect(() => {
    try {
      if (draftsByBranch.current.has(pickingBranchCode)) return;
      const saved = restoreTransferDraft(JSON.parse(window.sessionStorage.getItem(draftKey) || "null"), bangkokDateKey());
      if (saved.rows.length) {
        setDocumentDate(saved.serviceDate);
        setBackdateReason(saved.backdateReason);
        setDrafts(saved.rows.slice(0, MAX_ROWS).map((row) => {
          const fresh = newDraft();
          const text = (name) => (typeof row?.[name] === "string" ? row[name] : fresh[name]);
          return { ...fresh, transferNumber: text("transferNumber"), requestRef: text("requestRef"), fromBranchCode: text("fromBranchCode"), toBranchCode: text("toBranchCode"), fromWarehouseId: text("fromWarehouseId"), toWarehouseId: text("toWarehouseId"), itemCount: text("itemCount"), preparerUid: text("preparerUid"), receipt: row?.receipt === "incomplete" ? "incomplete" : "complete", note: text("note") };
        }));
      }
    } catch {
      // A corrupt draft is simply ignored.
    }
  }, [draftKey, draftsByBranch, pickingBranchCode]);
  useEffect(() => {
    draftsByBranch.current.set(pickingBranchCode, { rows: drafts, serviceDate: documentDate, backdateReason });
  }, [draftsByBranch, pickingBranchCode, drafts, documentDate, backdateReason]);
  useEffect(() => {
    const text = query.trim();
    if (!text) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      request(apiFetch, `/api/store/transfers?q=${encodeURIComponent(text)}${branchQuery}`)
        .then((data) => { if (!cancelled) setSearchItems(data.items || []); })
        .catch((error) => { if (!cancelled) setToast({ text: error.message, tone: "error" }); });
    }, 300);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [apiFetch, query, searchTick, branchQuery]);

  const searching = Boolean(query.trim());
  const baseRows = searching ? searchItems : view === "alerts" ? alerts.items : items;
  const baseSummary = useMemo(() => summarizeTransfers(baseRows), [baseRows]);
  const visibleRows = useMemo(
    () => sortTransfersForDisplay(filterTransfers(baseRows, { status, branchCode })),
    [baseRows, status, branchCode]
  );
  const chipCounts = { all: baseSummary.total, open: baseSummary.open, resolved: baseSummary.resolved, complete: baseSummary.complete };

  const updateDraft = (key, patch) => {
    setToast(null);
    setDrafts((rows) => rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  };
  const removeDraft = (key) => setDrafts((rows) => (rows.length > 1 ? rows.filter((row) => row.key !== key) : [newDraft()]));
  const addDraft = () => setDrafts((rows) => (rows.length >= MAX_ROWS ? rows : [...rows, newDraft()]));
  const changeDocumentDate = (next) => {
    setToast(null);
    setDocumentDate(next);
    if (!isValidServiceDate(next) || next > today) return;
    setDrafts((rows) => rows.map((row) => ({ ...row, transferNumber: transferNumberForDate(row.transferNumber, cfg, next, row.fromBranchCode || branches[0]?.code) })));
  };

  // Runs one request at a time; a second click while one is in flight is dropped.
  const run = async (name, action) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setBusy(name);
    try {
      await action();
      return true;
    } catch (error) {
      setToast({ text: error.message, tone: "error" });
      return false;
    } finally {
      busyRef.current = false;
      setBusy("");
    }
  };

  const saveDraft = () => {
    try {
      window.sessionStorage.setItem(draftKey, JSON.stringify({ rows: drafts, serviceDate: documentDate, backdateReason }));
      setToast({ text: "บันทึกร่างแล้ว · ยังไม่ส่งยืนยัน", tone: "warn" });
    } catch {
      setToast({ text: "เบราว์เซอร์นี้ไม่อนุญาตให้บันทึกร่าง", tone: "error" });
    }
  };

  const confirmDrafts = () => run("confirm", async () => {
    const dateError = transferDateError(documentDate, backdateReason, today);
    if (dateError) { setToast({ text: dateError, tone: "error" }); return; }
    const rows = drafts.map((draft) => effectiveRow({ ...draft, serviceDate: documentDate }, branches, staff)).filter((row) => !isBlankTransferRow(row));
    if (!rows.length) { setToast({ text: "ยังไม่มีรายการให้ยืนยัน", tone: "warn" }); return; }
    for (const row of rows) {
      const checked = validateTransferRow(row, { settings, profile });
      if (!checked.ok) { setToast({ text: checked.error, tone: "error" }); return; }
    }
    const saved = await request(apiFetch, "/api/store/transfers", jsonInit("POST", { rows, serviceDate: documentDate, backdateReason, ...(pickingBranchCode ? { pickingBranchCode } : {}) }));
    setDrafts([newDraft()]);
    setDate(documentDate);
    setView("day");
    setQuery("");
    try { window.sessionStorage.removeItem(draftKey); } catch { /* ignore */ }
    setToast({ text: `ยืนยันใบโอน ${saved.length} รายการแล้ว`, tone: "ok" });
    await refresh();
  });

  const submitResolve = () => run("resolve", async () => {
    const text = panel.text.trim();
    if (!text) { setToast({ text: "กรุณาระบุวิธีแก้ไข / ผลการดำเนินการ", tone: "error" }); return; }
    if (!panel.resolverUid) { setToast({ text: "กรุณาระบุชื่อผู้แก้ไข", tone: "error" }); return; }
    await request(apiFetch, "/api/store/transfers", jsonInit("PATCH", { id: panel.id, action: "resolve", text, resolverUid: panel.resolverUid }));
    setPanel(null);
    setToast({ text: "บันทึกการแก้ไขแล้ว", tone: "ok" });
    await refresh();
  });

  const reopen = (item) => run(`reopen:${item.id}`, async () => {
    await request(apiFetch, "/api/store/transfers", jsonInit("PATCH", { id: item.id, action: "reopen" }));
    setToast({ text: `เปิดเรื่อง ${item.transferNumber} ใหม่แล้ว`, tone: "ok" });
    await refresh();
  });

  const submitEdit = () => run("edit", async () => {
    const reason = panel.reason.trim();
    if (!reason) { setToast({ text: "กรุณาระบุเหตุผลในการแก้ไข", tone: "error" }); return; }
    const row = effectiveRow(panel.row, branches, staff);
    if (!panel.row.preparerUid) { row.preparerUid = panel.original.preparerUid; row.preparerName = panel.original.preparerName; }
    const checked = validateTransferRow(row, { settings: transferPickingSettings(settings).settings, profile, keepBranchCodes: [panel.original.fromBranchCode, panel.original.toBranchCode], keepNumber: panel.original.transferNumber, original: panel.original });
    if (!checked.ok) { setToast({ text: checked.error, tone: "error" }); return; }
    await request(apiFetch, "/api/store/transfers", jsonInit("PUT", { id: panel.id, reason, baseUpdatedAt: panel.original.updatedAt || panel.original.createdAt || "", ...row }));
    setPanel(null);
    setToast({ text: "บันทึกการแก้ไขใบโอนแล้ว", tone: "ok" });
    await refresh();
  });

  const submitDelete = () => run("delete", async () => {
    const reason = panel.reason.trim();
    if (!reason) { setToast({ text: "กรุณาระบุเหตุผลในการลบ", tone: "error" }); return; }
    await request(apiFetch, "/api/store/transfers", jsonInit("DELETE", { id: panel.id, reason }));
    setPanel(null);
    setToast({ text: `ลบใบโอน ${panel.transferNumber} แล้ว`, tone: "ok" });
    await refresh();
  });

  const showOpen = () => { setView("alerts"); setStatus("open"); setQuery(""); setBranchCode("all"); };
  const pickDate = (value) => { if (!value) return; setDate(value); setView("day"); setQuery(""); };
  const startEdit = (item) => {
    const base = rowFromItem(item);
    const stillStaff = staff.some((person) => person.uid === base.preparerUid);
    setPanel({ kind: "edit", id: item.id, original: item, row: stillStaff ? base : { ...base, preparerUid: "" }, reason: "" });
  };
  const patchEditRow = (patch) => setPanel((current) => ({ ...current, row: { ...current.row, ...patch } }));
  const canEdit = (item) => !item.deletedAt && Boolean(profile?.uid);
  const canDelete = (item) => canEdit(item) && item.createdByUid === profile.uid;
  const inFlight = Boolean(busy);

  return (
    <div className="store-report-workspace st-workspace">
      <header className="store-report-header">
        <div>
          {showHeading && <h2>{title}</h2>}
          <p>บันทึกใบโอนระหว่างสาขา อ้างอิงใบขอโอน และติดตามกรณีสินค้าไม่ครบจนแก้ไขเสร็จ</p>
        </div>
        <div className="store-report-header-tools">
          <label className="store-report-date">วันที่รายงาน
            <input type="date" value={date} onChange={(event) => pickDate(event.target.value)} />
          </label>
        </div>
      </header>

      {alerts.count > 0 && (
        <section className="st-alert" aria-label="ใบโอนที่ยังไม่แก้ไข">
          <TriangleAlert size={20} aria-hidden="true" />
          <div>
            <b>มีใบโอนสินค้าไม่ครบที่ยังไม่แก้ไข {alerts.count} รายการ</b>
            <small>รวมงานข้ามวัน · เรียงงานเก่าก่อน เพื่อเร่งติดตาม</small>
          </div>
          <button type="button" className="secondary" onClick={showOpen}>ดูรายการค้าง</button>
        </section>
      )}

      <div className="store-report-kpis st-kpis">
        <article><span>ใบโอนทั้งหมด</span><strong>{summary.total}</strong><small>วันที่ {thaiDateLabel(date).replace(/^\S+ /, "")}</small></article>
        <article className="st-kpi-complete"><span>สินค้าครบ</span><strong>{summary.complete}</strong><small>รับครบตามใบโอน</small></article>
        <article className="st-kpi-open"><span>ไม่ครบ · ยังไม่แก้ไข</span><strong>{summary.open}</strong><small>ต้องติดตาม</small></article>
        <article className="st-kpi-resolved"><span>ไม่ครบ · แก้ไขแล้ว</span><strong>{summary.resolved}</strong><small>ปิดเรื่องพร้อมวิธีแก้ไข</small></article>
      </div>

      <section className="panel st-form" aria-label="เพิ่มรายการใบโอน">
        <div className="panel-head">
          <h2>เพิ่มรายการใบโอน</h2>
          <span>เลขที่ใบโอนรูปแบบ {sample} · {lockedNumberPrefix(cfg, today) ? "ระบบใส่อักษรนำหน้าและปีเดือนให้ กรอกเฉพาะเลขรัน" : "เปลี่ยนรูปแบบได้ที่หน้าตั้งค่าสโตร์"}</span>
        </div>
        <div className="st-document-date">
          <div className="st-fields">
            <label className="st-field">วันที่ใบโอน / บันทึกย้อนหลัง
              <input type="date" max={today} aria-label="วันที่เอกสารใหม่" aria-describedby="st-document-date-help" value={documentDate} onChange={(event) => changeDocumentDate(event.target.value)} />
            </label>
            <label className="st-field">เหตุผลในการคีย์ย้อนหลัง {documentDate < today ? "*" : ""}
              <input value={backdateReason} onChange={(event) => setBackdateReason(event.target.value)} maxLength={1000} required={documentDate < today} placeholder="เช่น ได้รับเอกสารจากสาขาล่าช้า" />
            </label>
          </div>
          <div className="st-date-shortcuts" role="group" aria-label="เลือกวันที่ใบโอนด่วน">
            <button type="button" className="secondary" onClick={() => changeDocumentDate(today)}>วันนี้</button>
            <button type="button" className="secondary" onClick={() => changeDocumentDate(addDaysToDateKey(today, -1))}>เมื่อวาน</button>
            <button type="button" className="secondary" disabled={!isValidServiceDate(date) || date > today} onClick={() => changeDocumentDate(date)}>ใช้วันที่รายงาน</button>
          </div>
          <p id="st-document-date-help">วันที่ใบโอนใช้จัดเข้ารายงานของวันนั้น · เวลาบันทึกจริงเป็นเวลาที่กดยืนยันรายการ</p>
        </div>
        {!branches.length ? (
          <p className="st-empty-branches" role="status">
            {NO_BRANCH_TEXT}
            {onNavigate && <button type="button" className="secondary" onClick={() => onNavigate("store-settings")}>ไปที่ตั้งค่าสโตร์</button>}
          </p>
        ) : drafts.map((draft, index) => (
          <div className="st-draft-row" key={draft.key}>
            <TransferFields row={draft} onChange={(patch) => updateDraft(draft.key, patch)} branches={branches} staff={staff} fields={fields} sample={sample} idPrefix={`st-draft-${index}`} cfg={cfg} today={documentDate} pickingBranchCode={pickingBranchCode} profile={profile} />
            <button type="button" className="secondary st-icon-button" aria-label="ลบแถวนี้" onClick={() => removeDraft(draft.key)}><Trash2 size={18} aria-hidden="true" /></button>
          </div>
        ))}
        <p className="st-date-confirm">วันที่ใบโอนที่จะบันทึก: <b>{isValidServiceDate(documentDate) ? thaiDateLabel(documentDate) : "กรุณาเลือกวันที่"}</b>{documentDate < today && " · บันทึกย้อนหลัง"}</p>
        <div className="store-report-actions st-form-actions">
          <button type="button" className="secondary" onClick={addDraft} disabled={drafts.length >= MAX_ROWS || !branches.length}>+ เพิ่มรายการ</button>
          <div>
            <button type="button" className="secondary" onClick={saveDraft} disabled={!branches.length}>บันทึกร่าง</button>
            <button type="button" className="primary" onClick={confirmDrafts} disabled={inFlight || !branches.length}>{busy === "confirm" ? "กำลังบันทึก..." : "ยืนยันรายการ"}</button>
          </div>
        </div>
        {toast && <p className={`st-toast is-${toast.tone}`} role={toast.tone === "error" ? "alert" : "status"}>{toast.text}</p>}
      </section>

      <div className="st-filters">
        <label className="store-report-search">
          <Search size={17} aria-hidden="true" />
          <input aria-label="ค้นหาใบโอน" value={query} onChange={(event) => { setQuery(event.target.value); if (!event.target.value.trim()) setSearchItems([]); }} placeholder="ค้นหาเลขใบโอน / ใบขอโอน / หมายเหตุ" />
        </label>
        <div className="st-chips" role="group" aria-label="กรองตามสถานะ">
          {CHIPS.map((chip) => (
            <button type="button" key={chip.key} className="st-chip" aria-pressed={status === chip.key} onClick={() => setStatus(chip.key)}>{chip.label} · {chipCounts[chip.key]}</button>
          ))}
        </div>
        {!pickingBranchCode && <label className="st-branch-filter">สาขา
          <select value={branchCode} onChange={(event) => setBranchCode(event.target.value)}>
            <option value="all">ทุกสาขา</option>
            {(settings?.branches || []).map((branch) => <option key={branch.code} value={branch.code}>{branch.name}</option>)}
          </select>
        </label>}
      </div>
      {view === "alerts" && !searching && (
        <p className="st-view-note">แสดงใบโอนที่ยังไม่แก้ไขทุกวัน <button type="button" className="secondary" onClick={() => { setView("day"); setStatus("all"); }}>กลับไปดูตามวันที่</button></p>
      )}

      {panel?.kind === "resolve" && (
        <section className="st-panel is-resolve" aria-label="บันทึกการแก้ไข">
          <div>
            <b>บันทึกการแก้ไข · {panel.transferNumber}</b>
            <div className="st-problem">ปัญหาที่แจ้ง: {panel.note}</div>
          </div>
          <label className="st-field">ชื่อผู้แก้ไข *
            <select required value={panel.resolverUid} onChange={(event) => setPanel({ ...panel, resolverUid: event.target.value })}>
              <option value="">เลือกผู้แก้ไข</option>
              {profile?.uid && !staff.some((person) => person.uid === profile.uid) && <option value={profile.uid}>{profile.name || profile.email || profile.uid}</option>}
              {staff.map((person) => <option key={person.uid} value={person.uid}>{person.name}</option>)}
            </select>
          </label>
          <label className="st-field">วิธีแก้ไข / ผลการดำเนินการ *
            <textarea rows={3} value={panel.text} onChange={(event) => setPanel({ ...panel, text: event.target.value })} placeholder="เช่น ส่งสินค้าเพิ่มรอบบ่ายด้วยใบโอน TR-0419" />
          </label>
          <div className="st-panel-actions">
            <button type="button" className="secondary" onClick={() => setPanel(null)} disabled={inFlight}>ยกเลิก</button>
            <button type="button" className="primary" onClick={submitResolve} disabled={inFlight}>{busy === "resolve" ? "กำลังบันทึก..." : "ยืนยันว่าแก้ไขแล้ว"}</button>
          </div>
        </section>
      )}

      {panel?.kind === "edit" && (
        <section className="st-panel is-edit" aria-label="แก้ไขใบโอน">
          <b>แก้ไขใบโอน · {panel.original.transferNumber}</b>
          <label className="st-field">วันที่เอกสาร
            <input type="date" max={panel.original.serviceDate > today ? panel.original.serviceDate : today} aria-label="วันที่เอกสารแก้ไข" value={panel.row.serviceDate} onChange={(event) => {
              const next = event.target.value;
              if (next) patchEditRow({ serviceDate: next, transferNumber: transferNumberForDate(panel.row.transferNumber, cfg, next, panel.row.fromBranchCode) });
            }} />
          </label>
          <TransferFields row={panel.row} onChange={patchEditRow} branches={getActiveBranchesWith(settings, panel.original)} staff={staff} fields={fields} sample={sample} idPrefix="st-edit" cfg={cfg} today={today} original={panel.original} pickingBranchCode={pickingBranchCode} profile={profile} />
          <label className="st-field">เหตุผลในการแก้ไข *
            <input value={panel.reason} onChange={(event) => setPanel({ ...panel, reason: event.target.value })} placeholder="ระบุเหตุผล" />
          </label>
          <div className="st-panel-actions">
            <button type="button" className="secondary" onClick={() => setPanel(null)} disabled={inFlight}>ยกเลิก</button>
            <button type="button" className="primary" onClick={submitEdit} disabled={inFlight}>{busy === "edit" ? "กำลังบันทึก..." : "บันทึกการเปลี่ยนแปลง"}</button>
          </div>
        </section>
      )}

      {panel?.kind === "delete" && (
        <section className="st-panel is-delete" aria-label="ลบใบโอน">
          <b>ลบใบโอน · {panel.transferNumber}</b>
          <label className="st-field">เหตุผลในการลบ *
            <input value={panel.reason} onChange={(event) => setPanel({ ...panel, reason: event.target.value })} placeholder="ระบุเหตุผล" />
          </label>
          <div className="st-panel-actions">
            <button type="button" className="secondary" onClick={() => setPanel(null)} disabled={inFlight}>ยกเลิก</button>
            <button type="button" className="primary st-danger" onClick={submitDelete} disabled={inFlight}>{busy === "delete" ? "กำลังลบ..." : "ยืนยันลบ"}</button>
          </div>
        </section>
      )}

      <div className="st-table-wrap">
        <table className="st-table" aria-label="รายการใบโอน">
          <thead>
            <tr>
              <th scope="col">เลขที่ใบโอน</th>
              <th scope="col">อ้างอิงใบขอโอน</th>
              <th scope="col">ต้นทาง → ปลายทาง</th>
              <th scope="col">จำนวนรายการ</th>
              <th scope="col">ผู้จัดใบโอน / หมายเหตุ</th>
              <th scope="col">เวลา / ผู้บันทึก</th>
              <th scope="col">สถานะ</th>
              <th scope="col">จัดการ</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((item) => {
              const state = transferStatus(item);
                            return (
                <tr key={item.id} className={`st-row is-${state}${panel?.id === item.id ? " is-active" : ""}`}>
                  <td><b>{item.transferNumber}</b></td>
                  <td className={item.requestRef ? "" : "st-muted"}>{item.requestRef || "ไม่มีอ้างอิง"}</td>
                  <td className="st-route">{item.fromBranchName}{item.fromWarehouseName ? ` / ${item.fromWarehouseName}` : ""} → {item.toBranchName}{item.toWarehouseName ? ` / ${item.toWarehouseName}` : ""}</td>
                  <td className={item.itemCount ? "st-count" : "st-muted"}>{item.itemCount ? `${fmt(item.itemCount)} รายการ` : "—"}</td>
                  <td className="st-detail">
                    <div>ชื่อผู้จัด: {item.preparerName || "—"}</div>
                    {item.note && <div className="st-problem">หมายเหตุ: {item.note}</div>}
                    {state === "resolved" && item.resolution && (
                      <div className="st-resolution">ชื่อผู้แก้ไข: {item.resolution.byName || "—"} · {item.resolution.text} {bangkokTimeHHmm(item.resolution.at)} น.</div>
                    )}
                  </td>
                  <td>
                    <div>{bangkokTimeHHmm(item.createdAt)} น.</div>
                    {item.serviceDate && item.serviceDate !== date && <div className="st-muted">{thaiDateLabel(item.serviceDate)}</div>}
                    <div className="st-muted">{item.createdBy}</div>
                  </td>
                  <td><span className={`st-status is-${state}`}>{STATUS_LABELS[state]}</span></td>
                  <td>
                    <div className="st-row-actions">
                      {state === "open" && <button type="button" className="secondary" disabled={inFlight} onClick={() => setPanel({ kind: "resolve", id: item.id, transferNumber: item.transferNumber, note: item.note, text: "", resolverUid: profile?.uid || "" })}>บันทึกการแก้ไข</button>}
                      {state === "resolved" && <button type="button" className="secondary" disabled={inFlight} onClick={() => reopen(item)}>เปิดเรื่องใหม่</button>}
                      {state === "complete" && <span className="st-muted">—</span>}
                      {canEdit(item) && <button type="button" className="secondary" disabled={inFlight} onClick={() => startEdit(item)}>แก้ไข</button>}
                      {canDelete(item) && <button type="button" className="secondary" disabled={inFlight} onClick={() => setPanel({ kind: "delete", id: item.id, transferNumber: item.transferNumber, reason: "" })}>ลบ</button>}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!visibleRows.length && <p className="st-no-rows">{loading ? "กำลังโหลด..." : "ไม่มีรายการตามตัวกรองที่เลือก"}</p>}
      </div>
      <StoreTransferShortage apiFetch={apiFetch} settings={settings} pickingBranchCode={pickingBranchCode} refreshVersion={searchTick} />
    </div>
  );
}

// The edit form must still offer a branch that was deactivated after the document was created.
function getActiveBranchesWith(settings, original) {
  const active = getActiveBranches(settings);
  const extra = transferPickingSettings(settings).settings.branches.filter((branch) => [original.fromBranchCode, original.toBranchCode].includes(branch.code) && !active.some((a) => a.code === branch.code));
  return [...active, ...extra];
}

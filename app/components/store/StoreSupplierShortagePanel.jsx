"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { bangkokDateOf } from "../../../lib/storeDailyReport.js";
import { recordDateWindow } from "../../../lib/storeClaimsProduction.js";
import { SHORTAGE_STATES, createRequestIdTracker, shortageDays, shortageState, validateSupplierShortage } from "../../../lib/storeSupplierShortages.js";
import { DeleteButton, RangeBar, callApi, fmt, newRequestId, shortDate, useRange } from "./StoreRecordsPanels.jsx";
import "./StoreRecordsPanels.css";

const API = "/api/store/supplier-shortages";
const STATUS_FILTERS = [["", "ทุกสถานะ"], ["short", SHORTAGE_STATES.short], ["received", SHORTAGE_STATES.received]];
const emptyForm = () => ({ sku: "", productName: "", prNumber: "", prDate: "", poNumber: "", poDate: "", receivedDate: "", note: "" });
// A record saved under the older shape may lack fields; its reason becomes the note. Only the current fields are sent back.
const formOf = (row) => ({ sku: row.sku || "", productName: row.productName || "", prNumber: row.prNumber || "", prDate: row.prDate || "", poNumber: row.poNumber || "", poDate: row.poDate || "", receivedDate: row.receivedDate || "", note: row.note || row.reason || "" });
export const noteOf = (row) => row.note || row.reason || "";
const dayText = (row, today) => { const days = shortageDays(row, today); return days == null ? "—" : `${fmt(days)} วัน`; };
const dateText = (key) => (key ? shortDate(key) : "—");

export function StoreSupplierShortagePanel({ apiFetch, title = "สินค้าขาดจากสต๊อค", showHeading = true }) {
  const [today] = useState(() => bangkokDateOf(new Date().toISOString()));
  const { range, setRange, presets } = useRange(today);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState(null);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const requestIds = useRef(null);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const id = ++generation.current;
    setBusy(true);
    setLoadError("");
    setRows([]);
    try {
      const data = await callApi(apiFetch, `${API}?${new URLSearchParams(range)}`, "GET");
      if (id === generation.current) setRows(data.items || []);
    } catch (e) { if (id === generation.current) setLoadError(e.message); } finally { if (id === generation.current) setBusy(false); }
  }, [apiFetch, range]);
  useEffect(() => { const t = setTimeout(() => { void load(); }, 0); return () => clearTimeout(t); }, [load]);

  const ids = () => (requestIds.current ||= createRequestIdTracker(newRequestId));
  // Any change drops the request id so edited content is never saved under an id the server already stored.
  const changeForm = (next) => { ids().clear(); setForm(next); };
  const set = (key) => (e) => changeForm({ ...form, [key]: e.target.value });
  const minDate = recordDateWindow(today).min;
  const formDays = shortageDays(form, today);

  const reset = () => { setEditing(null); changeForm(emptyForm()); };

  const save = async (event) => {
    event.preventDefault();
    const checked = validateSupplierShortage(form, { keep: editing, today });
    if (!checked.ok) { setError(checked.error); return; }
    setSaving(true); setError(""); setMessage("");
    try {
      if (editing) {
        await callApi(apiFetch, API, "PATCH", { id: editing.id, baseUpdatedAt: editing.updatedAt, record: form });
        setMessage(`แก้ไข ${editing.productName} แล้ว`);
      } else {
        await callApi(apiFetch, API, "POST", { requestId: ids().get(), record: form });
        setMessage(`บันทึก ${checked.value.productName} แล้ว`);
      }
      reset();
      await load();
    } catch (e) {
      if (editing && e.status === 409) await refreshConflict(editing.id);
      else setError(e.message);
    } finally { setSaving(false); }
  };

  // Someone else changed the row: show the fresh server copy so the next save carries its updatedAt.
  const refreshConflict = async (id) => {
    try {
      const data = await callApi(apiFetch, `${API}?${new URLSearchParams(range)}`, "GET");
      const items = data.items || [];
      setRows(items);
      const fresh = items.find((row) => row.id === id);
      if (fresh) { setEditing(fresh); changeForm(formOf(fresh)); } else reset();
      setMessage("");
      setError(fresh ? "รายการถูกแก้ไขโดยคนอื่น โหลดข้อมูลล่าสุดแล้ว กรุณาแก้ไขอีกครั้ง" : "รายการนี้ถูกแก้ไขหรือลบโดยคนอื่นแล้ว");
    } catch (err) { setError(err.message); }
  };

  const startEdit = (row) => {
    setEditing(row); changeForm(formOf(row)); setError(""); setMessage("");
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const remove = async (row, reason) => {
    try {
      await callApi(apiFetch, API, "DELETE", { id: row.id, reason });
      setMessage(`ลบ ${row.productName} แล้ว`);
      if (editing?.id === row.id) reset();
      await load();
    } catch (e) { setError(e.message); }
  };

  const needle = search.trim().toLowerCase();
  const list = rows.filter((row) => {
    if (status && shortageState(row) !== status) return false;
    return !needle || [row.productName, row.sku, row.prNumber, row.poNumber].some((value) => String(value || "").toLowerCase().includes(needle));
  });
  const openCount = rows.filter((row) => shortageState(row) === "short").length;

  return <section className="srp" aria-label={title}>
    <header className="srp-head"><div>{showHeading && <h2>{title}</h2>}<p>บันทึกสินค้าที่ขาดจากสต๊อค พร้อมเลขที่ PR / PO และจำนวนวันที่ขาด · 1 รายการ = สินค้า 1 ชนิด · ระดับสโตร์ ไม่แยกสาขา</p></div></header>

    <div className="srp-card">
      <h3>{editing ? `แก้ไข ${editing.productName}` : "เพิ่มสินค้าขาดจากสต๊อค"}</h3>
      <form onSubmit={save} className="srp-form">
        <div className="srp-fields">
          <label>รหัสสินค้า<input required value={form.sku} maxLength={60} onChange={set("sku")} /></label>
          <label className="srp-wide">ชื่อสินค้า<input required value={form.productName} maxLength={200} onChange={set("productName")} /></label>
          <label>เลขเอกสาร PR<input required value={form.prNumber} maxLength={60} onChange={set("prNumber")} /></label>
          <label>วันที่ขอสั่งซื้อ<input type="date" required value={form.prDate} min={minDate} max={today} onChange={set("prDate")} /></label>
          <label>เลขที่เอกสาร PO<input required value={form.poNumber} maxLength={60} onChange={set("poNumber")} /></label>
          <label>วันที่สั่งซื้อสินค้า<input type="date" required value={form.poDate} min={form.prDate || minDate} max={today} onChange={set("poDate")} /></label>
          <label>สินค้าเข้าวันที่ (กรอกเมื่อรับของแล้ว)<input type="date" value={form.receivedDate} min={form.poDate || form.prDate || minDate} max={today} onChange={set("receivedDate")} /></label>
          <label className="srp-wide">หมายเหตุ (ขาดเนื่องจากอะไร)<input required value={form.note} maxLength={1000} placeholder="เช่น Supplier ผลิตไม่ทัน / วัตถุดิบขาดตลาด" onChange={set("note")} /></label>
        </div>
        <p className="srp-days" role="status">{formDays == null ? "ใส่วันที่ขอสั่งซื้อเพื่อดูจำนวนวันที่ขาด" : <>จำนวนวันที่ขาด <b>{fmt(formDays)}</b> วัน<span className={`srp-badge srp-badge-${shortageState(form)}`}>{form.receivedDate ? SHORTAGE_STATES.received : "ยังขาดอยู่"}</span>{!form.receivedDate && <small> · นับจากวันที่ขอสั่งซื้อถึงวันนี้ จนกว่าจะกรอกวันที่สินค้าเข้า</small>}</>}</p>
        {error && <p className="srp-error" role="alert">{error}</p>}
        {message && <p className="srp-message" role="status">{message}</p>}
        <div className="srp-actions"><button type="submit" className="srp-primary" disabled={saving}>{saving ? "กำลังบันทึก…" : editing ? "บันทึกการแก้ไข" : "บันทึก"}</button>{editing && <button type="button" className="srp-secondary" onClick={reset}>ยกเลิกแก้ไข</button>}</div>
      </form>
    </div>

    <div className="srp-card">
      <div className="srp-list-head"><h3>รายการสินค้าขาด</h3><span>{busy || loadError ? "ข้อมูลยังไม่พร้อมใช้งาน" : `ยังขาดอยู่ ${fmt(openCount)} รายการ`}</span></div>
      <RangeBar range={range} setRange={setRange} presets={presets} busy={busy} onRefresh={load} />
      <p className="srp-muted">ช่วงวันที่กรองตามวันที่ขอสั่งซื้อ · รายการที่ยังไม่เข้าแสดงเสมอไม่ว่าจะขอสั่งซื้อเมื่อไหร่</p>
      <div className="srp-filters">
        <label>สถานะ<select value={status} onChange={(e) => setStatus(e.target.value)}>{STATUS_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>ค้นหา<input type="search" value={search} placeholder="รหัส / ชื่อสินค้า / PR / PO" onChange={(e) => setSearch(e.target.value)} /></label>
      </div>
      {loadError ? <p role="alert" className="srp-error">{loadError} <button type="button" onClick={load}>ลองอีกครั้ง</button></p> : busy ? <p className="srp-muted" role="status">กำลังโหลด…</p> : !list.length ? <p className="srp-empty">ไม่พบรายการสินค้าขาดจากสต๊อคตามเงื่อนไขนี้</p> :
        <div className="srp-table-wrap"><table className="srp-table srp-cards"><thead><tr><th>รหัสสินค้า</th><th>ชื่อสินค้า</th><th>เลขเอกสาร PR</th><th>วันที่ขอสั่งซื้อ</th><th>เลขที่เอกสาร PO</th><th>วันที่สั่งซื้อสินค้า</th><th>สินค้าเข้าวันที่</th><th className="num">จำนวนวันที่ขาด</th><th>สถานะ</th><th>หมายเหตุ</th><th>จัดการ</th></tr></thead>
          <tbody>{list.map((row) => {
            const state = shortageState(row);
            return <tr key={row.id}>
              <td className="nowrap" data-label="รหัสสินค้า">{row.sku || "—"}</td>
              <td className="srp-c-product">{row.productName || "—"}</td>
              <td className="nowrap" data-label="เลขเอกสาร PR">{row.prNumber || "—"}</td>
              <td className="nowrap" data-label="วันที่ขอสั่งซื้อ">{dateText(row.prDate)}</td>
              <td className="nowrap" data-label="เลขที่เอกสาร PO">{row.poNumber || "—"}</td>
              <td className="nowrap" data-label="วันที่สั่งซื้อสินค้า">{dateText(row.poDate)}</td>
              <td className="nowrap" data-label="สินค้าเข้าวันที่">{dateText(row.receivedDate)}</td>
              <td className="num nowrap srp-c-days" data-label="จำนวนวันที่ขาด">{dayText(row, today)}{!row.receivedDate && <small>ยังขาดอยู่</small>}</td>
              <td className="srp-c-status" data-label="สถานะ"><span className={`srp-badge srp-badge-${state}`}>{SHORTAGE_STATES[state]}</span></td>
              <td data-label="หมายเหตุ">{noteOf(row) || "—"}</td>
              <td className="nowrap srp-c-actions"><button type="button" className="srp-link" onClick={() => startEdit(row)}>แก้ไข</button> <DeleteButton label={row.productName || row.id} onDelete={(reason) => remove(row, reason)} /></td>
            </tr>;
          })}</tbody></table></div>}
    </div>
  </section>;
}

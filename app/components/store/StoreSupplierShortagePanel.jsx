"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { bangkokDateOf } from "../../../lib/storeDailyReport.js";
import { recordDateWindow } from "../../../lib/storeClaimsProduction.js";
import { SHORTAGE_STATES, createRequestIdTracker, formatQty, shortageDays, shortageState, validateSupplierShortage } from "../../../lib/storeSupplierShortages.js";
import { DeleteButton, RangeBar, activeBranches, callApi, fmt, newRequestId, shortDate, useRange } from "./StoreRecordsPanels.jsx";
import "./StoreRecordsPanels.css";

const API = "/api/store/supplier-shortages";
const STATUS_FILTERS = [["", "ทุกสถานะ"], ["open", "ยังไม่เข้า (ยังขาด + เกินกำหนด)"], ["short", SHORTAGE_STATES.short], ["overdue", SHORTAGE_STATES.overdue], ["received", SHORTAGE_STATES.received]];
const emptyForm = (today, branchCode = "") => ({ shortageDate: today, branchCode, sku: "", productName: "", qty: "", unit: "", supplier: "", prNumber: "", prDate: "", poNumber: "", poDate: "", expectedDate: "", receivedDate: "", reason: "", note: "" });
const formOf = (row) => ({ shortageDate: row.shortageDate || "", branchCode: row.branchCode || "", sku: row.sku || "", productName: row.productName || "", qty: row.qty == null ? "" : String(row.qty), unit: row.unit || "", supplier: row.supplier || "", prNumber: row.prNumber || "", prDate: row.prDate || "", poNumber: row.poNumber || "", poDate: row.poDate || "", expectedDate: row.expectedDate || "", receivedDate: row.receivedDate || "", reason: row.reason || "", note: row.note || "" });
const dayText = (row, today) => { const days = shortageDays(row, today); return days == null ? "—" : `${fmt(days)} วัน`; };
const withDate = (number, date) => (number || date ? <>{number || "—"}{date && <small>{shortDate(date)}</small>}</> : "—");

export function StoreSupplierShortagePanel({ apiFetch, settings, title = "สินค้าขาดจาก Supplier", showHeading = true }) {
  const [today] = useState(() => bangkokDateOf(new Date().toISOString()));
  const { range, setRange, presets } = useRange(today);
  const [rows, setRows] = useState([]);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [loadError, setLoadError] = useState("");
  const [form, setForm] = useState(() => emptyForm(today));
  const [editing, setEditing] = useState(null);
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const requestIds = useRef(null);
  const generation = useRef(0);
  const branches = activeBranches(settings);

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
  const formState = form.shortageDate ? shortageState(form, today) : "";

  const reset = (branchCode = form.branchCode) => { setEditing(null); changeForm(emptyForm(today, branchCode)); };

  const save = async (event) => {
    event.preventDefault();
    const checked = validateSupplierShortage(form, { settings, keep: editing, today });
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
    const state = shortageState(row, today);
    if (status === "open" ? state === "received" : status && state !== status) return false;
    return !needle || [row.productName, row.sku, row.supplier, row.prNumber, row.poNumber].some((value) => String(value || "").toLowerCase().includes(needle));
  });
  const openCount = rows.filter((row) => shortageState(row, today) !== "received").length;
  const overdueCount = rows.filter((row) => shortageState(row, today) === "overdue").length;
  const branchName = (code) => branches.find((b) => b.code === code)?.name || code || "—";

  return <section className="srp" aria-label={title}>
    <header className="srp-head"><div>{showHeading && <h2>{title}</h2>}<p>บันทึกสินค้าที่ขาดจาก Supplier พร้อมเลขที่ PR / PO กำหนดสินค้าเข้า และจำนวนวันที่ขาด · 1 รายการ = สินค้า 1 ชนิด</p></div></header>

    <div className="srp-card">
      <h3>{editing ? `แก้ไข ${editing.productName}` : "เพิ่มสินค้าขาดจาก Supplier"}</h3>
      <form onSubmit={save} className="srp-form">
        <div className="srp-fields">
          <label>วันที่เริ่มขาด<input type="date" required value={form.shortageDate} min={minDate} max={today} onChange={set("shortageDate")} /></label>
          <label>คลัง / สาขา<select required value={form.branchCode} onChange={set("branchCode")}><option value="">เลือกคลัง / สาขา</option>{branches.map((b) => <option key={b.code} value={b.code}>{b.code} {b.name}</option>)}</select></label>
          <label>รหัสสินค้า (ไม่บังคับ)<input value={form.sku} maxLength={60} onChange={set("sku")} /></label>
          <label className="srp-wide">ชื่อสินค้า<input required value={form.productName} maxLength={200} onChange={set("productName")} /></label>
          <label>จำนวนที่ขาด (ไม่บังคับ)<input inputMode="decimal" value={form.qty} onChange={set("qty")} /></label>
          <label>หน่วย (ไม่บังคับ)<input value={form.unit} maxLength={30} onChange={set("unit")} /></label>
          <label className="srp-wide">Supplier<input required value={form.supplier} maxLength={160} onChange={set("supplier")} /></label>
          <label>เลขที่ PR<input value={form.prNumber} maxLength={60} onChange={set("prNumber")} /></label>
          <label>วันที่แจ้งขอสั่งซื้อ (PR)<input type="date" value={form.prDate} min={minDate} max={today} onChange={set("prDate")} /></label>
          <label>เลขที่ PO<input value={form.poNumber} maxLength={60} onChange={set("poNumber")} /></label>
          <label>วันที่ใบสั่งซื้อ (PO)<input type="date" value={form.poDate} max={today} min={form.prDate || minDate} onChange={set("poDate")} /></label>
          <label>กำหนดการสินค้าเข้า<input type="date" value={form.expectedDate} onChange={set("expectedDate")} /></label>
          <label>สินค้าเข้าจริง (เมื่อรับของแล้ว)<input type="date" value={form.receivedDate} max={today} min={form.shortageDate || undefined} onChange={set("receivedDate")} /></label>
          <label className="srp-wide">หมายเหตุ / ขาดเนื่องจาก<input required value={form.reason} maxLength={1000} placeholder="เช่น Supplier ผลิตไม่ทัน / วัตถุดิบขาดตลาด" onChange={set("reason")} /></label>
          <label className="srp-wide">หมายเหตุเพิ่มเติม (ไม่บังคับ)<input value={form.note} maxLength={1000} onChange={set("note")} /></label>
        </div>
        <p className="srp-days" role="status">{formDays == null ? "ใส่วันที่เริ่มขาดเพื่อดูจำนวนวัน" : <>ขาด <b>{fmt(formDays)}</b> วัน{formState && <span className={`srp-badge srp-badge-${formState}`}>{SHORTAGE_STATES[formState]}</span>}{!form.receivedDate && <small> · นับถึงวันนี้ จนกว่าจะบันทึกวันที่สินค้าเข้าจริง</small>}</>}</p>
        {error && <p className="srp-error" role="alert">{error}</p>}
        {message && <p className="srp-message" role="status">{message}</p>}
        <div className="srp-actions"><button type="submit" className="srp-primary" disabled={saving}>{saving ? "กำลังบันทึก…" : editing ? "บันทึกการแก้ไข" : "บันทึก"}</button>{editing && <button type="button" className="srp-secondary" onClick={() => reset()}>ยกเลิกแก้ไข</button>}</div>
      </form>
    </div>

    <div className="srp-card">
      <div className="srp-list-head"><h3>รายการสินค้าขาด</h3><span>{busy || loadError ? "ข้อมูลยังไม่พร้อมใช้งาน" : `ยังไม่เข้า ${fmt(openCount)} รายการ · เกินกำหนด ${fmt(overdueCount)} รายการ`}</span></div>
      <RangeBar range={range} setRange={setRange} presets={presets} busy={busy} onRefresh={load} />
      <p className="srp-muted">ช่วงวันที่กรองตามวันที่เริ่มขาด · รายการที่ยังไม่เข้าแสดงเสมอไม่ว่าจะเริ่มขาดเมื่อไหร่</p>
      <div className="srp-filters">
        <label>สถานะ<select value={status} onChange={(e) => setStatus(e.target.value)}>{STATUS_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label>ค้นหา<input type="search" value={search} placeholder="สินค้า / รหัส / Supplier / PR / PO" onChange={(e) => setSearch(e.target.value)} /></label>
      </div>
      {loadError ? <p role="alert" className="srp-error">{loadError} <button type="button" onClick={load}>ลองอีกครั้ง</button></p> : busy ? <p className="srp-muted" role="status">กำลังโหลด…</p> : !list.length ? <p className="srp-empty">ไม่พบรายการสินค้าขาดจาก Supplier ตามเงื่อนไขนี้</p> :
        <div className="srp-table-wrap"><table className="srp-table srp-cards"><thead><tr><th>วันที่เริ่มขาด</th><th>สินค้า</th><th className="num">จำนวน</th><th>Supplier</th><th>PR</th><th>PO</th><th>กำหนดเข้า</th><th>เข้าจริง</th><th className="num">ขาดกี่วัน</th><th>สถานะ</th><th>หมายเหตุ</th><th>จัดการ</th></tr></thead>
          <tbody>{list.map((row) => {
            const state = shortageState(row, today);
            return <tr key={row.id}>
              <td className="nowrap" data-label="เริ่มขาด">{shortDate(row.shortageDate)}</td>
              <td className="srp-c-product">{row.productName}{row.sku && <small>{row.sku}</small>}{row.branchCode && <small>{branchName(row.branchCode)}</small>}</td>
              <td className="num nowrap" data-label="จำนวน">{row.qty == null ? "—" : `${formatQty(row.qty)} ${row.unit || ""}`}</td>
              <td data-label="Supplier">{row.supplier}</td>
              <td className="nowrap" data-label="PR">{withDate(row.prNumber, row.prDate)}</td>
              <td className="nowrap" data-label="PO">{withDate(row.poNumber, row.poDate)}</td>
              <td className="nowrap" data-label="กำหนดเข้า">{row.expectedDate ? shortDate(row.expectedDate) : "—"}</td>
              <td className="nowrap" data-label="เข้าจริง">{row.receivedDate ? shortDate(row.receivedDate) : "—"}</td>
              <td className="num nowrap srp-c-days" data-label="ขาดกี่วัน">{dayText(row, today)}{!row.receivedDate && <small>ยังขาดอยู่</small>}</td>
              <td className="srp-c-status" data-label="สถานะ"><span className={`srp-badge srp-badge-${state}`}>{SHORTAGE_STATES[state]}</span></td>
              <td data-label="หมายเหตุ">{row.reason}{row.note && <small>{row.note}</small>}</td>
              <td className="nowrap srp-c-actions"><button type="button" className="srp-link" onClick={() => startEdit(row)}>แก้ไข</button> <DeleteButton label={row.productName} onDelete={(reason) => remove(row, reason)} /></td>
            </tr>;
          })}</tbody></table></div>}
    </div>
  </section>;
}

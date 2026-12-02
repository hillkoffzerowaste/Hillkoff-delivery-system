// Stock shortage register (สินค้าขาดจากสต๊อค): one record = one product with its PR / PO trail, typed in by store staff.
// Separate from the transfer-based case register (store_cases). Pure and client-safe: validation and day counting
// shared by the route, the panel and the warehouse dashboard.
import { bangkokToday, isDateKey, recordDateWindow } from "./storeClaimsProduction.js";

export const STORE_SUPPLIER_SHORTAGES_COLLECTION = "store_supplier_shortages";

const DAY_MS = 86_400_000;
const TEXT_LIMITS = { sku: 60, productName: 200, prNumber: 60, poNumber: 60, note: 1000 };
const DATE_FIELDS = ["prDate", "poDate", "receivedDate"];
export const SUPPLIER_SHORTAGE_INPUT_FIELDS = [...Object.keys(TEXT_LIMITS), ...DATE_FIELDS];

// Keys of the record shape this module had before the PR/PO redesign; a tab still on the old bundle sends them.
const LEGACY_INPUT_FIELDS = ["shortageDate", "branchCode", "supplier", "qty", "unit", "expectedDate", "reason"];

export const SHORTAGE_STATES = {
  short: "ยังขาด",
  received: "เข้าแล้ว"
};

const failure = (error) => ({ ok: false, error, status: 400 });

// Whole days from one YYYY-MM-DD to another (exclusive of the start day: 1 Dec → 3 Dec = 2). null on bad input.
function dayDiff(fromKey, toKey) {
  if (!isDateKey(fromKey) || !isDateKey(toKey)) return null;
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / DAY_MS);
}

// Days short: prDate (the day the purchase was requested) → receivedDate, or → `today` while still short.
// Never negative; null without a valid PR date (e.g. a record saved under the older shape).
export function shortageDays(row, today = bangkokToday()) {
  const end = String(row?.receivedDate || "") || today;
  const days = dayDiff(String(row?.prDate || ""), end);
  return days === null ? null : Math.max(0, days);
}

export function shortageState(row) {
  return row?.receivedDate ? "received" : "short";
}

function readText(raw, key, { required = false, label }) {
  const value = raw[key];
  if (value === undefined || value === null) return required ? { error: `กรุณาใส่${label}` } : { value: "" };
  if (typeof value !== "string") return { error: `${label}ไม่ถูกต้อง` };
  const clean = value.trim().replace(/\s+/g, " ");
  if (!clean && required) return { error: `กรุณาใส่${label}` };
  if (clean.length > TEXT_LIMITS[key]) return { error: `${label}ยาวเกิน ${TEXT_LIMITS[key]} ตัวอักษร` };
  return { value: clean };
}

// `min` guards typos like 2016; a stored value may be kept unchanged when editing.
function readDate(raw, key, { required = false, label, today, min, keep = null }) {
  const value = raw[key];
  if (value === undefined || value === null || value === "") return required ? { error: `กรุณาใส่${label}` } : { value: "" };
  if (typeof value !== "string" || !isDateKey(value)) return { error: `${label}ไม่ถูกต้อง` };
  if (value > today) return { error: `${label}ต้องไม่เกินวันนี้` };
  if (value < min && keep?.[key] !== value) return { error: `${label}ต้องไม่เก่าเกิน 2 ปี` };
  return { value };
}

// `keep` = the stored record when editing (its stored dates stay valid even if now older than the window).
// Server-only fields (createdAt, deletedAt, ...), fields of the older record shape and any other unknown key are
// rejected, never copied.
export function validateSupplierShortage(input, { keep = null, today = bangkokToday() } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return failure("ข้อมูลไม่ถูกต้อง");
  if (Object.keys(input).some((key) => LEGACY_INPUT_FIELDS.includes(key))) return failure("หน้านี้เป็นเวอร์ชันเก่า กรุณารีเฟรชหน้าแล้วกรอกใหม่");
  const unknown = Object.keys(input).filter((key) => !SUPPLIER_SHORTAGE_INPUT_FIELDS.includes(key));
  if (unknown.length) return failure(`ไม่รองรับข้อมูล: ${unknown.slice(0, 5).join(", ")}`);

  const min = recordDateWindow(today).min;
  const value = {};
  const steps = [
    ["sku", () => readText(input, "sku", { required: true, label: "รหัสสินค้า" })],
    ["productName", () => readText(input, "productName", { required: true, label: "ชื่อสินค้า" })],
    ["prNumber", () => readText(input, "prNumber", { required: true, label: "เลขเอกสาร PR" })],
    ["prDate", () => readDate(input, "prDate", { required: true, label: "วันที่ขอสั่งซื้อ", today, min, keep })],
    ["poNumber", () => readText(input, "poNumber", { required: true, label: "เลขที่เอกสาร PO" })],
    ["poDate", () => readDate(input, "poDate", { required: true, label: "วันที่สั่งซื้อสินค้า", today, min, keep })],
    ["receivedDate", () => readDate(input, "receivedDate", { label: "สินค้าเข้าวันที่", today, min, keep })],
    ["note", () => readText(input, "note", { required: true, label: "หมายเหตุ" })]
  ];
  for (const [key, read] of steps) {
    const result = read();
    if (result.error) return failure(result.error);
    value[key] = result.value;
  }
  value.sku = value.sku.toUpperCase();

  if (value.poDate < value.prDate) return failure("วันที่สั่งซื้อสินค้าต้องไม่ก่อนวันที่ขอสั่งซื้อ");
  if (value.receivedDate && value.receivedDate < value.poDate) return failure("สินค้าเข้าวันที่ต้องไม่ก่อนวันที่สั่งซื้อสินค้า");
  return { ok: true, value };
}

// One request id per save attempt: reused while the form is unchanged (a retry after a lost response
// returns the stored record), dropped on any edit so changed content is never swallowed by an old id.
export function createRequestIdTracker(makeId) {
  let current = "";
  return { get: () => (current ||= makeId()), clear: () => { current = ""; } };
}

// KPI figures over the open and received rows.
// open: rows still short (each with days); received: rows received inside the range (each with days).
export function summarizeSupplierShortageRows(open, received) {
  const longest = open.reduce((best, row) => (row.days != null && (!best || row.days > best.days) ? row : best), null);
  const known = received.filter((row) => row.days != null);
  return {
    open: open.length,
    received: received.length,
    avgDaysReceived: known.length ? Math.round((known.reduce((sum, row) => sum + row.days, 0) / known.length) * 10) / 10 : null,
    longestOpen: longest
  };
}

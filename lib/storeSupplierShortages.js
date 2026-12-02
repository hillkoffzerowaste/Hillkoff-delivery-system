// Supplier shortage register (สินค้าขาดจาก Supplier): one record = one product that the supplier did not deliver,
// entered by store staff with its PR / PO trail. Separate from the transfer-based case register (store_cases).
// Pure and client-safe: validation and day counting shared by the route, the panel and the warehouse dashboard.
import { bangkokToday, branchFor, isDateKey, parseAmount, recordDateWindow } from "./storeClaimsProduction.js";

export const STORE_SUPPLIER_SHORTAGES_COLLECTION = "store_supplier_shortages";

const DAY_MS = 86_400_000;
const TEXT_LIMITS = { sku: 60, productName: 200, unit: 30, supplier: 160, prNumber: 60, poNumber: 60, reason: 1000, note: 1000 };
const DATE_FIELDS = ["shortageDate", "prDate", "poDate", "expectedDate", "receivedDate"];
export const SUPPLIER_SHORTAGE_INPUT_FIELDS = ["branchCode", "qty", ...Object.keys(TEXT_LIMITS), ...DATE_FIELDS];

export const SHORTAGE_STATES = {
  short: "ยังขาด",
  overdue: "เกินกำหนด",
  received: "เข้าแล้ว"
};

const failure = (error) => ({ ok: false, error, status: 400 });

// Whole days from one YYYY-MM-DD to another (exclusive of the start day: 1 Dec → 3 Dec = 2). null on bad input.
function dayDiff(fromKey, toKey) {
  if (!isDateKey(fromKey) || !isDateKey(toKey)) return null;
  return Math.round((Date.parse(`${toKey}T00:00:00Z`) - Date.parse(`${fromKey}T00:00:00Z`)) / DAY_MS);
}

// Days short: shortageDate → receivedDate, or → `today` while still short. Never negative; null without a valid start.
export function shortageDays(row, today = bangkokToday()) {
  const start = String(row?.shortageDate || "");
  const end = String(row?.receivedDate || "") || today;
  const days = dayDiff(start, end);
  return days === null ? null : Math.max(0, days);
}

export function shortageState(row, today = bangkokToday()) {
  if (row?.receivedDate) return "received";
  if (row?.expectedDate && row.expectedDate < today) return "overdue";
  return "short";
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
function readDate(raw, key, { required = false, label, today = null, min = "", keep = null }) {
  const value = raw[key];
  if (value === undefined || value === null || value === "") return required ? { error: `กรุณาใส่${label}` } : { value: "" };
  if (typeof value !== "string" || !isDateKey(value)) return { error: `${label}ไม่ถูกต้อง` };
  if (today && value > today) return { error: `${label}ต้องไม่เกินวันนี้` };
  if (min && value < min && keep?.[key] !== value) return { error: `${label}ต้องไม่เก่าเกิน 2 ปี` };
  return { value };
}

// `keep` = the stored record when editing (only its branch may stay even if no longer a main branch).
// Server-only fields (createdAt, deletedAt, ...) and any other unknown key are rejected, never copied.
export function validateSupplierShortage(input, { settings, keep = null, today = bangkokToday() } = {}) {
  if (!input || typeof input !== "object" || Array.isArray(input)) return failure("ข้อมูลไม่ถูกต้อง");
  const unknown = Object.keys(input).filter((key) => !SUPPLIER_SHORTAGE_INPUT_FIELDS.includes(key));
  if (unknown.length) return failure(`ไม่รองรับข้อมูล: ${unknown.slice(0, 5).join(", ")}`);

  const value = {};
  const min = recordDateWindow(today).min;
  const steps = [
    ["shortageDate", () => readDate(input, "shortageDate", { required: true, label: "วันที่เริ่มขาด", today, min, keep })],
    ["productName", () => readText(input, "productName", { required: true, label: "ชื่อสินค้า" })],
    ["sku", () => readText(input, "sku", { label: "รหัสสินค้า" })],
    ["unit", () => readText(input, "unit", { label: "หน่วย" })],
    ["supplier", () => readText(input, "supplier", { required: true, label: " Supplier" })],
    ["prNumber", () => readText(input, "prNumber", { label: "เลขที่ PR" })],
    ["prDate", () => readDate(input, "prDate", { label: "วันที่แจ้งขอสั่งซื้อ (PR)", today, min, keep })],
    ["poNumber", () => readText(input, "poNumber", { label: "เลขที่ PO" })],
    ["poDate", () => readDate(input, "poDate", { label: "วันที่ใบสั่งซื้อ (PO)", today, min, keep })],
    ["expectedDate", () => readDate(input, "expectedDate", { label: "กำหนดการสินค้าเข้า" })],
    ["receivedDate", () => readDate(input, "receivedDate", { label: "วันที่สินค้าเข้าจริง", today })],
    ["reason", () => readText(input, "reason", { required: true, label: "หมายเหตุที่ขาด" })],
    ["note", () => readText(input, "note", { label: "หมายเหตุเพิ่มเติม" })]
  ];
  for (const [key, read] of steps) {
    const result = read();
    if (result.error) return failure(result.error.trim());
    value[key] = result.value;
  }
  if (value.sku) value.sku = value.sku.toUpperCase();

  if (value.prDate && value.poDate && value.poDate < value.prDate) return failure("วันที่ PO ต้องไม่ก่อนวันที่ PR");
  if (value.receivedDate && value.receivedDate < value.shortageDate) return failure("วันที่สินค้าเข้าจริงต้องไม่ก่อนวันที่เริ่มขาด");

  let qty = null;
  if (input.qty !== undefined && input.qty !== null && input.qty !== "") {
    qty = typeof input.qty === "number" || typeof input.qty === "string" ? parseAmount(input.qty) : Number.NaN;
    if (qty === null || Number.isNaN(qty) || !(qty > 0) || qty > 1e7) return failure("จำนวนที่ขาดต้องเป็นตัวเลขมากกว่า 0");
    qty = Math.round(qty * 100) / 100;
  }

  const picked = branchFor(settings, input.branchCode, { required: true, keepCode: keep?.branchCode });
  if (picked.error) return failure(picked.error);
  return { ok: true, value: { ...value, qty, branchCode: picked.branch.code, branchName: picked.branch.name } };
}

// Quantity text: up to 2 decimals, no trailing zeros (0.25 → "0.25", 24 → "24").
export const formatQty = (qty) => (qty == null || !Number.isFinite(Number(qty)) ? "—" : Number(qty).toLocaleString("th-TH", { maximumFractionDigits: 2 }));

// One request id per save attempt: reused while the form is unchanged (a retry after a lost response
// returns the stored record), dropped on any edit so changed content is never swallowed by an old id.
export function createRequestIdTracker(makeId) {
  let current = "";
  return { get: () => (current ||= makeId()), clear: () => { current = ""; } };
}

// KPI figures over any subset of rows (the dashboard filters by branch scope first).
// open: rows still short (each with days/overdue); received: rows received inside the range (each with days).
export function summarizeSupplierShortageRows(open, received) {
  const longest = open.reduce((best, row) => (row.days != null && (!best || row.days > best.days) ? row : best), null);
  const known = received.filter((row) => row.days != null);
  return {
    open: open.length,
    overdue: open.filter((row) => row.overdue).length,
    received: received.length,
    avgDaysReceived: known.length ? Math.round((known.reduce((sum, row) => sum + row.days, 0) / known.length) * 10) / 10 : null,
    longestOpen: longest
  };
}

"use client";
import StoreCasesPanel from "./components/store/StoreCasesPanel";
import { StoreClaimsPanel, StoreProductionPanel } from "./components/store/StoreRecordsPanels";
import { StoreSupplierShortagePanel } from "./components/store/StoreSupplierShortagePanel";

import { useCallback, useEffect, useMemo, useState, useRef } from "react";
import { getFirebaseAuth, getFirestoreDb, fb, fbLogout, onFirebaseAuthStateChanged, onFirebaseIdTokenChanged, signInWithStaffCredentials, getFcmToken } from "../lib/firebaseClient";
import { HILLKOFF_VEHICLES, findDefaultVehicleForDriver, findVehicleById } from "../lib/vehicleMaster";
import { CUSTOMER_SEARCH_DEBOUNCE_MS, FIRESTORE_HIDDEN_GRACE_MS, REPORT_REFRESH_INTERVALS, getOrdersSyncMode, needsActiveOrdersQuery, needsRouteTasksRealtime, recentOrdersLimit, selectedReportDateRange, shouldPauseFirestoreSync } from "../lib/firestoreReadPolicy";
import { authenticatedFetch } from "../lib/authenticatedFetch";
import { filterPackReports, selectPackBatch } from "../lib/packReportHistory";
import OutstationQrScannerDialog from "./components/OutstationQrScannerDialog";
import OperationsKpiFilters from "./components/OperationsKpiFilters";
import { resolveKpiPeriod, isInKpiPeriod } from "../lib/operationsKpiPeriod";
import StoreTransferPanel from "./components/store/StoreTransferPanel";
import StoreAuditPanel from "./components/store/StoreAuditPanel";
import StoreOverviewPanel from "./components/store/StoreOverviewPanel";
import StoreDailyReport from "./components/store/StoreDailyReport";
import StoreSettingsPanel from "./components/store/StoreSettingsPanel";
import { STORE_SETTINGS_TAB_ID, getActiveStoreStaff, getDefaultStoreSettings, getEnabledStoreModules, getFirstEnabledStoreTab, normalizeStoreSettings, resolveStoreDisplayTab } from "../lib/storeSettings";
import {
  initialPreparationStatuses,
  isChiangmaiPreparationOrder,
  isOutstationOrder,
  resolveNextRoundDate
} from "../lib/preparationWorkflow";
import { isDriverQueueVisibleToDriver } from "../lib/driverQueuePolicy";
import { isSalesDispatchActivityOnDate } from "../lib/salesDispatchActivity";
import { canPackTakeOverStoreCheck, getPackStoreCheckingOrders } from "../lib/packStoreChecking";
import { isClosedByStore } from "../lib/storeReportStats";
import { getPackDriverQueueOrders } from "../lib/packDriverQueue";
import BookingNumberInput from "./components/BookingNumberInput.jsx";
import { applyCustomerDeliveryDefault, customerDefaultAppliesToTab, customerDefaultDeliveryMethod } from "../lib/customerDeliveryPreference";
import {
  AlertTriangle,
  ArrowLeftRight,
  Camera,
  Car,
  ChartNoAxesCombined,
  CheckCircle2,
  ClipboardCheck,
  ClipboardList,
  Clock3,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderSync,
  MessageSquare,
  Navigation,
  Package,
  PackagePlus,
  PackageX,
  Pencil,
  Phone,
  RefreshCw,
  Search,
  SearchCheck,
  Settings,
  Siren,
  Store,
  Upload,
  UserCheck,
  Wrench,
  XCircle,
  Factory,
  Undo2
} from "lucide-react";




const STORE_KEY = "hillkoff-delivery-ops:v2";
const initialDrivers = [];

const ZONES = ["เมืองเชียงใหม่", "แม่ริม", "สันกำแพง", "ดอยสะเก็ด", "หางดง", "สันป่าตอง", "ลำพูน", "ลำปาง", "เชียงราย", "พะเยา"];
const STATUS = ["รอคนขับรับ", "กำลังส่ง", "กำลังจัดส่ง", "ส่งสำเร็จ", "ติดปัญหา", "ยกเลิก"];
const WORKFLOW_STATUS_META = {
  pending: { label: "รอรับงาน", tone: "waiting" },
  blocked: { label: "รอสโตร์ตรวจ", tone: "neutral" },
  working: { label: "กำลังดำเนินการ", tone: "active" },
  waiting: { label: "รอสินค้า", tone: "waiting" },
  partial: { label: "สินค้าไม่ครบ", tone: "warning" },
  returned: { label: "ส่งกลับตรวจสอบ", tone: "danger" },
  wrong: { label: "จัดสินค้าผิด", tone: "danger" },
  checked: { label: "ตรวจครบแล้ว", tone: "done" },
  skipped: { label: "ไม่ผ่านขั้นตอนนี้", tone: "neutral" },
  draft: { label: "ฉบับร่าง", tone: "neutral" },
  saved: { label: "บันทึกแล้ว", tone: "done" }
};

// Pack check result of a booking/online preparation report, as the store sees it.
const PACK_REPORT_LABELS = { pending: "รอตรวจ", checked: "ตรวจครบ", partial: "ของไม่ครบ / รอของ", returned: "ส่งกลับสโตร์", wrong: "จัดสินค้าผิด", blocked: "ยังไม่ส่งตรวจ" };
const packReportLabel = (item) => (item?.packStatus === "checked" && item?.packAutoConfirmed ? "ครบอัตโนมัติ (ผ่านวัน)" : PACK_REPORT_LABELS[item?.packStatus] || item?.packStatus || "");
// The store closed the report's case after the pack room's last result: the report is finished.
const closedByStore = (item) => isClosedByStore(item);

async function createLinePhotoSheet(files, title = "หลักฐานการปฏิบัติงาน") {
  const sourceFiles = Array.from(files || []).filter((file) => file?.type?.startsWith("image/")).slice(0, 5);
  if (!sourceFiles.length || typeof document === "undefined") return null;
  const loadImage = (file) => new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(url); resolve(image); };
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error("ไม่สามารถอ่านรูปภาพได้")); };
    image.src = url;
  });
  try {
    const images = await Promise.all(sourceFiles.map(loadImage));
    const columns = images.length === 1 ? 1 : 2;
    const rows = Math.ceil(images.length / columns);
    const canvasWidth = 3072;
    const padding = 36;
    const headerHeight = 204;
    const gap = 21;
    const cellWidth = (canvasWidth - (padding * 2) - (gap * (columns - 1))) / columns;
    const cellHeight = columns === 1 ? 2304 : 1080;
    const canvas = document.createElement("canvas");
    canvas.width = canvasWidth;
    canvas.height = headerHeight + padding + (rows * cellHeight) + ((rows - 1) * gap) + padding;
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = "#174b49";
    context.fillRect(0, 0, canvas.width, headerHeight);
    context.fillStyle = "#ffffff";
    context.font = "700 69px sans-serif";
    context.fillText("Hillkoff Delivery · หลักฐานภาพ", padding, 84);
    context.font = "500 48px sans-serif";
    context.fillText(String(title).slice(0, 80), padding, 156);
    images.forEach((image, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const x = padding + (column * (cellWidth + gap));
      const y = headerHeight + padding + (row * (cellHeight + gap));
      context.fillStyle = "#f8fafc";
      context.fillRect(x, y, cellWidth, cellHeight);
      const scale = Math.min(cellWidth / image.width, cellHeight / image.height);
      const width = image.width * scale;
      const height = image.height * scale;
      context.drawImage(image, x + ((cellWidth - width) / 2), y + ((cellHeight - height) / 2), width, height);
      context.fillStyle = "rgba(23, 75, 73, .9)";
      context.fillRect(x, y, 117, 87);
      context.fillStyle = "#ffffff";
      context.font = "700 48px sans-serif";
      context.fillText(String(index + 1), x + 42, y + 60);
    });
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.95));
    return blob ? new File([blob], `hillkoff-proof-${Date.now()}.jpg`, { type: "image/jpeg" }) : null;
  } catch {
    return null;
  }
}
function WorkflowStatus({ role, status }) {
  const meta = WORKFLOW_STATUS_META[status] || { label: status || "ยังไม่ระบุ", tone: "neutral" };
  const prefix = role === "store" ? "สโตร์: " : role === "pack" ? "ห้องแพ็ค: " : "";
  return <span className={`status-chip status-${meta.tone}`}>{prefix}{meta.label}</span>;
}

function skipsStoreCheck(order) {
  return order?.workflowType === "direct_pack" || order?.workflowType === "direct_driver";
}

function storeStatusLabel(order) {
  if (order?.workflowType === "direct_driver") return "ข้ามขั้นตอน (ส่งตรงคนขับ)";
  if (order?.workflowType === "direct_pack") return "ข้ามขั้นตอน (ส่งตรงห้องแพ็ค)";
  return WORKFLOW_STATUS_META[order?.storeStatus]?.label || order?.storeStatus || "ยังไม่ระบุ";
}

const TAB_TITLES = {
  "store-booking": "ใบสั่งจอง · สโตร์",
  "store-online": "ใบขายออนไลน์ · สโตร์",
  "store-dashboard": "รายงานประจำวัน · สโตร์",
  "store-transfer": "ใบโอนสินค้า · สโตร์",
  "store-audit": "Internal Audit · สโตร์",
  "store-overview": "รายงานแดชบอร์ด · สโตร์",
  "store-shortage": "เคสปัญหา · สโตร์",
  "store-claims": "เคลมสินค้า · สโตร์",
  "store-production": "การผลิตสินค้า · สโตร์",
  "store-supplier-shortage": "สินค้าขาดจากสต๊อค · สโตร์",
  "store-settings": "ตั้งค่าสโตร์",
  "pack-work": "ออเดอร์เชียงใหม่/ใกล้เคียง · ห้องแพ็ค",
  "pack-outstation": "ออเดอร์ต่างจังหวัด · ห้องแพ็ค",
  "pack-booking": "ใบสั่งจอง · ห้องแพ็ค",
  "pack-online": "ออเดอร์ออนไลน์ · ห้องแพ็ค",
  "pack-dashboard": "รายงาน KPI ห้องแพ็ค"
};

const STORE_NAV_ICONS = {
  "store-booking": FileText,
  "store-online": FileSpreadsheet,
  "store-dashboard": ClipboardList,
  "store-transfer": ArrowLeftRight,
  "store-audit": ClipboardCheck,
  "store-shortage": ClipboardList,
  "store-claims": Undo2,
  "store-production": Factory,
  "store-supplier-shortage": PackageX,
  "store-overview": ChartNoAxesCombined
};









const initialCustomers = [];

const initialOrders = [];

function defaultState() {
  return {
    customers: initialCustomers,
    orders: initialOrders,
    routeTasks: [],
    drivers: initialDrivers,
    auth: { role: "", name: "", phone: "", driverId: "", email: "", token: "" },
    loginHistory: [],
    onlineDrivers: {},
    driverLocations: {},
    lastSyncTime: null
  };
}

const STAFF_ROLES = new Set(["store", "pack"]);

async function verifyStaffSession(user) {
  const idToken = await user.getIdToken();
  const res = await fetch("/api/auth/validate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken }) });
  const json = await res.json();
  if (!res.ok || !json?.valid || !STAFF_ROLES.has(json?.data?.role)) return null;
  const { role, name, phone, email } = json.data;
  return { ...defaultState().auth, uid: user.uid, role, name: name || "", phone: phone || "", email: email || "", token: idToken };
}

function money(value) {
  return Number(value || 0).toLocaleString("th-TH");
}

function todayText() {
  return new Date().toLocaleDateString("th-TH", { year: "numeric", month: "short", day: "numeric" });
}

function formatThaiDateTime(dateLike) {
  return new Date(dateLike).toLocaleString("th-TH", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function isSameLocalDay(a, b) {
  if (!a || !b) return false;
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function generateOrderId() {
  const now = new Date();
  const datePart = now.toISOString().slice(2, 10).replaceAll("-", "");
  const timePart = [
    now.getHours(),
    now.getMinutes(),
    now.getSeconds(),
    now.getMilliseconds()
  ].map((part, index) => String(part).padStart(index === 3 ? 3 : 2, "0")).join("");
  const randomPart = typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID().slice(0, 8).toUpperCase()
    : Math.random().toString(36).slice(2, 10).toUpperCase();

  return `DO-${datePart}-${timePart}-${randomPart}`;
}



function toServiceDateKey(dateLike) {
  const date = dateLike ? new Date(dateLike) : new Date();
  // YYYY-MM-DD in Asia/Bangkok
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Bangkok", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const y = parts.find((p) => p.type === "year")?.value || "1970";
  const m = parts.find((p) => p.type === "month")?.value || "01";
  const d = parts.find((p) => p.type === "day")?.value || "01";
  return `${y}-${m}-${d}`;
}

function digitsOnly(raw) {
  return String(raw || "").replace(/[^\d]/g, "");
}

function normalizeCustomerText(raw) {
  return String(raw || "")
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replace(/[\s\-_.(),/\\]+/g, " ");
}

function compactCustomerText(raw) {
  return normalizeCustomerText(raw).replace(/\s+/g, "");
}

function customerSearchValues(customer) {
  const fields = [
    customer?.id,
    customer?.name,
    customer?.contact,
    customer?.phone,
    customer?.zone,
    customer?.address,
    customer?.note
  ];
  return {
    text: normalizeCustomerText(fields.join(" ")),
    compact: compactCustomerText(fields.join(" ")),
    phone: digitsOnly(customer?.phone)
  };
}

function customerMatchesQuery(customer, rawQuery) {
  const query = normalizeCustomerText(rawQuery);
  if (!query) return true;
  const values = customerSearchValues(customer);
  const compactQuery = compactCustomerText(query);
  const phoneQuery = digitsOnly(rawQuery);
  const words = query.split(/\s+/).filter(Boolean);
  return (
    words.every((word) => values.text.includes(word) || values.compact.includes(compactCustomerText(word))) ||
    (compactQuery && values.compact.includes(compactQuery)) ||
    (phoneQuery.length >= 3 && values.phone.includes(phoneQuery))
  );
}

function customerNameKey(rawName) {
  return compactCustomerText(rawName);
}

function generateCustomerId() {
  const randomPart = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `C-${Date.now().toString(36).toUpperCase()}-${randomPart}`;
}

function formatWithCommas(rawDigits) {
  const d = digitsOnly(rawDigits);
  if (!d) return "";
  try {
    return new Intl.NumberFormat("en-US").format(Number(d));
  } catch {
    return d;
  }
}


function privacySafeName(name) {
  const value = String(name || "").trim();
  if (!value) return "";
  return value.split(/\s+/)[0] || value;
}



function ListSkeleton({ rows = 4 }) {
  return (
    <div className="skeleton-list" role="status" aria-live="polite" aria-label="กำลังโหลดข้อมูล">
      {Array.from({ length: rows }).map((_, index) => (
        <div className="skeleton skeleton-card" key={index} />
      ))}
    </div>
  );
}

function buildLineMessageForNewOrder(order) {
  const lines = [];
  lines.push("📦 มีออเดอร์ใหม่เข้าคิวเตรียมสินค้า");
  if (order?.id) lines.push(`งาน: ${order.id}`);
  if (order?.customerName) lines.push(`ลูกค้า: ${order.customerName}`);
  if (order?.zone) lines.push(`พื้นที่: ${order.zone}`);
  if (order?.address) lines.push(`ที่อยู่: ${order.address}`);
  if (order?.window) lines.push(`เวลา: ${order.window}`);
  if (order?.boxes != null) lines.push(`จำนวน: ${order.boxes} ${order.packageUnit === "bag" ? "ถุง" : "กล่อง"}`);
  if (order?.cod != null) lines.push(`COD: ฿${money(order.cod || 0)}`);
  if (order?.bookingNumber) lines.push(`ใบสั่งจอง: ${order.bookingNumber}`);
  if (order?.shippingCarrier) lines.push(`ขนส่งต่างจังหวัด: ${order.shippingCarrier}`);
  if (order?.salesNote) lines.push(`หมายเหตุ: ${order.salesNote}`);
  lines.push("กรุณาเปิดแอพเพื่อตรวจสอบงาน");
  return lines.join("\n");
}


async function dataUrlToFile(dataUrl, fileName) {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const ext = (blob.type || "image/jpeg").split("/").pop() || "jpg";
  return new File([blob], `${fileName}.${ext}`, { type: blob.type || "image/jpeg" });
}

function StoreMetricCard({ icon: Icon, title, value, suffix = "", description, tone = "var(--c-brand-dark)", onClick, active = false }) {
  const Component = onClick ? "button" : "div";
  return (
    <Component type={onClick ? "button" : undefined} className={`card stat-card${active ? " active" : ""}`} onClick={onClick}>
      <div className="stat-icon" style={{ color: tone, background: `${tone}17` }}><Icon size={20} /></div>
      <div>
        <div className="muted">{title}</div>
        <div className="stat-value">{value}{suffix}</div>
        <div className="small">{description}</div>
      </div>
    </Component>
  );
}

function OperationsKpiDashboard({ cards, completed, total, followUps, monthly, recentOrders, activities, reportActions, information, periodLabel, progressTitle = "ความคืบหน้าการตรวจสินค้า", progressLabel = "ตรวจเสร็จ" }) {
  const progress = total ? Math.round((completed / total) * 100) : 0;
  const remaining = Math.max(0, total - completed);
  const cardIcons = { "is-primary": Package, "is-amber": Clock3, "is-blue": SearchCheck, "is-green": CheckCircle2, "is-red": PackageX };
  return <div className="ops-kpi-dashboard ops-kpi-dashboard-v2">
    <div className="stats role-stats" aria-label={periodLabel ? `สรุปงาน ${periodLabel}` : "สรุปงานวันนี้"}>{cards.map((card) => { const Icon = cardIcons[card.tone] || Package; const tone = { "is-primary": "var(--c-info)", "is-amber": "var(--c-warn-dark)", "is-blue": "var(--c-info-dark)", "is-green": "var(--c-brand-dark)", "is-red": "var(--c-danger)" }[card.tone] || "var(--c-info)"; return <StoreMetricCard key={card.label} icon={Icon} title={card.label} value={card.value} suffix=" งาน" description={card.detail} tone={tone} />; })}</div>
    <div className="ops-dashboard-main"><section className="ops-progress-card"><div className="ops-section-heading"><div><h3>{progressTitle}</h3><p>{progressLabel} {completed} จาก {total} งาน</p></div><b>{progress}%</b></div><div className="ops-progress-track" role="progressbar" aria-label={progressTitle} aria-valuemin="0" aria-valuemax="100" aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div><div className="ops-progress-foot"><span>{progressLabel} {completed} จาก {total} งาน</span><b>เหลืออีก {remaining} งาน</b></div></section><section className="ops-follow-up-card"><div className="ops-section-heading"><div><h3>งานที่ต้องติดตาม</h3><p>สถานะที่ควรดำเนินการต่อ</p></div></div><div className="ops-follow-up-grid">{followUps.map((item) => <div key={item.label} className={item.value ? "is-alert" : "is-clear"}>{item.value ? <><span>{item.label}</span><b>{item.value} งาน</b></> : <><i aria-hidden="true"><CheckCircle2 size={15} className="i-inline" aria-hidden="true" /> </i><span>{item.emptyLabel}</span></>}</div>)}</div></section></div>
    <section className="ops-recent-orders"><div className="ops-section-heading"><div><h3>{periodLabel ? "ออเดอร์ล่าสุดในช่วงที่เลือก" : "ออเดอร์ล่าสุดวันนี้"}</h3><p>รายการล่าสุดจากข้อมูลที่มีอยู่ในระบบ</p></div></div><div className="ops-recent-list">{recentOrders.map((order) => <article key={order.id}><div><b>{order.bookingNumber || order.id}</b><span>{order.customerName || "ไม่ระบุลูกค้า"}</span></div><span className={`ops-order-status ${order.statusTone || "is-primary"}`}>{order.statusLabel}</span><small>{order.updatedAt ? formatThaiDateTime(order.updatedAt) : "ยังไม่มีเวลาอัปเดต"}</small></article>)}{!recentOrders.length && <p className="muted">{periodLabel ? "ไม่มีออเดอร์ในช่วงที่เลือก" : "ยังไม่มีออเดอร์ของวันนี้"}</p>}</div></section>
    <div className="ops-dashboard-footer"><section className="ops-month-summary"><h3>{periodLabel ? `สรุป ${periodLabel}` : "สรุปเดือนนี้"}</h3><div className="ops-month-summary-grid">{monthly.map((item) => <div key={item.label}><span>{item.label}</span><b>{item.value}{item.suffix || ""}</b></div>)}</div></section><section className="ops-activity-card"><div className="ops-section-heading"><div><h3>{periodLabel ? "Activity ในช่วงที่เลือก" : "Activity วันนี้"}</h3><p>{periodLabel ? "แสดงกิจกรรมล่าสุดไม่เกิน 50 รายการในช่วงที่เลือก" : "อ้างอิงจากประวัติการทำงานที่บันทึกไว้"}</p></div></div><div className="ops-activity-list">{activities.map((activity) => <article key={activity.id}><time>{activity.at ? new Date(activity.at).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", ...(periodLabel ? { day: "2-digit", month: "2-digit", year: "numeric" } : {}), hour: "2-digit", minute: "2-digit" }) : "-"}</time><div><b>{activity.title}</b>{activity.note && <span>{activity.note}</span>}</div></article>)}{!activities.length && <p className="muted">{periodLabel ? "ไม่มีกิจกรรมในช่วงที่เลือก" : "ยังไม่มีรายการเคลื่อนไหวของวันนี้"}</p>}</div></section>{reportActions && periodLabel && <section className="ops-report-actions"><h3>รายงาน {periodLabel}</h3><div><button className="secondary" onClick={reportActions.copyDaily}>คัดลอกรายงาน</button><button className="primary" onClick={reportActions.shareDaily}>แชร์รายงาน</button></div></section>}{reportActions && !periodLabel && <section className="ops-report-actions"><h3>รายงาน</h3><div><button className="secondary" onClick={reportActions.copyDaily}><ClipboardList size={15} className="i-inline" aria-hidden="true" /> คัดลอกวันนี้</button><button className="primary" onClick={reportActions.shareDaily}><Upload size={15} className="i-inline" aria-hidden="true" /> แชร์ LINE วันนี้</button><button className="secondary" onClick={reportActions.copyMonthly}><ClipboardList size={15} className="i-inline" aria-hidden="true" /> คัดลอกเดือนนี้</button><button className="primary" onClick={reportActions.shareMonthly}><Upload size={15} className="i-inline" aria-hidden="true" /> แชร์ LINE เดือนนี้</button></div></section>}</div>
    {information && <aside className="ops-information-note"><b>ℹ️ ข้อมูลระบบ</b><p>{information}</p></aside>}
  </div>;
}

function SalesNoteAlert({ order, compact = false }) {
  const note = String(order?.salesNote || "").trim();
  if (!note) return null;
  return <div className={`sales-note-alert${compact ? " is-compact" : ""}`} role="note" aria-label="หมายเหตุจากฝ่ายขาย">
    <b><FileText size={15} className="i-inline" aria-hidden="true" /> หมายเหตุจากฝ่ายขาย</b>
    <span>{note}</span>
  </div>;
}

function ReworkNotice({ order, compact = false }) {
  if (!order?.reworkRequired) return null;
  const route = order.reworkRoute === "store_route" ? "ผ่านสโตร์ก่อน แล้วเข้าห้องแพ็ค" : "ส่งตรงห้องแพ็ค";
  const nextStep = order.reworkStatus === "waiting_store" ? "รอสโตร์แก้ไขและยืนยัน" : order.reworkStatus === "waiting_pack" ? "รอห้องแพ็คแก้ไขและตรวจซ้ำ" : "รอดำเนินการตามขั้นตอน";
  return <div role="alert" aria-label="ออเดอร์ต้องส่งแก้ไข" style={{ background: compact ? "var(--c-accent-bg)" : "var(--c-danger-bg)", border: "1px solid var(--c-danger-light)", borderLeft: "5px solid var(--c-danger)", borderRadius: "8px", padding: compact ? "8px" : "10px", display: "grid", gap: "var(--sp-2)", color: "var(--c-danger-deep)", fontSize: "12px" }}>
    <b><span className="status-dot is-danger" aria-hidden="true" /> งานแก้ไขจากคนขับ · สินค้าไม่ครบ</b>
    <span><b>เส้นทาง:</b> {route} · <b>ขั้นตอนถัดไป:</b> {nextStep}</span>
    {order.reworkNote && <span><b>หมายเหตุ:</b> {order.reworkNote}</span>}
    {(order.reworkReportedBy || order.reworkReportedAt) && <small>แจ้งโดย {order.reworkReportedBy || "คนขับ"}{order.reworkReportedAt ? ` · ${formatThaiDateTime(order.reworkReportedAt)}` : ""}</small>}
  </div>;
}

function PackSalesOrderDetails({ order }) {
  const fields = [
    ["วันที่และเวลาเปิดออเดอร์", order.createdAt ? formatThaiDateTime(order.createdAt) : ""],
    ["ผู้เปิดออเดอร์", order.orderEntrySource === "pack_assist" ? `ห้องแพ็คช่วยคีย์: ${order.createdByName || order.salesName || "ห้องแพ็ค"}` : order.orderEntrySource === "store_assist" ? `สโตร์ช่วยคีย์: ${order.createdByName || order.salesName || "สโตร์"}` : `ฝ่ายขาย: ${order.createdByName || order.salesName || "-"}`],
    ["เลขที่ใบสั่งจอง", formatOrderBookingNumbers(order) || (order.bookingNumberMissing ? "ยังไม่ระบุ · ติดตามด้วยเลขออเดอร์" : "")], ["ลูกค้า", order.customerName], ["โทร", order.customerPhone], ["โซน", order.zone], ["ที่อยู่", order.address],
    ["ช่วงเวลา", order.window], ["จำนวน", order.boxes != null ? `${order.boxes} ${order.packageUnit === "bag" ? "ถุง" : "กล่อง"}` : ""], ["ชำระเงิน", order.paymentType],
    ["ผู้ตรวจสโตร์ล่าสุด", order.storeCheckerName], ["ผู้ตรวจห้องแพ็คล่าสุด", order.packCheckerName],
    ["COD", order.cod != null ? `฿${money(order.cod)}` : ""], ["เส้นทาง", order.workflowType === "direct_driver" ? "🚨 ส่งตรงคนขับ (เร่งด่วน)" : order.workflowType === "direct_pack" ? "ส่งตรงห้องแพ็ค" : "ผ่านสโตร์ก่อนห้องแพ็ค"], ["ขนส่งต่างจังหวัด", order.shippingCarrier]
  ].filter(([, value]) => String(value || "").trim());
  return <div style={{ display: "grid", gap: "var(--sp-2)", background: "var(--c-surface-subtle)", border: "1px solid var(--c-line-strong)", borderRadius: "8px", padding: "var(--sp-4)", fontSize: "12px" }}>
    <b style={{ color: "var(--c-info-deep)" }}>ข้อมูลออเดอร์จากฝ่ายขาย</b>
    <SalesNoteAlert order={order} />
    {fields.map(([label, value]) => <div key={label}><b>{label}:</b> {value}</div>)}
    {Array.isArray(order.storeBookingSupplements) && order.storeBookingSupplements.length > 0 && <div style={{ marginTop: "var(--sp-2)", paddingTop: "var(--sp-3)", borderTop: "1px solid var(--c-line-strong)", display: "grid", gap: "var(--sp-2)" }}><b style={{ color: "var(--c-info-dark)" }}>รายละเอียดใบสั่งจองเพิ่มจากสโตร์</b>{order.storeBookingSupplements.map((item, index) => <div key={item.reportId || `${item.bookingNumber}-${index}`}><b>{item.bookingNumber || "ใบสั่งจอง"}:</b> {[item.detail, item.note].filter(Boolean).join(" · ") || "ไม่มีรายละเอียด"}<small className="muted"> · {item.createdBy || "สโตร์"}</small></div>)}</div>}
    {order.mapUrl && <a href={order.mapUrl} target="_blank" rel="noopener noreferrer" style={{ color: "var(--c-info-dark)", fontWeight: 700 }}>เปิดแผนที่ลูกค้า</a>}
  </div>;
}

function OrderCreatedAt({ order }) {
  if (!order?.createdAt) return null;
  const source = order.orderEntrySource === "pack_assist" ? "ห้องแพ็คช่วยคีย์" : order.orderEntrySource === "store_assist" ? "สโตร์ช่วยคีย์" : "ฝ่ายขายเปิดออเดอร์";
  return <div className="muted" style={{ fontSize: "12px", fontWeight: 700 }}><Clock3 size={15} className="i-inline" aria-hidden="true" /> {source}: {formatThaiDateTime(order.createdAt)} น.</div>;
}


function isValidBookingNumber(value) {
  return /^\S+-\d{4}$/.test(String(value || "").trim());
}

function normalizeBookingNumber(value) {
  const raw = String(value || "").trim().toUpperCase();
  if (isValidBookingNumber(raw)) return raw;
  const legacy = raw.match(/^(.+?)-?(\d{4})$/);
  return legacy ? `${legacy[1].replace(/-+$/, "").trim()}-${legacy[2]}` : raw;
}

function getOrderBookingNumbers(order) {
  const fromList = Array.isArray(order?.bookingNumbers)
    ? order.bookingNumbers.map(normalizeBookingNumber).filter(isValidBookingNumber)
    : [];
  if (fromList.length > 0) return [...new Set(fromList)];
  const legacy = normalizeBookingNumber(order?.bookingNumber || "");
  return isValidBookingNumber(legacy) ? [legacy] : [];
}

function formatOrderBookingNumbers(order) {
  return getOrderBookingNumbers(order).join(", ");
}

const DEFAULT_PREPARATION_CHECKERS = {
  pack: ["กิต", "มาย", "ยุทธ", "หล้า", "มุก"]
};

function PackReportWorkspace({ type, title, rows, loading, query, onQueryChange, onSearch, onClear, selectedIds, onSelectedIdsChange, onConfirmSelected, onUpdateStatus, updatedAt, date, onDateChange, period, onPeriodChange, checkerName, onCheckerNameChange, checkerOptions }) {
  const [statusFilter, setStatusFilter] = useState("active");
  const visibleRows = filterPackReports(rows, { type, status: statusFilter });
  const selectableRows = visibleRows.filter((item) => item.packStatus === "pending");
  const selectedSet = new Set(selectedIds);
  const selectedVisibleIds = selectableRows.filter((item) => selectedSet.has(item.id)).map((item) => item.id);
  const batchIds = selectPackBatch(selectableRows);
  const allSelectable = batchIds.length > 0 && batchIds.every((id) => selectedSet.has(id));
  const toggleAll = (checked) => onSelectedIdsChange(checked ? batchIds : []);
  const toggleOne = (id, checked) => onSelectedIdsChange(checked ? [...new Set([...selectedIds, id])].slice(0, 50) : selectedIds.filter((selectedId) => selectedId !== id));
  const statusMeta = (item) => {
    if (item.packStatus === "wrong") return { label: "จัดสินค้าผิด", tone: "partial" };
    if (item.packStatus === "returned") return { label: "ส่งกลับสโตร์", tone: "partial" };
    if (item.packStatus === "partial") return { label: "ของไม่ครบ / รอของ", tone: "partial" };
    if (item.packStatus === "checked") return { label: item.packAutoConfirmed ? "ครบอัตโนมัติ (ผ่านวัน)" : "ห้องแพ็คยืนยันแล้ว", tone: "confirmed" };
    return { label: "รอห้องแพ็คตรวจ", tone: "draft" };
  };
  return <section className="panel role-workspace ops-workspace pack-report-workspace">
    <div className="panel-head"><h2>{title}</h2><span>{selectableRows.length} งานรอยืนยัน</span></div>
    <div className="store-report-filters" style={{ marginBottom: "var(--sp-5)", display: "flex", flexWrap: "wrap" }}>
      <select style={{ width: "auto" }} aria-label="ช่วงรายงานห้องแพ็ค" value={period} onChange={(event) => { const next = event.target.value; setStatusFilter(next === "month" ? "all" : "active"); onPeriodChange(next); }}><option value="day">รายวัน</option><option value="month">ย้อนหลังทั้งเดือน</option></select>
      <input style={{ width: "auto" }} aria-label="วันที่รายงานห้องแพ็ค" type="date" value={date} onChange={(event) => onDateChange(event.target.value)} />
      <select style={{ width: "auto" }} aria-label="กรองสถานะห้องแพ็ค" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="active">งานที่ต้องดำเนินการ</option><option value="pending">รอยืนยัน</option><option value="partial">ของไม่ครบ / รอของ</option><option value="wrong">จัดสินค้าผิด</option><option value="returned">ส่งกลับสโตร์</option><option value="checked">ยืนยันแล้ว</option><option value="all">ทุกสถานะ</option></select>
      <div className="store-report-search" style={{ flex: "1 1 220px" }}><Search size={17} /><input value={query} onChange={(event) => onQueryChange(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") onSearch(); }} placeholder="ค้นหาเลขใบสั่งจอง / รายละเอียด / หมายเหตุ" /></div>
      <button className="secondary" onClick={onSearch}>ค้นหาประวัติ</button><button className="secondary" onClick={onClear}>ล้าง</button>
    </div>
    <div className="store-report-actions" style={{ marginBottom: "var(--sp-5)" }}>
      <div><span className="muted">เลือกงานที่ตรวจครบ แล้วกดยืนยันครั้งเดียว หรือยืนยันทีละงานได้</span><select aria-label="ชื่อผู้ตรวจห้องแพ็ค" value={checkerName} onChange={(event) => onCheckerNameChange(event.target.value)}><option value="">-- เลือกชื่อผู้ตรวจห้องแพ็ค * --</option>{[...new Set([...(checkerOptions || []), checkerName].filter(Boolean))].map((name) => <option key={name} value={name}>{name}</option>)}</select></div>
      <div><button className="secondary" disabled={!selectableRows.length} onClick={() => toggleAll(!allSelectable)}>{allSelectable ? "ยกเลิกเลือกทั้งหมด" : selectableRows.length > 50 ? "เลือก 50 รายการแรก" : `เลือกทั้งหมด (${selectableRows.length})`}</button><button className="primary" disabled={!selectedVisibleIds.length || !checkerName.trim()} onClick={() => onConfirmSelected(selectedVisibleIds)}>ยืนยันที่เลือก ({selectedVisibleIds.length})</button></div>
    </div>
    {updatedAt && <small className="muted">อัปเดตล่าสุด {new Date(updatedAt).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })}</small>}
    {loading ? <ListSkeleton rows={4} /> : <div className="store-report-table-wrap"><table className="store-report-table"><thead><tr><th><input type="checkbox" aria-label="เลือกทั้งหมด" checked={allSelectable} disabled={!selectableRows.length} onChange={(event) => toggleAll(event.target.checked)} /></th><th>เลขเอกสาร</th><th>รายละเอียด</th><th>เวลา / ผู้บันทึก</th><th>สถานะห้องแพ็ค</th><th>จัดการ</th></tr></thead><tbody>{visibleRows.map((item) => { const status = statusMeta(item); const selectable = item.packStatus === "pending"; const canInspect = selectable && Boolean(checkerName.trim()); const canFlag = (selectable || (item.packStatus === "checked" && item.packAutoConfirmed)) && Boolean(checkerName.trim()); return <tr key={item.id} className={`store-report-row is-${status.tone}`}><td data-label="เลือก"><input type="checkbox" aria-label={`เลือก ${item.bookingNumber || "รายการ"}`} checked={selectedSet.has(item.id)} disabled={!selectable || (!selectedSet.has(item.id) && selectedIds.length >= 50)} onChange={(event) => toggleOne(item.id, event.target.checked)} /></td><td data-label="เลขเอกสาร"><b>{item.bookingNumber || "ไม่มีเลขใบสั่งจอง"}</b>{item.linkedOrder && <small className="muted">ฝ่ายขาย: {item.linkedOrder.id} · {item.linkedOrder.customerName || "ไม่ระบุลูกค้า"}</small>}</td><td data-label="รายละเอียด"><span>{item.detail || "-"}</span>{item.note && <small>{item.note}</small>}{item.returnReason && <small style={{ color: "var(--c-danger-dark)" }}>{item.packStatus === "wrong" ? "จัดผิด" : "เหตุผลส่งกลับ"}: {item.returnReason}</small>}</td><td data-label="เวลา / ผู้บันทึก"><span>{item.createdAt ? new Date(item.createdAt).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : "-"}</span><small>{item.createdBy || "-"} · {item.serviceDate || "-"}</small></td><td data-label="สถานะห้องแพ็ค"><span className={`store-report-status is-${status.tone}`}>{status.label}</span>{item.packCheckerName && <small>ผู้ตรวจล่าสุด: {item.packCheckerName}</small>}</td><td data-label="จัดการ"><div className="store-report-row-actions"><button className="primary" disabled={!canInspect} onClick={() => onConfirmSelected([item.id])}>ยืนยันครบ</button><button className="secondary" disabled={!canFlag} onClick={() => onUpdateStatus(item, "partial")}>ของไม่ครบ</button><button className="secondary danger" disabled={!canFlag} onClick={() => onUpdateStatus(item, "wrong")}>จัดสินค้าผิด</button></div></td></tr>; })}</tbody></table></div>}
    {!loading && !visibleRows.length && <p className="muted">ยังไม่มี{type === "booking" ? "ใบสั่งจอง" : "ใบขายออนไลน์"}ที่ตรงกับตัวกรอง</p>}
  </section>;
}

export default function App() {
  const [tab, setTab] = useState("");
  const [appClock, setAppClock] = useState(() => new Date());
  const [state, setState] = useState(defaultState);
  const [customerQuery, setCustomerQuery] = useState("");
  const [historicalCustomers, setHistoricalCustomers] = useState([]);
  const historicalCustomerSearchSeqRef = useRef(0);
  const [selectedCustomerId, setSelectedCustomerId] = useState("");
  const [driverId, setDriverId] = useState("D1");
  const [, setDriverSequenceOrder] = useState([]);
  const [loginForm, setLoginForm] = useState({ username: "", password: "" });
  const [staffLoginSubmitting, setStaffLoginSubmitting] = useState(false);
  const staffLoginInFlightRef = useRef(false);
  const verifiedStaffUidRef = useRef("");
  const [lastCheckerNames, setLastCheckerNames] = useState({ store: "", pack: "" });
  const [chatOpen, setChatOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState([]);
  const [chatMeta, setChatMeta] = useState(null);
  const [chatText, setChatText] = useState("");
  const [typingUsers, setTypingUsers] = useState([]); // [{uid,name,phone,updatedAtMs}]
  const chatListRef = useRef(null);
  const lastChatIdRef = useRef("");
  const lastEmergencyIdRef = useRef("");
  const lastEmergencySeenIdFromStorage = useMemo(() => {
    try { return localStorage.getItem("hillkoff_last_emergency_id") || ""; } catch { return ""; }
  }, []);
  const typingDebounceRef = useRef(null);
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const chatLastReadKey = useMemo(() => {
    const phone = String(state.auth?.phone || "").trim();
    const role = String(state.auth?.role || "").trim();
    return `hillkoff_chat_last_read_${role || "anon"}_${phone || "unknown"}`;
  }, [state.auth?.phone, state.auth?.role]);
  const [fbAuthReady, setFbAuthReady] = useState(false);
  const [fbUid, setFbUid] = useState("");
  const [isPageVisible, setIsPageVisible] = useState(() => typeof document === "undefined" || document.visibilityState === "visible");
  const [, setPushStatus] = useState("");
  const [, setNotificationPermission] = useState("default");

  // Settings tab: account list, outstation sender defaults, checker names, backup/restore
  const [, setStaffAccounts] = useState([]);
  const [, setStaffAccountsLoading] = useState(false);
  const [, setOutstationSenderForm] = useState({ name: "", addressLines: ["", "", ""] });
  const [, setOutstationSenderLoading] = useState(false);
  const [, setBackupList] = useState([]);
  const [, setBackupSummary] = useState(null);
  const [, setBackupLoading] = useState(false);

  useEffect(() => {
    const timer = setInterval(() => setAppClock(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);



  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem("hillkoff-last-checker-names") || "{}");
      setLastCheckerNames({ store: String(saved.store || ""), pack: String(saved.pack || "") });
    } catch {}
  }, []);

  // Keep driver "online" in local state for UI filtering (no server writes)
  useEffect(() => {
    if (state.auth?.role !== "driver") return;
    const did = state.auth?.driverId || driverId || "";
    if (!did) return;
    setState(prev => ({ ...prev, onlineDrivers: { ...(prev.onlineDrivers || {}), [did]: Date.now() } }));
    const t = setInterval(() => {
      setState(prev => ({ ...prev, onlineDrivers: { ...(prev.onlineDrivers || {}), [did]: Date.now() } }));
    }, 60_000);
    return () => clearInterval(t);
  }, [state.auth?.role, state.auth?.driverId, driverId]);

  const getOrCreateDeviceId = () => {
    try {
      const existing = localStorage.getItem("hillkoff-device-id");
      if (existing) return existing;
      const id = globalThis.crypto?.randomUUID
        ? `dev_${globalThis.crypto.randomUUID()}`
        : `dev_${Array.from(globalThis.crypto.getRandomValues(new Uint8Array(24)), (value) => value.toString(16).padStart(2, "0")).join("")}`;
      localStorage.setItem("hillkoff-device-id", id);
      return id;
    } catch {
      return "";
    }
  };
  const [chiangmaiHistoryOrder, setChiangmaiHistoryOrder] = useState(null);
  const [customerForm, setCustomerForm] = useState({ name: "", contact: "", phone: "", zone: "เมืองเชียงใหม่", address: "", mapUrl: "", note: "", defaultDeliveryMethod: "company_driver" });
  const [orderForm, setOrderForm] = useState({
    pickupWaitMinutes: "5",
    qty: "",
    packageUnit: "box",
    paymentType: "COD",
    codAmount: "",
    salesNote: "",
    bookingPrefix: "CSP", bookingCustomPrefix: "", bookingDigits: "", bookingNumbers: [], urgentBookingNumber: "", shippingCarrier: "", shippingCarrierOther: "",
    workflowType: "direct_pack", deliveryMethod: "company_driver", chiangmaiRoundCode: "", bookingMonthKey: toServiceDateKey(new Date()).slice(0, 7)
  });
  const [orderCustomerSearch, setOrderCustomerSearch] = useState("");
  const [syncStatus, setSyncStatus] = useState("⏳ กำลังเชื่อมต่อระบบ...");
  const [showOrderConfirm, setShowOrderConfirm] = useState(false);
  const [storeUrgentOpen, setStoreUrgentOpen] = useState(false);
  const [pendingOrder, setPendingOrder] = useState(null);
  const [orderConfirmSubmitting, setOrderConfirmSubmitting] = useState(false);
  const [orderConfirmError, setOrderConfirmError] = useState("");
  const [shareNewOrderToLine, setShareNewOrderToLine] = useState(false);
  const [showOutstationCarrierModal, setShowOutstationCarrierModal] = useState(false);
  const [, setOutstationLabelJobs] = useState([]);
  const [, setOutstationLabelJobsLoading] = useState(false);
  const [showOutstationQrScanner, setShowOutstationQrScanner] = useState(false);
  const [workModal, setWorkModal] = useState(null);
  const [workForm, setWorkForm] = useState({ bookingNumber: "", bookingNumbers: [], bookingInput: "", detail: "", note: "", missingNote: "" });
  const [workPhotoPreviews, setWorkPhotoPreviews] = useState([]);
  const [workSharedToLine, setWorkSharedToLine] = useState(false);
  const [workSubmitting, setWorkSubmitting] = useState(false);
  const [workSubmitError, setWorkSubmitError] = useState("");
  const [checkerLists, setCheckerLists] = useState({ store: [], pack: DEFAULT_PREPARATION_CHECKERS.pack });
  const checkerListsLoadedTokenRef = useRef("");
  const [newCheckerName, setNewCheckerName] = useState("");
  const [storeReports, setStoreReports] = useState([]);
  const [storeReportsLoading, setStoreReportsLoading] = useState(false);
  const [storeReportsError, setStoreReportsError] = useState("");
  const [storeReportDate, setStoreReportDate] = useState(() => toServiceDateKey(new Date()));
  const [packReportPeriod, setPackReportPeriod] = useState("day");
  const [storeReportQuery, setStoreReportQuery] = useState("");
  const [storeReportSearchActive, setStoreReportSearchActive] = useState(false);
  const [storeReportIncludeDeleted, setStoreReportIncludeDeleted] = useState(false);
  const [storeReportStatusFilter, setStoreReportStatusFilter] = useState("all");
  const [storeReportsUpdatedAt, setStoreReportsUpdatedAt] = useState(null);
  const [kpiAutoRefresh, setKpiAutoRefresh] = useState(false);
  const [kpiSelection, setKpiSelection] = useState(() => {
    const date = toServiceDateKey(new Date());
    return { mode: "daily", date, month: date.slice(0, 7), year: date.slice(0, 4), from: `${date.slice(0, 7)}-01`, to: date };
  });
  const [kpiData, setKpiData] = useState({ orders: [], reports: [], key: "", updatedAt: null });
  const [kpiLoading, setKpiLoading] = useState(false);
  const [kpiError, setKpiError] = useState("");
  const kpiGenerationRef = useRef(0);
  const [storeReportIssues, setStoreReportIssues] = useState({ booking: { count: 0, items: [] }, online: { count: 0, items: [] } });
  const [storeSettings, setStoreSettings] = useState(() => getDefaultStoreSettings());
  const [storeSettingsUpdatedAt, setStoreSettingsUpdatedAt] = useState("");
  // PIN ตั้งค่าสโตร์เก็บในหน่วยความจำเท่านั้น (ห้ามลง localStorage/sessionStorage) และล้างเมื่อออกจากระบบ
  const [storeSettingsPin, setStoreSettingsPin] = useState("");
  const [storeTransferUnresolved, setStoreTransferUnresolved] = useState({ count: 0 });
  const storeReportsFetchInFlightRef = useRef(false);
  // นับรุ่นของคำขอ เพื่อให้ผลที่มาถึงสลับลำดับไม่ทับผลของคำขอล่าสุด
  const storeReportsFetchGenerationRef = useRef(0);
  // การ refresh อัตโนมัติอ่านคำค้นล่าสุดจาก ref ไม่ใช่จาก closure ของ effect ถ้าใส่ storeReportQuery
  // เป็น dep ตรงๆ effect จะ refetch ทุกตัวอักษรที่พิมพ์ แต่ถ้าไม่ใส่เลย interval จะยิงด้วยคำค้นเก่า
  // แล้วทับผลค้นหาที่ผู้ใช้เพิ่งค้นทิ้ง
  const storeReportQueryRef = useRef("");
  const [storeDraftRows, setStoreDraftRows] = useState({ booking: [], online: [] });
  const [showStoreReportConfirm, setShowStoreReportConfirm] = useState("");
  const [storeReportConfirmIds, setStoreReportConfirmIds] = useState([]);
  const [packReportSelectedIds, setPackReportSelectedIds] = useState([]);
  const [packReportBulkSubmitting, setPackReportBulkSubmitting] = useState(false);
  const [reportStoreCheckerName, setReportStoreCheckerName] = useState("");
  const [reportPackCheckerName, setReportPackCheckerName] = useState("");
  const storeStaffNames = useMemo(() => getActiveStoreStaff(storeSettings).map((person) => person.name), [storeSettings]);
  const [reportModal, setReportModal] = useState(null);
  const [reportRows, setReportRows] = useState([{ bookingNumber: "", detail: "", note: "", status: "saved" }]);
  const [reportPhotoPreview, setReportPhotoPreview] = useState("");
  const [editingStoreReport, setEditingStoreReport] = useState(null);
  const [storeReportDetail, setStoreReportDetail] = useState(null);
  const [onlineReturnTarget, setOnlineReturnTarget] = useState(null);
  const [onlineReturnReason, setOnlineReturnReason] = useState("");
  const [reportExportMode] = useState("single");
  const [reportExportDate] = useState(() => toServiceDateKey(new Date()));
  const [reportExportStartDate] = useState(() => toServiceDateKey(new Date()));
  const [reportExportEndDate] = useState(() => toServiceDateKey(new Date()));
  const [, setReportRangeOrders] = useState([]);
  const [, setReportRangeLoading] = useState(false);
  const [, setReportRangeError] = useState("");
  const [ordersLimit] = useState(100);
  const [driverLocationsLimit, setDriverLocationsLimit] = useState(20);
  const [chatLimit, setChatLimit] = useState(20);
  const [driverVehicleId, setDriverVehicleId] = useState("");
  const [, setDriverOdometerStart] = useState("");
  const [, setDailyVehicleStartSaved] = useState(false);
  const [driverAssessments, setDriverAssessments] = useState([]);
  const [driverAssessmentDrivers, setDriverAssessmentDrivers] = useState([]);

  // Determine active screen early (used for data subscriptions)
  const displayTab = state.auth?.role === "store" ? resolveStoreDisplayTab(tab, storeSettings)
    : state.auth?.role === "pack" ? (["pack-work", "pack-outstation", "pack-booking", "pack-online", "pack-dashboard"].includes(tab) ? tab : "pack-work")
    : "";

  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    // Listeners detach only after the page has stayed hidden for a while: re-attaching re-reads every
    // document of the query (up to a few hundred orders), so a quick app switch must not cost that.
    let hideTimer = null;
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
        setIsPageVisible(true);
      } else if (!hideTimer) {
        hideTimer = setTimeout(() => { hideTimer = null; setIsPageVisible(false); }, FIRESTORE_HIDDEN_GRACE_MS);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    handleVisibilityChange();
    return () => { if (hideTimer) clearTimeout(hideTimer); document.removeEventListener("visibilitychange", handleVisibilityChange); };
  }, []);

  const todayServiceDate = toServiceDateKey(appClock);
  const kpiPeriod = resolveKpiPeriod(kpiSelection, todayServiceDate);
  const kpiPeriodFrom = kpiPeriod?.from || "";
  const kpiPeriodTo = kpiPeriod?.to || "";
  const isOperationsKpi = displayTab === "pack-dashboard";
  const kpiRequestKey = `${state.auth?.role}:${state.auth?.email || state.auth?.phone || ""}:${kpiPeriodFrom}:${kpiPeriodTo}`;
  const kpiReady = Boolean(kpiPeriod && kpiData.key === kpiRequestKey && !kpiLoading && !kpiError);
  const getOrderServiceDate = (o) => {
    if (o?.serviceDate) return String(o.serviceDate).slice(0, 10);
    const sourceDate = o?.createdAt || o?.updatedAt || "";
    return sourceDate ? toServiceDateKey(sourceDate) : "";
  };
  const isTodayOrder = (o) => getOrderServiceDate(o) === todayServiceDate;
  const [, setStrandedOrders] = useState([]);
  const [, setStrandedLoading] = useState(false);
  const [showManualDeliveryCompletion, setShowManualDeliveryCompletion] = useState(false);
  const [manualDeliverySelectedIds, setManualDeliverySelectedIds] = useState([]);
  const [manualDeliveryDriverIds, setManualDeliveryDriverIds] = useState({});
  const [manualDeliveryReason, setManualDeliveryReason] = useState("");
  const [manualDeliverySubmitting, setManualDeliverySubmitting] = useState(false);
   // { [orderId]: เหตุผลที่ LINE ยังไม่ออก }
   // null = ยังไม่แตะ ใช้ค่าอัตโนมัติตามจำนวนงานในมือ
   // { [orderId]: File[] } kept on-device only (not synced)
  const workPhotoFilesRef = useRef({}); // Store/pack photos are device-only and can be shared from this browser.
  const reportPhotoFileRef = useRef(null);
   // { [taskId_stopId]: File } kept on-device only (not synced)
  const lastOrdersPullRef = useRef(null);
  const lastCustomersPullRef = useRef(null);
  const lastDriverLocationsPullRef = useRef(null);
  const refreshInFlightRef = useRef(false);
  const driverOrdersSnapshotsRef = useRef({ assigned: [], queued: [], rework: [] });
  const operationalOrdersSnapshotsRef = useRef({ recent: [], active: [] });
  
  const pendingOrderUpdatesRef = useRef(new Set()); // Track orders being updated to debounce button clicks
  // ref อ่านได้ทันทีในตัว guard แต่ไม่ทำให้ปุ่มรีเรนเดอร์ ปุ่มที่กดไปแล้วจึงไม่เคยกลายเป็น disabled จริง
  // จึงมิเรอร์ค่าเดียวกันลง state ให้ UI ใช้ ส่วน logic ยังอ่าน ref เพื่อกันการกดซ้ำแบบ synchronous
  const [, setPendingOrderUpdateIds] = useState([]);
  const markOrderUpdatePending = (orderId) => {
    pendingOrderUpdatesRef.current.add(orderId);
    setPendingOrderUpdateIds((ids) => ids.includes(orderId) ? ids : [...ids, orderId]);
  };
  const clearOrderUpdatePending = (orderId) => {
    pendingOrderUpdatesRef.current.delete(orderId);
    setPendingOrderUpdateIds((ids) => ids.filter((id) => id !== orderId));
  };
  const routeTasksToSyncRef = useRef(new Set());
  const routeTaskSyncInFlightRef = useRef(new Set());
  const routeTaskSyncRetryTimerRef = useRef(new Map());
  const routeTaskSyncRevisionRef = useRef(new Map());
  const [routeTaskSyncTick, setRouteTaskSyncTick] = useState(0);
  const previousOrderCountRef = useRef(0); // Track previous order count for new order notification
  const audioRef = useRef(null); // Reference to audio element for notification sound

  const setAppBadgeSafe = async (count) => {
    try {
      if (navigator?.setAppBadge) await navigator.setAppBadge(count);
      else if (navigator?.clearAppBadge && (!count || count <= 0)) await navigator.clearAppBadge();
    } catch {}
  };

  const requestNotifyPermission = async () => {
    try {
      if (typeof Notification === "undefined") return false;
      setNotificationPermission(Notification.permission);
      if (Notification.permission === "granted") return true;
      if (Notification.permission === "denied") return false;
      const res = await Notification.requestPermission();
      setNotificationPermission(res);
      return res === "granted";
    } catch {
      return false;
    }
  };

  const ensureWebPushForDriver = async (authState, options = {}) => {
    const showStatus = Boolean(options.showStatus);
    try {
      if (typeof window === "undefined") return;
      if (!authState?.token) {
        if (showStatus) setPushStatus("กรุณาเข้าสู่ระบบใหม่เพื่อเปิดแจ้งเตือน");
        return;
      }
      if (authState.role !== "driver") return;
      if (!("serviceWorker" in navigator)) {
        if (showStatus) setPushStatus("อุปกรณ์นี้ไม่รองรับการแจ้งเตือนพื้นหลัง");
        return;
      }
      if (showStatus) setPushStatus("กำลังเปิดการแจ้งเตือน...");
      await navigator.serviceWorker.register("/firebase-messaging-sw.js", { scope: "/", updateViaCache: "none" });
      const registration = await navigator.serviceWorker.ready;
      const ok = await requestNotifyPermission();
      if (!ok) {
        if (showStatus) setPushStatus("ยังไม่ได้อนุญาตการแจ้งเตือนในเบราว์เซอร์");
        return;
      }
      const tokenRes = await getFcmToken(registration);
      if (!tokenRes.ok) {
        if (showStatus) setPushStatus(`เปิดแจ้งเตือนไม่สำเร็จ: ${tokenRes.error || "ไม่มี token"}`);
        return;
      }
      const res = await fetch("/api/push/register", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${authState.token}` },
        body: JSON.stringify({
          token: tokenRes.token,
          role: "driver",
          deviceId: getOrCreateDeviceId()
        }),
      });
      if (!res.ok) {
        if (showStatus) setPushStatus("บันทึก token แจ้งเตือนไม่สำเร็จ");
        return;
      }
      if (showStatus) setPushStatus("เปิดแจ้งเตือนออเดอร์แล้ว");
    } catch (e) {
      if (showStatus) setPushStatus(`เปิดแจ้งเตือนไม่สำเร็จ: ${e?.message || e}`);
    }
  };


  useEffect(() => {
    try {
      if (typeof Notification !== "undefined") setNotificationPermission(Notification.permission);
    } catch {}
  }, []);

  useEffect(() => {
    if (state.auth?.role !== "driver") return;
    if (!state.auth?.token) return;
    try {
      if (typeof Notification !== "undefined") setNotificationPermission(Notification.permission);
      if (typeof Notification !== "undefined" && Notification.permission === "granted") {
        ensureWebPushForDriver(state.auth);
      }
    } catch {}
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.auth?.role, state.auth?.token, state.auth?.driverId, state.auth?.phone]);

  useEffect(() => {
    const timer = setTimeout(() => setFbAuthReady(true), 2000);
    let unsubAuth;
    let unsubToken;
    let revision = 0;
    try {
      unsubAuth = onFirebaseAuthStateChanged((user) => {
        const version = ++revision;
        clearTimeout(timer);
        setFbAuthReady(true);
        setFbUid(user?.uid || "");
        try { localStorage.removeItem("hillkoff_auth"); } catch {}
        if (!user) {
          verifiedStaffUidRef.current = "";
          setState((prev) => ({ ...prev, auth: { role: "", name: "", phone: "", driverId: "", email: "", token: "" } }));
          return;
        }
        if (user.uid === verifiedStaffUidRef.current) return;
        verifiedStaffUidRef.current = "";
        setState((prev) => ({ ...prev, auth: defaultState().auth }));
        if (staffLoginInFlightRef.current) return;
        verifyStaffSession(user).then((auth) => {
          if (version !== revision || getFirebaseAuth().currentUser !== user) return;
          if (!auth) return;
          verifiedStaffUidRef.current = user.uid;
          setState((prev) => ({ ...prev, auth }));
        }).catch((error) => {
          console.warn("Firebase staff session validation failed", error);
        });
      });
      unsubToken = onFirebaseIdTokenChanged(async (user) => {
        if (!user || verifiedStaffUidRef.current !== user.uid) return;
        try {
          const token = await user.getIdToken();
          if (getFirebaseAuth().currentUser !== user || verifiedStaffUidRef.current !== user.uid) return;
          setState((prev) => {
            if (prev.auth.uid !== user.uid || prev.auth.token === token) return prev;
            return { ...prev, auth: { ...prev.auth, token } };
          });
        } catch (error) {
          console.warn("Firebase ID token refresh listener failed", error);
        }
      });
    } catch (error) {
      clearTimeout(timer);
      setFbAuthReady(true);
      console.warn("Firebase Auth listener disabled", error);
    }
    return () => {
      revision++;
      verifiedStaffUidRef.current = "";
      clearTimeout(timer);
      unsubAuth?.();
      unsubToken?.();
    };
  }, []);

	  // แท็บถูกแปลงเป็นความต้องการซิงก์ก่อนเข้า effect เพื่อให้การสลับแท็บที่ต้องการชุด listener
	  // เดียวกันไม่ต้องถอดแล้วต่อใหม่ (การต่อใหม่แต่ละครั้งคือการอ่านเอกสารทั้งชุดซ้ำ)
	  const ordersSyncMode = getOrdersSyncMode(displayTab);
	  const needsActiveOrders = needsActiveOrdersQuery(displayTab);
	  const shouldSyncRouteTasks = needsRouteTasksRealtime(displayTab);
	  const needsDriverLocations = ["sales", "dispatch"].includes(String(displayTab || ""));
	  const needsDriverAssessments = ["settings", "sales"].includes(String(displayTab || ""));

	  // Firestore sync (minimize reads): subscribe only where realtime is needed.
	  useEffect(() => {
	    if (typeof window === "undefined") return;
	    if (!fbAuthReady) {
	      setSyncStatus("⏳ กำลังตรวจสอบการเข้าสู่ระบบ...");
	      return;
	    }
	    if (!state.auth?.token) {
	      setSyncStatus("กรุณาเข้าสู่ระบบ");
	      return;
	    }
	    if (shouldPauseFirestoreSync({ isVisible: isPageVisible, role: state.auth?.role })) {
	      setSyncStatus("⏸️ พักการซิงก์ชั่วคราวขณะไม่ได้เปิดหน้านี้");
	      return;
	    }
	    const db = getFirestoreDb();
	    const unsubs = [];
	    let cancelled = false;
	    let gotAnySnapshot = false;
	    const markConnected = () => {
	      if (gotAnySnapshot) return;
	      gotAnySnapshot = true;
      setSyncStatus("🟢 ระบบเชื่อมต่อแบบเรียลไทม์");
	    };

    const needsOrdersRealtime = ordersSyncMode !== "none";
    const effectiveOrdersLimit = recentOrdersLimit(ordersLimit, state.auth?.role);

	    // Orders: keep realtime (core UX), but limit results.
	    if (needsOrdersRealtime) {
	      try {
	        const attachOrderQuery = (query, onRows, onError) => {
	          if (ordersSyncMode === "snapshot") {
	            fb.getDocs(query).then((snap) => {
	              if (!cancelled) onRows(snap);
	            }).catch(onError);
	            return;
	          }
	          unsubs.push(fb.onSnapshot(query, onRows, onError));
	        };
	        const applyOrderRows = (incomingRows, source = "all") => {
	          let rows = incomingRows;
	          if (state.auth?.role === "driver" && source !== "all") {
	            driverOrdersSnapshotsRef.current[source] = incomingRows;
	            const byId = new Map();
	            [...driverOrdersSnapshotsRef.current.queued, ...driverOrdersSnapshotsRef.current.assigned, ...driverOrdersSnapshotsRef.current.rework]
	              .forEach((order) => {
	                const current = byId.get(order.id);
	                const currentUpdatedAt = Date.parse(current?.updatedAt || 0) || 0;
	                const nextUpdatedAt = Date.parse(order?.updatedAt || 0) || 0;
	                if (!current || nextUpdatedAt >= currentUpdatedAt) byId.set(order.id, order);
	              });
	            rows = [...byId.values()]
	              .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")))
	              .slice(0, effectiveOrdersLimit);
	          } else if (state.auth?.role !== "driver" && source !== "all") {
	            operationalOrdersSnapshotsRef.current[source] = incomingRows;
	            const byId = new Map();
	            [...operationalOrdersSnapshotsRef.current.active, ...operationalOrdersSnapshotsRef.current.recent]
	              .forEach((order) => {
	                const current = byId.get(order.id);
	                if (!current || String(order.updatedAt || "") >= String(current.updatedAt || "")) byId.set(order.id, order);
	              });
	            rows = [...byId.values()].sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
	          }
	              setState((prev) => {
	                const prevById = {};
	                (prev.orders || []).forEach((o) => { prevById[o.id] = o; });
	                const merged = rows.map((r) => {
	                  const p = prevById[r.id];
	                  const keepLocalPhoto = p?.photo && (String(p.photo).startsWith("blob:") || String(p.photo).startsWith("data:"));
	                  const photo = keepLocalPhoto ? p.photo : (r.photo || "");
	                  const sharedToLine = p?.sharedToLine != null ? p.sharedToLine : Boolean(r.sharedToLine);
	                  return { ...r, photo, sharedToLine };
	                });
	                return { ...prev, orders: merged };
	              });
	              markConnected();
	        };
	        const onOrderError = (err) => setSyncStatus?.(`⚠️ Firestore orders error: ${err.message || err}`);
	        if (state.auth?.role === "driver") {
	          const did = state.auth?.driverId || driverId || "";
	          driverOrdersSnapshotsRef.current = { assigned: [], queued: [], rework: [] };
	          if (did) {
	            const assignedQ = fb.query(fb.collection(db, "orders"), fb.where("driverId", "==", did), fb.orderBy("updatedAt", "desc"), fb.limit(effectiveOrdersLimit));
	            attachOrderQuery(assignedQ, (snap) => applyOrderRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })), "assigned"), onOrderError);
            const reworkQ = fb.query(fb.collection(db, "orders"), fb.where("lastDeliveryDriverId", "==", did), fb.limit(effectiveOrdersLimit));
	            attachOrderQuery(reworkQ, (snap) => applyOrderRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })), "rework"), onOrderError);
          }
          const queuedQ = fb.query(fb.collection(db, "orders"), fb.where("driverId", "==", ""), fb.where("queueStatus", "==", "queued"), fb.limit(effectiveOrdersLimit));
	          attachOrderQuery(queuedQ, (snap) => applyOrderRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })), "queued"), onOrderError);
        } else {
          operationalOrdersSnapshotsRef.current = { recent: [], active: [] };
          const ordersQ = fb.query(fb.collection(db, "orders"), fb.orderBy("updatedAt", "desc"), fb.limit(effectiveOrdersLimit));
	          attachOrderQuery(ordersQ, (snap) => applyOrderRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })), "recent"), onOrderError);
          if (needsActiveOrders) {
            const activeOrdersQ = fb.query(fb.collection(db, "orders"), fb.where("queueStatus", "in", ["preparing", "ready", "queued"]), fb.limit(250));
	          attachOrderQuery(activeOrdersQ, (snap) => applyOrderRows(snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) })), "active"), onOrderError);
          }
        }
	      } catch (e) {
	        console.warn("orders onSnapshot error", e);
	      }
	    }

	    if (shouldSyncRouteTasks) {
	      try {
	        const routeDriverId = state.auth?.driverId || driverId || "";
	        if (state.auth?.role === "driver" && !routeDriverId) throw new Error("Missing driver identity");
	        const routeTasksQ = state.auth?.role === "driver"
	          ? fb.query(fb.collection(db, "route_tasks"), fb.where("driverId", "==", routeDriverId), fb.orderBy("updatedAt", "desc"), fb.limit(100))
	          : fb.query(fb.collection(db, "route_tasks"), fb.orderBy("updatedAt", "desc"), fb.limit(100));
	        unsubs.push(
	          fb.onSnapshot(
	            routeTasksQ,
	            (snap) => {
	              const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
	              setState((prev) => {
	                const prevById = {};
	                (prev.routeTasks || []).forEach((task) => { prevById[task.id] = task; });
	                const merged = rows.map((task) => {
	                  const previous = prevById[task.id] || {};
	                  const prevStops = Array.isArray(previous.stops) ? previous.stops : [];
	                  const stops = Array.isArray(task.stops) ? task.stops.map((stop) => {
	                    const prevStop = prevStops.find((item) => item.id === stop.id) || {};
	                    const keepLocalPhoto = prevStop?.photo && (String(prevStop.photo).startsWith("blob:") || String(prevStop.photo).startsWith("data:"));
	                    return { ...stop, photo: keepLocalPhoto ? prevStop.photo : (stop.photo || "") };
	                  }) : [];
	                  return { ...task, stops };
	                });
	                return { ...prev, routeTasks: merged };
	              });
	              markConnected();
	            },
	            (err) => setSyncStatus?.(`⚠️ Firestore route tasks error: ${err.message || err}`)
	          )
	        );
	      } catch (e) {
	        console.warn("route_tasks onSnapshot error", e);
	      }
	    }

	    // Driver locations: one-time fetch (check-in based; no constant realtime needed).
	    if (needsDriverLocations) {
	      (async () => {
	        try {
	          const locQ = fb.query(fb.collection(db, "driver_locations"), fb.orderBy("updatedAt", "desc"), fb.limit(driverLocationsLimit));
	          const snap = await fb.getDocs(locQ);
	          const next = {};
	          snap.docs.forEach((d) => {
	            const v = d.data() || {};
	            const did = v.driverId || d.id;
	            next[did] = { driverId: did, ...(v || {}) };
	          });
	          setState((prev) => ({ ...prev, driverLocations: next }));
	          markConnected();
	        } catch {}
	      })();
	    }

	    // Driver daily vehicle assessments: sales report view only.
	    if (needsDriverAssessments) {
	      (async () => {
	        try {
	          const idToken = await refreshAuthToken(true);
	          const res = await fetch("/api/driver-assessments/today", {
	            method: "POST",
	            headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
	            body: JSON.stringify({ serviceDate: todayServiceDate })
	          });
	          const json = await res.json();
	          if (!json?.ok) throw new Error(json?.error || "load failed");
	          const rows = Array.isArray(json?.data?.assessments) ? json.data.assessments : [];
	          rows.sort((a, b) => String(b.updatedAt?.seconds || b.updatedAt || "").localeCompare(String(a.updatedAt?.seconds || a.updatedAt || "")));
	          setDriverAssessments(rows);
	          setDriverAssessmentDrivers(Array.isArray(json?.data?.drivers) ? json.data.drivers : []);
	          markConnected();
	        } catch (e) {
	          setSyncStatus(`⚠️ โหลดรายงานตรวจรถไม่สำเร็จ: ${e?.message || e}`);
	        }
	      })();
	    }

	    return () => {
	      cancelled = true;
	      unsubs.forEach((u) => {
	        try { u(); } catch {}
	      });
	    };
	    // eslint-disable-next-line react-hooks/exhaustive-deps
	  }, [fbAuthReady, state.auth?.token, state.auth?.role, state.auth?.driverId, driverId, ordersSyncMode, needsActiveOrders, shouldSyncRouteTasks, needsDriverLocations, needsDriverAssessments, ordersLimit, todayServiceDate, isPageVisible]);

  // Chat has its own lifecycle so opening/closing it cannot restart the larger
  // orders and route listeners above.
  useEffect(() => {
    if (typeof window === "undefined" || !chatOpen || !fbAuthReady || !state.auth?.token) return undefined;
    if (shouldPauseFirestoreSync({ isVisible: isPageVisible, role: state.auth?.role })) return undefined;
    const db = getFirestoreDb();
    const unsubs = [];
    try {
      unsubs.push(fb.onSnapshot(
        fb.doc(db, "chat_meta", "team"),
        (snap) => setChatMeta(snap.exists() ? { id: snap.id, ...(snap.data() || {}) } : null),
        (err) => { console.warn("Firestore chat status error", err); setChatMeta(null); }
      ));
      const chatQ = fb.query(fb.collection(db, "chat_messages"), fb.orderBy("createdAt", "desc"), fb.limit(chatLimit));
      unsubs.push(fb.onSnapshot(chatQ, (snap) => {
        const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() || {}) }));
        setChatMessages(rows.reverse());
      }));
      setTypingUsers([]);
    } catch {}
    return () => unsubs.forEach((unsubscribe) => { try { unsubscribe(); } catch {} });
  }, [chatOpen, chatLimit, fbAuthReady, state.auth?.token, state.auth?.role, isPageVisible]);

  // Driver location: record only on "check-in" events (no continuous tracking)

  // Function to play notification sound when new orders arrive
  const playNotificationSound = () => {
    try {
      // Create a simple beep sound using Web Audio API
      const audioContext = new (window.AudioContext || window.webkitAudioContext)();
      const now = audioContext.currentTime;
      
      // Create oscillator for beep
      const osc = audioContext.createOscillator();
      const gain = audioContext.createGain();
      
      osc.connect(gain);
      gain.connect(audioContext.destination);
      
      // Set frequency and duration
      osc.frequency.setValueAtTime(800, now);
      osc.frequency.setValueAtTime(800, now + 0.1);
      osc.frequency.setValueAtTime(600, now + 0.1);
      osc.frequency.setValueAtTime(600, now + 0.2);
      
      gain.gain.setValueAtTime(0.3, now);
      gain.gain.exponentialRampToValueAtTime(0.01, now + 0.2);
      
      osc.start(now);
      osc.stop(now + 0.2);
    } catch (e) {
      console.error("❌ Error playing notification sound:", e);
    }
  };

  useEffect(() => {
    if (!chatOpen) return;
    // Firestore chat is realtime via onSnapshot; no polling needed
  }, [chatOpen]);

  const updateChatSummary = async ({ messageRef, type, text }) => {
    const db = getFirestoreDb();
    await fb.setDoc(fb.doc(db, "chat_meta", "team"), {
      lastMessageId: messageRef?.id || "",
      lastMessageAt: fb.serverTimestamp(),
      lastMessageText: String(text || "").slice(0, 160),
      lastMessageType: type || "chat",
      lastSenderRole: state.auth?.role || "",
      lastSenderName: state.auth?.name || "",
      lastSenderPhone: state.auth?.phone || "",
      messageCount: fb.increment(1),
      updatedAt: fb.serverTimestamp()
    }, { merge: true });
  };

  const finalizeChatSend = async ({ messageRef, type, text }) => {
    try {
      await updateChatSummary({ messageRef, type, text });
      markChatReadToCount(Number(chatMeta?.messageCount || 0) + 1);
    } catch (e) {
      console.warn("chat summary update failed after message send", e);
      setSyncStatus("✅ ส่งข้อความแล้ว (อัปเดตสถานะแชทไม่สำเร็จ แต่ข้อความถูกส่งแล้ว)");
    }
  };

  const sendChat = async () => {
    const text = (chatText || "").trim();
    if (!text) return;
    setChatText("");
    try {
      const db = getFirestoreDb();
      const messageRef = await fb.addDoc(fb.collection(db, "chat_messages"), {
        sender_role: state.auth?.role || "",
        sender_name: state.auth?.name || "",
        sender_phone: state.auth?.phone || "",
        type: "chat",
        message: text,
        createdAt: fb.serverTimestamp(),
        updatedAt: fb.serverTimestamp()
      });
      await finalizeChatSend({ messageRef, type: "chat", text });
      // Clear my typing flag
      updateTyping(false);
    } catch (e) {
      alert(`❌ ส่งข้อความไม่สำเร็จ: ${e?.message || e}`);
    }
  };

  const updateTyping = (isTyping) => {
    // Disabled intentionally to avoid high-frequency Firestore writes while typing.
  };

  const sendEmergency = async () => {
    const note = prompt("🚨 ขอความช่วยเหลือ (ใส่รายละเอียด เช่น รถเสีย/อุบัติเหตุ/ต้องการคนมาเปลี่ยน):");
    if (note === null) return;
    const text = String(note || "").trim();
    if (!text) return;
    try {
      const db = getFirestoreDb();
      const messageRef = await fb.addDoc(fb.collection(db, "chat_messages"), {
        sender_role: state.auth?.role || "",
        sender_name: state.auth?.name || "",
        sender_phone: state.auth?.phone || "",
        type: "emergency",
        message: text,
        createdAt: fb.serverTimestamp(),
        updatedAt: fb.serverTimestamp()
      });
      await finalizeChatSend({ messageRef, type: "emergency", text });
      // Local immediate feedback
      playNotificationSound();
    } catch (e) {
      alert(`❌ ส่งแจ้งเหตุฉุกเฉินไม่สำเร็จ: ${e?.message || e}`);
    }
  };

  // Driver notifications: show badge + optional notification when new orders arrive.
  useEffect(() => {
    if (state.auth?.role !== "driver") return;
    const did = state.auth?.driverId || driverId || "";
    if (!did) return;
    const pending = (state.orders || []).filter(o => (!o.driverId || o.driverId === "" || o.driverId === did)
      && o.status === "รอคนขับรับ"
      && (!o.queueStatus || o.queueStatus === "queued")
      && isDriverQueueVisibleToDriver(o, todayServiceDate));
    const count = pending.length;
    setAppBadgeSafe(count);
    if (typeof document === "undefined") return;
    if (document.visibilityState !== "hidden") return;

    if (count > (previousOrderCountRef.current || 0)) {
      playNotificationSound();
      requestNotifyPermission().then((ok) => {
        if (!ok) return;
        try {
          const first = pending[0];
          new Notification("📦 มีออเดอร์ใหม่", {
            body: first ? `${first.customerName || ""} · ${first.zone || ""}` : "มีออเดอร์ใหม่เข้ามา",
            icon: "/icon-192.png",
            tag: first?.id ? `new-order-${first.id}` : "new-order",
            requireInteraction: true,
          });
        } catch {}
      });
    }
    previousOrderCountRef.current = count;
  }, [state.auth?.role, state.auth?.driverId, driverId, state.orders, todayServiceDate]);

  // Chat UX: auto-scroll to latest message + emergency alert to everyone
  const scrollChatToBottom = () => {
    try {
      const el = chatListRef.current;
      if (!el) return;
      el.scrollTop = el.scrollHeight;
    } catch {}
  };

  const refreshAuthToken = useCallback(async (forceRefresh = true) => {
    const authClient = getFirebaseAuth();
    const user = authClient.currentUser;
    const ensureVerified = () => {
      if (!user || authClient.currentUser !== user || verifiedStaffUidRef.current !== user.uid) {
        throw new Error("กรุณาออกจากระบบแล้วเข้าสู่ระบบใหม่");
      }
    };
    ensureVerified();
    const token = await user.getIdToken(forceRefresh);
    ensureVerified();
    return token;
  }, []);

  const authenticatedApiFetch = useCallback((input, init = {}) => (
    authenticatedFetch(input, init, { getToken: refreshAuthToken })
  ), [refreshAuthToken]);
  const hasAuthToken = Boolean(state.auth?.token);
  useEffect(() => {
    if (!fbAuthReady || !hasAuthToken || state.auth?.role !== "store" || displayTab === STORE_SETTINGS_TAB_ID) return undefined;
    let cancelled = false;
    let generation = 0;
    const loadStoreSettings = async () => {
      const sequence = ++generation;
      try {
        const res = await authenticatedApiFetch("/api/store/settings");
        const json = await res.json();
        if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
        if (cancelled || sequence !== generation) return;
        setStoreSettings(normalizeStoreSettings(json.data?.settings));
        setStoreSettingsUpdatedAt(json.data?.updatedAt || "");
      } catch (error) {
        // โหลดค่าตั้งค่าไม่ได้ให้ใช้ค่าเริ่มต้นต่อ ห้ามบล็อกการใช้งานสโตร์
        console.warn("Store settings load failed", error?.message || error);
      }
    };
    void loadStoreSettings();
    const onVisibilityChange = () => { if (document.visibilityState === "visible" && displayTab !== STORE_SETTINGS_TAB_ID) void loadStoreSettings(); };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => { cancelled = true; document.removeEventListener("visibilitychange", onVisibilityChange); };
  }, [authenticatedApiFetch, fbAuthReady, hasAuthToken, state.auth?.role, displayTab]);
  useEffect(() => {
    if (state.auth?.role !== "store") setStoreSettingsPin("");
  }, [state.auth?.role]);
  const fetchOperationsKpi = useCallback(async () => {
    if (!fbAuthReady || !isOperationsKpi || !["store", "pack"].includes(state.auth?.role) || !kpiPeriodFrom || !kpiPeriodTo) return;
    const generation = ++kpiGenerationRef.current;
    setKpiLoading(true);
    setKpiError("");
    try {
      const params = new URLSearchParams({ from: kpiPeriodFrom, to: kpiPeriodTo });
      const response = await authenticatedApiFetch(`/api/operations-kpi?${params}`);
      const json = await response.json();
      if (!response.ok || !json?.ok) throw new Error(json?.error || `HTTP ${response.status}`);
      if (generation !== kpiGenerationRef.current) return;
      setKpiData({ orders: json.orders, reports: json.reports, key: kpiRequestKey, updatedAt: new Date().toISOString() });
    } catch (error) {
      if (generation === kpiGenerationRef.current) setKpiError(error?.message || String(error));
    } finally {
      if (generation === kpiGenerationRef.current) setKpiLoading(false);
    }
  }, [authenticatedApiFetch, fbAuthReady, isOperationsKpi, state.auth?.role, kpiPeriodFrom, kpiPeriodTo, kpiRequestKey]);
  useEffect(() => {
    const generationRef = kpiGenerationRef;
    if (!kpiPeriodFrom || !kpiPeriodTo) {
      setKpiLoading(false);
      setKpiError("");
    }
    fetchOperationsKpi();
    const timer = isOperationsKpi && kpiAutoRefresh ? window.setInterval(() => {
      if (document.visibilityState === "visible") fetchOperationsKpi();
    }, REPORT_REFRESH_INTERVALS.kpi) : null;
    return () => { ++generationRef.current; if (timer) window.clearInterval(timer); };
  }, [fetchOperationsKpi, isOperationsKpi, kpiAutoRefresh, kpiPeriodFrom, kpiPeriodTo]);
  useEffect(() => {
    if (state.auth?.role !== "driver" || displayTab !== "driver") return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await authenticatedApiFetch(`/api/orders/resequence?serviceDate=${encodeURIComponent(todayServiceDate)}`);
        const json = await res.json();
        if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
        if (!cancelled) setDriverSequenceOrder(Array.isArray(json.data?.orderIds) ? json.data.orderIds : []);
      } catch {
        if (!cancelled) setDriverSequenceOrder([]);
      }
    })();
    return () => { cancelled = true; };
  }, [authenticatedApiFetch, displayTab, state.auth?.role, todayServiceDate]);
  const fetchReportRangeOrders = useCallback(async () => {
    if (!["sales", "admin"].includes(state.auth?.role)) return;
    const { from, to } = selectedReportDateRange({
      mode: reportExportMode,
      date: reportExportDate,
      startDate: reportExportStartDate,
      endDate: reportExportEndDate,
    });
    setReportRangeLoading(true);
    setReportRangeError("");
    try {
      const idToken = await refreshAuthToken(true);
      const res = await fetch("/api/orders/report-range", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ from, to })
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setReportRangeOrders(Array.isArray(json.data) ? json.data : []);
    } catch (error) {
      setReportRangeError(error?.message || String(error));
    } finally {
      setReportRangeLoading(false);
    }
  }, [state.auth?.role, reportExportMode, reportExportDate, reportExportStartDate, reportExportEndDate, refreshAuthToken]);

  useEffect(() => {
    if (displayTab !== "reports") return;
    fetchReportRangeOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayTab, reportExportMode, reportExportDate, reportExportStartDate, reportExportEndDate, state.auth?.role]);

  // งานค้างต้องถามจากเซิร์ฟเวอร์ ไม่ใช้รายการ orders ในเครื่อง เพราะรายการนั้นจำกัดตาม updatedAt
  // งานที่ค้างมาหลายวันจึงหลุดออกจากหน้าต่างนั้นไปแล้วและจะไม่ถูกมองเห็นเลย
  const loadStrandedOrders = useCallback(async () => {
    if (!["sales", "admin"].includes(state.auth?.role)) return;
    setStrandedLoading(true);
    try {
      const res = await authenticatedApiFetch("/api/orders/stranded");
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setStrandedOrders(Array.isArray(json.data?.orders) ? json.data.orders : []);
    } catch (error) {
      setSyncStatus(`⚠️ โหลดงานค้างไม่สำเร็จ: ${error?.message || error}`);
    } finally {
      setStrandedLoading(false);
    }
  }, [authenticatedApiFetch, state.auth?.role]);

  useEffect(() => {
    if (displayTab !== "sales" || !isPageVisible) return;
    loadStrandedOrders();
  }, [displayTab, isPageVisible, loadStrandedOrders]);

  // ปุ่มเปิดใช้ได้เฉพาะเมื่อทุกใบที่เลือกรองรับ action นั้น ไม่งั้นกดแล้วจะถูก API ปฏิเสธทั้งชุด



  const parseChatTime = (v) => {
    try {
      if (!v) return null;
      if (typeof v?.toDate === "function") return v.toDate(); // Firestore Timestamp
      const d = new Date(v);
      return Number.isNaN(d.getTime()) ? null : d;
    } catch {
      return null;
    }
  };

  useEffect(() => {
    if (!chatOpen) return;
    scrollChatToBottom();
  }, [chatOpen]);

  const getLastReadChatCount = () => {
    try {
      const v = localStorage.getItem(chatLastReadKey);
      const n = Number(v || 0);
      if (n > 1_000_000) return 0; // Old versions stored timestamps in this key.
      return Number.isFinite(n) ? n : 0;
    } catch {
      return 0;
    }
  };

  const markChatReadToCount = (count) => {
    try {
      const n = Math.max(0, Number(count || 0));
      localStorage.setItem(chatLastReadKey, String(Number.isFinite(n) ? n : 0));
      setUnreadChatCount(0);
    } catch {}
  };

  const markChatReadUpToLatest = () => {
    const latestCount = Number(chatMeta?.messageCount || 0);
    if (latestCount > 0) markChatReadToCount(latestCount);
  };

  useEffect(() => {
    // Update unread badge from the one-doc chat summary, not from the messages list.
    const latestCount = Number(chatMeta?.messageCount || 0);
    if (!latestCount) {
      setUnreadChatCount(0);
      return;
    }
    if (chatOpen) {
      markChatReadToCount(latestCount);
      return;
    }
    const lastRead = getLastReadChatCount();
    setUnreadChatCount(Math.max(0, latestCount - lastRead));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatMeta?.messageCount, chatOpen, chatLastReadKey]);

  useEffect(() => {
    if (!chatOpen) return;
    if (!chatMessages?.length) return;
    const latest = chatMessages[chatMessages.length - 1];
    if (latest?.id && latest.id !== lastChatIdRef.current) {
      lastChatIdRef.current = latest.id;
      // next tick so DOM paints first
      setTimeout(scrollChatToBottom, 0);
    }
  }, [chatOpen, chatMessages]);

  useEffect(() => {
    if (!chatMessages?.length) return;
    // Find latest emergency in the last 50
    const latestEmergency = [...chatMessages].reverse().find((m) => m?.type === "emergency");
    if (!latestEmergency?.id) return;
    if (latestEmergency.id === lastEmergencyIdRef.current) return;
    if (latestEmergency.id === lastEmergencySeenIdFromStorage) {
      lastEmergencyIdRef.current = latestEmergency.id;
      return;
    }

    // If emergency is old (e.g., refresh), don't keep alerting.
    const t = parseChatTime(latestEmergency.createdAt);
    if (t && (Date.now() - t.getTime()) > 2 * 60_000) {
      lastEmergencyIdRef.current = latestEmergency.id;
      try { localStorage.setItem("hillkoff_last_emergency_id", latestEmergency.id); } catch {}
      return;
    }
    lastEmergencyIdRef.current = latestEmergency.id;
    try { localStorage.setItem("hillkoff_last_emergency_id", latestEmergency.id); } catch {}

    // Don't alert the sender repeatedly on their own device
    const myPhone = String(state.auth?.phone || "");
    const isMine = myPhone && String(latestEmergency.sender_phone || "") === myPhone;
    if (isMine) return;

    // Alert everyone
    playNotificationSound();
    requestNotifyPermission().then((ok) => {
      if (!ok) return;
      try {
        new Notification("🚨 แจ้งเหตุฉุกเฉิน", {
          body: `${latestEmergency.sender_name || "ไม่ระบุ"}: ${latestEmergency.message || ""}`.slice(0, 180),
        });
      } catch {}
    });
    try {
      if (typeof window !== "undefined") {
        alert(`🚨 แจ้งเหตุฉุกเฉิน\n\nจาก: ${latestEmergency.sender_name || "-"}\nโทร: ${latestEmergency.sender_phone || "-"}\n\n${latestEmergency.message || ""}`);
      }
    } catch {}
  }, [chatMessages, state.auth?.phone, lastEmergencySeenIdFromStorage]);


		  const upsertRouteTaskToFirestore = useCallback(async (task) => {
		    try {
		      const db = getFirestoreDb();
		      const taskForDB = {
		        type: task.type || "branch",
		        routeDirection: task.routeDirection || "",
		        origin: task.origin || "",
		        destinationSummary: task.destinationSummary || "",
		        driverId: task.driverId || "",
		        driverName: task.driverName || "",
		        driverPhone: task.driverPhone || "",
		        status: task.status || "กำลังวิ่ง",
		        note: task.note || "",
		        stops: Array.isArray(task.stops) ? task.stops.map((stop) => ({
		          id: stop.id || "",
		          name: stop.name || "",
		          kind: stop.kind || "destination",
		          status: stop.status || "รอเช็คอิน",
		          checkedInAt: stop.checkedInAt || "",
		          note: stop.note || "",
		          sharedToLine: Boolean(stop.sharedToLine)
		        })) : [],
		        originStartedAt: task.originStartedAt || "",
		        startedAt: task.startedAt || new Date().toISOString(),
		        completedAt: task.completedAt || "",
		        serviceDate: task.serviceDate || toServiceDateKey(task.startedAt || new Date()),
		        updatedAt: new Date().toISOString()
		      };
		      await fb.setDoc(fb.doc(db, "route_tasks", String(task.id)), taskForDB, { merge: true });
		      return { ok: true };
		    } catch (e) {
		      return { ok: false, error: e?.message || String(e) };
		    }
		  }, []);

  useEffect(() => {
    const entries = [...routeTasksToSyncRef.current]
      .map((id) => ({
        id,
        task: (state.routeTasks || []).find((item) => item.id === id),
        revision: routeTaskSyncRevisionRef.current.get(id),
      }))
      .filter(({ id, task }) => task && !routeTaskSyncInFlightRef.current.has(id));
    if (!entries.length) return;
    entries.forEach(({ id }) => routeTaskSyncInFlightRef.current.add(id));
    void Promise.all(entries.map(async ({ id, task, revision }) => {
      const saved = await upsertRouteTaskToFirestore(task);
      if (saved.ok) {
        const retryTimer = routeTaskSyncRetryTimerRef.current.get(id);
        if (retryTimer) {
          window.clearTimeout(retryTimer);
          routeTaskSyncRetryTimerRef.current.delete(id);
        }
        if (routeTaskSyncRevisionRef.current.get(id) === revision) {
          routeTasksToSyncRef.current.delete(id);
          routeTaskSyncRevisionRef.current.delete(id);
        } else {
          setRouteTaskSyncTick((value) => value + 1);
        }
      } else {
        console.error(`Failed to sync route task ${id}:`, saved.error);
        if (!routeTaskSyncRetryTimerRef.current.has(id)) {
          const timer = window.setTimeout(() => {
            routeTaskSyncRetryTimerRef.current.delete(id);
            setRouteTaskSyncTick((value) => value + 1);
          }, 5000);
          routeTaskSyncRetryTimerRef.current.set(id, timer);
        }
      }
      routeTaskSyncInFlightRef.current.delete(id);
    }));
  }, [routeTaskSyncTick, state.routeTasks, upsertRouteTaskToFirestore]);




		  const upsertCustomerToFirestore = async (customer, { allowDuplicatePhone = false } = {}) => {
		    try {
		      const idToken = await refreshAuthToken(true);
		      const res = await fetch("/api/customers/upsert", {
		        method: "POST",
		        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
		        body: JSON.stringify({ idToken, customer, allowDuplicatePhone })
		      });
		      const json = await res.json().catch(() => null);
		      if (!res.ok || !json?.ok) {
		        return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status, data: json?.data || null };
		      }
		      return { ok: true, data: json.data || null };
		    } catch (e) {
		      return { ok: false, error: e?.message || String(e), status: e?.status || 0 };
		    }
		  };

	  // Keep the selected driver identity synchronized with the authenticated profile.
	  useEffect(() => {
	    if (state.auth?.driverId) setDriverId(state.auth.driverId);
	  }, [state.auth?.driverId]);

  const customers = useMemo(() => {
    const byId = new Map((state.customers || []).map((customer) => [customer.id, customer]));
    historicalCustomers.forEach((customer) => { if (!byId.has(customer.id)) byId.set(customer.id, customer); });
    return Array.from(byId.values());
  }, [state.customers, historicalCustomers]);
  const orders = state.orders;
  const transferredQueueStatuses = ["queued", "completed", "outstation_ready", "grab_completed", "grab_ready", "grab_picked_up", "pack_archived", "driver_archived"];
  const preparationOrders = (orders || []).filter(order => order.workflowType && !transferredQueueStatuses.includes(order.queueStatus));
  const chiangmaiPreparationOrders = (orders || []).filter(isChiangmaiPreparationOrder);
  const isOpenPackQueueStatus = (status) => ["pending", "working", "waiting"].includes(status || "pending");
  const packStoreCheckingOrders = getPackStoreCheckingOrders(orders || []);
  const packDriverQueueOrders = getPackDriverQueueOrders(orders || [], todayServiceDate);
  // Old Grab / customer pick-up orders (feature retired) never enter the pack queue.
  const packWorkOrders = preparationOrders.filter(order => !["outstation", "grab_pickup", "customer_pickup"].includes(order.deliveryMethod) && order.packStatus !== "blocked" && isOpenPackQueueStatus(order.packStatus));
  const packReworkOrders = (orders || []).filter(order => order.reworkRequired === true && order.deliveryMethod !== "outstation");
  const packBlockedReworkOrders = packReworkOrders.filter(order => order.packStatus === "blocked");
  const salesOutstationPackOrders = preparationOrders.filter(order => order.deliveryMethod === "outstation" && ["pending", "working", "waiting", "partial"].includes(order.packStatus));
  const salesOutstationHistory = (orders || []).filter(order => isOutstationOrder(order) && ["outstation_ready", "completed"].includes(order.queueStatus));





  const loadOutstationLabelJobs = async () => {
    setOutstationLabelJobsLoading(true);
    try {
      const idToken = await refreshAuthToken(true);
      const res = await fetch("/api/outstation-labels/jobs", { headers: { Authorization: `Bearer ${idToken}` } });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setOutstationLabelJobs(Array.isArray(json.data) ? json.data : []);
    } catch (e) { setSyncStatus(`❌ โหลดประวัติการพิมพ์ไม่สำเร็จ: ${e?.message || e}`); }
    finally { setOutstationLabelJobsLoading(false); }
  };


  function applyOutstationQrScan(order) {
    setState(previous => ({ ...previous, orders: previous.orders.map(item => item.id === order.id ? { ...item, ...order } : item) }));
    setSyncStatus(`✅ บันทึกการส่งมอบขนส่ง ${order.customerName || order.id} แล้ว`);
  }
  const reportToKpiOrder = (report, department) => ({
    ...report,
    id: `report:${report.id}`,
    customerName: report.bookingNumber || (report.type === "online" ? "ใบขายออนไลน์" : "ใบสั่งจอง"),
    workflowType: "store_report",
    storeStatus: report.deletedAt ? "archived" : report.status === "saved" ? "checked" : report.status === "draft" ? "pending" : report.status || "pending",
    packStatus: report.deletedAt ? "archived" : isClosedByStore(report) ? "closed" : report.packStatus || (department === "pack" ? "pending" : "blocked"),
    queueStatus: report.deletedAt ? "report_archived" : "report_active",
    sourceType: report.type === "online" ? "ใบขายออนไลน์" : "ใบสั่งจอง"
  });
  const kpiSourceOrders = isOperationsKpi ? kpiData.orders : orders;
  const kpiSourceReports = isOperationsKpi ? kpiData.reports : storeReports;
  const storeKpiReportOrders = (kpiSourceReports || []).filter(report => ["booking", "online"].includes(report.type)).map(report => reportToKpiOrder(report, "store"));
  const packKpiReportOrders = (kpiSourceReports || []).filter(report => ["booking", "online"].includes(report.type)).map(report => reportToKpiOrder(report, "pack"));
  const storeKpiOrders = [...(kpiSourceOrders || []).filter(order => order.workflowType === "store_route"), ...storeKpiReportOrders];
  const packKpiOrders = [...(kpiSourceOrders || []).filter(order => order.workflowType && order.workflowType !== "direct_driver" && order.packStatus !== "blocked"), ...packKpiReportOrders];
  const activeStoreKpiOrders = storeKpiOrders.filter(order => !["archived"].includes(order.storeStatus));
  const activePackKpiOrders = packKpiOrders.filter(order => !["pack_archived", "report_archived"].includes(order.queueStatus) && order.packStatus !== "archived");
  const storeKpiReturned = storeKpiOrders.filter(order => order.storeStatus === "returned");
  const packKpiReturned = packKpiOrders.filter(order => order.packStatus === "returned");
  const storeKpiPending = activeStoreKpiOrders.filter(order => ["pending", "working", "waiting", "partial", "returned", "draft"].includes(order.storeStatus));
  const packKpiPending = activePackKpiOrders.filter(order => ["pending", "working", "waiting", "partial", "returned", "wrong"].includes(order.packStatus));
  const isOverdueWorkflowOrder = order => {
    const createdAt = Date.parse(order.createdAt || "");
    return Number.isFinite(createdAt) && Date.now() - createdAt >= 86400000;
  };
  const packKpiOverdue = packKpiPending.filter(isOverdueWorkflowOrder);
  const storeKpiCompleted = activeStoreKpiOrders.filter(order => order.storeStatus === "checked");
  const packKpiCompleted = activePackKpiOrders.filter(order => order.packStatus === "checked");
  const getWorkflowEvents = order => Array.isArray(order.activity) && order.activity.length ? order.activity : Array.isArray(order.workflowHistory) ? order.workflowHistory : [];
  const getReturnEvents = order => {
    const events = getWorkflowEvents(order).filter(item => item?.result === "returned" || item?.toStatus === "returned");
    if (events.length || !order.returnedToStoreAt) return events;
    return [{ id: `legacy-return-${order.id}`, action: "pack_update", role: "pack", at: order.returnedToStoreAt, result: "returned", toStatus: "returned", reason: order.returnReason || "", storePackerName: order.storePackerName || "", storeCheckerName: order.storeCheckerName || "" }];
  };
  const buildKpiActivityRows = (sourceOrders, department) => sourceOrders.flatMap(order => {
    const returnedAtMs = Date.parse(order.returnedToStoreAt || 0);
    const events = getWorkflowEvents(order).filter(item => isInKpiPeriod(item.at, kpiPeriod));
    if (order.returnedToStoreAt && isInKpiPeriod(order.returnedToStoreAt, kpiPeriod) && !events.some(item => item?.result === "returned" || item?.toStatus === "returned" || Date.parse(item.at || 0) === returnedAtMs)) {
      events.push(getReturnEvents(order)[0]);
    }
    return events.filter(Boolean).map((item, index) => {
      const eventAtMs = Date.parse(item.at || 0);
      const isReturn = item.result === "returned" || item.toStatus === "returned" || (returnedAtMs > 0 && eventAtMs === returnedAtMs);
      const isAfterReturn = returnedAtMs > 0 && eventAtMs > returnedAtMs;
      let title = item.action || "อัปเดตสถานะออเดอร์";
      let note = item.note || order.customerName || order.id;
      if (isReturn) {
        title = "ห้องแพ็คพบของผิดและส่งกลับสโตร์";
        note = `${order.customerName || order.id} · ผู้จัดสโตร์: ${item.storePackerName || order.storePackerName || "ไม่ระบุ"} · ผู้ตรวจสโตร์: ${item.storeCheckerName || order.storeCheckerName || "ไม่ระบุ"} · เหตุผล: ${item.reason || order.returnReason || "ไม่ระบุ"}`;
      } else if (isAfterReturn && item.role === "store") {
        title = "สโตร์แก้ไขและส่งตรวจใหม่";
        note = `${order.customerName || order.id} · ผู้ดำเนินการ: ${item.name || item.packerName || order.storePackerName || "ไม่ระบุ"}`;
      } else if (isAfterReturn && item.role === "pack" && ["checked", "partial"].includes(item.toStatus || order.packStatus)) {
        title = "ห้องแพ็คตรวจซ้ำและปิดเคส";
        note = `${order.customerName || order.id} · ผู้ตรวจ: ${item.checkerName || order.packCheckerName || item.name || "ไม่ระบุ"}`;
      } else if (item.action === "created") title = order.orderEntrySource === "store_assist" ? "สโตร์ช่วยคีย์ออเดอร์เร่งด่วน" : "ฝ่ายขายสร้างออเดอร์";
      else if (item.action === "created_draft") title = `${order.sourceType || "สโตร์"}บันทึกร่าง`;
      else if (item.action === "confirmed") title = `${order.sourceType || "สโตร์"}ยืนยันรายการ`;
      else if (item.action === "updated") title = `${order.sourceType || "สโตร์"}แก้ไขรายการ`;
      else if (item.action === "deleted" || item.action === "pack_archive") title = "นำรายการออกจากคิว (เก็บประวัติ)";
      else if (item.action === "pack_checked") title = `ห้องแพ็คยืนยัน${order.sourceType || "รายการ"}ครบ`;
      else if (item.action === "pack_partial") title = `ห้องแพ็คพบ${order.sourceType || "รายการ"}ของไม่ครบ`;
      else if (item.action === "pack_wrong") title = `ห้องแพ็คแจ้ง${order.sourceType || "รายการ"}จัดสินค้าผิด`;
      else if (item.action === "pack_auto_checked") title = "ครบอัตโนมัติ (ผ่านวัน ห้องแพ็คไม่ได้ตรวจ)";
      else if (item.action === "store_update") title = "สโตร์อัปเดตการตรวจสินค้า";
      else if (item.action === "store_booking_update") title = item.result === "booking_numbers_confirmed" ? "สโตร์ยืนยันเลขใบสั่งจอง" : "สโตร์บันทึกร่างเลขใบสั่งจอง";
      else if (item.action === "pack_update") title = "ห้องแพ็คอัปเดตการตรวจสินค้า";
      return { id: `${department}-${order.id}-${item.id || item.at || index}`, at: item.at, title, note };
    });
  });
  const todayOrdersOnly = (orders || []).filter(isTodayOrder);
  const salesDispatchOrdersToday = (orders || []).filter((order) => isSalesDispatchActivityOnDate(order, todayServiceDate));
  const manualDeliveryOrders = salesDispatchOrdersToday.filter((order) => ["กำลังส่ง", "กำลังจัดส่ง"].includes(String(order.status || "")));
  const packTodayOrders = packKpiOrders.filter(order => isInKpiPeriod(getOrderServiceDate(order), kpiPeriod));
  const activePackTodayOrders = packTodayOrders.filter(order => !["pack_archived", "report_archived"].includes(order.queueStatus) && order.packStatus !== "archived");
  const packTodayCompleted = activePackTodayOrders.filter(order => ["checked", "partial"].includes(order.packStatus)).length;
  const drivers = state.drivers?.length ? state.drivers : initialDrivers;
  const auth = state.auth || {};
  const fetchStoreReports = async ({ date = "", month = "", query = "", type = "", includeDeleted = false, kpi = false, silent = false } = {}) => {
    if (!["store", "pack"].includes(auth.role)) return;
    // การ refresh เบื้องหลังข้ามได้ถ้ามีคำขอค้างอยู่ แต่คำขอที่ผู้ใช้กดเอง (ค้นหา/เปลี่ยนแท็บ)
    // ต้องไม่ถูกทิ้งเงียบๆ ไม่งั้นกดค้นหาตอน refresh อัตโนมัติทำงานอยู่จะไม่เกิดอะไรขึ้นเลย
    if (silent && storeReportsFetchInFlightRef.current) return;
    const generation = storeReportsFetchGenerationRef.current + 1;
    storeReportsFetchGenerationRef.current = generation;
    storeReportsFetchInFlightRef.current = true;
    if (!silent) setStoreReportsLoading(true);
    try {
      const params = new URLSearchParams();
      if (date) params.set("date", date);
      if (month) params.set("month", month);
      if (query.trim()) params.set("q", query.trim());
      if (includeDeleted) params.set("includeDeleted", "true");
      if (kpi) {
        params.set("kpi", "true");
        params.set("fromDate", `${currentMonthKey}-01`);
      }
      if (type) params.set("type", type);
      const res = await authenticatedApiFetch(`/api/store/reports${params.size ? `?${params.toString()}` : ""}`);
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      // ผลของคำขอที่ถูกแทนที่ไปแล้วมาถึงช้า ต้องทิ้ง ไม่งั้นจะทับผลของคำขอล่าสุด
      if (generation !== storeReportsFetchGenerationRef.current) return;
      setStoreReports(Array.isArray(json.data) ? json.data : []);
      setStoreReportsUpdatedAt(new Date());
      setStoreReportsError("");
    } catch (error) {
      if (generation !== storeReportsFetchGenerationRef.current) return;
      setStoreReportsError(error?.message || "โหลดรายงานสโตร์ไม่สำเร็จ");
      setSyncStatus(`❌ โหลดรายงานสโตร์ไม่สำเร็จ: ${error?.message || error}`);
    } finally {
      // เฉพาะคำขอล่าสุดที่เคลียร์ flag ได้ คำขอเก่าที่เพิ่งจบต้องไม่ปลดล็อกทับคำขอที่ยังวิ่งอยู่
      if (generation === storeReportsFetchGenerationRef.current) {
        storeReportsFetchInFlightRef.current = false;
        if (!silent) setStoreReportsLoading(false);
      }
    }
  };
  const fetchStoreReportIssues = useCallback(async () => {
    const isStoreReportView = ["store-booking", "store-online"].includes(displayTab);
    if (auth.role !== "store" || !isStoreReportView || document.visibilityState !== "visible") return;
    try {
      const res = await authenticatedApiFetch("/api/store/reports?alerts=true");
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setStoreReportIssues({
        booking: json.data?.booking || { count: 0, items: [] },
        online: json.data?.online || { count: 0, items: [] }
      });
    } catch (error) {
      setSyncStatus(`⚠️ โหลดรายการของไม่ครบไม่สำเร็จ: ${error?.message || error}`);
    }
  }, [auth.role, authenticatedApiFetch, displayTab]);
  useEffect(() => {
    const isStoreReportView = ["store-booking", "store-online"].includes(displayTab);
    if (auth.role !== "store" || !isStoreReportView) return;
    fetchStoreReportIssues();
    const timer = window.setInterval(fetchStoreReportIssues, REPORT_REFRESH_INTERVALS.issues);
    return () => window.clearInterval(timer);
  }, [auth.role, displayTab, fetchStoreReportIssues]);
  const storeTransferEnabled = auth.role === "store" && getEnabledStoreModules(storeSettings).some((module) => module.id === "store-transfer");
  const fetchStoreTransferAlerts = useCallback(async () => {
    try {
      const res = await authenticatedApiFetch("/api/store/transfers?alerts=true");
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setStoreTransferUnresolved({ count: Number(json.data?.count) || 0 });
    } catch (error) {
      setSyncStatus(`⚠️ โหลดรายการใบโอนไม่ครบไม่สำเร็จ: ${error?.message || error}`);
    }
  }, [authenticatedApiFetch]);
  useEffect(() => {
    if (!fbAuthReady || !hasAuthToken || !storeTransferEnabled || !isPageVisible) return undefined;
    fetchStoreTransferAlerts();
    const timer = window.setInterval(fetchStoreTransferAlerts, REPORT_REFRESH_INTERVALS.issues);
    return () => window.clearInterval(timer);
  }, [fbAuthReady, hasAuthToken, storeTransferEnabled, isPageVisible, fetchStoreTransferAlerts]);
  const handleStoreTransferUnresolved = useCallback((count) => setStoreTransferUnresolved({ count: Number(count) || 0 }), []);
  const storeProfile = useMemo(() => ({ uid: fbUid, name: auth.name || "" }), [fbUid, auth.name]);
  useEffect(() => {
    storeReportQueryRef.current = storeReportQuery;
  });
  useEffect(() => {
    const isKpi = displayTab === "pack-dashboard";
    if (isKpi) return undefined;
    const reportType = ["store-booking", "pack-booking"].includes(displayTab) ? "booking" : ["store-online", "pack-online"].includes(displayTab) ? "online" : "";
    const shouldFetchReports = (auth.role === "store" && (["store-booking", "store-online"].includes(displayTab)))
      || (auth.role === "pack" && ["pack-booking", "pack-online", "pack-dashboard"].includes(displayTab));
    const monthlyPackHistory = auth.role === "pack" && ["pack-booking", "pack-online"].includes(displayTab) && packReportPeriod === "month";
    if (shouldFetchReports) fetchStoreReports({ date: !monthlyPackHistory && !storeReportSearchActive ? storeReportDate : "", month: monthlyPackHistory && !storeReportSearchActive ? storeReportDate.slice(0, 7) : "", query: storeReportSearchActive ? storeReportQuery : "", type: reportType, includeDeleted: isKpi || storeReportIncludeDeleted, kpi: isKpi });
    const isStoreReport = auth.role === "store" && (["store-booking", "store-online"].includes(displayTab));
    if (!isKpi && !isStoreReport) return undefined;
    if (isKpi && !kpiAutoRefresh) return undefined;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (isKpi) fetchStoreReports({ includeDeleted: true, kpi: true, silent: true });
      else fetchStoreReports({ date: storeReportSearchActive || monthlyPackHistory ? "" : storeReportDate, month: monthlyPackHistory && !storeReportSearchActive ? storeReportDate.slice(0, 7) : "", query: storeReportSearchActive ? storeReportQueryRef.current : "", type: reportType, includeDeleted: storeReportIncludeDeleted, silent: true });
    }, isKpi ? REPORT_REFRESH_INTERVALS.kpi : REPORT_REFRESH_INTERVALS.reports);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auth.role, displayTab, storeReportDate, storeReportSearchActive, storeReportIncludeDeleted, kpiAutoRefresh, packReportPeriod]);

  const updateReportPackStatus = async (item, packStatus, returnReason = "") => {
    const checkerName = reportPackCheckerName.trim();
    if (!checkerName) return setSyncStatus("⚠️ กรุณาเลือกชื่อผู้ตรวจห้องแพ็ค");
    const needsReason = ["returned", "wrong"].includes(packStatus);
    if (needsReason && !returnReason.trim()) {
      setOnlineReturnTarget({ ...item, nextPackStatus: packStatus });
      setOnlineReturnReason("");
      return;
    }
    const reason = needsReason ? returnReason.trim() : "";
    try { const res = await authenticatedApiFetch("/api/store/reports", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.id, packStatus, reason, checkerName }) }); const json = await res.json(); if (!res.ok || !json?.ok) throw new Error(json?.error || "อัปเดตไม่สำเร็จ"); setStoreReports(items => items.map(row => row.id === item.id ? json.data : row)); setSyncStatus("✅ อัปเดตผลตรวจของห้องแพ็คแล้ว"); } catch (e) { setSyncStatus(`❌ อัปเดตไม่สำเร็จ: ${e?.message || e}`); }
  };

  const confirmSelectedPackReports = async (type, ids) => {
    const uniqueIds = [...new Set(ids || [])];
    if (!uniqueIds.length || packReportBulkSubmitting) return;
    const checkerName = reportPackCheckerName.trim();
    if (!checkerName) return setSyncStatus("⚠️ กรุณาเลือกชื่อผู้ตรวจห้องแพ็ค");
    setPackReportBulkSubmitting(true);
    try {
      const res = await authenticatedApiFetch("/api/store/reports", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "bulk_confirm", type, ids: uniqueIds, checkerName }) });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "ยืนยันรายการไม่สำเร็จ");
      const confirmedAt = json.data.confirmedAt;
      setStoreReports((items) => items.map((item) => json.data.ids.includes(item.id) ? { ...item, packStatus: "checked", status: "saved", packUpdatedAt: confirmedAt, packCheckerName: checkerName, returnReason: "" } : item));
      setPackReportSelectedIds((current) => current.filter((id) => !json.data.ids.includes(id)));
      setSyncStatus(`✅ ห้องแพ็คยืนยันครบ ${json.data.ids.length} รายการแล้ว`);
    } catch (error) { setSyncStatus(`❌ ยืนยันรายการไม่สำเร็จ: ${error?.message || error}`); }
    finally { setPackReportBulkSubmitting(false); }
  };

  const resubmitStoreReport = async (item) => {
    if (!storeStaffNames.length) return setSyncStatus("⚠️ กรุณาเพิ่มพนักงานใน ตั้งค่าสโตร์ > พนักงานสโตร์ ก่อนส่งตรวจใหม่");
    const checkerName = (window.prompt("ชื่อผู้ตรวจสโตร์ที่แก้ไขรายการ:", reportStoreCheckerName || storeStaffNames[0] || lastCheckerNames.store || auth.name || "") ?? "").trim();
    if (!checkerName) return setSyncStatus("⚠️ กรุณาระบุชื่อผู้ตรวจสโตร์");
    if (!storeStaffNames.includes(checkerName)) return setSyncStatus("⚠️ กรุณาเลือกชื่อจากรายชื่อพนักงานในตั้งค่าสโตร์");
    const reason = window.prompt("ระบุสิ่งที่สโตร์แก้ไขแล้ว (ถ้ามี):", "") ?? "";
    try { const res = await authenticatedApiFetch("/api/store/reports", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.id, action: "resubmit", reason, checkerName }) }); const json = await res.json(); if (!res.ok || !json?.ok) throw new Error(json?.error || "ส่งตรวจใหม่ไม่สำเร็จ"); setStoreReports(items => items.map(row => row.id === item.id ? json.data : row)); setReportStoreCheckerName(checkerName); setSyncStatus("✅ สโตร์แก้ไขและส่งให้ห้องแพ็คตรวจใหม่แล้ว"); } catch (e) { setSyncStatus(`❌ ส่งตรวจใหม่ไม่สำเร็จ: ${e?.message || e}`); }
  };

  useEffect(() => {
    if (!["sales", "admin", "store", "pack"].includes(auth.role)) return;
    const sequence = ++historicalCustomerSearchSeqRef.current;
    const query = (customerQuery.trim().length >= 3 ? customerQuery : orderCustomerSearch).trim();
    if (query.length < 3) return;
    const timer = setTimeout(async () => {
      try {
        const idToken = await refreshAuthToken(true);
        const res = await fetch(`/api/customers/search?q=${encodeURIComponent(query)}`, { headers: { Authorization: `Bearer ${idToken}` } });
        const json = await res.json();
        if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
        if (sequence !== historicalCustomerSearchSeqRef.current) return;
        setHistoricalCustomers((prev) => {
          const byId = new Map(prev.map((customer) => [customer.id, customer]));
          (json.data || []).forEach((customer) => {
            if (!byId.has(customer.id)) byId.set(customer.id, customer);
          });
          return Array.from(byId.values());
        });
      } catch (error) {
        if (sequence === historicalCustomerSearchSeqRef.current) setSyncStatus(`⚠️ ค้นหาข้อมูลเก่าไม่สำเร็จ: ${error?.message || error}`);
      }
    }, CUSTOMER_SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [auth.role, customerQuery, orderCustomerSearch, refreshAuthToken]);


  const selectedDriverProfile = useMemo(() => {
    return (drivers || []).find(d => d.id === (auth.driverId || driverId)) || {
      id: auth.driverId || driverId || "",
      name: auth.name || "",
      phone: auth.phone || ""
    };
  }, [drivers, auth.driverId, auth.name, auth.phone, driverId]);
  const latestDriverVehicleKey = useMemo(() => {
    if (auth.role !== "driver") return "";
    const driverKey = auth.driverId || auth.phone || driverId || "driver";
    return `hillkoff_latest_vehicle:${driverKey}`;
  }, [auth.role, auth.driverId, auth.phone, driverId]);
  const [latestDriverVehicleId, setLatestDriverVehicleId] = useState("");
  // ค่ารถถูกล็อกแล้วเมื่อคนขับเลือกเอง หรือกู้ค่าที่บันทึกไว้ของวันนี้ — ค่าเริ่มต้นอัตโนมัติต้องไม่ทับ
  const driverVehiclePickedRef = useRef(false);
  const [availableVehicles, setAvailableVehicles] = useState(HILLKOFF_VEHICLES);
  useEffect(() => {
    if (auth.role !== "driver" || !["driver-vehicle", "driver-sop", "driver"].includes(displayTab)) return;
    authenticatedApiFetch("/api/vehicle-master")
      .then((response) => response.json())
      .then((json) => { if (json?.ok && Array.isArray(json.data) && json.data.length) setAvailableVehicles(json.data); })
      .catch(() => {});
  }, [auth.role, displayTab, authenticatedApiFetch]);
  const dailyVehicleStartKey = useMemo(() => {
    if (auth.role !== "driver") return "";
    const driverKey = auth.driverId || auth.phone || driverId || "driver";
    return `hillkoff_vehicle_start:${driverKey}:${todayServiceDate}`;
  }, [auth.role, auth.driverId, auth.phone, driverId, todayServiceDate]);
  useEffect(() => {
    if (!dailyVehicleStartKey || typeof window === "undefined") {
      setDailyVehicleStartSaved(false);
      return;
    }
    try {
      const raw = localStorage.getItem(dailyVehicleStartKey);
      const saved = raw ? JSON.parse(raw) : null;
      if (saved?.odometerStart && saved?.vehicleId) {
        setDailyVehicleStartSaved(true);
        setDriverOdometerStart(formatWithCommas(saved.odometerStart));
        driverVehiclePickedRef.current = true;
        setDriverVehicleId(saved.vehicleId);
        return;
      }
    } catch {}
    driverVehiclePickedRef.current = false;
    setDailyVehicleStartSaved(false);
  }, [dailyVehicleStartKey]);
  useEffect(() => {
    if (!latestDriverVehicleKey || typeof window === "undefined") {
      setLatestDriverVehicleId("");
      return;
    }
    try {
      setLatestDriverVehicleId(localStorage.getItem(latestDriverVehicleKey) || "");
    } catch {
      setLatestDriverVehicleId("");
    }
  }, [latestDriverVehicleKey]);
  // เครื่องใหม่หรือล้างแคชแล้ว localStorage จะว่าง จึงถามรถคันล่าสุดจากโปรไฟล์คนขับที่เซิร์ฟเวอร์ด้วย
  useEffect(() => {
    if (auth.role !== "driver" || !latestDriverVehicleKey) return;
    authenticatedApiFetch("/api/vehicle-usage/latest")
      .then((response) => response.json())
      .then((json) => {
        const vehicleId = json?.ok ? String(json.data?.vehicleId || "") : "";
        if (!vehicleId) return;
        setLatestDriverVehicleId(vehicleId);
        try { localStorage.setItem(latestDriverVehicleKey, vehicleId); } catch {}
      })
      .catch(() => {});
  }, [auth.role, latestDriverVehicleKey, authenticatedApiFetch]);
  useEffect(() => {
    if (auth.role !== "driver") return;
    if (driverVehiclePickedRef.current) return;
    // ทะเบียนล่าสุดกับรายชื่อรถมาถึงคนละจังหวะ ถ้าหยุดตั้งแต่มีค่าแล้วจะค้างที่ค่าเดาแรกตลอด
    const nextVehicle = availableVehicles.find((vehicle) => vehicle.id === latestDriverVehicleId || vehicle.assetCode === latestDriverVehicleId)
      || findVehicleById(latestDriverVehicleId)
      || findDefaultVehicleForDriver(selectedDriverProfile);
    if (nextVehicle?.id && nextVehicle.id !== driverVehicleId) setDriverVehicleId(nextVehicle.id);
  }, [auth.role, driverVehicleId, latestDriverVehicleId, selectedDriverProfile, availableVehicles]);
  const driverAssessmentRoster = useMemo(() => {
    const map = new Map();
    const addDriver = (id, data = {}) => {
      const did = String(id || "").trim();
      if (!did) return;
      const current = map.get(did) || {};
      map.set(did, {
        id: did,
        name: data.name || data.driverName || current.name || did,
        phone: data.phone || data.driverPhone || current.phone || "",
        plate: data.plate || current.plate || "",
        zone: data.zone || current.zone || ""
      });
    };
    (driverAssessmentDrivers || []).forEach(d => addDriver(d.id, d));
    (drivers || []).forEach(d => addDriver(d.id, d));
    (orders || []).forEach(o => {
      if (o.driverId) addDriver(o.driverId, { driverName: o.driverName });
    });
    Object.values(state.driverLocations || {}).forEach(loc => addDriver(loc.driverId, loc));
    (driverAssessments || []).forEach(a => addDriver(a.driverId, a));
    return Array.from(map.values()).sort((a, b) => String(a.name).localeCompare(String(b.name), "th"));
  }, [driverAssessmentDrivers, drivers, orders, state.driverLocations, driverAssessments]);
  const selectedManualDeliveryOrders = manualDeliveryOrders.filter((order) => manualDeliverySelectedIds.includes(order.id));
  const submitManualDeliveryCompletion = async () => {
    if (!selectedManualDeliveryOrders.length) return setSyncStatus("⚠️ กรุณาเลือกงานที่ต้องการจบ");
    const reason = manualDeliveryReason.trim();
    if (reason.length < 5) return setSyncStatus("⚠️ กรุณาระบุเหตุผล อย่างน้อย 5 ตัวอักษร");
    const items = selectedManualDeliveryOrders.map((order) => ({ orderId: order.id, driverId: manualDeliveryDriverIds[order.id] || "" }));
    if (items.some((item) => !item.driverId)) return setSyncStatus("⚠️ กรุณาเลือกคนขับผู้ส่งจริงให้ครบทุกงานที่เลือก");
    if (!window.confirm(`จบงานแทนคนขับ ${items.length} งานใช่ไหม?\n\nระบบจะบันทึกชื่อผู้ส่งจริง เหตุผล และชื่อฝ่ายขายผู้ทำรายการ`)) return;
    setManualDeliverySubmitting(true);
    try {
      const res = await authenticatedApiFetch("/api/orders/manual-delivery-complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items, reason })
      });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setShowManualDeliveryCompletion(false);
      setManualDeliverySelectedIds([]);
      setManualDeliveryDriverIds({});
      setManualDeliveryReason("");
      setSyncStatus(`✅ จบงานแทนคนขับแล้ว ${json.data.count} งาน`);
    } catch (error) {
      setSyncStatus(`❌ จบงานแทนคนขับไม่สำเร็จ: ${error?.message || error}`);
    } finally {
      setManualDeliverySubmitting(false);
    }
  };
  const todayAssessmentByDriver = useMemo(() => {
    const map = new Map();
    (driverAssessments || []).forEach(a => {
      if (a.driverId) map.set(String(a.driverId), a);
    });
    return map;
  }, [driverAssessments]);
  const selectedCustomer = customers.find(customer => customer.id === selectedCustomerId) || null;
  const selectedCustomerDeliveryMethod = customerDefaultDeliveryMethod(selectedCustomer);
  useEffect(() => {
    if (!selectedCustomer || !customerDefaultAppliesToTab(displayTab)) return;
    setOrderForm(previous => applyCustomerDeliveryDefault(previous, selectedCustomer));
  }, [displayTab, selectedCustomer, selectedCustomerId, selectedCustomerDeliveryMethod]);
  // Driver can only see: (1) available orders (no driverId assigned), or (2) orders assigned to them specifically
  // คนขับที่มีงานในมืออยู่แล้วต้องเลื่อนผ่านการ์ดรับงานใหม่ทุกใบก่อนถึงงานที่กำลังส่ง จึงพับไว้ให้
  // ถ้ายังไม่แตะปุ่มพับเอง (null) ค่าจะปรับตามจำนวนงานในมือที่โหลดเข้ามาทีหลังได้เอง



  const saveCustomer = async () => {
	    const normalizedName = String(customerForm.name || "").trim();
	    if (!normalizedName) {
	      setSyncStatus("⚠️ กรุณากรอกชื่อลูกค้า");
	      return;
	    }
	    const nameKey = customerNameKey(normalizedName);
	    const phoneKey = digitsOnly(customerForm.phone);
	    const existingByName = customers.find(customer => customerNameKey(customer?.name) === nameKey);
	    if (existingByName) {
	      setSelectedCustomerId(existingByName.id);
	      setCustomerQuery(normalizedName);
	      setSyncStatus(`⚠️ มีลูกค้า "${existingByName.name}" อยู่แล้ว กรุณาเลือกใช้หรือแก้ไขข้อมูลเดิม`);
	      return;
	    }
	    const existingByPhone = phoneKey.length >= 8
	      ? customers.find(customer => digitsOnly(customer?.phone) === phoneKey)
	      : null;
	    if (existingByPhone) {
	      const shouldCreate = window.confirm(
	        `พบเบอร์ ${customerForm.phone} อยู่ในข้อมูลลูกค้า "${existingByPhone.name}" แล้ว\n\nต้องการเพิ่มเป็นลูกค้ารายใหม่จริงหรือไม่?`
	      );
	      if (!shouldCreate) {
	        setSelectedCustomerId(existingByPhone.id);
	        setCustomerQuery(customerForm.phone);
	        setSyncStatus(`ℹ️ เลือกข้อมูลลูกค้า "${existingByPhone.name}" ที่ใช้เบอร์นี้อยู่แล้ว`);
	        return;
	      }
	    }
	    const id = generateCustomerId();
	    const nextCustomer = { id, ...customerForm, name: normalizedName };
	    setSyncStatus(`⏳ กำลังบันทึกลูกค้า "${nextCustomer.name}"...`);
    let saved = await upsertCustomerToFirestore(nextCustomer, { allowDuplicatePhone: Boolean(existingByPhone) });
    if (!saved.ok && saved.data?.canOverride) {
      const confirmed = window.confirm(
        `เบอร์ ${nextCustomer.phone} ใช้อยู่กับลูกค้า "${saved.data.duplicateName}" แล้ว\n\nยืนยันเพิ่มเป็นลูกค้ารายใหม่โดยใช้เบอร์เดียวกันหรือไม่?`
      );
      if (!confirmed) {
        setSelectedCustomerId(saved.data.duplicateId);
        setSyncStatus(`ℹ️ เลือกข้อมูลลูกค้า "${saved.data.duplicateName}" ที่ใช้เบอร์นี้อยู่แล้ว`);
        return;
      }
      saved = await upsertCustomerToFirestore(nextCustomer, { allowDuplicatePhone: true });
    }
    if (!saved.ok) {
      if (saved.data?.duplicateId) {
        setSelectedCustomerId(saved.data.duplicateId);
        setCustomerQuery(saved.data.duplicateName || normalizedName);
        setSyncStatus(`⚠️ มีลูกค้าเดิมจาก${saved.data.duplicateField || "ข้อมูลซ้ำ"}แล้ว กรุณาเลือกข้อมูลเดิม`);
      } else {
        setSyncStatus(`⚠️ บันทึกลูกค้าไป Firestore ไม่สำเร็จ: ${saved.error}`);
      }
      return;
    }
	    setState(prev => ({
	      ...prev,
	      customers: [nextCustomer, ...(prev.customers || []).filter(customer => customer.id !== id)]
	    }));
	    setSelectedCustomerId(id);
	    setCustomerForm({ name: "", contact: "", phone: "", zone: "เมืองเชียงใหม่", address: "", mapUrl: "", note: "", defaultDeliveryMethod: "company_driver" });
	    setSyncStatus(`✅ บันทึกลูกค้า "${nextCustomer.name}" สำเร็จ`);
	  };

  const setAuth = authPatch => setState(prev => ({ ...prev, auth: { ...(prev.auth || {}), ...authPatch } }));

  const loginStaff = async (event) => {
    event.preventDefault();
    if (staffLoginInFlightRef.current) return;
    staffLoginInFlightRef.current = true;
    setStaffLoginSubmitting(true);
    try {
      setSyncStatus("⏳ กำลังเข้าสู่ระบบพนักงาน...");
      const cred = await signInWithStaffCredentials(loginForm.username, loginForm.password);
      const auth = await verifyStaffSession(cred.user);
      if (getFirebaseAuth().currentUser !== cred.user) return;
      if (!auth) {
        await fbLogout();
        throw new Error("บัญชีไม่มีสิทธิ์เข้าใช้งานสโตร์หรือห้องแพ็ค");
      }
      verifiedStaffUidRef.current = cred.user.uid;
      setState(prev => ({ ...prev, auth }));
      setLoginForm({ username: "", password: "" });
      setTab(auth.role === "store" ? getFirstEnabledStoreTab(getDefaultStoreSettings()) : "pack-work");
      setSyncStatus("✅ เข้าสู่ระบบสำเร็จ");
    } catch (e) {
      setSyncStatus(`❌ เข้าสู่ระบบไม่สำเร็จ: ${e?.message || e}`);
    } finally {
      staffLoginInFlightRef.current = false;
      setStaffLoginSubmitting(false);
    }
  };

  const logout = async () => {
    verifiedStaffUidRef.current = "";
    setState(prev => {
      const updated = { ...prev.onlineDrivers };
      if (auth.driverId) delete updated[auth.driverId];
      return { ...prev, onlineDrivers: updated };
    });
    try { await fbLogout(); } catch {}
    localStorage.removeItem("hillkoff_auth");
    setAuth({ role: "", name: "", phone: "", driverId: "", email: state.auth?.email || "", token: "" });
  };

  const createOrder = async () => {
    if (!selectedCustomerId) {
      setSyncStatus("❌ กรุณาเลือกลูกค้าจากรายชื่อ");
      return;
    }

    const customer = customers.find(c => c.id === selectedCustomerId);
    if (!customer) {
      setSyncStatus("❌ ไม่พบลูกค้าที่เลือก กรุณาเลือกใหม่");
      return;
    }
    const bookingDigits = digitsOnly(orderForm.bookingDigits).slice(0, 4);
    if (bookingDigits && bookingDigits.length !== 4) {
      setSyncStatus("❌ กรุณากรอกเลขที่ใบสั่งจองให้ครบ 4 หลัก");
      return;
    }
    const selectedBookingPrefix = String(orderForm.bookingPrefix === "custom" ? orderForm.bookingCustomPrefix : orderForm.bookingPrefix || "").replace(/-/g, "").trim().toUpperCase();
    if (bookingDigits && !selectedBookingPrefix) {
      setSyncStatus("❌ กรุณากรอกรหัสหน้า หรือเคลียร์เลข 4 หลักออกก่อน");
      return;
    }
    const currentBookingNumber = bookingDigits && selectedBookingPrefix ? `${selectedBookingPrefix}-${bookingDigits}` : "";
    const bookingNumbers = [...new Set([...(orderForm.bookingNumbers || []), currentBookingNumber, orderForm.urgentBookingNumber].map(normalizeBookingNumber).filter(Boolean))];
    const preparation = initialPreparationStatuses(orderForm.deliveryMethod, orderForm.workflowType);
    const workflowType = preparation.workflowType;
    
    const id = generateOrderId();
    const serviceDate = toServiceDateKey(new Date());
    const bookingMonthKey = String(orderForm.bookingMonthKey || "").slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(bookingMonthKey)) {
      setSyncStatus("❌ กรุณาเลือกรอบเดือนของเลขที่ใบสั่งจอง");
      return;
    }
    const nextOrder = {
      id,
      serviceDate,
      customerId: customer.id,
      customerName: customer.name,
      customerPhone: customer.phone || "",
      zone: customer.zone,
      address: customer.address,
      mapUrl: customer.mapUrl,
      window: `รอจัดเตรียม ${Number(orderForm.pickupWaitMinutes || 0) || 0} นาที`,
      boxes: Number(orderForm.qty || 0),
      packageUnit: orderForm.packageUnit === "bag" ? "bag" : "box",
      paymentType: orderForm.paymentType || "COD",
      cod: (orderForm.paymentType || "COD") === "COD" ? Number(digitsOnly(orderForm.codAmount) || 0) : 0,
      driverId: "",
      driverName: "",
      salesName: auth.name,
      salesPhone: auth.phone,
      status: preparation.status,
      workflowType, deliveryMethod: orderForm.deliveryMethod,
      bookingNumber: bookingNumbers[0] || "",
      bookingNumbers,
      bookingMonthKey,
      bookingNumberMissing: bookingNumbers.length === 0,
      bookingNumberNotice: bookingNumbers.length === 0 ? "ฝ่ายขายเปิดออเดอร์โดยยังไม่มีเลขใบสั่งจอง" : "",
      shippingCarrier: orderForm.deliveryMethod === "outstation" ? String(orderForm.shippingCarrier || "").trim() : "",
      shippingCarrierOther: String(orderForm.shippingCarrierOther || "").trim(),
      storeStatus: preparation.storeStatus,
      packStatus: preparation.packStatus,
      queueStatus: preparation.queueStatus,
      urgentDelivery: preparation.urgentDelivery,
      photo: "",
      checkInAt: "",
      deliveredAt: "",
      complaint: "",
      salesNote: orderForm.salesNote,
      chiangmaiRoundCode: orderForm.chiangmaiRoundCode,
      createdAt: new Date().toISOString()
    };
    setPendingOrder(nextOrder);
    setOrderConfirmError("");
    setShowOrderConfirm(true);
  };

  // ป็อปอัพเปิดออเดอร์ด่วนใช้ใบเดียวสองขั้น (กรอก → ตรวจ) จึงต้องล้างขั้นตรวจไปพร้อมกันตอนปิด
  const closeUrgentOrderModal = () => {
    setStoreUrgentOpen(false);
    setShowOrderConfirm(false);
    setOrderConfirmError("");
    setPendingOrder(null);
    setShareNewOrderToLine(false);
  };

	  const confirmOrder = async () => {
	    if (!pendingOrder || orderConfirmSubmitting) return;
	    const resolvedShippingCarrier = pendingOrder.shippingCarrier === "อื่นๆ" ? String(pendingOrder.shippingCarrierOther || "").trim() : String(pendingOrder.shippingCarrier || "").trim();
    if (pendingOrder.deliveryMethod === "outstation" && !resolvedShippingCarrier) {
      const message = "กรุณาเลือกบริษัทขนส่งสำหรับออเดอร์ต่างจังหวัดก่อนยืนยัน";
      setOrderConfirmError(message);
      setSyncStatus(`❌ ${message}`);
      return;
    }
    const preparation = initialPreparationStatuses(pendingOrder.deliveryMethod, pendingOrder.workflowType);
    const orderToCreate = { ...pendingOrder, ...preparation, shippingCarrier: pendingOrder.deliveryMethod === "outstation" ? resolvedShippingCarrier : "" };
    delete orderToCreate.shippingCarrierOther;
    const shouldShareLine = shareNewOrderToLine;
    setOrderConfirmError("");
    setOrderConfirmSubmitting(true);
    setSyncStatus(`⏳ กำลังบันทึกออเดอร์ "${orderToCreate.id}"...`);
    try {
      const idToken = await refreshAuthToken(true);
      const res = await fetch("/api/orders/create", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ order: orderToCreate })
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.ok) {
        const rawReason = String(json?.error || `HTTP ${res.status}`).trim();
        if (res.status === 409) {
          if (/ออเดอร์ซ้ำ|คนขับรับ/.test(rawReason)) throw new Error("ออเดอร์ซ้ำ: คนขับรับออเดอร์เดิมแล้ว จึงไม่อนุญาตให้คีย์ซ้ำ กรุณาตรวจสอบออเดอร์เดิม");
          if (/พบออเดอร์ของลูกค้านี้/.test(rawReason)) throw new Error(rawReason);
          const reason = /order id already exists/i.test(rawReason)
            ? "ออเดอร์นี้ถูกบันทึกไปแล้ว อาจเกิดจากกดยืนยันซ้ำหรือกดใหม่หลังสัญญาณขัดข้อง"
            : /booking|ใบสั่ง|เธฅเธข|เธเธ—/i.test(rawReason)
              ? "เลขที่ใบสั่งจองนี้ถูกใช้แล้วในเดือนเดียวกัน กรุณาตรวจสอบเลขก่อนยืนยัน"
              : "ข้อมูลออเดอร์ขัดแย้งกับรายการที่มีอยู่ในระบบ กรุณาตรวจสอบข้อมูลก่อนยืนยันอีกครั้ง";
          const readableDetail = rawReason && !/^HTTP 409$/i.test(rawReason) && !/เธ/.test(rawReason) ? ` · รายละเอียด: ${rawReason}` : "";
          throw new Error(`${reason}${readableDetail}`);
        }
        throw new Error(rawReason);
      }

      const updatedExisting = Boolean(json?.data?.updatedExisting);
      const savedOrder = updatedExisting
        ? { ...orderToCreate, ...(json.data || {}), id: json.data.id }
        : orderToCreate;
      setState(prev => {
        if (updatedExisting) {
          return { ...prev, orders: (prev.orders || []).map(order => order.id === savedOrder.id ? { ...order, ...savedOrder } : order) };
        }
        const existing = (prev.orders || []).some(order => order.id === savedOrder.id);
        return existing ? prev : { ...prev, orders: [savedOrder, ...(prev.orders || [])] };
      });
      setOrderForm({ pickupWaitMinutes: "5", qty: "", packageUnit: "box", paymentType: "COD", codAmount: "", salesNote: "", bookingPrefix: "CSP", bookingCustomPrefix: "", bookingDigits: "", bookingNumbers: [], urgentBookingNumber: "", shippingCarrier: "", shippingCarrierOther: "", workflowType: "direct_pack", deliveryMethod: "company_driver", chiangmaiRoundCode: "", bookingMonthKey: toServiceDateKey(new Date()).slice(0, 7) });
      setSelectedCustomerId("");
      setOrderCustomerSearch("");
      setShowOrderConfirm(false);
      setOrderConfirmError("");
      setPendingOrder(null);
      setStoreUrgentOpen(false);
      setShareNewOrderToLine(false);

      if (!shouldShareLine) {
        setSyncStatus(updatedExisting
          ? `✅ อัปเดตออเดอร์เดิม "${savedOrder.id}" และส่งกลับเข้าคิวคนขับแล้ว`
          : `✅ บันทึกออเดอร์ "${savedOrder.id}" สำเร็จ`);
        return;
      }

      const text = buildLineMessageForNewOrder(savedOrder);
      let copied = false;
      try { await navigator.clipboard?.writeText?.(text); copied = true; } catch {}
      if (!navigator?.share) {
        setSyncStatus(copied
          ? `✅ บันทึกออเดอร์แล้ว และคัดลอกข้อความสำหรับ LINE แล้ว`
          : `✅ บันทึกออเดอร์แล้ว แต่อุปกรณ์นี้ไม่รองรับการแชร์`);
        return;
      }
      try {
        await navigator.share({ text });
        setSyncStatus(`✅ บันทึกออเดอร์และเปิดแชร์ LINE แล้ว`);
      } catch {
        setSyncStatus(copied
          ? `✅ บันทึกออเดอร์แล้ว การแชร์ถูกยกเลิก แต่ข้อความถูกคัดลอกไว้แล้ว`
          : `✅ บันทึกออเดอร์แล้ว แต่ยังไม่ได้แชร์ LINE`);
      }
    } catch (error) {
      const message = String(error?.message || error || "ไม่ทราบสาเหตุ");
      setOrderConfirmError(message);
      setSyncStatus(`❌ บันทึกออเดอร์ไม่สำเร็จ: ${message}`);
    } finally {
      setOrderConfirmSubmitting(false);
    }
	  };









  const updatePreparationWorkflow = async (order, action, patch = {}) => {
    try {
      const idToken = await refreshAuthToken(true);
      const res = await fetch("/api/orders/workflow", {
        method: "PATCH",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ orderId: order.id, action, ...patch })
      });
      const responseText = await res.text();
      let json = null;
      try { json = responseText ? JSON.parse(responseText) : null; } catch {
        throw new Error(`เซิร์ฟเวอร์ตอบกลับไม่ถูกต้อง (HTTP ${res.status})`);
      }
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setState(prev => ({ ...prev, orders: prev.orders.map(item => item.id === order.id ? { ...item, ...json.data } : item) }));
      setSyncStatus(`✅ อัปเดตออเดอร์ ${order.id} แล้ว`);
      return { ok: true };
    } catch (e) {
      const error = e?.message || String(e);
      setSyncStatus(`❌ อัปเดตไม่สำเร็จ: ${error}`);
      return { ok: false, error };
    }
  };












  // นับรูป POD จากทั้ง preview ในเครื่องและค่าที่บันทึกไว้แล้ว เพราะ preview หายเมื่อรีโหลด
  // ถ้าดูแค่ preview ออเดอร์ที่ถ่ายรูปไว้แล้วแต่สลับแอปจะไม่เหลือปุ่มจบงานให้กด

  const archivePackOrder = async (order) => {
    if (!window.confirm(`นำออเดอร์ "${order.id}" ออกจากคิวห้องแพ็คใช่ไหม?\n\nข้อมูลและ Log จะยังคงถูกเก็บไว้`)) return;
    const reason = window.prompt("ระบุเหตุผล เช่น ส่งไปแล้ว / ออเดอร์ค้าง / รายการซ้ำ:", "");
    if (reason === null) return;
    if (!reason.trim()) return setSyncStatus("⚠️ กรุณาระบุเหตุผลก่อนนำออเดอร์ออกจากคิว");
    setSyncStatus(`⏳ กำลังนำออเดอร์ "${order.id}" ออกจากคิวห้องแพ็ค...`);
    await updatePreparationWorkflow(order, "pack_archive", { reason: reason.trim() });
  };




  const getOrderTimeline = (order) => {
    const rawActivity = Array.isArray(order?.activity) && order.activity.length ? order.activity : order?.workflowHistory;
    const workflow = Array.isArray(rawActivity) ? rawActivity.map((item, index) => ({ id: item.id || `workflow-${index}`, at: item.at, title: `${item.action || "updated"} · ${item.role || "system"}`, note: item.note || "", checkerName: item.checkerName || (item.role === "store" ? item.storeCheckerName : item.packCheckerName) || "", operatorName: item.packerName || "", performedBy: item.name || item.by || "" })) : [];
    const delivery = [
      order?.queuedAt && { id: "queued", at: order.queuedAt, title: "ส่งเข้าคิวจัดส่ง", note: order.queuedBy || "" },
      order?.grabReadyAt && { id: "grab-ready", at: order.grabReadyAt, title: order.deliveryMethod === "customer_pickup" ? "ห้องแพ็คยืนยัน · รอลูกค้ารับหน้าร้าน" : "ห้องแพ็คยืนยัน · รอ Grab รับสินค้า", note: order.grabReadyBy || "" },
      order?.grabPickedUpAt && { id: "grab", at: order.grabPickedUpAt, title: "Grab รับสินค้า", note: order.grabPickedUpBy || "" },
      order?.checkInAt && { id: "checkin", at: order.checkInAt, title: "คนขับเช็กอินหน้างาน", note: order.driverName || "" },
      order?.deliveredAt && { id: "delivered", at: order.deliveredAt, title: "จัดส่งสำเร็จ", note: order.driverName || "" }
    ].filter(Boolean);
    return [...workflow, ...delivery].sort((a, b) => String(a.at || "").localeCompare(String(b.at || "")));
  };

  const reportHistoryLabel = (event) => ({ created: "สโตร์สร้างรายการ", created_draft: "สโตร์บันทึกร่าง", confirmed: "สโตร์ยืนยันรายการ", updated: "สโตร์แก้ไขรายการ", pack_checked: "ห้องแพ็คตรวจครบ", pack_partial: "ห้องแพ็คตรวจพบของไม่ครบ", pack_returned: "ห้องแพ็คส่งกลับสโตร์", pack_wrong: "ห้องแพ็คแจ้งจัดสินค้าผิด", pack_auto_checked: "ครบอัตโนมัติ (ผ่านวัน ห้องแพ็คไม่ได้ตรวจ)", store_resubmitted: "สโตร์แก้ไขและส่งตรวจใหม่", deleted: "ลบรายการ" }[event] || event || "อัปเดตรายการ");

  const loadCheckerLists = useCallback(async () => {
    if (!fbAuthReady || !["pack", "admin"].includes(auth.role)) return;
    if (!auth.token) return;
    try {
      const idToken = await refreshAuthToken(false);
      const res = await fetch("/api/preparation/checkers", { headers: { Authorization: `Bearer ${idToken}` } });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      checkerListsLoadedTokenRef.current = idToken;
      setCheckerLists({ store: [], pack: Array.isArray(json.data?.pack) ? json.data.pack : DEFAULT_PREPARATION_CHECKERS.pack });
    } catch (error) {
      setSyncStatus(`⚠️ โหลดรายชื่อผู้ตรวจไม่สำเร็จ: ${error?.message || error}`);
    }
  }, [auth.role, auth.token, fbAuthReady, refreshAuthToken]);

  const saveCheckerList = async (role, names) => {
    if (role !== "pack") return;
    const clean = [...new Set(names.map(name => String(name || "").trim()).filter(Boolean))];
    const next = { ...checkerLists, pack: clean };
    setCheckerLists(next);
    try {
      const idToken = await refreshAuthToken(true);
      const res = await fetch("/api/preparation/checkers", { method: "PUT", headers: { "Content-Type": "application/json", Authorization: `Bearer ${idToken}` }, body: JSON.stringify(next) });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || "บันทึกรายชื่อไม่สำเร็จ");
      setCheckerLists(json.data);
    } catch (error) {
      setCheckerLists(checkerLists);
      setSyncStatus(`❌ บันทึกรายชื่อผู้ตรวจไม่สำเร็จ: ${error?.message || error}`);
    }
  };

  useEffect(() => {
    if (!auth.token || checkerListsLoadedTokenRef.current === auth.token) return;
    loadCheckerLists();
  }, [auth.role, auth.token, fbAuthReady, loadCheckerLists]);

  useEffect(() => {
    if (displayTab !== "settings" || auth.role !== "admin") return;
    loadStaffAccounts();
    loadOutstationSenderSettings();
    loadBackupList();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayTab, auth.role]);

  useEffect(() => {
    if (displayTab !== "sales-outstation") return;
    loadOutstationLabelJobs();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [displayTab]);

  const openWorkModal = (order, role, options = {}) => {
    clearWorkPhotos();
    delete workPhotoFilesRef.current[`${role}:${order.id}`];
    const details = role === "store" ? order.storeWorkDetails : order.packWorkDetails;
    setWorkModal({ order, role, ...options });
    const configuredChecker = role === "store" ? storeStaffNames.find((name) => name === order.storeCheckerName) || storeStaffNames[0] || "" : "";
    setWorkForm({
      bookingNumber: "",
      bookingNumbers: role === "store" ? getOrderBookingNumbers(order) : [],
      bookingInput: "",
      detail: details?.detail || "",
      note: details?.note || "",
      missingNote: Array.isArray(order.missingItems) ? order.missingItems.join(", ") : "",
      checkerName: role === "store" ? (configuredChecker || order.storeCheckerName || lastCheckerNames.store || auth.name || "") : (order.packCheckerName || lastCheckerNames.pack || auth.name || ""),
      checkResult: "complete",
      checklist: { verified: false }
    });
    setWorkPhotoPreviews([]);
    setWorkSharedToLine(Boolean(details?.sharedToLine));
    setWorkSubmitting(false);
    setWorkSubmitError("");
  };

  const clearWorkPhotos = (modal = workModal) => {
    workPhotoPreviews.forEach((preview) => URL.revokeObjectURL(preview));
    setWorkPhotoPreviews([]);
    if (modal?.order?.id && modal?.role) delete workPhotoFilesRef.current[`${modal.role}:${modal.order.id}`];
  };

  const captureWorkPhoto = (event) => {
    const selectedFiles = Array.from(event.target.files || []).filter((file) => file.type.startsWith("image/"));
    if (!selectedFiles.length || !workModal) return;
    const key = `${workModal.role}:${workModal.order.id}`;
    const existing = workPhotoFilesRef.current[key] || [];
    const files = [...existing, ...selectedFiles].slice(0, 5);
    workPhotoFilesRef.current[key] = files;
    setWorkPhotoPreviews(files.map((file) => URL.createObjectURL(file)));
    event.target.value = "";
  };

  const removeWorkPhoto = (index) => {
    if (!workModal) return;
    const key = `${workModal.role}:${workModal.order.id}`;
    const files = (workPhotoFilesRef.current[key] || []).filter((_, i) => i !== index);
    workPhotoFilesRef.current[key] = files;
    setWorkPhotoPreviews(files.map((file) => URL.createObjectURL(file)));
  };

  const validateWorkModal = () => {
    if (!workModal) return false;
    const { role } = workModal;
    const fail = (message) => { setWorkSubmitError(message); setSyncStatus(message); return false; };
    if (!workForm.checkerName.trim()) return fail(`❌ กรุณาเลือกชื่อผู้ตรวจ${role === "store" ? "สโตร์" : "ห้องแพ็ค"}`);
    if (role === "store" && (!storeStaffNames.length || !storeStaffNames.includes(workForm.checkerName.trim()))) return fail("❌ กรุณาเลือกชื่อจากรายชื่อพนักงานในตั้งค่าสโตร์");
    if (!workForm.checklist.verified) return fail("❌ กรุณาติ๊กยืนยันว่าตรวจสอบออเดอร์แล้ว");
    if (["partial", "returned"].includes(workForm.checkResult) && !workForm.missingNote.trim()) return fail("❌ กรุณาระบุรายการและเหตุผล");
    return true;
  };

  const shareWorkToLine = async () => {
    if (!workModal) return;
    if (!validateWorkModal()) return;
    const { order, role } = workModal;
    const text = [
      role === "store" ? "📦 สโตร์ยืนยันออเดอร์" : "/📦 ห้องแพ็คยืนยันออเดอร์",
      `งาน: ${order.id}`,
      `เลขที่ใบสั่งจอง: ${formatOrderBookingNumbers(order) || "-"}`,
      order.customerName ? `ลูกค้า: ${order.customerName}` : "",
      workForm.detail ? `รายละเอียด: ${workForm.detail}` : "",
      workForm.note ? `หมายเหตุ: ${workForm.note}` : "",
      workForm.missingNote ? `ของไม่ครบ/รอของ: ${workForm.missingNote}` : "",
      workForm.checkerName ? `ผู้ตรวจสินค้า: ${workForm.checkerName}` : ""
    ].filter(Boolean).join("\n");
    try {
      let copied = false;
      try { await navigator.clipboard?.writeText?.(text); copied = true; } catch {}
      const files = workPhotoFilesRef.current[`${role}:${order.id}`] || [];
      if (!navigator?.share) throw new Error("อุปกรณ์นี้ไม่รองรับการแชร์");
      const photoSheet = await createLinePhotoSheet(files, `${order.id} · ${order.customerName || ""}`);
      const filesToShare = photoSheet ? [photoSheet] : files;
      if (filesToShare.length && navigator.canShare?.({ files: filesToShare })) await navigator.share({ files: filesToShare, text });
      else await navigator.share({ text });
      setWorkSharedToLine(true);
      const confirmed = await confirmWorkModal(true);
      if (confirmed) setSyncStatus(copied ? "✅ แชร์ LINE และยืนยันออเดอร์แล้ว" : "✅ ยืนยันออเดอร์หลังกลับจาก LINE แล้ว");
    } catch (error) {
      setSyncStatus(`⚠️ ส่ง LINE ไม่สำเร็จ: ${error?.message || error}`);
    }
  };

  const confirmWorkModal = async (sharedToLine = workSharedToLine) => {
    sharedToLine = typeof sharedToLine === "boolean" ? sharedToLine : workSharedToLine;
    if (!workModal || workSubmitting) return false;
    setWorkSubmitError("");
    const { order, role } = workModal;
    if (!validateWorkModal()) return;
    const modalSnapshot = workModal;
    const missingItems = workForm.missingNote.trim() ? [workForm.missingNote.trim()] : [];
    const photoCount = (workPhotoFilesRef.current[`${role}:${order.id}`] || []).length;
    const details = { detail: workForm.detail, note: workForm.note, photoLocal: photoCount > 0, localPhotoCount: photoCount, sharedToLine, checklist: workForm.checklist, checkResult: workForm.checkResult };
    setWorkSubmitting(true);
    const result = await updatePreparationWorkflow(order, role === "store" ? "store_update" : "pack_update", role === "store"
      ? { storeStatus: workForm.checkResult === "partial" ? "partial" : "checked", storePackerName: auth.name, storeCheckerName: workForm.checkerName.trim(), missingItems, storeWorkDetails: details }
      : { packStatus: workForm.checkResult === "returned" ? "returned" : workForm.checkResult === "partial" ? "partial" : "checked", packPackerName: auth.name, packCheckerName: workForm.checkerName.trim(), missingItems, returnReason: workForm.checkResult === "returned" ? workForm.missingNote.trim() : "", packWorkDetails: details, packFromStore: Boolean(workModal.takeOverStoreCheck) });
    setWorkSubmitting(false);
    if (result?.ok) {
      const checkerName = String(workForm.checkerName || "").trim();
      if (checkerName) {
        try {
          const saved = JSON.parse(localStorage.getItem("hillkoff-last-checker-names") || "{}");
          const nextCheckers = { store: String(saved.store || ""), pack: String(saved.pack || ""), [role]: checkerName };
          localStorage.setItem("hillkoff-last-checker-names", JSON.stringify(nextCheckers));
          setLastCheckerNames(nextCheckers);
        } catch {
          setLastCheckerNames(prev => ({ ...prev, [role]: checkerName }));
        }
      }
      clearWorkPhotos(modalSnapshot);
      setWorkModal(null);
      return true;
    }
    setWorkSubmitError(result?.error || "ไม่สามารถบันทึกออเดอร์ได้ กรุณาลองใหม่");
    return false;
  };

  const captureReportPhoto = (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    reportPhotoFileRef.current = file;
    setReportPhotoPreview(URL.createObjectURL(file));
    event.target.value = "";
  };

  const shareReportToLine = async () => {
    const text = [`📋 รายงานสโตร์${reportModal === "outstation" ? "ต่างจังหวัด" : "ออนไลน์"}`, ...reportRows.map((row, index) => `${index + 1}. ${row.bookingNumber || "ไม่มีเลขใบสั่งจอง"}${row.detail ? ` · ${row.detail}` : ""}${row.note ? ` · ${row.note}` : ""}`)].join("\n");
    try {
      try { await navigator.clipboard?.writeText?.(text); } catch {}
      if (!navigator?.share) throw new Error("อุปกรณ์นี้ไม่รองรับการแชร์");
      const file = reportPhotoFileRef.current;
      if (file && navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text });
      else await navigator.share({ text });
      setSyncStatus("✅ เปิดแชร์ LINE สำหรับรายงานแล้ว");
    } catch (error) { setSyncStatus(`⚠️ ส่ง LINE ไม่สำเร็จ: ${error?.message || error}`); }
  };

  const saveStoreReports = async () => {
    if (!reportModal) return;
    if (reportRows.some((row) => row.bookingNumber.trim() && !isValidBookingNumber(row.bookingNumber))) return setSyncStatus("❌ เลขที่ใบสั่งจองต้องมีคำนำหน้าและตามด้วยตัวเลข 4 หลัก");
    try {
      const res = await authenticatedApiFetch("/api/store/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type: reportModal, rows: reportRows }) });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setStoreReports((prev) => [...json.data, ...prev]);
      setReportModal(null);
      setSyncStatus(`✅ บันทึกรายงาน ${json.data.length} รายการแล้ว`);
    } catch (error) {
      setSyncStatus(`❌ บันทึกรายงานไม่สำเร็จ: ${error?.message || error}`);
    }
  };

  const addStoreDraftRow = (type) => {
    if (storeReportDate !== todayServiceDate) return setSyncStatus("⚠️ เพิ่มรายการใหม่ได้เฉพาะวันที่ปัจจุบัน");
    setStoreDraftRows((rows) => ({ ...rows, [type]: [...(rows[type] || []), { draftId: `${Date.now()}-${Math.random()}`, bookingNumber: "", detail: "", note: "", status: "draft" }] }));
  };

  const saveStoreDrafts = async (type) => {
    if (storeReportDate !== todayServiceDate) return [];
    const rows = (storeDraftRows[type] || []).filter((row) => row.bookingNumber.trim() || row.detail.trim() || row.note.trim());
    if (!rows.length) return [];
    if (rows.some((row) => row.bookingNumber.trim() && !isValidBookingNumber(row.bookingNumber))) { setSyncStatus("❌ เลขที่ใบสั่งจองต้องมีคำนำหน้าและตามด้วยตัวเลข 4 หลัก"); return null; }
    try {
      const res = await authenticatedApiFetch("/api/store/reports", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ type, rows, draft: true }) });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setStoreReports((prev) => [...json.data, ...prev]);
      setStoreDraftRows((current) => ({ ...current, [type]: [] }));
      setSyncStatus(`✅ บันทึกร่าง ${json.data.length} รายการแล้ว`);
      return json.data;
    } catch (error) { setSyncStatus(`❌ บันทึกร่างไม่สำเร็จ: ${error?.message || error}`); return null; }
  };

  const startStoreReportConfirmation = async (type) => {
    if (storeReportDate !== todayServiceDate) return setSyncStatus("⚠️ วันที่ย้อนหลังดูข้อมูลได้อย่างเดียว ไม่สามารถยืนยันได้");
    const created = await saveStoreDrafts(type);
    if (created === null) return;
    const selectedIds = storeReports.filter((item) => item.type === type && String(item.serviceDate || toServiceDateKey(item.createdAt)) === storeReportDate && !item.confirmedAt && ["draft", "waiting", "partial"].includes(item.status)).map((item) => item.id);
    const ids = [...new Set([...selectedIds, ...created.map((item) => item.id)])];
    if (!ids.length) return setSyncStatus("⚠️ ไม่มีรายการที่รอยืนยันในวันที่เลือก");
    setStoreReportConfirmIds(ids);
    setShowStoreReportConfirm(type);
  };

  const confirmStoreReports = async () => {
    const ids = storeReportConfirmIds;
    if (!ids.length) return setShowStoreReportConfirm(false);
    const checkerName = reportStoreCheckerName.trim();
    if (!checkerName) return setSyncStatus("⚠️ กรุณาเลือกชื่อผู้ตรวจสโตร์");
    if (!storeStaffNames.length) return setSyncStatus("⚠️ กรุณาเพิ่มพนักงานใน ตั้งค่าสโตร์ > พนักงานสโตร์ ก่อนยืนยัน");
    if (!storeStaffNames.includes(checkerName)) return setSyncStatus("⚠️ กรุณาเลือกชื่อจากรายชื่อพนักงานในตั้งค่าสโตร์");
    try {
      const res = await authenticatedApiFetch("/api/store/reports", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, type: showStoreReportConfirm, date: storeReportDate, checkerName }) });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      const confirmedAt = json.data.confirmedAt;
      setStoreReports((prev) => prev.map((item) => json.data.ids.includes(item.id) ? { ...item, status: item.status === "draft" ? "saved" : item.status, confirmedAt, confirmedBy: auth.name, storeCheckerName: checkerName } : item));
      setShowStoreReportConfirm(false);
      setStoreReportConfirmIds([]);
      setSyncStatus(`✅ ยืนยันรายงาน ${ids.length} รายการแล้ว`);
    } catch (error) { setSyncStatus(`❌ ยืนยันรายงานไม่สำเร็จ: ${error?.message || error}`); }
  };

  const saveEditedStoreReport = async () => {
    if (!editingStoreReport) return;
    const normalizedBookingNumber = normalizeBookingNumber(editingStoreReport.bookingNumber || "");
    if (normalizedBookingNumber && !isValidBookingNumber(normalizedBookingNumber)) return setSyncStatus("❌ เลขที่ใบสั่งจองต้องมีคำนำหน้า ตามด้วย - และตัวเลข 4 หลัก");
    try {
      const res = await authenticatedApiFetch("/api/store/reports", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...editingStoreReport, bookingNumber: normalizedBookingNumber }) });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setStoreReports((prev) => prev.map((item) => item.id === json.data.id ? json.data : item));
      setEditingStoreReport(null);
      setSyncStatus("✅ แก้ไขรายการรายงานแล้ว");
    } catch (error) { setSyncStatus(`❌ แก้ไขรายการไม่สำเร็จ: ${error?.message || error}`); }
  };

  const openStoreReportDetail = async (item) => {
    try {
      const res = await authenticatedApiFetch(`/api/store/reports?id=${encodeURIComponent(item.id)}`);
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setStoreReportDetail(json.data);
    } catch (error) { setSyncStatus(`❌ เปิดรายละเอียดไม่สำเร็จ: ${error?.message || error}`); }
  };

  const deleteStoreReport = async (item) => {
    if (!window.confirm(`ยืนยันลบรายการ ${item.bookingNumber || "นี้"} หรือไม่?\nรายการจะถูกซ่อน แต่ประวัติยังคงเก็บในระบบ`)) return;
    try {
      const res = await authenticatedApiFetch("/api/store/reports", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: item.id }) });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setStoreReports((prev) => prev.map((report) => report.id === item.id ? json.data : report).filter((report) => storeReportIncludeDeleted || !report.deletedAt));
      setSyncStatus("✅ ลบรายการรายงานแล้ว");
    } catch (error) { setSyncStatus(`❌ ลบรายการไม่สำเร็จ: ${error?.message || error}`); }
  };

  const kpiActivitySummary = (tasks, period, department) => {
    const inPeriod = (value) => isInKpiPeriod(value, kpiPeriod);
    const events = tasks.flatMap((task) => getWorkflowEvents(task).filter((event) => inPeriod(event.at)).map((event, index) => ({ ...event, task, key: `${task.id}-${event.id || event.at || index}` })));
    const count = (actions) => events.filter((event) => actions.includes(event.action)).length;
    const returned = tasks.flatMap((task) => getReturnEvents(task).filter((event) => inPeriod(event.at)).map((event) => ({ ...event, task })));
    const latest = events.slice().sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0)).slice(0, 8);
    const lines = [
      `รับเข้า/สร้างรายการ: ${count(["created", "created_draft"])} เหตุการณ์`,
      department === "store" ? `สโตร์ตรวจหรือแก้ไข: ${count(["store_update", "confirmed", "updated"])} เหตุการณ์` : `ห้องแพ็คตรวจหรืออัปเดต: ${count(["pack_update", "pack_checked", "pack_partial", "pack_returned", "pack_wrong"])} เหตุการณ์ · จัดสินค้าผิด ${count(["pack_wrong"])} · ครบอัตโนมัติ ${count(["pack_auto_checked"])}`,
      `ลบ/นำออกจากคิว: ${count(["deleted", "pack_archive"])} เหตุการณ์`,
      `ส่งกลับแก้ไข: ${returned.length} เหตุการณ์`
    ];
    if (returned.length) {
      lines.push("รายละเอียดงานส่งกลับ:");
      returned.forEach((event) => lines.push(`- ${event.task.bookingNumber || event.task.customerName || event.task.id} · ${event.reason || event.task.returnReason || "ไม่ระบุเหตุผล"} · ผู้จัด: ${event.storePackerName || event.task.storePackerName || "ไม่ระบุ"} · ผู้ตรวจสโตร์: ${event.storeCheckerName || event.task.storeCheckerName || "ไม่ระบุ"} · ผู้ตรวจแพ็ค: ${event.checkerName || event.task.packCheckerName || "ไม่ระบุ"} · สถานะปัจจุบัน: ${["checked", "partial"].includes(event.task.packStatus) ? "แก้ไขและตรวจซ้ำแล้ว" : "อยู่ระหว่างแก้ไข"}`));
    }
    if (latest.length) {
      lines.push("Activity ล่าสุด:");
      latest.forEach((event) => lines.push(`- ${event.at ? new Date(event.at).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : "-"} ${event.action || "updated"} · ${event.task.bookingNumber || event.task.customerName || event.task.id}`));
    }
    return lines;
  };

  const buildPackSummary = (period) => {
    const isInPeriod = (value) => isInKpiPeriod(value, kpiPeriod);
    const packOrders = packKpiOrders.filter(order => isInPeriod(getOrderServiceDate(order)));
    const active = packOrders.filter(order => !["pack_archived", "report_archived"].includes(order.queueStatus) && order.packStatus !== "archived");
    const preparation = packOrders.filter(order => order.workflowType !== "store_report").length;
    const online = packOrders.filter(order => order.sourceType === "ใบขายออนไลน์").length;
    const pending = active.filter(order => order.packStatus === "pending").length;
    const working = active.filter(order => order.packStatus === "working").length;
    const completed = active.filter(order => ["checked", "partial"].includes(order.packStatus)).length;
    const waiting = active.filter(order => ["waiting", "partial", "returned", "wrong"].includes(order.packStatus)).length;
    const activityTasks = packKpiOrders;
    const returned = activityTasks.flatMap(getReturnEvents).filter(event => isInPeriod(event.at)).length;
    const archived = packOrders.length - active.length;
    const title = `รายงานห้องแพ็ค ${kpiPeriod?.label || ""}`;
    const analysis = [`ค่าเฉลี่ยต่อวัน: ${(packOrders.length / Math.max(1, kpiPeriod?.days || 1)).toFixed(1)} รายการ`, "ยอดงานอิงวันที่งาน · สถานะเป็นสถานะล่าสุด", waiting > 0 ? `ข้อควรติดตาม: มีงานรอของ/ของไม่ครบ ${waiting} รายการ` : "ข้อควรติดตาม: ไม่มีงานรอของ"];
    return [title, "", "สรุปยอด", `งานทั้งหมด: ${packOrders.length} รายการ`, `ออเดอร์เตรียมสินค้า: ${preparation} รายการ`, `ใบขายออนไลน์: ${online} รายการ`, `รอแพ็ค: ${pending} รายการ`, `กำลังแพ็ค: ${working} รายการ`, `แพ็คเสร็จ/ยืนยันแล้ว: ${completed} รายการ`, `รอของ/ของไม่ครบ: ${waiting} รายการ`, `ส่งกลับสโตร์: ${returned} เหตุการณ์`, `นำออกจากคิว: ${archived} รายการ`, "", "วิเคราะห์และคาดการณ์", ...analysis, "", "สรุป Activity", ...kpiActivitySummary(activityTasks, period, "pack")].join("\n");
  };

  const copyPackSummary = async period => {
    try {
      await navigator.clipboard?.writeText?.(buildPackSummary(period));
      setSyncStatus("✅ คัดลอกรายงานห้องแพ็คแล้ว");
    } catch { setSyncStatus("⚠️ คัดลอกรายงานไม่สำเร็จ"); }
  };

  const sharePackSummary = async period => {
    const text = buildPackSummary(period);
    try {
      try { await navigator.clipboard?.writeText?.(text); } catch {}
      if (!navigator?.share) throw new Error("อุปกรณ์นี้ไม่รองรับการแชร์");
      await navigator.share({ title: "รายงานห้องแพ็ค", text });
      setSyncStatus("✅ เปิดแชร์รายงานห้องแพ็คแล้ว");
    } catch (error) { setSyncStatus(`⚠️ ส่งรายงานไม่สำเร็จ: ${error?.message || error}`); }
  };




  const loadStaffAccounts = async () => {
    if (auth.role !== "admin") return;
    setStaffAccountsLoading(true);
    try {
      const idToken = await refreshAuthToken(true);
      const res = await fetch("/api/admin/users", { headers: { Authorization: `Bearer ${idToken}` } });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setStaffAccounts(Array.isArray(json.data) ? json.data : []);
    } catch (e) { setSyncStatus(`❌ โหลดรายชื่อบัญชีไม่สำเร็จ: ${e?.message || e}`); }
    finally { setStaffAccountsLoading(false); }
  };


  const loadOutstationSenderSettings = async () => {
    setOutstationSenderLoading(true);
    try {
      const idToken = await refreshAuthToken(true);
      const res = await fetch("/api/outstation-labels/settings", { headers: { Authorization: `Bearer ${idToken}` } });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      const lines = Array.isArray(json.data?.addressLines) ? json.data.addressLines : [];
      setOutstationSenderForm({ name: json.data?.name || "", addressLines: [0, 1, 2].map((i) => lines[i] || "") });
    } catch (e) { setSyncStatus(`❌ โหลดที่อยู่ผู้ส่งไม่สำเร็จ: ${e?.message || e}`); }
    finally { setOutstationSenderLoading(false); }
  };


  const loadBackupList = async () => {
    setBackupLoading(true);
    try {
      const idToken = await refreshAuthToken(true);
      const res = await fetch("/api/backup/list", { headers: { Authorization: `Bearer ${idToken}` } });
      const json = await res.json();
      if (!res.ok || !json?.ok) throw new Error(json?.error || `HTTP ${res.status}`);
      setBackupList(Array.isArray(json.backups) ? json.backups : []);
      setBackupSummary(json.summary || null);
    } catch (e) { setSyncStatus(`❌ โหลดรายการสำรองข้อมูลไม่สำเร็จ: ${e?.message || e}`); }
    finally { setBackupLoading(false); }
  };





  const assignDriver = async (id, nextDriverId) => {
    const order = (state.orders || []).find((item) => item.id === id);
    if (!order) return;
    const driver = (state.drivers || []).find((item) => item.id === nextDriverId);
    await updatePreparationWorkflow(order, "sales_assign", { driverId: nextDriverId, driverName: driver?.name || "" });
  };

  const persistDriverOrderPatch = async (order, patch) => {
    if (pendingOrderUpdatesRef.current.has(order.id)) return { ok: false, error: "Order update in progress" };
    markOrderUpdatePending(order.id);
    try {
      if (patch.status !== "กำลังจัดส่ง" || !patch.checkInAt) throw new Error("Unsupported driver update");
      return await updatePreparationWorkflow(order, "driver_checkin", { checkInAt: patch.checkInAt });
    } finally {
      clearOrderUpdatePending(order.id);
    }
  };



  // POD รูปภาพเก็บไว้เฉพาะในเครื่องระหว่างเตรียมแชร์เท่านั้น












  // ประวัติที่ปิดงานแล้วต้องแชร์ข้อความได้โดยไม่ยิง driver_complete ซ้ำ ไม่งั้น deliveryAttemptNumber
  // จะเพิ่มทุกครั้งและ snapshot รถจะถูกคำนวณใหม่จากวันที่กด ทับรถที่ใช้ส่งจริงของวันนั้น


  const checkIn = async (id) => {
    if (!driverId) {
      setSyncStatus("⚠️ คนขับยังไม่ได้เลือก กรุณาตั้งค่าประจำตัวให้ถูกต้อง");
      return;
    }

    const order = orders.find(o => o.id === id);
    const driver = drivers.find(d => d.id === driverId);
    if (!driver) {
      setSyncStatus(`⚠️ ข้อมูลคนขับ "${driverId}" ไม่พบในระบบ ลองรีเฟรชหน้าดูครับ`);
      return;
    }

    const checkInTime = new Date().toLocaleString("th-TH");
    const saved = await persistDriverOrderPatch(order, { status: "กำลังจัดส่ง", checkInAt: checkInTime });
    if (!saved.ok) return;
    
    if (driver) {
      setState(prev => ({
        ...prev,
        driverLocations: {
          ...prev.driverLocations,
          [driverId]: {
            driverId: driverId,
            driverName: driver.name,
            driverPhone: driver.phone,
            plate: driver.plate,
            zone: driver.zone,
            orderId: id,
            customerName: order?.customerName,
            address: order?.address,
            checkInTime: checkInTime,
            timestamp: new Date().getTime()
          }
        }
      }));
    }
  };


  const totals = {
    jobs: todayOrdersOnly.length,
    waiting: todayOrdersOnly.filter(order => order.status === "รอคนขับรับ").length,
    active: todayOrdersOnly.filter(order => order.status === "กำลังส่ง" || order.status === "กำลังจัดส่ง").length,
    done: todayOrdersOnly.filter(order => order.status === "ส่งสำเร็จ").length
  };


  const currentMonthKey = todayServiceDate.slice(0, 7);













  if (!STAFF_ROLES.has(auth.role)) {
    return (
      <>
      <a className="skip-link" href="#main">ข้ามไปยังเนื้อหาหลัก</a>
      <main id="main" tabIndex={-1} className="login-page">
        <section className="login-panel">
          <div className="brand login-brand">
            <img className="brand-logo" src="/hillkoff-logo.png" alt="Hillkoff" />
            <span>Delivery System</span>
          </div>
          <div className="panel-head"><h1>เข้าสู่ระบบ</h1><span>สโตร์และห้องแพ็ค</span></div>
          <form onSubmit={loginStaff} style={{ display: "grid", gap: "var(--sp-4)" }}>
            <input aria-label="ชื่อผู้ใช้" value={loginForm.username} onChange={e => setLoginForm(p => ({ ...p, username: e.target.value }))} placeholder="ชื่อผู้ใช้" autoComplete="username" required />
            <input aria-label="รหัสผ่าน" type="password" value={loginForm.password} onChange={e => setLoginForm(p => ({ ...p, password: e.target.value }))} placeholder="รหัสผ่าน" autoComplete="current-password" required />
            <button className="primary wide" disabled={staffLoginSubmitting}>{staffLoginSubmitting ? "กำลังเข้าสู่ระบบ…" : "เข้าสู่ระบบพนักงาน"}</button>
          </form>
          <a className="login-note" href="/admin/settings">การตั้งค่าผู้ดูแลระบบ</a>
          {syncStatus && <div className="sync-banner" role="status" aria-live="polite" style={{ marginTop: "var(--sp-5)", marginBottom: 0 }}>{syncStatus}</div>}
        </section>
      </main>
      </>
    );
  }

  // (displayTab is defined near the top for subscription logic)

  const selectAppTab = (nextTab) => {
    setTab(nextTab);
  };
  const storeBookingIssueCount = storeReportIssues.booking.count;
  const storeOnlineIssueCount = storeReportIssues.online.count;
  const storeNavBadges = {
    "store-booking": { count: storeBookingIssueCount, label: `ใบสั่งจองของไม่ครบ ${storeBookingIssueCount} รายการ` },
    "store-online": { count: storeOnlineIssueCount, label: `ใบขายออนไลน์ของไม่ครบ ${storeOnlineIssueCount} รายการ` },
    "store-dashboard": { count: storeBookingIssueCount + storeOnlineIssueCount, label: `งานของไม่ครบรวม ${storeBookingIssueCount + storeOnlineIssueCount} รายการ` },
    "store-transfer": { count: storeTransferUnresolved.count, label: `ใบโอนสินค้าไม่ครบที่ยังไม่แก้ไข ${storeTransferUnresolved.count} รายการ` }
  };

  return (
    <>
      <a className="skip-link" href="#main">ข้ามไปยังเนื้อหาหลัก</a>
      <main id="main" tabIndex={-1}>
      <aside className="sidebar">
        <div className="brand">
          <img className="brand-logo" src="/hillkoff-logo.png" alt="Hillkoff" />
          <span>Delivery System</span>
        </div>
        <nav className="app-nav" aria-label="เมนูหลัก">
          {auth.role === "store" && (
            <>
              {getEnabledStoreModules(storeSettings).map((module) => {
                const NavIcon = STORE_NAV_ICONS[module.id] || FileText;
                const badge = storeNavBadges[module.id];
                return <button key={module.id} type="button" className={displayTab === module.id ? "active" : ""} onClick={() => selectAppTab(module.id)}><NavIcon size={18} /> {module.name}{badge?.count > 0 && <span className="nav-count-badge" aria-label={badge.label}>{badge.count}</span>}</button>;
              })}
              <button type="button" className={displayTab === STORE_SETTINGS_TAB_ID ? "active" : ""} onClick={() => selectAppTab(STORE_SETTINGS_TAB_ID)}><Settings size={18} /> ตั้งค่าสโตร์</button>
            </>
          )}
          {auth.role === "pack" && (
            <>
              <button type="button" className={displayTab === "pack-work" ? "active" : ""} onClick={() => selectAppTab("pack-work")}><PackagePlus size={18} /> <span>เชียงใหม่/ใกล้เคียง</span>{packWorkOrders.length + packBlockedReworkOrders.length > 0 && <span className="nav-count-badge" aria-label={`ออเดอร์เชียงใหม่หรือจังหวัดใกล้เคียงที่รอห้องแพ็ค ${packWorkOrders.length + packBlockedReworkOrders.length} งาน`}>{packWorkOrders.length + packBlockedReworkOrders.length}</span>}</button>
              <button type="button" className={displayTab === "pack-outstation" ? "active" : ""} onClick={() => selectAppTab("pack-outstation")}><FileText size={18} /> <span>ออเดอร์ต่างจังหวัด</span>{salesOutstationPackOrders.length > 0 && <span className="nav-count-badge" aria-label={`ออเดอร์ต่างจังหวัดที่รอห้องแพ็ค ${salesOutstationPackOrders.length} งาน`}>{salesOutstationPackOrders.length}</span>}</button>
              <button type="button" className={displayTab === "pack-booking" ? "active" : ""} onClick={() => selectAppTab("pack-booking")}><FileText size={18} /> ใบสั่งจอง</button>
              <button type="button" className={displayTab === "pack-online" ? "active" : ""} onClick={() => selectAppTab("pack-online")}><Store size={18} /> ใบขายออนไลน์</button>
              <button type="button" className={displayTab === "pack-dashboard" ? "active" : ""} onClick={() => selectAppTab("pack-dashboard")}><ClipboardList size={18} /> รายงาน KPI ห้องแพ็ค</button>
            </>
          )}
        </nav>
      </aside>

      <section className="workspace">
        <header className="topbar">
          <div>
            <p>เชียงใหม่และจังหวัดใกล้เคียง · {todayText()}</p>
            <h1>{(auth.role === "store" && getEnabledStoreModules(storeSettings).find((module) => module.id === displayTab)?.name) || TAB_TITLES[displayTab] || "ระบบจัดการงาน"}</h1>
          </div>
          <div className="top-actions">
            <span className="google-status">{{ driver: "คนขับ", sales: "ฝ่ายขาย", admin: "Admin", store: "สโตร์", pack: "ห้องแพ็ค" }[auth.role] || auth.role}: {auth.name || auth.phone || auth.email}</span>
            {["store-dashboard", "pack-dashboard"].includes(displayTab) && <span className="ops-realtime-status">{syncStatus}</span>}
            <button className="secondary" onClick={logout}>ออก</button>
          </div>
        </header>
        {!['store-dashboard', 'pack-dashboard'].includes(displayTab) && <div className="sync-banner" role="status" aria-live="polite">{syncStatus}</div>}
        {showOutstationQrScanner && <OutstationQrScannerDialog apiFetch={authenticatedApiFetch} onClose={() => setShowOutstationQrScanner(false)} onScanned={applyOutstationQrScan} />}


        {storeUrgentOpen && (() => { const urgentReviewing = showOrderConfirm && Boolean(pendingOrder); return (
          <div style={{ position: "fixed", inset: 0, background: "var(--c-overlay)", zIndex: 1500, display: "grid", placeItems: "center", padding: "var(--sp-7)" }}>
          <section className="panel role-workspace ops-workspace" style={{ width: "min(720px, 100%)", maxHeight: "90vh", overflowY: "auto", display: "grid", gap: "var(--sp-6)" }}>
            <div className="panel-head"><h2>{urgentReviewing ? "ตรวจก่อนเปิดออเดอร์ด่วน" : "เปิดออเดอร์เร่งด่วน"}{auth.role === "pack" ? " · ห้องแพ็ค" : ""}</h2><button className="secondary" onClick={closeUrgentOrderModal}>ปิด</button></div>
            {urgentReviewing ? (
              <div style={{ display: "grid", gap: "var(--sp-5)" }}>
                {orderConfirmError && <div role="alert" style={{ background: "var(--c-danger-bg)", border: "2px solid var(--c-danger)", borderLeftWidth: "6px", color: "var(--c-danger-deep)", borderRadius: "10px", padding: "var(--sp-5)", display: "grid", gap: "var(--sp-2)" }}><b><XCircle size={15} className="i-inline" aria-hidden="true" /> ยังบันทึกออเดอร์ไม่ได้</b><span style={{ fontSize: "13px" }}>{orderConfirmError}</span><small>แก้ไขข้อมูลแล้วกดยืนยันได้ทันที</small></div>}
                {!getOrderBookingNumbers(pendingOrder).length && <div style={{ background: "var(--c-warn-bg)", border: "1px solid var(--c-warn-light)", borderLeft: "5px solid var(--c-warn-light)", borderRadius: "9px", padding: "var(--sp-5)", fontSize: "13px", display: "grid", gap: "var(--sp-2)" }}><b><AlertTriangle size={15} className="i-inline" aria-hidden="true" /> ออเดอร์นี้ยังไม่มีเลขใบสั่งจอง</b><span>{auth.role === "pack" ? "เปิดงานด่วนได้เลย ติดตามด้วยเลขออเดอร์ แล้วให้ฝ่ายขายเติมเลขใบสั่งจองภายหลัง" : "ส่งเข้าสโตร์/ห้องแพ็คได้ตามปกติ แต่ต้องติดตามด้วยเลขออเดอร์และเติมเลขใบสั่งจองภายหลัง"}</span></div>}
                <div style={{ background: "var(--c-surface-muted)", border: "1px solid var(--c-line)", borderRadius: "8px", padding: "var(--sp-6)", display: "grid", gap: "var(--sp-3)", fontSize: "13px" }}>
                  <div><b>ลูกค้า:</b> {pendingOrder.customerName}</div>
                  <div><b>พื้นที่:</b> {pendingOrder.zone || "-"}</div>
                  <div><b>ที่อยู่:</b> {pendingOrder.address || "-"}</div>
                  <div><b>เวลารอจัดเตรียม:</b> {pendingOrder.window}</div>
                  <div><b>จำนวนของที่ส่ง:</b> {pendingOrder.boxes} {pendingOrder.packageUnit === "bag" ? "ถุง" : "กล่อง"}</div>
                  <div><b>การชำระเงิน:</b> {pendingOrder.paymentType}{pendingOrder.paymentType === "COD" ? ` · ฿${money(pendingOrder.cod)}` : ""}</div>
                  <div><b>เลขที่ใบสั่งจอง:</b> {formatOrderBookingNumbers(pendingOrder) || "ยังไม่ระบุ · ติดตามด้วยเลขออเดอร์"}</div>
                  <div><b>เส้นทาง:</b> {pendingOrder.workflowType === "store_route" ? "ผ่านสโตร์ (ออเดอร์เก่า)" : "ส่งตรงห้องแพ็ค"} · คนขับบริษัท</div>
                  {pendingOrder.salesNote && <div><b>หมายเหตุ:</b> {pendingOrder.salesNote}</div>}
                </div>
                <label style={{ display: "flex", gap: "var(--sp-4)", alignItems: "flex-start", background: "var(--c-info-bg)", border: "1px solid var(--c-info-border)", borderRadius: "8px", padding: "var(--sp-5)", color: "var(--c-info-dark)", fontSize: "13px", fontWeight: 800 }}><input type="checkbox" checked={shareNewOrderToLine} onChange={e => setShareNewOrderToLine(e.target.checked)} style={{ marginTop: "var(--sp-1)" }} /><span>แชร์ข้อความคิวงานหลังส่งเข้าคิว</span></label>
                <div className="modal-actions"><button type="button" className="secondary" disabled={orderConfirmSubmitting} onClick={() => { setShowOrderConfirm(false); setOrderConfirmError(""); }}>ย้อนกลับไปแก้ไข</button><button type="button" className="primary" disabled={orderConfirmSubmitting} onClick={confirmOrder}>{orderConfirmSubmitting ? "กำลังบันทึก..." : "ยืนยันเปิดออเดอร์ด่วน"}</button></div>
              </div>
            ) : (<>
            <div style={{ background: "var(--c-info-bg)", border: "1px solid var(--c-info-border)", borderLeft: "5px solid var(--c-info)", borderRadius: "9px", padding: "var(--sp-5)", fontSize: "13px" }}><b>ใช้ฐานลูกค้ากลางชุดเดียวกับฝ่ายขาย</b><div className="muted" style={{ marginTop: "var(--sp-1)" }}>{auth.role === "pack" ? "บันทึกว่า “ห้องแพ็คช่วยคีย์” และเปิดได้เฉพาะคนขับบริษัท · ส่งตรงห้องแพ็ค" : "ทุกออเดอร์จะบันทึกอัตโนมัติว่า “สโตร์ช่วยคีย์” และฝ่ายขายสามารถเปิดข้อมูลเดิมมาเติมรายละเอียดต่อได้"}</div></div>
            <div style={{ display: "grid", gap: "var(--sp-4)" }}>
              <label className="field-label">ค้นหาลูกค้าเก่า</label>
              <div className="search"><Search size={16} /><input value={orderCustomerSearch} onChange={e => { setOrderCustomerSearch(e.target.value); setSelectedCustomerId(""); }} placeholder="พิมพ์ชื่อ / เบอร์ / ผู้ติดต่อ / พื้นที่" /></div>
              {(() => { const query = orderCustomerSearch.trim(); const matches = customers.filter(customer => customerMatchesQuery(customer, query)).slice(0, 10); if (!query) return <small className="muted">พิมพ์อย่างน้อย 3 ตัวอักษร ระบบจะแสดงข้อมูลลูกค้าทันที</small>; if (query.length < 3) return <small className="muted">พิมพ์เพิ่มอีก {3 - query.length} ตัวอักษรเพื่อค้นหาฐานลูกค้ากลาง</small>; if (!matches.length) return <small className="muted">กำลังค้นหา หรือยังไม่พบลูกค้าที่ตรงกัน</small>; return <div style={{ display: "grid", gap: "var(--sp-3)", maxHeight: "260px", overflowY: "auto" }}>{matches.map(customer => <button key={customer.id} type="button" onClick={() => { setSelectedCustomerId(customer.id); setOrderCustomerSearch(""); }} style={{ textAlign: "left", border: "1px solid var(--c-line-strong)", background: "var(--c-surface)", borderRadius: "8px", padding: "var(--sp-4)", cursor: "pointer" }}><b>{customer.name}</b><span style={{ display: "block", fontSize: "12px", color: "var(--c-text-soft)", marginTop: "var(--sp-1)" }}>{[customer.contact, customer.phone, customer.zone].filter(Boolean).join(" · ") || "-"}</span>{customer.address && <small className="muted" style={{ display: "block", marginTop: "var(--sp-1)" }}>{customer.address}</small>}</button>)}</div>; })()}
              {selectedCustomerId && (() => { const customer = customers.find(item => item.id === selectedCustomerId); return customer ? <div className="customer-detail"><div><b>{customer.name}</b><p>{[customer.contact, customer.phone, customer.zone].filter(Boolean).join(" · ")}</p><p>{customer.address || "-"}</p></div></div> : null; })()}
            </div>
            <div className="form-grid two"><input value={customerForm.name} onChange={e => setCustomerForm(p => ({ ...p, name: e.target.value }))} placeholder="เพิ่มลูกค้าใหม่: ชื่อร้าน/ลูกค้า" /><input value={customerForm.phone} onChange={e => setCustomerForm(p => ({ ...p, phone: e.target.value }))} placeholder="เบอร์โทร" /><input value={customerForm.contact} onChange={e => setCustomerForm(p => ({ ...p, contact: e.target.value }))} placeholder="ผู้ติดต่อ" /><select value={customerForm.zone} onChange={e => setCustomerForm(p => ({ ...p, zone: e.target.value }))}>{ZONES.map(zone => <option key={zone}>{zone}</option>)}</select><select value={customerForm.defaultDeliveryMethod} onChange={e => setCustomerForm(p => ({ ...p, defaultDeliveryMethod: e.target.value }))} aria-label="รูปแบบจัดส่งเริ่มต้น"><option value="company_driver">รถคิว/คนขับบริษัท</option><option value="outstation">ต่างจังหวัด</option></select></div><input value={customerForm.address} onChange={e => setCustomerForm(p => ({ ...p, address: e.target.value }))} placeholder="ที่อยู่/ย่าน" /><input value={customerForm.mapUrl} onChange={e => setCustomerForm(p => ({ ...p, mapUrl: e.target.value }))} placeholder="Location URL" /><textarea value={customerForm.note} onChange={e => setCustomerForm(p => ({ ...p, note: e.target.value }))} placeholder="หมายเหตุประจำลูกค้า" rows={2} /><button className="secondary" onClick={saveCustomer}>+ บันทึกลูกค้าเข้าฐานกลาง</button>
            <div className="form-grid two"><div className="status-chip" style={{ alignSelf: "center", width: "fit-content" }}>คนขับบริษัท · ส่งตรงห้องแพ็ค</div><select value={orderForm.pickupWaitMinutes} onChange={e => setOrderForm(p => ({ ...p, pickupWaitMinutes: e.target.value }))}><option value="5">รอจัดเตรียม 5 นาที</option><option value="10">รอจัดเตรียม 10 นาที</option><option value="15">รอจัดเตรียม 15 นาที</option><option value="20">รอจัดเตรียม 20 นาที</option></select><input value={orderForm.qty} onChange={e => setOrderForm(p => ({ ...p, qty: digitsOnly(e.target.value) }))} inputMode="numeric" placeholder="จำนวนกล่อง/ถุง" /><select value={orderForm.packageUnit} onChange={e => setOrderForm(p => ({ ...p, packageUnit: e.target.value }))}><option value="box">กล่อง</option><option value="bag">ถุง</option></select></div>
            <div style={{ display: "grid", gap: "var(--sp-3)" }}><label className="field-label">เลขใบสั่งจอง (ถ้ามี)</label><BookingNumberInput value={orderForm.urgentBookingNumber} onChange={value => setOrderForm(p => ({ ...p, urgentBookingNumber: value }))} /><small className="muted">{auth.role === "pack" ? "งานด่วนเว้นว่างได้ · ถ้าสโตร์คีย์เลขใบสั่งจองนี้ไว้แล้ว ใช้เลขเดิมได้เลย ระบบจะผูกให้อัตโนมัติ" : "เว้นว่างได้สำหรับงานเร่งด่วน และฝ่ายขายสามารถเติมภายหลัง"}</small></div>
            <textarea value={orderForm.salesNote} onChange={e => setOrderForm(p => ({ ...p, salesNote: e.target.value }))} rows={3} placeholder="รายละเอียดสินค้า / หมายเหตุงานเร่งด่วน" />
            <button className="primary wide" onClick={createOrder}><PackagePlus size={18} /> ตรวจข้อมูลก่อนเปิดออเดอร์</button>
            </>)}
          </section>
          </div>
        ); })()}

        {["store-booking", "store-online"].includes(displayTab) && (
          <section className="panel role-workspace ops-workspace">
            {(["store-booking", "store-online"].includes(displayTab)) && <div className="store-report-workspace">
              {(() => { const type = displayTab === "store-booking" ? "booking" : "online"; const issueSummary = storeReportIssues[type] || { count: 0, items: [] }; const issueRows = Array.isArray(issueSummary.items) ? issueSummary.items : []; if (!issueSummary.count) return null; const openAllIssues = () => { setStoreReportQuery(""); setStoreReportSearchActive(true); fetchStoreReports({ type, includeDeleted: false }); }; const openIssue = (item) => { setStoreReportQuery(item.bookingNumber || ""); setStoreReportSearchActive(true); fetchStoreReports({ type, query: item.bookingNumber || "", includeDeleted: false }); }; return <section style={{ background: "var(--c-danger-bg)", border: "2px solid var(--c-danger)", borderLeftWidth: "7px", borderRadius: "10px", padding: "var(--sp-6)", display: "grid", gap: "var(--sp-4)", boxShadow: "0 5px 14px rgba(153, 27, 27, .12)" }}><div style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-5)", alignItems: "center", flexWrap: "wrap" }}><div><b style={{ color: "var(--c-danger-deep)" }}><AlertTriangle size={15} className="i-inline" aria-hidden="true" /> มีงานของไม่ครบ / รอของ / จัดสินค้าผิดค้าง {issueSummary.count} รายการ</b><div style={{ color: "var(--c-danger-dark)", fontSize: "12px" }}>รวมงานข้ามวัน · แสดงงานเก่าก่อน เพื่อเร่งติดตาม</div></div><button className="secondary" style={{ borderColor: "var(--c-danger)", color: "var(--c-danger-deep)" }} onClick={openAllIssues}>ดูทั้งหมด</button></div><div style={{ display: "grid", gap: "var(--sp-3)" }}>{issueRows.slice(0, 5).map((item) => <button key={item.id} type="button" onClick={() => openIssue(item)} style={{ textAlign: "left", border: "1px solid var(--c-danger-border)", background: "var(--c-surface)", color: "var(--c-danger-deep)", borderRadius: "7px", padding: "var(--sp-4)", cursor: "pointer" }}><b>{item.bookingNumber || "ไม่มีเลขเอกสาร"}</b><span style={{ display: "block", fontSize: "12px" }}>{[item.detail, item.note].filter(Boolean).join(" · ") || "ของไม่ครบ / รอของ"}</span><small>{item.createdAt ? formatThaiDateTime(item.createdAt) : ""}</small></button>)}</div>{issueSummary.count > issueRows.length && <small style={{ color: "var(--c-danger-deep)" }}>แสดง {issueRows.length} รายการแรกจาก {issueSummary.count} รายการ</small>}</section>; })()}
              {!storeReportsLoading && !storeReportsError && storeReports.filter(item => item.type === (displayTab === "store-booking" ? "booking" : "online") && ["returned", "partial", "wrong"].includes(item.packStatus) && !item.deletedAt && !closedByStore(item)).map(item => <div key={`resubmit-${item.id}`} style={{ background: "var(--c-danger-bg)", border: "1px solid var(--c-danger-border)", borderRadius: "8px", padding: "var(--sp-5)", display: "flex", justifyContent: "space-between", gap: "var(--sp-5)", alignItems: "center", flexWrap: "wrap" }}><div><b>{item.bookingNumber || "รายการ"} · {item.packStatus === "wrong" ? "ห้องแพ็คแจ้งจัดสินค้าผิด" : "ห้องแพ็คส่งกลับ"}</b><div style={{ color: "var(--c-danger-deep)" }}>{item.returnReason || "ของไม่ครบหรือข้อมูลไม่ถูกต้อง"}</div>{item.packCheckerName && <small className="muted">ผู้ตรวจห้องแพ็ค: {item.packCheckerName}</small>}</div><div style={{ display: "flex", gap: "var(--sp-3)", flexWrap: "wrap" }}><button className="primary" onClick={() => resubmitStoreReport(item)}>แก้ไขแล้ว · ส่งตรวจใหม่</button><button className="secondary" onClick={() => selectAppTab("store-shortage")}>ไม่ต้องตรวจซ้ำ · ไปปิดเคส</button></div></div>)}
              {(() => { const type = displayTab === "store-booking" ? "booking" : "online"; const baseRows = storeReports.filter(item => item.type === type && (storeReportSearchActive || String(item.serviceDate || toServiceDateKey(item.createdAt)) === storeReportDate)); const activeRows = baseRows.filter(item => !item.deletedAt); const isProblem = item => !closedByStore(item) && (["waiting", "partial"].includes(item.status) || ["partial", "returned", "wrong"].includes(item.packStatus)); const needsAction = item => !item.deletedAt && !item.confirmedAt && ["draft", "waiting", "partial"].includes(item.status); const matchesStatus = item => storeReportStatusFilter === "all" || (storeReportStatusFilter === "action" && needsAction(item)) || (storeReportStatusFilter === "confirmed" && Boolean(item.confirmedAt) && !item.deletedAt) || (storeReportStatusFilter === "problem" && !item.deletedAt && isProblem(item)) || (storeReportStatusFilter === "deleted" && Boolean(item.deletedAt)); const selectedRows = baseRows.filter(matchesStatus).slice().sort((a, b) => { const priority = item => item.deletedAt ? 3 : isProblem(item) ? 0 : needsAction(item) ? 1 : 2; return priority(a) - priority(b) || Date.parse(a.createdAt || 0) - Date.parse(b.createdAt || 0); }); const overdue = storeReports.filter(item => item.type === type && needsAction(item) && String(item.serviceDate || toServiceDateKey(item.createdAt)) < todayServiceDate); const deletedCount = baseRows.length - activeRows.length; const refreshReports = () => fetchStoreReports({ date: storeReportSearchActive ? "" : storeReportDate, query: storeReportSearchActive ? storeReportQuery : "", type, includeDeleted: storeReportIncludeDeleted }); const runSearch = () => { const active = Boolean(storeReportQuery.trim()); setStoreReportSearchActive(active); if (active) fetchStoreReports({ query: storeReportQuery, type, includeDeleted: storeReportIncludeDeleted }); }; return <>
                {overdue.length > 0 && <div style={{ background: overdue.some(item => Math.floor((Date.parse(`${todayServiceDate}T00:00:00`) - Date.parse(`${String(item.serviceDate || toServiceDateKey(item.createdAt))}T00:00:00`)) / 86400000) > 1) ? "var(--c-danger-bg-strong)" : "var(--c-warn-bg-strong)", border: "1px solid var(--c-danger-light)", padding: "var(--sp-5)", borderRadius: "8px" }}><b><AlertTriangle size={15} className="i-inline" aria-hidden="true" /> มี {overdue.length} รายการค้างยืนยันจากวันก่อน</b><div className="muted">สีเหลือง = ค้าง 1 วัน · สีแดง = ค้างเกิน 1 วัน</div></div>}
                 <header className="store-report-header"><div><p>{type === "booking" ? "ติดตามเอกสารและงานที่รอยืนยัน" : "ติดตามงานออนไลน์ก่อนส่งต่อห้องแพ็ค"}</p></div><div className="store-report-header-tools"><div className="store-report-date"><input aria-label="วันที่รายงาน" type="date" value={storeReportDate} onChange={e => { setStoreReportDate(e.target.value); setStoreReportSearchActive(false); }} /><button className="secondary" onClick={() => { setStoreReportDate(todayServiceDate); setStoreReportSearchActive(false); }}>วันนี้</button></div><div className="store-report-sync"><Clock3 size={15} /><span>{storeReportsError ? "ข้อมูลยังไม่พร้อมใช้งาน" : storeReportsLoading ? "กำลังโหลดรายงาน…" : storeReportsUpdatedAt ? `อัปเดตล่าสุด ${storeReportsUpdatedAt.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })} น.` : "ยังไม่อัปเดต"}</span><button className="secondary" onClick={refreshReports} disabled={storeReportsLoading} aria-label="รีเฟรชรายงาน"><RefreshCw size={15} className="i-inline" aria-hidden="true" /> รีเฟรช</button></div></div></header>
                {!storeReportsLoading && !storeReportsError && <div className="store-report-kpis"><article><span>ทั้งหมด</span><strong>{activeRows.length}</strong><small>{deletedCount ? `ไม่รวมลบแล้ว ${deletedCount}` : "รายการที่ใช้งาน"}</small></article><article className="is-action"><span>ต้องดำเนินการ</span><strong>{activeRows.filter(needsAction).length}</strong><small>ร่างหรือยังไม่ยืนยัน</small></article><article className="is-confirmed"><span>ยืนยันแล้ว</span><strong>{activeRows.filter(item => item.confirmedAt).length}</strong><small>พร้อมดำเนินงานต่อ</small></article><article className="is-problem"><span>มีปัญหา</span><strong>{activeRows.filter(isProblem).length}</strong><small>รอของ / ของไม่ครบ</small></article></div>}
                <div className="store-report-filters"><div className="store-report-search"><Search size={17} /><input value={storeReportQuery} onChange={e => setStoreReportQuery(e.target.value)} onKeyDown={e => { if (e.key === "Enter") runSearch(); }} placeholder="ค้นหาเลขใบสั่งจอง / รายละเอียด / หมายเหตุ" /></div><button className="secondary" onClick={runSearch}>ค้นหาประวัติ</button><button className="secondary" onClick={() => { setStoreReportQuery(""); setStoreReportSearchActive(false); fetchStoreReports({ date: storeReportDate, type, includeDeleted: storeReportIncludeDeleted }); }}>ล้าง</button><select aria-label="กรองตามสถานะ" value={storeReportStatusFilter} onChange={e => setStoreReportStatusFilter(e.target.value)}><option value="all">ทุกสถานะ</option><option value="action">ต้องดำเนินการ</option><option value="confirmed">ยืนยันแล้ว</option><option value="problem">มีปัญหา</option><option value="deleted">ลบแล้ว</option></select><label className="store-report-deleted-filter"><input type="checkbox" checked={storeReportIncludeDeleted} onChange={e => setStoreReportIncludeDeleted(e.target.checked)} /> รวมรายการลบแล้ว{deletedCount > 0 ? ` (${deletedCount})` : ""}</label></div>
                {storeReportSearchActive && <div style={{ background: "var(--c-info-bg)", padding: "var(--sp-4)", borderRadius: "6px", fontSize: "12px" }}>ผลค้นหาย้อนหลัง: “{storeReportQuery}”</div>}
                <div className="store-report-drafts">{(storeDraftRows[type] || []).map((row) => <div key={row.draftId} className="store-report-draft-row"><BookingNumberInput kind={type} value={row.bookingNumber} onChange={bookingNumber => setStoreDraftRows(rows => ({ ...rows, [type]: rows[type].map((item) => item.draftId === row.draftId ? { ...item, bookingNumber } : item) }))} /><input value={row.detail} onChange={e => setStoreDraftRows(rows => ({ ...rows, [type]: rows[type].map((item) => item.draftId === row.draftId ? { ...item, detail: e.target.value } : item) }))} placeholder="รายละเอียด" /><input value={row.note} onChange={e => setStoreDraftRows(rows => ({ ...rows, [type]: rows[type].map((item) => item.draftId === row.draftId ? { ...item, note: e.target.value } : item) }))} placeholder="หมายเหตุ/รอของ" /><select value={row.status} onChange={e => setStoreDraftRows(rows => ({ ...rows, [type]: rows[type].map((item) => item.draftId === row.draftId ? { ...item, status: e.target.value } : item) }))}><option value="draft">ครบ</option><option value="waiting">รอของ</option><option value="partial">ของไม่ครบ</option></select><button className="secondary danger" onClick={() => setStoreDraftRows(rows => ({ ...rows, [type]: rows[type].filter((item) => item.draftId !== row.draftId) }))}>ลบ</button></div>)}</div>
                <div className="store-report-actions"><button className="secondary" disabled={storeReportDate !== todayServiceDate} onClick={() => addStoreDraftRow(type)}>+ เพิ่มรายการ</button><div><button className="secondary" disabled={storeReportDate !== todayServiceDate || !(storeDraftRows[type] || []).length} onClick={() => saveStoreDrafts(type)}>บันทึกร่าง</button><button className="primary" disabled={storeReportDate !== todayServiceDate} onClick={() => startStoreReportConfirmation(type)}>ยืนยันรายการ</button></div></div>
                {storeReportsLoading ? <ListSkeleton rows={4} /> : storeReportsError ? <p role="alert" className="sa-toast is-error">โหลดรายงานไม่สำเร็จ: {storeReportsError} <button type="button" className="secondary" onClick={refreshReports}>ลองอีกครั้ง</button></p> : <div className="store-report-table-wrap"><table className="store-report-table"><thead><tr><th>เลขเอกสาร</th><th>รายละเอียด</th><th>เวลา / ผู้บันทึก</th><th>สถานะงาน</th><th>จัดการ</th></tr></thead><tbody>{selectedRows.map(item => { const serviceDate = String(item.serviceDate || toServiceDateKey(item.createdAt)); const age = Math.max(0, Math.floor((Date.parse(`${todayServiceDate}T00:00:00`) - Date.parse(`${serviceDate}T00:00:00`)) / 86400000)); const tone = item.deletedAt ? "deleted" : item.status === "draft" ? "draft" : item.status === "waiting" ? "waiting" : item.status === "partial" ? "partial" : "confirmed"; const statusLabel = item.deletedAt ? "ลบแล้ว" : item.status === "draft" ? "ครบ · ยังไม่ยืนยัน" : item.status === "waiting" ? "รอของ" : item.status === "partial" ? "ของไม่ครบ" : "ยืนยันแล้ว"; return <tr key={item.id} className={`store-report-row is-${tone}`}><td data-label="เลขเอกสาร"><b>{item.bookingNumber || "ไม่มีเลขใบสั่งจอง"}</b>{item.linkedOrder && <small className="muted">ฝ่ายขาย: {item.linkedOrder.id} · {item.linkedOrder.customerName || "ไม่ระบุลูกค้า"}{item.linkedOrder.zone ? ` · ${item.linkedOrder.zone}` : ""}</small>}{needsAction(item) && <small className={`store-report-priority ${age > 1 ? "is-urgent" : ""}`}>{age > 0 ? `ค้าง ${age} วัน` : "ต้องดำเนินการวันนี้"}</small>}</td><td data-label="รายละเอียด"><span>{item.detail || "-"}</span>{item.note && <small>{item.note}</small>}</td><td data-label="เวลา / ผู้บันทึก"><span>{item.createdAt ? new Date(item.createdAt).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : "-"}</span><small>{item.createdBy || "-"} · {serviceDate}</small></td><td data-label="สถานะงาน"><span className={`store-report-status is-${tone}`}>{statusLabel}</span>{item.packStatus && <small style={item.packStatus === "wrong" && !closedByStore(item) ? { color: "var(--c-danger-dark)", fontWeight: 600 } : undefined}>ห้องแพ็ค: {packReportLabel(item)}{closedByStore(item) ? " · สโตร์ปิดเคสแล้ว" : ""}</small>}</td><td data-label="จัดการ"><div className="store-report-row-actions"><button className="secondary" onClick={() => openStoreReportDetail(item)} aria-label={`ดู ${item.bookingNumber || "รายการ"}`}><Eye size={15} className="i-inline" aria-hidden="true" /> ดู</button>{!item.deletedAt && <><button className="secondary" onClick={() => setEditingStoreReport({ ...item, reason: "" })} aria-label={`แก้ไข ${item.bookingNumber || "รายการ"}`}><Pencil size={15} className="i-inline" aria-hidden="true" /> แก้ไข</button><button className="secondary danger" onClick={() => deleteStoreReport(item)} aria-label={`ลบ ${item.bookingNumber || "รายการ"}`}>ลบ</button></>}</div></td></tr>})}</tbody></table></div>}
                {!storeReportsLoading && !storeReportsError && !selectedRows.length && <p className="muted">ยังไม่มีรายงานในวันที่เลือก</p>}
              </>; })()}
            </div>}
          </section>
        )}

        {auth.role === "store" && displayTab === "store-dashboard" && (
          <section className="panel role-workspace ops-workspace">
            <StoreDailyReport showHeading={false} apiFetch={authenticatedApiFetch} />
          </section>
        )}

        {auth.role === "store" && displayTab === "store-transfer" && (
          <section className="panel role-workspace ops-workspace">
            <StoreTransferPanel showHeading={false} apiFetch={authenticatedApiFetch} settings={storeSettings} profile={storeProfile} onUnresolvedChange={handleStoreTransferUnresolved} onNavigate={selectAppTab} />
          </section>
        )}

        {auth.role === "store" && displayTab === "store-audit" && (
          <section className="panel role-workspace ops-workspace">
            <StoreAuditPanel showHeading={false} apiFetch={authenticatedApiFetch} settings={storeSettings} profile={storeProfile} />
          </section>
        )}

        {auth.role === "store" && displayTab === "store-shortage" && <section className="panel role-workspace ops-workspace"><StoreCasesPanel showHeading={false} apiFetch={authenticatedApiFetch} settings={storeSettings} sourceTypes={["booking", "online", "audit"]} title={getEnabledStoreModules(storeSettings).find((module) => module.id === "store-shortage")?.name || "เคสปัญหา"} /></section>}
        {auth.role === "store" && displayTab === "store-claims" && <section className="panel role-workspace ops-workspace"><StoreClaimsPanel showHeading={false} apiFetch={authenticatedApiFetch} settings={storeSettings} title={getEnabledStoreModules(storeSettings).find((module) => module.id === "store-claims")?.name || "เคลมสินค้า"} /></section>}
        {auth.role === "store" && displayTab === "store-production" && <section className="panel role-workspace ops-workspace"><StoreProductionPanel showHeading={false} apiFetch={authenticatedApiFetch} settings={storeSettings} title={getEnabledStoreModules(storeSettings).find((module) => module.id === "store-production")?.name || "การผลิตสินค้า"} /></section>}
        {auth.role === "store" && displayTab === "store-supplier-shortage" && <section className="panel role-workspace ops-workspace"><StoreSupplierShortagePanel showHeading={false} apiFetch={authenticatedApiFetch} title={getEnabledStoreModules(storeSettings).find((module) => module.id === "store-supplier-shortage")?.name || "สินค้าขาดจากสต๊อค"} /></section>}
        {auth.role === "store" && displayTab === "store-overview" && (
          <section className="panel role-workspace ops-workspace">
            <StoreOverviewPanel showHeading={false} apiFetch={authenticatedApiFetch} settings={storeSettings} onNavigate={selectAppTab} />
          </section>
        )}

        {auth.role === "store" && displayTab === STORE_SETTINGS_TAB_ID && (
          <section className="panel role-workspace ops-workspace">
            <StoreSettingsPanel showHeading={false} apiFetch={authenticatedApiFetch} settings={storeSettings} updatedAt={storeSettingsUpdatedAt} pin={storeSettingsPin} onPinChange={setStoreSettingsPin} onSaved={(nextSettings, nextUpdatedAt) => { setStoreSettings(normalizeStoreSettings(nextSettings)); setStoreSettingsUpdatedAt(nextUpdatedAt || ""); }} />
          </section>
        )}

        {displayTab === "store-chiangmai-track" && (
          <section className="panel">
            <div className="panel-head"><h2>ติดตามเตรียมออเดอร์เชียงใหม่</h2><span>ดูข้อมูลจากฝ่ายขาย · อ่านอย่างเดียว</span></div>
            <div style={{ display: "grid", gap: "var(--sp-5)" }}>
              {chiangmaiPreparationOrders.map(order => <article key={order.id} style={{ border: "1px solid var(--c-line)", borderRadius: "10px", padding: "var(--sp-6)", display: "grid", gap: "var(--sp-3)" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-6)", flexWrap: "wrap" }}><div><b>{order.id} · {order.customerName}</b><div className="muted">{order.zone} · {order.address}</div></div><div className="status-pair"><WorkflowStatus role="store" status={order.storeStatus} /><WorkflowStatus role="pack" status={order.packStatus} /></div></div>
                <div style={{ fontSize: "12px", color: "var(--c-text-soft)" }}>เลขที่ใบสั่งจอง: {order.bookingNumber || "ยังไม่ระบุ"} · {order.boxes || 0} กล่อง {order.window ? `· ${order.window}` : ""}{order.shippingCarrier ? ` · ขนส่ง: ${order.shippingCarrier}` : ""}</div>
                <SalesNoteAlert order={order} compact />
                {Array.isArray(order.missingItems) && order.missingItems.length > 0 && <div style={{ background: "var(--c-warn-bg-strong)", padding: "var(--sp-4)", borderRadius: "6px", fontSize: "12px" }}><b>รอสินค้า/ของไม่ครบ:</b> {order.missingItems.join(", ")}</div>}
              </article>)}
              {!chiangmaiPreparationOrders.length && <p className="muted">ยังไม่มีออเดอร์เชียงใหม่/ใกล้เคียงที่อยู่ระหว่างเตรียม</p>}
            </div>
          </section>
        )}

        {displayTab === "pack-dashboard" && <OperationsKpiFilters selection={kpiSelection} onChange={setKpiSelection} period={kpiPeriod} loading={kpiLoading} error={kpiError} autoRefresh={kpiAutoRefresh} onAutoRefresh={setKpiAutoRefresh} onRefresh={fetchOperationsKpi} updatedAt={kpiData.key === kpiRequestKey ? kpiData.updatedAt : null} />}
        {displayTab === "pack-dashboard" && kpiReady && (() => { const pending = packTodayOrders.filter(order => order.packStatus === "pending").length; const working = packTodayOrders.filter(order => order.packStatus === "working").length; const waiting = packTodayOrders.filter(order => ["waiting", "partial", "returned", "wrong"].includes(order.packStatus)).length; const monthOrders = packKpiOrders.filter(order => isInKpiPeriod(getOrderServiceDate(order), kpiPeriod)); const monthCompleted = activePackTodayOrders.filter(order => ["checked", "partial"].includes(order.packStatus)); const monthReturned = packKpiOrders.flatMap(getReturnEvents).filter(event => isInKpiPeriod(event.at, kpiPeriod)); const monthOverdue = monthOrders.filter(order => ["pending", "working", "waiting", "partial", "returned", "wrong"].includes(order.packStatus)).filter(isOverdueWorkflowOrder); const statusLabels = { pending: "รอแพ็ค", working: "กำลังแพ็ค", checked: "แพ็คเสร็จ", partial: "ของไม่ครบ", waiting: "รอของ", returned: "ส่งกลับสโตร์", wrong: "จัดสินค้าผิด" }; const statusTones = { pending: "is-amber", working: "is-blue", checked: "is-green", partial: "is-red", waiting: "is-red", returned: "is-red", wrong: "is-red" }; const recentOrders = packTodayOrders.slice().sort((a, b) => Date.parse(b.updatedAt || b.createdAt || 0) - Date.parse(a.updatedAt || a.createdAt || 0)).slice(0, 6).map(order => ({ ...order, statusLabel: statusLabels[order.packStatus] || "รอแพ็ค", statusTone: statusTones[order.packStatus] })); let activityRows = buildKpiActivityRows(packKpiOrders, "pack"); if (!activityRows.length) activityRows = packTodayOrders.filter(order => isInKpiPeriod(order.updatedAt || order.createdAt, kpiPeriod)).map(order => ({ id: order.id, at: order.updatedAt || order.createdAt, title: "อัปเดตออเดอร์ห้องแพ็ค", note: order.customerName || order.id })); activityRows.sort((a, b) => Date.parse(b.at || 0) - Date.parse(a.at || 0)); return <section className="panel role-workspace ops-workspace ops-dashboard-panel"><OperationsKpiDashboard periodLabel={kpiPeriod.label} cards={[{ icon: "📦", value: packTodayOrders.length, label: "ออเดอร์ในช่วงที่เลือก", detail: "งานที่เข้าสู่ห้องแพ็ค", tone: "is-primary" }, { icon: "🟡", value: pending, label: "รอแพ็ค", detail: "ยังไม่ได้เริ่มแพ็ค", tone: "is-amber" }, { icon: "🔵", value: working, label: "กำลังแพ็ค", detail: "ห้องแพ็คกำลังดำเนินการ", tone: "is-blue" }, { icon: "🟢", value: packTodayCompleted, label: "แพ็คเสร็จ", detail: "ตรวจและยืนยันแล้ว", tone: "is-green" }, { icon: "🔴", value: waiting, label: "รอของ", detail: "รอของหรือของไม่ครบ", tone: "is-red" }]} completed={packTodayCompleted} total={packTodayOrders.length} followUps={[{ label: "งานส่งกลับสโตร์", emptyLabel: "ไม่มีงานส่งกลับ", value: packTodayOrders.filter(order => order.packStatus === "returned").length }, { label: "งานค้างเกิน 1 วัน", emptyLabel: "ไม่มีงานค้างเกินวัน", value: packKpiOverdue.filter(order => isInKpiPeriod(getOrderServiceDate(order), kpiPeriod)).length }, { label: "งานรอดำเนินการ / รอของ", emptyLabel: "ไม่มีงานรอสินค้า", value: waiting }]} monthly={[{ label: "งานทั้งหมด", value: monthOrders.length }, { label: "แพ็คเสร็จ", value: monthCompleted.length }, { label: "ส่งกลับสโตร์", value: monthReturned.length }, { label: "ค้างเกินวัน", value: monthOverdue.length }, { label: "อัตราแพ็คครบ", value: monthOrders.length ? Math.round((monthCompleted.length / monthOrders.length) * 100) : 0, suffix: "%" }]} recentOrders={recentOrders} activities={activityRows.slice(0, 50)} reportActions={{ copyDaily: () => copyPackSummary("daily"), shareDaily: () => sharePackSummary("daily"), copyMonthly: () => copyPackSummary("monthly"), shareMonthly: () => sharePackSummary("monthly") }} information="KPI ห้องแพ็คอ้างอิง Log การตรวจจริงตามช่วงวันที่ที่เลือก เคสส่งกลับที่แก้เสร็จแล้วยังคงอยู่ในสถิติย้อนหลัง แต่ไม่แสดงเป็นงานค้าง" progressTitle="ความคืบหน้าการแพ็คสินค้า" progressLabel="แพ็คเสร็จ" />;</section>; })()}


        {["pack-booking", "pack-online"].includes(displayTab) && (() => {
          const type = displayTab === "pack-booking" ? "booking" : "online";
          const title = type === "booking" ? "ใบสั่งจอง · ห้องแพ็ค" : "ใบขายออนไลน์ · ห้องแพ็ค";
          const rows = filterPackReports(storeReports, { type, status: "all" });
          const search = () => { const active = Boolean(storeReportQuery.trim()); setStoreReportSearchActive(active); fetchStoreReports({ type, query: storeReportQuery, includeDeleted: true }); };
          const clear = () => { setStoreReportQuery(""); setStoreReportSearchActive(false); setPackReportSelectedIds([]); fetchStoreReports({ type, date: packReportPeriod === "day" ? storeReportDate : "", month: packReportPeriod === "month" ? storeReportDate.slice(0, 7) : "", includeDeleted: false }); };
          return <PackReportWorkspace type={type} title={title} rows={rows} loading={storeReportsLoading} query={storeReportQuery} onQueryChange={setStoreReportQuery} onSearch={search} onClear={clear} selectedIds={packReportSelectedIds} onSelectedIdsChange={setPackReportSelectedIds} onConfirmSelected={(ids) => confirmSelectedPackReports(type, ids)} onUpdateStatus={updateReportPackStatus} updatedAt={storeReportsUpdatedAt} date={storeReportDate} onDateChange={(nextDate) => { setStoreReportDate(nextDate); setStoreReportSearchActive(false); setPackReportSelectedIds([]); }} period={packReportPeriod} onPeriodChange={(nextPeriod) => { setPackReportPeriod(nextPeriod); setStoreReportSearchActive(false); setPackReportSelectedIds([]); }} checkerName={reportPackCheckerName} onCheckerNameChange={setReportPackCheckerName} checkerOptions={checkerLists.pack} />;
        })()}

        {false && ["pack-booking", "pack-online"].includes(displayTab) && (() => {
          const type = displayTab === "pack-booking" ? "booking" : "online";
          const title = type === "booking" ? "ใบสั่งจอง · ห้องแพ็ค" : "ใบขายออนไลน์ · ห้องแพ็ค";
          const pendingRows = storeReports.filter(item => item.type === type && item.confirmedAt && !["checked", "blocked"].includes(item.packStatus) && !item.deletedAt);
          const rows = storeReportSearchActive ? storeReports.filter(item => item.type === type && !item.deletedAt) : pendingRows;
          return <section className="panel role-workspace ops-workspace"><div className="panel-head"><h2>{title}</h2><span>{rows.length} งานรอตรวจ</span></div><div className="store-report-filters" style={{ marginBottom: "var(--sp-5)" }}><div className="store-report-search"><Search size={17} /><input value={storeReportQuery} onChange={event => setStoreReportQuery(event.target.value)} onKeyDown={event => { if (event.key === "Enter") { const active = Boolean(event.currentTarget.value.trim()); setStoreReportSearchActive(active); fetchStoreReports({ type, query: event.currentTarget.value, includeDeleted: true }); } }} placeholder="ค้นหาเลขใบสั่งจอง / รายละเอียด / หมายเหตุ" /></div><button className="secondary" onClick={() => { const active = Boolean(storeReportQuery.trim()); setStoreReportSearchActive(active); fetchStoreReports({ type, query: storeReportQuery, includeDeleted: true }); }}>ค้นหาประวัติ</button><button className="secondary" onClick={() => { setStoreReportQuery(""); setStoreReportSearchActive(false); fetchStoreReports({ type, date: storeReportDate, includeDeleted: false }); }}>ล้าง</button></div><p className="muted">ตรวจยืนยันด้วย Flow เดียวกัน: ครบจึงปิดงาน หากผิดหรือไม่ครบให้ส่งกลับสโตร์แก้ไขและส่งตรวจใหม่</p><div className="ops-pack-work" style={{ display: "grid", gap: "var(--sp-5)" }}>{rows.map(item => <article key={item.id} className="role-order-card" style={["returned", "partial"].includes(item.packStatus) ? { borderLeft: "5px solid var(--c-danger)", background: "var(--c-danger-bg)" } : undefined}><div style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-5)", flexWrap: "wrap" }}><b>{item.bookingNumber || "ไม่มีเลขใบสั่งจอง"}</b><span className="status-chip">{item.packStatus === "returned" ? "ส่งกลับสโตร์" : item.packStatus === "partial" ? "ของไม่ครบ" : "รอห้องแพ็คตรวจ"}</span></div><div>{item.detail || "-"}</div>{item.note && <small className="muted">หมายเหตุสโตร์: {item.note}</small>}{item.returnReason && <div style={{ background: "var(--c-danger-bg-strong)", color: "var(--c-danger-deep)", padding: "var(--sp-4)", borderRadius: "6px" }}><b>เหตุผลส่งกลับ:</b> {item.returnReason}</div>}<div style={{ display: "flex", gap: "var(--sp-4)", flexWrap: "wrap" }}><button className="primary" onClick={() => updateReportPackStatus(item, "checked")}>ยืนยันครบ</button><button className="secondary" onClick={() => updateReportPackStatus(item, "partial")}>ของไม่ครบ / รอของ</button><button className="secondary danger" onClick={() => updateReportPackStatus(item, "returned")}>ส่งกลับสโตร์ตรวจซ้ำ</button></div></article>)}{!rows.length && <p className="muted">ยังไม่มี{type === "booking" ? "ใบสั่งจอง" : "ใบขายออนไลน์"}ที่รอห้องแพ็คตรวจ</p>}</div></section>;
        })()}

        {["pack-work", "pack-outstation"].includes(displayTab) && (
          <section className="panel role-workspace ops-workspace">
            <div className="panel-head"><h2>{displayTab === "pack-outstation" ? "ออเดอร์ต่างจังหวัด · ห้องแพ็ค" : "ออเดอร์เชียงใหม่/ใกล้เคียง · ห้องแพ็ค"}</h2><span>{(displayTab === "pack-outstation" ? salesOutstationPackOrders : packWorkOrders).length + (displayTab === "pack-work" ? packBlockedReworkOrders.length : 0)} งาน</span>{displayTab === "pack-outstation" && <button type="button" className="secondary" onClick={() => setShowOutstationQrScanner(true)}><Camera size={17} /> เปิดกล้องสแกน QR</button>}</div>
            {displayTab === "pack-work" && <button type="button" className="primary" style={{ width: "fit-content", marginBottom: "var(--sp-5)" }} onClick={() => { setSelectedCustomerId(""); setOrderCustomerSearch(""); setShowOrderConfirm(false); setPendingOrder(null); setOrderConfirmError(""); setOrderForm(p => ({ ...p, deliveryMethod: "company_driver", workflowType: "direct_pack", chiangmaiRoundCode: "" })); setStoreUrgentOpen(true); }}><PackagePlus size={17} /> เปิดออเดอร์ด่วน · ส่งตรงห้องแพ็ค</button>}
            {displayTab === "pack-work" && packStoreCheckingOrders.length > 0 && <section aria-label="สโตร์กำลังตรวจ" style={{ marginBottom: "var(--sp-6)", display: "grid", gap: "var(--sp-4)", background: "var(--c-info-bg)", border: "1px solid var(--c-info-border)", borderLeft: "5px solid var(--c-info)", borderRadius: "10px", padding: "var(--sp-5)" }}><div className="panel-head" style={{ margin: 0 }}><h3 style={{ margin: 0, color: "var(--c-info-dark)" }}><Store size={16} className="i-inline" aria-hidden="true" /> สโตร์กำลังตรวจ</h3><span>{packStoreCheckingOrders.length} งาน · ยังไม่ส่งเข้าห้องแพ็ค</span></div><div style={{ display: "grid", gap: "var(--sp-3)" }}>{packStoreCheckingOrders.map(order => <article key={order.id} style={{ background: "var(--c-surface)", border: "1px solid var(--c-info-border)", borderRadius: "7px", padding: "var(--sp-4)", display: "grid", gap: "var(--sp-2)" }}><div style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-4)", flexWrap: "wrap" }}><div><b>{order.id} · {order.customerName || "-"}</b><div className="muted">{[order.zone, order.address].filter(Boolean).join(" · ") || "-"}</div></div><WorkflowStatus role="store" status={order.storeStatus} /></div><small className="muted">เลขที่ใบสั่งจอง: {formatOrderBookingNumbers(order) || "ยังไม่ระบุ"} · อัปเดต {formatThaiDateTime(order.updatedAt || order.createdAt)}</small>{order.storeCheckerName && <small className="muted">ผู้ตรวจสโตร์: {order.storeCheckerName}</small>}{order.missingItems?.length > 0 && <small style={{ color: "var(--c-danger-deep)" }}>ติดตาม: {order.missingItems.join(", ")}</small>}<button type="button" className="primary" disabled={!canPackTakeOverStoreCheck(order)} onClick={() => openWorkModal(order, "pack", { takeOverStoreCheck: true })}>ดึงมาเช็คที่ห้องแพ็ค</button></article>)}</div></section>}
            {displayTab === "pack-work" && packReworkOrders.length > 0 && <div style={{ marginBottom: "var(--sp-6)", display: "grid", gap: "var(--sp-4)", background: "var(--c-accent-bg)", border: "2px solid var(--c-accent)", borderLeftWidth: "6px", borderRadius: "10px", padding: "var(--sp-6)" }}><div className="panel-head" style={{ margin: 0 }}><h3 style={{ margin: 0, color: "var(--c-accent-deep)" }}><AlertTriangle size={15} className="i-inline" aria-hidden="true" /> ออเดอร์ต้องส่งแก้ไขจากคนขับ</h3><span>{packReworkOrders.length} งาน</span></div>{packReworkOrders.map(order => <ReworkNotice key={`pack-rework-${order.id}`} order={order} />)}</div>}
            <div className="ops-pack-work">
              {(displayTab === "pack-outstation" ? salesOutstationPackOrders : packWorkOrders).map(order => <article key={order.id} className="role-order-card">
                <div style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-6)", flexWrap: "wrap" }}><div><b>{order.id} · {order.customerName}</b><div className="muted">{order.zone} · {order.address}</div></div><WorkflowStatus role="pack" status={order.packStatus} /></div>
                <OrderCreatedAt order={order} />
                {displayTab === "pack-outstation" && <span className="status-chip" style={{ width: "fit-content", color: "var(--c-info-dark)", background: "var(--c-info-border)" }}>เส้นทาง: {order.workflowType === "store_route" ? "ผ่านสโตร์ (ออเดอร์เก่า)" : "ส่งตรงห้องแพ็ค"}</span>}
                <div style={{ fontSize: "12px", color: "var(--c-text-soft)" }}>เลขที่ใบสั่งจอง: {formatOrderBookingNumbers(order) || "ยังไม่ระบุ"}{order.shippingCarrier && <> · ขนส่ง: {order.shippingCarrier}</>}{order.storeWorkDetails?.detail && <> · สโตร์: {order.storeWorkDetails.detail}</>}{order.storeWorkDetails?.note && <> · หมายเหตุ: {order.storeWorkDetails.note}</>}</div>
                {order.packWorkDetails?.sharedToLine && <span className="status-chip" style={{ color: "var(--c-brand-dark)", background: "var(--c-brand-bg-strong)", width: "fit-content" }}><MessageSquare size={15} className="i-inline" aria-hidden="true" /> แชร์ LINE แล้ว</span>}
                {order.packWorkDetails?.localPhotoCount > 0 && <span className="muted"><Camera size={15} className="i-inline" aria-hidden="true" /> แนบรูป {order.packWorkDetails.localPhotoCount} รูป (เก็บในเครื่อง)</span>}
                <ReworkNotice order={order} compact />
                <details className="prep-order-details"><summary>ดูรายละเอียดออเดอร์จากฝ่ายขาย</summary><PackSalesOrderDetails order={order} /></details>
                <div style={{ display: "flex", gap: "var(--sp-4)", flexWrap: "wrap" }}><button className="primary" style={{ flex: "1 1 220px" }} onClick={() => openWorkModal(order, "pack")}>รับงาน / ยืนยันการแพ็ค</button><button className="secondary danger" onClick={() => archivePackOrder(order)}>นำออกจากคิว</button></div>
              </article>)}
              {!(displayTab === "pack-outstation" ? salesOutstationPackOrders : packWorkOrders).length && <p className="muted">ยังไม่มีออเดอร์ในขั้นตอนนี้</p>}
            </div>
            {displayTab === "pack-work" && <section aria-label="คิวคนขับ" style={{ marginTop: "var(--sp-6)", display: "grid", gap: "var(--sp-4)", background: "var(--c-brand-bg)", border: "1px solid var(--c-brand-border)", borderLeft: "5px solid var(--c-brand)", borderRadius: "10px", padding: "var(--sp-5)" }}><div className="panel-head" style={{ margin: 0 }}><h3 style={{ margin: 0, color: "var(--c-brand-dark)" }}><Car size={16} className="i-inline" aria-hidden="true" /> คิวคนขับแล้ว</h3><span>{packDriverQueueOrders.length} งาน</span></div>{packDriverQueueOrders.length > 0 ? <div style={{ display: "grid", gap: "var(--sp-3)", maxHeight: "360px", overflowY: "auto", paddingRight: "var(--sp-2)" }}>{packDriverQueueOrders.map(order => <article key={order.id} style={{ background: "var(--c-surface)", border: "1px solid var(--c-brand-border)", borderRadius: "7px", padding: "var(--sp-4)", display: "grid", gap: "var(--sp-2)" }}><div style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-4)", flexWrap: "wrap" }}><div><b>{order.id} · {order.customerName || "-"}</b><div className="muted">{[order.zone, order.address].filter(Boolean).join(" · ") || "-"}</div></div><span className="status-chip" style={{ color: "var(--c-brand-dark)", background: "var(--c-brand-bg-strong)" }}>รอคนขับรับ</span></div><small className="muted">ห้องแพ็ค: {WORKFLOW_STATUS_META[order.packStatus]?.label || order.packStatus || "-"} · สถานะส่ง: {order.status || "-"} · เข้าคิว {formatThaiDateTime(order.queuedAt || order.updatedAt || order.createdAt)}</small></article>)}</div> : <p className="muted" style={{ margin: 0 }}>ยังไม่มีออเดอร์ที่เข้าคิวคนขับ</p>}</section>}
            {displayTab === "pack-outstation" && (
              <details className="prep-order-details" style={{ marginTop: "var(--sp-6)" }}>
                <summary>สถานะส่งมอบขนส่ง ({salesOutstationHistory.length})</summary>
                <div style={{ display: "grid", gap: "var(--sp-4)", marginTop: "var(--sp-5)" }}>
                  {salesOutstationHistory.map(order => <article key={order.id} className="role-order-card"><div style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-5)", flexWrap: "wrap" }}><div><b>{order.id} · {order.customerName}</b><div className="muted">สแกน {order.outstationDispatchScannedCount || 0}/{order.outstationDispatchBoxTotal || order.boxes || 1} กล่อง · {order.shippingCarrier || "-"}</div></div><span className="status-chip" style={order.queueStatus === "completed" ? { color: "var(--c-brand-dark)", background: "var(--c-brand-bg-strong)" } : undefined}>{order.queueStatus === "completed" ? "ส่งสำเร็จ · ส่งมอบขนส่งครบ" : "พร้อมส่งขนส่ง"}</span></div></article>)}
                  {!salesOutstationHistory.length && <p className="muted">ยังไม่มีออเดอร์ที่พร้อมส่งหรือส่งมอบขนส่งแล้ว</p>}
                </div>
              </details>
            )}
          </section>
        )}

        {showStoreReportConfirm && (
          <div style={{ position: "fixed", inset: 0, background: "var(--c-overlay)", zIndex: 1500, display: "grid", placeItems: "center", padding: "var(--sp-7)" }}>
            <section className="panel" style={{ width: "min(460px, 100%)" }}>
              <div className="panel-head"><h2>ยืนยันบันทึกรายงาน</h2><span>สโตร์</span></div>
              <p>รายการที่ยังไม่ยืนยันทั้งหมดจะถูกปิดสถานะและบันทึกวันเวลายืนยัน</p>
              <p className="muted">รวม {storeReportConfirmIds.length} รายการของวันที่เลือก</p>
              <label className="field-label">ชื่อผู้ตรวจสโตร์ *</label><select value={reportStoreCheckerName} onChange={(event) => setReportStoreCheckerName(event.target.value)}><option value="">-- เลือกชื่อผู้ตรวจ --</option>{[...new Set([...storeStaffNames, reportStoreCheckerName].filter(Boolean))].map((name) => <option key={name} value={name}>{name}</option>)}</select>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--sp-4)" }}><button className="secondary" onClick={() => setShowStoreReportConfirm(false)}>กลับไปแก้ไข</button><button className="primary" disabled={!reportStoreCheckerName.trim()} onClick={confirmStoreReports}>ยืนยันบันทึก</button></div>
            </section>
          </div>
        )}

        {workModal && (
          <div style={{ position: "fixed", inset: 0, background: "var(--c-overlay)", zIndex: 1500, display: "grid", placeItems: "center", padding: "var(--sp-7)" }}>
            <section className="panel" style={{ width: "min(620px, 100%)", maxHeight: "90vh", overflowY: "auto" }}>
              <div className="panel-head"><h2>{workModal.role === "store" ? "รับงานสโตร์" : "รับงานห้องแพ็ค"}</h2><span>{workModal.order.id}</span></div>
              <div style={{ display: "grid", gap: "var(--sp-5)" }}>
                <div className="muted">{workModal.order.customerName} · {workModal.order.zone}</div>
                <SalesNoteAlert order={workModal.order} />
                <details className="prep-order-details"><summary>ดูรายละเอียดลูกค้าและออเดอร์</summary><PackSalesOrderDetails order={workModal.order} /></details>
                <div><b>เลขที่ใบสั่งจอง:</b> {formatOrderBookingNumbers(workModal.order) || "ยังไม่ระบุ · เพิ่มได้จากการ์ดออเดอร์เชียงใหม่"}</div>
                {workModal.role === "pack" && workModal.order.storeWorkDetails?.detail && <div style={{ background: "var(--c-info-bg)", padding: "var(--sp-4)", borderRadius: "6px", fontSize: "12px" }}><b>รายละเอียดจากสโตร์:</b> {workModal.order.storeWorkDetails.detail}</div>}
                {workModal.takeOverStoreCheck && <div style={{ background: "var(--c-warn-bg-strong)", border: "1px solid var(--c-warn-border)", color: "var(--c-warn-deep)", borderRadius: "8px", padding: "var(--sp-4)", fontSize: "12px", fontWeight: 700 }}>สโตร์ยังไม่ได้ส่งออเดอร์เข้าห้องแพ็ค · การยืนยันครั้งนี้จะบันทึกว่าห้องแพ็คตรวจแทนสโตร์ และถ้าตรวจครบจะเข้าคิวคนขับทันที</div>}
                <label className="field-label">ชื่อผู้ตรวจสินค้า *</label><select value={workForm.checkerName} onChange={e => setWorkForm(p => ({ ...p, checkerName: e.target.value }))}><option value="">-- เลือกชื่อผู้ตรวจ --</option>{[...new Set([...(workModal.role === "store" ? storeStaffNames : checkerLists.pack || []), workForm.checkerName].filter(Boolean))].map(name => <option key={name} value={name}>{name}</option>)}</select>
                {workModal.role === "pack" ? <details style={{ border: "1px solid var(--c-line)", borderRadius: "8px", padding: "var(--sp-4) var(--sp-5)", background: "var(--c-surface-subtle)" }}><summary style={{ cursor: "pointer", fontWeight: 700 }}>จัดการรายชื่อผู้ตรวจ</summary><div style={{ display: "grid", gap: "var(--sp-4)", marginTop: "var(--sp-5)" }}><div style={{ display: "flex", gap: "var(--sp-3)", flexWrap: "wrap" }}>{(checkerLists.pack || []).map(name => <span key={name} className="status-chip" style={{ display: "inline-flex", gap: "var(--sp-2)", alignItems: "center" }}>{name}<button type="button" aria-label={`แก้ไข ${name}`} style={{ border: 0, background: "transparent", cursor: "pointer", padding: 0 }} onClick={() => { const next = prompt("แก้ไขชื่อผู้ตรวจ", name); if (next?.trim()) saveCheckerList("pack", (checkerLists.pack || []).map(item => item === name ? next.trim() : item)); }}><Pencil size={15} className="i-inline" aria-hidden="true" /> </button><button type="button" aria-label={`ลบ ${name}`} style={{ border: 0, background: "transparent", cursor: "pointer", padding: 0, color: "var(--c-danger-dark)" }} onClick={() => { if (confirm(`ลบชื่อ “${name}” หรือไม่?`)) saveCheckerList("pack", (checkerLists.pack || []).filter(item => item !== name)); }}>×</button></span>)}</div><div style={{ display: "flex", gap: "var(--sp-4)" }}><input value={newCheckerName} onChange={e => setNewCheckerName(e.target.value)} onKeyDown={e => { if (e.key === "Enter") { e.preventDefault(); const name = newCheckerName.trim(); if (name) { saveCheckerList("pack", [...(checkerLists.pack || []), name]); setNewCheckerName(""); } } }} placeholder="เพิ่มชื่อผู้ตรวจ" /><button type="button" className="secondary" onClick={() => { const name = newCheckerName.trim(); if (!name) return; saveCheckerList("pack", [...(checkerLists.pack || []), name]); setNewCheckerName(""); }}>+ เพิ่ม</button></div></div></details> : <p className="muted">รายชื่อผู้ตรวจสโตร์มาจาก ตั้งค่าสโตร์ &gt; พนักงานสโตร์</p>}
                <label style={{ display: "flex", gap: "var(--sp-4)", alignItems: "center", background: "var(--c-surface-subtle)", border: "1px solid var(--c-line-strong)", borderRadius: "8px", padding: "var(--sp-5)", fontWeight: 700 }}><input type="checkbox" checked={workForm.checklist.verified} onChange={e => setWorkForm(p => ({ ...p, checklist: { verified: e.target.checked } }))} />ตรวจสอบออเดอร์แล้ว</label>
                <label className="field-label">ผลตรวจสินค้า *</label><select value={workForm.checkResult} onChange={e => setWorkForm(p => ({ ...p, checkResult: e.target.value, missingNote: ["partial", "returned"].includes(e.target.value) ? p.missingNote : "" }))}><option value="complete">ครบ</option><option value="partial">ไม่ครบ / รอสินค้า</option>{workModal.role === "pack" && !skipsStoreCheck(workModal.order) && <option value="returned">ของผิด — ส่งกลับสโตร์ตรวจสอบ</option>}</select>
                <label className="field-label">รายละเอียด</label><textarea value={workForm.detail} onChange={e => setWorkForm(p => ({ ...p, detail: e.target.value }))} placeholder="รายละเอียดสินค้า/การจัดเตรียม" rows={3} />
                {["partial", "returned"].includes(workForm.checkResult) && <><label className="field-label">{workForm.checkResult === "returned" ? "รายการผิด / เหตุผลส่งกลับสโตร์ *" : "ของไม่ครบ / รอของ *"}</label><textarea value={workForm.missingNote} onChange={e => setWorkForm(p => ({ ...p, missingNote: e.target.value }))} placeholder={workForm.checkResult === "returned" ? "ระบุของผิดและเหตุผลเพื่อส่งกลับสโตร์" : "ระบุรายการและเหตุผล"} rows={2} /></>}
                {workModal.role === "store" && <div style={{ background: "var(--c-info-bg)", border: "1px solid var(--c-info-border)", color: "var(--c-info-dark)", borderRadius: "8px", padding: "var(--sp-4)", fontSize: "12px", fontWeight: 700 }}>สโตร์: เมื่อตรวจครบแล้ว กดยืนยันออเดอร์ได้ทันที — รูปถ่ายและการส่ง LINE เป็นตัวเลือก</div>}
                {workModal.role === "pack" && workModal.order.deliveryMethod === "outstation" && <div style={{ background: "var(--c-info-bg)", border: "1px solid var(--c-info-border)", color: "var(--c-info-dark)", borderRadius: "8px", padding: "var(--sp-4)", fontSize: "12px", fontWeight: 700 }}>ออเดอร์ต่างจังหวัด: ถ้าตรวจครบแล้ว กดยืนยันออเดอร์ได้ทันที — ระบบจะอัปเดตสโตร์เป็นเสร็จและสถานะเป็นพร้อมส่งขนส่งอัตโนมัติ · รูปถ่ายและ LINE เป็นตัวเลือก</div>}
                <div style={{ display: "flex", gap: "var(--sp-4)", flexWrap: "wrap", alignItems: "center" }}>
                  <label className="secondary" style={{ cursor: "pointer" }}><Camera size={15} className="i-inline" aria-hidden="true" /> ถ่ายรูป{workModal.role === "store" || (workModal.role === "pack" && workModal.order.deliveryMethod === "outstation") ? " (ไม่บังคับ)" : ""} ({workPhotoPreviews.length}/5)<input type="file" accept="image/*" capture="environment" multiple style={{ display: "none" }} onChange={captureWorkPhoto} /></label>
                  <button type="button" className={workSharedToLine ? "secondary" : "primary"} disabled={workSubmitting} onClick={shareWorkToLine}><MessageSquare size={15} className="i-inline" aria-hidden="true" /> {workSharedToLine ? "แชร์ LINE แล้ว ✓" : "ส่ง LINE + ยืนยันอัตโนมัติ"}</button>
                  {workPhotoPreviews.length > 0 && <span className="muted">มีรูปในเครื่อง {workPhotoPreviews.length} รูป</span>}
                  {workSharedToLine && <span className="muted">แชร์ LINE แล้ว</span>}
                </div>
                {workPhotoPreviews.length > 0 && <div style={{ display: "flex", gap: "var(--sp-4)", flexWrap: "wrap" }}>{workPhotoPreviews.map((preview, index) => <div key={`${preview}-${index}`} style={{ position: "relative" }}><img src={preview} alt={`รูปที่ถ่าย ${index + 1}`} style={{ width: "92px", height: "92px", objectFit: "cover", borderRadius: "8px", border: "1px solid var(--c-line-strong)" }} /><button className="secondary" aria-label={`ลบรูปที่ ${index + 1}`} style={{ position: "absolute", top: "-7px", right: "-7px", borderRadius: "999px", minWidth: "24px", padding: "var(--sp-1) var(--sp-2)" }} onClick={() => removeWorkPhoto(index)}>×</button></div>)}</div>}
                {workSubmitError && <div role="alert" style={{ background: "var(--c-danger-bg)", border: "1px solid var(--c-danger-border)", color: "var(--c-danger-dark)", borderRadius: "8px", padding: "var(--sp-4)", fontSize: "12px", fontWeight: 700 }}>บันทึกออเดอร์ไม่สำเร็จ: {workSubmitError}</div>}
                <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--sp-4)" }}><button type="button" className="secondary" disabled={workSubmitting} onClick={() => { clearWorkPhotos(); setWorkModal(null); }}>ยกเลิก</button><button type="button" className="primary" disabled={workSubmitting} onClick={() => confirmWorkModal(false)}>{workSubmitting ? "กำลังบันทึก..." : (workModal.role === "store" || (workModal.role === "pack" && workModal.order.deliveryMethod === "outstation") ? "ยืนยันออเดอร์ได้เลย" : "ยืนยันออเดอร์")}</button></div>
              </div>
            </section>
          </div>
        )}

        {onlineReturnTarget && (
          <div className="modal-backdrop" role="presentation">
            <section className="panel modal-card" role="dialog" aria-modal="true" aria-labelledby="online-return-title">
              <div className="panel-head"><h2 id="online-return-title">{onlineReturnTarget.nextPackStatus === "wrong" ? "แจ้งสโตร์: จัดสินค้าผิด" : "ส่งงานกลับสโตร์ตรวจสอบ"}</h2><span>{onlineReturnTarget.bookingNumber || "ไม่ระบุเลขใบสั่งจอง"}</span></div>
              <label className="field-label" htmlFor="online-return-reason">{onlineReturnTarget.nextPackStatus === "wrong" ? "สินค้าที่จัดผิด และที่ถูกต้องคืออะไร *" : "ของผิด / เหตุผลที่ต้องตรวจสอบใหม่ *"}</label>
              <textarea id="online-return-reason" rows={4} value={onlineReturnReason} onChange={event => setOnlineReturnReason(event.target.value)} placeholder={onlineReturnTarget.nextPackStatus === "wrong" ? "เช่น จัด Vanilla 750ml มาแทน Caramel 750ml 1 ขวด" : "ระบุรายการที่ผิดและสิ่งที่สโตร์ต้องตรวจสอบ"} autoFocus />
              <div className="modal-actions"><button className="secondary" onClick={() => { setOnlineReturnTarget(null); setOnlineReturnReason(""); }}>ยกเลิก</button><button className="primary" disabled={!onlineReturnReason.trim()} onClick={async () => { const target = onlineReturnTarget; const reason = onlineReturnReason; setOnlineReturnTarget(null); setOnlineReturnReason(""); await updateReportPackStatus(target, target.nextPackStatus || "returned", reason); }}>{onlineReturnTarget.nextPackStatus === "wrong" ? "ยืนยันแจ้งจัดสินค้าผิด" : "ยืนยันส่งกลับสโตร์"}</button></div>
            </section>
          </div>
        )}

        {showManualDeliveryCompletion && (
          <div className="modal-backdrop" role="presentation">
            <section className="panel modal-card" role="dialog" aria-modal="true" aria-labelledby="manual-delivery-title" style={{ width: "min(760px, 100%)", maxHeight: "90vh", overflowY: "auto" }}>
              <div className="panel-head"><h2 id="manual-delivery-title"><CheckCircle2 size={16} className="i-inline" aria-hidden="true" /> จบงานแทนคนขับ</h2><button type="button" className="secondary" onClick={() => setShowManualDeliveryCompletion(false)} disabled={manualDeliverySubmitting}>ปิด</button></div>
              <p className="muted">เลือกงานและคนขับผู้ส่งจริง ระบบจะเปลี่ยนชื่อคนขับในรายงาน พร้อมบันทึกชื่อฝ่ายขาย เหตุผล และสถานะว่าไม่ได้ยืนยันโดยคนขับ</p>
              <div style={{ display: "grid", gap: "var(--sp-4)" }}>
                {manualDeliveryOrders.map((order) => {
                  const selected = manualDeliverySelectedIds.includes(order.id);
                  return (
                    <article key={order.id} style={{ display: "grid", gap: "var(--sp-3)", padding: "var(--sp-5)", border: "1px solid var(--c-line)", borderRadius: "6px", background: "var(--c-surface-subtle)" }}>
                      <label style={{ display: "flex", alignItems: "flex-start", gap: "var(--sp-3)", cursor: "pointer" }}>
                        <input type="checkbox" checked={selected} disabled={manualDeliverySubmitting} onChange={() => setManualDeliverySelectedIds((current) => current.includes(order.id) ? current.filter((id) => id !== order.id) : [...current, order.id])} />
                        <span><b>{order.id} · {order.customerName || "ไม่ระบุลูกค้า"}</b><small className="muted" style={{ display: "block" }}>{order.zone || order.address || "-"} · สถานะ {order.status}</small></span>
                      </label>
                      <label style={{ display: "grid", gap: "var(--sp-2)" }}><span>คนขับผู้ส่งจริง *</span><select value={manualDeliveryDriverIds[order.id] || ""} disabled={!selected || manualDeliverySubmitting || !driverAssessmentRoster.length} onChange={(event) => setManualDeliveryDriverIds((current) => ({ ...current, [order.id]: event.target.value }))}><option value="">-- เลือกคนขับ --</option>{driverAssessmentRoster.map((driver) => <option key={driver.id} value={driver.id}>{driver.name || driver.id}</option>)}</select>{order.driverName && <small className="muted">ผู้รับงานเดิม: {order.driverName}</small>}</label>
                    </article>
                  );
                })}
              </div>
              {!driverAssessmentRoster.length && <p className="muted">กำลังโหลดรายชื่อคนขับ...</p>}
              <label className="field-label" htmlFor="manual-delivery-reason">เหตุผลที่ปิดแทนคนขับ *</label>
              <textarea id="manual-delivery-reason" rows={3} value={manualDeliveryReason} onChange={(event) => setManualDeliveryReason(event.target.value)} disabled={manualDeliverySubmitting} placeholder="เช่น ยืนยันกับคนขับแล้วว่าส่งถึงลูกค้า / คนขับลืมกดยืนยัน" />
              <div className="modal-actions"><button type="button" className="secondary" onClick={() => setShowManualDeliveryCompletion(false)} disabled={manualDeliverySubmitting}>ยกเลิก</button><button type="button" className="primary" onClick={submitManualDeliveryCompletion} disabled={manualDeliverySubmitting || !driverAssessmentRoster.length || !selectedManualDeliveryOrders.length || manualDeliveryReason.trim().length < 5}>{manualDeliverySubmitting ? "กำลังบันทึก..." : `ยืนยันจบงาน (${selectedManualDeliveryOrders.length})`}</button></div>
            </section>
          </div>
        )}

        {chiangmaiHistoryOrder && (
          <div style={{ position: "fixed", inset: 0, background: "var(--c-overlay)", zIndex: 1500, display: "grid", placeItems: "center", padding: "var(--sp-7)" }}>
            <section className="panel" style={{ width: "min(820px, 100%)", maxHeight: "90vh", overflowY: "auto" }}>
              <div className="panel-head"><h2>ประวัติออเดอร์เชียงใหม่/ใกล้เคียง</h2><button className="secondary" onClick={() => setChiangmaiHistoryOrder(null)}>ปิด</button></div>
              <PackSalesOrderDetails order={chiangmaiHistoryOrder} />
              <div style={{ display: "grid", gap: "var(--sp-3)", marginTop: "var(--sp-5)" }}><div><b>สถานะล่าสุด:</b> {chiangmaiHistoryOrder.status || "-"}</div><div><b>สโตร์:</b> {storeStatusLabel(chiangmaiHistoryOrder)} · <b>ห้องแพ็ค:</b> {WORKFLOW_STATUS_META[chiangmaiHistoryOrder.packStatus]?.label || chiangmaiHistoryOrder.packStatus || "-"}</div>{chiangmaiHistoryOrder.missingItems?.length > 0 && <div style={{ background: "var(--c-warn-bg-strong)", padding: "var(--sp-4)", borderRadius: "6px" }}><b>รอสินค้า/ของไม่ครบ:</b> {chiangmaiHistoryOrder.missingItems.join(", ")}</div>}</div>
              <div style={{ display: "flex", gap: "var(--sp-4)", flexWrap: "wrap", marginTop: "var(--sp-6)", padding: "var(--sp-5)", borderRadius: "8px", background: "var(--c-surface-subtle)", border: "1px solid var(--c-line-strong)" }}>
                {auth.role === "store" && chiangmaiHistoryOrder.storeStatus === "returned" && <button className="primary" onClick={() => { const order = chiangmaiHistoryOrder; setChiangmaiHistoryOrder(null); openWorkModal(order, "store"); }}><Wrench size={15} className="i-inline" aria-hidden="true" /> สโตร์แก้ไขและยืนยัน</button>}
                {chiangmaiHistoryOrder.storeStatus === "returned" && <span className="muted" style={{ alignSelf: "center" }}>งานนี้ส่งกลับให้สโตร์ตรวจสอบแล้ว · แก้ไขเสร็จให้ยืนยันเพื่อส่งห้องแพ็คตรวจซ้ำ</span>}
              </div>
              <h3 style={{ marginTop: "var(--sp-7)" }}>Timeline การดำเนินงาน</h3><div style={{ display: "grid", gap: "var(--sp-4)" }}>{getOrderTimeline(chiangmaiHistoryOrder).map(item => <article key={item.id} style={{ borderLeft: "3px solid var(--c-info)", padding: "var(--sp-3) var(--sp-5)", background: "var(--c-surface-subtle)" }}><b>{item.title}</b><div className="muted">{item.at || "-"}</div>{item.checkerName && <div><b>ผู้ตรวจ:</b> {item.checkerName}</div>}{item.operatorName && <div><b>ผู้ดำเนินการ:</b> {item.operatorName}</div>}{item.performedBy && <div className="muted">บันทึกโดยบัญชี: {item.performedBy}</div>}{item.note && <div>{item.note}</div>}</article>)}{!getOrderTimeline(chiangmaiHistoryOrder).length && <p className="muted">ออเดอร์เก่ายังไม่มี Timeline ที่ระบบบันทึกไว้</p>}</div>
            </section>
          </div>
        )}

        {storeReportDetail && (
          <div style={{ position: "fixed", inset: 0, background: "var(--c-overlay)", zIndex: 1500, display: "grid", placeItems: "center", padding: "var(--sp-7)" }}>
            <section className="panel" style={{ width: "min(760px, 100%)", maxHeight: "90vh", overflowY: "auto" }}>
              <div className="panel-head"><h2>รายละเอียดรายงาน</h2><button className="secondary" onClick={() => setStoreReportDetail(null)}>ปิด</button></div>
              <div style={{ display: "grid", gap: "var(--sp-3)" }}><b>{storeReportDetail.bookingNumber || "ไม่มีเลขใบสั่งจอง"}</b>{storeReportDetail.linkedOrder && <div style={{ background: "var(--c-info-bg)", border: "1px solid var(--c-info-border)", borderRadius: "7px", padding: "var(--sp-4)" }}><b>เชื่อมกับออเดอร์ฝ่ายขาย</b><div>{storeReportDetail.linkedOrder.id} · {storeReportDetail.linkedOrder.customerName || "ไม่ระบุลูกค้า"}</div><small>{[storeReportDetail.linkedOrder.zone, storeReportDetail.linkedOrder.address].filter(Boolean).join(" · ")}</small></div>}<div>{storeReportDetail.detail || "-"}</div>{storeReportDetail.note && <div className="muted">หมายเหตุ: {storeReportDetail.note}</div>}<div className="muted">สร้างโดย {storeReportDetail.createdBy || "-"} · {storeReportDetail.createdAt || "-"}</div>{storeReportDetail.confirmedAt && <div className="muted">ยืนยัน: {storeReportDetail.confirmedAt} · ผู้ตรวจสโตร์: {storeReportDetail.storeCheckerName || "ไม่มีข้อมูล"} · บันทึกโดย: {storeReportDetail.confirmedBy || "-"}</div>}{storeReportDetail.packUpdatedAt && <div className="muted">ตรวจห้องแพ็ค: {storeReportDetail.packUpdatedAt} · ผู้ตรวจ: {storeReportDetail.packCheckerName || "ไม่มีข้อมูล"} · บันทึกโดย: {storeReportDetail.packUpdatedBy || "-"}</div>}{storeReportDetail.deletedAt && <div style={{ color: "var(--c-danger-deep)" }}>ลบเมื่อ {storeReportDetail.deletedAt} · เหตุผล: {storeReportDetail.deleteReason || "-"}</div>}</div>
              <h3 style={{ marginTop: "var(--sp-7)" }}>ประวัติการตรวจสอบ</h3><div style={{ display: "grid", gap: "var(--sp-4)" }}>{(storeReportDetail.history || []).map(log => <article key={log.id} style={{ borderLeft: "3px solid var(--c-info)", padding: "var(--sp-3) var(--sp-5)", background: "var(--c-surface-subtle)" }}><b>{reportHistoryLabel(log.event)}</b><div className="muted">{log.at || "-"}</div><div><b>ผู้ตรวจ:</b> {log.checkerName || log.after?.packCheckerName || log.after?.storeCheckerName || "ไม่มีข้อมูลชื่อผู้ตรวจ"}</div><div className="muted">บันทึกโดยบัญชี: {log.by || "-"}</div>{log.reason && <div>เหตุผล: {log.reason}</div>}</article>)}{!(storeReportDetail.history || []).length && <p className="muted">รายการเก่าอาจยังไม่มี log ก่อนเริ่มใช้ระบบนี้</p>}</div>
            </section>
          </div>
        )}

        {reportModal && (
          <div style={{ position: "fixed", inset: 0, background: "var(--c-overlay)", zIndex: 1500, display: "grid", placeItems: "center", padding: "var(--sp-7)" }}>
            <section className="panel" style={{ width: "min(850px, 100%)", maxHeight: "90vh", overflowY: "auto" }}>
              <div className="panel-head"><h2>บันทึกรายงาน{reportModal === "outstation" ? "ต่างจังหวัด" : "ออนไลน์"}</h2><span>{reportModal === "online" ? "ส่งต่อห้องแพ็ค · ไม่ขึ้น Sheet" : "บันทึกประวัติสโตร์ · ไม่ขึ้น Sheet"}</span></div>
              <div style={{ display: "grid", gap: "var(--sp-5)" }}>{reportRows.map((row, index) => <div key={index} style={{ border: "1px solid var(--c-line)", padding: "var(--sp-5)", borderRadius: "8px", display: "grid", gap: "var(--sp-4)" }}><b>รายการ {index + 1}</b><BookingNumberInput kind={reportModal === "online" ? "online" : "booking"} value={row.bookingNumber} onChange={bookingNumber => setReportRows(rows => rows.map((item, i) => i === index ? { ...item, bookingNumber } : item))} /><textarea value={row.detail} onChange={e => setReportRows(rows => rows.map((item, i) => i === index ? { ...item, detail: e.target.value } : item))} placeholder="รายละเอียด" rows={2} /><textarea value={row.note} onChange={e => setReportRows(rows => rows.map((item, i) => i === index ? { ...item, note: e.target.value } : item))} placeholder="หมายเหตุ/ของไม่ครบ/รอของ" rows={2} /><select value={row.status} onChange={e => setReportRows(rows => rows.map((item, i) => i === index ? { ...item, status: e.target.value } : item))}><option value="saved">ครบ</option><option value="waiting">รอของ</option><option value="partial">ของไม่ครบ</option></select>{reportRows.length > 1 && <button className="secondary" onClick={() => setReportRows(rows => rows.filter((_, i) => i !== index))}>ลบรายการนี้</button>}</div>)}</div>
              <div style={{ display: "flex", gap: "var(--sp-4)", flexWrap: "wrap", alignItems: "center", marginTop: "var(--sp-6)" }}><label className="secondary" style={{ cursor: "pointer" }}><Camera size={15} className="i-inline" aria-hidden="true" /> ถ่ายรูป (ไม่บังคับ)<input type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={captureReportPhoto} /></label><button className="secondary" onClick={shareReportToLine}><MessageSquare size={15} className="i-inline" aria-hidden="true" /> ส่ง LINE (ไม่บังคับ)</button>{reportPhotoPreview && <span className="muted">มีรูปในเครื่องแล้ว</span>}</div>
              {reportPhotoPreview && <img src={reportPhotoPreview} alt="รูปประกอบรายงาน" style={{ maxWidth: "100%", maxHeight: "220px", objectFit: "contain", borderRadius: "8px", marginTop: "var(--sp-4)" }} />}
              <div style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-4)", marginTop: "var(--sp-6)", flexWrap: "wrap" }}><button className="secondary" onClick={() => setReportRows(rows => [...rows, { bookingNumber: "", detail: "", note: "", status: "saved" }])}>+ เพิ่มรายการ</button><div style={{ display: "flex", gap: "var(--sp-4)" }}><button className="secondary" onClick={() => setReportModal(null)}>ยกเลิก</button><button className="primary" onClick={saveStoreReports}>บันทึกทั้งหมด</button></div></div>
            </section>
          </div>
        )}

        {editingStoreReport && (
          <div style={{ position: "fixed", inset: 0, background: "var(--c-overlay)", zIndex: 1500, display: "grid", placeItems: "center", padding: "var(--sp-7)" }}>
            <section className="panel" style={{ width: "min(620px, 100%)" }}>
              <div className="panel-head"><h2>แก้ไขรายการรายงาน</h2><span>{editingStoreReport.type === "booking" ? "ใบสั่งจอง" : "ใบขายออนไลน์"}</span></div>
              <div style={{ display: "grid", gap: "var(--sp-5)" }}><BookingNumberInput kind={editingStoreReport.type === "online" ? "online" : "booking"} value={editingStoreReport.bookingNumber || ""} onChange={bookingNumber => setEditingStoreReport(item => ({ ...item, bookingNumber }))} /><textarea rows={3} value={editingStoreReport.detail || ""} onChange={e => setEditingStoreReport(item => ({ ...item, detail: e.target.value }))} placeholder="รายละเอียด" /><textarea rows={3} value={editingStoreReport.note || ""} onChange={e => setEditingStoreReport(item => ({ ...item, note: e.target.value }))} placeholder="หมายเหตุ/ของไม่ครบ/รอของ" /><select value={editingStoreReport.status || "draft"} onChange={e => setEditingStoreReport(item => ({ ...item, status: e.target.value }))}><option value="draft">ครบ</option><option value="saved">ครบ · ยืนยันแล้ว</option><option value="waiting">รอของ</option><option value="partial">ของไม่ครบ</option></select>{editingStoreReport.confirmedAt && <textarea rows={2} value={editingStoreReport.reason || ""} onChange={e => setEditingStoreReport(item => ({ ...item, reason: e.target.value }))} placeholder="เหตุผลการแก้ไข (บังคับ เพราะยืนยันแล้ว)" />}<div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--sp-4)" }}><button className="secondary" onClick={() => setEditingStoreReport(null)}>ยกเลิก</button><button className="primary" onClick={saveEditedStoreReport}>บันทึกการแก้ไข</button></div></div>
            </section>
          </div>
        )}

      </section>
    </main>

    <button
      className="primary"
      onClick={() => setChatOpen(true)}
      style={{
        position: "fixed",
        right: "16px",
        bottom: "calc(88px + env(safe-area-inset-bottom))",
        width: "52px",
        height: "52px",
        borderRadius: "999px",
        display: "grid",
        placeItems: "center",
        zIndex: 1200,
        background: unreadChatCount > 0 && !chatOpen ? "linear-gradient(135deg, var(--c-accent), var(--c-danger))" : "linear-gradient(135deg, var(--c-accent-light), var(--c-accent-dark))",
        border: "2px solid var(--c-accent-bg)",
        boxShadow: unreadChatCount > 0 && !chatOpen ? "0 0 0 5px rgba(249, 115, 22, 0.24), 0 10px 22px rgba(220, 38, 38, 0.42)" : "0 7px 16px rgba(234, 88, 12, 0.34)",
        transform: unreadChatCount > 0 && !chatOpen ? "scale(1.08)" : "scale(1)",
        transition: "transform .18s ease, box-shadow .18s ease"
      }}
      title="แชท"
    >
      <span style={{ position: "relative", display: "inline-block" }}>
        💬
        {unreadChatCount > 0 && !chatOpen && (
          <span style={{
            position: "absolute",
            top: "-8px",
            right: "-10px",
            minWidth: "18px",
            height: "18px",
            padding: "0 var(--sp-2)",
            borderRadius: "999px",
            background: "var(--c-danger)",
            color: "white",
            fontSize: "11px",
            fontWeight: 900,
            display: "grid",
            placeItems: "center",
            border: "2px solid var(--c-surface)",
            lineHeight: 1
          }}>
            {unreadChatCount > 99 ? "99+" : unreadChatCount}
          </span>
        )}
      </span>
    </button>

    {chatOpen && (
      <div style={{ position: "fixed", inset: 0, background: "var(--c-overlay-soft)", zIndex: 1300, display: "grid", placeItems: "end center", padding: "var(--sp-7)" }}>
        <div style={{ width: "min(520px, 100%)", background: "white", borderRadius: "12px", boxShadow: "0 12px 30px var(--c-overlay-soft)", overflow: "hidden" }}>
          <div style={{ padding: "var(--sp-6) var(--sp-6)", borderBottom: "1px solid var(--c-line)", display: "flex", justifyContent: "space-between", alignItems: "center", gap: "var(--sp-5)" }}>
            <b><MessageSquare size={15} className="i-inline" aria-hidden="true" /> แชททีม</b>
            <button className="secondary" onClick={() => { markChatReadUpToLatest(); setChatOpen(false); }} style={{ padding: "var(--sp-3) var(--sp-5)", fontSize: "12px" }}>ปิด</button>
          </div>
          {chatOpen && typingUsers.filter(u => u.phone !== state.auth?.phone).length > 0 && (
            <div style={{ padding: "var(--sp-4) var(--sp-6)", borderBottom: "1px solid var(--c-line)", background: "var(--c-brand-bg)", color: "var(--c-brand-cyan)", fontSize: "12px" }}>
              ✍️ กำลังพิมพ์: {typingUsers.filter(u => u.phone !== state.auth?.phone).map(u => u.name || u.phone || "ไม่ระบุ").join(", ")}
            </div>
          )}
          <div ref={chatListRef} style={{ padding: "var(--sp-6) var(--sp-6)", maxHeight: "280px", overflowY: "auto", background: "var(--c-surface-subtle)", display: "grid", gap: "var(--sp-4)" }}>
            {chatMessages.length === 0 ? (
              <p className="muted" style={{ margin: 0 }}>ยังไม่มีข้อความ</p>
            ) : (
              chatMessages.map(m => {
                const t = parseChatTime(m.createdAt);
                const timeText = t ? t.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" }) : "";
                const isEmergency = m.type === "emergency";
                return (
                <div key={m.id} style={{ background: isEmergency ? "var(--c-danger-bg)" : "white", border: `1px solid ${isEmergency ? "var(--c-danger-border)" : "var(--c-line)"}`, borderRadius: "10px", padding: "var(--sp-5)" }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: "var(--sp-5)" }}>
                    <b style={{ fontSize: "12px", color: isEmergency ? "var(--c-danger-deep)" : "var(--c-text)" }}>
                      {isEmergency ? "🚨 " : ""}{m.sender_name || "ไม่ระบุ"} {m.sender_role ? `(${m.sender_role})` : ""}
                    </b>
                    <small style={{ color: "var(--c-text-muted)" }}>{timeText}</small>
                  </div>
                  <div style={{ fontSize: "13px", whiteSpace: "pre-wrap" }}>{m.message}</div>
                  {m.sender_phone && <a href={`tel:${m.sender_phone}`} style={{ fontSize: "12px", color: "var(--c-info)", textDecoration: "none" }}><Phone size={15} className="i-inline" aria-hidden="true" /> {m.sender_phone}</a>}
                </div>
              );
              })
            )}
          </div>
          <div style={{ padding: "var(--sp-6) var(--sp-6)", borderTop: "1px solid var(--c-line)", display: "flex", gap: "var(--sp-4)" }}>
            <input
              value={chatText}
              onChange={e => {
                const v = e.target.value;
                setChatText(v);
                if (typingDebounceRef.current) clearTimeout(typingDebounceRef.current);
                updateTyping(Boolean(String(v || "").trim()));
                typingDebounceRef.current = setTimeout(() => {
                  updateTyping(Boolean(String(v || "").trim()));
                }, 1200);
              }}
              onBlur={() => updateTyping(false)}
              placeholder="พิมพ์ข้อความ..."
              style={{ flex: 1, padding: "var(--sp-5)", border: "1px solid var(--c-line-strong)", borderRadius: "10px" }}
            />
            <button className="secondary" onClick={sendEmergency} style={{ padding: "var(--sp-5) var(--sp-6)", background: "var(--c-danger-bg-strong)", borderColor: "var(--c-danger-border)", color: "var(--c-danger-deep)", fontWeight: 900 }} title="ขอความช่วยเหลือฉุกเฉิน">
              🚨
            </button>
            <button className="primary" onClick={sendChat} style={{ padding: "var(--sp-5) var(--sp-6)" }}>ส่ง</button>
          </div>
        </div>
      </div>
    )}

    {showOrderConfirm && pendingOrder && !storeUrgentOpen && (
      <div style={{
        position: "fixed",
        inset: 0,
        background: "var(--c-overlay)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        zIndex: 1000
      }}>
        <div style={{
          background: "white",
          padding: "var(--sp-9)",
          borderRadius: "8px",
          boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
          maxWidth: "500px",
          width: "90%",
          maxHeight: "90vh",
          overflowY: "auto"
        }}>
          <h2 style={{ marginTop: 0, color: "var(--c-text-heading)" }}><Package size={15} className="i-inline" aria-hidden="true" /> ยืนยันส่งออเดอร์</h2>
          {orderConfirmError && <div role="alert" style={{ background: "var(--c-danger-bg)", border: "2px solid var(--c-danger)", borderLeftWidth: "6px", color: "var(--c-danger-deep)", borderRadius: "10px", padding: "var(--sp-5)", marginBottom: "var(--sp-6)", display: "grid", gap: "var(--sp-2)" }}><b><XCircle size={15} className="i-inline" aria-hidden="true" /> ยังบันทึกออเดอร์ไม่ได้</b><span style={{ fontSize: "13px" }}>{orderConfirmError}</span><small>ตรวจสอบข้อมูลด้านล่าง แล้วกดยืนยันอีกครั้งได้ทันที</small></div>}
          {!getOrderBookingNumbers(pendingOrder).length && <div role="alert" style={{ background: "var(--c-danger-bg)", border: "2px solid var(--c-danger)", borderLeftWidth: "6px", color: "var(--c-danger-deep)", borderRadius: "10px", padding: "var(--sp-5)", marginBottom: "var(--sp-6)", display: "grid", gap: "var(--sp-2)" }}><b><AlertTriangle size={15} className="i-inline" aria-hidden="true" /> ออเดอร์นี้ยังไม่มีเลขใบสั่งจอง</b><span style={{ fontSize: "13px" }}>ส่งเข้าห้องแพ็คหรือคิวคนขับได้ตามปกติ แต่ต้องติดตามด้วยเลขออเดอร์ และเพิ่มเลขใบสั่งจองภายหลังเมื่อได้รับเอกสาร</span></div>}
          <div style={{ display: "grid", gap: "var(--sp-5)", marginBottom: "var(--sp-6)" }}>
            <label style={{ display: "grid", gap: "var(--sp-3)" }}><b>เส้นทางตรวจสอบสินค้า</b><select value={pendingOrder.workflowType} style={pendingOrder.workflowType === "direct_driver" ? { border: "2px solid var(--c-danger)", background: "var(--c-danger-bg)", color: "var(--c-danger-deep)", fontWeight: 800 } : undefined} onChange={e => setPendingOrder(order => ({ ...order, workflowType: e.target.value }))}><option value="direct_pack">{pendingOrder.deliveryMethod === "outstation" ? "ส่งตรงห้องแพ็ค" : "ส่งเข้าห้องแพ็คโดยตรง"}</option>{pendingOrder.deliveryMethod === "company_driver" && <option value="direct_driver">🚨 ส่งตรงคนขับทันที (เร่งด่วน)</option>}</select></label>
            <label style={{ display: "grid", gap: "var(--sp-3)" }}><b>รูปแบบจัดส่ง</b><select value={pendingOrder.deliveryMethod} onChange={e => { const deliveryMethod = e.target.value; setPendingOrder(order => ({ ...order, deliveryMethod, workflowType: deliveryMethod === "outstation" ? "direct_pack" : deliveryMethod !== "company_driver" && order.workflowType === "direct_driver" ? "direct_pack" : order.workflowType, shippingCarrier: deliveryMethod === "outstation" ? order.shippingCarrier : "", shippingCarrierOther: deliveryMethod === "outstation" ? order.shippingCarrierOther : "", chiangmaiRoundCode: deliveryMethod === "company_driver" ? order.chiangmaiRoundCode : "" })); }}><option value="company_driver">คนขับบริษัท</option><option value="outstation">ต่างจังหวัด</option></select></label>
            {pendingOrder.deliveryMethod === "company_driver" && pendingOrder.workflowType !== "direct_driver" && <label style={{ display: "grid", gap: "var(--sp-3)" }}><b>รอบจัดส่งเชียงใหม่ (ไม่บังคับ)</b><select value={pendingOrder.chiangmaiRoundCode || ""} onChange={e => setPendingOrder(order => ({ ...order, chiangmaiRoundCode: e.target.value }))}><option value="">ไม่กำหนดรอบ · ออเดอร์ปกติ</option><option value="tuesday">รอบวันอังคาร · {resolveNextRoundDate(toServiceDateKey(pendingOrder.createdAt), "tuesday")}</option><option value="wednesday">รอบวันพุธ · {resolveNextRoundDate(toServiceDateKey(pendingOrder.createdAt), "wednesday")}</option><option value="friday">รอบวันศุกร์ · {resolveNextRoundDate(toServiceDateKey(pendingOrder.createdAt), "friday")}</option></select><small className="muted">หากไม่เลือกรอบ ออเดอร์จะทำงานแบบออเดอร์เชียงใหม่ปกติและส่งเข้าห้องแพ็ค</small></label>}
            {pendingOrder.workflowType === "direct_driver" && pendingOrder.deliveryMethod === "company_driver" && <div style={{ background: "var(--c-danger-bg-strong)", border: "2px solid var(--c-danger)", color: "var(--c-danger-deep)", borderRadius: "10px", padding: "var(--sp-6)", fontWeight: 800 }}><div style={{ fontSize: "15px" }}><Siren size={15} className="i-inline" aria-hidden="true" /> ออเดอร์เร่งด่วน · ส่งตรงเข้าคิวคนขับ</div><small style={{ display: "block", marginTop: "var(--sp-2)" }}>ออเดอร์นี้จะข้ามสโตร์และห้องแพ็ค และแจ้งเตือนคนขับทันทีหลังยืนยัน</small></div>}
            {pendingOrder.deliveryMethod === "outstation" && <label style={{ display: "grid", gap: "var(--sp-3)" }}><b>บริษัทขนส่ง *</b><select value={pendingOrder.shippingCarrier || ""} onChange={e => setPendingOrder(order => ({ ...order, shippingCarrier: e.target.value, shippingCarrierOther: e.target.value === "อื่นๆ" ? order.shippingCarrierOther : "" }))}><option value="">-- เลือกบริษัทขนส่ง --</option>{["Kerry", "Flash", "Nim Express", "NTC", "เมล์เขียว", "นครชัยทัวร์", "นครชัยแอร์", "เปรมประชา", "ศรีขนส่ง", "ชนกานต์ขนส่ง", "พงษ์เดช", "Nim ปลายทาง", "อื่นๆ"].map(carrier => <option key={carrier} value={carrier}>{carrier}</option>)}</select>{pendingOrder.shippingCarrier === "อื่นๆ" && <input value={pendingOrder.shippingCarrierOther || ""} onChange={e => setPendingOrder(order => ({ ...order, shippingCarrierOther: e.target.value }))} placeholder="ระบุชื่อบริษัทขนส่ง" />}</label>}
            <label style={{ display: "grid", gap: "var(--sp-3)" }}><b>รายละเอียดสินค้า / หมายเหตุฝ่ายขาย</b><textarea rows={3} value={pendingOrder.salesNote || ""} onChange={e => setPendingOrder(order => ({ ...order, salesNote: e.target.value }))} placeholder="ระบุรายละเอียดเพิ่มเติม (ถ้ามี)" /></label>
          </div>
          <div style={{ background: "var(--c-surface-muted)", padding: "var(--sp-6)", borderRadius: "6px", margin: "var(--sp-6) 0" }}>
            <p><b>ลูกค้า:</b> {pendingOrder.customerName}</p>
            <p><b>พื้นที่:</b> {pendingOrder.zone}</p>
            <p><b>เวลารอจัดเตรียม:</b> {pendingOrder.window}</p>
            <p><b>จำนวนของที่ส่ง:</b> {pendingOrder.boxes} {pendingOrder.packageUnit === "bag" ? "ถุง" : "กล่อง"}</p>
            <p><b>COD:</b> ฿{money(pendingOrder.cod)}</p>
            <p><b>เลขที่ใบสั่งจอง:</b> {formatOrderBookingNumbers(pendingOrder) || "ยังไม่ระบุ · ติดตามด้วยเลขออเดอร์"}</p>
            {pendingOrder.shippingCarrier && <p><b>ขนส่งต่างจังหวัด:</b> {pendingOrder.shippingCarrier}</p>}
            {pendingOrder.deliveryMethod === "outstation" && <p><b>เส้นทางตรวจสินค้า:</b> ส่งตรงห้องแพ็ค</p>}
            {pendingOrder.salesNote && <p><b>หมายเหตุ:</b> {pendingOrder.salesNote}</p>}
          </div>
          <label style={{ display: "flex", gap: "var(--sp-4)", alignItems: "flex-start", background: "var(--c-info-bg)", border: "1px solid var(--c-info-border)", borderRadius: "8px", padding: "var(--sp-5)", color: "var(--c-info-dark)", fontSize: "13px", fontWeight: 800 }}>
            <input
              type="checkbox"
              checked={shareNewOrderToLine}
              onChange={e => setShareNewOrderToLine(e.target.checked)}
              style={{ marginTop: "var(--sp-1)" }}
            />
            <span>แชร์ข้อความคิวงานหลังส่งเข้าคิว</span>
          </label>
          <div style={{ display: "flex", gap: "var(--sp-6)", marginTop: "var(--sp-8)" }}>
            <button className="secondary" style={{ flex: 1 }} disabled={orderConfirmSubmitting} onClick={() => { setShowOrderConfirm(false); setOrderConfirmError(""); setShareNewOrderToLine(false); }}>ยกเลิก</button>
            <button className="primary" style={{ flex: 1 }} disabled={orderConfirmSubmitting} onClick={confirmOrder}>{orderConfirmSubmitting ? "กำลังบันทึก..." : "ยืนยันและบันทึกออเดอร์"}</button>
          </div>
        </div>
      </div>
    )}
    {showOutstationCarrierModal && (
      <div style={{ position: "fixed", inset: 0, background: "var(--c-overlay)", zIndex: 1600, display: "grid", placeItems: "center", padding: "var(--sp-7)" }}>
        <section className="panel" style={{ width: "min(520px, 100%)" }}>
          <div className="panel-head"><h2>เลือกขนส่งต่างจังหวัด</h2><span>จำเป็นสำหรับออเดอร์นี้</span></div>
          <div style={{ display: "grid", gap: "var(--sp-5)" }}>
            <select value={orderForm.shippingCarrier} onChange={e => setOrderForm(p => ({ ...p, shippingCarrier: e.target.value }))}>
              <option value="">-- เลือกบริษัทขนส่ง --</option>
              {["Kerry", "Flash", "Nim Express", "NTC", "เมล์เขียว", "นครชัยทัวร์", "นครชัยแอร์", "เปรมประชา", "ศรีขนส่ง", "ชนกานต์ขนส่ง", "พงษ์เดช", "Nim ปลายทาง", "อื่นๆ"].map(carrier => <option key={carrier} value={carrier}>{carrier}</option>)}
            </select>
            {orderForm.shippingCarrier === "อื่นๆ" && <input value={orderForm.shippingCarrierOther} onChange={e => setOrderForm(p => ({ ...p, shippingCarrierOther: e.target.value }))} placeholder="ระบุชื่อบริษัทขนส่ง" autoFocus />}
            <div style={{ display: "flex", justifyContent: "flex-end", gap: "var(--sp-4)" }}><button className="secondary" onClick={() => { setShowOutstationCarrierModal(false); if (!orderForm.shippingCarrier) setOrderForm(p => ({ ...p, deliveryMethod: "company_driver" })); }}>ยกเลิก</button><button className="primary" onClick={() => { const carrier = orderForm.shippingCarrier === "อื่นๆ" ? orderForm.shippingCarrierOther.trim() : orderForm.shippingCarrier; if (!carrier) return setSyncStatus("❌ กรุณาระบุบริษัทขนส่ง"); setOrderForm(p => ({ ...p, shippingCarrier: carrier })); setShowOutstationCarrierModal(false); }}>ยืนยันขนส่ง</button></div>
          </div>
        </section>
      </div>
    )}
    </>
  );
}

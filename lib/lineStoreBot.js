import { bangkokToday } from './linePackBot.js';
import { isClosedByStore, packProblemEvents } from './storeReportStats.js';

export const STORE_BOT_HELP = [
  'น้องบอทคลังสโตร์ช่วยติดตามงานจากระบบสโตร์แบบเรียลไทม์',
  'คำสั่งพื้นฐาน:',
  '/วันนี้ — สรุปงานสโตร์วันนี้',
  '/เคส — ดูเคสที่ยังต้องติดตาม',
  '/จัดผิด — ดูรายการที่ห้องแพ็คแจ้งจัดผิด',
  '/ของไม่ครบ — ดูรายการของไม่ครบหรือรอของ',
  '/รอแพ็ค — ดูรายการที่ยังรอห้องแพ็ค',
  '/รออะไร — แยกรายการที่ยังรอของหรือรอแพ็ค',
  '/ใครจัด — ดูว่าใครเป็นผู้ตรวจ/จัดรายการ',
  '/แก้ไขแล้ว — ดูเคสที่ปิดการแก้ไขแล้ว',
  '/แนวทาง — สรุปจุดผิดพลาดและแนวทางปรับปรุง',
  '/ออนไลน์ หรือ /ใบจอง — แยกดูตามประเภทงาน',
  '/ชื่อลูกค้า หรือ /เลขใบสั่งจอง — ค้นหารายการ',
  '/ช่วยเหลือ — แสดงคำสั่งนี้'
].join('\n');

export const STORE_BOT_MENU = 'พิมพ์ /ช่วยเหลือ เพื่อดูคำสั่งบอทคลังสโตร์';

const STATUS_LABELS = {
  checked: 'จัดเสร็จแล้ว',
  wrong: 'จัดผิด',
  partial: 'ของไม่ครบ',
  returned: 'ส่งกลับสโตร์',
  waiting: 'รอของ',
  pending: 'รอแพ็ค',
  blocked: 'รอตรวจ'
};

const text = (value) => String(value ?? '').trim();
const normalize = (value) => text(value).toLocaleLowerCase('th-TH').normalize('NFKC').replace(/[\s\u200b\-_.()/]/g, '');

function previousDate(date, days) {
  const base = new Date(`${date}T00:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() - days);
  return base.toISOString().slice(0, 10);
}

function matchesToken(value, aliases) {
  const target = normalize(value);
  return aliases.some((alias) => {
    const source = normalize(alias);
    return source === target || source.startsWith(target) || target.startsWith(source);
  });
}

export function parseStoreCommand(input, today = bangkokToday()) {
  const value = text(input);
  if (!value.startsWith('/')) return null;
  const body = value.slice(1).trim();
  if (!body) return { type: 'help' };
  const [first, ...rest] = body.split(/\s+/u);
  const query = rest.join(' ').trim();
  if (matchesToken(first, ['ช่วยเหลือ', 'แนะนำตัว', 'help'])) return { type: 'help' };
  if (matchesToken(first, ['store', 'สโตร์', 'คลัง', 'เมนูสโตร์', 'เมนู'])) return { type: 'menu' };
  if (matchesToken(first, ['วันนี้', 'สรุปวันนี้', 'ออเดอร์วันนี้'])) return { type: 'summary', date: today };
  if (matchesToken(first, ['เคส', 'ปัญหา', 'งานค้าง', 'ค้าง', 'รายงานปัญหา', 'รายงานข้อผิดพลาด'])) return { type: 'issues' };
  if (matchesToken(first, ['ผิดพลาด', 'ข้อผิดพลาด', 'ปัญหาทั้งหมด'])) return { type: 'issues' };
  if (matchesToken(first, ['จัดผิด', 'ผิด'])) return { type: 'wrong' };
  if (matchesToken(first, ['ของไม่ครบ', 'ขาด', 'รอของ', 'รอสินค้า'])) return { type: 'shortage' };
  if (matchesToken(first, ['รอแพ็ค', 'รอแพค', 'ยังไม่แพ็ค', 'ยังไม่แพค'])) return { type: 'pending' };
  if (matchesToken(first, ['รอ', 'รออะไร', 'รอสถานะ'])) return { type: 'waiting' };
  if (matchesToken(first, ['ใครจัด', 'คนจัด', 'ผู้จัด', 'ผู้ตรวจ'])) return { type: 'staff', date: today };
  if (matchesToken(first, ['แก้ไขแล้ว', 'ปิดเคส', 'เคสปิดแล้ว'])) return { type: 'resolved' };
  if (matchesToken(first, ['แนวทาง', 'ปรับปรุง', 'พัฒนา', 'แผนแก้ไข'])) return { type: 'guidance' };
  if (matchesToken(first, ['ออนไลน์', 'ใบขายออนไลน์'])) return { type: 'type', reportType: 'online' };
  if (matchesToken(first, ['ใบจอง', 'จอง', 'booking'])) return { type: 'type', reportType: 'booking' };
  if (matchesToken(first, ['รายงาน', 'สรุป'])) return { type: 'summary', date: today };
  if (matchesToken(first, ['ค้นหา', 'ออเดอร์', 'ชื่อ', 'ลูกค้า'])) {
    return query ? { type: 'search', query } : { type: 'search-help' };
  }
  return { type: 'search', query: body.slice(0, 160) };
}

function statusOf(row) {
  const packStatus = text(row?.packStatus);
  if (STATUS_LABELS[packStatus]) return STATUS_LABELS[packStatus];
  if (['waiting', 'partial'].includes(text(row?.status))) return text(row.status) === 'waiting' ? 'รอของ' : 'ของไม่ครบ';
  return text(row?.status) === 'saved' ? 'รอแพ็ค' : 'ยังไม่ยืนยันสถานะ';
}

function reportNumber(row) { return text(row?.bookingNumber) || text(row?.id) || '-'; }
function reportDetail(row) {
  const detail = text(row?.detail).replace(/\s+/gu, ' ');
  return detail ? detail.slice(0, 90) : text(row?.note).replace(/\s+/gu, ' ').slice(0, 90);
}
function operatorOf(row) {
  return text(row?.packCheckerName) || text(row?.packUpdatedBy) || text(row?.storeCheckerName) || text(row?.createdBy) || 'ยังไม่ระบุ';
}
function reasonOf(row) {
  const events = packProblemEvents(row);
  const latest = events.at(-1);
  return text(row?.returnReason) || text(row?.note) || text(latest?.reason);
}

async function readRows(db, dates) {
  const snapshots = await Promise.all(dates.map((date) => db.collection('store_reports').where('serviceDate', '==', date).limit(501).get()));
  const rows = new Map();
  for (const snapshot of snapshots) for (const doc of snapshot.docs) {
    const row = { id: doc.id, ...doc.data() };
    if (!row.deletedAt && row.status !== 'draft') rows.set(doc.id, row);
  }
  return [...rows.values()].sort((a, b) => String(b.updatedAt || b.createdAt || '').localeCompare(String(a.updatedAt || a.createdAt || ''))).slice(0, 500);
}

function listText(title, rows, { limit = 20 } = {}) {
  const visible = rows.slice(0, limit);
  const lines = [`📦 ${title}`, `พบ ${rows.length} รายการ`];
  visible.forEach((row, index) => {
    const details = [reportDetail(row), `สถานะ: ${statusOf(row)}`, `ผู้จัด/ผู้ตรวจ: ${operatorOf(row)}`].filter(Boolean).join(' · ');
    const reason = reasonOf(row);
    lines.push(`${index + 1}. ${reportNumber(row)}${details ? ` · ${details}` : ''}${reason ? `\n   🟠 ${reason.slice(0, 140)}` : ''}`);
  });
  if (rows.length > visible.length) lines.push(`แสดง ${visible.length} จาก ${rows.length} รายการ`);
  return lines.join('\n');
}

function isOpen(row) {
  return !isClosedByStore(row) && (['waiting', 'partial'].includes(text(row.status)) || ['waiting', 'partial', 'returned', 'wrong'].includes(text(row.packStatus)));
}

function summaryText(rows, date) {
  const counts = new Map();
  rows.filter((row) => text(row.serviceDate) === date).forEach((row) => counts.set(statusOf(row), (counts.get(statusOf(row)) || 0) + 1));
  const total = [...counts.values()].reduce((sum, value) => sum + value, 0);
  return [`📊 สรุปงานสโตร์ วันที่ ${date}`, `ทั้งหมด: ${total} รายการ`, '', 'สรุปสถานะ', ...(counts.size ? [...counts].map(([label, count]) => `${label}: ${count}`) : ['ไม่พบรายการ']), '', 'ใช้ /เคส, /จัดผิด, /ของไม่ครบ, /รอแพ็ค เพื่อดูรายการย่อยแบบเรียลไทม์'].join('\n');
}

function staffText(rows, date) {
  const counts = new Map();
  rows.filter((row) => text(row.serviceDate) === date).forEach((row) => {
    const name = operatorOf(row);
    counts.set(name, (counts.get(name) || 0) + 1);
  });
  return [`👤 ผู้จัด/ผู้ตรวจ วันที่ ${date}`, ...(counts.size ? [...counts].sort((a, b) => b[1] - a[1]).map(([name, count], index) => `${index + 1}. ${name}: ${count} รายการ`) : ['ยังไม่มีข้อมูลผู้จัด/ผู้ตรวจ'])].join('\n');
}

function guidanceText(rows) {
  const wrong = rows.filter((row) => !isClosedByStore(row) && row.packStatus === 'wrong').length;
  const shortage = rows.filter((row) => !isClosedByStore(row) && (row.packStatus === 'partial' || row.packStatus === 'waiting' || row.status === 'partial' || row.status === 'waiting')).length;
  const pending = rows.filter((row) => row.packStatus === 'pending').length;
  const closed = rows.filter((row) => isClosedByStore(row)).length;
  const lines = ['🧭 แนวทางปรับปรุงจากข้อมูลล่าสุด', `เคสเปิด: ${wrong + shortage} รายการ · ปิดแล้ว: ${closed} รายการ`];
  if (wrong) lines.push(`จัดผิด ${wrong} รายการ → ทวนเลขใบสั่งจอง/ป้ายสินค้า และให้ผู้ตรวจยืนยันก่อนส่งต่อ`);
  if (shortage) lines.push(`ของไม่ครบ/รอของ ${shortage} รายการ → ระบุสินค้าและผู้รับผิดชอบ พร้อมกำหนดเวลาเติมของ`);
  if (pending) lines.push(`รอแพ็ค ${pending} รายการ → จัดลำดับงานเร่งด่วนและยืนยันผู้ตรวจในรอบถัดไป`);
  if (!wrong && !shortage && !pending) lines.push('ยังไม่พบจุดผิดพลาดค้างอยู่ → รักษาการตรวจซ้ำและบันทึกผู้รับผิดชอบต่อเนื่อง');
  lines.push('เป้าหมายรอบถัดไป: ปิดเคสให้ครบ, บันทึกสาเหตุทุกครั้ง, และลดงานที่กลับมาแก้ซ้ำ');
  return lines.join('\n');
}

export async function handleStoreCommand(db, command) {
  if (command.type === 'help') return STORE_BOT_HELP;
  if (command.type === 'menu') return STORE_BOT_MENU;
  if (command.type === 'search-help') return 'กรุณาพิมพ์ / ตามด้วยชื่อลูกค้า เลขใบสั่งจอง หรือคำบางส่วน เช่น /CSP-1234';
  const today = command.date || bangkokToday();
  const dates = [today, previousDate(today, 1)];
  const rows = await readRows(db, dates);
  if (command.type === 'summary') return summaryText(rows, today);
  if (command.type === 'staff') return staffText(rows, today);
  if (command.type === 'issues') return listText('เคสที่ยังต้องติดตาม', rows.filter(isOpen));
  if (command.type === 'wrong') return listText('รายการจัดผิด', rows.filter((row) => !isClosedByStore(row) && row.packStatus === 'wrong'));
  if (command.type === 'shortage') return listText('รายการของไม่ครบ / รอของ', rows.filter((row) => !isClosedByStore(row) && (row.packStatus === 'partial' || row.packStatus === 'waiting' || row.status === 'partial' || row.status === 'waiting')));
  if (command.type === 'pending') return listText('รายการรอแพ็ค', rows.filter((row) => row.packStatus === 'pending'));
  if (command.type === 'waiting') return listText('รายการที่ยังรอของหรือรอแพ็ค', rows.filter((row) => row.packStatus === 'pending' || row.packStatus === 'waiting' || row.packStatus === 'partial' || row.status === 'waiting' || row.status === 'partial'));
  if (command.type === 'resolved') return listText('เคสที่แก้ไขและปิดแล้ว', rows.filter((row) => isClosedByStore(row)));
  if (command.type === 'guidance') return guidanceText(rows);
  if (command.type === 'type') return listText(command.reportType === 'online' ? 'รายการออนไลน์' : 'รายการใบจอง', rows.filter((row) => row.type === command.reportType));
  if (command.type === 'search') {
    const needle = normalize(command.query);
    const found = rows.filter((row) => [row.bookingNumber, row.detail, row.note, row.createdBy, row.storeCheckerName, row.packCheckerName].some((value) => normalize(value).includes(needle)));
    return listText(`ผลค้นหา “${command.query}”`, found);
  }
  return STORE_BOT_HELP;
}

export async function processStoreEvents({ events, allowedGroups, getDb, reply }) {
  let failed = false;
  for (const event of events) {
    try {
      const isText = event?.type === 'message' && event.message?.type === 'text' && typeof event.message.text === 'string';
      if (!isText || !event.replyToken) continue;
      const groupId = event.source?.type === 'group' ? text(event.source.groupId) : '';
      const input = text(event.message.text);
      const onboarding = Boolean(groupId && input === '/รหัสกลุ่ม');
      if (!groupId || (!onboarding && !allowedGroups.has(groupId))) continue;
      const eventId = text(event.webhookEventId || event.message?.id);
      if (!/^[a-zA-Z0-9_-]{1,160}$/.test(eventId)) continue;
      const db = getDb();
      const processed = db.collection('line_bot_processed').doc(`store:${eventId}`);
      if ((await processed.get()).exists) continue;
      const response = onboarding
        ? `รหัสกลุ่มนี้: ${groupId}\nให้ผู้ดูแลเพิ่มรหัสนี้ใน STORE_LINE_ALLOWED_GROUP_IDS เพื่อเปิดบอทสโตร์`
        : await handleStoreCommand(db, parseStoreCommand(input));
      await reply(event.replyToken, response);
      await processed.set({ completedAt: new Date().toISOString(), channel: 'store' });
    } catch {
      failed = true;
    }
  }
  return { ok: !failed, channel: 'store' };
}

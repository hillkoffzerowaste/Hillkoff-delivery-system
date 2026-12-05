import { bangkokToday } from './linePackBot.js';
import { transferBacklogSnapshotText } from './storeDailyReport.js';
import { readStoreDailyReport } from './storeDailyReportRead.js';
import { thaiDateLabel } from './storeFormat.js';

export const STORE_BOT_HELP = [
  'บอทสโตร์แสดงรายงานประจำวันจากระบบสโตร์',
  '/รายงานประจำวัน — ดูผลงานทั้งทีม',
  '/ชื่อพนักงาน — ดูผลงานและใบโอนรายบุคคล',
  '/รายงานประจำวัน ชื่อพนักงาน — ดูรายงานรายบุคคล',
  '/ช่วยเหลือ — แสดงคำสั่งนี้'
].join('\n');

export const STORE_BOT_MENU = 'พิมพ์ /รายงานประจำวัน เพื่อดูรายงานทีมสโตร์ หรือ /ชื่อพนักงาน เพื่อดูรายบุคคล';

const RETIRED_COMMANDS = new Set([
  'วันนี้', 'สรุปวันนี้', 'ออเดอร์วันนี้', 'เคส', 'ปัญหา', 'งานค้าง', 'ค้าง',
  'รายงานปัญหา', 'รายงานข้อผิดพลาด', 'ผิดพลาด', 'ข้อผิดพลาด', 'ปัญหาทั้งหมด',
  'จัดผิด', 'ผิด', 'ของไม่ครบ', 'ขาด', 'รอของ', 'รอสินค้า', 'รอแพ็ค', 'รอแพค',
  'ยังไม่แพ็ค', 'ยังไม่แพค', 'รอ', 'รออะไร', 'รอสถานะ', 'ใครจัด', 'คนจัด', 'ผู้จัด', 'ผู้ตรวจ',
  'แก้ไขแล้ว', 'ปิดเคส', 'เคสปิดแล้ว', 'แนวทาง', 'ปรับปรุง', 'พัฒนา', 'แผนแก้ไข',
  'ออนไลน์', 'ใบขายออนไลน์', 'ใบจอง', 'จอง', 'booking', 'รายงาน', 'สรุป', 'ค้นหา', 'ออเดอร์', 'ชื่อ', 'ลูกค้า'
]);
const HELP_COMMANDS = new Set(['ช่วยเหลือ', 'แนะนำตัว', 'help']);
const MENU_COMMANDS = new Set(['store', 'สโตร์', 'คลัง', 'เมนูสโตร์', 'เมนู']);
const DAILY_COMMAND = 'รายงานประจำวัน';
// The shared LINE reply client caps outgoing messages at 4,900 characters.
const LINE_LIMIT = 4900;

const text = (value) => String(value ?? '').trim();
const normalizeName = (value) => text(value).normalize('NFKC').toLocaleLowerCase('th-TH').replace(/[\s\u200b]+/gu, '');
const count = (value) => Number(value) || 0;
const compact = (value) => {
  const line = text(value).replace(/\s+/gu, ' ');
  if (line.length <= 120) return line;
  return line.slice(0, 119).replace(/[\uD800-\uDBFF]$/u, '') + '…';
};

export function parseStoreCommand(input, today = bangkokToday()) {
  const value = text(input);
  if (!value.startsWith('/')) return null;
  const body = value.slice(1).trim();
  const [first] = body.split(/\s+/u);
  const key = text(first).toLocaleLowerCase('th-TH');
  if (!key || HELP_COMMANDS.has(body.toLocaleLowerCase('th-TH'))) return { type: 'help' };
  if (MENU_COMMANDS.has(body.toLocaleLowerCase('th-TH'))) return { type: 'menu' };
  if (RETIRED_COMMANDS.has(key) || /^[a-z]{2,8}-\d+$/i.test(body)) return null;

  if (key === DAILY_COMMAND) {
    const query = body.slice(first.length).trim();
    return query ? { type: 'person', date: today, query } : { type: 'team', date: today };
  }
  return { type: 'person', date: today, query: body };
}

function boundedText(lines) {
  const notice = '\n… ดูรายการที่เหลือในระบบสโตร์';
  const complete = lines.join('\n');
  if (complete.length <= LINE_LIMIT) return complete;
  const end = complete.lastIndexOf('\n', LINE_LIMIT - notice.length);
  return complete.slice(0, end) + notice;
}

function workload(row) {
  return [
    `ใบสั่งจอง ${count(row.booking)} · ใบขายออนไลน์ ${count(row.online)} · ใบโอนที่จัด ${count(row.transfer)}`,
    `ใบโอนไม่ครบ ${count(row.issues)} · แก้ปัญหา ${count(row.resolved)} · ค้าง ${count(row.openIssues)}`,
    `Audit ${count(row.auditDocs)} เอกสาร / ${count(row.auditItems)} รายการ · ไม่ตรง ${count(row.mismatch)} · ตรวจออเดอร์ ${count(row.orderChecks)} · บันทึกงาน ${count(row.logCount)}`
  ];
}

function transferLine(transfer, showDate = false) {
  const status = { resolved: 'แก้ไขแล้ว', open: 'รอแก้ไข' }[transfer.issueState]
    || { complete: 'ครบ', incomplete: 'ไม่ครบ' }[transfer.receipt] || 'ไม่ระบุสถานะ';
  const route = [compact(transfer.fromBranch), compact(transfer.toBranch)].filter(Boolean).join(' → ');
  return [
    '• ' + (compact(transfer.transferNumber) || 'ไม่ระบุเลขใบโอน'),
    showDate ? thaiDateLabel(transfer.serviceDate) : '',
    route,
    status,
    'ผู้จัด ' + (compact(transfer.preparerName) || 'ไม่ระบุ'),
    'ผู้แก้ ' + (compact(transfer.resolverName) || 'ไม่ระบุ'),
    compact(transfer.note),
    compact(transfer.resolutionText)
  ].filter(Boolean).join(' · ');
}

function reportText(title, report, summary, rows, transfers = [], backlog = { total: 0, rows: [] }) {
  const lines = [`รายงานประจำวัน · ${title}`, thaiDateLabel(report.date), '', ...workload(summary)];
  if (report.ordersCapped) lines.push('ข้อมูลตรวจออเดอร์เกินขีดจำกัด ตัวเลขตรวจออเดอร์ในรายงานนี้จึงไม่ครบ');
  const backlogRows = backlog.rows.slice(0, 5);
  lines.push('', `ใบโอนค้างจากวันก่อน · ${backlog.total} ใบที่พบ`, transferBacklogSnapshotText(report.generatedAt));
  if (report.openIssuesCapped) lines.push('ข้อมูลใบโอนค้างอาจไม่ครบ เนื่องจากเกินขีดจำกัดการอ่าน');
  if (backlogRows.length < backlog.total) lines.push(`แสดง ${backlogRows.length} จาก ${backlog.total} ใบ ดูเพิ่มเติมในระบบสโตร์`);
  backlogRows.forEach((transfer) => lines.push(transferLine(transfer, true)));
  if (rows.length) {
    lines.push('', 'รายบุคคล');
    rows.forEach((person) => lines.push('• ' + compact(person.name), ...workload(person)));
  }
  if (transfers.length) lines.push('', 'รายละเอียดใบโอนในวันที่เลือก', ...transfers.map((transfer) => transferLine(transfer)));
  return boundedText(lines);
}

export async function handleStoreCommand(db, command) {
  if (command.type === 'help') return STORE_BOT_HELP;
  if (command.type === 'menu') return STORE_BOT_MENU;

  const report = await readStoreDailyReport(db, command.date);
  if (command.type === 'team') {
    const all = [...report.people, report.unattributed || {}];
    const team = {
      ...report.team,
      orderChecks: all.reduce((sum, person) => sum + count(person.orderChecks), 0),
      logCount: all.reduce((sum, person) => sum + count(person.logCount), 0)
    };
    return reportText('ทีมสโตร์', report, team, report.people, report.transferDetails, report.transferBacklog);
  }

  const key = normalizeName(command.query);
  const exact = report.people.filter((person) => normalizeName(person.name) === key);
  const matches = exact.length ? exact : report.people.filter((person) => normalizeName(person.name).includes(key));
  if (matches.length === 0) return `ไม่พบชื่อ “${compact(command.query)}” ในรายงานประจำวัน ลองพิมพ์ชื่อที่ใช้ในระบบสโตร์`;
  if (matches.length > 1) {
    return boundedText(['พบหลายชื่อ กรุณาพิมพ์ชื่อเต็มตามที่แสดงในระบบสโตร์', ...matches.map((person) => '• ' + compact(person.name))]);
  }
  const person = matches[0];
  return reportText(compact(person.name), report, person, [], person.transferDetails, person.transferBacklog);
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
      const command = onboarding ? null : parseStoreCommand(input);
      if (!onboarding && !command) continue;
      const eventId = text(event.webhookEventId || event.message?.id);
      if (!/^[a-zA-Z0-9_-]{1,160}$/.test(eventId)) continue;
      const db = getDb();
      const processed = db.collection('line_bot_processed').doc(`store:${eventId}`);
      if ((await processed.get()).exists) continue;
      const response = onboarding
        ? `รหัสกลุ่มนี้: ${groupId}\nให้ผู้ดูแลเพิ่มรหัสนี้ใน STORE_LINE_ALLOWED_GROUP_IDS เพื่อเปิดบอทสโตร์`
        : await handleStoreCommand(db, command);
      await reply(event.replyToken, response);
      await processed.set({ completedAt: new Date().toISOString(), channel: 'store' });
    } catch {
      failed = true;
    }
  }
  return { ok: !failed, channel: 'store' };
}

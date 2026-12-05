import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleStoreCommand, parseStoreCommand, processStoreEvents } from '../../lib/lineStoreBot.js';

const mock = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../../lib/storeDailyReportRead.js', () => ({ readStoreDailyReport: mock.read }));

const date = '2026-12-05';
const picker = { name: 'สมชาย', booking: 1, online: 0, transfer: 1, issues: 1, openIssues: 0, resolved: 0, auditDocs: 1, auditItems: 3, mismatch: 1, orderChecks: 2, logCount: 2 };
const resolver = { name: 'สมชาย ช่วยงาน', booking: 0, online: 3, transfer: 0, issues: 0, openIssues: 0, resolved: 1, auditDocs: 0, auditItems: 0, mismatch: 0, orderChecks: 0, logCount: 1 };
const transfer = { transferNumber: 'TR-1', fromBranch: 'ต้นทาง', toBranch: 'ปลายทาง', preparerName: 'สมชาย', resolverName: 'สมชาย ช่วยงาน', receipt: 'incomplete', issueState: 'resolved', note: 'กล่องขาด', resolutionText: 'เติมสินค้าแล้ว' };
const db = {};

beforeEach(() => {
  mock.read.mockReset().mockResolvedValue({
    date,
    team: { booking: 1, online: 3, transfer: 1, issues: 1, openIssues: 0, resolved: 1, auditDocs: 1, auditItems: 3, mismatch: 1, people: 2 },
    people: [{ ...picker, transferDetails: [transfer] }, { ...resolver, transferDetails: [transfer] }],
    transferDetails: [transfer],
    unattributed: {}
  });
});

function event(message, groupId = 'allowed', id = 'event-1') {
  return { type: 'message', replyToken: 'reply-token', webhookEventId: id, source: { type: 'group', groupId }, message: { type: 'text', text: message } };
}

describe('STORE daily report LINE commands', () => {
  it('shows separate team and personal backlog with partial-result notices', async () => {
    const report = await mock.read();
    const old = { ...transfer, transferNumber: 'OLD-1', serviceDate: '2026-12-02', issueState: 'open' };
    const other = { ...old, transferNumber: 'OLD-2' };
    report.transferBacklog = { total: 22, rows: [old, other] };
    report.openIssuesCapped = true;
    report.generatedAt = '2026-12-04T18:12:00Z';
    report.people[0].transferBacklog = { total: 1, rows: [old] };
    mock.read.mockResolvedValue(report);
    const team = await handleStoreCommand(db, parseStoreCommand('/รายงานประจำวัน', date));
    const personal = await handleStoreCommand(db, parseStoreCommand('/สมชาย', date));
    expect(team).toContain('ใบโอนค้างจากวันก่อน');
    expect(team).toContain('22 ใบ');
    expect(team).toContain('OLD-2');
    expect(personal).toContain('OLD-1');
    expect(personal).not.toContain('OLD-2');
    for (const output of [team, personal]) {
      expect(output).toContain('ข้อมูลใบโอนค้างอาจไม่ครบ');
      expect(output).toContain('ส. 5 ธ.ค. 2569 เวลา 01:12 น.');
      expect(output.indexOf('OLD-1')).toBeLessThan(output.indexOf('รายละเอียดใบโอน'));
    }
  });
  it.each(['/สมชาย', '/ สมชาย', '/รายงานประจำวัน สมชาย'])('prefers the exact person for %s', async (input) => {
    const result = await handleStoreCommand(db, parseStoreCommand(input, date));
    expect(mock.read).toHaveBeenCalledWith(db, date);
    expect(result).toContain('รายงานประจำวัน · สมชาย');
    expect(result).not.toContain('รายงานประจำวัน · สมชาย ช่วยงาน');
    expect(result).toContain('TR-1');
    expect(result).toContain('ผู้จัด สมชาย');
    expect(result).toContain('ผู้แก้ สมชาย ช่วยงาน');
    expect(result).toContain('แก้ไขแล้ว');
    expect(result).toContain('เติมสินค้าแล้ว');
  });

  it('reports team totals and includes each team member', async () => {
    const result = await handleStoreCommand(db, parseStoreCommand('/รายงานประจำวัน', date));
    expect(result).toContain('รายงานประจำวัน · ทีมสโตร์');
    expect(result).toContain('ใบสั่งจอง 1');
    expect(result).toContain('ใบขายออนไลน์ 3');
    expect(result).toContain('สมชาย ช่วยงาน');
  });

  it('offers choices for ambiguous partial names and identifies a missing name', async () => {
    const ambiguous = await handleStoreCommand(db, parseStoreCommand('/สม', date));
    expect(ambiguous).toContain('พบหลายชื่อ');
    expect(ambiguous).toContain('สมชาย ช่วยงาน');
    expect(await handleStoreCommand(db, parseStoreCommand('/ไม่รู้จัก', date))).toContain('ไม่พบชื่อ');
  });

  it('only reads slash reports for allowlisted groups and still supports onboarding', async () => {
    const sent = [];
    const processed = new Set();
    const database = { collection: () => ({ doc: (id) => ({ get: async () => ({ exists: processed.has(id) }), set: async () => processed.add(id) }) }) };
    const getDb = vi.fn(() => database);
    const result = await processStoreEvents({
      events: [
        event('/รายงานประจำวัน', 'outside'),
        event('คุยทั่วไป'),
        event('/วันนี้'),
        event('/รหัสกลุ่ม', 'outside', 'onboarding'),
        event('/รายงานประจำวัน'),
        event('/รายงานประจำวัน')
      ],
      allowedGroups: new Set(['allowed']),
      getDb,
      reply: async (_, value) => sent.push(value)
    });
    expect(result.ok).toBe(true);
    expect(mock.read).toHaveBeenCalledTimes(1);
    expect(getDb).toHaveBeenCalledTimes(3);
    expect(sent).toHaveLength(2);
    expect(sent[0]).toContain('รหัสกลุ่มนี้: outside');
    expect(sent[1]).toContain('รายงานประจำวัน');
  });

  it('keeps the numeric summary and fits long details inside LINE text limits', async () => {
    const report = await mock.read();
    report.people[0].transferDetails = Array.from({ length: 100 }, (_, index) => ({ ...transfer, transferNumber: `TR-${index}`, note: 'ข้อมูล🙂'.repeat(80) }));
    mock.read.mockClear().mockResolvedValue(report);
    const output = await handleStoreCommand(db, parseStoreCommand('/สมชาย', date));
    expect(output.length).toBeLessThanOrEqual(4900);
    expect(output).toContain('ใบสั่งจอง 1');
    expect(output).toContain('ดูรายการที่เหลือในระบบสโตร์');
    expect(output).not.toMatch(/\p{Surrogate}/u);
  });
});

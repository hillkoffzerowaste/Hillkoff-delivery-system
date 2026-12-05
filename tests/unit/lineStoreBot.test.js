import { describe, expect, it } from 'vitest';
import { handleStoreCommand, parseStoreCommand, processStoreEvents } from '../../lib/lineStoreBot.js';

const rows = [
  { id: 'a', serviceDate: '2026-12-05', type: 'booking', bookingNumber: 'CSP-1', detail: 'ลูกค้าหนึ่ง', status: 'saved', packStatus: 'checked', packCheckerName: 'พี่เอ', updatedAt: '2026-12-05T01:00:00Z' },
  { id: 'b', serviceDate: '2026-12-05', type: 'online', bookingNumber: 'ON-2', detail: 'ลูกค้าสอง', status: 'waiting', packStatus: 'partial', returnReason: 'กาแฟไม่ครบ', updatedAt: '2026-12-05T02:00:00Z' },
  { id: 'c', serviceDate: '2026-12-04', type: 'booking', bookingNumber: 'CSP-3', detail: 'ลูกค้าสาม', status: 'waiting', packStatus: 'wrong', packCheckerName: 'พี่บี', updatedAt: '2026-12-04T03:00:00Z' }
];

function dbMock() {
  return {
    collection(name) {
      if (name === 'store_reports') return { where: (_field, _op, value) => ({ limit: () => ({ get: async () => ({ docs: rows.filter((row) => row.serviceDate === value).map((row) => ({ id: row.id, data: () => row })) }) }) }) };
      const state = { exists: false };
      return { doc: () => ({ get: async () => state, set: async () => { state.exists = true; } }) };
    }
  };
}

describe('LINE store commands', () => {
  it('accepts short and flexible command names', () => {
    expect(parseStoreCommand('/วันนี้', '2026-12-05')).toEqual({ type: 'summary', date: '2026-12-05' });
    expect(parseStoreCommand('/แนวทา')).toEqual({ type: 'guidance' });
    expect(parseStoreCommand('/จัดผิด')).toEqual({ type: 'wrong' });
    expect(parseStoreCommand('/CSP-1')).toEqual({ type: 'search', query: 'CSP-1' });
  });

  it('reads current and previous reports for live issue commands', async () => {
    const result = await handleStoreCommand(dbMock(), { type: 'issues' });
    expect(result).toContain('พบ 2 รายการ');
    expect(result).toContain('CSP-3');
    expect(result).toContain('ON-2');
  });

  it('reports people and gives corrective guidance', async () => {
    expect(await handleStoreCommand(dbMock(), { type: 'staff', date: '2026-12-05' })).toContain('พี่เอ');
    const guidance = await handleStoreCommand(dbMock(), { type: 'guidance' });
    expect(guidance).toContain('จัดผิด');
    expect(guidance).toContain('ของไม่ครบ');
  });

  it('only replies to an allowlisted group after onboarding', async () => {
    const sent = [];
    const db = dbMock();
    const result = await processStoreEvents({
      events: [{ type: 'message', replyToken: 'r1', webhookEventId: 'e1', source: { type: 'group', groupId: 'G1' }, message: { type: 'text', text: '/วันนี้' } }],
      allowedGroups: new Set(['G1']), getDb: () => db, reply: async (_token, text) => sent.push(text)
    });
    expect(result.ok).toBe(true);
    expect(sent[0]).toContain('สรุปงานสโตร์');
  });
});

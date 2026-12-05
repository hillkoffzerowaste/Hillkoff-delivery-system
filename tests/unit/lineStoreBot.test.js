import { describe, expect, it } from 'vitest';
import { handleStoreCommand, parseStoreCommand } from '../../lib/lineStoreBot.js';

describe('LINE store commands', () => {
  it.each(['/ช่วยเหลือ', '/แนะนำตัว', '/help'])('lists the active report commands for %s', async (input) => {
    const response = await handleStoreCommand(null, parseStoreCommand(input));
    expect(response).toContain('/รายงานประจำวัน');
    expect(response).toContain('/ชื่อพนักงาน');
    expect(response).not.toContain('/เคส');
  });

  it('keeps the store menu on the current report commands', async () => {
    expect(await handleStoreCommand(null, parseStoreCommand('/store'))).toContain('/รายงานประจำวัน');
  });

  it.each(['/วันนี้', '/แนวทาง', '/จัดผิด', '/เคส', '/CSP-1234', 'ข้อความปกติ'])('ignores retired and ordinary input %s', (input) => {
    expect(parseStoreCommand(input)).toBeNull();
  });
});

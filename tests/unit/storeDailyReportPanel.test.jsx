import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import StoreDailyReport, { TransferBacklog, TransferDetails } from "../../app/components/store/StoreDailyReport.jsx";

describe("daily store report", () => {
  it("shows carryover separately with its original date and partial-result notices", () => {
    const html = renderToStaticMarkup(<TransferBacklog capped generatedAt="2026-12-04T18:12:00Z" backlog={{
      total: 21, rows: [{ id: "old", transferNumber: "TR-OLD", serviceDate: "2026-12-02", preparerName: "เอ", issueState: "open", note: "แก้วขาด" }]
    }} />);
    for (const label of ["ใบโอนค้างจากวันก่อน", "21 ใบ", "TR-OLD", "ส. 5 ธ.ค. 2569 เวลา 01:12 น.", "แก้วขาด", "ข้อมูลใบโอนค้างอาจไม่ครบ", "แสดง 1 จาก 21 ใบ"]) {
      expect(html).toContain(label);
    }
  });

  it("describes the backlog as a report snapshot when its generation time is missing", () => {
    const html = renderToStaticMarkup(<TransferBacklog />);
    expect(html).toContain("สถานะ ณ เวลาที่สร้างรายงาน");
  });
  it("offers a day filter and both LINE report commands instead of the old copy box", () => {
    const html = renderToStaticMarkup(<StoreDailyReport apiFetch={async () => null} />);
    expect(html).toContain("รายงานประจำวัน");
    expect(html).toContain('type="date"');
    expect(html).toContain("/รายงานประจำวัน");
    expect(html).toContain("/ชื่อพนักงาน");
    expect(html).not.toContain("line-report-text");
    expect(html).not.toContain("วัดผลรายเดือน");
  });

  it("shows the original picker and resolver together in a shortage row", () => {
    const html = renderToStaticMarkup(<TransferDetails rows={[{
      id: "tr1", transferNumber: "TR-1", fromBranch: "มหิดล", toBranch: "ช้างเผือก",
      preparerName: "เอ", resolverName: "บี", receipt: "incomplete", note: "แก้วขาด 2", issueState: "resolved"
    }]} />);
    for (const label of ["ผู้จัดสินค้า", "ผู้แก้ไข", "TR-1", "มหิดล", "ช้างเผือก", "เอ", "บี", "แก้วขาด 2", "แก้ไขแล้ว"]) {
      expect(html).toContain(label);
    }
  });
});

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import StoreDailyReport, { TransferDetails } from "../../app/components/store/StoreDailyReport.jsx";

describe("daily store report", () => {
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

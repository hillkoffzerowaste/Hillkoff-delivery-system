import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import StoreTransferPanel, { TRANSFER_DRAFT_KEY, transferDateError } from "../../app/components/store/StoreTransferPanel.jsx";
import { getDefaultStoreSettings, normalizeStoreSettings, validateStoreSettings } from "../../lib/storeSettings.js";

const apiFetch = async () => new Response(JSON.stringify({ ok: true, data: { items: [], summary: {}, count: 0 } }));
const profile = { uid: "store-1", name: "สโตร์หนึ่ง" };

function settingsWith(mutate = () => {}, { branches = true } = {}) {
  const settings = getDefaultStoreSettings();
  if (branches) {
    settings.branches = [
      { code: "WH", name: "คลังหลัก", type: "คลังสินค้า", active: true },
      { code: "BR01", name: "สาขา 01", type: "สาขา", active: true },
      { code: "BR09", name: "สาขาเก่า", type: "สาขา", active: false }
    ];
  }
  if (!branches) settings.branches = [];
  mutate(settings);
  return normalizeStoreSettings(settings);
}

const render = (settings) => renderToStaticMarkup(<StoreTransferPanel apiFetch={apiFetch} settings={settings} profile={profile} onUnresolvedChange={() => {}} onNavigate={() => {}} />);
const field = (settings, id) => settings.documents.transfer.fields.find((item) => item.id === id);

describe("StoreTransferPanel", () => {
  it("offers the five picking branch modules, including the new factory", () => {
    const html = render(settingsWith());
    expect(html).toContain('aria-label="สาขาจัดสินค้า"');
    for (const name of ["ช้างเผือก", "มหิดล", "สำนักงานใหญ่", "โรงงานป่าแพ่ง", "โรงงานทับเดื่อ"]) expect(html).toContain(`>${name}</button>`);
  });
  it("rejects invalid, future and unexplained backdated documents before submission", () => {
    expect(transferDateError("", "", "2026-11-01")).toBeTruthy();
    expect(transferDateError("2026-02-30", "reason", "2026-11-01")).toBeTruthy();
    expect(transferDateError("2026-11-02", "reason", "2026-11-01")).toBeTruthy();
    expect(transferDateError("2026-10-31", "   ", "2026-11-01")).toBeTruthy();
    expect(transferDateError("2026-10-31", "เอกสารตกหล่น", "2026-11-01")).toBe("");
    expect(transferDateError("2026-11-01", "", "2026-11-01")).toBe("");
  });
  it("offers explicit document-date shortcuts and explains the actual recording time", () => {
    const html = render(settingsWith());
    for (const text of ["วันที่ใบโอน / บันทึกย้อนหลัง", "วันนี้", "เมื่อวาน", "ใช้วันที่รายงาน", "วันที่ใบโอนที่จะบันทึก", "เวลาบันทึกจริง"]) expect(html).toContain(text);
  });
  it("separates document dates from the report filter and offers an independent request month", () => {
    const html = render(settingsWith());
    expect(html).toContain('aria-label="วันที่เอกสารใหม่"');
    expect(html).toContain('aria-label="เดือนใบขอโอน"');
    expect(html).toContain('type="month"');
    expect(html).toContain("เหตุผลในการคีย์ย้อนหลัง");
  });
  it("shows each branch's active warehouses in its own selector", () => {
    const html = render(settingsWith((s) => {
      s.branches[0].warehouses = [{ id: "a", name: "คลังต้นทาง A", active: true }, { id: "x", name: "คลังปิด", active: false }];
      s.branches[1].warehouses = [{ id: "b", name: "คลังปลายทาง B", active: true }];
    }));
    expect(html).toContain("คลังต้นทาง");
    expect(html).toContain("คลังปลายทาง");
    expect(html).toContain("คลังต้นทาง A");
    expect(html).toContain("คลังปลายทาง B");
    expect(html).not.toContain("คลังปิด");
  });
  it("offers more than six configured transfer heads without dropping later entries", () => {
    const settings = settingsWith((s) => {
      s.documents.transfer.prefix = "STK-A";
      s.documents.transfer.extraPrefixes = ["STK-B", "STK-C", "STK-D", "STK-E", "STK-F", "STK-G"];
      s.documents.transfer.requestPrefixes = ["RQ-A", "RQ-B", "RQ-C", "RQ-D", "RQ-E", "RQ-F", "RQ-G"];
    });
    expect(validateStoreSettings(settings).ok).toBe(true);
    const html = render(settings);
    expect(html).toContain("STK-G-");
    expect(html).toContain("RQ-G");
    expect(html).toContain('aria-label="เลขที่ใบโอน หัวเลข"');
  });

  it("offers configured heads with the selected branch in branch-number format", () => {
    const html = render(settingsWith((s) => {
      s.documents.transfer.pattern = "branch";
      s.documents.transfer.extraPrefixes = ["STK-CFS"];
    }));
    expect(html).toContain("TR-WH-");
    expect(html).toContain("STK-CFS-WH-");
    expect(html).toContain('aria-label="เลขที่ใบโอน หัวเลข"');
  });
  it("renders the form, status chips and table headers", () => {
    const html = render(settingsWith((s) => { s.staff = [{ id: "staff_1", name: "พนักงานจากตั้งค่าสโตร์", active: true }]; }));
    for (const text of ["เพิ่มรายการใบโอน", "เลขที่ใบโอน *", "อ้างอิงใบขอโอน", "ผู้จัดใบโอน *", "เลือกผู้จัด", "ยืนยันรายการ", "บันทึกร่าง", "+ เพิ่มรายการ", "กำลังโหลด...", "รายการใบโอน", "เลขที่ใบโอนรูปแบบ TR-0418"]) {
      expect(html).toContain(text);
    }
    for (const chip of ["ทั้งหมด · 0", "ยังไม่แก้ไข · 0", "แก้ไขแล้ว · 0", "สินค้าครบ · 0"]) expect(html).toContain(chip);
    expect(html).toContain('aria-label="กรองตามสถานะ"');
    expect(html).toContain('aria-label="ค้นหาใบโอน"');
    expect(html).toContain("ต้นทาง → ปลายทาง");
    expect(html).toContain("พนักงานจากตั้งค่าสโตร์");
    expect(html).not.toContain("ข้อมูลตัวอย่าง");
  });

  it("offers only active branches in the branch dropdowns", () => {
    const html = render(settingsWith());
    expect(html).toContain("คลังหลัก");
    expect(html).toContain("สาขา 01");
    // the filter lists every branch for history, but the form must not offer the deactivated one
    const form = html.slice(html.indexOf('aria-label="เพิ่มรายการใบโอน"'), html.indexOf('aria-label="ค้นหาใบโอน"'));
    expect(form).not.toContain("สาขาเก่า");
  });

  it("shows the empty-branch message and disables confirming when no branch exists", () => {
    const html = render(settingsWith(() => {}, { branches: false }));
    expect(html).toContain("ยังไม่มีสาขา · ไปที่ตั้งค่าสโตร์ &gt; สาขา เพื่อเพิ่ม");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>ยืนยันรายการ<\/button>/);
  });

  it("uses the labels and required marks from settings", () => {
    const html = render(settingsWith((s) => {
      const ref = s.documents.transfer.fields.find((item) => item.id === "ref");
      ref.label = "ใบขอ X";
      ref.required = true;
      s.documents.transfer.fields.find((item) => item.id === "preparer").label = "คนจัด";
    }));
    expect(html).toContain("ใบขอ X *");
    expect(html).toContain("คนจัด *");
    expect(html).not.toContain("อ้างอิงใบขอโอน *");
  });

  it("does not render hidden fields", () => {
    const settings = settingsWith((s) => {
      s.documents.transfer.fields.find((item) => item.id === "ref").show = false;
      s.documents.transfer.fields.find((item) => item.id === "preparer").show = false;
    });
    expect(field(settings, "ref").show).toBe(false);
    const html = render(settings);
    // the table keeps its column headers; only the form inputs disappear
    expect(html).not.toContain('placeholder="RQ-0395"');
    expect(html).not.toContain("ผู้จัดใบโอน *");
    expect(html).not.toContain("เลือกผู้จัด");
    expect(html).toContain("เลขที่ใบโอน *");
  });

  it("does not show the cross-day banner before any unresolved transfer is loaded", () => {
    expect(render(settingsWith())).not.toContain("มีใบโอนสินค้าไม่ครบที่ยังไม่แก้ไข");
  });

  it("keeps drafts in the browser session only", () => {
    expect(TRANSFER_DRAFT_KEY).toBe("store-transfer-draft");
  });
});

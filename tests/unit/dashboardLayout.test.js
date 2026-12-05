import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const pageSource = await readFile(new URL("../../app/page.jsx", import.meta.url), "utf8");
const layoutSource = await readFile(new URL("../../app/layout.jsx", import.meta.url), "utf8");

describe("dashboard layout", () => {
  it("does not render the retired five-card order summary on any page", () => {
    expect(pageSource).not.toContain('title="ออเดอร์วันนี้"');
    expect(pageSource).not.toContain('title="รอคนขับรับ"');
    expect(pageSource).not.toContain('title="กำลังส่ง"');
    expect(pageSource).not.toContain('title="ส่งสำเร็จ"');
    expect(pageSource).not.toContain('title="งานวิ่งวันนี้"');
  });

  it("keeps store and pack navigation available", () => {
    expect(pageSource).toContain('auth.role === "store"');
    expect(pageSource).toContain('auth.role === "pack"');
    expect(pageSource).toContain('selectAppTab("pack-work")');
    expect(pageSource).toContain('selectAppTab(STORE_SETTINGS_TAB_ID)');
  });

  it("does not load a sales workspace package", () => {
    expect(pageSource).not.toContain("@hillkoffzerowaste/sales-workspace");
    expect(pageSource).not.toContain("SharedSalesWorkspace");
    expect(pageSource).not.toContain("sharedSalesAdapter");
    expect(pageSource).not.toContain("SHARED_SALES_VIEW_BY_TAB");
  });

  it("does not render retired sales or driver operation panels", () => {
    expect(pageSource).not.toContain("แดชบอร์ดการขาย");
    expect(pageSource).not.toContain("ข้อมูลลูกค้าเก่า");
    expect(pageSource).not.toContain("<DispatchDashboard");
    expect(pageSource).not.toContain("<VehicleInspectionReport");
    expect(pageSource).not.toContain("เลือกรับงาน");
    expect(pageSource).toContain('href="/admin/settings"');
  });

  it("bundles Kanit locally so production builds do not depend on Google Fonts", () => {
    expect(layoutSource).not.toContain('next/font/google');
    expect(layoutSource).toContain('@fontsource/kanit/400.css');
  });
});

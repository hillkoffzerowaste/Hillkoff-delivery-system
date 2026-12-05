import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const pageSource = (await readFile(new URL("../../app/page.jsx", import.meta.url), "utf8")).replaceAll("\r\n", "\n");

describe("preparation route UI in app/page.jsx", () => {
  it("never offers the store route to sales or pack", () => {
    expect(pageSource).not.toContain('<option value="store_route">');
    expect(pageSource).not.toContain("ผ่านสโตร์ก่อน แล้วส่งห้องแพ็ค</option>");
    expect(pageSource).not.toContain("หรือให้สโตร์ตรวจสอบก่อน");
  });

  it("defaults new, reset and rerouted orders to direct_pack", () => {
    const defaults = pageSource.split('workflowType: "direct_pack", deliveryMethod: "company_driver", chiangmaiRoundCode: ""');
    expect(defaults.length - 1).toBe(2);
    expect(pageSource).not.toContain('workflowType: "store_route", deliveryMethod');
    expect(pageSource).not.toContain('workflowType: targetDeliveryMethod === "outstation" ? "direct_pack" : "store_route"');
    expect(pageSource).not.toContain('? "store_route" : order.workflowType');
    expect(pageSource).not.toMatch(/workflowType: "store_route" \}\)\)/);
  });

  it("keeps the pack urgent-order flow on direct_pack and removes sales rerouting", () => {
    expect(pageSource).toContain('workflowType: "direct_pack", chiangmaiRoundCode: ""');
    expect(pageSource).not.toContain("rerouteForm.deliveryMethod");
  });

  it("labels legacy store_route orders as old orders", () => {
    expect(pageSource).toContain("ผ่านสโตร์ (ออเดอร์เก่า)");
    expect(pageSource).not.toContain('"ผ่านสโตร์ก่อน" : "ส่งตรงห้องแพ็ค');
  });

  it("has no Grab / customer pickup or storefront screens left, only history labels", () => {
    for (const removed of ["pack-pickup", "storefront-pickup", "salesPickupOrders", "packPickupOrders", '<option value="grab_pickup">', '<option value="customer_pickup">']) {
      expect(pageSource).not.toContain(removed);
    }
    expect(pageSource).not.toContain("storefront");
  });

  it("only renders the pack store-checking strip when there are orders and drops return-to-store", () => {
    expect(pageSource).toContain('displayTab === "pack-work" && packStoreCheckingOrders.length > 0 && <section aria-label="สโตร์กำลังตรวจ"');
    expect(pageSource).not.toContain("พบปัญหา · ส่งกลับสโตร์ตรวจสอบ");
  });

  it("still surfaces driver-rework orders in the packing room", () => {
    expect(pageSource).toContain("ออเดอร์ต้องส่งแก้ไขจากคนขับ");
    expect(pageSource).toContain("packReworkOrders.map");
  });

  it("removes the dead store-work and store-pickup code but keeps store booking entry", () => {
    for (const dead of ["storeWorkSubtab", "isStoreBookingEntryView", "storeWorkOrders", "storePickupOrders", '"store-work"', '"store-pickup"']) {
      expect(pageSource, dead).not.toContain(dead);
    }
    expect(pageSource).toContain('["store-booking", "store-online"].includes(displayTab)');
    expect(pageSource).toContain("addStoreDraftRow(type)");
    expect(pageSource).toContain("+ เพิ่มรายการ");
  });
});

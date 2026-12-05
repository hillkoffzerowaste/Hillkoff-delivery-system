import { describe, expect, it } from "vitest";
import {
  INITIAL_CUSTOMER_RESULTS_LIMIT,
  getOrdersSyncMode,
  needsActiveOrdersQuery,
  needsRouteTasksRealtime,
  shouldPauseFirestoreSync
} from "../../lib/firestoreReadPolicy.js";

describe("Firestore read policy", () => {
  it("keeps operational tabs realtime but makes KPI tabs snapshot-only", () => {
    expect(getOrdersSyncMode("store-work")).toBe("realtime");
    expect(getOrdersSyncMode("sales-outstation")).toBe("realtime");
    expect(getOrdersSyncMode("store-dashboard")).toBe("snapshot");
    expect(getOrdersSyncMode("pack-dashboard")).toBe("snapshot");
    expect(getOrdersSyncMode("reports")).toBe("none");
    expect(getOrdersSyncMode("settings")).toBe("none");
  });

  it("pauses hidden non-driver Firestore sync without pausing driver work", () => {
    expect(shouldPauseFirestoreSync({ isVisible: false, role: "sales" })).toBe(true);
    expect(shouldPauseFirestoreSync({ isVisible: false, role: "store" })).toBe(true);
    expect(shouldPauseFirestoreSync({ isVisible: false, role: "driver" })).toBe(false);
    expect(shouldPauseFirestoreSync({ isVisible: true, role: "sales" })).toBe(false);
  });

  it("limits the initial customer list while leaving historical search on demand", () => {
    expect(INITIAL_CUSTOMER_RESULTS_LIMIT).toBe(200);
  });

  it("skips active-orders query on dashboard and report tabs where recent-orders already covers the screen", () => {
    expect(needsActiveOrdersQuery("store-dashboard")).toBe(false);
    expect(needsActiveOrdersQuery("pack-dashboard")).toBe(false);
    expect(needsActiveOrdersQuery("reports")).toBe(false);
    expect(needsRouteTasksRealtime("reports")).toBe(false);
    // operational tabs must still attach active-orders
    expect(needsActiveOrdersQuery("sales")).toBe(true);
    expect(needsActiveOrdersQuery("dispatch")).toBe(true);
    expect(needsActiveOrdersQuery("store-work")).toBe(true);
    expect(needsActiveOrdersQuery("driver")).toBe(true);
  });

  it("does not attach orders listeners on the store transfer, audit, overview and settings tabs", () => {
    for (const tab of ["store-transfer", "store-audit", "store-overview", "store-settings"]) {
      expect(needsActiveOrdersQuery(tab)).toBe(false);
      expect(getOrdersSyncMode(tab)).toBe("none");
    }
  });

  it("keeps daily reports scoped to the selected date instead of an implicit month", async () => {
    const { selectedReportDateRange } = await import("../../lib/firestoreReadPolicy.js");
    expect(selectedReportDateRange({ mode: "single", date: "2026-09-30", startDate: "2026-09-01", endDate: "2026-09-30" }))
      .toEqual({ from: "2026-09-30", to: "2026-09-30" });
    expect(selectedReportDateRange({ mode: "range", date: "2026-09-30", startDate: "2026-09-01", endDate: "2026-09-30" }))
      .toEqual({ from: "2026-09-01", to: "2026-09-30" });
  });
});

it("keeps shortage tracking independent from active orders", () => {
  expect(needsActiveOrdersQuery("store-shortage")).toBe(false);
  expect(getOrdersSyncMode("store-shortage")).toBe("none");
  for (const tab of ["store-claims", "store-production", "store-supplier-shortage"]) {
    expect(needsActiveOrdersQuery(tab)).toBe(false);
    expect(getOrdersSyncMode(tab)).toBe("none");
  }
});

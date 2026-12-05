import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const pageSource = readFileSync(resolve(process.cwd(), "app/page.jsx"), "utf8");

describe("driver vehicle page retirement", () => {
  it("removes the vehicle start form and daily inspection page from the app", () => {
    expect(pageSource).not.toContain("submitDailyVehicleStart");
    expect(pageSource).not.toContain('displayTab === "driver-sop"');
    expect(pageSource).not.toContain("ก่อนใช้งานแอพประจำวัน");
  });
});

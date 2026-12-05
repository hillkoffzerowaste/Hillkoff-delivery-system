import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";

const pageSource = await readFile(new URL("../../app/page.jsx", import.meta.url), "utf8");

describe("route task persistence guards", () => {
  it("does not render the retired driver branch-route actions", () => {
    expect(pageSource).not.toContain('displayTab === "driver-route"');
    expect(pageSource).not.toContain("shareRouteTaskStopToLine");
  });

  it("removes a route task from the retry queue only after a successful write", () => {
    const effectStart = pageSource.indexOf("const entries = [...routeTasksToSyncRef.current]");
    const effectEnd = pageSource.indexOf("const getCurrentLocationOnce", effectStart);
    const effect = pageSource.slice(effectStart, effectEnd);

    expect(effect).toContain("if (saved.ok)");
    expect(effect).toMatch(/if \(saved\.ok\)[\s\S]*routeTasksToSyncRef\.current\.delete/);
    expect(effect).not.toMatch(/ids\.forEach\(\(id\) => routeTasksToSyncRef\.current\.delete/);
  });
});

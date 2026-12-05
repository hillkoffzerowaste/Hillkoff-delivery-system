import { describe, expect, it } from "vitest";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { config, proxy } from "../../proxy";

const matches = (url) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });

describe("interactive login routes", () => {
  it.each(["/api/auth/login", "/api/auth/google/start", "/api/auth/google/verify"])("retires %s", async (url) => {
    expect(matches(url)).toBe(true);
    const response = proxy(new Request(`http://localhost${url}`, { method: "POST" }));
    expect(response.status).toBe(410);
  });

  it.each(["/", "/admin/settings", "/api/auth/validate", "/api/auth/admin-settings", "/api/line/webhook", "/track", "/order-review"])("leaves %s available", (url) => {
    expect(matches(url)).toBe(false);
  });
});

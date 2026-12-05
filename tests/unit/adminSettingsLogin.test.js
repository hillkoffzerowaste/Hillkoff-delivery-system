import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ limits: new Map(), decoded: null, createCustomToken: vi.fn() }));

vi.mock("../../lib/firebaseAdmin.js", () => ({
  getAdminAuth: () => ({ createCustomToken: state.createCustomToken, verifyIdToken: async () => state.decoded }),
  getAdminDb: () => ({
    collection: (name) => {
      if (name !== "login_rate_limits") throw new Error("Unexpected collection");
      return { doc: (id) => id };
    },
    runTransaction: async (run) => run({
      get: async (id) => ({ data: () => state.limits.get(id) }),
      set: (id, value) => { state.limits.set(id, value); }
    })
  })
}));

function request(path, init = {}) {
  return new Request(`http://localhost${path}`, init);
}

async function login(username, password, forwardedFor = "192.0.2.1, 192.0.2.100") {
  const { POST } = await import("../../app/api/auth/admin-settings/route.js");
  return POST(request("/api/auth/admin-settings", {
    method: "POST",
    headers: { "X-Forwarded-For": forwardedFor },
    body: JSON.stringify({ username, password })
  }));
}

describe("admin settings sign-in", () => {
  beforeEach(() => {
    state.limits.clear();
    state.decoded = null;
    state.createCustomToken.mockReset().mockResolvedValue("custom-token");
    vi.stubEnv("ADMIN_SETTINGS_PASSWORD", "test-only-password");
  });

  it("issues a Firebase token for the dedicated settings identity", async () => {
    const result = await login("dev01", "test-only-password");
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ ok: true, customToken: "custom-token" });
    expect(state.createCustomToken).toHaveBeenCalledWith("hillkoff-admin-settings", { adminSettings: true });
  });

  it("requires configured credentials", async () => {
    vi.stubEnv("ADMIN_SETTINGS_PASSWORD", "");
    expect((await login("dev01", "")).status).toBe(503);
    expect(state.createCustomToken).not.toHaveBeenCalled();
  });

  it("locks the account after repeated wrong passwords", async () => {
    for (let i = 0; i < 5; i++) expect((await login("dev01", "wrong")).status).toBe(401);
    expect((await login("dev01", "test-only-password")).status).toBe(429);
    expect(state.createCustomToken).not.toHaveBeenCalled();
  });

  it("requires the expected username", async () => {
    expect((await login("staff01", "test-only-password")).status).toBe(401);
    expect(state.createCustomToken).not.toHaveBeenCalled();
  });

  it("locks the requesting address even if its supplied prefix changes", async () => {
    for (let i = 1; i <= 5; i++) {
      expect((await login("dev01", "wrong", `198.51.100.${i}, 192.0.2.1, 192.0.2.100`)).status).toBe(401);
    }
    expect((await login("dev01", "wrong", "192.0.2.1, 192.0.2.100")).status).toBe(429);
    expect((await login("dev01", "test-only-password", "192.0.2.2, 192.0.2.100")).status).toBe(200);
  });

  it("restricts the dedicated identity to settings APIs", async () => {
    const { requireProfile } = await import("../../lib/workflowAuth.js");
    state.decoded = { uid: "hillkoff-admin-settings", adminSettings: true, auth_time: Math.floor(Date.now() / 1000), firebase: { sign_in_provider: "custom" } };
    const headers = { Authorization: "Bearer firebase-id-token" };
    await expect(requireProfile(request("/api/admin/users", { headers }), ["admin"])).resolves.toMatchObject({
      profile: { role: "admin", name: "dev01" }
    });
    await expect(requireProfile(request("/api/orders/workflow", { headers }), ["admin"])).rejects.toMatchObject({ status: 403 });
    state.decoded.adminSettings = false;
    await expect(requireProfile(request("/api/admin/users", { headers }), ["admin"])).rejects.toMatchObject({ status: 403 });
  });
});

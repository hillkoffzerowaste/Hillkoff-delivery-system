import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ uid: "admin-1", db: null, authUpdates: [] }));

vi.mock("../../lib/workflowAuth.js", () => ({
  requireProfile: async () => ({ profile: { uid: state.uid, role: "admin", email: "online_marketing@hillkoff.com" }, db: state.db }),
  isAdminEmail: (email) => email === "admin@staff.hillkoff.local",
  errorResponse: (error) => Response.json({ ok: false, error: error.message }, { status: error.status || 500 })
}));
vi.mock("../../lib/firebaseAdmin.js", () => ({
  getAdminAuth: () => ({
    getUser: async (uid) => ({ uid, email: state.db.docs.get(uid)?.email }),
    updateUser: async (uid, update) => { state.authUpdates.push({ uid, update }); }
  })
}));

function createDb(initial) {
  const docs = new Map(Object.entries(initial));
  return {
    docs,
    collection: () => ({
      doc: (id) => ({
        get: async () => ({ data: () => docs.get(id) }),
        set: async (patch) => docs.set(id, { ...docs.get(id), ...patch })
      })
    })
  };
}

async function patchUser(body) {
  const { PATCH } = await import("../../app/api/admin/users/route.js");
  return PATCH(new Request("http://localhost/api/admin/users", {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Authorization: "Bearer test" },
    body: JSON.stringify(body)
  }));
}

describe("admin staff account PATCH", () => {
  beforeEach(() => {
    state.authUpdates = [];
    state.uid = "admin-1";
    state.db = createDb({ "staff-1": { role: "store", name: "สโตร์หนึ่ง", active: false } });
  });

  it("does not re-enable a disabled account when only the name is edited", async () => {
    const response = await patchUser({ uid: "staff-1", name: "สโตร์หนึ่ง แก้ชื่อ" });

    expect(response.status).toBe(200);
    // Firestore ยังปิดอยู่
    expect(state.db.docs.get("staff-1").active).toBe(false);
    // และต้องไม่มีการส่ง disabled: false ไปปลดแบนใน Firebase Auth
    expect(state.authUpdates).toHaveLength(1);
    expect(state.authUpdates[0].update).toEqual({ displayName: "สโตร์หนึ่ง แก้ชื่อ" });
    expect(state.authUpdates[0].update).not.toHaveProperty("disabled");
  });

  it("disables the auth account when active is explicitly set to false", async () => {
    const response = await patchUser({ uid: "staff-1", active: false });

    expect(response.status).toBe(200);
    expect(state.authUpdates[0].update).toEqual({ disabled: true });
  });

  it("re-enables the auth account when active is explicitly set to true", async () => {
    const response = await patchUser({ uid: "staff-1", active: true });

    expect(response.status).toBe(200);
    expect(state.db.docs.get("staff-1").active).toBe(true);
    expect(state.authUpdates[0].update).toEqual({ disabled: false });
  });

  it("skips the auth write entirely when neither name nor active changed", async () => {
    const response = await patchUser({ uid: "staff-1" });

    expect(response.status).toBe(200);
    expect(state.authUpdates).toHaveLength(0);
  });

  it("rejects a request with no uid", async () => {
    const response = await patchUser({ name: "x" });

    expect(response.status).toBe(400);
    expect(state.authUpdates).toHaveLength(0);
  });

  it("allows the settings admin to update a store/pack account", async () => {
    state.uid = "hillkoff-admin-settings";
    expect((await patchUser({ uid: "staff-1", active: true })).status).toBe(200);
  });

  it("does not let the settings admin change legacy accounts or admin email accounts", async () => {
    state.uid = "hillkoff-admin-settings";
    state.db.docs.set("legacy", { role: "driver" });
    state.db.docs.set("allowlisted", { role: "pack", email: "admin@staff.hillkoff.local" });
    expect((await patchUser({ uid: "legacy", active: true })).status).toBe(404);
    expect((await patchUser({ uid: "allowlisted", active: true })).status).toBe(404);
    expect(state.authUpdates).toHaveLength(0);
  });
});

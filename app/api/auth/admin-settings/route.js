import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import { getAdminAuth, getAdminDb } from "../../../../lib/firebaseAdmin";
import { ADMIN_SETTINGS_UID, ADMIN_SETTINGS_USERNAME } from "../../../../lib/adminSettingsIdentity";
import { errorResponse, requireProfile } from "../../../../lib/workflowAuth";

export const runtime = "nodejs";

const WINDOW_MS = 15 * 60_000;
const MAX_FAILURES = 5;
const NO_STORE = { "Cache-Control": "no-store" };

function hash(value) {
  return createHash("sha256").update(value).digest();
}

export async function GET(request) {
  try {
    const { profile } = await requireProfile(request, ["admin"]);
    if (profile.uid !== ADMIN_SETTINGS_UID) return Response.json({ ok: false }, { status: 403, headers: NO_STORE });
    return Response.json({ ok: true }, { headers: NO_STORE });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request) {
  const configuredPassword = process.env.ADMIN_SETTINGS_PASSWORD;
  if (!configuredPassword) {
    return Response.json({ ok: false, error: "ระบบเข้าสู่หน้าตั้งค่ายังไม่พร้อมใช้งาน" }, { status: 503, headers: NO_STORE });
  }

  let body;
  try { body = await request.json(); }
  catch { return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400, headers: NO_STORE }); }

  const username = typeof body?.username === "string" ? body.username.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";
  if (username !== ADMIN_SETTINGS_USERNAME || !password || password.length > 256) {
    return Response.json({ ok: false, error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }, { status: 401, headers: NO_STORE });
  }

  try {
    const matches = timingSafeEqual(hash(password), hash(configuredPassword));
    const db = getAdminDb();
    // The Google load balancer appends the connecting address and its own address in that order.
    const forwarded = request.headers.get("x-forwarded-for")?.split(",").at(-2)?.trim() || "";
    const clientKey = createHmac("sha256", configuredPassword).update(isIP(forwarded) ? forwarded : "unknown").digest("hex");
    const ref = db.collection("login_rate_limits").doc(`${ADMIN_SETTINGS_UID}-${clientKey}`);
    const status = await db.runTransaction(async (transaction) => {
      const now = Date.now();
      const current = (await transaction.get(ref)).data() || {};
      if (current.lockedUntilMs > now) return 429;
      if (matches) {
        if (current.failedAttempts) transaction.set(ref, { failedAttempts: 0, windowStartedAtMs: 0, lockedUntilMs: 0 });
        return 200;
      }
      const inWindow = current.windowStartedAtMs > now - WINDOW_MS;
      const failedAttempts = (inWindow ? current.failedAttempts : 0) + 1;
      transaction.set(ref, {
        failedAttempts,
        windowStartedAtMs: inWindow ? current.windowStartedAtMs : now,
        lockedUntilMs: failedAttempts >= MAX_FAILURES ? now + WINDOW_MS : 0
      });
      return 401;
    });
    if (status === 429) {
      return Response.json({ ok: false, error: "ลองเข้าสู่ระบบใหม่ในอีก 15 นาที" }, { status, headers: NO_STORE });
    }
    if (status === 401) {
      return Response.json({ ok: false, error: "ชื่อผู้ใช้หรือรหัสผ่านไม่ถูกต้อง" }, { status, headers: NO_STORE });
    }
    const customToken = await getAdminAuth().createCustomToken(ADMIN_SETTINGS_UID, { adminSettings: true });
    return Response.json({ ok: true, customToken }, { headers: NO_STORE });
  } catch (error) { return errorResponse(error); }
}

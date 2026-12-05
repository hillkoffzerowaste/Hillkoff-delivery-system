import { getAdminDb } from "../../../../lib/firebaseAdmin";
import { processPackEvents } from "../../../../lib/linePackEvents";
import { forwardLineEvents, searchScanToSheet, summarizeScanToSheet } from "../../../../lib/lineRelay";
import { replyLineCard, replyLinePackMenu, replyLineTextForChannel, identifyLineChannel } from "../../../../lib/lineOa";

export const runtime = "nodejs";

export async function POST(request) {
  const rawBody = await request.text();
  if (Buffer.byteLength(rawBody, "utf8") > 1024 * 1024) {
    return Response.json({ ok: false, error: "Payload too large" }, { status: 413 });
  }
  const signature = request.headers.get("x-line-signature") || "";
  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return Response.json({ ok: false, error: "Invalid JSON" }, { status: 400 });
  }

  // LINE's console verification probe is an empty event batch without a signature.
  // It carries no user data and must not bypass validation for real webhook events.
  const verificationProbe = !signature && Array.isArray(payload?.events) && payload.events.length === 0;
  const channel = verificationProbe ? "pack" : identifyLineChannel(rawBody, signature);
  if (!verificationProbe && !channel) {
    return Response.json({ ok: false, error: "Invalid LINE signature" }, { status: 401 });
  }

  const events = Array.isArray(payload?.events) ? payload.events : [];
  if (!events.length) return Response.json({ ok: true });

  if (channel === "store") {
    const allowedGroups = new Set((process.env.STORE_LINE_ALLOWED_GROUP_IDS || "").split(",").map((s) => s.trim()).filter(Boolean));
    for (const event of events) {
      if (event?.type !== "message" || event.message?.type !== "text" || !event.replyToken) continue;
      const groupId = event.source?.type === "group" ? String(event.source.groupId || "") : "";
      const text = String(event.message.text || "").trim();
      if (text !== "/รหัสกลุ่ม" || !groupId) continue;
      await replyLineTextForChannel(event.replyToken, `รหัสกลุ่มนี้: ${groupId}\nให้ผู้ดูแลเพิ่มรหัสนี้ใน STORE_LINE_ALLOWED_GROUP_IDS เพื่อเปิดบอทสโตร์`, "store");
    }
    return Response.json({ ok: true, channel: "store" });
  }

  const allowedGroups = new Set((process.env.LINE_ALLOWED_GROUP_IDS || "").split(",").map(s => s.trim()).filter(Boolean));
  const result = await processPackEvents({ events, allowedGroups, getDb: getAdminDb, reply: replyLineCard, replyMenu: replyLinePackMenu, scanSearch: searchScanToSheet, scanSummary: summarizeScanToSheet });
  const relayEvents = events.filter((event) => (
    event?.source?.type === "group" && allowedGroups.has(String(event.source.groupId || ""))
  ));
  await forwardLineEvents(relayEvents);
  return Response.json(result, { status: result.ok ? 200 : 500 });
}

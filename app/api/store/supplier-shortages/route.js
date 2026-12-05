import { errorResponse, requireProfile } from "../../../../lib/workflowAuth";
import { RECORD_READ_LIMIT, recordHistory } from "../../../../lib/storeClaimsProduction.js";
import { STORE_SUPPLIER_SHORTAGES_COLLECTION, validateSupplierShortage } from "../../../../lib/storeSupplierShortages.js";
import { fail, publicRecord, readBody, requestRange, validDocId } from "../../../../lib/storeRecordRoute.js";

export const runtime = "nodejs";

async function readCapped(query) {
  const snap = await query.limit(RECORD_READ_LIMIT + 1).get();
  if (snap.docs.length > RECORD_READ_LIMIT) throw fail("ข้อมูลมากเกินขีดจำกัด กรุณาเลือกช่วงให้สั้นลง", 422);
  return snap.docs.map((doc) => ({ ...doc.data(), id: doc.id }));
}

// GET ?from&to — every record not received yet (whatever its date) plus the ones whose PR date is in the range.
// Open records keep receivedDate "" and live ones deletedAt "", so the open read needs equality filters only (no composite index).
export async function GET(request) {
  try {
    const { db } = await requireProfile(request, ["store", "admin"]);
    const range = requestRange(new URL(request.url).searchParams);
    const [open, inRange, legacyInRange] = await Promise.all([
      readCapped(db.collection(STORE_SUPPLIER_SHORTAGES_COLLECTION).where("receivedDate", "==", "").where("deletedAt", "==", "")),
      readCapped(db.collection(STORE_SUPPLIER_SHORTAGES_COLLECTION).where("prDate", ">=", range.from).where("prDate", "<=", range.to).orderBy("prDate")),
      // Records saved under the older shape have no prDate (only shortageDate); without this they would vanish once received.
      readCapped(db.collection(STORE_SUPPLIER_SHORTAGES_COLLECTION).where("shortageDate", ">=", range.from).where("shortageDate", "<=", range.to).orderBy("shortageDate"))
    ]);
    const rows = [...new Map([...open, ...inRange, ...legacyInRange].map((row) => [row.id, row])).values()].filter((row) => !row.deletedAt);
    const dateOf = (row) => String(row.prDate || row.shortageDate || "");
    rows.sort((a, b) => dateOf(b).localeCompare(dateOf(a)) || String(b.createdAt).localeCompare(String(a.createdAt)));
    return Response.json({ ok: true, data: { from: range.from, to: range.to, items: rows.map(publicRecord) } });
  } catch (error) {
    return errorResponse(error);
  }
}

// POST { requestId, record } — `requestId` becomes the document id so a retried save returns the stored record.
export async function POST(request) {
  try {
    const { db, profile } = await requireProfile(request, ["store"]);
    const body = await readBody(request);
    const requestId = String(body.requestId || "");
    if (!/^[a-zA-Z0-9_-]{8,80}$/.test(requestId)) throw fail("คำขอไม่ถูกต้อง กรุณาลองใหม่");
    const checked = validateSupplierShortage(body.record);
    if (!checked.ok) throw fail(checked.error);
    const ref = db.collection(STORE_SUPPLIER_SHORTAGES_COLLECTION).doc(requestId);
    const now = new Date().toISOString();
    const created = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (snap.exists) {
        const stored = snap.data();
        if (stored.deletedAt) throw fail("คำขอนี้ถูกใช้ไปแล้ว กรุณาโหลดหน้าใหม่แล้วบันทึกอีกครั้ง", 409);
        return publicRecord({ ...stored, id: requestId });
      }
      const doc = { ...checked.value, createdAt: now, updatedAt: now, createdBy: profile.name || profile.email || "", createdByUid: profile.uid, deletedAt: "", history: [recordHistory("created", profile, now)] };
      tx.set(ref, doc);
      return publicRecord({ ...doc, id: requestId });
    });
    return Response.json({ ok: true, data: created });
  } catch (error) {
    return errorResponse(error);
  }
}

// PATCH { id, baseUpdatedAt, record } — replace the content.
export async function PATCH(request) {
  try {
    const { db, profile } = await requireProfile(request, ["store"]);
    const body = await readBody(request);
    if (!validDocId(body.id)) throw fail("ไม่พบรายการ", 404);
    const ref = db.collection(STORE_SUPPLIER_SHORTAGES_COLLECTION).doc(body.id);
    const now = new Date().toISOString();
    const saved = await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const old = snap.exists ? snap.data() : null;
      if (!old || old.deletedAt) throw fail("ไม่พบรายการ", 404);
      if (old.updatedAt !== body.baseUpdatedAt) throw fail("รายการถูกแก้ไขไปแล้ว กรุณาโหลดใหม่", 409);
      const checked = validateSupplierShortage(body.record, { keep: old });
      if (!checked.ok) throw fail(checked.error);
      const patch = { ...checked.value, updatedAt: now, updatedBy: profile.name || profile.email || "", updatedByUid: profile.uid, history: [...(old.history || []), recordHistory("updated", profile, now)] };
      tx.update(ref, patch);
      return publicRecord({ ...old, ...patch, id: body.id });
    });
    return Response.json({ ok: true, data: saved });
  } catch (error) {
    return errorResponse(error);
  }
}

// DELETE { id, reason } — soft delete.
export async function DELETE(request) {
  try {
    const { db, profile } = await requireProfile(request, ["store"]);
    const body = await readBody(request);
    if (!validDocId(body.id)) throw fail("ไม่พบรายการ", 404);
    const reason = String(body.reason || "").trim();
    if (!reason) throw fail("กรุณาระบุเหตุผลที่ลบ");
    const ref = db.collection(STORE_SUPPLIER_SHORTAGES_COLLECTION).doc(body.id);
    const now = new Date().toISOString();
    await db.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      const old = snap.exists ? snap.data() : null;
      if (!old || old.deletedAt) throw fail("ไม่พบรายการ", 404);
      tx.update(ref, { deletedAt: now, deletedBy: profile.name || profile.email || "", updatedAt: now, history: [...(old.history || []), recordHistory("deleted", profile, now, reason)] });
    });
    return Response.json({ ok: true, data: { id: body.id } });
  } catch (error) {
    return errorResponse(error);
  }
}

import { errorResponse, requireProfile } from "../../../../lib/workflowAuth";
import { bangkokDayRange, bangkokMonthRange } from "../../../../lib/storeFormat";
import { readStoreDailyReport, readStoreMonthlyReport } from "../../../../lib/storeDailyReportRead";

export const runtime = "nodejs";

const fail = (message, status) => Response.json({ ok: false, error: message }, { status });

export async function GET(request) {
  try {
    const { db } = await requireProfile(request, ["store", "admin"]);
    const params = new URL(request.url).searchParams;
    const fresh = params.get("fresh") === "1";
    if (params.has("month")) {
      const month = params.get("month");
      if (!bangkokMonthRange(month)) return fail("เดือนไม่ถูกต้อง", 400);
      const data = await readStoreMonthlyReport(db, month, { fresh });
      return Response.json({ ok: true, data });
    }
    const date = params.get("date");
    if (!bangkokDayRange(date)) return fail("วันที่ไม่ถูกต้อง", 400);
    const data = await readStoreDailyReport(db, date, { fresh });
    return Response.json({ ok: true, data });
  } catch (error) {
    return errorResponse(error);
  }
}

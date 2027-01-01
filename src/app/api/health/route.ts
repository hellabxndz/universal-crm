import { sql } from "drizzle-orm";
import { authDb, unscopedAppDb } from "@/db";
import { errorFields, log } from "@/lib/log";

export const dynamic = "force-dynamic";

/** For uptime monitors: 200 only when the app can really reach its database. */
export async function GET() {
  try {
    await Promise.all([unscopedAppDb().execute(sql`select 1`), authDb().execute(sql`select 1`)]);
    return Response.json({ ok: true });
  } catch (e) {
    log("error", "health.failed", errorFields(e));
    return Response.json({ ok: false }, { status: 503 });
  }
}

import "server-only";
import { sql } from "drizzle-orm";
import { authDb } from "@/db";
import { UserError } from "./errors";

/** Fixed window, counted in Postgres so it holds across every server instance. */
export async function underLimit(key: string, limit: number, windowSeconds: number) {
  const k = key.slice(0, 300);
  const [row] = await authDb().execute<{ count: number }>(sql`
    insert into rate_limits as r (key, count, reset_at) values (${k}, 1, now() + make_interval(secs => ${windowSeconds}))
    on conflict (key) do update set
      count = case when r.reset_at <= now() then 1 else r.count + 1 end,
      reset_at = case when r.reset_at <= now() then excluded.reset_at else r.reset_at end
    returning count`);
  if (Math.random() < 0.01) await authDb().execute(sql`delete from rate_limits where reset_at < now()`);
  return (row?.count ?? Infinity) <= limit;
}

export async function enforceLimits(...limits: [key: string, limit: number, windowSeconds: number][]) {
  for (const [key, limit, seconds] of limits) {
    if (!(await underLimit(key, limit, seconds))) throw new UserError("Too many attempts. Wait a few minutes and try again.");
  }
}

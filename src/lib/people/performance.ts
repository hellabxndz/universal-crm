import "server-only";
import { sql } from "drizzle-orm";
import { schema } from "@/db";
import type { Role } from "@/db/schema";
import { inModule } from "@/lib/modules/config";
import type { Actor } from "@/lib/workspace/audit";

const { memberships, users, jobs, jobTime, appointments, appointmentPeople, leads, estimates, followUps, tasks, tenantSettings } = schema;

export type Performance = {
  userId: string; name: string; role: Role; active: boolean;
  jobsDone: number; minutes: number; visits: number; won: number; lost: number; wonCents: number; approved: number; approvedCents: number; tasksDone: number; tasksLate: number;
};

/**
 * What each person did between two dates, both included, counted from the records themselves. A finished job
 * counts for everyone who was booked on it or clocked time. Won leads count for whoever they were assigned to,
 * approved estimates for whoever wrote them. Late tasks are as of now. Without `userId`, the whole team.
 */
export const performance = (actor: Actor, from: string, to: string, userId?: string) =>
  inModule(actor, userId === actor.userId ? "staff.own" : "staff.manage", async (tx, config): Promise<Performance[]> => {
    const on = config.modules;
    const only = (x: boolean) => (x ? sql`` : sql`false and`);
    const rows = await tx.execute<Omit<Performance, "userId"> & { user_id: string }>(sql`
      with r as materialized (select (${from}::date)::timestamp at time zone s.timezone as a, (${to}::date + 1)::timestamp at time zone s.timezone as b, (now() at time zone s.timezone)::date as today from ${tenantSettings} s),
      crew as (
        select distinct x.user_id, x.job_id from (
          select t.user_id, t.job_id from ${jobTime} t
          union all select p.user_id, v.job_id from ${appointmentPeople} p join ${appointments} v on v.id = p.appointment_id where v.cancelled_at is null and v.job_id is not null) x
        join ${jobs} j on j.id = x.job_id cross join r where j.status = 'completed' and j.completed_at >= r.a and j.completed_at < r.b)
      select m.user_id, u.name, m.role, m.status = 'active' as active,
        (select count(*) from crew c where ${only(on.jobs.enabled)} c.user_id = m.user_id)::int as "jobsDone",
        (select coalesce(round(sum(extract(epoch from least(coalesce(t.ended_at, now()), r.b) - greatest(t.started_at, r.a))) / 60), 0) from ${jobTime} t where ${only(on.jobs.enabled)} t.user_id = m.user_id and t.started_at < r.b and coalesce(t.ended_at, now()) > r.a)::int as minutes,
        (select count(*) from ${appointmentPeople} p join ${appointments} v on v.id = p.appointment_id where ${only(on.jobs.enabled)} p.user_id = m.user_id and v.cancelled_at is null and v.starts_at >= r.a and v.starts_at < least(r.b, now()))::int as visits,
        l.won, l.lost, l.cents as "wonCents", e.n as approved, e.cents as "approvedCents",
        ((select count(*) from ${tasks} t where t.completed_by = m.user_id and t.completed_at >= r.a and t.completed_at < r.b) + (select count(*) from ${followUps} f where f.completed_by = m.user_id and f.completed_at >= r.a and f.completed_at < r.b))::int as "tasksDone",
        ((select count(*) from ${tasks} t where t.assigned_to = m.user_id and t.completed_at is null and t.due_on < r.today) + (select count(*) from ${followUps} f where f.assigned_to = m.user_id and f.completed_at is null and f.due_on < r.today))::int as "tasksLate"
      from ${memberships} m join ${users} u on u.id = m.user_id cross join r
        cross join lateral (select count(*) filter (where x.status = 'won')::int as won, count(*) filter (where x.status = 'lost')::int as lost, coalesce(sum(x.value_cents) filter (where x.status = 'won'), 0)::float8 as cents
          from ${leads} x where ${only(on.sales.enabled)} x.assigned_to = m.user_id and x.closed_at >= r.a and x.closed_at < r.b) l
        cross join lateral (select count(*)::int as n, coalesce(sum(x.total_cents), 0)::float8 as cents
          from ${estimates} x where ${only(on.billing.enabled)} x.created_by = m.user_id and x.status = 'approved' and x.decided_at >= r.a and x.decided_at < r.b) e
      ${userId ? sql`where m.user_id = ${userId}` : sql``} order by u.name, m.user_id`);
    return rows.map(({ user_id, ...p }) => ({ userId: user_id, ...p })).filter((p) => p.active || userId || p.jobsDone || p.minutes || p.won || p.approved || p.tasksDone);
  });

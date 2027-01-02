import "server-only";
import { sql } from "drizzle-orm";
import { schema, type Tx } from "@/db";
import type { Role } from "@/db/schema";
import { UserError } from "@/lib/errors";
import { inModule } from "@/lib/modules/config";
import { can } from "@/lib/permissions";
import { writeAudit, type Actor } from "@/lib/workspace/audit";
import { memberName } from "./hours";

const { leads, followUps, tasks, appointments, appointmentPeople, jobs, leadForms, memberships } = schema;
export type OpenWork = { leads: number; followUps: number; tasks: number; visits: number; forms: number };
export const totalWork = (w: OpenWork) => w.leads + w.followUps + w.tasks + w.visits + w.forms;

const ahead = sql`a.cancelled_at is null and a.ends_at > now() and (a.job_id is null or exists (select 1 from ${jobs} j where j.id = a.job_id and j.status in ('open', 'in_progress')))`;

const count = async (tx: Tx, userId: string) =>
  (await tx.execute<OpenWork>(sql`select
    (select count(*) from ${leads} x where x.assigned_to = ${userId} and x.status = 'open')::int as leads,
    (select count(*) from ${followUps} x where x.assigned_to = ${userId} and x.completed_at is null)::int as "followUps",
    (select count(*) from ${tasks} x where x.assigned_to = ${userId} and x.completed_at is null)::int as tasks,
    (select count(*) from ${appointmentPeople} p join ${appointments} a on a.id = p.appointment_id where p.user_id = ${userId} and ${ahead})::int as visits,
    (select count(*) from ${leadForms} x where x.assigned_to = ${userId})::int as forms`))[0]!;

/** What would be left without anyone if this person stopped today. */
export const openWork = (actor: Actor, userId: string) => inModule(actor, "staff.manage", (tx) => count(tx, userId));

/** Gives all of it to one other person, for when someone leaves or is away for long. Finished work keeps its name. */
export const handOver = (actor: Actor, from: string, to: string) =>
  inModule(actor, "staff.manage", async (tx) => {
    if (from === to) throw new UserError("Choose someone else to take it over.");
    const [name, other] = [await memberName(tx, from), await memberName(tx, to)];
    const [m] = await tx.execute<{ role: Role; status: string }>(sql`select role, status from ${memberships} where user_id = ${to}`);
    if (m?.status !== "active") throw new UserError(`${other} doesn't have access any more. Choose someone else.`);
    const work = await count(tx, from);
    // Only owners and administrators change website forms, so for a manager those stay.
    if (!can(actor.role, "config.manage")) work.forms = 0;
    if (!totalWork(work)) throw new UserError(`${name} has no open work to hand over.`);
    // A technician can't open leads or the customer list, so they can't be left holding them.
    const leadVisits = (await tx.execute(sql`select 1 from ${appointmentPeople} p join ${appointments} a on a.id = p.appointment_id where p.user_id = ${from} and a.lead_id is not null and ${ahead} limit 1`)).length;
    if (!can(m.role, "leads.view") && (work.leads || work.followUps || work.forms || leadVisits)) throw new UserError(`${other} is a technician and can't open leads or follow-ups. Choose someone from the office.`);
    await tx.execute(sql`update ${leads} set assigned_to = ${to}, updated_at = now() where assigned_to = ${from} and status = 'open'`);
    await tx.execute(sql`update ${followUps} set assigned_to = ${to} where assigned_to = ${from} and completed_at is null`);
    await tx.execute(sql`update ${tasks} set assigned_to = ${to} where assigned_to = ${from} and completed_at is null`);
    if (work.forms) await tx.execute(sql`update ${leadForms} set assigned_to = ${to} where assigned_to = ${from}`);
    await tx.execute(sql`insert into ${appointmentPeople} (tenant_id, appointment_id, user_id) select p.tenant_id, p.appointment_id, ${to} from ${appointmentPeople} p join ${appointments} a on a.id = p.appointment_id where p.user_id = ${from} and ${ahead} on conflict do nothing`);
    await tx.execute(sql`delete from ${appointmentPeople} p using ${appointments} a where a.id = p.appointment_id and p.user_id = ${from} and ${ahead}`);
    await writeAudit(tx, actor, "staff.handed_over", { entityType: "person", entityId: from, details: { name, to: other, ...work } });
    return work;
  });

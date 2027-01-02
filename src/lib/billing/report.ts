import "server-only";
import { sql } from "drizzle-orm";
import { schema } from "@/db";
import { inModule } from "@/lib/modules/config";
import type { Actor } from "@/lib/workspace/audit";
import { isOverdue } from "./invoices";

const { invoices, invoiceLines, invoiceInstallments, payments, estimates, catalogItems, customers, tenantSettings } = schema;

/**
 * Money between two dates in the workspace's time zone, both included. Invoiced counts invoices issued in the
 * period that weren't voided. Collected counts payments received in it, less what was refunded from them.
 * What is owed is as of now, whatever the period.
 */
export const moneyReport = (actor: Actor, from: string, to: string) =>
  inModule(actor, "finance.view", async (tx) => {
    const issued = sql`i.status = 'issued' and i.issued_on between ${from}::date and ${to}::date`;
    const one = async <T extends Record<string, unknown>>(q: ReturnType<typeof sql>) => (await tx.execute<T>(q))[0]!;
    const invoiced = await one<{ n: number; total: number; tax: number }>(sql`select count(*)::int as n, coalesce(sum(i.total_cents), 0)::float8 as total, coalesce(sum(i.tax_cents), 0)::float8 as tax from ${invoices} i where ${issued}`);
    const collected = await one<{ total: number; refunded: number }>(sql`select coalesce(sum(p.amount_cents - p.refunded_cents), 0)::float8 as total, coalesce(sum(p.refunded_cents), 0)::float8 as refunded from ${payments} p where p.received_on between ${from}::date and ${to}::date`);
    const months = await tx.execute<{ month: string; invoiced: number; collected: number }>(sql`
      select to_char(m, 'YYYY-MM') as month,
        (select coalesce(sum(i.total_cents), 0) from ${invoices} i where ${issued} and date_trunc('month', i.issued_on) = m)::float8 as invoiced,
        (select coalesce(sum(p.amount_cents - p.refunded_cents), 0) from ${payments} p where p.received_on between ${from}::date and ${to}::date and date_trunc('month', p.received_on) = m)::float8 as collected
      from generate_series(date_trunc('month', ${from}::date), ${to}::date, interval '1 month') m order by m desc limit 60`);
    // Each line carries its part of the invoice's discount, so services add up to what was really charged before tax.
    const services = await tx.execute<{ name: string; n: number; total: number }>(sql`
      select coalesce(c.name, l.name) as name, count(distinct i.id)::int as n, round(sum(l.amount_cents * (i.subtotal_cents - i.discount_cents)::numeric / nullif(i.subtotal_cents, 0)))::float8 as total
      from ${invoiceLines} l join ${invoices} i on i.id = l.invoice_id left join ${catalogItems} c on c.id = l.catalog_item_id
      where ${issued} group by coalesce(c.id::text, lower(l.name)), coalesce(c.name, l.name) order by total desc nulls last limit 20`);
    const methods = await tx.execute<{ method: (typeof schema.PAYMENT_METHODS)[number]; n: number; total: number }>(sql`
      select p.method, count(*)::int as n, sum(p.amount_cents - p.refunded_cents)::float8 as total from ${payments} p where p.received_on between ${from}::date and ${to}::date group by p.method order by total desc`);
    // Every unpaid part of every installment, by how late it is. Payments settle the earliest installments first.
    const aging = await one<{ current: number; d30: number; d60: number; d90: number; older: number }>(sql`
      with parts as (
        select n.due_on, greatest(0, least(n.amount_cents, sum(n.amount_cents) over (partition by i.id order by n.position) - i.paid_cents)) as open
        from ${invoices} i join ${invoiceInstallments} n on n.invoice_id = i.id where i.status = 'issued' and i.paid_cents < i.total_cents),
      late as (select open, (now() at time zone s.timezone)::date - due_on as days from parts cross join ${tenantSettings} s)
      select coalesce(sum(open) filter (where days <= 0), 0)::float8 as current, coalesce(sum(open) filter (where days between 1 and 30), 0)::float8 as d30,
        coalesce(sum(open) filter (where days between 31 and 60), 0)::float8 as d60, coalesce(sum(open) filter (where days between 61 and 90), 0)::float8 as d90, coalesce(sum(open) filter (where days > 90), 0)::float8 as older from late`);
    const debtors = await tx.execute<{ id: string; name: string; owed: number; late: boolean }>(sql`
      select c.id, c.name, sum(invoices.total_cents - invoices.paid_cents)::float8 as owed, bool_or(${isOverdue}) as late from ${invoices} join ${customers} c on c.id = invoices.customer_id
      where invoices.status = 'issued' and invoices.paid_cents < invoices.total_cents group by c.id, c.name order by owed desc limit 20`);
    const quotes = await one<{ approved: number; declined: number; cents: number; waiting: number; waiting_cents: number }>(sql`
      select count(*) filter (where e.status = 'approved' and d.x)::int as approved, count(*) filter (where e.status = 'declined' and d.x)::int as declined, coalesce(sum(e.total_cents) filter (where e.status = 'approved' and d.x), 0)::float8 as cents,
        count(*) filter (where e.status = 'sent')::int as waiting, coalesce(sum(e.total_cents) filter (where e.status = 'sent'), 0)::float8 as waiting_cents
      from ${estimates} e cross join ${tenantSettings} s cross join lateral (select (e.decided_at at time zone s.timezone)::date between ${from}::date and ${to}::date as x) d`);
    return { invoiced, collected, months: [...months], services: [...services], methods: [...methods], aging, debtors: [...debtors], quotes };
  });

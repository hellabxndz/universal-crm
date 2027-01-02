import "server-only";
import { and, asc, desc, eq, gt, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import { schema, withPortal } from "@/db";
import { tenantUrl, type Client, type PublicTenant } from "@/lib/auth/service";
import { hashToken, newToken } from "@/lib/crypto";
import { objectKey } from "@/lib/customers/files";
import { emailConfigured, sendEmail } from "@/lib/email";
import { UserError } from "@/lib/errors";
import { optionalText, signature, text } from "@/lib/input";
import { PortalSettings, portalDefaults } from "@/lib/modules/registry";
import { enforceLimits } from "@/lib/rate-limit";
import { signDownload, storageConfigured } from "@/lib/storage";

// Everything here runs as a role that can read only the signed-in customer's own records, and only the
// columns meant for them. Changes go through database functions that work out who is asking themselves.
// `hash` is always the hash of the session in the visitor's cookie (src/lib/portal/context.ts).

const { tenantSettings, customers, customerAddresses, jobs, appointments, estimates, invoices, agreements, files, serviceRequests, portalMessages } = schema;
const tokenShape = /^[A-Za-z0-9_-]{43}$/;
const NOBODY = "";

// ------------------------------------------------------------------------- signing in

export const portalOpen = (tenantId: string) => withPortal(NOBODY, async (tx) => (await tx.execute<{ r: boolean }>(sql`select app.portal_open(${tenantId}) as r`))[0]!.r);

const Email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email.").max(254));

/**
 * The page answers the same way whoever asks, so it can't be used to find out who is a customer. Returns what
 * sends the email, to run after the answer is out: waiting for it would give the difference away.
 */
export async function askForLink(business: PublicTenant, rawEmail: string, client: Client) {
  const email = Email.parse(rawEmail);
  if (!emailConfigured()) throw new UserError(`Sign-in links can't be emailed right now. Ask ${business.name} to send you one.`);
  await enforceLimits([`portal-in:${client.ip ?? "unknown"}`, 20, 3600], [`portal-in:${business.id}:${email}`, 5, 3600]);
  const token = newToken();
  const known = await withPortal(NOBODY, async (tx) => (await tx.execute<{ r: boolean }>(sql`select app.portal_ask_link(${business.id}, ${email}, ${hashToken(token)}) as r`))[0]!.r);
  if (!known) return null;
  const url = `${await tenantUrl(business.id)}/portal/enter/${token}`;
  return () => sendEmail({ to: email, fromName: business.name, subject: `Sign in to ${business.name}`, text: `Open this link to sign in. It works once and expires in 30 minutes.\n\n${url}\n\nIf you didn't ask for it, ignore this email.` }, `portal-${hashToken(token).slice(0, 32)}`);
}

/** Whose link it is, without using it up: programs that check email open every link once. */
export async function peekLink(token: string) {
  if (!tokenShape.test(token)) return null;
  const [r] = await withPortal(NOBODY, (tx) => tx.execute<{ tenant_id: string; name: string }>(sql`select tenant_id, name from app.portal_link(${hashToken(token)})`));
  return r ? { tenantId: r.tenant_id, name: r.name } : null;
}

/** Uses the link up and returns the new session's token, or null when it no longer works. */
export async function enterPortal(token: string, client: Client) {
  await enforceLimits([`portal-enter:${client.ip ?? "unknown"}`, 60, 3600]);
  if (!tokenShape.test(token)) return null;
  const session = newToken();
  const ok = await withPortal(NOBODY, async (tx) => (await tx.execute<{ r: boolean }>(sql`select app.portal_enter(${hashToken(token)}, ${hashToken(session)}, ${client.ip}, ${client.userAgent}) as r`))[0]!.r);
  return ok ? session : null;
}

export type Me = { accountId: string; tenantId: string; name: string; email: string; writable: boolean; jobs: boolean; billing: boolean; staff: boolean; settings: PortalSettings };
export async function portalMe(hash: string): Promise<Me | null> {
  const me = (await withPortal(hash, (tx) => tx.execute<{ me: (Omit<Me, "settings"> & { settings: unknown }) | null }>(sql`select app.portal_me() as me`)))[0]?.me;
  return me ? { ...me, settings: PortalSettings.safeParse(me.settings).data ?? portalDefaults } : null;
}
export const leavePortal = (hash: string) => withPortal(hash, async (tx) => void (await tx.execute(sql`select app.portal_leave()`)));

// ---------------------------------------------------------------------------- reading

const day = sql`(now() at time zone (select s.timezone from tenant_settings s))::date`;
const visitFields = {
  id: appointments.id, jobId: appointments.jobId, title: sql<string | null>`coalesce(${appointments.title}, ${jobs.title})`, startsAt: appointments.startsAt, endsAt: appointments.endsAt,
  mine: isNotNull(appointments.portalAccountId), crew: sql<string[] | null>`app.portal_crew("appointments"."id")`,
};
export type Visit = { id: string; jobId: string | null; title: string | null; startsAt: Date; endsAt: Date; mine: unknown; crew: string[] | null };

export const portalHome = (hash: string) =>
  withPortal(hash, async (tx) => {
    const [settings] = await tx.select({ timezone: tenantSettings.timezone, phone: tenantSettings.supportPhone, email: tenantSettings.supportEmail }).from(tenantSettings);
    const visits = await tx.select(visitFields).from(appointments).leftJoin(jobs, eq(jobs.id, appointments.jobId))
      .where(and(gt(appointments.endsAt, sql`now()`), sql`(${jobs.id} is null or ${jobs.status} in ('open', 'in_progress'))`)).orderBy(asc(appointments.startsAt)).limit(10);
    const answer = await tx.select({ key: estimates.key, number: estimates.number, title: estimates.title, cents: estimates.totalCents, currency: estimates.currency }).from(estimates).where(and(eq(estimates.status, "sent"), sql`${estimates.validUntil} >= ${day}`)).orderBy(asc(estimates.number));
    const sign = await tx.select({ id: agreements.id, title: agreements.title }).from(agreements).where(eq(agreements.status, "sent")).orderBy(asc(agreements.createdAt));
    const owed = await tx.select({ key: invoices.key, number: invoices.number, title: invoices.title, left: sql<number>`(${invoices.totalCents} - ${invoices.paidCents})::float8`, currency: invoices.currency }).from(invoices).where(and(eq(invoices.status, "issued"), sql`${invoices.totalCents} > ${invoices.paidCents}`)).orderBy(asc(invoices.number));
    const [{ unread }] = (await tx.select({ unread: sql<number>`count(*)::int` }).from(portalMessages).where(and(eq(portalMessages.fromCustomer, false), sql`${portalMessages.readAt} is null`))) as [{ unread: number }];
    const requests = await tx.select({ id: serviceRequests.id, details: serviceRequests.details, status: serviceRequests.status, reply: serviceRequests.reply, jobId: serviceRequests.jobId, at: serviceRequests.createdAt }).from(serviceRequests).orderBy(desc(serviceRequests.createdAt)).limit(10);
    return { ...settings!, visits, answer, sign, owed, unread, requests };
  });

export const portalJobs = (hash: string) =>
  withPortal(hash, async (tx) => ({
    timezone: await zone(tx),
    rows: await tx.select({ id: jobs.id, number: jobs.number, title: jobs.title, status: jobs.status, completedAt: jobs.completedAt, next: sql<string | null>`(select min(a.starts_at)::text from appointments a where a.job_id = "jobs"."id" and a.ends_at > now())` })
      .from(jobs).orderBy(sql`${jobs.status} in ('completed', 'cancelled')`, desc(jobs.number)).limit(200),
  }));
const zone = async (tx: Parameters<Parameters<typeof withPortal>[1]>[0]) => (await tx.select({ timezone: tenantSettings.timezone }).from(tenantSettings))[0]!.timezone;

export const portalJob = (hash: string, id: string) =>
  withPortal(hash, async (tx) => {
    const [job] = await tx.select({
      id: jobs.id, number: jobs.number, title: jobs.title, scope: jobs.scope, asked: jobs.customerInstructions, status: jobs.status, report: jobs.report, completedAt: jobs.completedAt, signer: jobs.signerName, signedAt: jobs.signedAt,
      line1: customerAddresses.line1, line2: customerAddresses.line2, city: customerAddresses.city, region: customerAddresses.region, postalCode: customerAddresses.postalCode,
    }).from(jobs).leftJoin(customerAddresses, eq(customerAddresses.id, jobs.addressId)).where(eq(jobs.id, id));
    if (!job) return null;
    const visits = await tx.select(visitFields).from(appointments).leftJoin(jobs, eq(jobs.id, appointments.jobId)).where(eq(appointments.jobId, id)).orderBy(asc(appointments.startsAt)).limit(100);
    const shared = await tx.select({ id: files.id, name: files.name, phase: files.phase, previewType: files.previewType }).from(files).where(and(eq(files.jobId, id), isNotNull(files.sharedAt))).orderBy(asc(files.createdAt)).limit(200);
    const bills = await tx.select({ key: invoices.key, number: invoices.number, status: invoices.status, cents: invoices.totalCents, paid: invoices.paidCents, currency: invoices.currency }).from(invoices).where(eq(invoices.jobId, id)).orderBy(asc(invoices.number));
    return { job, visits, files: shared, bills, timezone: await zone(tx) };
  });

export const portalBilling = (hash: string) =>
  withPortal(hash, async (tx) => ({
    timezone: await zone(tx),
    estimates: await tx.select({ key: estimates.key, number: estimates.number, title: estimates.title, status: estimates.status, cents: estimates.totalCents, currency: estimates.currency, validUntil: estimates.validUntil, expired: sql<boolean>`${estimates.status} = 'sent' and ${estimates.validUntil} < ${day}` }).from(estimates).orderBy(desc(estimates.number)).limit(200),
    invoices: await tx.select({
      key: invoices.key, number: invoices.number, title: invoices.title, status: invoices.status, totalCents: invoices.totalCents, paidCents: invoices.paidCents, currency: invoices.currency, issuedOn: invoices.issuedOn,
      // The part that is due first and not yet covered by what was paid.
      dueOn: sql<string | null>`(select min(i.due_on)::text from (select x.due_on, sum(x.amount_cents) over (order by x.position) as upto from invoice_installments x where x.invoice_id = "invoices"."id") i where i.upto > "invoices"."paid_cents")`, today: sql<string>`${day}::text`,
    }).from(invoices).orderBy(desc(invoices.number)).limit(200),
  }));

export const portalDocuments = (hash: string) =>
  withPortal(hash, async (tx) => ({
    timezone: await zone(tx),
    toSign: await tx.select({ id: agreements.id, title: agreements.title, status: agreements.status, at: agreements.createdAt, decidedAt: agreements.decidedAt }).from(agreements).orderBy(sql`${agreements.status} <> 'sent'`, desc(agreements.createdAt)).limit(200),
    files: await tx.select({ id: files.id, name: files.name, previewType: files.previewType, at: files.sharedAt }).from(files).where(isNotNull(files.sharedAt)).orderBy(desc(files.sharedAt)).limit(200),
  }));

export const portalDocument = (hash: string, id: string) =>
  withPortal(hash, async (tx) => {
    const [d] = await tx.select({ id: agreements.id, title: agreements.title, body: agreements.body, fileId: agreements.fileId, file: files.name, previewType: files.previewType, status: agreements.status, at: agreements.createdAt, decidedAt: agreements.decidedAt, signer: agreements.signerName, signature: agreements.signature })
      .from(agreements).leftJoin(files, eq(files.id, agreements.fileId)).where(eq(agreements.id, id));
    return d ? { ...d, timezone: await zone(tx) } : null;
  });

/** A link that works for two minutes, for a file this customer was shown. */
export async function portalFile(me: { hash: string; tenantId: string }, id: string) {
  const [f] = await withPortal(me.hash, (tx) => tx.select({ id: files.id, name: files.name, type: files.previewType }).from(files).where(eq(files.id, id)));
  return f && storageConfigured() ? signDownload(objectKey(me.tenantId, f.id), f) : null;
}

/** Reading the conversation is what marks the business's messages as read. */
export const portalConversation = (hash: string) =>
  withPortal(hash, async (tx) => {
    const rows = await tx.select({ id: portalMessages.id, body: portalMessages.body, fromCustomer: portalMessages.fromCustomer, at: portalMessages.createdAt }).from(portalMessages).orderBy(desc(portalMessages.createdAt), desc(portalMessages.id)).limit(200);
    await tx.execute(sql`select app.portal_read_messages()`);
    return { messages: rows.reverse(), timezone: await zone(tx) };
  });

export const portalAddresses = (hash: string) =>
  withPortal(hash, (tx) => tx.select({ id: customerAddresses.id, label: customerAddresses.label, line1: customerAddresses.line1, city: customerAddresses.city }).from(customerAddresses).orderBy(asc(customerAddresses.createdAt)));

export const portalContact = (hash: string) =>
  withPortal(hash, async (tx) => ({
    ...(await tx.select({ timezone: tenantSettings.timezone, phone: tenantSettings.supportPhone, email: tenantSettings.supportEmail }).from(tenantSettings))[0]!,
    customer: (await tx.select({ name: customers.name }).from(customers))[0]!.name,
  }));

// --------------------------------------------------------------------------- changing

type Session = { hash: string; accountId: string };
const CLOSED = "This account can't be changed right now. Contact us and we'll help.";

const RequestInput = z.object({ details: text("what you need", 5000), address: z.string().max(60), newAddress: optionalText("the address", 400), preferred: optionalText("when suits you", 300) });

export async function requestService(s: Session, raw: z.input<typeof RequestInput>, client: Client) {
  const input = RequestInput.parse(raw);
  const address = z.uuid().safeParse(input.address).data ?? null;
  if (input.address === "new" && !input.newAddress) throw new UserError("Enter the address.");
  await enforceLimits([`portal-request:${s.accountId}`, 10, 3600]);
  const r = await call(s.hash, sql`select app.portal_request(${input.details}, ${address}, ${input.address === "new" ? input.newAddress : null}, ${input.preferred}, ${client.ip}) as r`);
  if (r === "address") throw new UserError("That address isn't on your account any more. Choose another.");
  if (r !== "ok") throw new UserError(CLOSED);
}

export async function sendMessage(s: Session, raw: string, client: Client) {
  const body = text("a message", 5000).parse(raw);
  await enforceLimits([`portal-message:${s.accountId}`, 30, 3600]);
  if ((await call(s.hash, sql`select app.portal_message(${body}, ${client.ip}) as r`)) !== "ok") throw new UserError(CLOSED);
}

const SignInput = z.object({ name: text("your full name", 160), signature, reason: optionalText("the reason", 1000) });

export async function answerDocument(s: Session, id: string, sign: boolean, raw: z.input<typeof SignInput>, client: Client) {
  const a = SignInput.parse(raw);
  await enforceLimits([`portal-sign:${s.accountId}`, 30, 3600]);
  const r = await call(s.hash, sql`select app.portal_sign(${id}, ${sign}, ${a.name}, ${a.signature}, ${a.reason}, ${client.ip}, ${client.userAgent}) as r`);
  if (r === "missing") throw new UserError("This document isn't available any more. Contact us and we'll help.");
  if (r === "done") throw new UserError("This document was already answered. Reload the page to see it.");
  if (r !== "ok") throw new UserError(CLOSED);
}

/** Free times for a kind of visit, as moments. Says nothing about who is free or why others aren't. */
export const openTimes = (hash: string, type: string) =>
  withPortal(hash, async (tx) => ({
    timezone: await zone(tx),
    times: (await tx.execute<{ at: string | Date }>(sql`select t as at from app.portal_times(${type}) t`)).map((t) => new Date(t.at)),
  }));

const BookInput = z.object({ type: z.string().max(80), start: z.iso.datetime("Choose a time."), notes: optionalText("the notes", 2000) });
export async function bookVisit(s: Session, raw: z.input<typeof BookInput>, client: Client) {
  const b = BookInput.parse(raw);
  await enforceLimits([`portal-book:${s.accountId}`, 10, 86_400]);
  const r = await call(s.hash, sql`select app.portal_book(${b.type}, ${b.start}::timestamptz, ${b.notes}, ${client.ip}) as r`);
  if (r === "taken") throw new UserError("That time was just taken. Choose another.");
  if (r === "many") throw new UserError("You already have five visits booked. Contact us to book more.");
  if (r === "type") throw new UserError("That kind of visit can't be booked online any more.");
  if (r !== "ok") throw new UserError(CLOSED);
}

export async function cancelVisit(s: Session, id: string, client: Client) {
  const r = await call(s.hash, sql`select app.portal_cancel(${id}, ${client.ip}) as r`);
  if (r === "late") throw new UserError("It's too close to the visit to cancel here. Contact us instead.");
  if (r === "missing") throw new UserError("That visit was already changed or cancelled.");
  if (r !== "ok") throw new UserError(CLOSED);
}

const call = (hash: string, q: ReturnType<typeof sql>) => withPortal(hash, async (tx) => (await tx.execute<{ r: string }>(q))[0]!.r);

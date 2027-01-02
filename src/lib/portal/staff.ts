import "server-only";
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { pgErrorCode, schema, UNIQUE_VIOLATION, type Tx } from "@/db";
import { tenantUrl } from "@/lib/auth/service";
import { limitMail } from "@/lib/billing/documents";
import { hashToken, newToken } from "@/lib/crypto";
import { objectKey } from "@/lib/customers/files";
import { editableCustomer } from "@/lib/customers/service";
import { sendEmail } from "@/lib/email";
import { UserError } from "@/lib/errors";
import { optionalId, optionalText, text } from "@/lib/input";
import { rootUrl } from "@/lib/hosts";
import { inModule } from "@/lib/modules/config";
import { enforceLimits } from "@/lib/rate-limit";
import { fingerprint, storageConfigured } from "@/lib/storage";
import { workspaceNow } from "@/lib/work/events";
import { writeAudit, type Actor } from "@/lib/workspace/audit";

// The office's side of the portal: who may sign in, what they asked and wrote, and documents to sign.

const { portalAccounts, portalLinks, serviceRequests, portalMessages, agreements, customers, customerAddresses, users, jobs, appointments, appointmentPeople, files } = schema;
const LINK_DAYS = 7;

export type PortalLink = { url: string; emailed: boolean; email: string };
type Waiting = { token: string; email: string; name: string; business: string; replyTo: string | null };

async function makeLink(tx: Tx, actor: Actor, account: { id: string; email: string; name: string }): Promise<Waiting> {
  const token = newToken();
  await tx.insert(portalLinks).values({ tenantId: actor.tenantId, accountId: account.id, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + LINK_DAYS * 86_400_000) });
  const s = await workspaceNow(tx);
  return { token, email: account.email, name: account.name, business: s.name, replyTo: s.email };
}

async function deliverLink(actor: Actor, w: Waiting): Promise<PortalLink> {
  const url = `${await tenantUrl(actor.tenantId)}/portal/enter/${w.token}`;
  const r = await sendEmail(
    { to: w.email, fromName: w.business, replyTo: w.replyTo, subject: `Your ${w.business} account`, text: `Hi ${w.name},\n\nYou can now see your jobs, estimates and invoices with ${w.business} online, ask for work and send us messages.\n\nOpen your account with this link. It works once, within ${LINK_DAYS} days:\n${url}\n\n${w.business}` },
    `portal-${hashToken(w.token).slice(0, 32)}`,
  );
  return { url, emailed: r.sent, email: w.email };
}

const InviteInput = z.object({ name: text("their name", 160), email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email.").max(254)) });

/** Gives someone at a customer access, or gives it back. One email opens one customer. */
export async function invitePortal(actor: Actor, customerId: string, raw: z.input<typeof InviteInput>): Promise<PortalLink> {
  const { name, email } = InviteInput.parse(raw);
  await limitMail(actor, email);
  const waiting = await inModule(actor, "portal.use", async (tx) => {
    const c = await openCustomer(tx, customerId);
    const [had] = await tx.select().from(portalAccounts).where(eq(portalAccounts.email, email)).for("update");
    if (had && had.customerId !== customerId && !had.revokedAt) {
      const [other] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, had.customerId));
      throw new UserError(`That email already opens the portal for ${other?.name}. Remove that access first, or use another email.`);
    }
    const [a] = had
      ? await tx.update(portalAccounts).set({ customerId, name, revokedAt: null, createdBy: actor.userId }).where(eq(portalAccounts.id, had.id)).returning({ id: portalAccounts.id })
      : await tx.insert(portalAccounts).values({ tenantId: actor.tenantId, customerId, email, name, createdBy: actor.userId }).returning({ id: portalAccounts.id });
    await writeAudit(tx, actor, "portal.invited", { entityType: "customer", entityId: customerId, details: { email, name: c.name } });
    return makeLink(tx, actor, { id: a!.id, email, name });
  }).catch((e) => {
    if (pgErrorCode(e) === UNIQUE_VIOLATION) throw new UserError("Someone else just gave that email access. Reload the page.");
    throw e;
  });
  return deliverLink(actor, waiting);
}

/** An archived customer has no portal, so nothing new is sent to one. */
async function openCustomer(tx: Tx, id: string) {
  const c = await editableCustomer(tx, id);
  const [{ archived }] = (await tx.select({ archived: isNotNull(customers.archivedAt) }).from(customers).where(eq(customers.id, id))) as [{ archived: boolean }];
  if (archived) throw new UserError(`${c.name} is archived. Restore them first.`);
  return c;
}

async function account(tx: Tx, id: string) {
  const [a] = await tx.select().from(portalAccounts).where(and(eq(portalAccounts.id, id), isNull(portalAccounts.revokedAt))).for("update");
  if (!a) throw new UserError("They no longer have access. Invite them again.");
  return a;
}

/** For someone who lost theirs, or when email isn't connected. Earlier links keep working until they expire. */
export async function newPortalLink(actor: Actor, accountId: string): Promise<PortalLink> {
  await enforceLimits([`portal-link:${actor.tenantId}:${accountId}`, 10, 3600]);
  const waiting = await inModule(actor, "portal.use", async (tx) => {
    const a = await account(tx, accountId);
    await openCustomer(tx, a.customerId);
    await writeAudit(tx, actor, "portal.linked", { entityType: "customer", entityId: a.customerId, details: { email: a.email } });
    return makeLink(tx, actor, a);
  });
  return deliverLink(actor, waiting);
}

/** Signs them out everywhere at once. What they sent and signed stays. */
export const revokePortal = (actor: Actor, accountId: string) =>
  inModule(actor, "portal.use", async (tx) => {
    const a = await account(tx, accountId);
    await tx.update(portalAccounts).set({ revokedAt: new Date() }).where(eq(portalAccounts.id, accountId));
    await writeAudit(tx, actor, "portal.revoked", { entityType: "customer", entityId: a.customerId, details: { email: a.email } });
  });

/** What a customer's record shows about their portal. */
export const portalOf = (actor: Actor, customerId: string) =>
  inModule(actor, "portal.use", async (tx) => {
    const accounts = await tx.select({ id: portalAccounts.id, name: portalAccounts.name, email: portalAccounts.email, lastSeenAt: portalAccounts.lastSeenAt }).from(portalAccounts).where(and(eq(portalAccounts.customerId, customerId), isNull(portalAccounts.revokedAt))).orderBy(asc(portalAccounts.createdAt));
    const documents = await tx.select({ id: agreements.id, title: agreements.title, status: agreements.status, createdAt: agreements.createdAt, decidedAt: agreements.decidedAt, signer: agreements.signerName }).from(agreements).where(eq(agreements.customerId, customerId)).orderBy(desc(agreements.createdAt)).limit(50);
    const [n] = await tx.execute<{ unread: number; messages: number; requests: number }>(sql`select count(*) filter (where from_customer and read_at is null)::int as unread, count(*)::int as messages,
      (select count(*)::int from ${serviceRequests} r where r.customer_id = ${customerId} and r.status = 'new') as requests from ${portalMessages} where customer_id = ${customerId}`);
    return { accounts, documents, ...n! };
  });

// ------------------------------------------------------------------------------ inbox

export const inboxCounts = (actor: Actor) =>
  inModule(actor, "portal.use", async (tx) =>
    (await tx.execute<{ requests: number; messages: number }>(sql`select (select count(*)::int from ${serviceRequests} where status = 'new') as requests, (select count(distinct customer_id)::int from ${portalMessages} where from_customer and read_at is null) as messages`))[0]!);

const requestFields = {
  id: serviceRequests.id, customerId: serviceRequests.customerId, customer: customers.name, by: portalAccounts.name, details: serviceRequests.details, preferred: serviceRequests.preferred, newAddress: serviceRequests.newAddress,
  address: customerAddresses, status: serviceRequests.status, reply: serviceRequests.reply, jobId: serviceRequests.jobId, job: sql<string | null>`${jobs.number} || ', ' || ${jobs.title}`, handler: users.name, at: serviceRequests.createdAt,
};
export type Request = Awaited<ReturnType<typeof listRequests>>[number];

export const listRequests = (actor: Actor, done = false, customerId?: string) =>
  inModule(actor, "portal.use", (tx) =>
    tx.select(requestFields).from(serviceRequests).innerJoin(customers, eq(customers.id, serviceRequests.customerId)).leftJoin(portalAccounts, eq(portalAccounts.id, serviceRequests.accountId))
      .leftJoin(customerAddresses, eq(customerAddresses.id, serviceRequests.addressId)).leftJoin(jobs, eq(jobs.id, serviceRequests.jobId)).leftJoin(users, eq(users.id, serviceRequests.handledBy))
      .where(and(done ? inArray(serviceRequests.status, ["accepted", "declined"]) : eq(serviceRequests.status, "new"), customerId ? eq(serviceRequests.customerId, customerId) : undefined))
      .orderBy(done ? desc(serviceRequests.handledAt) : asc(serviceRequests.createdAt)).limit(100));

/** For filling in a new job. Null once someone has dealt with it. */
export const openRequest = (actor: Actor, id: string) =>
  inModule(actor, "portal.use", async (tx) =>
    (await tx.select({ id: serviceRequests.id, customerId: serviceRequests.customerId, details: serviceRequests.details, addressId: serviceRequests.addressId, newAddress: serviceRequests.newAddress, preferred: serviceRequests.preferred }).from(serviceRequests).where(and(eq(serviceRequests.id, id), eq(serviceRequests.status, "new"))))[0] ?? null);

/** Inside the transaction that creates the job, so a request never ends up with two. */
export async function acceptRequest(tx: Tx, actor: Actor, id: string, customerId: string, job: { id: string; number: number; customer: string }) {
  const [r] = await tx.update(serviceRequests).set({ status: "accepted", jobId: job.id, handledBy: actor.userId, handledAt: new Date() })
    .where(and(eq(serviceRequests.id, id), eq(serviceRequests.customerId, customerId), eq(serviceRequests.status, "new"))).returning({ id: serviceRequests.id });
  if (!r) throw new UserError("Someone already dealt with that request. Reload the page.");
  await writeAudit(tx, actor, "request.accepted", { entityType: "customer", entityId: customerId, details: { number: job.number, name: job.customer } });
}

/** Closes a request without a job. The customer sees the answer. */
export async function closeRequest(actor: Actor, id: string, answer: string) {
  const reply = text("an answer for the customer", 5000).parse(answer);
  const mail = await inModule(actor, "portal.use", async (tx) => {
    const [r] = await tx.update(serviceRequests).set({ status: "declined", reply, handledBy: actor.userId, handledAt: new Date() }).where(and(eq(serviceRequests.id, id), eq(serviceRequests.status, "new"))).returning({ customerId: serviceRequests.customerId });
    if (!r) throw new UserError("Someone already dealt with that request. Reload the page.");
    const [c] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, r.customerId));
    await writeAudit(tx, actor, "request.closed", { entityType: "customer", entityId: r.customerId, details: { name: c?.name } });
    return recipients(tx, r.customerId);
  });
  return notify(actor, mail, { id: `request-${id}`, subject: "An answer to your request", line: "answered your request", path: "/portal" });
}

export const listConversations = (actor: Actor) =>
  inModule(actor, "portal.use", async (tx) =>
    (await tx.execute<{ id: string; name: string; body: string; from_customer: boolean; at: string | Date; unread: number }>(sql`
      select c.id, c.name, m.body, m.from_customer, m.created_at as at, n.unread from ${customers} c
      join lateral (select * from ${portalMessages} x where x.customer_id = c.id order by x.created_at desc, x.id limit 1) m on true
      cross join lateral (select count(*)::int as unread from ${portalMessages} x where x.customer_id = c.id and x.from_customer and x.read_at is null) n
      order by (n.unread > 0) desc, m.created_at desc limit 200`)).map(({ from_customer, at, ...r }) => ({ ...r, fromCustomer: from_customer, at: new Date(at) })));

export const getConversation = (actor: Actor, customerId: string) =>
  inModule(actor, "portal.use", async (tx) => {
    const [customer] = await tx.select({ id: customers.id, name: customers.name, archivedAt: customers.archivedAt }).from(customers).where(and(eq(customers.id, customerId), isNull(customers.mergedIntoId)));
    if (!customer) return null;
    const rows = await tx.select({ id: portalMessages.id, body: portalMessages.body, fromCustomer: portalMessages.fromCustomer, who: sql<string | null>`coalesce(${portalAccounts.name}, ${users.name})`, readAt: portalMessages.readAt, at: portalMessages.createdAt })
      .from(portalMessages).leftJoin(portalAccounts, eq(portalAccounts.id, portalMessages.accountId)).leftJoin(users, eq(users.id, portalMessages.authorId)).where(eq(portalMessages.customerId, customerId)).orderBy(desc(portalMessages.createdAt), desc(portalMessages.id)).limit(200);
    const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(portalAccounts).where(and(eq(portalAccounts.customerId, customerId), isNull(portalAccounts.revokedAt)))) as [{ n: number }];
    return { customer, messages: rows.reverse(), readers: n };
  });

/** For one person at the business, all of it is then read for everyone there. */
export const markRead = (actor: Actor, customerId: string) =>
  inModule(actor, "portal.use", async (tx) => void (await tx.update(portalMessages).set({ readAt: new Date() }).where(and(eq(portalMessages.customerId, customerId), eq(portalMessages.fromCustomer, true), isNull(portalMessages.readAt)))));

export async function replyTo(actor: Actor, customerId: string, raw: string) {
  const body = text("a message", 5000).parse(raw);
  await enforceLimits([`portal-reply:${actor.tenantId}`, 500, 3600]);
  const { mail, id } = await inModule(actor, "portal.use", async (tx) => {
    const c = await openCustomer(tx, customerId);
    const mail = await recipients(tx, customerId);
    if (!mail.to.length) throw new UserError(`Nobody at ${c.name} can open the portal, so they wouldn't see this. Give someone access on their record first.`);
    const [m] = await tx.insert(portalMessages).values({ tenantId: actor.tenantId, customerId, fromCustomer: false, authorId: actor.userId, body }).returning({ id: portalMessages.id });
    await tx.update(portalMessages).set({ readAt: new Date() }).where(and(eq(portalMessages.customerId, customerId), eq(portalMessages.fromCustomer, true), isNull(portalMessages.readAt)));
    await writeAudit(tx, actor, "portal.replied", { entityType: "customer", entityId: customerId, details: { name: c.name } });
    return { mail, id: m!.id };
  });
  return notify(actor, mail, { id: `message-${id}`, subject: "New message", line: "sent you a message", path: "/portal/messages" });
}

type Recipients = { to: string[]; business: string; replyTo: string | null };
async function recipients(tx: Tx, customerId: string): Promise<Recipients> {
  const s = await workspaceNow(tx);
  const to = (await tx.select({ email: portalAccounts.email }).from(portalAccounts).where(and(eq(portalAccounts.customerId, customerId), isNull(portalAccounts.revokedAt))).orderBy(asc(portalAccounts.createdAt)).limit(10)).map((a) => a.email);
  return { to, business: s.name, replyTo: s.email };
}

/** Says that something is waiting, never what: email isn't the place for it. Returns how many were reached. */
async function notify(actor: Actor, r: Recipients, m: { id: string; subject: string; line: string; path: string }) {
  if (!r.to.length) return 0;
  const url = `${await tenantUrl(actor.tenantId)}${m.path}`;
  const sent = await Promise.all(r.to.map(async (to, i) => {
    try { await limitMail(actor, to); } catch { return false; } // What was written is saved either way.
    return (await sendEmail({ to, fromName: r.business, replyTo: r.replyTo, subject: `${m.subject} from ${r.business}`, text: `${r.business} ${m.line}. Sign in to see it:\n${url}\n\n${r.business}` }, `${m.id}-${i}`)).sent;
  }));
  return sent.filter(Boolean).length;
}

/** Visits customers booked themselves, from today on. */
export const bookedOnline = (actor: Actor) =>
  inModule(actor, "portal.use", async (tx, config) => {
    if (!config.modules.jobs.enabled) return [];
    return tx.select({
      id: appointments.id, title: appointments.title, notes: appointments.notes, startsAt: appointments.startsAt, endsAt: appointments.endsAt, customerId: customers.id, customer: customers.name, bookedAt: appointments.createdAt, cancelledAt: appointments.cancelledAt,
      people: sql<string | null>`(select string_agg(u.name, ', ' order by u.name) from ${appointmentPeople} p join ${users} u on u.id = p.user_id where p.appointment_id = "appointments"."id")`,
    }).from(appointments).innerJoin(customers, eq(customers.id, appointments.customerId)).where(and(isNotNull(appointments.portalAccountId), gt(appointments.endsAt, sql`now()`))).orderBy(asc(appointments.startsAt)).limit(200);
  });

// -------------------------------------------------------------------- documents to sign

const AgreementInput = z.object({ title: text("a title", 160), body: optionalText("the text", 50_000), fileId: optionalId })
  .refine((a) => !!a.body !== !!a.fileId, "Write the text or choose a file, one of the two.");

/** What they are asked to sign can't change afterwards. A file is fixed by the fingerprint of its bytes. */
export async function sendAgreement(actor: Actor, customerId: string, raw: z.input<typeof AgreementInput>) {
  const input = AgreementInput.parse(raw);
  if (input.fileId) {
    if (!storageConfigured()) throw new UserError("File storage isn't connected yet. Write the text instead.");
    const f = await inModule(actor, "agreements.send", async (tx) => (await tx.select({ type: files.previewType }).from(files).where(and(eq(files.id, input.fileId!), eq(files.customerId, customerId), eq(files.status, "ready"))))[0]);
    if (!f) throw new UserError("That file isn't on this customer's record any more.");
    if (!f.type) throw new UserError("Choose a PDF or a picture, so they can read it before signing.");
  }
  const fileSha256 = input.fileId ? await fingerprint(objectKey(actor.tenantId, input.fileId)) : null;
  const { mail, id } = await inModule(actor, "agreements.send", async (tx) => {
    const c = await openCustomer(tx, customerId);
    const mail = await recipients(tx, customerId);
    if (!mail.to.length) throw new UserError(`Nobody at ${c.name} can open the portal yet. Give someone access first.`);
    const [a] = await tx.insert(agreements).values({ tenantId: actor.tenantId, customerId, ...input, fileSha256, createdBy: actor.userId }).returning({ id: agreements.id });
    await writeAudit(tx, actor, "agreement.sent", { entityType: "customer", entityId: customerId, details: { title: input.title, name: c.name } });
    return { mail, id: a!.id };
  });
  return { id, emailed: await notify(actor, mail, { id: `agreement-${id}`, subject: "A document to sign", line: "sent you a document to sign", path: `/portal/documents/${id}` }) };
}

export const cancelAgreement = (actor: Actor, id: string) =>
  inModule(actor, "agreements.send", async (tx) => {
    const [a] = await tx.update(agreements).set({ status: "cancelled", decidedAt: new Date() }).where(and(eq(agreements.id, id), eq(agreements.status, "sent"))).returning({ title: agreements.title, customerId: agreements.customerId });
    if (!a) throw new UserError("They already answered this one. Reload the page to see it.");
    const [c] = await tx.select({ name: customers.name }).from(customers).where(eq(customers.id, a.customerId));
    await writeAudit(tx, actor, "agreement.cancelled", { entityType: "customer", entityId: a.customerId, details: { title: a.title, name: c?.name } });
  });

export const getAgreement = (actor: Actor, id: string) =>
  inModule(actor, "portal.use", async (tx) =>
    (await tx.select({ a: agreements, customer: customers.name, file: files.name, sender: users.name }).from(agreements).innerJoin(customers, eq(customers.id, agreements.customerId)).leftJoin(files, eq(files.id, agreements.fileId)).leftJoin(users, eq(users.id, agreements.createdBy)).where(eq(agreements.id, id)))[0] ?? null);

/** Where customers sign in. Without an address per business, the link says which one it is for. */
export async function portalAddress(tenantId: string, slug: string) {
  const base = await tenantUrl(tenantId);
  return `${base}/portal/sign-in${base === rootUrl() ? `?business=${slug}` : ""}`;
}

/** Who customers can book: people marked for it who also have hours. */
export const bookable = (actor: Actor) =>
  inModule(actor, "portal.use", async (tx) => {
    const { staffProfiles, workHours, memberships } = schema;
    return (await tx.select({ name: users.name }).from(staffProfiles).innerJoin(memberships, and(eq(memberships.userId, staffProfiles.userId), eq(memberships.status, "active"))).innerJoin(users, eq(users.id, staffProfiles.userId))
      .where(and(eq(staffProfiles.takesBookings, true), sql`exists (select 1 from ${workHours} w where w.user_id = ${staffProfiles.userId})`)).orderBy(users.name)).map((p) => p.name);
  });

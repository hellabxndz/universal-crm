import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { withPortal, withTenant } from "@/db";
import { createEstimate, sendEstimate } from "@/lib/billing/estimates";
import { createInvoice, sendInvoice } from "@/lib/billing/invoices";
import { hashToken } from "@/lib/crypto";
import { mergeCustomers } from "@/lib/customers/duplicates";
import { deleteFile, finishUpload, shareFile, startUpload } from "@/lib/customers/files";
import { createCustomer, deleteCustomer, getCustomer, savePart, setArchived } from "@/lib/customers/service";
import { getTimeline } from "@/lib/customers/timeline";
import { plusDays, todayIn } from "@/lib/format";
import { loadConfig, savePortal, setModule } from "@/lib/modules/config";
import { askTimeOff, saveProfile, saveWeek } from "@/lib/people/hours";
import { setWorkspaceStatus } from "@/lib/platform/service";
import { answerDocument, askForLink, bookVisit, cancelVisit, enterPortal, leavePortal, openTimes, peekLink, portalBilling, portalConversation, portalDocument, portalDocuments, portalFile, portalHome, portalJob, portalJobs, portalMe, requestService, sendMessage } from "@/lib/portal/customer";
import { bookedOnline, cancelAgreement, closeRequest, getAgreement, getConversation, inboxCounts, invitePortal, listConversations, listRequests, markRead, newPortalLink, openRequest, portalOf, replyTo, revokePortal, sendAgreement } from "@/lib/portal/staff";
import { completeJob, createJob } from "@/lib/work/jobs";
import { bookAppointment } from "@/lib/work/schedule";
import { listActivity } from "@/lib/workspace/audit";
import { fakeS3 } from "./support/fake-s3";
import { addMember, client, dbError, makeWorkspace, owner, tokenOf, uniq, type Person } from "./support/fixtures";

type Session = { hash: string; accountId: string };
let w: Awaited<ReturnType<typeof makeWorkspace>>, rival: typeof w;
let manager: Person, sales: Person, desk: Person, tech: Person;
let s3: Awaited<ReturnType<typeof fakeS3>>;
/** Two customers of one business, and one of another. */
let ann: Session, ben: Session, rex: Session;
let annId: string, benId: string, rexId: string;
const today = todayIn("America/New_York");
const NONE = { kind: "none" as const, value: "" };
const LINE = { name: "Painting", price: "1000", description: "", unit: "", quantity: "1", taxable: true, catalogItemId: "" };
const J = { title: "Paint hall", addressId: "", scope: "Two coats", instructions: "Key under the mat", customerInstructions: "", estimatedHours: "" };
const V = { title: "", notes: "Bring ladder", date: plusDays(today, 3), time: "09:00", minutes: 60, people: [] as string[] };
const R = { details: "Paint the fence", address: "", newAddress: "", preferred: "Mornings" };
const SIGN = { name: "Ann Lee", signature: "M1 1 L9 9", reason: "" };
const pdf = Buffer.from("%PDF-1.7 agreement");

const customer = async (by: Person, name: string) => ((await createCustomer(by, { kind: "person", name, email: "", phone: "", tags: "" }, true)) as { id: string }).id;
async function enter(by: Person, customerId: string, name: string): Promise<Session> {
  const { url } = await invitePortal(by, customerId, { name, email: `${uniq("c")}@home.test` });
  const hash = hashToken((await enterPortal(tokenOf(url), client))!);
  return { hash, accountId: (await portalMe(hash))!.accountId };
}
const asCustomer = (s: Session, q: string) => withPortal(s.hash, (tx) => tx.execute(sql.raw(q)));
const asStaff = (p: Person, q: string) => withTenant(p, (tx) => tx.execute(sql.raw(q)));
const upload = async (by: Person, to: Parameters<typeof startUpload>[1], name: string, bytes = pdf) => { const u = await startUpload(by, to, { name, size: bytes.length }); await fetch(u.url, { method: "PUT", body: new Uint8Array(bytes) }); await finishUpload(by, u.id); return u.id; };
const portalSetup = async (over = {}) => savePortal(w.owner, { welcome: "Hi", visitTypes: [{ key: "estimate_visit", name: "Estimate visit", minutes: 60 }], noticeHours: 24, daysAhead: 30, ...over }, (await withTenant(w.owner, loadConfig)).version);

/** Everything a business can hold about a customer. */
async function fill(by: Person, id: string) {
  await savePart(by, id, "address", { label: "Home", line1: `1 ${id.slice(0, 6)} St`, line2: "", city: "Troy", region: "NY", postalCode: "12180", accessNotes: "Alarm 9911" });
  const address = (await getCustomer(by, id))!.addresses[0]!.id;
  const job = await createJob(by, id, { ...J, addressId: address });
  const visit = await bookAppointment(by, { type: "job", id: job }, V) as { id: string };
  const estimate = await createEstimate(by, { customerId: id }, { title: "Hall", recipient: "x", notes: "", terms: "", tax: "", discount: NONE, deposit: NONE, validUntil: plusDays(today, 30), lines: [LINE] });
  await sendEstimate(by, estimate, { email: "", message: "" });
  const invoice = await createInvoice(by, id, { title: "Hall", recipient: "x", notes: "", terms: "", tax: "", discount: NONE, lines: [LINE], schedule: [{ label: "All", dueOn: plusDays(today, 14), amount: "" }] });
  await sendInvoice(by, invoice, { email: "", message: "" });
  const [shown, hidden] = [await upload(by, { job, phase: "after" }, "after.pdf"), await upload(by, id, "internal.pdf")];
  await shareFile(by, shown, true);
  const agreement = await sendAgreement(by, id, { title: "Terms", body: "Pay on time.", fileId: "" });
  await replyTo(by, id, "Hello there");
  return { address, job, visit: visit.id, estimate, invoice, shown, hidden, agreement: agreement.id };
}
let a: Awaited<ReturnType<typeof fill>>, b: typeof a, r: typeof a;

beforeAll(async () => {
  s3 = await fakeS3();
  Object.assign(process.env, { S3_ENDPOINT: s3.endpoint, S3_BUCKET: "bucket", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret" });
  [w, rival] = [await makeWorkspace("Portal"), await makeWorkspace("Rival")];
  manager = await addMember(w.owner, "manager");
  sales = await addMember(w.owner, "sales");
  desk = await addMember(w.owner, "receptionist");
  tech = await addMember(w.owner, "technician");
  [annId, benId, rexId] = [await customer(desk, "Ann Lee"), await customer(desk, "Ben Ray"), await customer(rival.owner, "Rex Fox")];
  [ann, ben, rex] = [await enter(desk, annId, "Ann Lee"), await enter(desk, benId, "Ben Ray"), await enter(rival.owner, rexId, "Rex Fox")];
  [a, b, r] = [await fill(manager, annId), await fill(manager, benId), await fill(rival.owner, rexId)];
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
afterAll(async () => {
  for (const k of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) delete process.env[k];
  await s3.close();
});

describe("one customer never reaches another's records", () => {
  it("in any list, whether they are at the same business or not", async () => {
    for (const [s, own] of [[ann, a], [ben, b], [rex, r]] as const) {
      const home = await portalHome(s.hash);
      expect(home.visits.map((v) => v.id)).toEqual([own.visit]);
      expect([home.answer.length, home.owed.length, home.unread]).toEqual([1, 1, 1]);
      expect(home.sign.map((d) => d.id)).toEqual([own.agreement]);
      expect((await portalJobs(s.hash)).rows.map((j) => j.id)).toEqual([own.job]);
      expect((await portalDocuments(s.hash)).files.map((f) => f.id)).toEqual([own.shown]);
      const bills = await portalBilling(s.hash);
      expect([bills.estimates.length, bills.invoices.length]).toEqual([1, 1]);
    }
  });

  it("by guessing an id", async () => {
    const me = { hash: ann.hash, tenantId: w.tenantId };
    for (const other of [b, r]) {
      expect(await portalJob(ann.hash, other.job)).toBeNull();
      expect(await portalDocument(ann.hash, other.agreement)).toBeNull();
      expect(await portalFile(me, other.shown)).toBeNull();
      await expect(answerDocument(ann, other.agreement, true, SIGN, client)).rejects.toThrow("isn't available");
      await expect(cancelVisit(ann, other.visit, client)).rejects.toThrow("already changed");
      await expect(requestService(ann, { ...R, address: other.address }, client)).rejects.toThrow("isn't on your account");
      const [crew] = await asCustomer(ann, `select app.portal_crew('${other.visit}') as c`);
      expect(crew!.c).toBeNull();
    }
    expect(await portalJob(ann.hash, a.job)).toMatchObject({ job: { title: "Paint hall" } });
    expect(await portalFile(me, a.shown)).toContain(a.shown);
  });

  it("with any query, on any table the portal can read", async () => {
    const readable = await owner<{ t: string; customer: boolean; c: string }[]>`
      select c.relname as t, exists (select 1 from pg_attribute x where x.attrelid = c.oid and x.attname = 'customer_id') as customer,
        (select quote_ident(x.attname) from pg_attribute x where x.attrelid = c.oid and x.attnum > 0 and has_column_privilege('os_portal', c.oid, x.attnum, 'select') and x.attname = 'tenant_id') as c
      from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and has_any_column_privilege('os_portal', c.oid, 'select')`;
    expect(readable.map((t) => t.t).sort()).toEqual(["agreements", "appointments", "customer_addresses", "customers", "estimates", "files", "invoice_installments", "invoices", "jobs", "portal_messages", "service_requests", "tenant_settings"]);
    for (const t of readable) {
      const rows = await asCustomer(ann, `select tenant_id${t.customer ? ", customer_id" : ""} from ${t.t}`);
      expect(rows.length, t.t).toBeGreaterThan(t.t === "service_requests" ? -1 : 0);
      for (const row of rows) {
        expect(row.tenant_id, t.t).toBe(w.tenantId);
        if (t.customer && row.customer_id) expect(row.customer_id, t.t).toBe(annId);
      }
      // Without a session, or with a made-up one, there is nothing at all.
      for (const hash of ["", hashToken("made up")]) expect(await withPortal(hash, (tx) => tx.execute(sql.raw(`select tenant_id from ${t.t}`))), t.t).toHaveLength(0);
    }
  });

  it("or what the business keeps to itself", async () => {
    for (const q of ["select instructions from jobs", "select cancel_reason from jobs", "select notes from appointments", "select access_notes from customer_addresses", "select tags from customers", "select signer_ip from agreements", "select handled_by from service_requests", "select author_id from portal_messages", "select uploaded_by from files",
      "select * from users", "select * from memberships", "select * from portal_accounts", "select * from portal_sessions", "select * from portal_links", "select * from timeline_entries", "select * from leads", "select * from payments", "select * from audit_log", "select * from time_off", "select * from config_versions"])
      expect(await dbError(asCustomer(ann, q)), q).toMatch(/permission denied/);
    for (const q of ["update agreements set status = 'signed'", "insert into portal_messages (tenant_id) values (null)", "delete from files", "update customers set name = 'x'"]) expect(await dbError(asCustomer(ann, q)), q).toMatch(/permission denied/);
    for (const q of [`select app.open_times('${w.tenantId}', 60, now(), now())`, "select app.portal_session()", `select app.portal_settings('${w.tenantId}')`, "select app.people_off(current_date, current_date)"]) expect(await dbError(asCustomer(ann, q)), q).toMatch(/permission denied/);
    expect(await portalFile({ hash: ann.hash, tenantId: w.tenantId }, a.hidden)).toBeNull();
    const draft = await createEstimate(manager, { customerId: annId }, { title: "Secret", recipient: "x", notes: "", terms: "", tax: "", discount: NONE, deposit: NONE, validUntil: plusDays(today, 30), lines: [LINE] });
    expect(JSON.stringify(await portalBilling(ann.hash))).not.toContain("Secret");
    expect(await asCustomer(ann, `select id from estimates where id = '${draft}'`)).toHaveLength(0);
  });

  it("and the office's side is as separate", async () => {
    await expect(replyTo(rival.owner, annId, "hi")).rejects.toThrow("doesn't exist");
    await expect(revokePortal(rival.owner, ann.accountId)).rejects.toThrow("no longer have access");
    await expect(newPortalLink(rival.owner, ann.accountId)).rejects.toThrow("no longer have access");
    expect(await getConversation(rival.owner, annId)).toBeNull();
    expect(await getAgreement(rival.owner, a.agreement)).toBeNull();
    expect((await portalOf(rival.owner, annId)).accounts).toEqual([]);
    for (const t of ["portal_accounts", "portal_messages", "agreements", "service_requests"]) expect(await asStaff(tech, `select id from ${t}`), t).toHaveLength(0);
    for (const act of [() => invitePortal(tech, annId, { name: "T", email: "t@t.test" }), () => replyTo(tech, annId, "x"), () => shareFile(tech, a.hidden, true), () => listRequests(tech), () => sendAgreement(tech, annId, { title: "x", body: "x", fileId: "" })]) await expect(act()).rejects.toThrow("permission");
    await expect(sendAgreement(desk, annId, { title: "x", body: "x", fileId: "" })).rejects.toThrow("permission");
    for (const q of ["select token_hash from portal_links", "select * from portal_sessions"]) expect(await dbError(asStaff(w.owner, q))).toMatch(/permission denied/);
  });
});

describe("signing in", () => {
  it("takes a link that works once, and looking at it doesn't use it up", async () => {
    const { url, emailed } = await newPortalLink(desk, ben.accountId);
    expect(emailed).toBe(false);
    const t = tokenOf(url);
    expect([await peekLink(t), await peekLink(t)]).toEqual([{ tenantId: w.tenantId, name: "Ben Ray" }, { tenantId: w.tenantId, name: "Ben Ray" }]);
    const both = await Promise.all([enterPortal(t, client), enterPortal(t, client)]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(await peekLink(t)).toBeNull();
    const hash = hashToken(both.find(Boolean)!);
    expect(await portalMe(hash)).toMatchObject({ name: "Ben Ray", tenantId: w.tenantId });
    await leavePortal(hash);
    expect(await portalMe(hash)).toBeNull();
    expect(await portalMe(ben.hash)).not.toBeNull();
    for (const bad of ["", "nope", "x".repeat(43)]) expect(await enterPortal(bad, client)).toBeNull();
  });

  it("ends when the link or session runs out", async () => {
    const t = tokenOf((await newPortalLink(desk, ben.accountId)).url);
    await owner`update portal_links set expires_at = now() - interval '1 minute' where token_hash = ${hashToken(t)}`;
    expect(await enterPortal(t, client)).toBeNull();
    const s = await enter(desk, benId, "Old Ben");
    await owner`update portal_sessions set last_seen_at = now() - interval '15 days' where token_hash = ${s.hash}`;
    expect(await portalMe(s.hash)).toBeNull();
    await owner`update portal_sessions set last_seen_at = now(), expires_at = now() where token_hash = ${s.hash}`;
    expect(await portalMe(s.hash)).toBeNull();
  });

  it("emails a link only to people with access, and tells nobody which", async () => {
    const business = { id: w.tenantId, slug: w.slug, status: "active" as const, name: "Portal", color: "#123456", logo: null };
    await expect(askForLink(business, "a@b.test", client)).rejects.toThrow("can't be emailed");
    vi.stubEnv("RESEND_API_KEY", "re_test"); vi.stubEnv("EMAIL_FROM", "mail@agency.test");
    const mails: { to: string[]; text: string }[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => { mails.push(JSON.parse(String(init.body))); return Response.json({}); });
    const [{ email }] = await owner`select email from portal_accounts where id = ${ann.accountId}` as unknown as [{ email: string }];
    expect(await askForLink(business, "stranger@b.test", client)).toBeNull();
    expect(await askForLink({ ...business, id: rival.tenantId }, email, client)).toBeNull();
    await (await askForLink(business, ` ${email.toUpperCase()} `, client))!();
    expect(mails.map((m) => m.to)).toEqual([[email]]);
    const token = /\/portal\/enter\/(\S+)/.exec(mails[0]!.text)![1]!;
    expect(await enterPortal(token, client)).not.toBeNull();
    for (let i = 0; i < 4; i++) await askForLink(business, email, client);
    await expect(askForLink(business, email, client)).rejects.toThrow("Too many attempts");
  });

  it("stops at once when access is removed, and old links stay dead after it is given back", async () => {
    const c = await customer(desk, "Cal Poe");
    const s = await enter(desk, c, "Cal Poe");
    const [{ email }] = await owner`select email from portal_accounts where id = ${s.accountId}` as unknown as [{ email: string }];
    const waiting = tokenOf((await newPortalLink(desk, s.accountId)).url);
    await expect(invitePortal(desk, annId, { name: "Cal", email })).rejects.toThrow("already opens the portal for Cal Poe");
    await revokePortal(desk, s.accountId);
    expect(await portalMe(s.hash)).toBeNull();
    await expect(sendMessage(s, "still here", client)).rejects.toThrow("can't be changed");
    await invitePortal(desk, c, { name: "Cal Poe", email });
    expect([await enterPortal(waiting, client), await portalMe(s.hash)]).toEqual([null, null]);
  });

  it("follows the customer: archived, merged and deleted", async () => {
    const [c, into] = [await customer(desk, "Dee One"), await customer(desk, "Dee Two")];
    const s = await enter(desk, c, "Dee");
    await sendMessage(s, "Before the merge", client);
    await setArchived(desk, c, true);
    expect(await portalMe(s.hash)).toBeNull();
    await expect(invitePortal(desk, c, { name: "Dee", email: "dee2@home.test" })).rejects.toThrow("archived");
    await setArchived(desk, c, false);
    await mergeCustomers(manager, into, c);
    expect((await asCustomer(s, "select id from customers"))[0]!.id).toBe(into);
    expect((await portalConversation(s.hash)).messages).toHaveLength(1);
    await deleteCustomer(w.owner, into);
    expect(await portalMe(s.hash)).toBeNull();
  });
});

describe("asking and writing", () => {
  it("a request becomes one job, and the customer sees it", async () => {
    await requestService(ann, { ...R, address: a.address }, client);
    await requestService(ann, { ...R, address: "new", newAddress: "9 New Rd", details: "Second thing" }, client);
    await expect(requestService(ann, { ...R, address: "new" }, client)).rejects.toThrow("Enter the address");
    const [first, second] = await listRequests(desk);
    expect(first).toMatchObject({ customer: "Ann Lee", details: "Paint the fence", address: { id: a.address }, newAddress: null });
    expect(second).toMatchObject({ newAddress: "9 New Rd", address: null });
    expect(await openRequest(desk, first!.id)).toMatchObject({ customerId: annId });
    await expect(createJob(desk, benId, J, { requestId: first!.id })).rejects.toThrow("already dealt with");
    const job = await createJob(desk, annId, J, { requestId: first!.id });
    await expect(createJob(desk, annId, J, { requestId: first!.id })).rejects.toThrow("already dealt with");
    await expect(closeRequest(desk, second!.id, " ")).rejects.toThrow("Enter an answer");
    await closeRequest(desk, second!.id, "We don't work there.");
    const { requests } = await portalHome(ann.hash);
    expect(requests).toMatchObject([{ status: "declined", reply: "We don't work there." }, { status: "accepted", jobId: job }]);
    expect((await listRequests(desk)).length).toBe(0);
    expect((await listActivity(w.owner, undefined, 30)).find((e) => e.action === "portal.requested")).toMatchObject({ kind: "customer", who: null, details: { by: "Ann Lee" }, ip: client.ip });
  });

  it("messages go both ways, are marked read, and land in the history", async () => {
    await sendMessage(ben, "When are you coming?", client);
    expect((await inboxCounts(desk)).messages).toBe(1);
    expect((await listConversations(desk))[0]).toMatchObject({ id: benId, unread: 1, fromCustomer: true });
    await markRead(desk, benId);
    expect((await inboxCounts(desk)).messages).toBe(0);
    expect(await replyTo(desk, benId, "Tomorrow")).toBe(0);
    expect((await portalHome(ben.hash)).unread).toBe(2);
    expect((await portalConversation(ben.hash)).messages.map((m) => m.body)).toEqual(["Hello there", "When are you coming?", "Tomorrow"]);
    expect((await portalHome(ben.hash)).unread).toBe(0);
    expect((await getTimeline(desk, { type: "customer", id: benId })).filter((e) => e.kind === "portal.message").map((e) => [e.direction, e.who])).toEqual([["out", "The receptionist"], ["in", "Ben Ray"], ["out", "The manager"]]);
    await expect(replyTo(desk, await customer(desk, "No Portal"), "hi")).rejects.toThrow("can open the portal");
    expect(await dbError(asStaff(desk, `insert into portal_messages (tenant_id, customer_id, from_customer, body) values ('${w.tenantId}', '${benId}', true, 'forged')`))).toMatch(/row-level security/);
  });

  it("is limited, so nobody can flood the business", async () => {
    const s = await enter(desk, await customer(desk, "Flo Od"), "Flo");
    for (let i = 0; i < 30; i++) await sendMessage(s, `m${i}`, client);
    await expect(sendMessage(s, "one more", client)).rejects.toThrow("Too many attempts");
  });
});

describe("documents to sign", () => {
  it("are signed once, with who, when and where, and never change after", async () => {
    await expect(answerDocument(ann, a.agreement, true, { ...SIGN, name: "" }, client)).rejects.toThrow("your full name");
    await answerDocument(ann, a.agreement, true, SIGN, client);
    await expect(answerDocument(ann, a.agreement, false, SIGN, client)).rejects.toThrow("already answered");
    expect((await getAgreement(sales, a.agreement))!.a).toMatchObject({ status: "signed", signerName: "Ann Lee", signerIp: client.ip, signerAgent: "vitest", signature: SIGN.signature });
    await expect(cancelAgreement(manager, a.agreement)).rejects.toThrow("already answered");
    for (const q of [`update agreements set body = 'Pay double' where id = '${a.agreement}'`, `update agreements set signer_name = 'X' where id = '${a.agreement}'`]) expect(await dbError(asStaff(w.owner, q))).toMatch(/permission denied/);
    expect(await dbError(owner`update agreements set body = 'Pay double' where id = ${a.agreement}`)).toMatch(/final/);
    expect(await dbError(asStaff(w.owner, `update agreements set status = 'signed', decided_at = now() where id = '${b.agreement}'`))).toMatch(/Only the customer can sign|check constraint/);
  });

  it("can be a file, fixed by its fingerprint and kept with the signature", async () => {
    await expect(sendAgreement(sales, annId, { title: "Both", body: "x", fileId: a.hidden })).rejects.toThrow("one of the two");
    await expect(sendAgreement(sales, annId, { title: "Theirs", body: "", fileId: b.hidden })).rejects.toThrow("isn't on this customer's record");
    const { id } = await sendAgreement(sales, annId, { title: "Contract", body: "", fileId: a.hidden });
    expect((await getAgreement(sales, id))!.a.fileSha256).toBe(createHash("sha256").update(pdf).digest("hex"));
    expect(await portalFile({ hash: ann.hash, tenantId: w.tenantId }, a.hidden)).toContain(a.hidden);
    await expect(deleteFile(manager, a.hidden)).rejects.toThrow("sent to the customer to sign");
    await cancelAgreement(sales, id);
    expect(await portalFile({ hash: ann.hash, tenantId: w.tenantId }, a.hidden)).toBeNull();
    await expect(answerDocument(ann, id, true, SIGN, client)).rejects.toThrow("isn't available");
  });

  it("hide again what is no longer shared", async () => {
    await shareFile(desk, b.shown, false);
    expect((await portalDocuments(ben.hash)).files).toEqual([]);
    expect((await portalJob(ben.hash, b.job))!.files).toEqual([]);
  });
});

describe("following a job", () => {
  it("shows visits, first names and the report, not the crew's notes", async () => {
    const job = await createJob(desk, annId, J);
    await bookAppointment(desk, { type: "job", id: job }, { ...V, people: [tech.userId], date: plusDays(today, 9) });
    await completeJob(manager, job, { report: "All painted.", signerName: "", signature: "" });
    const seen = (await portalJob(ann.hash, job))!;
    expect(seen).toMatchObject({ job: { status: "completed", report: "All painted.", scope: "Two coats" }, visits: [{ crew: ["The"] }] });
    expect(JSON.stringify(seen)).not.toMatch(/Key under|Bring ladder|technician/);
  });
});

describe("booking online", () => {
  const all = [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, starts: "09:00", ends: "12:00" }));
  const pick = async (n = 0) => (await openTimes(ann.hash, "estimate_visit")).times[n]!.toISOString();

  it("offers nothing until visits and people are set up", async () => {
    expect((await openTimes(ann.hash, "estimate_visit")).times).toEqual([]);
    await portalSetup();
    expect((await openTimes(ann.hash, "estimate_visit")).times).toEqual([]);
    await saveWeek(manager, tech.userId, all);
    expect((await openTimes(ann.hash, "estimate_visit")).times).toEqual([]);
    await saveProfile(manager, tech.userId, { title: "", phone: "", startedOn: "", takesBookings: true });
    const { times } = await openTimes(ann.hash, "estimate_visit");
    expect(times.length).toBeGreaterThan(50);
    expect(times[0]!.getTime()).toBeGreaterThan(Date.now() + 24 * 3_600_000);
    const local = new Set(times.map((t) => new Intl.DateTimeFormat("en-GB", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit" }).format(t)));
    expect([...local].sort()).toEqual(["09:00", "09:30", "10:00", "10:30", "11:00"]);
    expect((await openTimes(rex.hash, "estimate_visit")).times).toEqual([]);
  });

  it("gives one time to one customer, even when two ask at once", async () => {
    const start = await pick(4);
    const got = await Promise.allSettled([ann, ben].map((s) => bookVisit(s, { type: "estimate_visit", start, notes: "Side door" }, client)));
    expect(got.map((g) => g.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(String((got.find((g) => g.status === "rejected") as PromiseRejectedResult).reason)).toContain("just taken");
    expect((await openTimes(ann.hash, "estimate_visit")).times.map((t) => t.toISOString())).not.toContain(start);
    expect(await bookedOnline(desk)).toMatchObject([{ title: "Estimate visit", notes: "Side door", people: "The technician", cancelledAt: null }]);
  });

  it("keeps to the hours, the notice and time off", async () => {
    const start = new Date(await pick(20));
    const book = (at: Date, type = "estimate_visit") => bookVisit(ann, { type, start: at.toISOString(), notes: "" }, client);
    await expect(book(new Date(start.getTime() + 7 * 60_000))).rejects.toThrow("just taken");
    await expect(book(new Date(Date.now() + 3_600_000))).rejects.toThrow("just taken");
    await expect(book(start, "other")).rejects.toThrow("can't be booked online");
    const date = todayIn("America/New_York", start);
    await askTimeOff(manager, tech.userId, { startsOn: date, endsOn: date, note: "" });
    await expect(book(start)).rejects.toThrow("just taken");
  });

  it("lets them cancel their own visits in time, and nobody else's", async () => {
    const s = await enter(desk, await customer(desk, "Eve Kay"), "Eve Kay");
    await bookVisit(s, { type: "estimate_visit", start: await pick(8), notes: "" }, client);
    const [v] = (await portalHome(s.hash)).visits;
    expect(v).toMatchObject({ mine: true });
    await expect(cancelVisit(ann, v!.id, client)).rejects.toThrow("already changed");
    await expect(cancelVisit(ann, a.visit, client)).rejects.toThrow("already changed"); // booked by the office
    await owner`update appointments set starts_at = now() + interval '2 hours', ends_at = now() + interval '3 hours' where id = ${v!.id}`;
    await expect(cancelVisit(s, v!.id, client)).rejects.toThrow("too close");
    await owner`update appointments set starts_at = now() + interval '3 days', ends_at = now() + interval '3 days 1 hour' where id = ${v!.id}`;
    await cancelVisit(s, v!.id, client);
    expect((await portalHome(s.hash)).visits).toEqual([]);
    for (let i = 0; i < 5; i++) await bookVisit(s, { type: "estimate_visit", start: await pick(25 + i * 5), notes: "" }, client);
    await expect(bookVisit(s, { type: "estimate_visit", start: await pick(60), notes: "" }, client)).rejects.toThrow("five visits");
  });
});

describe("the portal as a feature", () => {
  it("closes when it is turned off, and hides features that are", async () => {
    await setModule(rival.owner, "billing", false);
    expect(await portalMe(rex.hash)).toMatchObject({ billing: false, jobs: true });
    expect((await portalHome(rex.hash)).owed).toEqual([]);
    expect(await asCustomer(rex, "select id from invoices")).toHaveLength(0);
    await setModule(rival.owner, "portal", false);
    expect(await portalMe(rex.hash)).toBeNull();
    expect(await asCustomer(rex, "select id from jobs")).toHaveLength(0);
    await expect(listRequests(rival.owner)).rejects.toThrow();
  });

  it("is read-only while the workspace is, and shut when it closes", async () => {
    await setWorkspaceStatus(w.staff, w.tenantId, "suspended", { reason: "Unpaid", noticeOn: today } as never);
    expect(await portalMe(ann.hash)).toMatchObject({ writable: false });
    expect((await portalJobs(ann.hash)).rows.length).toBeGreaterThan(0);
    await expect(sendMessage(ann, "hello", client)).rejects.toThrow("can't be changed");
    await expect(requestService(ann, { ...R, address: a.address }, client)).rejects.toThrow("can't be changed");
    await owner`update tenants set status = 'closed' where id = ${w.tenantId}`;
    expect(await portalMe(ann.hash)).toBeNull();
  });
});

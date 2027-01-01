import { sql } from "drizzle-orm";
import Stripe from "stripe";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/stripe/webhook/route";
import { withTenant } from "@/db";
import { listCatalog, saveCatalogItem, setCatalogArchived } from "@/lib/billing/catalog";
import { approvedWaiting, copyEstimate, createEstimate, decideEstimate, deleteEstimate, estimatesOf, getEstimate, listEstimates, sendEstimate, updateEstimate } from "@/lib/billing/estimates";
import { balanceOf, createInvoice, deleteInvoice, getInvoice, invoiceFromEstimate, listInvoices, recordPayment, refundPayment, remindInvoice, sendInvoice, updateInvoice, voidInvoice } from "@/lib/billing/invoices";
import { parseMoney, parsePercent, remaining, splitEvenly, totals } from "@/lib/billing/math";
import { answerEstimate, publicEstimate, publicInvoice } from "@/lib/billing/public";
import { moneyReport } from "@/lib/billing/report";
import { amountDue, canPayOnline, checkoutInvoice, connectStripe, paymentAccount, refreshStripe } from "@/lib/billing/stripe";
import { mergeCustomers } from "@/lib/customers/duplicates";
import { createCustomer, deleteCustomer } from "@/lib/customers/service";
import { getTimeline } from "@/lib/customers/timeline";
import { plusDays, todayIn } from "@/lib/format";
import { loadConfig, saveBilling, setModule } from "@/lib/modules/config";
import { createLead, winLead } from "@/lib/sales/leads";
import { createJob, jobFromEstimate } from "@/lib/work/jobs";
import { addMember, client, dbError, makeWorkspace, owner, type Person } from "./support/fixtures";

let w: Awaited<ReturnType<typeof makeWorkspace>>, rival: typeof w;
let manager: Person, sales: Person, desk: Person, tech: Person;
const today = todayIn("America/New_York");
const NONE = { kind: "none" as const, value: "" };
const line = (name: string, price: string, over = {}) => ({ name, price, description: "", unit: "", quantity: "1", taxable: true, catalogItemId: "", ...over });
const E: Parameters<typeof updateEstimate>[2] = { title: "Repaint hall", recipient: "Dana Reyes", notes: "", terms: "", tax: "", discount: NONE, deposit: NONE, validUntil: plusDays(today, 30), lines: [line("Painting", "1000")] };
const I = { title: "Hall repaint", recipient: "Dana Reyes", notes: "", terms: "", tax: "", discount: NONE, lines: [line("Painting", "1000")], schedule: [{ label: "Full amount", dueOn: plusDays(today, 14), amount: "" }] };
const MAIL = { email: "", message: "" };
const YES = { name: "Dana Reyes", signature: "M1 1 L9 9", reason: "" };
const customer = async (by: Person, name: string) => ((await createCustomer(by, { kind: "person", name, email: "", phone: "", tags: "" }, true)) as { id: string }).id;
const raw = (p: Person, q: string) => withTenant(p, (tx) => tx.execute(sql.raw(q)));
const keyOf = async (t: "estimates" | "invoices", id: string) => (await owner`select key from ${owner(t)} where id = ${id}`)[0]!.key as string;
const issued = async (c: string, over: Partial<typeof I> = {}) => { const id = await createInvoice(manager, c, { ...I, ...over }); await sendInvoice(manager, id, MAIL); return id; };
const pay = (by: Person, id: string, amount: string, receivedOn = today) => recordPayment(by, id, { amount, method: "check", receivedOn, reference: "1042" });
const approved = async (c: string, over: Partial<typeof E> = {}) => { const id = await createEstimate(sales, { customerId: c }, { ...E, ...over }); await sendEstimate(sales, id, MAIL); await answerEstimate(await keyOf("estimates", id), true, { ...YES, revision: 1 }, client); return id; };

beforeAll(async () => {
  [w, rival] = [await makeWorkspace("Bills"), await makeWorkspace("Rival")];
  manager = await addMember(w.owner, "manager");
  sales = await addMember(w.owner, "sales");
  desk = await addMember(w.owner, "receptionist");
  tech = await addMember(w.owner, "technician");
  const { version } = await withTenant(w.owner, loadConfig);
  await saveBilling(w.owner, { taxRates: [{ name: "Sales tax", rate: 8875 }, { name: "Reduced", rate: 4000 }], usualTax: 0, estimateDays: 30, invoiceDays: 14, estimateTerms: "50% up front.", invoiceTerms: "Thanks.", letterhead: "License 123", paymentInstructions: "Checks to Bills LLC" }, version);
});

describe("the arithmetic", () => {
  it("is exact to the cent, with discounts shared across taxed and untaxed lines", () => {
    expect(totals([{ quantity: 2.5, unitPriceCents: 1999, taxable: true }, { quantity: 1, unitPriceCents: 5000, taxable: false }], { kind: "percent", value: 10_000 }, 8875)).toEqual({ amounts: [4998, 5000], subtotalCents: 9998, discountCents: 1000, taxCents: 399, totalCents: 9397 });
    expect(totals([{ quantity: 1, unitPriceCents: 500, taxable: true }], { kind: "amount", value: 9999 }, 8875)).toMatchObject({ discountCents: 500, taxCents: 0, totalCents: 0 });
    expect(totals([{ quantity: 999_999.999, unitPriceCents: 99_999, taxable: true }], null, 0).subtotalCents).toBe(99_998_999_900);
    expect(splitEvenly(10_000, 3)).toEqual([3334, 3333, 3333]);
    expect(remaining([{ label: "a", dueOn: "", amountCents: 300 }, { label: "b", dueOn: "", amountCents: 700 }], 450).map((x) => x.openCents)).toEqual([0, 550]);
  });
  it("reads amounts and percentages the way people type them, and nothing else", () => {
    expect(["1250", "$1,250.50", "0.5", " 7 "].map(parseMoney)).toEqual([125000, 125050, 50, 700]);
    for (const bad of ["", "abc", "1.234", "1,25", "-5", "1e5"]) expect(parseMoney(bad), bad).toBeNull();
    expect(["8.875", "10%", "100"].map(parsePercent)).toEqual([8875, 10000, 100000]);
    for (const bad of ["100.1", "8.8751", "-1", ""]) expect(parsePercent(bad), bad).toBeNull();
  });
});

describe("services and prices", () => {
  it("are kept by managers and leave existing documents alone", async () => {
    const item = { kind: "service" as const, name: "Painting", description: "Two coats", unit: "hour", price: "60", taxable: true };
    const id = await saveCatalogItem(manager, item);
    for (const p of [sales, desk, tech]) await expect(saveCatalogItem(p, item)).rejects.toThrow("permission");
    const c = await customer(sales, "Cat");
    const e = await createEstimate(sales, { customerId: c }, { ...E, lines: [line("Painting", "55", { catalogItemId: id, quantity: "3" })] });
    await saveCatalogItem(manager, { ...item, price: "99" }, id);
    expect((await getEstimate(sales, e))!.lines[0]).toMatchObject({ unitPriceCents: 5500, amountCents: 16500 });
    await setCatalogArchived(manager, id, true);
    expect((await listCatalog(sales)).map((i) => i.id)).not.toContain(id);
    const theirs = await saveCatalogItem(rival.owner, item);
    await expect(createEstimate(sales, { customerId: c }, { ...E, lines: [line("X", "1", { catalogItemId: theirs })] })).rejects.toThrow("was removed");
  });
});

describe("estimates", () => {
  it("are priced by the server, sent, and approved by the customer from their link", async () => {
    const c = await customer(sales, "Dana");
    const id = await createEstimate(sales, { customerId: c }, { ...E, tax: "sales_tax", discount: { kind: "amount", value: "100" }, deposit: { kind: "percent", value: "50" } });
    const key = await keyOf("estimates", id);
    expect((await getEstimate(sales, id))!.estimate).toMatchObject({ status: "draft", subtotalCents: 100_000, discountCents: 10_000, taxCents: 7988, totalCents: 97_988, depositCents: 48_994, taxName: "Sales tax" });
    expect(await publicEstimate(key)).toBeNull();
    const sent = await sendEstimate(sales, id, MAIL);
    expect(sent).toMatchObject({ emailed: false });
    expect(sent.url).toBe(`https://${w.slug}.crm.test/e/${key}`);
    expect(await publicEstimate(key)).toMatchObject({ status: "sent", total: 97_988, deposit: 48_994, letterhead: "License 123", lines: [{ name: "Painting", quantity: 1 }] });
    await expect(answerEstimate(key, true, { ...YES, name: " ", revision: 1 }, client)).rejects.toThrow("your full name");
    await answerEstimate(key, true, { ...YES, revision: 1 }, client);
    expect((await getEstimate(sales, id))!.estimate).toMatchObject({ status: "approved", decidedVia: "online", signerName: "Dana Reyes", signerIp: "203.0.113.5", signature: "M1 1 L9 9" });
    await expect(answerEstimate(key, false, { ...YES, revision: 1 }, client)).rejects.toThrow("already answered");
    await expect(updateEstimate(sales, id, E)).rejects.toThrow("can't change");
    await expect(deleteEstimate(sales, id)).rejects.toThrow("stays on their record");
    expect((await getTimeline(desk, { type: "customer", id: c })).map((e) => e.kind)).toEqual(expect.arrayContaining(["estimate.created", "estimate.sent", "estimate.approved"]));
    const copy = await copyEstimate(sales, id);
    expect((await getEstimate(sales, copy))!).toMatchObject({ estimate: { status: "draft", totalCents: 97_988, signerName: null, revision: 1 }, lines: [{ name: "Painting" }] });
  });

  it("can't be approved in a version the customer wasn't looking at, or after they expire", async () => {
    const id = await createEstimate(sales, { customerId: await customer(sales, "Lee") }, E);
    const key = await keyOf("estimates", id);
    await sendEstimate(sales, id, MAIL);
    await updateEstimate(sales, id, { ...E, lines: [line("Painting", "1500")] });
    await expect(answerEstimate(key, true, { ...YES, revision: 1 }, client)).rejects.toThrow("was updated while you had it open");
    await owner`update estimates set valid_until = ${plusDays(today, -1)} where id = ${id}`;
    expect(await publicEstimate(key)).toMatchObject({ revision: 2, expired: true, total: 150_000 });
    await expect(answerEstimate(key, true, { ...YES, revision: 2 }, client)).rejects.toThrow("expired");
    await expect(sendEstimate(sales, id, MAIL)).rejects.toThrow("has passed");
    await answerEstimate(key, false, { name: "Lee", signature: "", reason: "Too late", revision: 2 }, client);
    await updateEstimate(sales, id, E); // a new version after a no is a draft again, and off their link until sent
    expect((await getEstimate(sales, id))!.estimate).toMatchObject({ status: "draft", declineReason: null, revision: 3 });
    expect(await publicEstimate(key)).toBeNull();
  });

  it("record an answer given in person under the name of who entered it", async () => {
    const id = await createEstimate(sales, { customerId: await customer(sales, "Kim") }, E);
    await expect(decideEstimate(sales, id, true, { name: "Kim", note: "" })).rejects.toThrow("Send the estimate first");
    await sendEstimate(sales, id, MAIL);
    await expect(decideEstimate(desk, id, true, { name: "Kim", note: "" })).rejects.toThrow("permission");
    await decideEstimate(sales, id, true, { name: "Kim", note: "" });
    expect(await getEstimate(sales, id)).toMatchObject({ estimate: { status: "approved", decidedVia: "staff", decidedBy: sales.userId }, decider: "The sales" });
  });

  it("follow a lead to the customer it becomes, then to a job without prices", async () => {
    const leadId = await createLead(sales, { name: "Ana Lead", email: "", phone: "", address: "", summary: "", details: "", value: "", source: "website", assignedTo: "", referredById: "", customerId: "" });
    const id = await createEstimate(sales, { leadId }, { ...E, lines: [line("Painting", "50", { quantity: "3", unit: "hour", description: "Two coats" }), line("Cleanup", "20")] });
    await sendEstimate(sales, id, MAIL);
    await answerEstimate(await keyOf("estimates", id), true, { ...YES, revision: 1 }, client);
    await expect(invoiceFromEstimate(manager, id)).rejects.toThrow("Mark the lead as won first");
    await winLead(sales, leadId, { createNew: true } as never);
    const customerId = (await getEstimate(sales, id))!.estimate.customerId!;
    expect(customerId).toBeTruthy();
    expect((await estimatesOf(sales, { customerId })).map((e) => e.id)).toEqual([id]);
    const before = await approvedWaiting(sales);
    const from = (await jobFromEstimate(sales, id))!;
    expect(from.scope).toBe("3 hour Painting\nTwo coats\nCleanup");
    await expect(createJob(sales, await customer(sales, "Other"), { title: "x", addressId: "", scope: "", instructions: "", customerInstructions: "", estimatedHours: "" }, { estimateId: id })).rejects.toThrow("different customer");
    await createJob(sales, customerId, { title: "x", addressId: "", scope: from.scope, instructions: "", customerInstructions: "", estimatedHours: "" }, { estimateId: id });
    expect(await approvedWaiting(sales)).toBe(before - 1);
  });

  it("stop working for the public when the feature or workspace is off", async () => {
    const other = await makeWorkspace("Off");
    const id = await createEstimate(other.owner, { customerId: await customer(other.owner, "X") }, E);
    await sendEstimate(other.owner, id, MAIL);
    const key = await keyOf("estimates", id);
    expect(await publicEstimate(key)).not.toBeNull();
    await setModule(other.owner, "billing", false);
    expect(await publicEstimate(key)).toBeNull();
    await expect(answerEstimate(key, true, { ...YES, revision: 1 }, client)).rejects.toThrow("isn't available");
    await expect(listEstimates(other.owner, "all")).rejects.toThrow();
    for (const bad of ["", "x", "a".repeat(43), `${key}'`]) expect(await publicEstimate(bad)).toBeNull();
  });
});

describe("invoices", () => {
  it("from an estimate carry what was approved, once, with the deposit due first", async () => {
    const c = await customer(sales, "Dep");
    const e = await approved(c, { tax: "sales_tax", deposit: { kind: "amount", value: "300" } });
    const [one, two] = await Promise.allSettled([invoiceFromEstimate(manager, e), invoiceFromEstimate(manager, e)]);
    expect([one.status, two.status].sort()).toEqual(["fulfilled", "rejected"]);
    const id = (one.status === "fulfilled" ? one : (two as PromiseFulfilledResult<string>)).value;
    const inv = (await getInvoice(manager, id))!;
    expect(inv).toMatchObject({ invoice: { status: "draft", number: null, totalCents: 108_875, taxName: "Sales tax" }, installments: [{ label: "Deposit", dueOn: today, amountCents: 30_000 }, { label: "Balance", amountCents: 78_875 }] });
    await sendInvoice(manager, id, MAIL);
    await expect(invoiceFromEstimate(manager, e)).rejects.toThrow("already has an invoice");
    await voidInvoice(manager, id, "Wrong address");
    expect(await invoiceFromEstimate(manager, e)).not.toBe(id);
  });

  it("are numbered when issued and can't be rewritten afterwards, even in the database", async () => {
    const c = await customer(sales, "Frozen");
    const draft = await createInvoice(manager, c, I);
    expect(await publicInvoice(await keyOf("invoices", draft))).toBeNull();
    await updateInvoice(manager, draft, { ...I, title: "Better title" });
    const gone = await createInvoice(manager, c, I);
    await deleteInvoice(manager, gone);
    await sendInvoice(manager, draft, MAIL);
    const second = await issued(c);
    const [a, b] = [(await getInvoice(manager, draft))!.invoice, (await getInvoice(manager, second))!.invoice];
    expect(b.number).toBe(a.number! + 1);
    await expect(updateInvoice(manager, draft, I)).rejects.toThrow("can't change");
    await expect(deleteInvoice(manager, draft)).rejects.toThrow("Void it instead");
    for (const q of [`update invoices set total_cents = 1, subtotal_cents = 1, tax_cents = 0, discount_cents = 0 where id = '${draft}'`, `update invoice_lines set name = 'x' where invoice_id = '${draft}'`, `delete from invoice_installments where invoice_id = '${draft}'`, `update invoices set paid_cents = 100000 where id = '${draft}'`, `update invoices set status = 'draft', number = null, issued_on = null where id = '${draft}'`])
      expect(await dbError(raw(manager, q)), q).not.toBe("no error");
    await voidInvoice(manager, second, "Duplicate");
    expect(await publicInvoice(await keyOf("invoices", second))).toMatchObject({ status: "void" });
    await expect(pay(manager, second, "1")).rejects.toThrow("voided");
  });

  it("refuse schedules that don't add up, run backwards or are already late", async () => {
    const c = await customer(sales, "Plan");
    const s = (label: string, days: number, amount = "") => ({ label, dueOn: plusDays(today, days), amount });
    await expect(createInvoice(manager, c, { ...I, schedule: [s("A", 1, "900"), s("B", 2, "900"), s("C", 3)] })).rejects.toThrow("more than the total");
    await expect(createInvoice(manager, c, { ...I, schedule: [s("A", 5, "100"), s("B", 2)] })).rejects.toThrow("in order");
    const late = await createInvoice(manager, c, { ...I, schedule: [s("A", -1)] });
    await expect(sendInvoice(manager, late, MAIL)).rejects.toThrow("due date on this invoice has passed");
    await expect(sendInvoice(manager, await createInvoice(manager, c, { ...I, lines: [line("Free", "0")] }), MAIL)).rejects.toThrow("comes to nothing");
  });

  it("are for managers: others read them, and technicians see nothing", async () => {
    const c = await customer(sales, "Roles");
    const id = await issued(c);
    for (const p of [sales, desk]) {
      expect((await getInvoice(p, id))!.invoice.id).toBe(id);
      await expect(createInvoice(p, c, I)).rejects.toThrow("permission");
      await expect(voidInvoice(p, id, "x")).rejects.toThrow("permission");
      await expect(moneyReport(p, today, today)).rejects.toThrow("permission");
    }
    await expect(createEstimate(desk, { customerId: c }, E)).rejects.toThrow("permission");
    await expect(pay(sales, id, "1")).rejects.toThrow("permission");
    for (const p of [() => getInvoice(tech, id), () => listInvoices(tech, "all"), () => listEstimates(tech, "all"), () => balanceOf(tech, c), () => pay(tech, id, "1")]) await expect(p()).rejects.toThrow("permission");
  });
});

describe("payments", () => {
  it("settle the earliest installment first, and can never add up to more than the total", async () => {
    const c = await customer(sales, "Payer");
    const id = await issued(c, { schedule: [{ label: "Deposit", dueOn: today, amount: "400" }, { label: "Rest", dueOn: plusDays(today, 30), amount: "" }] });
    await pay(desk, id, "450");
    const i = (await getInvoice(manager, id))!;
    expect(i.installments.map((x) => x.openCents)).toEqual([0, 55_000]);
    expect(i.payments[0]).toMatchObject({ amountCents: 45_000, by: "The receptionist", provider: null });
    await expect(pay(desk, id, "600")).rejects.toThrow("more than the $550 still to pay");
    await expect(pay(desk, id, "10", plusDays(today, 1))).rejects.toThrow("future");
    const both = await Promise.allSettled([pay(desk, id, "500"), pay(manager, id, "500")]);
    expect(both.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await getInvoice(manager, id))!.invoice.paidCents).toBe(95_000);
    await pay(desk, id, "50");
    expect((await listInvoices(manager, "paid")).rows.map((r) => r.id)).toContain(id);
    await expect(voidInvoice(manager, id, "x")).rejects.toThrow("Refund them first");
  });

  it("are corrected with a reason, never erased, and only by managers", async () => {
    const id = await issued(await customer(sales, "Refund"));
    await pay(desk, id, "1000");
    const p = (await getInvoice(manager, id))!.payments[0]!;
    await expect(refundPayment(desk, p.id, { amount: "1", note: "x" })).rejects.toThrow("permission");
    await expect(refundPayment(manager, p.id, { amount: "1001", note: "x" })).rejects.toThrow("more than is left");
    await expect(refundPayment(manager, p.id, { amount: "10", note: "" })).rejects.toThrow("Enter why");
    await Promise.allSettled([refundPayment(manager, p.id, { amount: "600", note: "Typo" }), refundPayment(manager, p.id, { amount: "600", note: "Typo" })]);
    expect((await getInvoice(manager, id))!.invoice.paidCents).toBe(40_000);
    for (const q of [`delete from payments`, `update payments set amount_cents = 1`, `insert into payments (tenant_id, invoice_id, amount_cents, method, received_on, provider, provider_ref) values ('${w.tenantId}', '${id}', 5, 'online', now(), 'stripe', 'pi_fake')`, `insert into payments (tenant_id, invoice_id, amount_cents, method, received_on, recorded_by) values ('${w.tenantId}', '${id}', 5, 'cash', now(), '${desk.userId}')`])
      expect(await dbError(raw(manager, q)), q).toMatch(/permission denied|row-level security/);
  });

  it("decide what is overdue, for the list, the balance and the report", async () => {
    const other = await makeWorkspace("Report");
    const o = other.owner;
    const c = await customer(o, "Late");
    const make = async (schedule: typeof I.schedule) => { const id = await createInvoice(o, c, { ...I, schedule }); await sendInvoice(o, id, MAIL); return id; };
    const s = (label: string, days: number, amount = "") => ({ label, dueOn: plusDays(today, days), amount });
    const a = await make([s("Deposit", 0, "400"), s("Rest", 30)]);
    const b = await make([s("All", 1)]);
    await pay(o, a, "100");
    // Time passes: everything was issued and due 40 days earlier.
    await owner.begin(async (q) => { await q`alter table invoice_installments disable trigger user`; await q`update invoice_installments set due_on = due_on - 40 where tenant_id = ${other.tenantId}`; await q`alter table invoice_installments enable trigger user`; });
    expect((await listInvoices(o, "overdue")).rows.map((r) => r.id).sort()).toEqual([a, b].sort());
    expect(await balanceOf(o, c)).toEqual({ owed: 190_000, late: 190_000 });
    const r = await moneyReport(o, today, today);
    expect(r).toMatchObject({ invoiced: { n: 2, total: 200_000 }, collected: { total: 10_000 }, aging: { current: 0, d30: 60_000, d60: 130_000, d90: 0, older: 0 }, services: [{ name: "Painting", n: 2, total: 200_000 }], debtors: [{ name: "Late", owed: 190_000, late: true }], methods: [{ method: "check", total: 10_000 }] });
    expect(r.months).toEqual([{ month: today.slice(0, 7), invoiced: 200_000, collected: 10_000 }]);
    await expect(remindInvoice(o, a, { email: "x@y.test", message: "" })).rejects.toThrow("Email isn't connected");
  });
});

describe("sending by email", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
  it("carries the link and the business's reply address, and hands the link over when email fails", async () => {
    vi.stubEnv("RESEND_API_KEY", "re_test");
    vi.stubEnv("EMAIL_FROM", "mail@agency.test");
    await owner`update tenant_settings set support_email = 'office@bills.test' where tenant_id = ${w.tenantId}`;
    const mails: Record<string, unknown>[] = [];
    let status = 200;
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => { mails.push(JSON.parse(String(init.body))); return Response.json({}, { status }); });
    const id = await issued(await customer(sales, "Mail"));
    expect(mails).toHaveLength(0);
    expect(await remindInvoice(manager, id, { email: "dana@example.test", message: "Hi Dana" })).toMatchObject({ emailed: true });
    expect(mails[0]).toMatchObject({ reply_to: "office@bills.test", subject: expect.stringContaining("Payment reminder") });
    expect(String(mails[0]!.text)).toContain(`/i/${await keyOf("invoices", id)}`);
    expect((await getInvoice(manager, id))!.invoice.remindedAt).not.toBeNull();
    status = 500;
    expect(await sendInvoice(manager, id, { email: "dana@example.test", message: "" })).toMatchObject({ emailed: false, problem: expect.any(String), url: expect.stringContaining("/i/") });
  });
});

describe("customers with money on record", () => {
  it("merge with everything they have, and can't be erased once billed", async () => {
    const [keep, other] = [await customer(sales, "Keep"), await customer(sales, "Gone")];
    const [e, i] = [await approved(other), await issued(other)];
    await mergeCustomers(manager, keep, other);
    expect((await getEstimate(sales, e))!.estimate.customerId).toBe(keep);
    expect((await getInvoice(sales, i))!.invoice.customerId).toBe(keep);
    await expect(deleteCustomer(w.owner, keep)).rejects.toThrow(/invoice/);
    const draftOnly = await customer(sales, "Draft only");
    await createInvoice(manager, draftOnly, I);
    await deleteCustomer(w.owner, draftOnly);
  });
});

describe("another business", () => {
  it("sees and changes nothing, in the app or the database", async () => {
    const c = await customer(sales, "Private");
    const [e, i] = [await approved(c), await issued(c)];
    await pay(desk, i, "1");
    const o = rival.owner;
    expect(await getEstimate(o, e)).toBeNull();
    expect(await getInvoice(o, i)).toBeNull();
    for (const p of [() => updateEstimate(o, e, E), () => sendEstimate(o, e, MAIL), () => copyEstimate(o, e), () => invoiceFromEstimate(o, e), () => voidInvoice(o, i, "x"), () => pay(o, i, "1"), () => createInvoice(o, c, I), () => createEstimate(o, { customerId: c }, E)]) await expect(p()).rejects.toThrow(/doesn't exist|removed|deleted/i);
    for (const t of ["counters", "catalog_items", "estimates", "estimate_lines", "invoices", "invoice_lines", "invoice_installments", "payments", "payment_accounts", "work_events"]) {
      expect((await raw(o, `select 1 from ${t} where tenant_id = '${w.tenantId}'`)).length, t).toBe(0);
      if (!["payments", "work_events", "counters"].includes(t)) expect((await raw(o, `delete from ${t} where tenant_id = '${w.tenantId}' returning 1`)).length, t).toBe(0);
    }
  });
});

describe("Stripe", () => {
  const SECRET = "whsec_test_secret";
  const signer = new Stripe("sk_test_x");
  const on = () => Object.assign(process.env, { STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: SECRET });
  const off = () => { delete process.env.STRIPE_SECRET_KEY; delete process.env.STRIPE_WEBHOOK_SECRET; };
  /** Answers the way Stripe's API does, and keeps what was asked. */
  const api = (answers: Record<string, object>) => {
    const calls: { path: string; body: string; account: string | null }[] = [];
    vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit) => {
      const path = new URL(String(url)).pathname;
      calls.push({ path, body: decodeURIComponent(String(init.body ?? "")), account: new Headers(init.headers).get("stripe-account") });
      return Response.json(answers[path] ?? { error: { message: "no such thing" } }, { status: answers[path] ? 200 : 404 });
    });
    return calls;
  };
  let n = 0;
  const send = async (type: string, object: object, over: { account?: string; livemode?: boolean } = {}, secret = SECRET) => {
    const body = JSON.stringify({ id: `evt_${++n}`, object: "event", type, created: Math.floor(Date.now() / 1000), livemode: false, account: "acct_1", data: { object }, ...over });
    const r = await POST(new Request("http://x/api/stripe/webhook", { method: "POST", body, headers: { "stripe-signature": signer.webhooks.generateTestHeaderString({ payload: body, secret }) } }));
    return { status: r.status, result: r.ok ? (await r.json()).result : null };
  };
  const session = (invoice: string, over = {}) => ({ object: "checkout.session", metadata: { invoice }, payment_intent: `pi_${invoice}`, payment_status: "paid", amount_total: 100_000, currency: "usd", ...over });
  let c: string;
  beforeAll(async () => { c = await customer(sales, "Online"); });
  afterEach(() => { vi.unstubAllGlobals(); });
  afterAll(off);

  it("says it isn't connected until it is", async () => {
    off();
    const key = await keyOf("invoices", await issued(c));
    expect(canPayOnline((await publicInvoice(key))!)).toBe(false);
    await expect(checkoutInvoice(key, false)).rejects.toThrow("isn't available for this invoice");
    await expect(connectStripe(w.owner, "o@biz.test", "us")).rejects.toThrow("aren't connected yet");
    expect((await send("account.updated", {})).status).toBe(404);
  });

  it("opens the owner's own account and counts as ready only when Stripe says so", async () => {
    on();
    const calls = api({ "/v2/core/accounts": { id: "acct_1", object: "v2.core.account" }, "/v2/core/account_links": { url: "https://connect.stripe.test/go" }, "/v2/core/accounts/acct_1": { id: "acct_1", configuration: { merchant: { capabilities: { card_payments: { status: "active" } } } } } });
    await expect(connectStripe(manager, "m@biz.test", "us")).rejects.toThrow("permission");
    expect(calls).toHaveLength(0);
    expect(await connectStripe(w.owner, "o@biz.test", "us")).toBe("https://connect.stripe.test/go");
    expect(await connectStripe(w.owner, "o@biz.test", "us")).toBe("https://connect.stripe.test/go");
    expect(calls.filter((x) => x.path === "/v2/core/accounts")).toHaveLength(1);
    expect(await paymentAccount(w.owner)).toEqual({ account: "acct_1", ready: false });
    expect(await refreshStripe(w.owner)).toMatchObject({ ready: true });
    expect(await dbError(raw(manager, `insert into payment_accounts (tenant_id, account_ref) values ('${w.tenantId}', 'acct_evil')`))).toContain("row-level security");
  });

  it("charges what the server works out is due, on the business's own account", async () => {
    const id = await issued(c, { schedule: [{ label: "Deposit", dueOn: today, amount: "400" }, { label: "Rest", dueOn: plusDays(today, 30), amount: "" }] });
    const key = await keyOf("invoices", id);
    expect(amountDue((await publicInvoice(key))!)).toBe(40_000);
    const calls = api({ "/v1/checkout/sessions": { url: "https://checkout.stripe.test/pay" } });
    expect(await checkoutInvoice(key, false)).toBe("https://checkout.stripe.test/pay");
    expect(calls[0]).toMatchObject({ account: "acct_1" });
    expect(calls[0]!.body).toContain("line_items[0][price_data][unit_amount]=40000");
    await checkoutInvoice(key, true);
    expect(calls[1]!.body).toContain("unit_amount]=100000");
  });

  it("records a payment once, only from a signed message for that business's invoice", async () => {
    const id = await issued(c);
    const paid = async () => (await getInvoice(manager, id))!.invoice.paidCents;
    expect((await send("checkout.session.completed", session(id), {}, "whsec_wrong")).status).toBe(400);
    expect((await send("checkout.session.completed", session(id, { payment_status: "unpaid" }))).result).toBe("ignored");
    expect((await send("checkout.session.completed", session(id), { livemode: true })).result).toBe("ignored");
    expect((await send("checkout.session.completed", session(id), { account: "acct_other" })).result).toBe("unknown");
    expect((await send("checkout.session.completed", session(id, { currency: "eur" }))).result).toBe("unknown");
    expect(await paid()).toBe(0);
    const all = await Promise.all([1, 2, 3].map(() => send("checkout.session.completed", session(id))));
    expect(all.map((r) => r.result).sort()).toEqual(["ok", "repeat", "repeat"]);
    expect(await paid()).toBe(100_000);
    const p = (await getInvoice(manager, id))!.payments[0]!;
    expect(p).toMatchObject({ method: "online", provider: "stripe", recordedBy: null });
    await expect(refundPayment(manager, p.id, { amount: "1", note: "x" })).rejects.toThrow("in Stripe");
    expect((await send("charge.refunded", { payment_intent: `pi_${id}`, amount_refunded: 30_000 })).result).toBe("ok");
    expect((await send("charge.refunded", { payment_intent: `pi_${id}`, amount_refunded: 10_000 })).result).toBe("repeat"); // arrived late
    expect(await paid()).toBe(70_000);
    await send("account.application.deauthorized", {});
    expect(await paymentAccount(w.owner)).toMatchObject({ ready: false });
  });

  it("keeps money that arrives for an invoice voided or paid in the meantime", async () => {
    const id = await issued(c);
    await pay(desk, id, "1000");
    expect((await send("checkout.session.completed", session(id))).result).toBe("ok");
    expect((await getInvoice(manager, id))!.payments).toHaveLength(2);
  });
});

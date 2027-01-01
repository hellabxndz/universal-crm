import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { schema, withTenant } from "@/db";
import { createCustomer, deleteCustomer, getCustomer } from "@/lib/customers/service";
import { addEntry, addFollowUp, getTimeline } from "@/lib/customers/timeline";
import { todayIn } from "@/lib/format";
import { changeConfig, listVersions, restoreConfig, savePipeline, setModule } from "@/lib/modules/config";
import { defaultConfig, type Config } from "@/lib/modules/registry";
import { setWorkspaceStatus } from "@/lib/platform/service";
import { publicForm, listForms, saveForm, setFormEnabled, submitForm } from "@/lib/sales/forms";
import { conversion, createLead, deleteLead, getLead, linkLead, listClosedLeads, listOpenLeads, loseLead, moveLead, reopenLead, salesReport, updateLead, winLead } from "@/lib/sales/leads";
import { listActivity } from "@/lib/workspace/audit";
import { deactivate, listTeam } from "@/lib/workspace/team";
import { addMember, dbError, makeWorkspace, owner, type Person } from "./support/fixtures";

let w: Awaited<ReturnType<typeof makeWorkspace>>, rival: typeof w;
let manager: Person, sales: Person, tech: Person;
const blank = { name: "", email: "", phone: "", address: "", summary: "", details: "", source: "phone_call", value: "", assignedTo: "", referredById: "", customerId: "" };
const lead = (v: Partial<typeof blank> & { stage?: string }, by = sales) => createLead(by, { ...blank, name: "Lee Lead", ...v });
const today = todayIn("America/New_York");
const pipeline = (c: Config = defaultConfig()) => c.modules.sales.settings;
const live = async (by: Person) => (await listVersions(by))[0]!.version;

beforeAll(async () => {
  [w, rival] = [await makeWorkspace("Acme"), await makeWorkspace("Rival")];
  [manager, sales, tech] = [await addMember(w.owner, "manager"), await addMember(w.owner, "sales"), await addMember(w.owner, "technician")];
});

describe("leads", () => {
  it("are saved with their value, source, owner and history", async () => {
    const id = await lead({ name: "Nora New", value: "$12,500.50", summary: "Roof replacement", assignedTo: sales.userId });
    expect(await getLead(manager, id)).toMatchObject({ lead: { stage: "new", status: "open", valueCents: 1_250_050, currency: "USD" }, assignee: "The sales" });
    await moveLead(sales, id, "contacted");
    await moveLead(sales, id, "contacted");
    await updateLead(manager, id, { ...blank, name: "Nora New", assignedTo: manager.userId });
    await addFollowUp(sales, { type: "lead", id }, { title: "Call", dueOn: today, assignedTo: "" });
    expect((await listOpenLeads(sales, { q: "nora" }))[0]).toMatchObject({ id, stage: "contacted", nextDue: today });
    const history = (await getTimeline(sales, { type: "lead", id })).map((e) => [e.kind, e.details, e.who]);
    expect(history).toEqual([["assigned", { to: "The manager" }, "The manager"], ["stage", { from: "New", to: "Contacted" }, "The sales"], ["created", { stage: "New" }, "The sales"]]);
  });

  it("refuse values, sources, stages and people that don't exist", async () => {
    for (const value of ["abc", "-5", "1,2,3", "1.234"]) await expect(lead({ value })).rejects.toThrow("amount");
    await expect(lead({ source: "nope" })).rejects.toThrow("came from");
    await expect(lead({ stage: "nope" })).rejects.toThrow("stage was removed");
    await expect(lead({ assignedTo: tech.userId })).rejects.toThrow("can't be assigned");
    await expect(lead({ assignedTo: rival.owner.userId })).rejects.toThrow("can't be assigned");
  });

  it("become a new customer when won", async () => {
    const id = await lead({ name: "Wes Won", email: "wes@won.test", phone: "555-010-9001", address: "9 Oak Ave, Dover", value: "800" });
    await addEntry(sales, { type: "lead", id }, { kind: "call", direction: "out", body: "Agreed on price", on: today });
    const r = (await winLead(sales, id)) as { customerId: string };
    expect(await getCustomer(sales, r.customerId)).toMatchObject({ customer: { name: "Wes Won", email: "wes@won.test" }, addresses: [{ line1: "9 Oak Ave, Dover" }] });
    // What was said while it was a lead is part of the customer's history.
    expect((await getTimeline(sales, { type: "customer", id: r.customerId })).map((e) => e.kind)).toEqual(expect.arrayContaining(["won", "call", "created"]));
    await expect(winLead(sales, id)).rejects.toThrow("already marked won");
    await expect(moveLead(sales, id, "new")).rejects.toThrow("already marked won");
  });

  it("ask before creating a second record for an existing customer", async () => {
    const c = (await createCustomer(sales, { kind: "person", name: "Eve Existing", email: "eve@x.test", phone: "", tags: "" })) as { id: string };
    const id = await lead({ name: "E. Existing", email: "eve@x.test", phone: "555-010-6600" });
    expect((await getLead(sales, id))!.matches).toMatchObject([{ id: c.id, why: "same email" }]);
    expect(await winLead(sales, id)).toMatchObject({ matches: [{ id: c.id }] });
    expect((await getLead(sales, id))!.lead.status).toBe("open");
    expect(await winLead(sales, id, { customerId: c.id })).toEqual({ customerId: c.id });
    const second = await lead({ name: "E. Existing", email: "eve@x.test", phone: "555-010-7700" });
    await linkLead(sales, second, c.id);
    expect(await winLead(sales, second)).toEqual({ customerId: c.id });
    // The first lead filled in the missing phone; the second didn't replace it.
    expect((await getCustomer(sales, c.id))!.customer).toMatchObject({ name: "Eve Existing", phone: "555-010-6600" });
  });

  it("are won once when two people press the button together", async () => {
    const id = await lead({ name: "Double Win" });
    const r = await Promise.allSettled([winLead(sales, id), winLead(manager, id)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(await owner`select 1 from customers where name = 'Double Win'`).toHaveLength(1);
  });

  it("are lost with a reason, and can be reopened", async () => {
    const id = await lead({ name: "Lou Lost", stage: "qualified" });
    await expect(loseLead(sales, id, { reason: "", note: "" })).rejects.toThrow("why the lead was lost");
    await loseLead(sales, id, { reason: "price", note: "Wanted half" });
    expect((await listClosedLeads(sales, "lost", { q: "Lou" })).rows).toMatchObject([{ id, lostReason: "price" }]);
    await reopenLead(sales, id);
    expect((await getLead(sales, id))!.lead).toMatchObject({ status: "open", stage: "qualified", lostReason: null, closedAt: null });
  });

  it("disappear with their customer, but outlive whoever referred them", async () => {
    const mk = async (name: string) => ((await createCustomer(sales, { kind: "person", name, email: "", phone: "", tags: "" }, true)) as { id: string }).id;
    const [c, ref] = [await mk("Cascade"), await mk("Referrer")];
    const id = await lead({ name: "Linked", customerId: c, referredById: ref, source: "referral" });
    expect((await getLead(sales, id))!.referrerName).toBe("Referrer");
    await deleteCustomer(w.owner, ref);
    expect((await getLead(sales, id))!.lead.referredById).toBeNull();
    await deleteCustomer(w.owner, c);
    expect(await getLead(sales, id)).toBeNull();
  });

  it("are out of reach for technicians and other workspaces", async () => {
    const id = await lead({ name: "Private" });
    for (const p of [() => listOpenLeads(tech), () => getLead(tech, id), () => lead({}, tech), () => deleteLead(sales, id)]) await expect(p()).rejects.toThrow("permission");
    expect(await withTenant(tech, (tx) => tx.select({ id: schema.leads.id }).from(schema.leads))).toEqual([]);
    expect(await getLead(rival.owner, id)).toBeNull();
    for (const p of [() => moveLead(rival.owner, id, "contacted"), () => winLead(rival.owner, id), () => loseLead(rival.owner, id, { reason: "price", note: "" }), () => deleteLead(rival.owner, id)]) await expect(p()).rejects.toThrow("doesn't exist");
    for (const p of [() => listOpenLeads({ ...rival.owner, tenantId: w.tenantId }), () => moveLead({ ...rival.owner, tenantId: w.tenantId }, id, "new")]) await expect(p()).rejects.toThrow();
    const theirs = (await createCustomer(rival.owner, { kind: "person", name: "Theirs", email: "", phone: "", tags: "" })) as { id: string };
    await expect(lead({ customerId: theirs.id })).rejects.toThrow("doesn't exist");
    await expect(linkLead(sales, id, theirs.id)).rejects.toThrow("doesn't exist");
    expect(await dbError(withTenant(sales, (tx) => tx.update(schema.leads).set({ customerId: theirs.id }).where(eq(schema.leads.id, id))))).toMatch(/foreign key/);
    await deleteLead(manager, id);
  });
});

it("the report counts real outcomes in the business's own days", async () => {
  const x = await makeWorkspace("Report");
  const mk = (v: object) => createLead(x.owner, { ...blank, name: "R", ...v });
  const won = await mk({ source: "referral", value: "1000", assignedTo: x.owner.userId });
  await winLead(x.owner, won, { createNew: true });
  for (const reason of ["price", "price"]) await loseLead(x.owner, await mk({ source: "referral", value: "50" }), { reason, note: "" });
  await mk({ source: "website" });
  const r = await salesReport(x.owner, today, today);
  expect(r.total).toEqual({ created: 4, won: 1, lost: 2, wonCents: 100_000 });
  expect(r.bySource.map((s) => [s.name, s.created, s.won, s.lost, conversion(s)])).toEqual([["Referral", 3, 1, 2, 33], ["Website", 1, 0, 0, null]]);
  expect(r.byPerson.map((p) => p.name)).toEqual(["Report Owner", "Nobody assigned"]);
  expect(r.lostReasons).toEqual([{ name: "Price", n: 2, cents: 10_000 }]);
  // 11:30 pm on Jan 31 in New York is already February in UTC.
  await owner`update leads set created_at = '2026-02-01T04:30:00Z', closed_at = '2026-02-01T04:30:00Z' where id = ${won}`;
  expect((await salesReport(x.owner, "2026-01-31", "2026-01-31")).total).toMatchObject({ created: 1, won: 1 });
  expect((await salesReport(x.owner, "2026-02-01", "2026-02-28")).total.won).toBe(0);
  await expect(salesReport(tech, today, today)).rejects.toThrow("permission");
});

describe("workspace configuration", () => {
  it("starts at a validated first version written during setup", async () => {
    expect(await listVersions(rival.owner)).toMatchObject([{ version: 1, source: "setup" }]);
    await expect(listVersions(sales)).rejects.toThrow("permission");
  });

  it("renames, reorders and adds stages without disturbing leads", async () => {
    const x = await makeWorkspace("Stages");
    const id = await createLead(x.owner, { ...blank, name: "Kept", stage: "contacted" });
    const s = pipeline();
    const stages = [s.stages[1]!, { name: "Site visit" }, { ...s.stages[0]!, name: "Inbox" }].map((v, i) => (i === 0 ? { ...v, name: "Reached" } : v));
    await savePipeline(x.owner, { ...s, stages }, 1);
    const [row] = await owner`select document #> '{modules,sales,settings,stages}' as stages from config_versions where tenant_id = ${x.tenantId} and version = 2`;
    expect(row!.stages).toEqual([{ key: "contacted", name: "Reached" }, { key: "site_visit", name: "Site visit" }, { key: "new", name: "Inbox" }]);
    expect((await getLead(x.owner, id))!.lead.stage).toBe("contacted");
    expect((await listActivity(x.owner))[0]).toMatchObject({ action: "config.changed", details: { summary: "Changed pipeline stages" } });
  });

  it("won't strand open leads, on a change or a restore", async () => {
    const x = await makeWorkspace("Strand");
    const s = pipeline();
    await savePipeline(x.owner, { ...s, stages: [...s.stages, { name: "Extra" }] }, 1);
    const id = await createLead(x.owner, { ...blank, name: "Here", stage: "extra" });
    await expect(savePipeline(x.owner, s, 2)).rejects.toThrow('1 open lead is in "Extra"');
    await expect(restoreConfig(x.owner, 1)).rejects.toThrow('1 open lead is in "Extra"');
    await moveLead(x.owner, id, "new");
    await restoreConfig(x.owner, 1);
    await expect(moveLead(x.owner, id, "extra")).rejects.toThrow("removed");
    // The next change continues the numbering instead of overwriting version 2.
    expect(await savePipeline(x.owner, { ...s, stages: s.stages.slice(0, 2) }, 1)).toBe(3);
  });

  it("holds when a lead is added to a stage at the moment it is removed", async () => {
    const x = await makeWorkspace("Race");
    for (let i = 0; i < 6; i++) {
      const v = await savePipeline(x.owner, { ...pipeline(), stages: [...pipeline().stages, { key: undefined, name: `Hot ${i}` }] }, await live(x.owner));
      await Promise.allSettled([savePipeline(x.owner, pipeline(), v), createLead(x.owner, { ...blank, name: "Racer", stage: `hot_${i}` })]);
      const stranded = await owner`
        select l.id from leads l join tenant_settings s on s.tenant_id = l.tenant_id join config_versions c on c.tenant_id = l.tenant_id and c.version = s.config_version
        where l.tenant_id = ${x.tenantId} and not c.document #> '{modules,sales,settings,stages}' @> jsonb_build_array(jsonb_build_object('key', l.stage))`;
      expect(stranded).toHaveLength(0);
      await owner`update leads set stage = 'new' where tenant_id = ${x.tenantId}`;
    }
  });

  it("keeps the label of a source or reason that is no longer offered", async () => {
    const x = await makeWorkspace("Labels");
    const s = pipeline();
    await createLead(x.owner, { ...blank, name: "Old", source: "walk_in" });
    await savePipeline(x.owner, { ...s, sources: [{ name: "Trade show" }] }, 1);
    await expect(createLead(x.owner, { ...blank, source: "walk_in", name: "New" })).rejects.toThrow("came from");
    expect((await salesReport(x.owner, today, today)).bySource.map((r) => r.name)).toEqual(["Walk-in"]);
    // Adding it back revives the same option.
    await savePipeline(x.owner, { ...s, sources: [{ key: "trade_show", name: "Trade show" }, { name: "walk-in" }] }, 2);
    await createLead(x.owner, { ...blank, source: "walk_in", name: "Again" });
  });

  it("refuses stale, invalid and unauthorized changes", async () => {
    const x = await makeWorkspace("Refuse");
    const s = pipeline();
    const other = await addMember(x.owner, "manager");
    await expect(savePipeline(other, s, 1)).rejects.toThrow("permission");
    await expect(savePipeline(x.owner, { ...s, stages: [] }, 1)).rejects.toThrow("at least one stage");
    await expect(savePipeline(x.owner, { ...s, stages: [{ name: "A" }, { name: "a" }] }, 1)).rejects.toThrow("same name");
    await expect(changeConfig(x.owner, () => ({ summary: "", changes: [{ op: "enable_module", module: "customers", enabled: false }] }))).rejects.toThrow("can't be turned off");
    await expect(changeConfig(x.owner, () => ({ summary: "", changes: [{ op: "drop_tables" } as never] }))).rejects.toThrow();
    await savePipeline(x.owner, { ...s, lostReasons: [{ name: "Price" }] }, 1);
    await expect(savePipeline(x.owner, s, 1)).rejects.toThrow("Someone else changed");
    const insert = (by: Person) => dbError(withTenant(by, (tx) => tx.insert(schema.configVersions).values({ tenantId: x.tenantId, version: 9, document: {}, source: "member", summary: "x" })));
    expect(await insert(other)).toMatch(/row-level security/);
    expect(await dbError(withTenant(x.owner, (tx) => tx.update(schema.configVersions).set({ summary: "rewritten" })))).toMatch(/permission denied/);
  });

  it("turns a feature off and on without losing its data", async () => {
    const x = await makeWorkspace("Toggle");
    const id = await createLead(x.owner, { ...blank, name: "Still here" });
    await setModule(x.owner, "sales", false);
    await expect(listOpenLeads(x.owner)).rejects.toThrow("turned off");
    await expect(createLead(x.owner, { ...blank, name: "x" })).rejects.toThrow("turned off");
    await setModule(x.owner, "sales", true);
    expect((await getLead(x.owner, id))!.lead.name).toBe("Still here");
  });

  it("works for a workspace an earlier release created without a version", async () => {
    const x = await makeWorkspace("Legacy");
    await owner`update tenant_settings set config_version = null where tenant_id = ${x.tenantId}`;
    await owner`delete from config_versions where tenant_id = ${x.tenantId}`;
    await createLead(x.owner, { ...blank, name: "Early" });
    await saveForm(x.owner, { name: "Site", heading: "Hi", source: "website", assignedTo: "" });
    expect(await publicForm((await listForms(x.owner))[0]!.key)).not.toBeNull();
    await savePipeline(x.owner, { ...pipeline(), stages: pipeline().stages.slice(0, 3) }, await live(x.owner));
    expect((await listVersions(x.owner)).map((v) => v.version)).toEqual([2, 1]);
  });
});

describe("website forms", () => {
  const visitor = { name: "Vic Visitor", email: "vic@site.test", phone: "", address: "", details: "Leaking roof" };
  const ip = () => `198.51.100.${Math.floor(Math.random() * 250)}`;
  const makeForm = async (by: Person, assignedTo = "") => {
    await saveForm(by, { name: "Website", heading: "Request a quote", source: "website", assignedTo });
    return (await listForms(by)).at(-1)!;
  };

  it("turn a visitor's request into one lead, with no account and no workspace access", async () => {
    const x = await makeWorkspace("Forms");
    const rep = await addMember(x.owner, "sales");
    const form = await makeForm(x.owner, rep.userId);
    expect(await publicForm(form.key)).toEqual({ tenantId: x.tenantId, heading: "Request a quote" });
    await Promise.all([submitForm(form.key, visitor, ip()), submitForm(form.key, visitor, ip())]);
    const found = await listOpenLeads(x.owner);
    expect(found).toMatchObject([{ name: "Vic Visitor", source: "website", stage: "new", assignee: "The sales" }]);
    expect((await getTimeline(x.owner, { type: "lead", id: found[0]!.id }))[0]).toMatchObject({ kind: "created", who: null, details: { form: "Website" } });
    expect((await listActivity(x.owner))[0]).toMatchObject({ kind: "system", action: "lead.captured" });
    await submitForm(form.key, { ...visitor, details: "Something else" }, ip());
    expect(await listOpenLeads(x.owner)).toHaveLength(2);

    await deactivate(x.owner, (await listTeam(x.owner)).find((m) => m.userId === rep.userId)!.id);
    await submitForm(form.key, { ...visitor, details: "After they left" }, ip());
    expect((await listOpenLeads(x.owner, { q: "after they" }))[0]!.assignedTo).toBeNull();
  });

  it("refuse incomplete requests and floods", async () => {
    const x = await makeWorkspace("Flood");
    const { key } = await makeForm(x.owner);
    await expect(submitForm(key, { ...visitor, email: "" }, ip())).rejects.toThrow("email or a phone");
    await expect(submitForm(key, { ...visitor, name: "" }, ip())).rejects.toThrow("Enter your name");
    const one = ip();
    for (let i = 0; i < 30; i++) await submitForm(key, visitor, one);
    await expect(submitForm(key, visitor, one)).rejects.toThrow("Too many requests");
  });

  it("stop when the form, the feature or the workspace is off, and for a made-up key", async () => {
    const x = await makeWorkspace("Closed");
    const form = await makeForm(x.owner);
    const refused = () => expect(submitForm(form.key, visitor, ip())).rejects.toThrow("isn't taking requests");
    await setFormEnabled(x.owner, form.id, false);
    await refused();
    await setFormEnabled(x.owner, form.id, true);
    await setModule(x.owner, "sales", false);
    await refused();
    await setModule(x.owner, "sales", true);
    await setWorkspaceStatus(x.staff, x.tenantId, "suspended", { reason: "Unpaid", noticeOn: "2026-12-01" });
    await refused();
    await setWorkspaceStatus(x.staff, x.tenantId, "active");
    await submitForm(form.key, visitor, ip());
    expect(await publicForm("x".repeat(43))).toBeNull();
    expect(await publicForm("' or 1=1 --")).toBeNull();
  });

  it("are managed by owners and administrators only", async () => {
    await expect(makeForm(manager)).rejects.toThrow("permission");
    const form = await makeForm(w.owner);
    await expect(setFormEnabled(rival.owner, form.id, false)).rejects.toThrow("deleted");
    expect(await withTenant(sales, (tx) => tx.update(schema.leadForms).set({ enabled: false }).returning({ id: schema.leadForms.id }))).toEqual([]);
  });
});

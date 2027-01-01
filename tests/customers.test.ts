import { getTableColumns, getTableName, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { schema, withTenant } from "@/db";
import { dismissDuplicate, FOLLOWS_MERGE, listDuplicates, mergeCustomers } from "@/lib/customers/duplicates";
import { deleteFile, fileLink, finishUpload, listFiles, startUpload } from "@/lib/customers/files";
import { createCustomer, deleteCustomer, getCustomer, listCustomers, listTags, removePart, savePart, setArchived, updateCustomer } from "@/lib/customers/service";
import { addEntry, addFollowUp, deleteEntry, deleteFollowUp, getTimeline, listFollowUps, myFollowUps, setFollowUpDone } from "@/lib/customers/timeline";
import { plusDays, todayIn } from "@/lib/format";
import { listActivity } from "@/lib/workspace/audit";
import { deactivate, listTeam } from "@/lib/workspace/team";
import { fakeS3 } from "./support/fake-s3";
import { addMember, dbError, makeWorkspace, owner, type Person } from "./support/fixtures";

let w: Awaited<ReturnType<typeof makeWorkspace>>, rival: typeof w;
let admin: Person, manager: Person, sales: Person, desk: Person, tech: Person;
const base = { kind: "person" as const, name: "", email: "", phone: "", tags: "" };
const add = async (by: Person, v: Partial<Record<keyof typeof base, string>> & { name: string }) => {
  const r = await createCustomer(by, { ...base, ...v } as typeof base, true);
  return "id" in r ? r.id : expect.unreachable();
};
const names = async (f: Parameters<typeof listCustomers>[1]) => (await listCustomers(w.owner, f)).rows.map((r) => r.name);
const today = todayIn("America/New_York");

beforeAll(async () => {
  [w, rival] = [await makeWorkspace("Acme"), await makeWorkspace("Rival")];
  [admin, manager, sales, desk, tech] = [await addMember(w.owner, "admin"), await addMember(w.owner, "manager"), await addMember(w.owner, "sales"), await addMember(w.owner, "receptionist"), await addMember(w.owner, "technician")];
});

describe("customer records", () => {
  it("are saved clean, and bad input is refused with a reason", async () => {
    const id = await add(desk, { name: "  Dana Reyes ", email: " Dana@Example.COM ", phone: "(555) 010-0144", tags: "VIP, vip,  repeat   client ," });
    expect((await getCustomer(sales, id))!.customer).toMatchObject({ name: "Dana Reyes", email: "dana@example.com", phone: "(555) 010-0144", tags: ["vip", "repeat client"], createdBy: desk.userId });
    await expect(createCustomer(desk, { ...base, name: " " })).rejects.toThrow("Enter a name");
    await expect(createCustomer(desk, { ...base, name: "X", email: "nope" })).rejects.toThrow("valid email");
    await expect(createCustomer(desk, { ...base, name: "X", phone: "123" })).rejects.toThrow("full phone number");
    await updateCustomer(desk, id, { ...base, name: "Dana R.", kind: "business" });
    expect((await getCustomer(sales, id))!.customer).toMatchObject({ name: "Dana R.", kind: "business", email: null, tags: [] });
    expect((await listActivity(w.owner))[0]).toMatchObject({ action: "customer.updated", details: { name: "Dana R." } });
  });

  it("are found by name, email, phone in any format, contact or address, and by tag", async () => {
    const id = await add(sales, { name: "Harbor Bakery", email: "orders@harbor.test", phone: "+1 555.010.7788", tags: "Wholesale" });
    await savePart(sales, id, "contact", { name: "Priya Nair", title: "Manager", email: "priya@harbor.test", phone: "555-010-4321" });
    await savePart(sales, id, "address", { label: "Shop", line1: "12 Quay Street", line2: "", city: "Portsmouth", region: "NH", postalCode: "03801", accessNotes: "Gate code 4411" });
    for (const q of ["harbor", "ORDERS@", "(555) 010-7788", "15550107788", "priya", "010-4321", "quay", "03801"]) expect(await names({ q }), q).toEqual(["Harbor Bakery"]);
    for (const q of ["%", "har_or", "nobody"]) expect(await names({ q }), q).toEqual([]);
    expect(await names({ tag: "Wholesale" })).toEqual(["Harbor Bakery"]);
    expect(await listTags(sales)).toContain("Wholesale");
  });

  it("keep contacts and addresses, which can be edited and removed", async () => {
    const id = await add(sales, { name: "Parts Test" });
    await savePart(sales, id, "contact", { name: "A", title: "", email: "", phone: "" });
    const contact = (await getCustomer(sales, id))!.contacts[0]!;
    await savePart(sales, id, "contact", { name: "B", title: "Owner", email: "", phone: "" }, contact.id);
    expect((await getCustomer(sales, id))!.contacts).toMatchObject([{ id: contact.id, name: "B", title: "Owner" }]);
    await removePart(sales, id, "contact", contact.id);
    await expect(savePart(sales, id, "contact", { name: "C", title: "", email: "", phone: "" }, contact.id)).rejects.toThrow("removed by someone else");
    await expect(savePart(sales, id, "address", { line1: "" })).rejects.toThrow("street address");
  });

  it("can be archived and brought back", async () => {
    const id = await add(sales, { name: "Seasonal Sam" });
    await setArchived(sales, id, true);
    expect(await names({ q: "Seasonal" })).toEqual([]);
    expect(await names({ q: "Seasonal", archived: true })).toEqual(["Seasonal Sam"]);
    await setArchived(sales, id, false);
    expect(await names({ q: "Seasonal" })).toEqual(["Seasonal Sam"]);
  });
});

describe("duplicates", () => {
  it("are caught before saving, whatever the format", async () => {
    const id = await add(sales, { name: "Cedar Roofing LLC", email: "hi@cedar.test", phone: "555 010 2020" });
    await savePart(sales, id, "contact", { name: "Cory", title: "", email: "cory@cedar.test", phone: "" });
    const why = async (v: object) => {
      const r = await createCustomer(sales, { ...base, name: "Someone Else", ...v });
      return "matches" in r ? r.matches.map((m) => `${m.name}: ${m.why}`) : "saved";
    };
    expect(await why({ email: "HI@cedar.test" })).toEqual(["Cedar Roofing LLC: same email"]);
    expect(await why({ email: "cory@cedar.test" })).toEqual(["Cedar Roofing LLC: same email as a contact"]);
    expect(await why({ phone: "+1 (555) 010-2020 ext 4" })).toEqual(["Cedar Roofing LLC: same phone number"]);
    expect(await why({ name: "cedar roofing, Inc." })).toEqual(["Cedar Roofing LLC: same name"]);
    expect(await names({ q: "Someone Else" })).toEqual([]);
    expect(await why({ phone: "555 010 2021" })).toBe("saved");
  });

  it("can be ruled out, and then stay off the list", async () => {
    const a = await add(sales, { name: "John Smith" }), b = await add(sales, { name: "John  Smith" });
    const listed = async () => (await listDuplicates(manager)).some((p) => [p.a.id, p.b.id].sort().join() === [a, b].sort().join());
    expect(await listed()).toBe(true);
    await dismissDuplicate(manager, b, a);
    expect(await listed()).toBe(false);
  });

  it("merge without losing anything", async () => {
    const keep = await add(sales, { name: "Maple Cafe", email: "a@maple.test", tags: "one" });
    const other = await add(sales, { name: "Maple Café Inc", email: "b@maple.test", phone: "555-010-3030", tags: "two" });
    await savePart(sales, other, "address", { line1: "1 Elm" });
    await addEntry(sales, { type: "customer", id: other }, { kind: "note", direction: null, body: "Prefers mornings", on: today });
    await addFollowUp(sales, { type: "customer", id: other }, { title: "Send menu", dueOn: today, assignedTo: "" });
    await mergeCustomers(manager, keep, other);

    const merged = (await getCustomer(sales, keep))!;
    expect(merged.customer).toMatchObject({ email: "a@maple.test", phone: "555-010-3030" });
    expect(merged.customer.tags.sort()).toEqual(["one", "two"]);
    expect(merged.addresses).toHaveLength(1);
    expect(merged.contacts).toMatchObject([{ name: "Maple Café Inc", email: "b@maple.test", phone: null }]);
    expect((await getTimeline(sales, { type: "customer", id: keep }))[0]!.body).toBe("Prefers mornings");
    expect(await listFollowUps(sales, { type: "customer", id: keep })).toHaveLength(1);
    expect((await getCustomer(sales, other))!.customer).toMatchObject({ mergedIntoId: keep });
    await expect(updateCustomer(sales, other, { ...base, name: "x" })).rejects.toThrow("merged into another");
    await expect(mergeCustomers(manager, other, keep)).rejects.toThrow("already merged");
    expect(await names({ q: "Maple", archived: true })).toEqual([]);
  });

  it("can't be merged both ways at once", async () => {
    const a = await add(sales, { name: "Race A" }), b = await add(sales, { name: "Race B" });
    const r = await Promise.allSettled([mergeCustomers(manager, a, b), mergeCustomers(manager, b, a)]);
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  it("merging covers every table that points at a customer", async () => {
    const fks = await owner<{ ref: string }[]>`
      select con.conrelid::regclass || '.' || a.attname as ref from pg_constraint con
      join pg_attribute a on a.attrelid = con.conrelid and a.attnum = any(con.conkey) and a.attname <> 'tenant_id'
      where con.contype = 'f' and con.confrelid = 'customers'::regclass and con.conrelid <> 'duplicate_dismissals'::regclass`;
    const covered = FOLLOWS_MERGE.map(([t, c]) => `${getTableName(t)}.${(getTableColumns(t) as Record<string, { name: string }>)[c]!.name}`);
    expect(covered.sort()).toEqual(fks.map((f) => f.ref).sort());
  });
});

describe("timeline and follow-ups", () => {
  it("record who did what and when, in the business's own time zone", async () => {
    const c = { type: "customer" as const, id: await add(sales, { name: "Timeline Tia" }) };
    await addEntry(sales, c, { kind: "call", direction: "in", body: "Asked for a quote", on: plusDays(today, -3) });
    await addEntry(desk, c, { kind: "note", direction: "in", body: "Has a dog", on: today });
    const items = await getTimeline(sales, c);
    expect(items.map((i) => [i.kind, i.direction, i.who])).toEqual([["note", null, "The receptionist"], ["call", "in", "The sales"]]);
    expect(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric" }).format(items[1]!.at)).toBe("12 PM");
    await expect(addEntry(sales, c, { kind: "note", direction: null, body: "x", on: plusDays(today, 2) })).rejects.toThrow("future");
    await expect(deleteEntry(sales, items[0]!.id)).rejects.toThrow("author or a manager");
    await deleteEntry(desk, items[0]!.id);
    await deleteEntry(manager, items[1]!.id);
    expect(await getTimeline(sales, c)).toEqual([]);
  });

  it("show each person their own due follow-ups and the unassigned ones", async () => {
    const c = { type: "customer" as const, id: await add(sales, { name: "Follow Fay" }) };
    await addFollowUp(desk, c, { title: "fay-mine", dueOn: today, assignedTo: sales.userId });
    await addFollowUp(desk, c, { title: "fay-anyone", dueOn: today, assignedTo: "" });
    await addFollowUp(desk, c, { title: "fay-later", dueOn: plusDays(today, 30), assignedTo: sales.userId });
    const mine = async (p: Person) => (await myFollowUps(p, today)).map((f) => f.title).filter((t) => t.startsWith("fay-")).sort();
    expect(await mine(sales)).toEqual(["fay-anyone", "fay-mine"]);
    expect(await mine(manager)).toEqual(["fay-anyone"]);
    const f = (await myFollowUps(sales, today)).find((x) => x.title === "fay-mine")!;
    await setFollowUpDone(sales, f.id, true);
    expect(await mine(sales)).toEqual(["fay-anyone"]);
    await setFollowUpDone(sales, f.id, false);
    expect(await mine(sales)).toEqual(["fay-anyone", "fay-mine"]);
    await deleteFollowUp(sales, f.id);
    for (const nobody of [tech.userId, rival.owner.userId]) await expect(addFollowUp(desk, c, { title: "x", dueOn: today, assignedTo: nobody })).rejects.toThrow("can't be assigned");
  });
});

describe("files", () => {
  let s3: Awaited<ReturnType<typeof fakeS3>>;
  const png = Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), Buffer.alloc(200, 1)]);
  const send = async (by: Person, customer: string, name: string, bytes: Buffer, claim = bytes.length) => {
    const { id, url } = await startUpload(by, customer, { name, size: claim });
    expect((await fetch(url, { method: "PUT", body: new Uint8Array(bytes) })).status).toBe(200);
    await finishUpload(by, id);
    return id;
  };
  beforeAll(async () => {
    s3 = await fakeS3();
    Object.assign(process.env, { S3_ENDPOINT: s3.endpoint, S3_BUCKET: "bucket", S3_ACCESS_KEY_ID: "id", S3_SECRET_ACCESS_KEY: "secret" });
  });
  afterAll(async () => {
    for (const k of ["S3_ENDPOINT", "S3_BUCKET", "S3_ACCESS_KEY_ID", "S3_SECRET_ACCESS_KEY"]) delete process.env[k];
    await s3.close();
  });

  it("say so when storage isn't connected", async () => {
    const id = await add(sales, { name: "No Storage" });
    const bucket = process.env.S3_BUCKET;
    delete process.env.S3_BUCKET;
    await expect(startUpload(sales, id, { name: "a.png", size: 5 })).rejects.toThrow("isn't connected");
    process.env.S3_BUCKET = bucket;
  });

  it("appear once they have arrived, and open only for the workspace's own people", async () => {
    const c = await add(sales, { name: "File Fred" });
    const photo = await send(sales, c, "roof.png", png);
    const fake = await send(sales, c, "photo.png", Buffer.from("<script>alert(1)</script>"));
    expect((await listFiles(desk, c)).map((f) => [f.name, f.previewType]).sort()).toEqual([["photo.png", null], ["roof.png", "image/png"]]);
    expect([...s3.objects.keys()]).toContain(`${w.tenantId}/${photo}`);

    const url = new URL((await fileLink(desk, photo))!);
    expect(url.searchParams.get("X-Amz-Expires")).toBe("120");
    expect(Buffer.from(await (await fetch(url)).arrayBuffer())).toEqual(png);
    // A file that isn't really an image is only ever offered as a download.
    const q = new URL((await fileLink(desk, fake))!).searchParams;
    expect([q.get("response-content-type"), q.get("response-content-disposition")]).toEqual(["application/octet-stream", "attachment; filename*=UTF-8''photo.png"]);

    expect(await fileLink(rival.owner, photo)).toBeNull();
    for (const outsider of [rival.owner, { ...rival.owner, tenantId: w.tenantId }]) {
      await expect(deleteFile(outsider, photo)).rejects.toThrow();
      await expect(startUpload(outsider, c, { name: "x", size: 1 })).rejects.toThrow();
    }
    expect(await fileLink(tech, photo)).toBeNull(); // technicians open files only on their own jobs
    await deleteFile(sales, photo);
    expect([...s3.objects.keys()]).not.toContain(`${w.tenantId}/${photo}`);
  });

  it("refuse an upload that is missing, a different size, too big or someone else's", async () => {
    const c = await add(sales, { name: "File Fay" });
    const missing = await startUpload(sales, c, { name: "a", size: 9 });
    await expect(finishUpload(sales, missing.id)).rejects.toThrow("didn't arrive");
    await expect(finishUpload(desk, missing.id)).rejects.toThrow("expired");
    await expect(send(sales, c, "b", png, 5)).rejects.toThrow("didn't arrive");
    await expect(startUpload(sales, c, { name: "a", size: 30_000_000 })).rejects.toThrow("25 MB");
    expect(await listFiles(sales, c)).toEqual([]);
  });

  it("are erased with their customer, along with everything else", async () => {
    const c = await add(sales, { name: "Erase Me" });
    const f = await send(sales, c, "x.png", png);
    await addEntry(sales, { type: "customer", id: c }, { kind: "note", direction: null, body: "private", on: today });
    await expect(deleteCustomer(manager, c)).rejects.toThrow("permission");
    await deleteCustomer(admin, c);
    expect(await getCustomer(admin, c)).toBeNull();
    expect(s3.objects.has(`${w.tenantId}/${f}`)).toBe(false);
    expect(await owner`select 1 from timeline_entries where customer_id = ${c}`).toHaveLength(0);
  });
});

describe("access", () => {
  it("is refused to technicians by the app and by the database", async () => {
    const id = await add(sales, { name: "Hidden Hal" });
    await expect(listCustomers(tech)).rejects.toThrow("permission");
    await expect(getCustomer(tech, id)).rejects.toThrow("permission");
    await expect(createCustomer(tech, { ...base, name: "x" })).rejects.toThrow("permission");
    await expect(mergeCustomers(sales, id, id)).rejects.toThrow("permission");
    expect(await withTenant(tech, (tx) => tx.select({ id: schema.customers.id }).from(schema.customers))).toEqual([]);
    expect(await dbError(withTenant(tech, (tx) => tx.insert(schema.customers).values({ tenantId: w.tenantId, name: "x" })))).toMatch(/row-level security/);
    expect(await withTenant(sales, (tx) => tx.delete(schema.customers).returning({ id: schema.customers.id }))).toEqual([]);
  });

  it("never crosses workspaces, for any business table", async () => {
    const c = await add(w.owner, { name: "Ours", email: "ours@x.test" });
    await savePart(w.owner, c, "contact", { name: "Ours", title: "", email: "", phone: "" });
    await addEntry(w.owner, { type: "customer", id: c }, { kind: "note", direction: null, body: "secret", on: today });
    await addFollowUp(w.owner, { type: "customer", id: c }, { title: "secret", dueOn: today, assignedTo: "" });
    const forged = { ...rival.owner, tenantId: w.tenantId };
    for (const t of [schema.customers, schema.customerContacts, schema.customerAddresses, schema.files, schema.timelineEntries, schema.followUps, schema.leads, schema.leadEvents, schema.leadForms, schema.configVersions, schema.duplicateDismissals]) {
      expect(await withTenant(forged, (tx) => tx.select({ x: sql`1` }).from(t)), getTableName(t)).toEqual([]);
      expect(await withTenant(rival.owner, (tx) => tx.select({ x: sql`1` }).from(t).where(sql`tenant_id = ${w.tenantId}`)), getTableName(t)).toEqual([]);
    }
    expect(await getCustomer(rival.owner, c)).toBeNull();
    expect((await listCustomers(rival.owner, { q: "ours" })).rows).toEqual([]);
    const r = await createCustomer(rival.owner, { ...base, name: "Ours", email: "ours@x.test" });
    expect(r).toHaveProperty("id"); // no hint that another business has this customer
    const mine = (r as { id: string }).id;
    await expect(mergeCustomers(rival.owner, mine, c)).rejects.toThrow("already merged or deleted");
    await expect(updateCustomer(rival.owner, c, { ...base, name: "x" })).rejects.toThrow("doesn't exist");
    await expect(savePart(rival.owner, c, "contact", { name: "x" })).rejects.toThrow("doesn't exist");
    await expect(addEntry(rival.owner, { type: "customer", id: c }, { kind: "note", direction: null, body: "x", on: today })).rejects.toThrow("doesn't exist");
    // Even raw SQL can't attach a record to another workspace's customer.
    expect(await dbError(withTenant(rival.owner, (tx) => tx.insert(schema.customerContacts).values({ tenantId: rival.tenantId, customerId: c, name: "x" })))).toMatch(/foreign key/);
  });

  it("ends when someone is deactivated, and their name stays on their work", async () => {
    const temp = await addMember(w.owner, "sales");
    const id = await add(temp, { name: "Temp's Customer" });
    await addEntry(temp, { type: "customer", id }, { kind: "note", direction: null, body: "hello", on: today });
    await deactivate(w.owner, (await listTeam(w.owner)).find((m) => m.userId === temp.userId)!.id);
    await expect(getCustomer(temp, id)).rejects.toThrow();
    expect((await getTimeline(sales, { type: "customer", id }))[0]!.who).toBe("The sales");
  });
});

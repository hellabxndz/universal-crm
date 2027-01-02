/** The customer and sales part of scripts/e2e.ts: a website request becomes a lead, then a customer. */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "playwright";

type Tools = {
  owner: Page; technician: Page; rival: Page; url: string; rivalUrl: string;
  person: (mobile?: boolean) => Promise<Page>; shot: (p: Page, name: string) => Promise<unknown>; step: (m: string) => void;
};

export async function salesJourney({ owner, technician, rival, url, rivalUrl, person, shot, step }: Tools) {
  const click = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).click();
  const dialog = (p: Page) => p.getByRole("dialog");
  const confirm = (p: Page, name: string) => dialog(p).getByRole("button", { name, exact: true }).click();

  // ------------------------------------------------------------- setup the owner does alone
  await owner.goto(`${url}/settings/sales`);
  await click(owner, "Add a stage");
  await owner.getByLabel("stage 6").fill("Inspection booked");
  await click(owner, "Move Inspection booked up");
  await shot(owner, "20-pipeline-settings");
  await click(owner, "Save");
  await owner.getByText("Saved.").waitFor();
  await owner.goto(`${url}/settings/setup`);
  await owner.getByText("Changed pipeline stages").waitFor();
  await shot(owner, "21-versions");
  await owner.goto(`${url}/settings/forms`);
  await click(owner, "Create form");
  await dialog(owner).getByLabel("Name").fill("Contact page");
  await dialog(owner).getByLabel("Assign leads to").selectOption({ label: "Olivia Owner" });
  await confirm(owner, "Create form");
  const link = await owner.getByRole("textbox", { name: "Link to Contact page" }).inputValue();
  const embed = await owner.getByRole("textbox", { name: "Website code for Contact page" }).inputValue();
  await shot(owner, "22-forms");
  step("the owner added a pipeline stage and created a website form without help");

  // ------------------------------------------------- a visitor on the customer's own website
  const site = createServer((_, res) => res.writeHead(200, { "content-type": "text/html" }).end(`<h1>Acme</h1>${embed}`));
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
  const visitor = await person(true);
  await visitor.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
  const frame = visitor.frameLocator("iframe");
  await frame.getByLabel("Name").fill("Hannah Hale");
  await frame.getByRole("button", { name: "Send request" }).click();
  await frame.getByText("Enter an email or a phone number").waitFor();
  await frame.getByLabel("Phone").fill("(603) 555-0142");
  await frame.getByLabel("Email").fill("hannah@hale.test");
  await frame.getByLabel("Address").fill("18 Birch Lane, Dover, NH");
  await frame.getByLabel("How can we help?").fill("Two leaks over the garage after the last storm.");
  await shot(visitor, "23-website-form");
  await frame.getByRole("button", { name: "Send request" }).click();
  await frame.getByText("We've received your request").waitFor();
  site.close();
  const key = link.split("/").pop()!;
  const post = (body: object) => fetch(`${url.replace(/\/\/[^:/]+/, "//localhost")}/api/forms/${key}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  assert.equal((await post({ name: "Api Andy", phone: "603 555 0177", details: "From another system" })).status, 200);
  assert.equal((await post({ name: "No contact" })).status, 400);
  assert.equal((await visitor.goto(link.replace(url, rivalUrl)))?.status(), 404);
  step("a visitor sent a request from an embedded form, another system posted one, and the form doesn't open at another customer's address");

  // ---------------------------------------------------------------------- working the lead
  await owner.goto(`${url}/leads/new`);
  await owner.getByLabel("Name", { exact: true }).fill("Marcus Webb");
  await owner.getByLabel("What they need").fill("Full roof replacement");
  await owner.getByLabel("Phone").fill("603.555.0199");
  await owner.getByLabel("Estimated value").fill("18,400");
  await owner.getByLabel("Source").selectOption({ label: "Phone call" });
  await shot(owner, "24-new-lead");
  await click(owner, "Add lead");
  await owner.getByRole("heading", { name: "Marcus Webb" }).waitFor();
  await owner.goto(`${url}/leads`);
  const column = (name: string) => owner.getByRole("region", { name, exact: true });
  await column("New").getByText("Hannah Hale").waitFor();
  // Wide enough that the board doesn't scroll under the drag.
  await owner.setViewportSize({ width: 2000, height: 860 });
  await column("New").getByRole("listitem").filter({ hasText: "Marcus Webb" }).dragTo(column("Inspection booked"), { sourcePosition: { x: 120, y: 42 } });
  await column("Inspection booked").getByText("Marcus Webb").waitFor();
  await owner.setViewportSize({ width: 1280, height: 860 });
  await owner.getByLabel("Stage for Hannah Hale").selectOption({ label: "Contacted" });
  await column("Contacted").getByText("Hannah Hale").waitFor();
  await owner.waitForLoadState("networkidle");
  await owner.reload();
  await column("Inspection booked").getByText("Marcus Webb").waitFor();
  await column("Contacted").getByText("Hannah Hale").waitFor();
  await shot(owner, "25-board");
  step("leads move between stages by dragging and by menu, and stay there after a reload");

  await owner.getByRole("link", { name: "Hannah Hale" }).click();
  await owner.getByText("Two leaks over the garage").waitFor();
  await owner.getByLabel("Type").selectOption("call");
  await owner.getByLabel("What happened").fill("Booked an inspection for Thursday morning.");
  await click(owner, "Save");
  await owner.getByText("Booked an inspection").last().waitFor();
  await click(owner, "Add");
  await dialog(owner).getByLabel("What to do").fill("Send the inspection report");
  await dialog(owner).getByLabel("Due").fill("2026-12-20");
  await confirm(owner, "Add follow-up");
  await owner.getByText("overdue since").waitFor();
  await shot(owner, "26-lead");
  await owner.goto(`${url}/home`);
  await owner.getByText("Send the inspection report").waitFor();
  await shot(owner, "27-home");
  await owner.getByLabel("Done: Send the inspection report").click();
  await owner.getByText("Nothing due today").waitFor();
  step("a call is logged, and an overdue follow-up reaches the home page and is ticked off there");

  // ------------------------------------------------------------- customers and duplicates
  await owner.goto(`${url}/customers/new`);
  await owner.getByLabel("Name", { exact: true }).fill("Hale, Hannah");
  await owner.getByLabel("Email").fill("hannah@hale.test");
  await owner.getByLabel("Tags").fill("Residential, Repeat");
  await click(owner, "Add customer");
  await owner.getByRole("heading", { name: "Hale, Hannah" }).waitFor();
  await owner.goto(`${url}/customers/new`);
  await owner.getByLabel("Name", { exact: true }).fill("H. Hale");
  await owner.getByLabel("Email").fill("HANNAH@hale.test");
  await click(owner, "Add customer");
  await owner.getByText("This may already be a customer").waitFor();
  await shot(owner, "28-duplicate-warning");
  await click(owner, "Add as a new customer anyway");
  await owner.getByRole("heading", { name: "H. Hale" }).waitFor();
  await owner.goto(`${url}/customers/duplicates`);
  await shot(owner, "29-duplicates");
  await owner.getByRole("button", { name: "Keep this one" }).first().click();
  await confirm(owner, "Merge");
  await owner.getByText("No duplicates found").waitFor();
  await owner.goto(`${url}/leads`);
  await owner.getByRole("link", { name: "Hannah Hale" }).click();
  await click(owner, "Mark as won");
  await confirm(owner, "Mark as won");
  await owner.getByText("Is this an existing customer?").waitFor();
  await shot(owner, "30-win-match");
  await confirm(owner, "This is them");
  await owner.getByText("Won", { exact: true }).first().waitFor();
  await owner.getByRole("term").filter({ hasText: "Customer" }).locator("xpath=following-sibling::dd").getByRole("link").click();
  await owner.getByRole("heading", { level: 1, name: /Hale/ }).waitFor();
  await owner.getByText("Booked an inspection").waitFor();
  step("a duplicate is caught and merged, and a won lead joins the existing customer with its history");

  await owner.getByRole("heading", { name: "Addresses" }).locator("..").getByRole("button", { name: "Add" }).click();
  await dialog(owner).getByLabel("Street address").fill("18 Birch Lane");
  await dialog(owner).getByLabel("City").fill("Dover");
  await dialog(owner).getByLabel("State").fill("NH");
  await dialog(owner).getByLabel("Access notes").fill("Gate code 4411");
  await confirm(owner, "Add");
  await owner.getByRole("paragraph").filter({ hasText: /^Gate code 4411$/ }).waitFor();
  const customerUrl = owner.url();
  let fileUrl: string | null = null;
  if (process.env.S3_BUCKET) {
    const png = Buffer.from(await owner.evaluate(() => {
      const c = Object.assign(document.createElement("canvas"), { width: 320, height: 320 });
      const g = c.getContext("2d")!;
      g.fillStyle = "#8fb0c4"; g.fillRect(0, 0, 320, 320);
      g.fillStyle = "#6b4a3a"; g.beginPath(); g.moveTo(20, 220); g.lineTo(160, 90); g.lineTo(300, 220); g.fill();
      return c.toDataURL("image/png").split(",")[1]!;
    }), "base64");
    await owner.locator("input[type=file]").setInputFiles([{ name: "garage roof.png", mimeType: "image/png", buffer: png }, { name: "warranty.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 test") }]);
    const photo = owner.getByRole("img", { name: "garage roof.png" });
    await photo.waitFor();
    await owner.waitForFunction(() => document.querySelector<HTMLImageElement>('img[alt="garage roof.png"]')?.naturalWidth === 320);
    await owner.getByRole("link", { name: "warranty.pdf" }).waitFor();
    fileUrl = (await photo.getAttribute("src"))!;
    step("a photo and a document uploaded straight to storage, and the photo displays");
  }
  await shot(owner, "31-customer");
  await owner.setViewportSize({ width: 390, height: 844 });
  await shot(owner, "32-customer-mobile");
  await owner.goto(`${url}/leads`);
  await shot(owner, "33-board-mobile");
  assert.equal(await owner.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, "the page itself must not scroll sideways on a phone");
  await owner.goto(`${url}/customers?q=555-0142`);
  await owner.getByRole("link", { name: /Hale/ }).waitFor();
  await shot(owner, "34-customers-mobile");
  await owner.setViewportSize({ width: 1280, height: 860 });
  await owner.goto(`${url}/customers`);
  await shot(owner, "35-customers");

  await owner.goto(`${url}/leads`);
  await owner.getByRole("link", { name: "Marcus Webb" }).click();
  await click(owner, "Mark as lost");
  await dialog(owner).getByLabel("Why").selectOption({ label: "Price" });
  await confirm(owner, "Mark as lost");
  await click(owner, "Reopen");
  await dialog(owner).waitFor();
  await confirm(owner, "Cancel");
  await owner.goto(`${url}/leads/report`);
  await owner.getByRole("row", { name: /Website 2 1 0 100%/ }).waitFor();
  await shot(owner, "36-report");
  step("a lost lead keeps its reason, and the report adds up");

  // ------------------------------------------------------------------------- who can't see it
  for (const p of ["/customers", "/leads", "/leads/report", new URL(customerUrl).pathname, "/settings/sales", ...(fileUrl ? [fileUrl] : [])]) {
    assert.equal((await technician.goto(url + p))?.status(), 404, `a technician must not open ${p}`);
    if (p.startsWith("/customers/") || p.startsWith("/files/")) assert.equal((await rival.goto(rivalUrl + p))?.status(), 404, `another customer must not open ${p}`);
  }
  step("technicians and other customers can't open customers, leads or files");
}

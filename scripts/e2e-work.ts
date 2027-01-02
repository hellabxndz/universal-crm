/** The phase 3 part of scripts/e2e.ts: from an estimate the customer approves to a finished, paid job. */
import assert from "node:assert/strict";
import type { Page } from "playwright";

type Tools = {
  owner: Page; technician: Page; rival: Page; url: string; rivalUrl: string;
  person: (mobile?: boolean) => Promise<Page>; shot: (p: Page, name: string) => Promise<unknown>; step: (m: string) => void;
};
const PHOTO = "data:image/png;base64,";

export async function workJourney({ owner, technician: tess, rival, url, rivalUrl, person, shot, step }: Tools) {
  const click = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).click();
  const dialog = (p: Page) => p.getByRole("dialog");
  const confirm = (p: Page, name: string) => dialog(p).getByRole("button", { name, exact: true }).click();
  const fits = async (p: Page, what: string) => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${what} must not scroll sideways on a phone`);
  const draw = async (p: Page) => {
    const pad = p.getByRole("img", { name: "Signature area, empty" }).first();
    await pad.scrollIntoViewIfNeeded();
    const b = (await pad.boundingBox())!;
    await p.mouse.move(b.x + 30, b.y + b.height * 0.6);
    await p.mouse.down();
    for (let i = 1; i < 24; i++) await p.mouse.move(b.x + 30 + i * (b.width / 32), b.y + b.height * (0.5 + 0.28 * Math.sin(i * 0.9)));
    await p.mouse.up();
  };

  // ------------------------------------------------------------- setup the owner does alone
  await owner.goto(`${url}/settings/billing`);
  await owner.getByText("Online payments aren't connected yet").waitFor();
  await click(owner, "Add a tax");
  await owner.getByLabel("Tax name").fill("Sales tax");
  await owner.getByLabel("Rate for Sales tax").fill("8.875");
  await owner.getByLabel("Usual", { exact: true }).check();
  await owner.getByLabel("Address and license details").fill("40 Mill Road, Dover, NH 03820\nRoofing license 20417");
  await owner.getByLabel("Usual terms").first().fill("Price holds for the dates above. Hidden damage is quoted before we repair it.");
  await owner.getByLabel("How to pay").fill("Checks to Acme Roofing, or call the office to pay by phone.");
  await click(owner, "Save");
  await owner.getByText("Saved.").waitFor();
  await shot(owner, "40-billing-settings");
  await owner.goto(`${url}/settings/jobs`);
  await click(owner, "Add a checklist");
  await owner.getByLabel("Name").fill("Roof repair");
  await owner.getByLabel("Steps, one per line").fill("Photograph the damage\nCheck the flashing\nClear the gutters");
  await click(owner, "Save");
  await owner.getByText("Saved.").waitFor();
  await shot(owner, "41-job-settings");
  await owner.goto(`${url}/estimates/catalog`);
  for (const [name, price, unit] of [["Shingle replacement", "6.50", "sq ft"], ["Ridge cap", "14", "ft"], ["Site cleanup", "150", ""]] as const) {
    await click(owner, "Add service or product");
    await dialog(owner).getByLabel("Name").fill(name);
    await dialog(owner).getByLabel("Price").fill(price);
    await dialog(owner).getByLabel("Per", { exact: true }).fill(unit);
    await confirm(owner, "Add");
    await owner.getByRole("cell", { name }).waitFor();
  }
  await shot(owner, "42-catalog");
  step("the owner set up taxes, terms, a checklist and a price list without help");

  // ------------------------------------------------------------------------ the estimate
  await owner.goto(`${url}/customers`);
  await owner.getByRole("link", { name: /Hale/ }).first().click();
  await owner.getByRole("heading", { name: "Estimates", exact: true }).waitFor();
  const customerUrl = owner.url();
  await owner.getByRole("heading", { name: "Estimates", exact: true }).locator("..").getByRole("link", { name: "Add" }).click();
  await owner.getByLabel("Title").fill("Garage roof repair");
  await owner.getByLabel("Name").fill("Shingle replacement");
  assert.equal(await owner.getByLabel("Price each").inputValue(), "6.50", "choosing a service fills in its price");
  await owner.getByLabel("Quantity").fill("240");
  await click(owner, "Add a line");
  await owner.getByLabel("Name").nth(1).fill("Site cleanup");
  await owner.getByLabel("Discount").selectOption("percent");
  await owner.getByLabel("Discount percentage").fill("5");
  await owner.getByLabel("Deposit").selectOption("amount");
  await owner.getByLabel("Deposit amount").fill("500");
  await owner.getByText("$1,768.67").waitFor(); // (1560 + 150) less 5%, plus 8.875%
  await owner.getByLabel("Message to the customer").fill("Thanks for having us out on Thursday. This covers both leaks over the garage.");
  await shot(owner, "43-estimate-editor");
  await click(owner, "Save draft");
  await owner.getByRole("heading", { name: "Estimate 1001" }).waitFor();
  const estimateUrl = owner.url();
  await click(owner, "Send to customer");
  await shot(owner, "44-send-estimate");
  await confirm(owner, "Send");
  const link = await dialog(owner).getByRole("textbox", { name: "Link" }).inputValue();
  await confirm(owner, "Close");
  const customer = await person(true);
  assert.equal((await customer.goto(link.replace(url, rivalUrl)))?.status(), 404, "an estimate must not open at another customer's address");
  await customer.goto(link);
  await fits(customer, "an estimate");
  await owner.goto(`${estimateUrl}/edit`);
  await owner.getByLabel("Name").nth(1).fill("Site cleanup and haul-away");
  await click(owner, "Save");
  await owner.getByRole("heading", { name: "Estimate 1001" }).waitFor();
  await customer.getByLabel("Your full name").first().fill("Hannah Hale");
  await click(customer, "Approve estimate");
  await customer.getByText("was updated while you had it open").waitFor();
  await customer.getByText("Site cleanup and haul-away").waitFor();
  assert.equal(await customer.getByLabel("Your full name").first().inputValue(), "Hannah Hale", "what they typed is kept");
  await draw(customer);
  await shot(customer, "45-public-estimate-mobile");
  await click(customer, "Approve estimate");
  await customer.getByText("Approved by Hannah Hale").waitFor();
  await owner.reload();
  await owner.getByText("on the estimate's page").waitFor();
  await shot(owner, "46-estimate-approved");
  step("an estimate is priced, sent, refused in a stale version, then approved and signed on a phone");

  // ---------------------------------------------------------------- the job and the schedule
  await owner.getByRole("link", { name: "Create job" }).click();
  await owner.getByLabel("Checklist").selectOption({ label: "Roof repair" });
  await owner.getByLabel("Estimated hours").fill("3");
  await owner.getByLabel("What the customer asked for").fill("Please text before you arrive.");
  await owner.getByLabel("Notes for the crew").fill("Bring the long ladder.");
  await shot(owner, "47-new-job");
  await click(owner, "Create job");
  await owner.getByText(/^Job 1001 for/).waitFor();
  const jobUrl = owner.url(), jobPath = new URL(jobUrl).pathname;
  assert.equal((await tess.goto(url + jobPath))?.status(), 404, "a technician can't open a job before it's theirs");
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  await owner.goto(`${url}/schedule`);
  const book = async (time: string) => {
    await dialog(owner).getByLabel("Date").fill(today);
    await dialog(owner).getByLabel("Start").fill(time);
    await dialog(owner).getByLabel("Tess Technician").check();
    await confirm(owner, "Book");
  };
  await click(owner, "Book");
  await shot(owner, "48-book-visit");
  await book("09:00");
  await owner.getByText("Every open job has a date").waitFor();
  await owner.goto(customerUrl);
  await owner.getByRole("heading", { name: "Appointments" }).locator("..").getByRole("button", { name: "Book" }).click();
  await dialog(owner).getByLabel("What it's for").fill("Measure the porch");
  await book("10:00");
  await dialog(owner).getByText("Already booked then").waitFor();
  await shot(owner, "49-double-booking");
  await confirm(owner, "Book anyway");
  await owner.getByText("Measure the porch").first().waitFor();
  await owner.goto(`${url}/schedule`);
  const column = (i: number) => owner.locator("main section[aria-label]").nth(i);
  const shown = await owner.locator("main section[aria-label]").evaluateAll((all) => all.map((s) => s.textContent ?? ""));
  const at = shown.findIndex((t) => t.includes("Measure the porch")), to = at === 0 ? 1 : at - 1;
  await column(at).getByRole("listitem").filter({ hasText: "Measure the porch" }).dragTo(column(to), { sourcePosition: { x: 60, y: 10 } });
  await column(to).getByRole("link", { name: "Measure the porch" }).waitFor();
  await owner.waitForLoadState("networkidle");
  await owner.reload();
  await column(to).getByRole("link", { name: "Measure the porch" }).waitFor();
  await shot(owner, "50-schedule-week");
  await owner.goto(`${url}/schedule?view=day&date=${today}`);
  await owner.getByRole("region", { name: "Tess Technician" }).getByRole("link", { name: "Garage roof repair" }).waitFor();
  await shot(owner, "51-schedule-day");
  step("the approved estimate became a job, was booked, a double booking was caught, and a visit was dragged to another day");

  // ------------------------------------------------------------------- the technician's phone
  await tess.goto(`${url}/home`);
  await tess.getByRole("link", { name: "Garage roof repair" }).waitFor();
  await shot(tess, "52-technician-home");
  await tess.goto(`${url}/schedule`);
  await shot(tess, "53-technician-schedule");
  await tess.goto(url + jobPath);
  assert.equal(await tess.getByText("$").count(), 0, "a technician sees no prices");
  await fits(tess, "a job");
  await tess.getByRole("button", { name: "Start work" }).first().click();
  await tess.getByText("You started at").waitFor();
  await tess.getByText("Photograph the damage").click();
  await tess.getByText("Check the flashing").click();
  await tess.getByText("2 of 3 done").waitFor();
  if (process.env.S3_BUCKET) {
    const png = await tess.evaluate(() => {
      const c = Object.assign(document.createElement("canvas"), { width: 320, height: 320 });
      const g = c.getContext("2d")!;
      g.fillStyle = "#8fb0c4"; g.fillRect(0, 0, 320, 320); g.fillStyle = "#6b4a3a"; g.beginPath(); g.moveTo(20, 220); g.lineTo(160, 90); g.lineTo(300, 220); g.fill();
      return c.toDataURL("image/png");
    });
    await tess.locator("input[type=file]").first().setInputFiles({ name: "before.png", mimeType: "image/png", buffer: Buffer.from(png.slice(PHOTO.length), "base64") });
    await tess.getByRole("img", { name: "before.png" }).waitFor();
  }
  await tess.getByLabel("What happened").fill("Found a third soft spot by the vent.");
  await click(tess, "Save");
  await tess.getByText("Found a third soft spot").last().waitFor();
  await shot(tess, "54-technician-job");
  await tess.getByLabel("What was done").fill("Replaced 240 sq ft of shingles and resealed the flashing.");
  await tess.getByLabel("Customer's name").fill("Hannah Hale");
  await draw(tess);
  await click(tess, "Complete job");
  await tess.getByText("1 checklist step isn't ticked").waitFor();
  await tess.getByLabel("Finish with 1 checklist step not ticked").check();
  await click(tess, "Complete job");
  await tess.getByText("Signed off by", { exact: true }).waitFor();
  await shot(tess, "55-technician-job-done");
  await owner.goto(`${jobUrl}`);
  await owner.getByText("Found a third soft spot").waitFor();
  await shot(owner, "56-job");
  await owner.goto(`${jobUrl}/print`);
  await owner.getByText("Completion report 1001").waitFor();
  assert.equal(await owner.getByText("Bring the long ladder").count(), 0, "notes for the crew stay off the customer's copy");
  await shot(owner, "57-completion-report");
  step("the technician worked the job from a phone: clock, checklist, photo, note, sign-off, and no prices");

  // -------------------------------------------------------------------- the invoice and money
  await owner.goto(estimateUrl);
  await click(owner, "Create invoice");
  await confirm(owner, "Create invoice");
  await owner.getByRole("heading", { name: "Draft invoice" }).waitFor();
  await click(owner, "Issue invoice");
  await confirm(owner, "Issue");
  const invoiceLink = await dialog(owner).getByRole("textbox", { name: "Link" }).inputValue();
  await confirm(owner, "Close");
  await owner.getByRole("heading", { name: "Invoice 1001" }).waitFor();
  const invoiceUrl = owner.url();
  await click(owner, "Record payment");
  assert.equal(await dialog(owner).getByLabel("Amount").inputValue(), "500", "the deposit is asked for first");
  await dialog(owner).getByLabel("How they paid").selectOption("check");
  await dialog(owner).getByLabel("Reference").fill("1042");
  await shot(owner, "58-record-payment");
  await confirm(owner, "Record payment");
  await owner.getByText("Part paid").waitFor();
  await shot(owner, "59-invoice");
  await customer.goto(invoiceLink);
  await customer.getByText("$1,268.67").first().waitFor();
  assert.equal(await customer.getByRole("button", { name: /Pay/ }).count(), 0, "no Pay button while Stripe isn't connected");
  await customer.getByText("Checks to Acme Roofing").waitFor();
  await fits(customer, "an invoice");
  await shot(customer, "60-public-invoice-mobile");
  await owner.goto(`${url}/invoices/new?customer=${customerUrl.split("/").pop()}`);
  await owner.getByLabel("Title").fill("Gutter guards");
  await owner.getByLabel("Name").first().fill("Gutter guards");
  await owner.getByLabel("Price each").fill("1000");
  await owner.getByLabel("Number of payments").fill("3");
  await click(owner, "Split");
  await owner.getByText("$1,088.75").first().waitFor();
  assert.equal(await owner.getByLabel("Due", { exact: true }).count(), 3);
  await shot(owner, "61-invoice-editor");
  await click(owner, "Save draft");
  await owner.getByRole("heading", { name: "Draft invoice" }).waitFor();
  await owner.goto(`${url}/invoices`);
  await shot(owner, "62-invoices");
  await owner.goto(`${url}/invoices/report`);
  await owner.getByText("Garage roof repair").count();
  await owner.getByRole("row", { name: /Check 1 \$500/ }).waitFor();
  await shot(owner, "63-money-report");
  await owner.goto(`${url}/estimates`);
  await shot(owner, "64-estimates");
  await owner.goto(customerUrl);
  await owner.getByText("$1,268.67").first().waitFor();
  await shot(owner, "65-customer-work");
  await owner.goto(`${url}/jobs?view=completed`);
  await shot(owner, "66-jobs");
  step("the invoice asks for the deposit first, a check is recorded, and the customer's page, record and report agree");

  // ------------------------------------------------------------------------- who can't see it
  for (const p of ["/estimates", "/invoices", "/invoices/report", "/estimates/catalog", "/jobs/new", "/settings/billing", new URL(estimateUrl).pathname, new URL(invoiceUrl).pathname]) assert.equal((await tess.goto(url + p))?.status(), 404, `a technician must not open ${p}`);
  for (const p of [jobPath, `${jobPath}/print`, new URL(estimateUrl).pathname, new URL(invoiceUrl).pathname]) assert.equal((await rival.goto(rivalUrl + p))?.status(), 404, `another customer must not open ${p}`);
  step("technicians can't open estimates, invoices or reports, and other customers can't open any of it");
}

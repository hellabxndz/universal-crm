/** The phase 4 part of scripts/e2e.ts: the team's hours and tasks, and a customer using the portal on a phone. */
import assert from "node:assert/strict";
import type { Page } from "playwright";

type Tools = {
  owner: Page; technician: Page; rival: Page; url: string; rivalUrl: string;
  person: (mobile?: boolean) => Promise<Page>; shot: (p: Page, name: string) => Promise<unknown>; step: (m: string) => void;
};

export async function peopleJourney({ owner, technician: tess, rival, url, rivalUrl, person, shot, step }: Tools) {
  const click = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).click();
  const dialog = (p: Page) => p.getByRole("dialog");
  const confirm = (p: Page, name: string) => dialog(p).getByRole("button", { name, exact: true }).click();
  const fits = async (p: Page, what: string) => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${what} must not scroll sideways on a phone`);
  const day = (n: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(Date.now() + n * 86_400_000);

  // ------------------------------------------------------------------------ the team
  await owner.goto(`${url}/team`);
  await owner.getByRole("link", { name: "Tess Technician" }).click();
  await owner.getByRole("heading", { name: "Tess Technician" }).waitFor();
  const tessPath = new URL(owner.url()).pathname;
  for (const d of ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"]) await owner.getByLabel(d, { exact: true }).check();
  await click(owner, "Save week");
  await owner.getByText("Saved.").waitFor();
  await owner.getByLabel("Job title").fill("Lead roofer");
  await owner.getByLabel(/Customers can book them online/).check();
  await click(owner, "Save details");
  await owner.getByText("Lead roofer, Technician").waitFor();
  await owner.reload();
  assert.equal(await owner.getByLabel("Monday", { exact: true }).isChecked(), true);
  await shot(owner, "70-person");
  await owner.goto(`${url}/tasks`);
  await click(owner, "New task");
  await dialog(owner).getByLabel("What to do").fill("Return the long ladder");
  await dialog(owner).getByLabel("Due").fill(day(0));
  await dialog(owner).getByLabel("Who").selectOption({ label: "Tess Technician" });
  await confirm(owner, "Add task");
  await owner.getByRole("link", { name: "You gave others" }).click();
  await owner.getByText("Return the long ladder").first().waitFor();
  await shot(owner, "71-tasks");

  await tess.goto(`${url}/home`);
  await tess.getByText("Return the long ladder").waitFor();
  await fits(tess, "the technician's home page");
  await shot(tess, "72-technician-home-mobile");
  await tess.getByRole("checkbox", { name: "Done: Return the long ladder" }).check();
  await tess.getByText("Return the long ladder").waitFor({ state: "detached" });
  await tess.goto(`${url}/hours`);
  await tess.getByText("9:00 AM to 5:00 PM").first().waitFor();
  await click(tess, "Ask for time off");
  await dialog(tess).getByLabel("First day").fill(day(20));
  await dialog(tess).getByLabel("Last day").fill(day(22));
  await dialog(tess).getByLabel("Note").fill("My sister's wedding");
  await confirm(tess, "Send");
  await tess.getByText("Waiting", { exact: true }).waitFor();
  await fits(tess, "the hours page");
  await shot(tess, "73-hours-mobile");
  for (const p of [tessPath, "/team/time-off", "/team/performance", "/inbox", "/settings/portal"]) assert.equal((await tess.goto(url + p))?.status(), 404, `a technician must not open ${p}`);

  await owner.goto(`${url}/home`);
  await owner.getByRole("link", { name: "1 time off request to answer" }).click();
  await owner.getByText("My sister's wedding").waitFor();
  await shot(owner, "74-time-off");
  await click(owner, "Approve");
  await confirm(owner, "Approve");
  await owner.getByText("No requests.").waitFor();
  await owner.goto(`${url}/schedule?date=${day(21)}`);
  await owner.getByText(/Time off:/).waitFor();
  await owner.goto(`${url}/team/performance`);
  await owner.getByRole("link", { name: "Tess Technician" }).waitFor();
  await shot(owner, "75-performance");
  await rival.goto(`${rivalUrl}/home`);
  assert.equal((await rival.goto(rivalUrl + tessPath))?.status(), 404);
  step("hours, a task and time off went between the owner and a technician's phone, and showed up in the numbers");

  // --------------------------------------------------------------- opening the portal
  await owner.goto(`${url}/settings/portal`);
  await owner.getByLabel("Message on their first page").fill("Thanks for choosing Acme. Ask for anything here, day or night.");
  await click(owner, "Add a kind of visit");
  await owner.getByLabel("Kind of visit").fill("Roof inspection");
  await click(owner, "Save");
  await owner.getByText("Saved.").waitFor();
  await owner.getByText("Customers can book: Tess Technician.").waitFor();
  await shot(owner, "76-portal-settings");
  await owner.goto(`${url}/customers`);
  await owner.getByRole("link", { name: /Hale/ }).first().click();
  await owner.getByText("Nobody can sign in yet").waitFor();
  const customerPath = new URL(owner.url()).pathname;
  await owner.getByText("Give someone access", { exact: true }).click();
  const access = owner.locator("details").filter({ hasText: "Give someone access" });
  await access.getByLabel("Name").fill("Marta Hale");
  await access.getByLabel("Email").fill("marta@hale.test");
  await click(owner, "Give access");
  const link = await owner.getByRole("textbox", { name: "Link" }).inputValue();
  await owner.getByRole("heading", { name: "Documents to sign" }).locator("..").getByRole("button", { name: "Send" }).click();
  await dialog(owner).getByLabel("Title").fill("Maintenance plan");
  await dialog(owner).getByLabel(/^(Or the text|Text)/).fill("We inspect your roof every spring and fall.\n\nThe plan renews each year until you cancel it.");
  await confirm(owner, "Send");
  await owner.getByText("It's waiting under Documents").waitFor();

  const marta = await person(true);
  assert.equal((await marta.goto(link.replace(url, rivalUrl)))?.status(), 404, "a link must not open at another business's address");
  await marta.goto(link);
  await marta.getByText("Hello, Marta Hale").waitFor();
  await shot(marta, "77-portal-enter-mobile");
  await click(marta, "Open my account");
  await marta.waitForURL("**/portal");
  await marta.getByText("Waiting for you").waitFor();
  await fits(marta, "the portal's first page");
  await shot(marta, "78-portal-home-mobile");
  const other = await person();
  await other.goto(link);
  await other.getByText("This link doesn't work any more").waitFor();
  await shot(other, "79-portal-link-used");
  step("a customer was given access and signed in with a link that works once, at that business only");

  // ------------------------------------------------------------- what the customer does
  await marta.getByRole("link", { name: /Maintenance plan/ }).click();
  await marta.getByLabel("Your full name").first().fill("Marta Hale");
  const pad = marta.getByRole("img", { name: "Signature area, empty" });
  await pad.scrollIntoViewIfNeeded();
  const b = (await pad.boundingBox())!;
  await marta.mouse.move(b.x + 30, b.y + b.height / 2);
  await marta.mouse.down();
  for (let i = 1; i < 20; i++) await marta.mouse.move(b.x + 30 + i * 9, b.y + b.height * (0.5 + 0.25 * Math.sin(i)));
  await marta.mouse.up();
  await shot(marta, "80-portal-sign-mobile");
  await click(marta, "Sign");
  await marta.getByText(/Signed by Marta Hale/).waitFor();
  await marta.goto(`${url}/portal`);
  await marta.getByRole("link", { name: "Ask for work" }).click();
  await marta.getByLabel("What do you need?").fill("The skylight in the hall drips when it rains hard.");
  await marta.getByLabel("When suits you?").fill("Any afternoon");
  await fits(marta, "the request form");
  await shot(marta, "81-portal-request-mobile");
  if (await marta.getByLabel("Address", { exact: true }).count()) await marta.getByLabel("Address", { exact: true }).fill("40 Mill Road, Dover");
  await click(marta, "Send request");
  await marta.getByText("Your request was sent.").waitFor();
  await marta.getByRole("link", { name: "Book a visit" }).click();
  await marta.getByText("Start time").waitFor();
  await marta.locator("input[name=start]").nth(2).check({ force: true });
  await fits(marta, "choosing a time");
  await shot(marta, "82-portal-book-mobile");
  await click(marta, "Book this time");
  await marta.getByText("Your visit is booked.").waitFor();
  await marta.getByText("With Tess").first().waitFor();
  await shot(marta, "83-portal-after-mobile");
  for (const [p, name] of [["jobs", "84-portal-jobs-mobile"], ["billing", "85-portal-billing-mobile"], ["documents", "86-portal-documents-mobile"]] as const) { await marta.goto(`${url}/portal/${p}`); await fits(marta, p); await shot(marta, name); }
  await marta.goto(`${url}/portal/jobs`);
  await marta.locator("main li a").first().click();
  await marta.getByRole("heading", { name: "Visits" }).waitFor();
  const jobPath = new URL(marta.url()).pathname;
  await fits(marta, "a job");
  await shot(marta, "87-portal-job-mobile");
  await marta.goto(`${url}/portal/billing`);
  await marta.locator("main a[href^='/i/']").first().click();
  await marta.getByRole("link", { name: "Back to your account" }).click();
  await marta.goto(`${url}/portal/messages`);
  await marta.getByLabel("Your message").fill("Is it safe to use the attic until you come?");
  await click(marta, "Send");
  await marta.getByText("Is it safe to use the attic").first().waitFor();
  step("on a phone, the customer signed, asked for work, booked a visit, followed a job, opened an invoice and wrote");

  // ------------------------------------------------------------ what the office gets
  await owner.goto(`${url}/home`);
  await owner.getByRole("link", { name: "1 customer wrote to you" }).waitFor();
  await shot(owner, "88-home-waiting");
  await owner.goto(`${url}/inbox`);
  await owner.getByText("The skylight in the hall drips").waitFor();
  await shot(owner, "89-inbox");
  await owner.getByRole("link", { name: "Create job" }).click();
  await owner.getByLabel("What the job is").fill("Reseal hall skylight");
  assert.match(await owner.getByLabel("What the customer asked for").inputValue(), /skylight in the hall[\s\S]*Any afternoon/);
  await click(owner, "Create job");
  await owner.getByRole("heading", { name: "Reseal hall skylight" }).waitFor();
  await owner.goto(`${url}/inbox?view=booked`);
  await owner.getByText("Roof inspection").waitFor();
  await owner.goto(`${url}/inbox?view=messages`);
  await owner.locator("main li a").first().click();
  await owner.getByLabel("Your message").fill("Yes, just keep the boxes away from the wet corner.");
  await click(owner, "Send");
  await owner.getByText("Email isn't connected").waitFor();
  await shot(owner, "90-conversation");
  await owner.goto(url + customerPath);
  await owner.getByText('"Maintenance plan" signed').waitFor();
  await shot(owner, "91-customer-with-portal");
  await marta.goto(`${url}/portal`);
  await marta.getByText("1 new message").waitFor();
  await marta.getByText("Accepted").waitFor();

  const laptop = await person();
  // Her session, carried by hand: first to her own laptop, then to the other business's address.
  const cookie = (await marta.context().cookies(url)).find((c) => c.name.endsWith("portal"))!;
  for (const to of [url, rivalUrl]) await laptop.context().addCookies([{ name: cookie.name, value: cookie.value, url: to.replace("http:", "https:"), secure: cookie.secure, httpOnly: true, sameSite: "Lax" }]);
  await laptop.goto(`${url}/portal`);
  await laptop.getByText("Thanks for choosing Acme").waitFor();
  await shot(laptop, "92-portal-home");
  await laptop.goto(rivalUrl + jobPath);
  assert.equal(new URL(laptop.url()).pathname, "/portal/sign-in", "a portal session must not open another business");
  for (const p of ["/home", customerPath, "/inbox"]) { await laptop.goto(url + p); assert.equal(new URL(laptop.url()).pathname, "/login", `a customer must not open ${p}`); }
  await owner.getByRole("button", { name: "Remove access" }).click();
  await confirm(owner, "Remove access");
  await owner.getByText("Nobody can sign in yet").waitFor();
  await marta.goto(`${url}/portal`);
  await marta.waitForURL("**/portal/sign-in");
  await shot(marta, "93-portal-sign-in-mobile");
  step("the office answered, made a job from the request, and removing access signed the customer out");
}

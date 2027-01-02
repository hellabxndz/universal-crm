/**
 * Walks the real app in a browser, end to end: agency admin sets up two-step sign-in, creates and opens
 * a workspace, its owner joins, brands it and invites a technician, and a second customer's owner is
 * kept out. Needs a migrated database and the app running at ROOT_DOMAIN. Use a disposable database.
 *   npm run test:e2e
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { config } from "dotenv";
import { chromium, type Page } from "playwright";
import { currentStep, totpAt } from "../src/lib/auth/totp";
import { peopleJourney } from "./e2e-people";
import { salesJourney } from "./e2e-sales";
import { workJourney } from "./e2e-work";

config({ path: [".env.local", ".env"], quiet: true });
const root = `http://${process.env.ROOT_DOMAIN}`;
const run = Date.now().toString(36);
const PASSWORD = "violet-harbor-lantern";
const shots = ".e2e";
mkdirSync(shots, { recursive: true });
const step = (m: string) => console.log(`ok  ${m}`);

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  const problems: string[] = [];
  const person = async (mobile = false) => {
    const page = await (await browser.newContext({ deviceScaleFactor: Number(process.env.E2E_SCALE ?? 1), viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 860 } })).newPage();
    page.setDefaultTimeout(8_000);
    page.on("pageerror", (e) => problems.push(`${page.url()}: ${e.message}`));
    page.on("console", (m) => m.type() === "error" && !/status of 404/.test(m.text()) && problems.push(`${page.url()}: ${m.text()}`));
    return page;
  };
  const shot = (p: Page, name: string) => p.screenshot({ path: `${shots}/${name}.png`, fullPage: true });
  const click = (p: Page, name: string) => p.getByRole("button", { name, exact: true }).click();
  const confirm = (p: Page, name: string) => p.getByRole("dialog").getByRole("button", { name, exact: true }).click();
  const linkOf = (p: Page) => p.getByRole("textbox", { name: "Link" }).inputValue();

  try {
    const email = `admin-${run}@agency.test`;
    const out = execFileSync("npm", ["run", "-s", "platform:create-admin", "--", email, "Ada Agency"], { encoding: "utf8" });
    const agency = await person();
    await agency.goto(out.match(/http\S+/)![0]);
    await agency.getByLabel("New password").fill(PASSWORD);
    await click(agency, "Save password");
    await agency.waitForURL("**/login?reset=1");
    await shot(agency, "01-agency-sign-in");
    await agency.getByLabel("Email").fill(email);
    await agency.getByLabel("Password").fill(PASSWORD);
    await click(agency, "Sign in");
    await agency.waitForURL("**/account?setup=required");
    step("the agency console refuses an admin without two-step sign-in");
    await agency.getByLabel("Your password").fill(PASSWORD);
    await click(agency, "Set up");
    const secret = (await agency.getByText("Enter this key").locator("span").innerText()).replace(/\s/g, "");
    await shot(agency, "02-two-step-setup");
    await agency.getByLabel("Code from the app").fill("000000");
    await click(agency, "Turn on");
    await agency.getByText("That code isn't right").waitFor();
    await agency.getByLabel("Code from the app").fill(totpAt(secret, currentStep()));
    await click(agency, "Turn on");
    await click(agency, "I've saved them");
    step("two-step sign-in set up with an authenticator code");

    const makeWorkspace = async (name: string, slug: string) => {
      await agency.goto(`${root}/console/new`);
      await agency.getByLabel("Legal business name").fill(name);
      await agency.getByLabel("Address").fill(slug);
      await agency.getByLabel("Industry").selectOption("roofing");
      await click(agency, "Create draft");
      await click(agency, "Approve and open");
      await confirm(agency, "Approve and open");
      await agency.getByLabel("Invite an owner").fill(`owner@${slug}.test`);
      await click(agency, "Create invitation");
      return linkOf(agency);
    };
    const acme = `acme-${run}`, rival = `rival-${run}`;
    const acmeLink = await makeWorkspace("Acme Roofing LLC", acme);
    const rivalLink = await makeWorkspace("Rival Roofing LLC", rival);
    await shot(agency, "03-console-workspace");
    await agency.goto(`${root}/console`);
    await shot(agency, "04-console");
    step("two workspaces created, approved and their owners invited");

    const join = async (page: Page, link: string, name: string) => {
      await page.goto(link);
      await page.getByLabel("Your name").fill(name);
      await page.getByLabel("Choose a password").fill(PASSWORD);
      await click(page, "Join workspace");
      await page.waitForURL("**/home");
    };
    const owner = await person();
    await join(owner, acmeLink, "Olivia Owner");
    const acmeUrl = new URL(owner.url()).origin;
    await owner.goto(`${acmeUrl}/settings`);
    await owner.getByLabel("Business name").fill("Acme Roofing");
    await owner.getByLabel("Brand color").fill("#b4472a");
    await owner.getByLabel("Contact phone").fill("(555) 010-0199");
    await click(owner, "Save");
    await owner.getByText("Saved.").waitFor();
    await owner.getByLabel("Logo image").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: Buffer.from("<svg/>") });
    await click(owner, "Upload logo");
    await owner.getByText("Use a PNG, JPEG or WebP image.").waitFor();
    await shot(owner, "05-settings");
    await owner.goto(`${acmeUrl}/home`);
    await shot(owner, "06-home");
    await owner.goto(`${acmeUrl}/team`);
    assert.equal(await owner.getByRole("button", { name: "Invite" }).evaluate((b) => getComputedStyle(b).backgroundColor), "rgb(180, 71, 42)");
    step("the owner joined, rebranded the workspace, and a disguised logo was refused");

    await owner.getByLabel("Email").fill(`tess@${acme}.test`);
    await owner.getByLabel("Role").selectOption("technician");
    await click(owner, "Invite");
    const tessLink = await linkOf(owner);
    const tess = await person(true);
    await join(tess, tessLink, "Tess Technician");
    await shot(tess, "07-technician-mobile");
    for (const p of ["/team", "/settings", "/activity"]) {
      await tess.goto(acmeUrl + p);
      await tess.getByText("There's nothing at this address").waitFor();
    }
    step("the technician joined on a phone and can't open team, settings or activity");

    const intruder = await person();
    await join(intruder, rivalLink, "Ron Rival");
    const rivalUrl = new URL(intruder.url()).origin;
    await intruder.goto(`${acmeUrl}/home`);
    await intruder.waitForURL(`${acmeUrl}/login`);
    // Carry the rival session to Acme's address by hand, as an attacker would.
    const cookie = (await intruder.context().cookies(rivalUrl)).find((c) => c.name.endsWith("session"))!;
    await intruder.context().addCookies([{ name: cookie.name, value: cookie.value, url: acmeUrl.replace("http:", "https:"), secure: cookie.secure, httpOnly: true, sameSite: "Lax" }]);
    assert.equal((await intruder.context().cookies(acmeUrl.replace("http:", "https:"))).filter((c) => c.value === cookie.value).length, 1);
    for (const p of ["/home", "/team", "/settings", "/activity", "/account"]) {
      await intruder.goto(acmeUrl + p);
      assert.equal(new URL(intruder.url()).pathname, "/login", `${p} must not open`);
    }
    await intruder.goto(`${acmeUrl}/login`);
    await intruder.getByLabel("Email").fill(`owner@${rival}.test`);
    await intruder.getByLabel("Password").fill(PASSWORD);
    await click(intruder, "Sign in");
    await intruder.getByText("That email and password don't match.").waitFor();
    await shot(intruder, "08-branded-sign-in");
    for (const p of ["/console", "/console/new"]) assert.equal((await intruder.goto(rivalUrl + p))?.status(), 404);
    step("another customer's owner is refused at Acme, even carrying a valid session, and can't see the console");

    await intruder.goto(`${rivalUrl}/login`);
    await salesJourney({ owner, technician: tess, rival: intruder, url: acmeUrl, rivalUrl, person, shot, step }).catch(async (e) => { await shot(owner, "failed"); throw e; });
    await workJourney({ owner, technician: tess, rival: intruder, url: acmeUrl, rivalUrl, person, shot, step }).catch(async (e) => { await shot(owner, "failed"); throw e; });

    await peopleJourney({ owner, technician: tess, rival: intruder, url: acmeUrl, rivalUrl, person, shot, step }).catch(async (e) => { await shot(owner, "failed"); throw e; });

    await agency.getByRole("row", { name: acme }).getByRole("link").click();
    await click(agency, "Make read-only");
    await agency.getByLabel("Reason").fill("Invoice 1042 is 45 days overdue");
    await agency.getByLabel("Date you gave notice").fill("2026-12-01");
    await confirm(agency, "Make read-only");
    await agency.getByText("Read-only since").waitFor();
    await owner.goto(`${acmeUrl}/settings`);
    await owner.getByText("This workspace is read-only").waitFor();
    await click(owner, "Save");
    await owner.getByText("nothing was changed").waitFor();
    await owner.goto(`${acmeUrl}/team`);
    await shot(owner, "09-read-only-team");
    await click(agency, "Restore full access");
    await confirm(agency, "Restore access");
    await agency.getByText("Open at").waitFor();
    step("suspension is read-only, explained to the customer, and reversible");

    await owner.goto(`${acmeUrl}/team`);
    await owner.getByRole("row", { name: /Tess/ }).getByRole("button", { name: "Remove access" }).click();
    await confirm(owner, "Remove access");
    await owner.getByText("No access").waitFor();
    await shot(owner, "10-team");
    await tess.goto(`${acmeUrl}/home`);
    await tess.waitForURL("**/login");
    step("removing someone ends their access on the next page");
    await owner.goto(`${acmeUrl}/activity`);
    await shot(owner, "11-activity");

    assert.match((await owner.goto(`${acmeUrl}/home`))?.headers()["content-security-policy"] ?? "", /nonce-/);
    assert.deepEqual(problems, []);
    step("no browser errors or blocked scripts on any page");
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

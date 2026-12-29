// How the private pages fit into the rest of Notara: where they are offered, what they never ask for, and the look they
// take by themselves. The payments are in private.test.ts. See world.ts for what is real and what is a stand-in.

import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Locator, Page } from "playwright-core";
import { SUPPORT, supportLinks } from "../web/src/lib/support.ts";
import { business, client, fresh, leave, person, privatePayments, providerSays, SITE, stop } from "./world.ts";

beforeEach(fresh);
afterEach(leave);
after(stop);

type Business = Awaited<ReturnType<typeof business>>;
type Client = Awaited<ReturnType<typeof client>>;
const main = (p: { page: Page }) => p.page.locator("#main");
const sheet = (p: { page: Page }) => p.page.getByRole("dialog");
const press = (where: Locator | Page, name: string | RegExp) => where.getByRole("button", { name }).click();
const see = (where: Locator | Page, text: string | RegExp) => where.getByText(text).filter({ visible: true }).first().waitFor();
const row = (b: Business) => main(b).getByRole("button", { name: /CANARY logo design/ });
/** Every link to the business's private page, wherever it is on the screen. */
const offers = (p: { page: Page }) => p.page.locator('a[href="/private"]').count();
/** The menu's link, in the bar at the side or in the drawer. */
const menu = (p: { page: Page }) => p.page.getByRole("navigation", { name: "App" }).filter({ visible: true }).getByRole("link", { name: "Private payments" });
const fits = async ({ page }: { page: Page }) => {
  for (const width of [1440, 1024, 768, 375]) {
    await page.setViewportSize({ width, height: 800 });
    const wide = await page.evaluate(() => Math.max(...[...document.querySelectorAll("html, main")].map((e) => e.scrollWidth)));
    assert.ok(wide <= width, `${page.url()} is ${wide} wide on a screen of ${width}`);
  }
};
const NO_INVOICE = `/private-invoice#cp_${"x".repeat(43)}`;

const signIn = async (b: Business) => {
  await press(main(b), "Sign in with wallet");
  await main(b).getByText("250 USDC").or(main(b).getByRole("button", { name: "Register this key" })).first().waitFor();
};
/** Both contacts work here. Without any, nothing about support may show, not even an empty line. Only once the page is drawn. */
const contacts = async (where: Locator, line: string) => {
  if (SUPPORT.length) await where.getByText(line).waitFor();
  else assert.equal(await where.getByText(line).count(), 0);
  for (const { href, text } of supportLinks()) assert.equal(await where.getByRole("link", { name: text, exact: true }).getAttribute("href"), href);
};
/** A business that has tested its wallet, with one invoice that its client is paying right now. */
async function paying() {
  const b = await business(), c: Client = await client();
  await b.page.goto(`${SITE}/private`);
  await press(main(b), "Connect NEAR wallet");
  await press(sheet(b), /Stand-in Wallet/);
  await signIn(b);
  await press(main(b), "Register this key");
  await see(main(b), "Key registered");
  await signIn(b);
  await see(main(b), "Do the withdrawal test on this page first");
  await main(b).getByLabel(/Your BSC address/).fill("0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed");
  await main(b).locator("#withdraw").getByLabel("Amount in USDC").fill("5");
  await press(main(b), "Practise, send nothing");
  await press(main(b), "Test signing, send nothing");
  await see(main(b), "Your wallet can sign withdrawals");
  await main(b).getByText("Do the withdrawal test on this page first").waitFor({ state: "detached" });
  // Nothing is signed for a form that isn't filled in, and the first gap gets the keyboard.
  const signed = b.approved.length;
  await press(main(b), "Sign and create");
  await see(main(b), "Enter an amount.");
  assert.equal(await b.page.evaluate(() => document.activeElement?.id), "pi-amount");
  // Only the field someone is in looks like it. A shadow with a size is a ring.
  const ring = (id: string) => b.page.locator(id).evaluate((e) => /0px 0px 0px (?!0px)[\d.]+px/.test(getComputedStyle(e).boxShadow));
  assert.equal(await ring("#pi-payer"), false);
  await b.page.locator("#pi-payer").focus();
  await b.page.waitForFunction(() => /0px 0px 0px (?!0px)[\d.]+px/.test(getComputedStyle(document.activeElement!).boxShadow));
  assert.equal(b.approved.length, signed);
  await contacts(main(b), "Need help?");
  await main(b).getByLabel("Amount in USDC").first().fill("12.5");
  await main(b).getByLabel(/Client's BNB Smart Chain wallet/).fill(c.address);
  await main(b).getByLabel("What is this for?").fill("CANARY logo design");
  await press(main(b), "Sign and create");
  const link = await main(b).getByText(/\/private-invoice#cp_/).innerText();
  await c.page.goto(link);
  await press(main(c), "Open with my wallet");
  for (const name of ["Get the payment address", "Check my wallet", "Pay with my wallet"]) await press(main(c), name);
  await see(main(c), "Your wallet sent the payment");
  await press(main(b), "Check payments");
  await row(b).getByText("In progress").waitFor();
  return { b, c };
}
/** Waits for something only the test knows, and gives up instead of waiting forever. */
const until = async ({ page }: { page: Page }, done: () => unknown) => {
  for (let i = 0; !done(); i++) {
    assert.ok(i < 3000, "waited for too long");
    await page.waitForTimeout(10);
  }
};
const count = (b: Business, path: string) => b.asked.filter((url) => url.endsWith(`/api/confidential/${path}`)).length;

test("private payments are in the menu, the search and the phone's menu, with their own guide", async () => {
  const p = await person("desk");
  await p.page.goto(`${SITE}/dashboard`);
  await menu(p).click();
  await p.page.waitForURL(`${SITE}/private`);
  // The address changes a moment before the page is drawn.
  await menu(p).and(p.page.locator('[aria-current="page"]')).waitFor();
  await p.page.getByRole("button", { name: /^Guide/ }).click();
  await see(sheet(p), "Guide: Private payments");
  await p.page.keyboard.press("Escape");
  await p.page.goto(`${SITE}/send`);
  assert.equal(await menu(p).getAttribute("aria-current"), null);
  await p.page.getByRole("banner").getByRole("combobox").click();
  await p.page.getByPlaceholder(/A page, a link/).fill("private");
  await p.page.getByRole("option", { name: /Private payments/ }).click();
  await p.page.waitForURL(`${SITE}/private`);
  // One answer for each time the site is opened, and nothing private is asked to find out.
  assert.equal(p.asked.filter((url) => url.endsWith("/api/deployment")).length, 2);
  assert.ok(p.asked.every((url) => !url.includes("/api/confidential")));

  const phone = await person();
  await phone.page.goto(`${SITE}/dashboard`);
  await press(phone.page, "Open menu");
  await menu(phone).click();
  await phone.page.waitForURL(`${SITE}/private`);
});

test("with private payments off, no page offers them and no wallet is asked for anything", async () => {
  privatePayments(false);
  const p = await person("desk");
  for (const path of ["/", "/dashboard", "/get-paid", "/send", "/private", "/private-demo", "/docs/private-payments", "/terms", NO_INVOICE]) {
    await p.page.goto(SITE + path);
    await p.page.locator("h1").first().waitFor();
    await p.page.waitForLoadState("networkidle");
    assert.equal(await offers(p), 0, `${path} offers the private page`);
  }
  await p.page.goto(`${SITE}/dashboard`);
  await p.page.getByRole("banner").getByRole("combobox").click();
  await p.page.getByPlaceholder(/A page, a link/).fill("private");
  await see(p.page, /Nothing matches/);
  assert.equal(await p.page.getByRole("option", { name: /Private payments/ }).count(), 0);
  const c = await client();
  await c.page.goto(SITE + NO_INVOICE);
  await see(main(c), "Private invoices are switched off on this site");
  assert.equal(await main(c).getByRole("button", { name: "Open with my wallet" }).count(), 0);
  assert.equal(c.wallet.connected, false);
  for (const kind of ["receipt", "origin", "earnings"]) {
    await c.page.goto(`${SITE}/private-${kind}#${"x".repeat(43)}`);
    await see(main(c), "Private links are switched off on this site");
    assert.equal(await main(c).getByLabel("Six-digit code").count(), 0);
  }
});

test("the business's page finds a finished payment by itself, and the balance follows", async () => {
  const { b } = await paying();
  // With an account and an open menu, the search box gets narrow. Its words must stay inside it.
  await b.page.setViewportSize({ width: 1024, height: 800 });
  assert.ok(await b.page.getByRole("banner").getByRole("combobox").evaluate((e) => e.clientWidth > 120 && getComputedStyle(e).overflow === "hidden"));
  await b.page.setViewportSize({ width: 1280, height: 800 });
  const [lists, balances] = [count(b, "invoices/list"), count(b, "session/balance")];
  await row(b).click();
  await see(sheet(b), "In progress");
  providerSays("SUCCESS");
  await b.page.clock.fastForward(16_000);
  await see(sheet(b), "Your private balance now");
  await b.page.keyboard.press("Escape");
  await row(b).getByText("Paid", { exact: true }).waitFor();
  await see(main(b), "The list was updated at");
  assert.equal(count(b, "invoices/list"), lists + 1);
  assert.equal(count(b, "session/balance"), balances + 1);
  // Nothing is in progress any more, so nobody asks again.
  await b.page.clock.runFor(60_000);
  assert.equal(count(b, "invoices/list"), lists + 1);
  await fits(b);
});

test("the look by itself pauses while the page is hidden, ends at sign-out, and stops after ten minutes", async () => {
  const { b } = await paying();
  let answered = 0;
  b.page.on("response", (r) => void (answered += Number(r.url().endsWith("/invoices/list"))));
  const lists = () => count(b, "invoices/list");
  const start = lists();
  /** One turn of the timer, and the answer to what it asked. */
  const turn = async () => {
    await b.page.clock.runFor(15_000);
    await until(b, () => answered >= lists() - start);
    await b.page.evaluate(() => null);
  };
  const hide = (hidden: boolean) => b.page.evaluate((h) => Object.defineProperty(document, "hidden", { configurable: true, get: () => h }), hidden);
  await hide(true);
  for (let i = 0; i < 4; i++) await turn();
  assert.equal(lists(), start, "asked while nobody could see it");
  await hide(false);
  // A turn that comes while an answer is still being read is skipped, and doesn't count either.
  for (let i = 0; i < 120 && lists() < start + 40; i++) await turn();
  for (let i = 0; i < 5; i++) await turn();
  assert.equal(lists(), start + 40, "ten minutes, counted only while the page was seen");
  await press(main(b), "Check payments");
  await see(main(b), "nothing new to show yet");

  // A new sign-in looks again, until the business signs out.
  await press(main(b), "Sign out");
  await signIn(b);
  await row(b).getByText("In progress").waitFor();
  const again = lists();
  await turn();
  assert.equal(lists(), again + 1);
  await press(main(b), "Sign out");
  await main(b).getByRole("button", { name: "Sign in with wallet" }).waitFor();
  await b.page.clock.runFor(60_000);
  assert.equal(lists(), again + 1, "asked after the sign-out");
});

test("a slow answer isn't asked for twice, and never replaces a newer one", async () => {
  const { b } = await paying();
  const start = count(b, "invoices/list");
  let release = () => {};
  const held = new Promise<void>((r) => (release = r));
  let answered: Promise<void> | undefined;
  // The first look is answered at once, but the answer takes its time to arrive.
  await b.page.route("**/api/confidential/invoices/list", async (route) => {
    const old = await route.fetch();
    answered = held.then(() => route.fulfill({ response: old }));
    await answered;
  }, { times: 1 });
  await b.page.clock.runFor(15_000);
  await until(b, () => answered);
  await b.page.clock.runFor(60_000);
  assert.equal(count(b, "invoices/list"), start + 1, "asked again before the answer came");
  providerSays("SUCCESS");
  await press(main(b), "Check payments");
  await row(b).getByText("Paid", { exact: true }).waitFor();
  release();
  await answered;
  await b.page.waitForTimeout(300);
  assert.equal(await row(b).getByText("In progress").count(), 0, "the old answer came back on the screen");
});

test("a client is never asked for a NEAR wallet, and the page says nothing about the invoice before they sign in", async () => {
  const { b, c } = await paying();
  const near = (p: { page: Page }) => p.page.getByRole("button", { name: /Connect NEAR wallet/ }).count();
  assert.equal(await near(c), 0);
  assert.deepEqual(await main(c).getByRole("list", { name: "Progress" }).getByRole("listitem").allInnerTexts().then((l) => l.length), 3);
  await main(c).getByRole("heading", { level: 1, name: "CANARY logo design" }).waitFor();
  assert.ok(!(await c.page.title()).includes("CANARY"));
  await fits(c);
  const link = c.page.url();
  await press(main(c), "Lock this page");
  await main(c).getByRole("heading", { level: 1, name: "Private invoice" }).waitFor();
  const stranger = await client("desk");
  await stranger.page.goto(link);
  await main(stranger).getByRole("button", { name: "Open with my wallet" }).waitFor();
  for (const p of [c, stranger]) {
    const all = `${await p.page.title()} ${await p.page.content()}`;
    for (const secret of ["CANARY", "12.5", b.account, c.address.slice(2)]) assert.ok(!all.toLowerCase().includes(secret.toLowerCase()), `the locked page has ${secret}`);
    assert.equal(await near(p), 0);
  }
  await stranger.page.goto(`${SITE}/private-receipt#${"x".repeat(43)}`);
  await main(stranger).getByLabel("Six-digit code").waitFor();
  assert.equal(await near(stranger), 0);
  // The ordinary customer pages keep it.
  await stranger.page.goto(`${SITE}/terms`);
  await stranger.page.getByRole("banner").getByRole("button", { name: /Connect NEAR wallet/ }).waitFor();
});

test("the terms and the support contacts are linked from the footers and the private pages, and the terms say they are a draft", async () => {
  const p = await person("desk");
  for (const path of ["/", NO_INVOICE, "/m/studio.example.near"]) {
    await p.page.goto(SITE + path);
    const link = p.page.getByRole("contentinfo").getByRole("link", { name: /^Terms \(draft\)/ });
    await link.waitFor();
    assert.equal(await link.getAttribute("href"), "/terms");
    await contacts(p.page.getByRole("contentinfo"), "Need help?");
    if (path !== NO_INVOICE) continue;
    await main(p).getByRole("heading", { level: 1 }).waitFor();
    await contacts(main(p), "Need help?");
  }
  await p.page.goto(`${SITE}/terms`);
  await see(main(p), "This is a draft");
  await see(main(p), "hasn't approved it yet");
  assert.match(await p.page.title(), /draft/);
  await contacts(main(p), "You can reach us");
  await fits(p);
});

test("the simulation runs to its end on a phone, and asks no private question", async () => {
  const p = await person();
  await p.page.goto(`${SITE}/private-demo`);
  for (const act of ["Open with my wallet", "Open with my wallet", "Pay with my wallet", "Sign in with wallet", "", "Open the receipt", "Open the report"]) {
    if (act) await press(main(p), act);
    assert.ok((await p.page.evaluate(() => document.documentElement.scrollWidth)) <= 375, act);
    if (act !== "Open the report") await press(main(p), /^Next:/);
  }
  await see(main(p), "What you can't check here");
  // The transactions are made up, so there is nothing to look at on an explorer.
  assert.equal(await main(p).locator('a[href*="bscscan"]').count(), 0);
  assert.ok(p.asked.every((url) => !url.includes("/api/confidential")));
});

test("the vault's name opens its own page on the explorer", async () => {
  const p = await person("desk"), vault = "vault.example.testnet", explorer = `https://testnet.nearblocks.io/address/${vault}`;
  await p.page.route("**/api/vault/payments*", (r) => r.fulfill({ json: { payments: [] } }));
  // As the server sends it: `explorer` is already the vault's whole address there.
  await p.page.route("**/api/vault*", (r) => r.fulfill({ json: {
    vault, explorer, balanceNear: "7", balanceYocto: "7", spentTodayYocto: "0", spentTodayNear: "0", pendingOwner: null, localOwnerKey: false,
    usdc: { asset: "usdc.testnet", enabled: true, balance: "2", spentToday: "0", spentTodayUnits: "0", perTx: "50", daily: "100", dailyUnits: "100000000" },
    config: { owner: "owner.testnet", agent: vault, signer_public_key: "ed25519:x", max_verdict_ttl_ms: "600000", paused: false, caps: {} },
  } }));
  await p.page.goto(`${SITE}/agents/vault`);
  assert.equal(await main(p).getByRole("link", { name: vault }).first().getAttribute("href"), explorer);
});

// A business explains a withdrawal to one person, clicked through in a real browser against the real server, at desktop
// and phone width and in both themes. See world.ts for what is real and what is a stand-in.

import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { BrowserContext, Locator, Page } from "playwright-core";
import { business, client, fresh, latest, leave, payOut, person, provider, providerSays, SITE, stop } from "./world.ts";

beforeEach(fresh);
afterEach(leave);
after(stop);

type Business = Awaited<ReturnType<typeof business>>;
type Client = Awaited<ReturnType<typeof client>>;
const PAYOUT = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

// The same small helpers as in private.test.ts, which can't be imported without running it.
const main = (p: { page: Page }) => p.page.locator("#main");
const sheet = (p: { page: Page }) => p.page.getByRole("dialog");
const press = (where: Locator, name: string | RegExp) => where.getByRole("button", { name }).click();
const see = (where: Locator, text: string | RegExp) => where.getByText(text).filter({ visible: true }).first().waitFor();
const fill = (where: Locator, label: string | RegExp, value: string) => where.getByLabel(label).fill(value);
const wait = ({ page }: { page: Page }) => page.clock.fastForward(16_000);
/** Nobody has to scroll sideways, and the page is really in this theme. */
async function looksRight({ page }: { page: Page }, theme: string) {
  const [wide, is] = await page.evaluate(() => [Math.max(...[...document.querySelectorAll("html, main, [role=dialog] > *")].map((e) => e.scrollWidth)), document.documentElement.dataset.theme] as const);
  assert.ok(wide <= page.viewportSize()!.width, `${page.url()} is ${wide} wide, more than the screen`);
  assert.equal(is, theme);
}

async function signIn(b: Business) {
  await b.page.goto(`${SITE}/private`);
  await press(main(b), "Connect NEAR wallet");
  await press(sheet(b), /Stand-in Wallet/);
  await press(main(b), "Sign in with wallet");
  await press(main(b), "Register this key");
  await see(main(b), "Key registered");
  await press(main(b), "Sign in with wallet");
  await see(main(b), "250 USDC");
  await fill(main(b), /Your BSC address/, PAYOUT);
  await main(b).locator("#withdraw").getByLabel("Amount in USDC").fill("5");
  await press(main(b), "Practise, send nothing");
  await press(main(b), "Test signing, send nothing");
  await see(main(b), "Your wallet can sign withdrawals");
}
async function invoice(b: Business, c: Client, description: string) {
  await fill(main(b), /Client's BNB Smart Chain wallet/, c.address);
  await main(b).getByLabel("Amount in USDC").first().fill("12.5");
  await fill(main(b), "What is this for?", description);
  await press(main(b), "Sign and create");
  await see(main(b), "Your private invoice is ready");
  const link = await main(b).getByText(/\/private-invoice#cp_/).innerText();
  await press(main(b), "Make another");
  await c.page.goto(link);
  await press(main(c), "Open with my wallet");
  await see(main(c), description);
}
async function pay(c: Client) {
  await press(main(c), "Get the payment address");
  await press(main(c), "Check my wallet");
  await press(main(c), "Pay with my wallet");
  await see(main(c), "Your wallet sent the payment");
  providerSays("SUCCESS");
  await wait(c);
  await see(main(c), "This invoice is paid");
}
async function withdraw(b: Business, amount: string) {
  provider.status = "PENDING_DEPOSIT";
  await fill(main(b), /Your BSC address/, PAYOUT);
  await main(b).locator("#withdraw").getByLabel("Amount in USDC").fill(amount);
  await press(main(b), "Get real terms");
  await main(b).getByRole("checkbox", { name: /This is my address/ }).click();
  await press(main(b), "Sign and withdraw");
  await see(main(b), "Sent once, waiting for NEAR Intents");
  provider.status = "SUCCESS";
  await wait(b);
  await see(main(b), "Paid out");
}
async function choose(b: Business, invoices: RegExp[], who: string) {
  for (const name of invoices) await sheet(b).getByRole("checkbox", { name }).click();
  await fill(sheet(b), "Who is it for?", who);
  await fill(sheet(b), "Your business name", "Studio Nine");
}
/** The words in the file the page would save. The secret part of the address must not be on the paper. */
async function savePdf({ page }: { page: Page }, where: Locator) {
  const address = page.url();
  await press(where, "Save as PDF");
  await page.locator("[data-asked-to-print]").waitFor({ state: "attached" });
  assert.ok(!page.url().includes("#"));
  assert.match(await page.title(), /^Notara report, saved \d{4}-\d\d-\d\d$/);
  await page.emulateMedia({ media: "print" });
  const words = await page.locator("body").innerText();
  assert.match(words, /^Where this money came from/, "nothing of the page around it");
  // Making the file also tells the page that printing ended.
  await page.pdf({ format: "A4" });
  await page.emulateMedia({ media: null });
  await page.evaluate(() => document.documentElement.removeAttribute("data-asked-to-print"));
  assert.equal(page.url(), address);
  return words;
}

for (const [size, theme] of [["desk", "light"], ["phone", "dark"], ["desk", "dark"], ["phone", "light"]] as const)
  test(`a business explains a withdrawal to its exchange, and nobody else learns anything: ${size}, ${theme}`, async () => {
    const themed = async <T extends { context: BrowserContext }>(who: T) => (await who.context.addInitScript((t: string) => localStorage.setItem("theme", t), theme), who);
    const [b, c, shy] = [await themed(await business(size)), await themed(await client(size)), await themed(await client(size))];
    await signIn(b);
    await see(main(b), "None yet. When a withdrawal is paid out");

    // One client agrees before paying. The other one says no, after paying.
    await invoice(b, c, "CANARY logo design");
    await press(main(c), "Read the statement");
    await see(main(c), "This is my wallet, and I pay or have paid this invoice with it");
    await looksRight(c, theme);
    await press(main(c), "Sign with my wallet");
    await see(main(c), "You agreed");
    await pay(c);
    const [, { tx: deposit }] = latest();
    await see(main(c), "You agreed");
    await invoice(b, shy, "CANARY website");
    await pay(shy);
    const [, { tx: hidden }] = latest();
    await press(main(shy), "No, don't show me");
    await see(main(shy), "You said no");
    await looksRight(shy, theme);

    // The payout is only reported at first, and found on the chain at the next look.
    await withdraw(b, "20");
    await see(main(b), "Not confirmed yet");
    payOut(PAYOUT, 19_800_000_000_000_000_000n);
    await press(main(b), "Look again");
    await see(main(b), "On the chain");
    await looksRight(b, theme);

    await main(b).getByRole("button", { name: /20 USDC/ }).click();
    await see(sheet(b), "Nothing yet");
    await looksRight(b, theme);
    await press(sheet(b), "Show where it came from");
    await see(sheet(b), "The client agreed to be shown");
    await see(sheet(b), "so they stay hidden");
    await choose(b, [/CANARY logo design/, /CANARY website/], "Priya Shah, exchange");
    await looksRight(b, theme);
    await press(sheet(b), "See what they'll see");
    await see(sheet(b), "This is exactly what Priya Shah");
    await see(sheet(b), "for good");
    const before = await sheet(b).locator("section").allInnerTexts();
    await looksRight(b, theme);
    await press(sheet(b), "Make the link");
    const link = await sheet(b).getByText(/\/private-origin#/).innerText();
    const code = (await sheet(b).getByText(/^\d{3} \d{3}$/).innerText()).replace(" ", "");
    await looksRight(b, theme);
    const own = await savePdf(b, sheet(b));
    assert.ok(own.includes("Priya Shah, exchange") && !own.includes(code) && !own.includes(link.split("#")[1]));

    const priya = await themed(await person(size));
    await priya.page.goto(link);
    await fill(main(priya), "Six-digit code", String((Number(code) + 1) % 1_000_000).padStart(6, "0"));
    await press(main(priya), "Open the report");
    await see(main(priya), "That didn't open");
    await looksRight(priya, theme);
    await fill(main(priya), "Six-digit code", code);
    await press(main(priya), "Open the report");
    await see(main(priya), "The payout, checked on BNB Smart Chain");
    assert.deepEqual(await main(priya).locator("section").allInnerTexts(), before, "exactly what the business looked at");
    await looksRight(priya, theme);
    const shown = await main(priya).innerText(), file = await savePdf(priya, main(priya));
    for (const words of [shown, file]) {
      const has = (s: string) => words.toLowerCase().includes(s.toLowerCase());
      for (const part of ["Studio Nine", "20 USDC", "19.8 USDT", PAYOUT, "CANARY logo design", "CANARY website", "7.5 USDC", c.address, deposit!, b.account, "This signature can't move money", "What you can't check here", "is up to you"]) assert.ok(has(part), `the reviewer doesn't see ${part}`);
      for (const secret of [shy.address, hidden!, "250 USDC", code]) assert.ok(!has(secret), `the reviewer sees ${secret}`);
    }

    // Someone else with the link and the code.
    const stranger = await themed(await person(size));
    await stranger.page.goto(link);
    await fill(main(stranger), "Six-digit code", code);
    await press(main(stranger), "Open the report");
    await see(main(stranger), "That didn't open");
    const nothing = await stranger.page.content();
    for (const secret of ["CANARY", "Studio Nine", PAYOUT, b.account, "Priya", "19.8"]) assert.ok(!nothing.includes(secret), `a stranger sees ${secret}`);

    // The client takes it back, and is gone from the link that is already open.
    await press(main(c), "Take it back");
    await see(main(c), "You said no");
    await priya.page.reload();
    await see(main(priya), "The payout, checked on BNB Smart Chain");
    const later = (await main(priya).innerText()).toLowerCase();
    for (const secret of [c.address, deposit!]) assert.ok(!later.includes(secret.toLowerCase()), `the reviewer still sees ${secret}`);

    // A landlord learns yes or no, and nothing about clients or payments.
    // It counts days in UTC, so it is asked from a place where it's another day.
    const timezoneId = new Date().getUTCHours() < 11 ? "Etc/GMT+12" : "Pacific/Kiritimati";
    await (await b.context.newCDPSession(b.page)).send("Emulation.setTimezoneOverride", { timezoneId });
    await b.page.reload();
    await press(main(b), "New proof");
    const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
    await fill(sheet(b), "At least, in USDC", "25");
    await fill(sheet(b), "First day", day(3));
    assert.equal(await sheet(b).getByLabel("Last day", { exact: true }).inputValue(), day(0));
    await fill(sheet(b), "Who is it for?", "Lena, landlord");
    await fill(sheet(b), "Your business name", "Studio Nine");
    await looksRight(b, theme);
    await press(sheet(b), "See what they'll see");
    await see(sheet(b), "Yes, at least this much");
    await press(sheet(b), "Make the link");
    const proof = await sheet(b).getByText(/\/private-earnings#/).innerText();
    const lena = await themed(await person(size));
    await lena.page.goto(proof);
    await fill(main(lena), "Six-digit code", (await sheet(b).getByText(/^\d{3} \d{3}$/).innerText()).replace(" ", ""));
    await press(main(lena), "Open the proof");
    await see(main(lena), "Yes, at least this much");
    await looksRight(lena, theme);
    const told = await main(lena).innerText();
    for (const secret of ["CANARY", "12.5", b.account, c.address, shy.address, PAYOUT, "250 USDC"]) assert.ok(!told.includes(secret), `the landlord sees ${secret}`);

    // The next withdrawal gets only what is left, and the rest is said.
    // Closing the panel would do too, but its animation runs on the browser's own clock, and wait() moved this page's ahead.
    await b.page.reload();
    await withdraw(b, "8");
    await main(b).getByRole("button", { name: /\b8 USDC/ }).click();
    await press(sheet(b), "Show where it came from");
    await see(sheet(b), "5 USDC of it unused");
    assert.equal(await sheet(b).getByRole("checkbox").count(), 1, "the used up invoice isn't offered");
    await choose(b, [/CANARY website/], "A bank");
    await press(sheet(b), "See what they'll see");
    await see(sheet(b), "3 USDC isn't explained");
    // The same transaction as before, which brought another amount.
    await see(sheet(b), "The chain says something else");
    await looksRight(b, theme);
    await b.page.reload();

    await press(main(b), /End the link for Priya/);
    await main(b).getByRole("button", { name: /End the link for Priya/ }).waitFor({ state: "detached" });
    await priya.page.reload();
    await main(priya).getByLabel("Six-digit code").waitFor();

    // The parts after "#" never reached a server, and nothing private stayed in a browser or a title.
    for (const p of [b, c, shy, priya, stranger]) {
      assert.ok(p.asked.every((url) => !url.split("#")[0].includes(link.split("#")[1])));
      const kept = await p.page.evaluate(() => JSON.stringify([document.title, { ...localStorage }, { ...sessionStorage }, document.cookie]));
      for (const secret of ["CANARY", link.split("#")[1], code, c.address, "Studio Nine", "Priya"]) assert.ok(!kept.includes(secret), `${secret} stayed in a browser`);
    }
  });

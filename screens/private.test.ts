// The private payment journeys, clicked through in a real browser against the real server. See world.ts for what is real
// and what is a stand-in. Texts are matched on the few words that carry the meaning.

import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { Locator, Page } from "playwright-core";
import { business, client, fresh, latest, leave, person, privatePayments, provider, providerSays, rows, SITE, stop } from "./world.ts";

beforeEach(fresh);
afterEach(leave);
after(stop);

type Business = Awaited<ReturnType<typeof business>>;
type Client = Awaited<ReturnType<typeof client>>;
const PAYOUT = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";

const main = (p: { page: Page }) => p.page.locator("#main");
const sheet = (p: { page: Page }) => p.page.getByRole("dialog");
const press = (where: Locator, name: string | RegExp) => where.getByRole("button", { name }).click();
const see = (where: Locator, text: string | RegExp) => where.getByText(text).filter({ visible: true }).first().waitFor();
const fill = (where: Locator, label: string | RegExp, value: string) => where.getByLabel(label).fill(value);
/** Nobody has to scroll sideways. */
const fits = async ({ page }: { page: Page }) => {
  // Not window.innerWidth: a phone zooms out until a page that is too wide fits. And <main> cuts off what sticks out.
  const wide = await page.evaluate(() => Math.max(...[...document.querySelectorAll("html, main, [role=dialog] > *")].map((e) => e.scrollWidth)));
  assert.ok(wide <= page.viewportSize()!.width, `${page.url()} is ${wide} wide, more than the screen`);
};
/** The page looks again by itself every 15 seconds. */
const wait = ({ page }: { page: Page }) => page.clock.fastForward(16_000);

// ---- steps that several journeys share

/** Connects, registers the wallet's key and signs in. */
async function signIn(b: Business) {
  await b.page.goto(`${SITE}/private`);
  await press(main(b), "Connect NEAR wallet");
  await press(sheet(b), /Stand-in Wallet/);
  await press(main(b), "Sign in with wallet");
  await press(main(b), "Register this key");
  await see(main(b), "Key registered");
  await press(main(b), "Sign in with wallet");
  await see(main(b), "250 USDC");
}

/** Without this test clients get no price, so that no business takes money it can't take out. */
async function testWallet(b: Business) {
  await fill(main(b), /Your BSC address/, PAYOUT);
  await main(b).locator("#withdraw").getByLabel("Amount in USDC").fill("5");
  await press(main(b), "Practise, send nothing");
  await press(main(b), "Test signing, send nothing");
  await see(main(b), "Your wallet can sign withdrawals");
}

/** Makes an invoice for this client and returns its link. */
async function invoice(b: Business, c: Client, description = "CANARY logo design") {
  await fill(main(b), /Client's BNB Smart Chain wallet/, c.address);
  await main(b).getByLabel("Amount in USDC").first().fill("12.5");
  await fill(main(b), "What is this for?", description);
  await press(main(b), "Sign and create");
  await see(main(b), "Your private invoice is ready");
  const link = await main(b).getByText(/\/private-invoice#cp_/).innerText();
  await press(main(b), "Make another");
  return link;
}

/** The client opens the link with their wallet. */
async function open(c: Client, link: string) {
  await c.page.goto(link);
  await press(main(c), "Open with my wallet");
}

/** From the price to the wallet's window. */
async function pay(c: Client) {
  await press(main(c), "Get the payment address");
  await press(main(c), "Check my wallet");
  await press(main(c), "Pay with my wallet");
}

/** A signed-in, tested business and its client, with one invoice open on the client's phone. */
async function ready(size?: "phone" | "desk") {
  const b = await business(size), c = await client();
  await signIn(b);
  await testWallet(b);
  const link = await invoice(b, c);
  await open(c, link);
  return { b, c, link, id: link.split("#")[1] };
}

const row = (b: Business) => main(b).getByRole("button", { name: /CANARY logo design/ });

/**
 * Saves the receipt on the screen as a PDF and returns the words in it. The page has to be itself again after. With
 * `silent`, the browser prints nothing and never says so, as in some wallet apps, and the next touch has to do it.
 */
async function savePdf({ page }: { page: Page }, where: Locator, silent = false) {
  const [address, title] = [page.url(), await page.title()];
  await press(where, "Save as PDF");
  await page.locator("[data-asked-to-print]").waitFor({ state: "attached" });
  // Browsers print these two on the paper.
  assert.ok(!page.url().includes("#"), "the link's secret part would be printed");
  assert.match(await page.title(), /^Notara receipt, saved \d{4}-\d\d-\d\d$/);
  await page.emulateMedia({ media: "print" });
  const words = await page.locator("body").innerText();
  assert.match(words, /^Payment receipt/, "nothing of the page around it");
  if (silent) await page.evaluate(() => window.dispatchEvent(new Event("pointerdown")));
  else {
    // Making the file also tells the page that printing ended.
    const pdf = (await page.pdf({ format: "A4" })).toString("latin1");
    assert.equal(pdf.match(/\/Type\s*\/Page\b/g)?.length, 1, "one sheet of paper");
  }
  await page.emulateMedia({ media: null });
  await page.evaluate(() => document.documentElement.removeAttribute("data-asked-to-print"));
  assert.deepEqual([page.url(), await page.title()], [address, title]);
  return words;
}

// ---- journeys

test("a client pays a private invoice, and the business shows one receipt to its accountant", async () => {
  const { b, c, link, id } = await ready();
  await see(main(c), "12.5 USDC");
  await press(main(b), "Check payments");
  await see(main(b), "nothing new to show yet");
  // The same for every business, so it isn't among the warnings.
  await see(main(c), "Shared reports don't exist on mainnet yet");
  assert.equal(await main(c).getByRole("status").getByText(/shared reports/i).count(), 0);
  await see(main(c).getByRole("status"), "can't tell whether you have paid this business before");
  await pay(c);
  await see(main(c), "Your wallet sent the payment");
  assert.equal(c.wallet.sent.length, 1);
  await wait(c);
  await main(c).getByText("Seen by NEAR Intents, done").waitFor({ state: "attached" });
  assert.equal(await main(c).getByText("This invoice is paid").count(), 0, "not before it's proven");
  providerSays("SUCCESS");
  await wait(c);
  await see(main(c), "This invoice is paid");
  await see(main(c), "Checked by Notara");
  await fits(c);
  const [, { tx }] = latest();
  const clients = await savePdf(c, main(c), true);
  for (const part of ["CANARY logo design", "12.5 USDC", c.address, tx!]) assert.ok(clients.toLowerCase().includes(part.toLowerCase()), `the client's file has no ${part}`);

  await press(main(b), "Check payments");
  await row(b).getByText("Paid", { exact: true }).waitFor();
  await see(main(b), "the list is updated");
  assert.equal(await main(b).getByText("nothing new").count(), 0);
  await row(b).click();
  await see(sheet(b), "Your private balance now");
  const own = await savePdf(b, sheet(b));
  assert.ok(own.includes("CANARY logo design") && own.includes(b.account));
  // As a number of its own: the random transaction in the file has "250" in it now and then.
  assert.ok(!/balance now|\b250(000000)?\b/.test(own), "the business's balance is in the file");
  await press(sheet(b), "Show it to someone");
  await fill(sheet(b), "Who is it for?", "Priya Shah, accountant");
  await press(sheet(b), "See what they'll see");
  await see(sheet(b), "This is exactly what Priya Shah");
  await press(sheet(b), "Make the link");
  const receipt = await sheet(b).getByText(/\/private-receipt#/).innerText();
  const code = (await sheet(b).getByText(/^\d{3} \d{3}$/).innerText()).replace(" ", "");

  const priya = await person();
  await priya.page.goto(receipt);
  await fill(main(priya), "Six-digit code", String((Number(code) + 1) % 1_000_000).padStart(6, "0"));
  await press(main(priya), "Open the receipt");
  await see(main(priya), "That didn't open");
  await fill(main(priya), "Six-digit code", code);
  await press(main(priya), "Open the receipt");
  await see(main(priya), "Priya Shah, accountant");
  await see(main(priya), "12.5 USDC");
  assert.match(await main(priya).locator("[aria-current=step]").innerText(), /Receipt/);
  const shown = await main(priya).innerText();
  for (const secret of [c.address, b.account, latest()[1].tx!, id, "CANARY"]) assert.ok(!shown.toLowerCase().includes(secret.toLowerCase()), `the accountant sees ${secret}`);
  await fits(priya);
  const file = await savePdf(priya, main(priya));
  assert.ok(file.includes("Priya Shah, accountant") && file.includes("12.5 USDC") && file.includes("The business left out"));
  for (const secret of [c.address, b.account, tx!, id, "CANARY"]) assert.ok(!file.toLowerCase().includes(secret.toLowerCase()), `the accountant's file has ${secret}`);

  // The right code in another browser, and any browser once the link is ended.
  const other = await person();
  await other.page.goto(receipt);
  await fill(main(other), "Six-digit code", code);
  await press(main(other), "Open the receipt");
  await see(main(other), "That didn't open");
  await b.page.keyboard.press("Escape");
  await press(main(b), /End the link for Priya/);
  await see(main(b), "None. Open a paid invoice");
  await priya.page.reload();
  await main(priya).getByLabel("Six-digit code").waitFor();

  // The parts after "#" never reached a server, and nothing private stayed in a browser or a title.
  for (const p of [b, c, priya, other]) {
    for (const secret of [id, receipt.split("#")[1]]) assert.ok(p.asked.every((url) => !url.split("#")[0].includes(secret)));
    const kept = await p.page.evaluate(() => JSON.stringify([document.title, { ...localStorage }, { ...sessionStorage }, document.cookie]));
    for (const secret of ["CANARY", id, receipt.split("#")[1], code, c.address, "12.5"]) assert.ok(!kept.includes(secret), `${secret} stayed in a browser`);
  }
  assert.ok(link.startsWith(SITE));
});

test("someone else's wallet learns nothing from the link", async () => {
  const { link, b } = await ready();
  const stranger = await client();
  await open(stranger, link);
  await see(main(stranger), "This wallet can't open this link");
  const shown = await stranger.page.content();
  for (const secret of ["CANARY", "12.5", b.account]) assert.ok(!shown.includes(secret), `a stranger sees ${secret}`);
  await fits(stranger);
});

test("on a phone without a wallet, the link opens in a wallet app, and the page notices a wallet that comes late", async () => {
  const { link } = await ready();
  const c = await person();
  await c.page.goto(link);
  await see(main(c), "Open it in your wallet app");
  await main(c).getByRole("button", { name: "Copy link" }).waitFor();
  const [metamask, okx] = await Promise.all(["Open in MetaMask", "Open in OKX Wallet"].map((name) => main(c).getByRole("link", { name }).getAttribute("href")));
  assert.equal(metamask, `https://link.metamask.io/dapp/${link.replace("http://", "")}`);
  assert.equal(new URL(okx!).searchParams.get("dappUrl"), link);
  await fits(c);
  await c.page.evaluate(() => {
    (window as any).ethereum = { on() {}, removeListener() {}, request: async () => [] };
    window.dispatchEvent(new Event("ethereum#initialized"));
  });
  await main(c).getByRole("button", { name: "Open with my wallet" }).waitFor();
  // A computer has no wallet apps, so it isn't offered any.
  const desk = await person("desk");
  await desk.page.goto(link);
  await see(main(desk), "No BNB wallet found");
  assert.equal(await main(desk).getByRole("link", { name: /MetaMask/ }).count(), 0);
});

test("the wallet chooser starts on the network the page needs, and a wallet that never answers gets a fitting tip", async () => {
  const b = await business();
  b.wallet.silent = true;
  for (const [path, network, tip] of [["/get-paid", "Testnet", true], ["/private", "Mainnet", false], ["/get-paid", "Testnet", true]] as const) {
    await b.page.goto(SITE + path);
    const before = b.wallet.asked;
    await b.page.getByRole("banner").getByRole("button", { name: "Connect NEAR wallet" }).click();
    assert.ok(await sheet(b).getByRole("radio", { name: network }).isChecked(), `${path} doesn't start on ${network}`);
    await press(sheet(b), /Stand-in Wallet/);
    while (b.wallet.asked === before) await b.page.waitForTimeout(50);
    await b.page.clock.fastForward(121_000);
    const said = b.page.getByText("Your wallet didn't answer within 2 minutes");
    await said.waitFor();
    assert.equal((await said.innerText()).includes("On testnet, Intear Wallet"), tip, `the tip on ${network}`);
    // Picking a network is remembered. This visitor never finished, so start the next page as a new one.
    await b.page.evaluate(() => localStorage.clear());
  }
});

test("a returned payment can be paid again, but only when the client says so", async () => {
  const { c } = await ready();
  await pay(c);
  await see(main(c), "Your wallet sent the payment");
  const [first] = latest();
  providerSays("REFUNDED");
  await wait(c);
  await see(main(c), "Your last payment was returned");
  await c.page.reload();
  await see(main(c), "Your last payment was returned");
  assert.equal(latest()[0], first, "no new address by itself");
  await press(main(c), "Pay again");
  await pay(c);
  await see(main(c), "Your wallet sent the payment");
  assert.notEqual(latest()[0], first);
  providerSays("SUCCESS");
  await wait(c);
  await see(main(c), "This invoice is paid");
  assert.equal(c.wallet.sent.length, 2);
});

test("a business cancels an unpaid invoice, and a client who has it open can't pay it any more", async () => {
  const { b, c } = await ready("phone");
  await main(c).getByRole("button", { name: "Get the payment address" }).waitFor();
  await row(b).click();
  await press(sheet(b), "Cancel this invoice");
  await press(sheet(b), "Keep it");
  await press(sheet(b), "Cancel this invoice");
  await see(sheet(b), "for good");
  await fits(b);
  assert.equal(await sheet(b).getByText("Cancelled", { exact: true }).count(), 0, "one press isn't enough");
  await press(sheet(b), "Yes, cancel it");
  await sheet(b).getByText("Cancelled", { exact: true }).waitFor();
  assert.equal(await sheet(b).getByRole("button", { name: /^(Cancel this|Yes, cancel)/ }).count(), 0);
  await b.page.keyboard.press("Escape");
  await row(b).getByText("Cancelled", { exact: true }).waitFor();

  // The client's page still shows the price from before.
  const before = latest()?.[0];
  await press(main(c), "Get the payment address");
  await see(main(c), "The business cancelled this invoice");
  await c.page.reload();
  await see(main(c), "The business cancelled this invoice");
  // Nothing is left to do, so no steps and no question about showing a payment.
  assert.equal(await main(c).getByRole("list", { name: "Progress" }).count(), 0);
  assert.equal(await main(c).getByText("May the business show that you paid?").count(), 0);
  assert.equal(await main(c).getByRole("button", { name: /pay|address/i }).count(), 0);
  await fits(c);
  assert.deepEqual([latest()?.[0], c.wallet.sent.length], [before, 0], "no address was opened and nothing was sent");
});

test("a business can't cancel once the client has a payment address", async () => {
  const { b, c } = await ready();
  await row(b).click();
  await press(sheet(b), "Cancel this invoice");
  await press(main(c), "Get the payment address");
  await main(c).getByRole("button", { name: "Check my wallet" }).waitFor();
  await press(sheet(b), "Yes, cancel it");
  await see(sheet(b), "was already started");
  await c.page.reload();
  await see(main(c), "You already started this payment");
});

test("closing the wallet sends nothing, and an unclear answer never offers a second payment", async () => {
  const { c } = await ready();
  c.wallet.onPay = "reject";
  await pay(c);
  await see(main(c), "You closed the wallet request");
  await main(c).getByRole("button", { name: "Pay with my wallet" }).waitFor();
  c.wallet.onPay = "break";
  await press(main(c), "Pay with my wallet");
  await see(main(c), "Check your wallet first");
  assert.equal(await main(c).getByRole("button", { name: /pay/i }).count(), 0);
  assert.equal(c.wallet.sent.length, 0);
});

for (const [answer, chip, told] of [
  ["The money arrived", "Closed", "The business closed this invoice"],
  ["It never arrived, or it went back", "Not paid", "The business ended your last payment"],
] as const)
  test(`the business ends a payment that needs a look: ${answer}`, async () => {
    const { b, c, id } = await ready("phone");
    c.wallet.paysFrom = "0x2222222222222222222222222222222222222222";
    await pay(c);
    await see(main(c), "Your wallet sent the payment");
    providerSays("SUCCESS");
    await wait(c);
    await c.page.reload();
    await see(main(c), "This payment needs a person to look at it");
    // A day later NEAR Intents can't be asked any more.
    await rows("update private_attempts set quote = null where invoice_id = $1", [id]);
    await press(main(b), "Check payments");
    await row(b).getByText("Needs a look").waitFor();
    await row(b).click();
    assert.ok(await sheet(b).getByRole("button", { name: "End this payment" }).isDisabled(), "nothing is chosen for them");
    await sheet(b).getByLabel(answer).check();
    await fits(b);
    await press(sheet(b), "End this payment");
    await sheet(b).getByText(chip, { exact: true }).waitFor();
    await c.page.reload();
    await see(main(c), told);
    assert.equal(await main(c).getByText("This invoice is paid").count(), 0);
    assert.equal(await main(c).getByRole("button", { name: /pay again/ }).count(), chip === "Not paid" ? 1 : 0);
  });

test("a business withdraws only after reading the terms and signing them", async () => {
  const b = await business("phone");
  await signIn(b);
  await testWallet(b);
  const start = async () => {
    await fill(main(b), /Your BSC address/, PAYOUT);
    await main(b).locator("#withdraw").getByLabel("Amount in USDC").fill("5");
    await press(main(b), "Get real terms");
    await see(main(b), "You receive at least");
  };
  await start();
  await press(main(b), "Cancel, send nothing");
  await see(main(b), "Nothing was sent");
  assert.equal(provider.count("/submit-intent"), 0);
  await start();
  const sign = main(b).getByRole("button", { name: "Sign and withdraw" });
  assert.ok(await sign.isDisabled(), "not before the address is checked");
  await main(b).getByRole("checkbox", { name: /This is my address/ }).click();
  await fits(b);
  await sign.click();
  await see(main(b), "Sent once, waiting for NEAR Intents");
  provider.status = "PROCESSING";
  await wait(b);
  await see(main(b), "On its way");
  provider.status = "SUCCESS";
  await wait(b);
  await see(main(b), "Paid out");
  assert.equal(provider.count("/submit-intent"), 1);
});

test("with private payments off, as on the public site, the pages say so and the rest works", async () => {
  privatePayments(false);
  const b = await business("phone");
  await b.page.goto(`${SITE}/private`);
  // Said before anyone is asked to connect a wallet for nothing.
  await see(main(b), "aren't available on this site yet");
  assert.equal(await main(b).getByRole("button", { name: "Connect NEAR wallet" }).count(), 0);
  const visitor = await person();
  for (const [path, words] of [["/", "Private invoices, paid from BNB Smart Chain"], ["/private-demo", "Simulation"], ["/docs/private-payments", "Needs a look"], ["/docs/privacy", "What is stored"], ["/get-paid", "USDC"]] as const) {
    await visitor.page.goto(SITE + path);
    await see(visitor.page.locator("body"), words);
    await fits(visitor);
  }
});

// Receipts and the links to them, run against SQLite and Postgres by the two test files next to this one.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { TestContext } from "node:test";
import { KeyPair } from "near-api-js";
import { sign } from "near-sign-verify";
import type { PrivateAsk } from "../confidential.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const merchant = "merchant.example.near", payer = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
// Not "12.5", which the seconds of a stored time can look like.
const secrets = /CANARY|merchant\.example|5aAeb6053|0xtx|12500000|Priya/i;

/** `raw` runs SQL straight on the database, to look at what is really stored. */
export async function privateReceiptCases(t: TestContext, raw: (sql: string) => Promise<any[]>) {
  process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
  const store = await import("../private-store.ts");
  const { privateTermsMessage } = await import("../private-invoice.ts");
  const { privateReceipts, expireReceipts } = await import("../private-receipt.ts");
  const wallet = KeyPair.fromRandom("ed25519").toString() as any;
  let clock = Date.now();
  t.mock.method(Date, "now", () => clock);

  /** An invoice the merchant really signed, paid unless `state` says otherwise. */
  let n = 0;
  async function invoice(over: { merchant?: string; state?: "unpaid" | "processing" | "closed"; forged?: boolean } = {}) {
    const who = over.merchant ?? merchant;
    const terms = { merchant: who, payer, amount: "12500000", description: "CANARY logo design", expires: new Date(clock + 30 * DAY).toISOString() };
    const token = await sign(privateTermsMessage(terms), { signer: wallet, accountId: who, recipient: "notara" });
    const id = await store.createInvoice({ merchant: who, payer, terms: { ...terms, ...(over.forged && { amount: "99000000" }), token }, nonce: randomBytes(32), deleteAt: clock + 60 * DAY });
    if (over.state === "unpaid") return id;
    const waiting = { state: "awaiting", lastAt: 0, depositSeen: false, settledBy: null } as const;
    const attempt = await store.openAttempt({ invoiceId: id, depositAddress: `0xDeposit${n}`, quote: { secret: "CANARY-quote" }, standing: waiting, quoteUntil: clock + store.PROVIDER_DATA_MS });
    const standing = over.state === "closed" ? ({ ...waiting, state: "review", depositSeen: true, said: "received" } as const) : over.state ? { ...waiting, state: over.state, depositSeen: true } : ({ state: "settled", lastAt: clock, depositSeen: true, settledBy: `0xtx${n}` } as const);
    n++;
    assert.equal(await store.saveStanding(attempt!, 0, standing), "saved");
    return id;
  }

  /** A browser: who is signed in there, and the cookies it holds. */
  function browser(who: { merchant?: string; client?: { address: string; invoice: string }; balance?: () => Promise<string> } = {}) {
    const cookies: Record<string, string> = {};
    let limited = 0;
    const out = () => Promise.reject(Object.assign(new Error("signed out"), { code: "signed_out" }));
    const ask = {
      merchant: () => (who.merchant ? Promise.resolve(who.merchant) : out()),
      client: () => (who.client ? Promise.resolve(who.client) : out()),
      balance: async () => ({ account: who.merchant!, available: await (who.balance ?? (async () => "250500000"))() }),
      limit: async () => void limited++,
      cookie: (name: string) => cookies[name],
      setCookie: (name: string, value: string) => void (cookies[name] = value),
      origin: "https://notara.example",
      partnerKey: undefined,
    } as PrivateAsk;
    return { cookies, limited: () => limited, ask: (step: string, body: object = {}) => privateReceipts(step, body, ask) as Promise<any> };
  }
  const shop = browser({ merchant });
  const until = () => new Date(clock + 10 * DAY).toISOString();
  const choice = (id: string, over: object = {}) => ({ id, person: "Priya Shah, accountant", fields: ["amount", "asset", "paidAt"], until: until(), ...over });
  const share = async (id: string, over: object = {}): Promise<{ link: string; code: string }> => shop.ask("/share", choice(id, over));
  const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");

  await t.test("the merchant and the client get a receipt for a paid invoice, and nobody gets one for anything else", async () => {
    const id = await invoice();
    const paidAt = new Date(clock).toISOString();
    const both = { invoiceId: id, description: "CANARY logo design", amount: "12.5", asset: "USDC", paidAt, merchantAccount: merchant, payerAddress: payer, depositTx: `0xtx${n - 1}` };
    const client = (invoice: string, address = payer.toLowerCase()) => browser({ client: { address, invoice } });
    assert.deepEqual(await shop.ask("/read", { id }), { receipt: { ...both, merchantBalance: "250.5" } });
    assert.deepEqual(await client(id).ask("/read", { id, address: payer }), { receipt: both }, "the client never sees the balance");

    for (const state of ["unpaid", "processing", "closed"] as const) {
      const open = await invoice({ state });
      assert.equal(await shop.ask("/read", { id: open }), undefined, state);
      assert.equal(await client(open).ask("/read", { id: open, address: payer }), undefined, state);
    }
    assert.equal(await shop.ask("/read", { id: await invoice({ forged: true }) }), undefined, "the merchant didn't sign these terms");
    assert.equal(await browser({ merchant: "other.near" }).ask("/read", { id }), undefined, "another merchant");
    assert.equal(await client(id, "0x1111111111111111111111111111111111111111").ask("/read", { id, address: payer }), undefined, "another client");
    assert.equal(await client(await invoice()).ask("/read", { id, address: payer }), undefined, "signed in for another invoice");
    for (const bad of [undefined, null, 5, {}, "", "cp_" + "A".repeat(43)]) assert.equal(await shop.ask("/read", { id: bad }), undefined, JSON.stringify(bad));
    for (const step of ["/read", "/preview", "/share", "/links", "/end"]) await assert.rejects(browser().ask(step, choice(id)), { code: "signed_out" }, step);
    for (const step of ["/preview", "/share", "/links", "/end", "/nope"]) assert.equal(await client(id).ask(step, { ...choice(id), address: payer }), undefined, `${step} isn't for the client`);
  });

  await t.test("a receipt stays the same after the provider's details are deleted, and an unreadable balance doesn't hide it", async () => {
    const id = await invoice();
    const before = await shop.ask("/read", { id });
    clock += 25 * HOUR;
    await store.expire(clock);
    assert.deepEqual(await shop.ask("/read", { id }), before);
    const offline = browser({ merchant, balance: () => Promise.reject(new Error("CANARY-outage")) });
    const { merchantBalance: _, ...rest } = before.receipt;
    assert.deepEqual(await offline.ask("/read", { id }), { receipt: rest });
    let asked = 0;
    const counting = browser({ merchant, balance: async () => (asked++, "1") });
    await counting.ask("/read", { id: await invoice({ state: "unpaid" }) });
    assert.equal(asked, 0, "no balance is read for an invoice without a receipt");
  });

  await t.test("the preview is exactly what the other person sees, and saves nothing", async () => {
    const id = await invoice();
    const everything = { name: "Studio Nine", fields: ["invoiceId", "merchantName", "description", "amount", "asset", "paidAt"] };
    for (const over of [{}, { fields: ["amount"] }, everything]) {
      const count = async () => (await raw("select id from private_receipt_links")).length;
      const before = await shop.ask("/links").then(count);
      const preview = await shop.ask("/preview", choice(id, over));
      assert.equal(await count(), before);
      const { link, code } = await share(id, over);
      assert.deepEqual(await browser().ask("/shared", { link, code }), preview);
    }
    const day = new Date(clock).toISOString().slice(0, 10);
    assert.deepEqual(await shop.ask("/preview", choice(id)), { person: "Priya Shah, accountant", until: until(), receipt: { amount: "12.5", asset: "USDC", paidAt: day } }, "the day, never the minute");
    assert.deepEqual((await shop.ask("/preview", choice(id, everything))).receipt, { invoiceId: id, merchantName: "Studio Nine", description: "CANARY logo design", amount: "12.5", asset: "USDC", paidAt: day });
    assert.equal((await shop.ask("/preview", choice(id, { name: "Studio Nine" }))).receipt.merchantName, undefined, "a name that wasn't picked isn't shown");
  });

  await t.test("the code works once, and then the link opens only in that browser", async () => {
    const { link, code } = await share(await invoice());
    assert.match(link, /^[\w-]{43}$/);
    assert.match(code, /^\d{6}$/);
    const accountant = browser(), thief = browser();
    assert.equal(await accountant.ask("/shared", { link }), undefined, "the link alone shows nothing");
    assert.equal(await accountant.ask("/shared", { link, code: wrong(code) }), undefined);
    const seen = await accountant.ask("/shared", { link, code });
    assert.equal(seen.receipt.amount, "12.5");
    assert.deepEqual(await accountant.ask("/shared", { link }), seen, "a reload needs no code");
    assert.deepEqual(await accountant.ask("/shared", { link, code: wrong(code) }), seen);
    assert.equal(await thief.ask("/shared", { link, code }), undefined, "passed on with its code");
    assert.equal(await thief.ask("/shared", { link }), undefined);

    const second = await share(await invoice());
    const [a, b] = [browser(), browser()];
    await Promise.all([a.ask("/shared", { link }), b.ask("/shared", { link })]);
    const race = await Promise.all([a.ask("/shared", second), b.ask("/shared", second)]);
    assert.equal(race.filter(Boolean).length, 1, "two people typing the code at once");

    const third = await share(await invoice());
    const eager = browser();
    await eager.ask("/shared", { link: third.link });
    const twice = await Promise.all([eager.ask("/shared", third), eager.ask("/shared", third)]);
    assert.deepEqual(twice[0], twice[1], "a double click in one browser is one person");
    assert.ok(twice[0]);
    assert.equal(await eager.ask("/shared", { link: second.link }), undefined, "a browser that holds one link holds no other");
  });

  await t.test("the fifth wrong code ends the guessing, also when they all come at once", async () => {
    const { link, code } = await share(await invoice());
    const guesser = browser();
    await guesser.ask("/shared", { link });
    for (const odd of [undefined, null, 5, "", "12345", "1234567", "abcdef", { a: 1 }]) assert.equal(await guesser.ask("/shared", { link, code: odd }), undefined);
    assert.equal((await shop.ask("/links")).links.find((l: any) => l.wrongCodes)?.wrongCodes, undefined, "something that isn't a code isn't a try");
    for (let i = 0; i < 4; i++) assert.equal(await guesser.ask("/shared", { link, code: wrong(code) }), undefined);
    const last = await share(await invoice());
    assert.ok(await browser().ask("/shared", last), "another link isn't affected");
    assert.ok(await guesser.ask("/shared", { link, code }), "the fifth try is still allowed");

    const next = await share(await invoice());
    await Promise.all(Array.from({ length: 5 }, () => guesser.ask("/shared", { link: next.link, code: wrong(next.code) })));
    assert.equal(await guesser.ask("/shared", next), undefined, "after five wrong ones the right one is too late");
    const shown = (await shop.ask("/links")).links.filter((l: any) => l.wrongCodes > 0);
    assert.deepEqual(shown.map((l: any) => [l.wrongCodes, l.openedAt]), [[6, null]], "and the merchant can see it");
  });

  await t.test("the merchant sees their open links and can end any of them at once", async () => {
    const mine = browser({ merchant: "lists.near" }), id = await invoice({ merchant: "lists.near" });
    const make = async (person: string, days: number): Promise<any> => mine.ask("/share", choice(id, { person, until: new Date(clock + days * DAY).toISOString() }));
    const [later, sooner] = [await make("Later", 20), await make("Sooner", 5)];
    const reader = browser();
    assert.ok(await reader.ask("/shared", sooner));
    const { links } = await mine.ask("/links");
    assert.deepEqual(links.map(({ id: _, ...l }: any) => l), [
      { invoice: id, description: "CANARY logo design", person: "Sooner", fields: ["amount", "asset", "paidAt"], until: new Date(clock + 5 * DAY).toISOString(), openedAt: new Date(clock).toISOString(), wrongCodes: 0 },
      { invoice: id, description: "CANARY logo design", person: "Later", fields: ["amount", "asset", "paidAt"], until: new Date(clock + 20 * DAY).toISOString(), openedAt: null, wrongCodes: 0 },
    ]);
    assert.doesNotMatch(JSON.stringify(links), new RegExp(`${sooner.link}|${sooner.code}|${later.link}|${later.code}`), "the link and its code are shown once");

    assert.deepEqual(await browser({ merchant: "thief.near" }).ask("/end", { link: links[0].id }), {}, "someone else's link");
    assert.ok(await reader.ask("/shared", sooner), "is still open");
    for (const bad of [undefined, null, 5, {}, "x"]) assert.deepEqual(await mine.ask("/end", { link: bad }), {});
    for (let i = 0; i < 2; i++) assert.deepEqual(await mine.ask("/end", { link: links[0].id }), {});
    assert.equal(await reader.ask("/shared", sooner), undefined);
    assert.deepEqual((await mine.ask("/links")).links.map((l: any) => l.person), ["Later"]);
    await mine.ask("/end", { link: links[1].id });
    assert.equal(await browser().ask("/shared", later), undefined, "ended before it was ever opened");
    assert.ok(await browser({ merchant: "lists.near" }).ask("/read", { id }), "the merchant's own receipt stays");
  });

  await t.test("a link is over on time, and everything about it is deleted", async () => {
    const other = browser({ merchant: "over.near" }), id = await invoice({ merchant: "over.near" });
    const make = (): Promise<any> => other.ask("/share", choice(id));
    const [opened, untouched, ended] = [await make(), await make(), await make()];
    const reader = browser();
    await reader.ask("/shared", opened);
    clock += 10 * DAY - 1;
    assert.ok(await reader.ask("/shared", opened));
    const { links } = await other.ask("/links");
    assert.equal(links.length, 3);
    await other.ask("/end", { link: links[2].id });
    await expireReceipts(clock);
    const left = async () => (await raw("select id from private_receipt_links")).length;
    const live = await left();
    assert.equal(live, 2 + (await shop.ask("/links")).links.length, "ended ones go at the next cleanup");
    clock += 1;
    for (const l of [opened, untouched, ended]) assert.equal(await reader.ask("/shared", l), undefined);
    assert.deepEqual((await other.ask("/links")).links, []);
    await expireReceipts(clock);
    assert.equal(await left(), 0, "nothing outlives its end date");

    const gone = await make();
    await raw(`delete from private_invoices where id = '${id}'`);
    assert.equal(await browser().ask("/shared", gone), undefined);
    assert.equal(await left(), 0, "and a deleted invoice takes its links along");
  });

  await t.test("only a paid invoice of your own can be shown, only what may be shown, and for 90 days at most", async () => {
    const id = await invoice();
    const refused = async (over: object, code: string) => {
      for (const step of ["/preview", "/share"]) await assert.rejects(shop.ask(step, choice(id, over)), (e: any) => e.status === 400 && e.code === code && !secrets.test(e.message), `${step} ${JSON.stringify(over)}`);
    };
    for (const f of ["merchantAccount", "payerAddress", "depositTx", "providerReference", "merchantBalance"]) await refused({ fields: ["amount", f] }, "not_allowed");
    await refused({ fields: [] }, "not_allowed");
    for (const fields of [undefined, null, "amount", { amount: true }, ["secret"], [5]]) await refused({ fields }, "bad_request");
    for (const until of [undefined, null, "", "tomorrow", new Date(clock).toISOString(), new Date(clock + 90 * DAY + 1).toISOString()]) await refused({ until }, "bad_expiry");
    for (const person of [undefined, "", "   ", "x".repeat(81), "two\nlines", "flip\u202eped", {}]) await refused({ person }, "bad_person");
    for (const name of [undefined, "", "x".repeat(81), "two\nlines"]) await refused({ fields: ["merchantName"], name }, "bad_name");
    assert.ok(await shop.ask("/preview", choice(id, { until: new Date(clock + 90 * DAY).toISOString(), person: "  Priya  " })).then((p) => p.person === "Priya"));

    const foreign = await invoice({ merchant: "other.near" });
    for (const no of [foreign, await invoice({ state: "processing" }), await invoice({ state: "unpaid" }), await invoice({ forged: true }), "cp_" + "A".repeat(43), undefined])
      for (const step of ["/preview", "/share"]) assert.equal(await shop.ask(step, choice(no as string)), undefined, `${step} ${no}`);
  });

  await t.test("made-up links, and every answer sets the same kind of cookie and counts towards the limit", async () => {
    const { link, code } = await share(await invoice());
    const stranger = browser();
    for (const body of [{}, { link: "A".repeat(43) }, { link: "A".repeat(43), code: "123456" }, { link: `${link}A` }, { link: link.slice(1) }, { link: 5 }, { link: { a: 1 } }, { link, code: wrong(code) }]) {
      const fresh = browser();
      assert.equal(await fresh.ask("/shared", body), undefined, JSON.stringify(body));
      assert.match(fresh.cookies.notara_viewer, /^[\w-]{43}$/);
      assert.deepEqual([Object.keys(fresh.cookies), fresh.limited()], [["notara_viewer"], 1]);
      await stranger.ask("/shared", body);
    }
    const key = stranger.cookies.notara_viewer;
    assert.ok(await stranger.ask("/shared", { link, code }));
    assert.equal(stranger.cookies.notara_viewer, key, "one browser keeps its key, so its other links keep working");
  });

  await t.test("the database holds only a digest of a link, its code and its browser, and refuses edited rows", async () => {
    await raw("delete from private_receipt_links");
    const { link, code } = await share(await invoice(), { name: "CANARY-shop", fields: ["merchantName", "amount"] });
    const reader = browser();
    assert.ok(await reader.ask("/shared", { link, code }));
    const [row] = await raw("select * from private_receipt_links where browser is not null order by until desc");
    const stored = JSON.stringify(row).toLowerCase();
    assert.doesNotMatch(stored, secrets);
    for (const known of [link, code, reader.cookies.notara_viewer]) assert.ok(!stored.includes(known.toLowerCase()), known);
    const inside = JSON.stringify(store.open(["receipt link", row.id, row.invoice_id, row.until], row.sealed));
    assert.match(inside, /CANARY-shop/);
    assert.ok(!inside.includes(code) && !inside.includes(link), "not even inside the encrypted part");
    const end = (until: string) => raw(`update private_receipt_links set until = '${until}' where id = '${row.id}'`);
    await end(new Date(clock + 300 * DAY).toISOString());
    await assert.rejects(reader.ask("/shared", { link }), { message: "Private data can't be read" }, "a later end date written into the database");
    await end(row.until);
    await raw(`update private_receipt_links set invoice_id = '${await invoice()}' where id = '${row.id}'`);
    await assert.rejects(reader.ask("/shared", { link }), { message: "Private data can't be read" }, "nor can it be moved to another invoice");
    await raw(`update private_receipt_links set invoice_id = '${row.invoice_id}' where id = '${row.id}'`);
    assert.ok(await reader.ask("/shared", await share(await invoice())));
    const browsers = (await raw("select browser from private_receipt_links")).map((r) => r.browser);
    assert.equal(new Set(browsers).size, 2, "nobody can see that one person opened both");
    assert.ok(await reader.ask("/shared", { link }));
  });
}

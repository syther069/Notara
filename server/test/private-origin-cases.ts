// Where a withdrawal came from, run against SQLite and Postgres by the two test files next to this one.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { TestContext } from "node:test";
import { inspect } from "node:util";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { KeyPair } from "near-api-js";
import { sign } from "near-sign-verify";
import type { PrivateAsk } from "../confidential.ts";
import { signedText } from "../nep413.ts";
import { fakeProvider, TX } from "./fake-provider.ts";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const TO = "0x1111111111111111111111111111111111111111", USDT = "0x55d398326f99059ff775485246999027b3197955";
const secrets = /CANARY|studio\d|\.near|0x[\da-f]{40}|12500000|5000000|Priya|Studio Nine/i;
const topic = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;

/** Signs plain text as a BNB Smart Chain wallet does (EIP-191). */
export function evmWallet() {
  const key = secp256k1.utils.randomSecretKey();
  const address = `0x${Buffer.from(keccak_256(secp256k1.getPublicKey(key, false).slice(1)).slice(-20)).toString("hex")}`;
  const signs = (text: string) => {
    const bytes = Buffer.from(text);
    const s = secp256k1.sign(keccak_256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${bytes.length}`), bytes])), key, { prehash: false, format: "recovered" });
    return `0x${Buffer.from(s.slice(1)).toString("hex")}${(27 + s[0]).toString(16)}`;
  };
  return { address, signs };
}

/** `raw` runs SQL straight on the database. `hook.before` is called with every statement the server is about to run. */
export async function privateOriginCases(t: TestContext, raw: (sql: string) => Promise<any[]>, hook: { before?: (sql: string) => unknown }) {
  process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
  const store = await import("../private-store.ts");
  const { privateTermsMessage } = await import("../private-invoice.ts");
  const { checksumAddress } = await import("../private-client.ts");
  const { privateOrigins, recordPayout, expireOrigins } = await import("../private-origin.ts");
  const logged = t.mock.method(console, "error", () => {});
  const wallet = KeyPair.fromRandom("ed25519").toString() as any;
  const T = Date.parse("2026-12-24T12:00:00.000Z");
  let clock = T, n = 0;
  t.mock.method(Date, "now", () => clock);

  /** What BNB Smart Chain says, by transaction and block. */
  const chain = new Map<string, unknown>();
  let asked = 0, limited = 0;
  const bsc = (async (_url: any, init: any) => (asked++, Response.json({ result: chain.get(JSON.parse(init.body).params[0]) ?? null }))) as unknown as typeof fetch;
  function onChain(tx: string, over: { to?: string; units?: bigint; at?: number } = {}) {
    const block = `0x${randomBytes(32).toString("hex")}`;
    chain.set(tx, { transactionHash: tx, status: "0x1", blockHash: block, logs: [{ address: USDT, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", topic(USDT), topic(over.to ?? TO)], data: `0x${(over.units ?? 4950000000000000000n).toString(16).padStart(64, "0")}` }] });
    chain.set(block, { hash: block, timestamp: `0x${Math.floor((over.at ?? clock) / 1000).toString(16)}` });
  }

  function browser(who: { merchant?: string; client?: { address: string; invoice: string } } = {}) {
    const cookies: Record<string, string> = {};
    const out = () => Promise.reject(Object.assign(new Error("signed out"), { code: "signed_out" }));
    const ask = {
      merchant: () => (who.merchant ? Promise.resolve(who.merchant) : out()), client: () => (who.client ? Promise.resolve(who.client) : out()),
      balance: () => assert.fail("nothing here needs the balance"), limit: async () => void limited++,
      cookie: (name: string) => cookies[name], setCookie: (name: string, value: string) => void (cookies[name] = value), origin: "https://notara.example", partnerKey: undefined,
    } as unknown as PrivateAsk;
    return (step: string, body: object = {}) => privateOrigins(step, body, ask, { fetch: bsc, now: () => clock }) as Promise<any>;
  }

  /** A merchant and their books. */
  function studio() {
    const merchant = `studio${n++}.near`, ask = browser({ merchant });
    /** An invoice they signed, paid a day ago unless said otherwise, and its client. */
    async function invoice(amount = "12500000", over: { paidAt?: number; state?: "settled" | "review"; forged?: boolean } = {}) {
      const client = evmWallet(), payer = checksumAddress(client.address), depositTx = `0x${randomBytes(32).toString("hex")}`;
      const terms = { merchant, payer, amount, description: `CANARY logo ${n++}`, expires: new Date(T + 30 * DAY).toISOString() };
      const token = await sign(privateTermsMessage(terms), { signer: wallet, accountId: merchant, recipient: "notara" });
      const id = await store.createInvoice({ merchant, payer, terms: { ...terms, ...(over.forged && { amount: "99000000" }), token }, nonce: randomBytes(32), deleteAt: clock + 60 * DAY });
      const standing = { state: "awaiting", lastAt: 0, depositSeen: false, settledBy: null } as const;
      const attempt = await store.openAttempt({ invoiceId: id, depositAddress: depositTx, quote: {}, standing, quoteUntil: clock + HOUR });
      if (over.state !== undefined && over.state !== "settled") await store.saveStanding(attempt!, 0, { ...standing, state: "review", depositSeen: true, said: "received" }, clock - DAY);
      else await store.saveStanding(attempt!, 0, { state: "settled", lastAt: clock, depositSeen: true, settledBy: depositTx }, over.paidAt ?? clock - DAY);
      const by = browser({ client: { address: client.address, invoice: id } }), me = { address: payer, id };
      const agree = async () => {
        const { text, asked } = await by("/ask", me);
        return by("/sign", { ...me, asked, signature: client.signs(text) });
      };
      return { id, client, payer, depositTx, description: terms.description, by, me, agree };
    }
    async function withdrawal(amount = "5000000", over: { state?: string; tx?: string } = {}) {
      const id = store.newId("wd_"), tx = over.tx ?? `0x${randomBytes(32).toString("hex")}`;
      await recordPayout({ id, createdAt: new Date(clock).toISOString(), merchant, state: over.state ?? "done", destination: TO, amount, paid: { amountOut: "4950000000000000000", tx } });
      return { id, tx };
    }
    const choice = (id: string, invoices: string[], over: object = {}) => ({ id, invoices, person: "Priya Shah, exchange", name: "Studio Nine", until: new Date(clock + 10 * DAY).toISOString(), ...over });
    const preview = (id: string, invoices: string[], over = {}) => ask("/preview", choice(id, invoices, over));
    /** Looks, then makes the link, as the page does. */
    const share = async (id: string, invoices: string[], over: object = {}) => ask("/share", { ...choice(id, invoices, over), look: (await preview(id, invoices, over)).look });
    const left = async (w: string) => Object.fromEntries((await ask("/invoices", { id: w })).invoices.map((i: any) => [i.id, i.left]));
    return { merchant, ask, invoice, withdrawal, choice, preview, share, left };
  }
  const refused = (code: string) => (e: any) => {
    assert.equal(e.code, code, `${e.code}: ${e.message}`);
    assert.doesNotMatch(e.message, secrets);
    return true;
  };
  const wrong = (code: string) => String((Number(code) + 1) % 1_000_000).padStart(6, "0");
  const uses = (invoice: string) => raw(`select * from private_origin_uses where invoice_id = '${invoice}' order by turn`);

  await t.test("a business explains a withdrawal with its paid invoices, and the reviewer opens exactly what it looked at", async () => {
    const s = studio(), [a, b, w] = [await s.invoice("2000000", { paidAt: clock - 2 * DAY }), await s.invoice(), await s.withdrawal()];
    await a.agree();
    onChain(w.tx, { at: clock });
    const listed = (await s.ask("/withdrawals")).withdrawals;
    assert.deepEqual(listed, [{ id: w.id, made: "2026-12-24T12:00:00.000Z", destination: TO, amount: "5000000", received: "4950000000000000000", tx: w.tx, seen: "confirmed", invoices: 0, unexplained: "5000000" }]);
    const { invoices } = await s.ask("/invoices", { id: w.id });
    assert.deepEqual(invoices.map(({ id, left, client }: any) => [id, left, client]), [[b.id, "12500000", false], [a.id, "2000000", true]], "newest payment first");

    const { shown, look } = await s.preview(w.id, [b.id, a.id]);
    assert.deepEqual(await uses(a.id), [], "looking uses nothing up");
    const { origin, ...who } = shown;
    assert.deepEqual(who, { person: "Priya Shah, exchange", name: "Studio Nine", until: new Date(clock + 10 * DAY).toISOString() });
    assert.deepEqual([origin.withdrawn, origin.explained, origin.unexplained], ["5000000", "5000000", "0"]);
    assert.deepEqual(origin.payout, { checkedOnChain: { destination: TO, received: "4950000000000000000", tx: w.tx, at: "2026-12-24T12:00:00.000Z" } });
    assert.deepEqual(origin.invoices.map((i: any) => [i.signedByBusiness.invoice, i.used, i.checkedByNotara.paidOn]), [[a.id, "2000000", "2026-12-22"], [b.id, "3000000", "2026-12-23"]]);
    const { signedByClient, checkedOnChain } = origin.invoices[0].client;
    assert.deepEqual([signedByClient.wallet, checkedOnChain.depositTx], [a.payer, a.depositTx]);
    assert.equal(a.client.signs(signedByClient.text), signedByClient.signature, "a reviewer can check it with any tool");
    assert.equal(origin.invoices[1].client, null);
    for (const hidden of [b.payer, b.client.address, b.depositTx]) assert.ok(!JSON.stringify(shown).toLowerCase().includes(hidden.toLowerCase()), "a client who didn't agree");

    const made = await s.ask("/share", { ...s.choice(w.id, [b.id, a.id]), look });
    const reader = browser();
    assert.equal(await reader("/shared", { link: made.link }), undefined);
    assert.equal(await reader("/shared", { link: made.link, code: wrong(made.code) }), undefined);
    assert.deepEqual(await reader("/shared", made), shown);
    assert.deepEqual(await reader("/shared", { link: made.link }), shown);
    assert.deepEqual(made.shown, shown);
    assert.equal(await browser()("/shared", made), undefined, "passed on with its code");
    const [after] = (await s.ask("/withdrawals")).withdrawals;
    assert.deepEqual([after.invoices, after.unexplained], [2, "0"]);
    assert.deepEqual(await s.left((await s.withdrawal()).id), { [b.id]: "9500000" }, "what is left for another one");
  });

  await t.test("what the invoices don't cover is always said, and can be filled up later", async () => {
    const s = studio(), [a, b, w] = [await s.invoice("2000000"), await s.invoice("9000000"), await s.withdrawal()];
    const first = await s.share(w.id, [a.id]);
    assert.deepEqual([first.shown.origin.explained, first.shown.origin.unexplained], ["2000000", "3000000"]);
    const reader = browser(), seen = await reader("/shared", first);
    assert.equal(seen.origin.unexplained, "3000000");
    const again = await s.share(w.id, [], { person: "Someone else" });
    assert.deepEqual(again.shown.origin, first.shown.origin, "the same explanation for a second person needs no new choice");
    const more = await s.share(w.id, [b.id]);
    assert.deepEqual([more.shown.origin.invoices.length, more.shown.origin.unexplained], [2, "0"]);
    assert.deepEqual(await reader("/shared", { link: first.link }), seen, "an old link doesn't grow");
    await assert.rejects(s.preview(w.id, [(await s.invoice()).id]), refused("not_needed"));
    assert.deepEqual((await uses(b.id)).map((u) => [Number(u.turn), Number(u.place)]), [[1, 1]]);
  });

  await t.test("only the business's own paid invoices and finished withdrawals count, and foreign ones look like none", async () => {
    const s = studio(), other = studio();
    const [mine, w, foreign, theirs] = [await s.invoice(), await s.withdrawal(), await other.invoice(), await other.withdrawal()];
    const [closed, forged, late] = [await s.invoice("1000000", { state: "review" }), await s.invoice("1000000", { forged: true }), await s.invoice("1000000", { paidAt: clock })];
    assert.deepEqual(await s.left(w.id), { [mine.id]: "12500000" });
    for (const bad of [foreign.id, closed.id, "cp_" + "A".repeat(43), "x"]) await assert.rejects(s.preview(w.id, [bad]), refused("not_allowed"), bad);
    await assert.rejects(s.preview(w.id, [forged.id]), refused("bad_signature"));
    await assert.rejects(s.preview(w.id, [late.id]), refused("too_late"));
    for (const bad of [[], undefined, null, "x", [5], [mine.id, mine.id], [{}]]) await assert.rejects(s.preview(w.id, bad as any), refused("bad_request"), JSON.stringify(bad));
    for (const id of [theirs.id, "wd_nope", undefined, 5, { a: 1 }]) for (const step of ["/invoices", "/preview", "/share"]) assert.equal(await s.ask(step, s.choice(id as string, [mine.id])), undefined, `${step} ${id}`);
    assert.deepEqual(await s.ask("/nope", {}), undefined);
    const moving = await s.withdrawal("5000000", { state: "moving" });
    for (const step of ["/invoices", "/preview"]) await assert.rejects(s.ask(step, s.choice(moving.id, [mine.id])), refused("not_ready"));
    for (const step of ["/withdrawals", "/invoices", "/preview", "/share", "/links", "/end"]) await assert.rejects(browser()(step, s.choice(w.id, [mine.id])), { code: "signed_out" }, step);
    for (const [over, code] of [[{ until: null }, "bad_expiry"], [{ until: new Date(clock + 90 * DAY + 1).toISOString() }, "bad_expiry"], [{ person: "" }, "bad_person"], [{ person: "a\nb" }, "bad_person"], [{ name: "" }, "bad_name"], [{ name: "x".repeat(81) }, "bad_name"]] as const) await assert.rejects(s.preview(w.id, [mine.id], over), refused(code));
    await assert.rejects(s.ask("/share", s.choice(w.id, [mine.id])), refused("changed"), "nothing is made without a look");
    assert.deepEqual(await uses(mine.id), []);
  });

  await t.test("no part of an invoice explains two withdrawals, one after the other", async () => {
    const s = studio(), a = await s.invoice("12000000");
    const w = [await s.withdrawal(), await s.withdrawal(), await s.withdrawal(), await s.withdrawal()];
    const got = [];
    for (const { id } of w.slice(0, 3)) got.push((await s.share(id, [a.id])).shown.origin);
    assert.deepEqual(got.map((o) => [o.explained, o.unexplained]), [["5000000", "0"], ["5000000", "0"], ["2000000", "3000000"]]);
    await assert.rejects(s.preview(w[3].id, [a.id]), refused("already_used"));
    assert.deepEqual(await s.left(w[3].id), {});
    assert.deepEqual((await uses(a.id)).map((u) => Number(u.turn)), [1, 2, 3]);
  });

  /** Runs `second` as if it was saved after `first` has decided and right before it saves. */
  async function between(first: () => Promise<unknown>, second: () => Promise<unknown>) {
    await second();
    const rows = await raw("select * from private_origin_uses"), before = new Set(known.map((u) => u.id));
    const late = rows.filter((u) => !before.has(u.id));
    assert.ok(late.length > 0);
    await raw(`delete from private_origin_uses where id in (${late.map((u) => `'${u.id}'`).join()})`);
    let fired = false;
    hook.before = (sql) => {
      if (!sql.startsWith("insert into private_origin_uses")) return;
      hook.before = undefined;
      fired = true;
      return raw(`insert into private_origin_uses (${Object.keys(late[0]).join()}) values ${late.map((u) => `(${Object.values(u).map((v) => `'${v}'`).join()})`).join()}`);
    };
    const end = await first().then((v) => ({ v }), (e) => ({ e })) as any;
    hook.before = undefined;
    assert.ok(fired, "the two really crossed");
    return end;
  }
  let known: any[] = [];

  await t.test("nor when another request saves in between: the database refuses the second one", async () => {
    const s = studio(), a = await s.invoice("8000000"), [w1, w2] = [await s.withdrawal(), await s.withdrawal()];
    known = await raw("select id from private_origin_uses");
    const { e } = await between(() => s.share(w1.id, [a.id]), () => s.share(w2.id, [a.id]));
    refused("changed")(e);
    assert.deepEqual((await uses(a.id)).map((u) => u.withdrawal_id), [w2.id]);
    assert.equal((await s.share(w1.id, [a.id])).shown.origin.explained, "3000000", "after another look it gets what is left");

    // Enough for both: the second one counts again and needs no new look.
    const big = await s.invoice("50000000"), [w3, w4] = [await s.withdrawal(), await s.withdrawal()];
    known = await raw("select id from private_origin_uses");
    const { v } = await between(() => s.share(w3.id, [big.id]), () => s.share(w4.id, [big.id]));
    assert.equal(v.shown.origin.explained, "5000000");
    assert.deepEqual((await uses(big.id)).map((u) => [Number(u.turn), u.withdrawal_id]), [[1, w4.id], [2, w3.id]]);

    // All of a choice or none of it.
    const [x, y, w5, w6] = [await s.invoice("3000000"), await s.invoice("3000000", { paidAt: clock - HOUR }), await s.withdrawal(), await s.withdrawal("3000000")];
    known = await raw("select id from private_origin_uses");
    refused("already_used")((await between(() => s.share(w5.id, [x.id, y.id]), () => s.share(w6.id, [y.id]))).e);
    assert.deepEqual(await uses(x.id), [], "nothing is left of the refused one");

    // One withdrawal explained twice at once would be covered with more than it was.
    const [p, q, w7] = [await s.invoice("5000000"), await s.invoice("5000000"), await s.withdrawal()];
    known = await raw("select id from private_origin_uses");
    refused("not_needed")((await between(() => s.share(w7.id, [p.id]), () => s.share(w7.id, [q.id]))).e);
    assert.deepEqual([(await uses(p.id)).length, (await uses(q.id)).length], [0, 1]);
  });

  await t.test("nor when many ask at the same moment", async () => {
    const s = studio(), a = await s.invoice("12000000");
    const w = await Promise.all(Array.from({ length: 6 }, () => s.withdrawal()));
    const got = await Promise.allSettled(w.map(({ id }) => s.share(id, [a.id])));
    const sum = got.reduce((all, r) => all + (r.status === "fulfilled" ? BigInt(r.value.shown.origin.explained) : 0n), 0n);
    assert.ok(sum <= 12000000n && sum > 0n, String(sum));
    const rows = await uses(a.id);
    const amounts = rows.map((u) => BigInt(store.open(["origin use", u.id, u.invoice_id, Number(u.turn), u.withdrawal_id, Number(u.place)], u.sealed)));
    assert.equal(amounts.reduce((x, y) => x + y, 0n), sum);
    for (const r of got) if (r.status === "rejected") assert.ok(["changed", "already_used", "busy"].includes(r.reason.code), r.reason.code);
  });

  await t.test("a client signs a statement about their own invoice, says no at any time, and an old yes never comes back", async () => {
    const s = studio(), a = await s.invoice(), w = await s.withdrawal();
    const said = async () => (await a.by("/statement", a.me)).agreed;
    assert.equal(await said(), null);
    const { text, asked: first } = await a.by("/ask", a.me);
    for (const part of ["This is my wallet", a.payer, s.merchant, "12.5 USDC", a.description, a.id, "https://notara.example", "Chain ID: 56", "someone who has to check"]) assert.ok(text.includes(part), part);
    const signed = { ...a.me, asked: first, signature: a.client.signs(text) };
    for (const [what, body, code] of [
      ["another wallet", { ...signed, signature: evmWallet().signs(text) }, "bad_signature"], ["another text", { ...signed, signature: a.client.signs(`${text} `) }, "bad_signature"],
      ["no signature", { ...a.me, asked: first }, "bad_signature"], ["a changed request", { ...signed, asked: `${first.slice(0, -2)}xx` }, "too_late"], ["no request", { ...signed, asked: undefined }, "too_late"],
    ] as const) await assert.rejects(a.by("/sign", body), refused(code), what);
    const b = await s.invoice();
    await assert.rejects(b.by("/sign", { ...b.me, asked: first, signature: b.client.signs(text) }), refused("too_late"), "a request for another invoice");
    assert.equal(await said(), null);
    clock += 1000;
    assert.deepEqual(await a.by("/sign", signed), { agreed: true });
    const tries = limited;
    await assert.rejects(a.by("/sign", signed), refused("already_used"), "each text once");
    assert.equal(limited, tries + 1, "answers count towards the sign-in limit");

    const before = await s.share(w.id, [a.id]), reader = browser();
    assert.ok((await reader("/shared", before)).origin.invoices[0].client);
    clock += 1000;
    const second = await a.by("/ask", a.me);
    clock += 1000;
    assert.deepEqual(await a.by("/decline", a.me), { agreed: false });
    assert.equal((await reader("/shared", { link: before.link })).origin.invoices[0].client, null, "gone from a link that was already opened");
    assert.ok(!JSON.stringify(await reader("/shared", { link: before.link })).includes(a.payer));
    assert.equal((await s.ask("/invoices", { id: (await s.withdrawal()).id })).invoices.find((i: any) => i.id === a.id).client, false);
    await assert.rejects(a.by("/sign", signed), refused("already_used"), "the old yes");
    await assert.rejects(a.by("/sign", { ...a.me, asked: second.asked, signature: a.client.signs(second.text) }), refused("already_used"), "a text asked for before the no");

    const during = await s.share(w.id, []);
    clock += 1000;
    await a.agree();
    const late = browser();
    assert.equal((await late("/shared", during)).origin.invoices[0].client, null, "agreeing later adds nothing to a link the business looked at without it");
    assert.ok((await reader("/shared", { link: before.link })).origin.invoices[0].client, "it was in this one from the start");

    const { text: slow, asked } = await a.by("/ask", a.me);
    clock += 10 * 60_000;
    await assert.rejects(a.by("/sign", { ...a.me, asked, signature: a.client.signs(slow) }), refused("too_late"), "ten minutes later");
    // The no comes in after the check and before the save.
    const again = await a.by("/ask", a.me);
    clock += 1000;
    hook.before = (sql) => {
      if (!sql.startsWith("insert into private_statements")) return;
      hook.before = undefined;
      return raw(`update private_statements set sealed = null, answered_at = '${new Date(clock).toISOString()}' where invoice_id = '${a.id}'`);
    };
    await assert.rejects(a.by("/sign", { ...a.me, asked: again.asked, signature: a.client.signs(again.text) }), refused("already_used"));
    assert.equal(hook.before, undefined);
    assert.equal(await said(), false);
    // A server whose clock is behind.
    clock += 1000;
    await a.agree();
    clock -= 60_000;
    await a.by("/decline", a.me);
    clock += 60_000;
    const [row] = await raw(`select * from private_statements where invoice_id = '${a.id}'`);
    assert.deepEqual([row.sealed, row.answered_at], [null, new Date(clock).toISOString()], "the time of the last answer never goes back");

    for (const step of ["/statement", "/ask", "/sign", "/decline"]) {
      assert.equal(await a.by(step, { ...a.me, id: b.id }), undefined, `${step} for an invoice they didn't sign in for`);
      assert.equal(await browser({ client: { address: a.client.address, invoice: b.id } })(step, { address: a.payer, id: b.id }), undefined, `${step} for someone else's invoice`);
      await assert.rejects(browser({ merchant: s.merchant })(step, a.me), { code: "signed_out" }, `${step} isn't for the business`);
    }
    for (const step of ["/withdrawals", "/preview", "/share", "/links", "/end"]) assert.equal(await a.by(step, a.me), undefined, `${step} isn't for the client`);
  });

  await t.test("a statement before paying counts once the invoice is paid, and not for other terms", async () => {
    const s = studio(), a = await s.invoice(), w = await s.withdrawal();
    await a.agree();
    assert.ok((await s.preview(w.id, [a.id])).shown.origin.invoices[0].client);
    const b = await s.invoice(), [row] = await raw(`select * from private_statements where invoice_id = '${a.id}'`);
    const words = store.open(["statement", a.id, row.answered_at], row.sealed);
    const moved = (sealed: string) => raw(`insert into private_statements (invoice_id, answered_at, sealed) values ('${b.id}', '${row.answered_at}', '${sealed}')`);
    await moved(row.sealed);
    await assert.rejects(s.preview(w.id, [b.id]), { message: "Private data can't be read" }, "a row copied to another invoice");
    await raw(`delete from private_statements where invoice_id = '${b.id}'`);
    await moved(store.seal(["statement", b.id, row.answered_at], words));
    assert.equal((await s.ask("/invoices", { id: w.id })).invoices.find((i: any) => i.id === b.id).client, false);
    assert.equal((await s.preview(w.id, [b.id])).shown.origin.invoices[0].client, null, "even with our key, the signature is about the other invoice");
  });

  await t.test("the payout is looked for on the chain: not there yet, there, or something else", async () => {
    const s = studio(), a = await s.invoice(), [w, bad, down] = [await s.withdrawal(), await s.withdrawal(), await s.withdrawal()];
    const seen = async (id: string) => (await s.ask("/withdrawals")).withdrawals.find((x: any) => x.id === id).seen;
    assert.equal(await seen(w.id), "notYet");
    const waiting = await s.preview(w.id, [a.id]);
    assert.deepEqual(waiting.shown.origin.payout, { onlyReported: { destination: TO, received: "4950000000000000000", tx: w.tx, seen: "notYet" } });
    const early = await s.share(w.id, [a.id]), reader = browser();
    await reader("/shared", early);
    onChain(w.tx);
    const { look } = await s.preview(w.id, []);
    assert.equal((await reader("/shared", { link: early.link })).origin.payout.checkedOnChain.tx, w.tx, "an open link follows");
    assert.ok(look !== waiting.look);
    const before = asked;
    assert.equal(await seen(w.id), "confirmed");
    chain.delete(w.tx);
    const looks = asked;
    await s.preview(w.id, []);
    assert.equal(asked, looks, "a payout that was found isn't looked up again");
    assert.equal(await seen(w.id), "confirmed", "and stays so");
    onChain(bad.tx, { to: "0x2222222222222222222222222222222222222222" });
    assert.equal(await seen(bad.id), "wrong");
    assert.equal((await s.preview(bad.id, [a.id])).shown.origin.payout.onlyReported.seen, "wrong");
    chain.set(down.tx, "nonsense");
    assert.equal(await seen(down.id), "notYet");
    assert.ok(asked > before);
    onChain(down.tx);
    hook.before = (sql) => {
      if (sql.startsWith("update private_payouts set seen")) throw new Error("CANARY-row");
    };
    assert.equal(await seen(down.id), "notYet", "a failed look hides nothing");
    hook.before = undefined;
    const quiet = asked;
    await expireOrigins({ fetch: bsc }, clock);
    assert.equal(asked, quiet, "the job asks nobody while private payments are off");
    process.env.NOTARA_CONFIDENTIAL = "1";
    await expireOrigins({ fetch: bsc }, clock);
    delete process.env.NOTARA_CONFIDENTIAL;
    assert.equal((await raw(`select seen from private_payouts where id = '${down.id}'`))[0].seen, "confirmed", "the job looks too");
    // The chain can answer between the look and the link.
    const w2 = await s.withdrawal(), first = await s.preview(w2.id, [a.id]);
    onChain(w2.tx);
    await assert.rejects(s.ask("/share", { ...s.choice(w2.id, [a.id]), look: first.look }), refused("changed"));
    const many = await s.withdrawal();
    for (let i = 0; i < 70; i++) await s.ask("/preview", s.choice(many.id, [a.id]));
    const most = asked;
    await s.ask("/preview", s.choice(many.id, [a.id]));
    assert.equal(asked, most, "one payout isn't looked up more than 60 times in ten minutes");
    clock += 10 * 60_000;
  });

  await t.test("a real withdrawal that ends leaves its record, also when the first try failed", async () => {
    const { privateWithdrawals, expireWithdrawals } = await import("../private-withdrawal.ts");
    process.env.NOTARA_CONFIDENTIAL = process.env.NOTARA_REAL_WITHDRAWALS = "1";
    t.after(() => { delete process.env.NOTARA_CONFIDENTIAL; delete process.env.NOTARA_REAL_WITHDRAWALS; });
    const s = studio(), key = KeyPair.fromRandom("ed25519"), provider = fakeProvider(() => clock);
    await store.saveTested(s.merchant, key.getPublicKey().toString(), clock);
    const opts = { fetch: provider.fetch, managerKey: provider.managerKey, now: () => clock };
    const run = (step: string, body: object = {}) => privateWithdrawals(step, body, { merchant: async () => s.merchant, balance: async () => ({ available: "7000000" }), limit: async () => {}, partnerKey: "SYNTHETIC" } as any, opts) as Promise<any>;
    const send = async () => {
      provider.status = "PENDING_DEPOSIT";
      const w = await run("/terms", { amount: "5", destination: TO }), { request } = await run("/text", { id: w.id });
      const signature = Buffer.from(key.sign(signedText({ ...request, nonce: Buffer.from(request.nonce, "base64") })).signature).toString("base64");
      await run("/send", { id: w.id, publicKey: key.getPublicKey().toString(), signature });
      return w;
    };
    const w = await send();
    assert.deepEqual((await s.ask("/withdrawals")).withdrawals, [], "not while it's on its way");
    provider.status = "SUCCESS";
    hook.before = (sql) => {
      if (sql.startsWith("insert into private_payouts")) throw new Error("CANARY-down");
    };
    assert.equal((await run("/current")).withdrawal.state, "done", "a failed record doesn't hide how it ended");
    hook.before = undefined;
    assert.deepEqual((await s.ask("/withdrawals")).withdrawals, []);
    await expireWithdrawals(opts, clock);
    const [got] = (await s.ask("/withdrawals")).withdrawals;
    assert.deepEqual([got.id, got.amount, got.received, got.tx, got.destination, got.made], [w.id, "5000000", "4950000000000000000", TX, TO, w.createdAt]);
    await run("/current");
    assert.deepEqual((await s.ask("/withdrawals")).withdrawals, [got], "looking again changes nothing");
    clock += 1000;
    const next = await send();
    provider.status = "SUCCESS";
    await run("/current");
    assert.deepEqual((await s.ask("/withdrawals")).withdrawals.map((x: any) => x.id), [next.id, w.id], "the next one is there as soon as it ended");
    const both = (await s.ask("/withdrawals")).withdrawals;
    clock += 25 * HOUR;
    await expireWithdrawals(opts, clock);
    assert.equal((await run("/current")).withdrawal.paid, undefined, "the provider's details are gone");
    assert.deepEqual((await s.ask("/withdrawals")).withdrawals, both, "our own record isn't");
    // Not as JSON, which leaves out what an error says.
    assert.doesNotMatch(inspect(logged.mock.calls.map((c) => c.arguments), { depth: 5 }), secrets);
  });

  await t.test("a record goes after 30 days or with its last link, and its invoices stay used", async () => {
    const s = studio(), [a, quiet, shown] = [await s.invoice(), await s.withdrawal(), await s.withdrawal("12500000")];
    const until = new Date(clock + 80 * DAY).toISOString();
    const made = await s.share(shown.id, [a.id], { until }), reader = browser();
    assert.ok(await reader("/shared", made));
    await s.share(shown.id, [], { until: new Date(clock + 40 * DAY).toISOString() }); // a shorter one shortens nothing
    const ids = async () => (await raw("select id from private_payouts")).map((r) => r.id).filter((id) => id === quiet.id || id === shown.id);
    clock += 30 * DAY - 1;
    await expireOrigins({ fetch: bsc }, clock);
    assert.equal((await ids()).length, 2);
    clock += 1;
    assert.equal(await s.ask("/invoices", { id: quiet.id }), undefined);
    assert.deepEqual((await s.ask("/withdrawals")).withdrawals.map((x: any) => x.id), [shown.id], "gone on time, also before the cleanup");
    await expireOrigins({ fetch: bsc }, clock);
    assert.deepEqual(await ids(), [shown.id]);
    clock += 50 * DAY - 1;
    assert.ok(await reader("/shared", { link: made.link }), "until its last moment");
    clock += 1;
    assert.equal(await reader("/shared", { link: made.link }), undefined);
    await expireOrigins({ fetch: bsc }, clock);
    assert.deepEqual([await ids(), (await raw("select id from private_origin_links")).length], [[], 0]);
    const next = await s.withdrawal();
    await assert.rejects(s.preview(next.id, [a.id]), refused("already_used"), "the invoice is still used up");
    await a.agree();
    clock += 366 * DAY;
    await store.expire(clock);
    for (const table of ["private_origin_uses", "private_statements"]) assert.equal((await raw(`select * from ${table} where invoice_id = '${a.id}'`)).length, 0, `${table} goes with the invoice`);
  });

  await t.test("links are listed and ended by their own business only", async () => {
    const s = studio(), [a, w] = [await s.invoice(), await s.withdrawal()];
    const made = await s.share(w.id, [a.id]), reader = browser();
    await reader("/shared", made);
    const { links } = await s.ask("/links");
    assert.deepEqual(links.map(({ id: _, ...l }: any) => l), [{ withdrawal: w.id, person: "Priya Shah, exchange", until: new Date(clock + 10 * DAY).toISOString(), openedAt: new Date(clock).toISOString(), wrongCodes: 0 }]);
    assert.deepEqual((await studio().ask("/links")).links, []);
    assert.deepEqual(await studio().ask("/end", { link: links[0].id }), {});
    assert.ok(await reader("/shared", { link: made.link }));
    await s.ask("/end", { link: links[0].id });
    assert.equal(await reader("/shared", { link: made.link }), undefined);
  });

  await t.test("proof of earnings says yes or no about settled invoices, and nothing else", async () => {
    const { privateEarnings, expireEarnings } = await import("../private-earnings.ts");
    const s = studio(), other = studio(), today = new Date(clock).toISOString().slice(0, 10);
    const day = (back: number) => new Date(clock - back * DAY).toISOString().slice(0, 10);
    for (const [amount, back] of [["12500000", 3], ["7500000", 2], ["50000000", 40]] as const) await s.invoice(amount, { paidAt: clock - back * DAY });
    await s.invoice("1000000", { state: "review" });
    await s.invoice("1000000", { forged: true });
    await other.invoice("9000000");
    const as = (merchant?: string) => {
      const cookies: Record<string, string> = {};
      const ask = { merchant: () => (merchant ? Promise.resolve(merchant) : Promise.reject(Object.assign(new Error("x"), { code: "signed_out" }))), limit: async () => {}, cookie: (k: string) => cookies[k], setCookie: (k: string, v: string) => void (cookies[k] = v) } as unknown as PrivateAsk;
      return (step: string, body: object = {}) => privateEarnings(step, body, ask) as Promise<any>;
    };
    const me = as(s.merchant), choice = (over: object = {}) => ({ person: "Priya Shah, landlord", name: "Studio Nine", from: day(10), to: today, atLeast: "20", until: new Date(clock + 10 * DAY).toISOString(), ...over });
    const { shown, look } = await me("/preview", choice());
    assert.deepEqual(shown, { person: "Priya Shah, landlord", name: "Studio Nine", until: choice().until, madeOn: today, proof: { from: day(10), to: today, atLeast: "20000000", enough: true } });
    assert.equal((await me("/preview", choice({ atLeast: "20.000001" }))).shown.proof.enough, false, "a closed, a forged and someone else's invoice don't count");
    assert.equal((await me("/preview", choice({ atLeast: "70", from: day(41) }))).shown.proof.enough, true);
    for (const [over, code] of [[{ from: today, to: day(1) }, "bad_dates"], [{ to: new Date(clock + DAY).toISOString().slice(0, 10) }, "bad_dates"], [{ from: day(366) }, "bad_dates"], [{ atLeast: "0" }, "bad_amount"], [{ atLeast: undefined }, "bad_amount"], [{ person: "" }, "bad_person"], [{ name: "" }, "bad_name"], [{ until: "" }, "bad_expiry"]] as const) await assert.rejects(me("/preview", choice(over)), refused(code));
    await assert.rejects(me("/share", choice({ atLeast: "1", look })), refused("changed"), "not without a look at this very proof");
    const made = await me("/share", { ...choice(), look }), landlord = as();
    assert.equal(await landlord("/shared", { link: made.link }), undefined);
    assert.equal(await landlord("/shared", { link: made.link, code: wrong(made.code) }), undefined);
    assert.deepEqual(await landlord("/shared", made), shown);
    assert.equal(await as()("/shared", made), undefined);
    assert.equal(await browser()("/shared", made), undefined, "it isn't a link to a withdrawal");
    for (const step of ["/preview", "/share", "/links", "/end"]) await assert.rejects(as()(step, choice()), { code: "signed_out" }, step);
    assert.equal(await me("/nope"), undefined);
    const stored = JSON.stringify(await raw("select * from private_earnings_links"));
    assert.doesNotMatch(stored, secrets);
    for (const known of [made.link, made.code, "20000000"]) assert.ok(!stored.includes(known), known);
    const { links } = await me("/links");
    assert.deepEqual(links.map(({ id: _, ...l }: any) => l), [{ person: "Priya Shah, landlord", until: choice().until, openedAt: new Date(clock).toISOString(), wrongCodes: 0, proof: shown.proof }]);
    assert.deepEqual((await as(other.merchant)("/links")).links, []);
    await as(other.merchant)("/end", { link: links[0].id });
    assert.deepEqual(await landlord("/shared", { link: made.link }), shown);
    await raw(`delete from private_invoices where id in (select invoice_id from private_attempts)`);
    assert.deepEqual(await landlord("/shared", { link: made.link }), shown, "the answer stays when the invoices are gone");
    await me("/end", { link: links[0].id });
    assert.equal(await landlord("/shared", { link: made.link }), undefined);
    await expireEarnings(clock);
    assert.deepEqual(await raw("select id from private_earnings_links"), []);
  });

  await t.test("the database shows no names, wallets, amounts or transactions, and refuses edited rows", async () => {
    const s = studio(), [a, w] = [await s.invoice(), await s.withdrawal()];
    await a.agree();
    const made = await s.share(w.id, [a.id]), reader = browser();
    await reader("/shared", made);
    for (const table of ["private_payouts", "private_origin_uses", "private_statements", "private_origin_links"]) {
      const stored = JSON.stringify(await raw(`select * from ${table}`));
      assert.doesNotMatch(stored, secrets, table);
      for (const known of [made.link, made.code, w.tx, a.depositTx, a.client.address]) assert.ok(!stored.toLowerCase().includes(known.toLowerCase()), `${table} ${known}`);
    }
    const [use] = await uses(a.id), other = await s.invoice(), unreadable = { message: "Private data can't be read" };
    for (const [edit, undo] of [
      [`update private_origin_uses set invoice_id = '${other.id}' where id = '${use.id}'`, `update private_origin_uses set invoice_id = '${a.id}' where id = '${use.id}'`],
      [`update private_origin_uses set turn = 7 where id = '${use.id}'`, `update private_origin_uses set turn = 1 where id = '${use.id}'`],
      [`update private_payouts set seen = 'confirmed' where id = '${w.id}'`, `update private_payouts set seen = 'notYet' where id = '${w.id}'`],
      [`update private_payouts set made_at = '2027-12-31T00:00:00.000Z' where id = '${w.id}'`, `update private_payouts set made_at = '${new Date(clock).toISOString()}' where id = '${w.id}'`],
    ]) {
      await raw(edit);
      await assert.rejects(reader("/shared", { link: made.link }), unreadable, edit);
      await raw(undo);
      assert.ok(await reader("/shared", { link: made.link }));
    }
  });
}

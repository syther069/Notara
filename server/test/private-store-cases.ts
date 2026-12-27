// The rules for private records, run against SQLite and Postgres by the two test files next to this one.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { TestContext } from "node:test";

export const KEY = Buffer.alloc(32, 7).toString("base64");
const HOUR = 3_600_000;
const T = Date.parse("2026-12-24T12:00:00.000Z");
const merchant = "merchant.example.near", payer = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const terms = { description: "CANARY logo design", amount: "10000000" };
const secrets = /CANARY|merchant\.example|5aAeb6053|0xdeposit|0xtx|10000000/i;

/** `raw` runs SQL straight on the database, to look at and tamper with what is really stored. */
export async function privateStoreCases(t: TestContext, raw: (sql: string) => Promise<any[]>) {
  process.env.NOTARA_DATA_KEY = KEY;
  const s = await import("../private-store.ts");
  const KEPT = s.PROVIDER_DATA_MS;
  const invoice = (over: object = {}) => s.createInvoice({ merchant, payer, terms, nonce: randomBytes(32), now: T, deleteAt: T + 1000 * HOUR, ...over });
  const waiting = { state: "awaiting", lastAt: 0, depositSeen: false, settledBy: null } as const;
  let n = 0;
  const attempt = (invoiceId: string, over: object = {}) =>
    s.openAttempt({ invoiceId, depositAddress: `0xDeposit${n++}`, quote: { amountIn: "CANARY-quote" }, standing: waiting, now: T, quoteUntil: T + KEPT, ...over });
  const paid = (tx: string) => ({ state: "settled", lastAt: T, depositSeen: true, settledBy: tx }) as const;

  await t.test("only the merchant and the named client can find an invoice", async () => {
    const id = await invoice();
    assert.match(id, /^cp_[\w-]{43}$/);
    assert.deepEqual(await s.readInvoice(id, { merchant }), { id, role: "merchant", createdAt: new Date(T).toISOString(), terms, state: "unpaid" });
    assert.equal((await s.readInvoice(id, { payer: payer.toLowerCase() }))?.role, "payer", "address case doesn't matter");
    const strangers: any[] = [{ merchant: "other.near" }, { payer: "0x1111111111111111111111111111111111111111" }, { merchant: payer }, { payer: merchant }, { merchant: "" }, {}];
    for (const who of strangers) assert.equal(await s.readInvoice(id, who), undefined, JSON.stringify(who));
    for (const bad of ["cp_" + "A".repeat(43), "INV-0001", "", "%", id + " "]) assert.equal(await s.readInvoice(bad, { merchant }), undefined);

    const other = await invoice({ merchant: "other.near" });
    assert.deepEqual((await s.listInvoices({ merchant: "other.near" })).map((i: any) => i.id), [other]);
    assert.deepEqual((await s.listInvoices({ payer })).length, 2);
    assert.deepEqual(await s.listInvoices({ merchant: "nobody.near" }), []);
  });

  await t.test("sending the same signature twice makes one invoice", async () => {
    const nonce = Buffer.alloc(32, 9);
    const ids = await Promise.all([invoice({ nonce }), invoice({ nonce })]);
    assert.equal(ids[0], ids[1]);
    assert.notEqual(await invoice({ nonce, merchant: "other-two.near" }), ids[0], "the nonce is the merchant's own");
  });

  await t.test("a sign-in works once, ends for good and keeps its contents unreadable", async () => {
    const until = T + 300_000;
    const token = s.sealChallenge("client", { secret: "CANARY" }, until);
    assert.match(token, /^[\w-]{43,}$/);
    assert.equal(s.openChallenge("client", token, T).secret, "CANARY");
    for (const nothing of [s.openChallenge("merchant", token, T), s.openChallenge("client", token, until), s.openChallenge("client", token.slice(0, -2) + "AA", T), s.openChallenge("client", "A".repeat(43), T)]) assert.equal(nothing, undefined);

    const claims = await Promise.all([1, 2, 3].map(() => s.claimChallenge("client", token, until, T)));
    assert.deepEqual(claims.sort(), [false, false, true]);
    const starts = await Promise.all([1, 2].map(() => s.startSession("client", token, { n: 0, secret: "CANARY" }, T + HOUR)));
    assert.equal(starts.filter(Boolean).length, 1);
    const id = starts.find(Boolean)!;
    assert.deepEqual(await s.readSession("client", id, T), { n: 0, secret: "CANARY" });
    assert.equal(await s.readSession("merchant", id, T), undefined, "a client's id is nothing to the merchant's door");
    assert.equal(await s.readSession("client", token, T), undefined, "the challenge is not a session");
    assert.equal(await s.readSession("client", id, T + HOUR), undefined, "it ends on time");

    await Promise.all([1, 2, 3, 4].map(() => s.changeSession<{ n: number }>("client", id, T, (v) => ({ ...v, n: v.n + 1 }))));
    assert.equal((await s.readSession<{ n: number }>("client", id, T))!.n, 4, "no change is lost");
    const stored = JSON.stringify(await raw("select * from private_sessions"));
    assert.doesNotMatch(stored, secrets);
    for (const known of [id, token]) assert.ok(!stored.includes(known), "a copy of the database can't be used to sign in");

    await s.endSession("merchant", id);
    assert.ok(await s.readSession("client", id, T), "the other door can't end it");
    await s.endSession("client", token);
    assert.equal(await s.readSession("client", id, T), undefined, "the old cookie ends it too");
    assert.equal(await s.changeSession("client", id, T, (v) => v), undefined);
    assert.equal(await s.claimChallenge("client", token, until, T), false, "nor can the signature be used again");
    assert.deepEqual((await raw("select id, sealed from private_sessions where state = 'ended'")).map((r) => [r.id, r.sealed]), [[null, null]]);

    const early = s.sealChallenge("merchant", {}, until);
    await s.claimChallenge("merchant", early, until, T);
    await s.endSession("merchant", early);
    assert.equal(await s.startSession("merchant", early, {}, T + HOUR), undefined, "signing out cancels a sign-in still being checked");
    await s.expire(T + 2 * HOUR);
    assert.deepEqual(await raw("select * from private_sessions"), []);
  });

  await t.test("an invoice has one open attempt, and a new one only after a refund or failure", async () => {
    const id = await invoice();
    const both = await Promise.all([attempt(id), attempt(id)]);
    assert.equal(both.filter(Boolean).length, 1);
    const first = both.find(Boolean)!;
    assert.equal(await s.saveStanding(first, 0, { ...waiting, state: "refunded" }), "saved");
    const second = await attempt(id);
    assert.ok(second);
    const current = await s.currentAttempt(id, T);
    assert.deepEqual([current?.id, current?.invoiceId, current?.version, current?.standing, current?.quote], [second, id, 0, waiting, { amountIn: "CANARY-quote" }], "the ended one is not it");
    assert.equal(await s.saveStanding(second!, 0, paid("0xtx-one")), "saved");
    assert.equal(await attempt(id), undefined, "a paid invoice takes no new attempt");
    assert.equal(await s.saveStanding(first, 1, { ...waiting, state: "processing" }), "conflict", "an ended attempt can't reopen next to a paid one");
    assert.equal((await s.readInvoice(id, { merchant }))?.state, "settled");
    assert.equal((await s.currentAttempt(id, T))?.standing.state, "settled");
    assert.equal(await s.currentAttempt(await invoice(), T), undefined);
    await assert.rejects(attempt("cp_" + "A".repeat(43)), "an attempt needs an invoice");
  });

  await t.test("one deposit can't pay two invoices", async () => {
    const [a, b] = [await attempt(await invoice()), await attempt(await invoice())] as string[];
    const results = await Promise.all([s.saveStanding(a, 0, paid("0xtx-shared")), s.saveStanding(b, 0, paid("0xTX-shared"))]);
    assert.deepEqual(results.sort(), ["conflict", "saved"]);
    assert.equal(await attempt(await invoice(), { depositAddress: "0xDepositSame" }).then(Boolean), true);
    assert.equal(await attempt(await invoice(), { depositAddress: "0xdepositsame" }), undefined, "nor can two attempts share a deposit address");
    assert.ok(await attempt(await invoice(), { depositAddress: "0xDepositSame", depositMemo: "7" }), "unless the memo differs");
  });

  await t.test("a decision based on old news is not saved, and a paid attempt stays paid", async () => {
    const id = (await attempt(await invoice()))!;
    const both = await Promise.all([s.saveStanding(id, 0, { ...waiting, state: "processing" }), s.saveStanding(id, 0, { ...waiting, state: "unclear" })]);
    assert.deepEqual(both.sort(), ["conflict", "saved"]);
    assert.equal(await s.saveStanding(id, 1, paid("0xtx-two")), "saved");
    assert.equal(await s.saveStanding(id, 1, paid("0xtx-two")), "conflict", "a replay settles nothing");
    for (const next of [{ ...waiting, state: "failed" }, paid("0xtx-three")] as const) assert.equal(await s.saveStanding(id, 2, next), "conflict");
    assert.equal(await s.saveStanding(id, 2, { ...paid("0xtx-two"), lastAt: T + 5 }), "saved", "later news about the same payment is fine");
    const fresh = (await attempt(await invoice()))!;
    for (const wrong of [{ ...paid("x"), settledBy: null }, { ...waiting, settledBy: "x" }, { ...waiting, state: "paid" }] as any[]) await assert.rejects(s.saveStanding(fresh, 0, wrong), JSON.stringify(wrong));
    assert.deepEqual((await s.readAttempt(id, T))?.standing, { ...paid("0xtx-two"), lastAt: T + 5 });
  });

  await t.test("provider data is gone within 24 hours, and expired invoices are deleted unless money is in doubt", async () => {
    const day = KEPT;
    assert.ok(day + 1.25 * HOUR <= 24 * HOUR, "even when the hourly cleanup is as late as it can be");
    await assert.rejects(attempt(await invoice(), { quoteUntil: T + day + 1 }), "nobody can ask for longer");
    const make = async (standing: any) => {
      const inv = await invoice({ deleteAt: T + 48 * HOUR });
      const id = (await attempt(inv))!;
      if (standing) assert.equal(await s.saveStanding(id, 0, standing), "saved");
      return { inv, id };
    };
    const quiet = await make(null), done = await make(paid("0xtx-kept")), doubt = await make({ ...waiting, state: "review", depositSeen: true });
    assert.deepEqual((await s.readAttempt(quiet.id, T + day - 1))?.quote, { amountIn: "CANARY-quote" });
    assert.equal((await s.readAttempt(quiet.id, T + day))?.quote, null, "refused on time even if cleanup is late");
    await s.expire(T + day - 1);
    assert.equal((await raw(`select id from private_attempts where quote is null`)).length, 0);
    await s.expire(T + day);
    assert.equal((await raw(`select id from private_attempts where quote is not null`)).length, 0);
    assert.deepEqual((await s.readAttempt(done.id, T))?.standing, paid("0xtx-kept"), "our own record stays");
    await s.expire(T + 48 * HOUR);
    assert.equal(await s.readInvoice(quiet.inv, { merchant }), undefined);
    assert.equal(await s.readAttempt(quiet.id, T), undefined);
    assert.equal((await s.readInvoice(done.inv, { merchant }))?.state, "settled", "a paid one stays longer");
    assert.equal((await s.readInvoice(doubt.inv, { merchant }))?.state, "review");
  });

  await t.test("a paid invoice is kept for one year after it was paid, and later news doesn't move that date", async () => {
    const year = 365 * 24 * HOUR;
    const inv = await invoice({ deleteAt: T + HOUR });
    const id = (await attempt(inv))!;
    assert.equal(await s.saveStanding(id, 0, { ...waiting, state: "processing", depositSeen: true }, T), "saved");
    assert.equal((await raw(`select paid_at from private_attempts where id = '${id}'`))[0].paid_at, null, "not paid yet");
    assert.equal(await s.saveStanding(id, 1, paid("0xtx-year"), T + HOUR), "saved");
    assert.equal(await s.saveStanding(id, 2, { ...paid("0xtx-year"), lastAt: T + 9 * HOUR }, T + 9 * HOUR), "saved");
    await s.expire(T + HOUR + year - 1);
    assert.equal((await s.readInvoice(inv, { merchant }))?.state, "settled");
    await s.expire(T + HOUR + year);
    assert.equal(await s.readInvoice(inv, { merchant }), undefined);
    const long = await invoice({ deleteAt: T + 2 * year });
    assert.equal(await s.saveStanding((await attempt(long))!, 0, paid("0xtx-long"), T), "saved");
    await s.expire(T + year + HOUR);
    assert.equal((await s.readInvoice(long, { merchant }))?.state, "settled", "never earlier than an unpaid one");
  });

  await t.test("what the merchant said ends a payment, is shown to both sides and decides how long it is kept", async () => {
    const year = 365 * 24 * HOUR;
    const make = async (standing: any, over: object = {}) => {
      const inv = await invoice({ deleteAt: T + 48 * HOUR, ...over });
      const id = (await attempt(inv))!;
      if (standing) assert.equal(await s.saveStanding(id, 0, standing, T), "saved");
      return { inv, id };
    };
    const flags = async (inv: string, now: number) => {
      const [a, b] = await Promise.all([s.readInvoice(inv, { merchant }, now), s.readInvoice(inv, { payer }, now)]);
      const pick = (i: any) => ({ state: i?.state, closed: i?.closed, needsMerchant: i?.needsMerchant, last: i?.earlier?.last });
      assert.deepEqual(pick(a), pick(b));
      return pick(a);
    };
    const none = { closed: undefined, needsMerchant: undefined, last: undefined };
    const held = await make({ ...waiting, state: "review", depositSeen: true });
    assert.deepEqual(await flags(held.inv, T), { ...none, state: "review", needsMerchant: true });
    for (const state of ["awaiting", "incomplete", "processing", "unclear"] as const) {
      const { inv } = await make(state === "awaiting" ? null : { ...waiting, state });
      assert.deepEqual(await flags(inv, T + KEPT - 1), { ...none, state }, "still checked by itself");
      assert.deepEqual(await flags(inv, T + KEPT), { ...none, state, needsMerchant: true }, "nobody can ask about it any more");
    }
    assert.deepEqual(await flags((await make(paid("0xtx-said"))).inv, T + KEPT), { ...none, state: "settled" });
    assert.deepEqual(await flags(await invoice(), T + KEPT), { ...none, state: "unpaid" });

    assert.equal(await s.saveStanding(held.id, 1, { ...waiting, state: "review", depositSeen: true, said: "received" }, T + HOUR), "saved");
    assert.deepEqual(await flags(held.inv, T + KEPT), { ...none, state: "review", closed: true });
    assert.equal(await attempt(held.inv), undefined, "it can't be paid again");
    await s.expire(T + HOUR + year - 1);
    assert.equal((await flags(held.inv, T)).closed, true, "kept as long as a paid one");
    await s.expire(T + HOUR + year);
    assert.equal(await s.readInvoice(held.inv, { merchant }), undefined);

    const back = await make({ ...waiting, state: "review", depositSeen: true });
    assert.equal(await s.saveStanding(back.id, 1, { ...waiting, state: "failed", depositSeen: true, said: "returned" }, T), "saved");
    assert.deepEqual(await flags(back.inv, T), { ...none, state: "unpaid", last: "cleared" });
    assert.ok(await attempt(back.inv), "it can be paid again");
    const over = await make({ ...waiting, state: "failed", depositSeen: true, said: "returned" });
    await s.expire(T + 48 * HOUR);
    assert.equal(await s.readInvoice(over.inv, { merchant }), undefined, "no money is in doubt any more");
  });

  await t.test("a cancelled invoice takes no payment, and a cancel and a payment at the same moment have one winner", async () => {
    const cancelled = { ...waiting, state: "review", said: "cancelled" } as const;
    const cancel = (id: string) => s.saveCancelled(id, cancelled, T);
    const id = await invoice();
    assert.equal(await cancel(id), true);
    assert.equal(await cancel(id), false, "once");
    assert.equal(await attempt(id), undefined, "no payment can be opened any more");
    for (const who of [{ merchant }, { payer }]) {
      const i = await s.readInvoice(id, who, T + KEPT);
      assert.deepEqual([i?.state, i?.closed, i?.needsMerchant, i?.earlier], ["cancelled", undefined, undefined, undefined]);
    }
    assert.deepEqual([(await s.currentAttempt(id, T))?.standing, (await s.currentAttempt(id, T))?.quote], [cancelled, null]);
    assert.deepEqual(await s.pendingAttempts(T, { invoice: id }), []);

    const wins = { cancel: 0, pay: 0 };
    await Promise.all(Array.from({ length: 24 }, async (_, k) => {
      const inv = await invoice();
      const [c, a] = k % 2 ? await Promise.all([cancel(inv), attempt(inv)]) : (await Promise.all([attempt(inv), cancel(inv)])).reverse();
      assert.notEqual(!!c, !!a, "exactly one of them");
      wins[c ? "cancel" : "pay"]++;
      assert.equal((await s.readInvoice(inv, { payer }))?.state, c ? "cancelled" : "awaiting");
    }));
    assert.ok(wins.cancel && wins.pay, JSON.stringify(wins));

    const again = await invoice();
    assert.equal(await s.saveStanding((await attempt(again))!, 0, { ...waiting, state: "refunded" }), "saved");
    assert.equal(await cancel(again), true, "a payment that ended doesn't stop it");
    assert.deepEqual([(await s.readInvoice(again, { merchant }))?.state, (await s.readInvoice(again, { merchant }))?.earlier], ["cancelled", { count: 1, last: "refunded" }]);
    await assert.rejects(cancel("cp_" + "A".repeat(43)), "an invoice that doesn't exist");

    // In one list, each invoice has only its own history.
    const busy = { merchant: "busy.near" };
    const [quiet, tried, open] = [await invoice(busy), await invoice(busy), await invoice(busy)];
    assert.equal(await s.saveStanding((await attempt(tried))!, 0, { ...waiting, state: "refunded" }), "saved");
    assert.ok(await attempt(open));
    const listed = Object.fromEntries((await s.listInvoices(busy)).map((i: any) => [i.id, [i.state, i.earlier?.last]]));
    assert.deepEqual(listed, { [quiet]: ["unpaid", undefined], [tried]: ["unpaid", "refunded"], [open]: ["awaiting", undefined] });
  });

  await t.test("a cancelled invoice is deleted on the day it would have been", async () => {
    const id = await invoice({ deleteAt: T + 48 * HOUR });
    assert.equal(await s.saveCancelled(id, { ...waiting, state: "review", said: "cancelled" }, T), true);
    await s.expire(T + 48 * HOUR - 1);
    assert.equal((await s.readInvoice(id, { merchant }))?.state, "cancelled");
    await s.expire(T + 48 * HOUR);
    assert.equal(await s.readInvoice(id, { merchant }), undefined);
    assert.equal((await raw(`select id from private_attempts where invoice_id = '${id}'`)).length, 0);
  });

  await t.test("payments in progress are found by invoice, by merchant or all together, while they can still be checked", async () => {
    const mine = { merchant: "pending.near" };
    const states = ["awaiting", "incomplete", "processing", "unclear", "review", "refunded", "failed"] as const;
    const made: Record<string, { inv: string; id: string }> = {};
    for (const state of states) {
      const inv = await invoice(mine);
      const id = (await attempt(inv))!;
      if (state !== "awaiting") assert.equal(await s.saveStanding(id, 0, { ...waiting, state, depositSeen: true }), "saved");
      made[state] = { inv, id };
    }
    const done = await invoice(mine);
    assert.equal(await s.saveStanding((await attempt(done))!, 0, paid("0xtx-pending")), "saved");
    const ids = async (which: object, now = T) => (await s.pendingAttempts(now, which)).map((a: any) => a.id).sort();
    const open = [made.awaiting, made.incomplete, made.processing, made.unclear].map((m) => m.id).sort();
    assert.deepEqual(await ids(mine), open);
    assert.deepEqual(await ids({ merchant: "other.near" }), []);
    assert.deepEqual(await ids({ invoice: made.processing.inv }), [made.processing.id]);
    for (const { inv } of [made.review, made.refunded, { inv: done }]) assert.deepEqual(await ids({ invoice: inv }), []);
    const all = await ids({});
    assert.ok(open.every((id) => all.includes(id)));
    assert.deepEqual((await s.pendingAttempts(T, mine))[0].quote, { amountIn: "CANARY-quote" });
    assert.deepEqual(await ids(mine, T + KEPT), [], "not after the provider's data is due");
    // One row that can't be read must not keep every other payment from being checked.
    const [{ quote }] = await raw(`select quote from private_attempts where id = '${made.unclear.id}'`);
    await raw(`update private_attempts set quote = 'CANARY-broken' where id = '${made.unclear.id}'`);
    const log = t.mock.method(console, "error", () => {});
    assert.deepEqual(await ids(mine), open.filter((id) => id !== made.unclear.id));
    assert.deepEqual(log.mock.calls.map((c) => c.arguments), [["A private payment can't be read"]]);
    log.mock.restore();
    await raw(`update private_attempts set quote = '${quote}' where id = '${made.unclear.id}'`);
  });

  await t.test("requests are counted for ten minutes, per action and caller, without naming anyone", async () => {
    const start = Math.floor(T / 600_000) * 600_000;
    const many = await Promise.all(Array.from({ length: 5 }, () => s.countUse("quote", "203.0.113.9", start)));
    assert.deepEqual(many.sort(), [1, 2, 3, 4, 5], "requests at the same moment each count");
    assert.equal(await s.countUse("quote", "203.0.113.10", start), 1);
    assert.equal(await s.countUse("signIn", "203.0.113.9", start), 1);
    assert.equal(await s.countUse("quote", "203.0.113.9", start + 599_999), 6);
    assert.doesNotMatch(JSON.stringify(await raw("select * from private_counts")), /203\.0\.113/);
    assert.equal(await s.countUse("quote", "203.0.113.9", start + 600_000), 1, "then it starts again");
    assert.equal((await raw("select id from private_counts")).length, 1, "and the old counts are gone");
    await s.expire(start + 1_200_000);
    assert.deepEqual(await raw("select id from private_counts"), []);
  });

  await t.test("a merchant's passed withdrawal test is remembered for 90 days, for the key that passed it", async () => {
    const day = 24 * HOUR;
    assert.equal(await s.testedKey(merchant, T), undefined);
    await s.saveTested(merchant, "ed25519:CANARY-one", T);
    await s.saveTested(merchant, "ed25519:CANARY-two", T + day);
    assert.equal(await s.testedKey(merchant, T + day), "ed25519:CANARY-two", "the newest test counts");
    assert.equal(await s.testedKey("other.near", T), undefined);
    const stored = await raw("select * from private_tested");
    assert.equal(stored.length, 1);
    assert.doesNotMatch(JSON.stringify(stored), secrets);
    assert.ok(await s.testedKey(merchant, T + 91 * day - 1));
    assert.equal(await s.testedKey(merchant, T + 91 * day), undefined);
    await s.expire(T + 91 * day);
    assert.deepEqual(await raw("select * from private_tested"), []);
  });

  await t.test("the database holds no readable names, amounts or references, and refuses edited or swapped rows", async () => {
    const id = await invoice(), other = await invoice({ merchant: "thief.near" });
    const at = (await attempt(id))!;
    await s.saveStanding(at, 0, paid("0xtx-secret"));
    const rows = JSON.stringify([await raw("select * from private_invoices"), await raw("select * from private_attempts")]);
    assert.ok(rows.length > 1000);
    assert.doesNotMatch(rows, secrets);

    const both = await invoice({ merchant: "same.near", payer: "same.near" });
    const [hashes] = await raw(`select merchant, payer from private_invoices where id = '${both}'`);
    assert.notEqual(hashes.merchant, hashes.payer, "the same name in two roles can't be linked");

    const [mine] = await raw(`select merchant, sealed from private_invoices where id = '${id}'`);
    const [theirs] = await raw(`select merchant, sealed from private_invoices where id = '${other}'`);
    await raw(`update private_invoices set merchant = '${theirs.merchant}' where id = '${id}'`);
    await assert.rejects(s.readInvoice(id, { merchant: "thief.near" }), { message: "Private data can't be read" });
    await raw(`update private_invoices set merchant = '${mine.merchant}', sealed = '${theirs.sealed}' where id = '${id}'`);
    await assert.rejects(s.readInvoice(id, { merchant }), { message: "Private data can't be read" });
    await raw(`update private_invoices set sealed = '${mine.sealed}' where id = '${id}'`);
    assert.ok(await s.readInvoice(id, { merchant }));

    process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 8).toString("base64");
    assert.equal(await s.readInvoice(id, { merchant }), undefined, "another key finds nothing");
    for (const bad of [undefined, "", "short", Buffer.alloc(31).toString("base64"), "x".repeat(44)]) {
      if (bad === undefined) delete process.env.NOTARA_DATA_KEY;
      else process.env.NOTARA_DATA_KEY = bad;
      assert.equal(s.storeReady(), false);
      for (const use of [() => s.readInvoice(id, { merchant }), () => s.expire(T)]) await assert.rejects(use, { message: "Private storage isn't set up" });
    }
    process.env.NOTARA_DATA_KEY = KEY;
    assert.ok(await s.readInvoice(id, { merchant }));
  });

  await t.test("tables in another file are made on first use, after the ones they refer to", async () => {
    const next: typeof s = await import(`../private-store.ts?${"more"}`);
    const sql = next.moreTables(["create table if not exists probe (id text primary key, invoice_id text not null references private_invoices (id) on delete cascade)"]);
    const id = await invoice();
    await Promise.all([sql("insert into probe (id, invoice_id) values ($1, $2)", ["a", id]), sql("select 1 as ok")]);
    assert.deepEqual((await sql("select invoice_id from probe")).map((r) => r.invoice_id), [id]);
    const key = process.env.NOTARA_DATA_KEY;
    delete process.env.NOTARA_DATA_KEY;
    await assert.rejects(sql("select 1 as ok"), { message: "Private storage isn't set up" });
    process.env.NOTARA_DATA_KEY = key;
    await raw("drop table probe");
  });

  await t.test("a database made before paid dates and cancelling gets both on first use, and loses nothing", async () => {
    const id = await invoice();
    const at = (await attempt(id))!;
    for (const column of ["paid_at", "cancelled_at"]) await raw(`alter table private_attempts drop column ${column}`);
    // A second copy of the file stands in for the next start of the server.
    const next: typeof s = await import(`../private-store.ts?${"next"}`);
    assert.equal((await next.readInvoice(id, { merchant }))?.state, "awaiting");
    assert.equal(await next.saveStanding(at, 0, paid("0xtx-old"), T), "saved");
    assert.equal((await raw(`select paid_at from private_attempts where id = '${at}'`))[0].paid_at, new Date(T).toISOString());
    assert.equal(await next.saveCancelled(await invoice(), { ...waiting, state: "review", said: "cancelled" }, T), true);
  });
}

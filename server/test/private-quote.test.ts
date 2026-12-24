import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { erc20TransferData } from "../../web/src/lib/evm.ts";
import { quoteHash, verifyQuoteSignature, type QuoteResponse } from "@defuse-protocol/one-click-sdk-typescript";
import { KeyPair, baseEncode } from "near-api-js";
import { sign } from "near-sign-verify";

// The real rules, storage and risk check. The chain, the indexer and the provider are faked at fetch. No network, no real key.
delete process.env.DATABASE_URL;
delete process.env.PASSPORT_NO_CACHE;
process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
const dir = (process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-quote-")));
const { check } = await import("../../passport/src/check.ts");
const { BSC_USDT, NEAR_USDC } = await import("../oneclick.ts");
const { createPrivateInvoice, privateTerms, privateTermsMessage } = await import("../private-invoice.ts");
const { payPrivateInvoice, quotePrivateInvoice } = await import("../private-quote.ts");
const { currentAttempt, openAttempt, readInvoice, saveStanding, saveTested } = await import("../private-store.ts");
const { rows } = await import("../db.ts");

const provider = KeyPair.fromRandom("ed25519");
const opts = { partnerKey: "SYNTHETIC-PARTNER-KEY", managerKey: provider.getPublicKey().toString() };
const payer = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
let made = 0;
const switches = { NOTARA_CONFIDENTIAL: "1", NOTARA_PAUSE_DEPOSITS: "0", NOTARA_REAL_PAYMENTS: "1" };
Object.assign(process.env, switches);

let addresses = 0;
/** A merchant with one signed invoice. Each test changes one thing about the world. */
async function world(t: TestContext, o: { amount?: string; tested?: boolean } = {}) {
  const merchant = `merchant${++made}.example.near`;
  const key = KeyPair.fromRandom("ed25519");
  const w = { genuine: true, sent: [] as any[], asked: [] as string[], ownsKey: true, registered: true, contract: false, down: "", amountIn: "10109643000000000000", merchant, key,
    /** Changes to what the provider signs, and to its reply after signing. */
    live: {} as Record<string, unknown>, tamper: (_reply: any) => {}, before: async () => {},
    /** What the provider says about money at an address, and who asked. */
    status: "PENDING_DEPOSIT", checked: [] as any[], says: undefined as undefined | ((address: string) => unknown) };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("/v0/status")) {
      const depositAddress = new URL(url).searchParams.get("depositAddress")!;
      w.checked.push({ depositAddress, method: init.method ?? "GET", key: new Headers(init.headers).get("x-api-key") });
      const said = await w.says?.(depositAddress);
      if (said instanceof Response) return said;
      return Response.json(said ?? { status: w.status, updatedAt: new Date().toISOString(), quoteResponse: { quote: { depositAddress } }, swapDetails: {} });
    }
    const body = JSON.parse(String(init.body));
    if (url.includes("1click")) {
      w.sent.push({ url, body, key: new Headers(init.headers).get("x-api-key") });
      await w.before();
      const address = body.dry ? {} : { depositAddress: `0x${String(++addresses).padStart(40, "a")}`, deadline: body.deadline, timeWhenInactive: new Date(Date.now() + 86_400_000).toISOString(), ...w.live };
      const reply = {
        correlationId: "synthetic", timestamp: new Date().toISOString(), signature: "", quoteRequest: { ...body },
        quote: { amountIn: w.amountIn, amountInFormatted: "10.1", amountInUsd: "10.1", minAmountIn: w.amountIn, amountOut: body.amount, amountOutFormatted: "10", amountOutUsd: "10", minAmountOut: body.amount, timeEstimate: 60, ...address },
      } as unknown as QuoteResponse;
      const answer = { ...reply, signature: "ed25519:" + baseEncode(provider.sign(new TextEncoder().encode(quoteHash(reply))).signature) };
      w.tamper(answer);
      if (w.genuine) assert.equal(verifyQuoteSignature(answer, opts.managerKey), true, "the SDK alone accepts this reply");
      return Response.json(answer);
    }
    const p = body.params;
    const what = p?.method_name ?? p?.request_type ?? "indexer";
    w.asked.push(what);
    if (w.down === what) return new Response("", { status: 503 });
    if (what === "indexer") return Response.json({ account_txs: [{ transaction_hash: "h", tx_block_timestamp: "1700000000000000000" }], txs_count: 50 });
    if (what === "view_access_key") return Response.json(w.ownsKey ? { result: { permission: "FullAccess" } } : { error: { cause: { name: "UNKNOWN_ACCESS_KEY" }, message: "access key does not exist" } });
    if (what === "view_account") return Response.json({ result: { amount: "1", locked: "0", code_hash: w.contract ? "HASH" : "11111111111111111111111111111111", storage_usage: 1, block_height: 1 } });
    const value = what === "has_public_key" ? w.registered : null;
    return Response.json({ result: { result: [...Buffer.from(JSON.stringify(value))] } });
  });
  const terms = privateTerms({ payer, amount: o.amount ?? "10", description: "CANARY" }, merchant);
  const id = await createPrivateInvoice(terms, await sign(privateTermsMessage(terms), { signer: key.toString() as any, accountId: merchant, recipient: "notara" }));
  if (o.tested !== false) await saveTested(merchant, key.getPublicKey().toString(), Date.now());
  w.asked.length = 0;
  const invoice = async () => (await readInvoice(id, { payer }))!;
  return Object.assign(w, { id, invoice, quote: async (who = payer.toLowerCase()) => quotePrivateInvoice(await invoice(), who, opts),
    pay: async (who = payer.toLowerCase()) => payPrivateInvoice(await invoice(), who, opts), attempts: () => rows("select * from private_attempts where invoice_id = $1", [id]) });
}

test("a signed invoice from a tested merchant gets an exact quote, with every warning shown", async (t) => {
  const w = await world(t);
  const q = await w.quote();
  const { deadline } = q;
  const minutes = (Date.parse(deadline) - Date.now()) / 60_000;
  assert.ok(minutes > 29 && minutes <= 30, deadline);
  assert.deepEqual({ ...q, warnings: undefined }, { simulated: true, amountIn: "10109643000000000000", minAmountIn: "10109643000000000000", amountOut: "10000000", deadline, warnings: undefined });
  assert.deepEqual(w.sent, [{
    url: "https://1click.chaindefuser.com/v0/quote", key: opts.partnerKey,
    body: {
      dry: true, swapType: "EXACT_OUTPUT", slippageTolerance: 100, originAsset: BSC_USDT.assetId, depositType: "ORIGIN_CHAIN", destinationAsset: NEAR_USDC.assetId,
      amount: "10000000", refundTo: payer, refundType: "ORIGIN_CHAIN", recipient: w.merchant, recipientType: "CONFIDENTIAL_INTENTS", deadline, confidentiality: "basic",
    },
  }]);
  // Mainnet has no report registry, and a BNB Smart Chain wallet has no NEAR history. Both are said, not skipped.
  assert.equal(q.warnings.length, 2);
  assert.match(q.warnings[0], /^Notara couldn't check shared reports/);
  assert.match(q.warnings[1], /^Notara can't tell whether you have paid this business before/);
  assert.doesNotMatch(JSON.stringify(q), /CANARY|PARTNER|https?:/);
});

test("risk limits from the policy still apply", async (t) => {
  const small = await (await world(t, { amount: "5" })).quote().catch((e) => e);
  assert.equal(small.code, "too_expensive", "the fake price is for 10 USDC, far more than this invoice");
  const w = await world(t, { amount: "25.01" });
  w.amountIn = "25300000000000000000";
  assert.match((await w.quote()).warnings.join("\n"), /25\.01 USDC is above the human-approval threshold of 25 USDC/);
});

test("the private check doesn't warn about public token storage or write the merchant's name to a file", async (t) => {
  const w = await world(t);
  w.contract = true;
  const { warnings } = await w.quote();
  assert.ok(!w.asked.includes("storage_balance_of"));
  assert.doesNotMatch(warnings.join("\n"), /regist/i);
  assert.equal(existsSync(join(dir, "code-hashes.json")), false);
  // Control: the public check still does both.
  const { report } = await check({ network: "mainnet", recipient: w.merchant, amount: "10000000", asset: NEAR_USDC.contractAddress });
  assert.match(JSON.stringify(report.reasons), /RECIPIENT_NOT_REGISTERED_FOR_TOKEN/);
  assert.equal(existsSync(join(dir, "code-hashes.json")), true);
});

test("nothing is asked of the provider unless every rule passes", async (t) => {
  const refused = async (code: string, change: (w: Awaited<ReturnType<typeof world>>) => unknown, o = {}, who?: string) => {
    const w = await world(t, o);
    await change(w);
    await assert.rejects(w.quote(who), (e: any) => {
      assert.equal(e.code, code, e.message);
      assert.doesNotMatch(e.message, /CANARY|example\.near|0x/);
      return true;
    });
    assert.deepEqual(w.sent, [], code);
  };
  await refused("not_ready", () => {}, { tested: false });
  await refused("not_ready", (w) => (w.registered = false));
  await refused("bad_signature", (w) => (w.ownsKey = false));
  await refused("not_allowed", () => {}, {}, "0x1111111111111111111111111111111111111111");
  // Not knowing is not the same as a bad key.
  await refused("unavailable", (w) => (w.down = "view_access_key"));
  await refused("unavailable", (w) => (w.down = "has_public_key"));
  await refused("already_open", async (w) => {
    const standing = { state: "awaiting", lastAt: 0, depositSeen: false, settledBy: null } as const;
    assert.ok(await openAttempt({ invoiceId: w.id, depositAddress: "0xDeposit", quote: {}, standing, quoteUntil: Date.now() + 1000 }));
  });
});

test("changed or unsigned stored terms are refused", async (t) => {
  const w = await world(t);
  const i = await w.invoice();
  const terms = i.terms as Record<string, unknown>;
  const later = new Date(Date.parse(String(terms.expires)) + 1000).toISOString();
  const thief = await sign(privateTermsMessage(i.terms as any), { signer: KeyPair.fromRandom("ed25519").toString() as any, accountId: "thief.example.near", recipient: "notara" });
  for (const change of [{ token: thief }, { amount: "9000000" }, { merchant: "other.example.near" }, { expires: later }, { description: "x" }, { token: undefined }, { token: "x" }])
    await assert.rejects(quotePrivateInvoice({ ...i, terms: { ...terms, ...change } }, payer, opts), { code: "bad_signature" }, JSON.stringify(change));
  await assert.rejects(quotePrivateInvoice({ ...i, terms: { description: "CANARY" } }, payer, opts), { code: "bad_signature" });
  assert.deepEqual(w.sent, []);
});

test("a price above the invoice's cap is refused", async (t) => {
  const w = await world(t);
  w.amountIn = "10700000000000000001";
  await assert.rejects(w.quote(), { code: "too_expensive" });
  w.amountIn = "10700000000000000000";
  assert.equal((await w.quote()).amountIn, w.amountIn);
});

test("paying opens one real quote, saves it first and shows exactly what was saved", async (t) => {
  const w = await world(t);
  const p = await w.pay();
  const saved = (await currentAttempt(w.id, Date.now()))!;
  const { reply } = saved.quote as any;
  assert.deepEqual(w.sent.map((s) => [s.body.dry, s.key]), [[false, opts.partnerKey]]);
  const deadline = Date.parse(w.sent[0].body.deadline);
  assert.deepEqual({ ...p, warnings: p.warnings.length }, {
    resumed: false, transaction: { from: payer, to: BSC_USDT.contractAddress, value: "0x0", data: erc20TransferData(reply.quote.depositAddress, "10109643000000000000"), chainId: "0x38" },
    depositAddress: reply.quote.depositAddress, amountIn: "10109643000000000000", minAmountIn: "10109643000000000000",
    amountOut: "10000000", refundFee: null, payBy: new Date(deadline - 5 * 60_000).toISOString(), warnings: 2,
  });
  assert.equal(verifyQuoteSignature(reply, opts.managerKey), true, "the whole signed quote is kept, for a dispute");
  assert.deepEqual(saved.standing, { state: "awaiting", lastAt: 0, depositSeen: false, settledBy: null });
  // Everything the settlement rules need later, even for a deposit that arrives after the time to pay.
  assert.deepEqual((saved.quote as any).pay.attempt, { depositAddress: reply.quote.depositAddress, depositMemo: null, merchant: w.merchant, payer, amountOut: "10000000", deadline });
  assert.ok((await currentAttempt(w.id, deadline + 3_600_000))?.quote);
  assert.doesNotMatch(JSON.stringify(await w.attempts()), new RegExp(`${reply.quote.depositAddress}|${w.merchant}|10109643`, "i"));
  assert.equal(w.checked.length, 0, "nobody has seen a new address, so there is nothing to check");
  // A reload shows the same thing, once the provider says no money has arrived.
  w.asked.length = 0;
  assert.deepEqual(await w.pay(), { ...p, resumed: true });
  assert.deepEqual([w.sent.length, w.asked.length, (await w.attempts()).length], [1, 0, 1]);
  assert.deepEqual(w.checked, [{ depositAddress: reply.quote.depositAddress, method: "GET", key: opts.partnerKey }]);
  await assert.rejects(w.quote(), { code: "already_open" });
  await assert.rejects(w.pay("0x1111111111111111111111111111111111111111"), { code: "not_allowed" });
});

test("two requests at once open one attempt and show the same address", async (t) => {
  const w = await world(t);
  const [a, b] = await Promise.all([w.pay(), w.pay()]);
  assert.deepEqual({ ...a, resumed: 0 }, { ...b, resumed: 0 });
  assert.deepEqual([a.resumed, b.resumed].sort(), [false, true], "the one who came second is told");
  assert.equal((await w.attempts()).length, 1);
  // Whoever comes second asks about the money too, because the first may have paid by then.
  const paid = await world(t);
  paid.status = "PROCESSING";
  const both = await Promise.allSettled([paid.pay(), paid.pay()]);
  assert.ok(both.some((r) => r.status === "rejected" && r.reason.code === "already_open"));
  assert.equal(paid.checked.length, 1);
});

test("a real quote that isn't exactly ours is never saved or shown", async (t) => {
  const refused = async (code: string, change: (w: Awaited<ReturnType<typeof world>>) => unknown) => {
    const w = await world(t);
    change(w);
    await assert.rejects(w.pay(), (e: any) => (assert.deepEqual([e.code, /0x|example\.near/.test(e.message)], [code, false]), true));
    assert.equal((await w.attempts()).length, 0, code);
  };
  // The provider's signature doesn't cover these, so the SDK alone would accept every one.
  await refused("mode_mismatch", (w) => (w.tamper = (r) => (r.quoteRequest.confidentiality = "public")));
  await refused("mode_mismatch", (w) => (w.tamper = (r) => delete r.quoteRequest.confidentiality));
  await refused("unexpected_field", (w) => (w.tamper = (r) => (r.quoteRequest.appFees = [{ recipient: "x", fee: 100 }])));
  await refused("unexpected_field", (w) => (w.tamper = (r) => (r.quoteRequest.depositMode = "MEMO")));
  await refused("unexpected_deposit", (w) => (w.tamper = (r) => (r.quote.chainDepositAddresses = [{ blockchain: "eth", address: payer }])));
  // Signed by the provider, but not usable.
  await refused("unexpected_memo", (w) => (w.live = { depositMemo: "7" }));
  await refused("bad_deposit", (w) => (w.live = { depositAddress: payer }));
  await refused("bad_deposit", (w) => (w.live = { depositAddress: undefined }));
  await refused("too_short", (w) => (w.live = { deadline: new Date(Date.now() + 5 * 60_000).toISOString() }));
  await refused("too_expensive", (w) => (w.amountIn = "10700000000000000001"));
  // Not what the provider signed.
  const forged = (change: (r: any) => unknown) => (w: Awaited<ReturnType<typeof world>>) => ((w.genuine = false), (w.tamper = change));
  await refused("bad_signature", forged((r) => (r.quote.depositAddress = "0x" + "b".repeat(40))));
  await refused("bad_signature", forged((r) => (r.quote.deadline = new Date(Date.now() + 25 * 60_000).toISOString())));
  await refused("bad_signature", forged((r) => (r.quote.refundFee = "1")));
  await refused("not_live", forged((r) => (r.quoteRequest.dry = true)));
});

test("the same rules guard paying as the price, and nothing is asked of the provider before they pass", async (t) => {
  for (const [code, change] of [["not_ready", { registered: false }], ["bad_signature", { ownsKey: false }], ["unavailable", { down: "has_public_key" }]] as const) {
    const w = await world(t);
    Object.assign(w, change);
    await assert.rejects(w.pay(), { code });
    assert.deepEqual([w.sent.length, (await w.attempts()).length], [0, 0], code);
  }
});

test("switching real payments off hides an address, even one that is being fetched", async (t) => {
  const w = await world(t);
  t.after(() => Object.assign(process.env, switches));
  w.before = async () => void (process.env.NOTARA_PAUSE_DEPOSITS = "1");
  await assert.rejects(w.pay(), { code: "paused" });
  await assert.rejects(w.pay(), { code: "paused" }, "nor on a reload");
  Object.assign(process.env, switches, { NOTARA_REAL_PAYMENTS: "" });
  await assert.rejects(w.pay(), { code: "paused" });
  Object.assign(process.env, switches);
  assert.ok((await w.pay()).depositAddress, "it comes back when payments do");
  assert.deepEqual([w.sent.length, w.checked.length], [1, 1], "and the provider isn't asked while they are off");
  const off = await world(t);
  process.env.NOTARA_REAL_PAYMENTS = "";
  await assert.rejects(off.pay(), { code: "paused" });
  assert.deepEqual([off.sent.length, (await off.attempts()).length], [0, 0], "nothing is opened while payments are off");
});

test("an address is not shown again once money may have moved or the time is over", async (t) => {
  const w = await world(t);
  const { payBy } = await w.pay();
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse(payBy) - 1 });
  assert.equal((await w.pay()).payBy, payBy);
  t.mock.timers.setTime(Date.parse(payBy));
  await assert.rejects(w.pay(), { code: "too_late" });
  t.mock.timers.reset();
  const seen = await world(t);
  await seen.pay();
  const { id, standing } = (await currentAttempt(seen.id, Date.now()))!;
  assert.equal(await saveStanding(id, 0, { ...standing, state: "processing", depositSeen: true }), "saved");
  await assert.rejects(seen.pay(), { code: "already_open" });
  assert.equal(seen.sent.length, 1, "and no second one is opened");
});

test("an address comes back only while the provider says no money has arrived", async (t) => {
  const states = { PENDING_DEPOSIT: "awaiting", KNOWN_DEPOSIT_TX: "processing", PROCESSING: "processing", INCOMPLETE_DEPOSIT: "incomplete", SUCCESS: "unclear", REFUNDED: "unclear", FAILED: "unclear" };
  for (const [status, state] of Object.entries(states)) {
    const w = await world(t);
    const { depositAddress } = await w.pay();
    w.status = status;
    if (status === "PENDING_DEPOSIT") assert.equal((await w.pay()).depositAddress, depositAddress);
    else {
      await assert.rejects(w.pay(), { code: "already_open" }, status);
      w.status = "PENDING_DEPOSIT";
      await assert.rejects(w.pay(), { code: "already_open" }, `${status}, then a different story`);
    }
    // Never "settled": this answer alone doesn't say who paid.
    assert.equal((await w.invoice()).state, status === "PENDING_DEPOSIT" ? state : "unclear");
    assert.deepEqual([w.sent.length, (await w.attempts()).length], [1, 1], `${status} opens no second address`);
    const other = await world(t);
    await other.pay();
    other.status = status;
    await other.pay().catch(() => {});
    assert.equal((await other.invoice()).state, state, status);
  }
});

test("without a clear answer about the money, no address is shown and nothing is saved", async (t) => {
  const w = await world(t);
  const { depositAddress } = await w.pay();
  const [before] = await w.attempts();
  const about = (address: unknown, status: unknown = "PENDING_DEPOSIT") => ({ status, quoteResponse: { quote: { depositAddress: address } } });
  const cases: [string, string, (address: string) => unknown][] = [
    ["no connection", "unavailable", () => { throw new TypeError("CANARY"); }],
    ["not found", "rejected", () => new Response("CANARY", { status: 404 })],
    ["refused", "unauthorized", () => new Response("CANARY", { status: 401 })],
    ["broken", "unavailable", () => new Response("CANARY", { status: 500 })],
    ["not JSON", "malformed", () => new Response("CANARY")],
    ["empty", "malformed", () => ({})],
    ["null", "malformed", () => Response.json(null)],
    ["no status", "malformed", (a) => about(a, null)],
    ["a new word", "malformed", (a) => about(a, "WAITING")],
    ["another case", "malformed", (a) => about(a, "pending_deposit")],
    ["another payment", "malformed", () => about("0x" + "b".repeat(40))],
    ["no address", "malformed", () => about(undefined)],
  ];
  for (const [name, code, says] of cases) {
    w.says = says;
    await assert.rejects(w.pay(), (e: any) => (assert.deepEqual([e.code, /CANARY|0x/.test(e.message)], [code, false], name), true));
    assert.deepEqual((await w.attempts())[0], before, name);
  }
  const asked = w.checked.length;
  await assert.rejects(payPrivateInvoice(await w.invoice(), payer, { ...opts, partnerKey: undefined }), { code: "unauthorized" });
  assert.equal(w.checked.length, asked, "never asked without our key, because anyone can ask that way");
  // The same address in other letters is the same address.
  w.says = (a) => about("0x" + a.slice(2).toUpperCase());
  assert.equal((await w.pay()).depositAddress, depositAddress);
});

test("news that money moved isn't lost when two checks finish together", async (t) => {
  const w = await world(t);
  await w.pay();
  // While this check waits for its answer, a later check saves "nothing yet".
  w.says = async () => {
    w.says = undefined;
    const { id, version, standing } = (await currentAttempt(w.id, Date.now()))!;
    assert.equal(await saveStanding(id, version, { ...standing, lastAt: Date.now() }), "saved");
    w.status = "PROCESSING";
  };
  await assert.rejects(w.pay(), { code: "already_open" });
  w.status = "PENDING_DEPOSIT";
  await assert.rejects(w.pay(), { code: "already_open" }, "and it stays known");
});

test("a deposit address the provider used before is refused", async (t) => {
  const first = await world(t);
  const { depositAddress } = await first.pay();
  const w = await world(t);
  w.live = { depositAddress };
  await assert.rejects(w.pay(), { code: "bad_deposit" });
  assert.equal((await w.attempts()).length, 0);
});

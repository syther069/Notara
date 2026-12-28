import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import fs, { existsSync, mkdtempSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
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
const { countUse, currentAttempt, openAttempt, readInvoice, saveStanding, saveTested } = await import("../private-store.ts");
const { cancelInvoice, reconcile, resolvePayment } = await import("../private-settle.ts");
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
    status: "PENDING_DEPOSIT", checked: [] as any[], says: undefined as undefined | ((address: string) => unknown),
    /** What BNB Smart Chain knows, by transaction or block hash, and what it was asked. */
    chain: {} as Record<string, unknown>, chainAsked: [] as any[], chainDown: false,
    /** What only the first RPC address does, and what the second was asked. */
    first: undefined as undefined | ((method: string, url: string) => Response | undefined), secondAsked: [] as string[], held: undefined as unknown };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.includes("/v0/status")) {
      const depositAddress = new URL(url).searchParams.get("depositAddress")!;
      w.checked.push({ depositAddress, method: init.method ?? "GET", key: new Headers(init.headers).get("x-api-key") });
      const said = await w.says?.(depositAddress);
      if (said instanceof Response) return said;
      return Response.json(said ?? { status: w.status, updatedAt: new Date().toISOString(), quoteResponse: { quote: { depositAddress } }, swapDetails: {} });
    }
    const body = JSON.parse(String(init.body));
    if (url === "https://bsc-dataseed-public.bnbchain.org") w.secondAsked.push(body.method);
    if (url === "https://bsc-dataseed.bnbchain.org" || url === "https://bsc-dataseed-public.bnbchain.org" || url === process.env.BSC_RPC) {
      w.chainAsked.push([body.method, body.params, [...new Headers(init.headers).keys()]]);
      const own = url !== "https://bsc-dataseed-public.bnbchain.org" && w.first?.(body.method, url);
      if (own) return own;
      return w.chainDown ? new Response("CANARY", { status: 503 }) : Response.json({ jsonrpc: "2.0", id: body.id, result: body.method === "eth_call" ? w.held : (w.chain[body.params[0]] ?? null) });
    }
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
  /** From now on the provider says this payment arrived, and the chain shows the transfer. */
  const arrives = (tx: string, from = payer, mine = `0x${String(addresses).padStart(40, "a")}`) => {
    const { dry: _, ...quoteRequest } = w.sent.at(-1).body;
    const word = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;
    w.says = (depositAddress) => {
      if (depositAddress !== mine) return undefined; // an older test's payment
      w.chain[tx] = { transactionHash: tx, status: "0x1", blockHash: "0xb10c", logs: [{ address: BSC_USDT.contractAddress, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", word(from), word(depositAddress)], data: `0x${"1".padStart(64, "0")}` }] };
      w.chain["0xb10c"] = { hash: "0xb10c", timestamp: `0x${Math.floor(Date.now() / 1000).toString(16)}` };
      return { status: "SUCCESS", quoteResponse: { quoteRequest, quote: { depositAddress } }, swapDetails: { amountOut: quoteRequest.amount, originChainTxHashes: [{ hash: tx, explorerUrl: "" }] } };
    };
  };
  return Object.assign(w, { id, arrives, invoice, quote: async (who = payer.toLowerCase()) => quotePrivateInvoice(await invoice(), who, opts),
    pay: async (who = payer.toLowerCase()) => payPrivateInvoice(await invoice(), who, opts), attempts: () => rows("select * from private_attempts where invoice_id = $1", [id]) });
}

test("a signed invoice from a tested merchant gets an exact quote, with every warning shown", async (t) => {
  const w = await world(t);
  const q = await w.quote();
  const { deadline } = q;
  const minutes = (Date.parse(deadline) - Date.now()) / 60_000;
  assert.ok(minutes > 29 && minutes <= 30, deadline);
  assert.deepEqual({ ...q, warnings: undefined, notes: undefined }, { simulated: true, amountIn: "10109643000000000000", minAmountIn: "10109643000000000000", amountOut: "10000000", deadline, warnings: undefined, notes: undefined });
  assert.deepEqual(w.sent, [{
    url: "https://1click.chaindefuser.com/v0/quote", key: opts.partnerKey,
    body: {
      dry: true, swapType: "EXACT_OUTPUT", slippageTolerance: 100, originAsset: BSC_USDT.assetId, depositType: "ORIGIN_CHAIN", destinationAsset: NEAR_USDC.assetId,
      amount: "10000000", refundTo: payer, refundType: "ORIGIN_CHAIN", recipient: w.merchant, recipientType: "CONFIDENTIAL_INTENTS", deadline, confidentiality: "basic",
    },
  }]);
  // A BNB Smart Chain wallet has no NEAR history, and mainnet has no report registry at all. Both are said. The second
  // is the same for everyone, so it is a note and no warning.
  assert.equal(q.warnings.length, 1);
  assert.match(q.notes.join("\n"), /^Shared reports don't exist on mainnet yet[^\n]*$/);
  assert.match(q.warnings[0], /^Notara can't tell whether you have paid this business before/);
  assert.doesNotMatch(JSON.stringify(q), /CANARY|PARTNER|https?:/);
});

test("a report registry that exists but doesn't answer is still a warning", async (t) => {
  // Without one, anything else that can't be checked is a warning as before.
  const without = await world(t);
  without.down = "indexer";
  const both = await without.quote();
  assert.equal(both.notes.length, 1);
  assert.match(both.warnings.join("\n"), /Notara couldn't check activity history/);
  const real = { exists: fs.existsSync, read: fs.readFileSync };
  const mine = (path: unknown) => String(path).endsWith("deployment.mainnet.json");
  const text = JSON.stringify({ network: "mainnet", registry: "reports.example.near", vault: "", owner: "" });
  t.after(() => syncBuiltinESMExports());
  t.mock.method(fs, "existsSync", (path: any) => mine(path) || real.exists(path));
  t.mock.method(fs, "readFileSync", ((path: any, ...rest: any[]) => (mine(path) ? text : (real.read as any)(path, ...rest))) as any);
  syncBuiltinESMExports();
  const w = await world(t);
  assert.deepEqual([(await w.quote()).notes, (await w.quote()).warnings.length], [[], 1], "one that answers says nothing");
  w.down = "get_reports_for";
  const q = await w.quote();
  assert.deepEqual(q.notes, []);
  assert.match(q.warnings.join("\n"), /Notara couldn't check shared reports/);
  w.down = "indexer";
  assert.match((await w.quote()).warnings.join("\n"), /Notara couldn't check activity history/);
  t.mock.restoreAll();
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
  assert.deepEqual({ ...p, warnings: p.warnings.length, notes: p.notes.length }, {
    resumed: false, transaction: { from: payer, to: BSC_USDT.contractAddress, value: "0x0", data: erc20TransferData(reply.quote.depositAddress, "10109643000000000000"), chainId: "0x38" },
    depositAddress: reply.quote.depositAddress, amountIn: "10109643000000000000", minAmountIn: "10109643000000000000",
    amountOut: "10000000", refundFee: null, payBy: new Date(deadline - 5 * 60_000).toISOString(), warnings: 1, notes: 1,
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
  const states = { PENDING_DEPOSIT: "awaiting", KNOWN_DEPOSIT_TX: "processing", PROCESSING: "processing", INCOMPLETE_DEPOSIT: "incomplete", SUCCESS: "unclear" };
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

test("a refunded or failed payment frees the invoice, but only the client's own new request opens another address", async (t) => {
  for (const [status, last] of [["REFUNDED", "refunded"], ["FAILED", "failed"]] as const) {
    const w = await world(t);
    const { depositAddress } = await w.pay();
    w.status = status;
    await assert.rejects(w.pay(), { code: "already_open" }, "the press that finds out opens nothing");
    assert.deepEqual([(await w.invoice()).state, (await w.invoice()).earlier], ["unpaid", { count: 1, last }]);
    w.status = "PENDING_DEPOSIT";
    const again = async (confirmed?: unknown) => payPrivateInvoice(await w.invoice(), payer, { ...opts, confirmed } as any);
    for (const old of [undefined, 0, 2, "1", null, -1, 1.5]) await assert.rejects(again(old), { code: "ended" }, `an old tab: ${old}`);
    assert.equal(w.sent.length, 1);
    assert.equal((await w.quote()).amountOut, "10000000", "a price needs no confirmation");
    const both = await Promise.all([again(1), again(1)]);
    assert.notEqual(both[0].depositAddress, depositAddress);
    assert.equal(both[0].depositAddress, both[1].depositAddress, "a double click still opens one");
    assert.equal((await w.attempts()).filter((a: any) => a.state === "awaiting").length, 1);
    // The new payment can be paid, and the old one no longer counts.
    w.arrives(status === "REFUNDED" ? "0x" + "d1".repeat(32) : "0x" + "d2".repeat(32), payer, both[0].depositAddress);
    await reconcile({ invoice: w.id }, opts);
    assert.equal((await w.invoice()).state, "settled");
  }
});

test("an unpaid payment ends only after its time and a wait, and only while its address is empty", async (t) => {
  const w = await world(t);
  const { depositAddress } = await w.pay();
  const deadline = (await currentAttempt(w.id, Date.now()))!.quote as any;
  const over = deadline.pay.attempt.deadline + 15 * 60_000;
  const look = () => reconcile({ invoice: w.id }, opts);
  const state = async () => [(await w.invoice()).state, (await w.invoice()).earlier];
  t.mock.timers.enable({ apis: ["Date"], now: over - 1000 });
  w.held = "0x" + "0".repeat(64);
  await look();
  assert.deepEqual(await state(), ["awaiting", undefined], "too early");
  t.mock.timers.tick(1000);
  for (const held of ["0x1", "0x", null]) {
    w.held = held;
    t.mock.timers.tick(1000);
    await look();
    assert.deepEqual(await state(), ["awaiting", undefined], String(held));
  }
  w.chainDown = true;
  t.mock.timers.tick(1000);
  await look();
  assert.deepEqual(await state(), ["awaiting", undefined], "no answer from the chain");
  w.chainDown = false;
  w.held = "0x" + "0".repeat(64);
  t.mock.timers.tick(1000);
  await look();
  assert.deepEqual(await state(), ["unpaid", { count: 1, last: "unpaid" }]);
  assert.deepEqual(w.chainAsked.at(-1)!.slice(0, 2), ["eth_call", [{ to: BSC_USDT.contractAddress, data: `0x70a08231${depositAddress.slice(2).padStart(64, "0")}` }, "latest"]]);
  await assert.rejects(w.pay(), { code: "ended" });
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

test("a payment that arrived makes the invoice paid once, whoever looks and however often", async (t) => {
  const w = await world(t);
  await w.pay();
  const tx = "0x" + "c1".repeat(32);
  w.arrives(tx);
  // Paused deposits must not stop a payment that was already sent.
  process.env.NOTARA_PAUSE_DEPOSITS = "1";
  t.after(() => Object.assign(process.env, switches));
  await Promise.all([reconcile({ invoice: w.id }, opts), reconcile({ merchant: w.merchant }, opts), reconcile({}, opts)]);
  assert.equal((await w.invoice()).state, "settled");
  const [paid] = await w.attempts();
  assert.ok(Math.abs(Date.parse(paid.paid_at) - Date.now()) < 60_000);
  assert.equal((await currentAttempt(w.id, Date.now()))!.standing.settledBy, tx);
  assert.deepEqual(w.chainAsked.slice(0, 1), [["eth_getTransactionReceipt", [tx], ["content-type"]]], "the chain gets a public hash and no key");
  assert.ok(w.checked.every((c) => c.key === opts.partnerKey));
  const asked = w.checked.length;
  await reconcile({ invoice: w.id }, opts);
  assert.equal(w.checked.length, asked, "a paid invoice isn't asked about again");
  assert.deepEqual((await w.attempts())[0], paid);
  Object.assign(process.env, switches);
  await assert.rejects(w.pay(), { code: "already_open" });
  assert.equal(w.sent.length, 1);
});

test("while the verdict is held, a payment is followed and locked, and nothing final is decided until it is lifted", async (t) => {
  t.after(() => void delete process.env.NOTARA_HOLD_VERDICT);
  const stranger = "0x2222222222222222222222222222222222222222";
  type World = Awaited<ReturnType<typeof world>>;
  for (const [name, happens, later] of [
    ["paid", (w: World) => w.arrives("0x" + "e1".repeat(32)), ["settled", undefined, undefined]],
    ["wrong wallet", (w: World) => w.arrives("0x" + "e2".repeat(32), stranger), ["review", true, undefined]],
    ["refunded", (w: World) => (w.status = "REFUNDED"), ["unpaid", undefined, "refunded"]],
    ["failed", (w: World) => (w.status = "FAILED"), ["unpaid", undefined, "failed"]],
  ] as const) {
    const w = await world(t);
    await w.pay();
    const stands = async () => { const i = await w.invoice(); return [i.state, i.needsMerchant, i.earlier?.last]; };
    process.env.NOTARA_HOLD_VERDICT = "1";
    happens(w);
    // Whoever looks: the page, the client's own press, and the hourly job.
    await reconcile({ invoice: w.id }, opts);
    await assert.rejects(w.pay(), { code: "already_open" }, name);
    await reconcile({}, opts);
    assert.deepEqual(await stands(), ["unclear", undefined, undefined], name);
    const [held] = await w.attempts();
    assert.deepEqual([held.settled_by, held.paid_at], [null, null], name);
    assert.equal(w.sent.length, 1, `${name}: no second address`);
    process.env.NOTARA_HOLD_VERDICT = "true"; // only exactly "1" holds
    await reconcile({ invoice: w.id }, opts);
    assert.deepEqual(await stands(), later, name);
  }
});

test("while the verdict is held, a payment nobody made stays open", async (t) => {
  t.after(() => void delete process.env.NOTARA_HOLD_VERDICT);
  const w = await world(t);
  await w.pay();
  const { deadline } = ((await currentAttempt(w.id, Date.now()))!.quote as any).pay.attempt;
  t.mock.timers.enable({ apis: ["Date"], now: deadline + 15 * 60_000 });
  w.held = "0x" + "0".repeat(64);
  process.env.NOTARA_HOLD_VERDICT = "1";
  await reconcile({ invoice: w.id }, opts);
  assert.equal((await w.invoice()).state, "awaiting");
  await assert.rejects(w.pay(), { code: "too_late" });
  delete process.env.NOTARA_HOLD_VERDICT;
  t.mock.timers.tick(1000);
  await reconcile({ invoice: w.id }, opts);
  assert.deepEqual((await w.invoice()).earlier, { count: 1, last: "unpaid" });
});

test("a payment that needed a look before the hold can't be handed back on the provider's word during it", async (t) => {
  t.after(() => void delete process.env.NOTARA_HOLD_VERDICT);
  const w = await world(t);
  await w.pay();
  w.arrives("0x" + "e3".repeat(32), "0x2222222222222222222222222222222222222222");
  await reconcile({ invoice: w.id }, opts);
  w.says = undefined;
  w.status = "REFUNDED";
  process.env.NOTARA_HOLD_VERDICT = "1";
  await assert.rejects(resolvePayment(w.id, "returned", opts), { code: "not_returned" });
  assert.equal((await w.invoice()).state, "review");
  delete process.env.NOTARA_HOLD_VERDICT;
  await resolvePayment(w.id, "returned", opts);
  assert.equal((await w.invoice()).earlier?.last, "refunded");
});

test("the client's own press of Pay finds the payment too", async (t) => {
  const w = await world(t);
  await w.pay();
  w.arrives("0x" + "c2".repeat(32));
  await assert.rejects(w.pay(), { code: "already_open" });
  assert.equal((await w.invoice()).state, "settled");
});

test("without the chain's answer a payment stays in progress, and settles once the answer is there", async (t) => {
  const w = await world(t);
  await w.pay();
  const tx = "0x" + "c3".repeat(32);
  w.arrives(tx);
  w.chainDown = true;
  await reconcile({ invoice: w.id }, opts);
  assert.equal((await w.invoice()).state, "unclear");
  w.chainDown = false;
  const { says } = w;
  w.says = (a) => { const reply = says!(a); delete w.chain[tx]; return reply; };
  await reconcile({ invoice: w.id }, opts);
  assert.equal((await w.invoice()).state, "unclear", "the chain doesn't know the transaction");
  w.says = (a) => { const reply = says!(a); delete w.chain["0xb10c"]; return reply; };
  await reconcile({ invoice: w.id }, opts);
  assert.equal((await w.invoice()).state, "unclear", "nor its block");
  w.says = says;
  await reconcile({ invoice: w.id }, opts);
  assert.equal((await w.invoice()).state, "settled");
});

const READ = ["eth_getTransactionReceipt", "eth_getBlockByHash"];
test("a second BNB Smart Chain address is asked only when the first doesn't answer or answers with an error", async (t) => {
  let n = 0;
  for (const [name, first] of [
    ["down", () => new Response("CANARY", { status: 503 })],
    ["no connection", () => { throw new TypeError("CANARY"); }],
    ["too slow", () => { throw new DOMException("CANARY", "TimeoutError"); }],
    ["not JSON", () => new Response("<html>")],
    ["a failure with an answer in it", () => Response.json({ result: {} }, { status: 500 })],
    ["an error", () => Response.json({ jsonrpc: "2.0", id: 1, error: { code: -32005, message: "limit" } })],
  ] as [string, () => Response][]) {
    const w = await world(t);
    await w.pay();
    w.arrives("0x" + `a${n++}`.repeat(32));
    w.first = first;
    await reconcile({ invoice: w.id }, opts);
    assert.equal((await w.invoice()).state, "settled", name);
    assert.deepEqual(w.secondAsked, READ, name);
    assert.ok(w.chainAsked.every(([, , headers]) => headers.join() === "content-type"), "neither gets a key");
  }
  // "I don't know this transaction" is an answer. Another address might know it, but then it isn't final yet either.
  const early = await world(t);
  await early.pay();
  early.arrives("0x" + "a9".repeat(32));
  early.first = () => Response.json({ result: null });
  await reconcile({ invoice: early.id }, opts);
  assert.deepEqual([(await early.invoice()).state, early.secondAsked], ["unclear", []]);
  // The owner's own address comes first.
  process.env.BSC_RPC = "https://own.example";
  t.after(() => void delete process.env.BSC_RPC);
  const own: string[] = [];
  early.first = (_, url) => (own.push(url), new Response("", { status: 500 }));
  await reconcile({ invoice: early.id }, opts);
  assert.deepEqual([(await early.invoice()).state, own, early.secondAsked], ["settled", ["https://own.example"], READ]);
});

test("a receipt from one address is never joined with a block from the other", async (t) => {
  const w = await world(t);
  await w.pay();
  const tx = "0x" + "b1".repeat(32);
  w.arrives(tx);
  // The first gives the receipt and then breaks. The second doesn't know the transaction, but has the block.
  let receipt: unknown;
  w.first = (method) => method === READ[0] ? Response.json({ result: (receipt = w.chain[tx], delete w.chain[tx], receipt) }) : new Response("", { status: 503 });
  await reconcile({ invoice: w.id }, opts);
  assert.ok(receipt);
  assert.deepEqual([(await w.invoice()).state, w.secondAsked], ["unclear", [READ[0]]], "it starts again with the receipt");
  w.first = (method) => method === READ[0] ? undefined : new Response("", { status: 503 });
  await reconcile({ invoice: w.id }, opts);
  assert.deepEqual([(await w.invoice()).state, w.secondAsked.slice(1)], ["settled", READ]);
});

test("whether a one-time address is empty can come from the second address too", async (t) => {
  const w = await world(t);
  await w.pay();
  const { deadline } = ((await currentAttempt(w.id, Date.now()))!.quote as any).pay.attempt;
  t.mock.timers.enable({ apis: ["Date"], now: deadline + 15 * 60_000 });
  w.held = "0x" + "0".repeat(64);
  w.first = () => new Response("", { status: 503 });
  await reconcile({ invoice: w.id }, opts);
  assert.deepEqual([(await w.invoice()).earlier, w.secondAsked], [{ count: 1, last: "unpaid" }, ["eth_call"]]);
});

test("a payment from another wallet is never called paid", async (t) => {
  const w = await world(t);
  await w.pay();
  w.arrives("0x" + "c4".repeat(32), "0x2222222222222222222222222222222222222222");
  await reconcile({ invoice: w.id }, opts);
  assert.equal((await w.invoice()).state, "review");
  w.arrives("0x" + "c5".repeat(32));
  await reconcile({ invoice: w.id }, opts);
  assert.equal((await w.invoice()).state, "review", "only a person can clear that");
});

test("one transaction can't pay two invoices", async (t) => {
  const tx = "0x" + "c6".repeat(32);
  const first = await world(t);
  await first.pay();
  first.arrives(tx);
  await reconcile({ invoice: first.id }, opts);
  const second = await world(t);
  await second.pay();
  second.arrives(tx);
  await reconcile({ invoice: second.id }, opts);
  assert.deepEqual([(await first.invoice()).state, (await second.invoice()).state], ["settled", "awaiting"]);
});

test("looking at a payment never fails the page, and asks no more than it may", async (t) => {
  const w = await world(t);
  await w.pay();
  const [before] = await w.attempts();
  const look = (o: object = opts) => reconcile({ invoice: w.id }, o);
  const log = t.mock.method(console, "error", () => {});
  for (const says of [() => { throw new TypeError("CANARY"); }, () => new Response("CANARY", { status: 500 }), () => ({}), () => Response.json(null)]) {
    w.says = says;
    await look();
    assert.deepEqual((await w.attempts())[0], before);
  }
  const asked = w.checked.length;
  await look({ managerKey: opts.managerKey });
  process.env.NOTARA_CONFIDENTIAL = "0";
  t.after(() => Object.assign(process.env, switches));
  await look();
  Object.assign(process.env, switches);
  assert.equal(w.checked.length, asked, "not without our key, and not while private payments are off");
  // Sixty times in ten minutes. A failed answer counts too, or an outage would be asked about without end.
  t.mock.timers.enable({ apis: ["Date"], now: Math.ceil(Date.now() / 600_000) * 600_000 + 1000 });
  w.says = () => new Response("", { status: 500 });
  await look();
  assert.equal(w.checked.length, asked + 1);
  for (let n = 1; n < 60; n++) await countUse("check", before.id, Date.now());
  w.arrives("0x" + "c7".repeat(32));
  await look();
  assert.deepEqual([w.checked.length, (await w.invoice()).state], [asked + 1, "awaiting"]);
  assert.equal(await countUse("check", "everyone", Date.now()), 2, "a payment over its own limit doesn't use up everyone's");
  t.mock.timers.tick(600_000);
  await look();
  assert.equal((await w.invoice()).state, "settled");
  // Even storage that can't be read only gets a line in the log, without details.
  const broken = await world(t);
  await broken.pay();
  await rows("update private_attempts set quote = 'CANARY' where invoice_id = $1", [broken.id]);
  assert.equal(log.mock.callCount(), 0, "a look without an answer is nothing special, and doesn't stop the others");
  await reconcile({ invoice: broken.id }, opts);
  assert.deepEqual(log.mock.calls.map((c) => c.arguments), [["A private payment can't be read"]]);
  await rows("alter table private_attempts rename to hidden_attempts");
  t.after(() => rows("alter table hidden_attempts rename to private_attempts").catch(() => {}));
  await reconcile({ invoice: broken.id }, opts);
  await rows("alter table hidden_attempts rename to private_attempts");
  assert.equal(log.mock.callCount(), 2);
  assert.equal(log.mock.calls[1].arguments[0], "Checking private payments failed:");
});

test("a deposit address the provider used before is refused", async (t) => {
  const first = await world(t);
  const { depositAddress } = await first.pay();
  const w = await world(t);
  w.live = { depositAddress };
  await assert.rejects(w.pay(), { code: "bad_deposit" });
  assert.equal((await w.attempts()).length, 0);
});

test("a held payment is ended only by the merchant's word, and never becomes paid", async (t) => {
  const held = async () => {
    const w = await world(t);
    await w.pay();
    w.arrives("0x" + "d1".repeat(32), "0x2222222222222222222222222222222222222222");
    await reconcile({ invoice: w.id }, opts);
    assert.deepEqual([(await w.invoice()).state, (await w.invoice()).needsMerchant], ["review", true]);
    return w;
  };
  const w = await held();
  for (const said of [undefined, "settled", "paid", 1, {}]) await assert.rejects(resolvePayment(w.id, said, opts), { status: 400 }, String(said));
  // NEAR Intents says it was delivered, so the client must not be asked to pay again.
  await assert.rejects(resolvePayment(w.id, "returned", opts), { status: 409, code: "not_returned" });
  w.says = () => new Response("CANARY", { status: 503 });
  await assert.rejects(resolvePayment(w.id, "returned", opts), (e: any) => !/CANARY/.test(e.message));
  assert.equal((await w.invoice()).state, "review");
  let presses = 0;
  while (presses < 100 && (await resolvePayment(w.id, "returned", opts).catch((e: any) => e.code)) !== "too_many") presses++;
  assert.ok(presses < 60, "pressing again and again doesn't use up the partner key's quota");
  const asked = w.checked.length;
  await resolvePayment(w.id, "received", opts);
  assert.equal(w.checked.length, asked, "their own balance needs nobody else's word");
  assert.deepEqual([(await w.invoice()).state, (await w.invoice()).closed, (await w.invoice()).needsMerchant], ["review", true, undefined]);
  for (const said of ["received", "returned"]) await assert.rejects(resolvePayment(w.id, said, opts), { code: "ended" }, "a second press changes nothing");
  w.says = undefined;
  await assert.rejects(payPrivateInvoice(await w.invoice(), payer.toLowerCase(), { ...opts, confirmed: 1 }), { code: "already_open" });
  assert.equal(w.sent.length, 1, "no second address");

  const back = await held();
  back.says = undefined;
  back.status = "REFUNDED";
  const both = await Promise.allSettled([resolvePayment(back.id, "returned", opts), resolvePayment(back.id, "returned", opts)]);
  assert.deepEqual(both.map((p) => p.status).sort(), ["fulfilled", "rejected"]);
  assert.deepEqual([(await back.invoice()).state, (await back.invoice()).earlier], ["unpaid", { count: 1, last: "refunded" }]);
  back.status = "PENDING_DEPOSIT";
  await assert.rejects(back.pay(), { code: "ended" }, "the client has to say they know");
  assert.equal((await payPrivateInvoice(await back.invoice(), payer.toLowerCase(), { ...opts, confirmed: 1 })).resumed, false);
  await assert.rejects(resolvePayment(back.id, "returned", opts), { code: "not_ready" }, "an old press can't end the new payment");
});

test("a business can cancel an invoice only while no payment is open, paid or in doubt", async (t) => {
  const refused = async (w: Awaited<ReturnType<typeof world>>, state: string) => {
    await assert.rejects(cancelInvoice(w.id), { status: 409, code: "already_open" }, state);
    assert.equal((await w.invoice()).state, state);
  };
  const w = await world(t);
  await w.pay();
  await refused(w, "awaiting");
  w.status = "PROCESSING";
  await reconcile({ invoice: w.id }, opts);
  await refused(w, "processing");
  w.arrives("0x" + "f1".repeat(32));
  await reconcile({ invoice: w.id }, opts);
  await refused(w, "settled");
  const held = await world(t);
  await held.pay();
  held.arrives("0x" + "f2".repeat(32), "0x2222222222222222222222222222222222222222");
  await reconcile({ invoice: held.id }, opts);
  await refused(held, "review");
  await resolvePayment(held.id, "received", opts);
  await refused(held, "review");

  // One that went back leaves nothing open.
  const back = await world(t);
  await back.pay();
  back.status = "REFUNDED";
  await reconcile({ invoice: back.id }, opts);
  await cancelInvoice(back.id);
  await cancelInvoice(back.id); // a second press finds it done
  assert.equal((await back.invoice()).state, "cancelled");
  const asked = [back.sent.length, back.checked.length];
  await assert.rejects(back.quote(), { code: "cancelled" });
  for (const confirmed of [0, 1, 2]) await assert.rejects(payPrivateInvoice(await back.invoice(), payer, { ...opts, confirmed }), { code: "cancelled" });
  for (const said of ["received", "returned"]) await assert.rejects(resolvePayment(back.id, said, opts), { code: "ended" });
  assert.deepEqual([back.sent.length, back.checked.length], asked, "the provider isn't asked about it any more");
  await assert.rejects(resolvePayment((await world(t)).id, "cancelled", opts), { status: 409 }, "and cancelling has only its own way in");
});

test("a business that cancels while the client asks for an address: exactly one of them wins", async (t) => {
  const w = await world(t);
  w.before = () => cancelInvoice(w.id);
  await assert.rejects(w.pay(), (e: any) => (assert.deepEqual([e.code, /0x/.test(e.message)], ["cancelled", false]), true));
  assert.equal((await w.attempts()).length, 1, "only the cancelling is saved, not the address");
  assert.equal((await w.invoice()).state, "cancelled");
  for (const first of ["pay", "cancel"]) {
    const both = await world(t);
    const calls = { pay: () => both.pay(), cancel: () => cancelInvoice(both.id) };
    const [paid, ended] = first === "pay" ? await Promise.allSettled([calls.pay(), calls.cancel()]) : (await Promise.allSettled([calls.cancel(), calls.pay()])).reverse();
    assert.notEqual(paid.status, ended.status, "never both, never neither");
    assert.equal((await both.invoice()).state, ended.status === "fulfilled" ? "cancelled" : "awaiting");
  }
  // The payment is saved at every moment of a cancel, also right after the cancel found nothing open.
  const standing = { state: "awaiting", lastAt: 0, depositSeen: false, settledBy: null } as const;
  const won = { cancel: 0, pay: 0 };
  for (let n = 0; n < 40; n++) {
    const { id, invoice } = await world(t);
    const cancelling = cancelInvoice(id).then(() => true, (e) => (assert.equal(e.code, "already_open"), false));
    for (let k = 0; k < n; k++) await null;
    const opened = await openAttempt({ invoiceId: id, depositAddress: `0xAt${n}`, quote: {}, standing, quoteUntil: Date.now() + 1000 });
    const cancelled = await cancelling;
    assert.notEqual(cancelled, !!opened, `after ${n} steps`);
    assert.equal((await invoice()).state, cancelled ? "cancelled" : "awaiting");
    won[cancelled ? "cancel" : "pay"]++;
  }
  assert.ok(won.cancel && won.pay, JSON.stringify(won));
});

test("once NEAR Intents can't be asked any more, the merchant can end any payment that isn't finished", async (t) => {
  for (const [said, after] of [["received", { state: "review", closed: true }], ["returned", { state: "unpaid", earlier: { count: 1, last: "cleared" } }]] as const) {
    const w = await world(t);
    await w.pay();
    w.status = "PROCESSING";
    await reconcile({ invoice: w.id }, opts);
    await assert.rejects(resolvePayment(w.id, said, opts), { code: "not_ready" });
    await rows("update private_attempts set quote = null where invoice_id = $1", [w.id]);
    assert.equal((await w.invoice()).needsMerchant, true);
    const asked = w.checked.length;
    await resolvePayment(w.id, said, opts);
    assert.equal(w.checked.length, asked);
    const { state, closed, earlier } = await w.invoice();
    assert.deepEqual({ state, ...(closed && { closed }), ...(earlier && { earlier }) }, after);
  }
  const quiet = await world(t);
  await assert.rejects(resolvePayment(quiet.id, "returned", opts), { code: "ended" }, "nothing was started");
});

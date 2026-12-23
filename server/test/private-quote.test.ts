import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { quoteHash, type QuoteResponse } from "@defuse-protocol/one-click-sdk-typescript";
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
const { quotePrivateInvoice } = await import("../private-quote.ts");
const { openAttempt, readInvoice, saveTested } = await import("../private-store.ts");

const provider = KeyPair.fromRandom("ed25519");
const opts = { partnerKey: "SYNTHETIC-PARTNER-KEY", managerKey: provider.getPublicKey().toString() };
const payer = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
let made = 0;

/** A merchant with one signed invoice. Each test changes one thing about the world. */
async function world(t: TestContext, o: { amount?: string; tested?: boolean } = {}) {
  const merchant = `merchant${++made}.example.near`;
  const key = KeyPair.fromRandom("ed25519");
  const w = { sent: [] as any[], asked: [] as string[], ownsKey: true, registered: true, contract: false, down: "", amountIn: "10109643000000000000", merchant, key };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    if (url.includes("1click")) {
      w.sent.push({ url, body, key: new Headers(init.headers).get("x-api-key") });
      const reply = {
        correlationId: "synthetic", timestamp: new Date().toISOString(), signature: "", quoteRequest: { ...body },
        quote: { amountIn: w.amountIn, amountInFormatted: "10.1", amountInUsd: "10.1", minAmountIn: w.amountIn, amountOut: body.amount, amountOutFormatted: "10", amountOutUsd: "10", minAmountOut: body.amount, timeEstimate: 60 },
      } as unknown as QuoteResponse;
      return Response.json({ ...reply, signature: "ed25519:" + baseEncode(provider.sign(new TextEncoder().encode(quoteHash(reply))).signature) });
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
  return Object.assign(w, { id, invoice, quote: async (who = payer.toLowerCase()) => quotePrivateInvoice(await invoice(), who, opts) });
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

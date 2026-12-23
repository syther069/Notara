import { test } from "node:test";
import assert from "node:assert/strict";
import { QuoteRequest, quoteHash, verifyQuoteSignature, type QuoteResponse } from "@defuse-protocol/one-click-sdk-typescript";
import { KeyPair, baseEncode } from "near-api-js";
import { BSC_USDT, NEAR_USDC, checkDryQuote, checkRouteTokens, dryQuote, OneClickError, type DryRoute } from "../oneclick.ts";
import { dryCases } from "./oneclick-cases.ts";

// Synthetic accounts and a throwaway key stand in for the provider. No network, no real credential.
const provider = KeyPair.fromRandom("ed25519");
const managerKey = provider.getPublicKey().toString();
const now = Date.now();
const cases = dryCases({
  merchant: "merchant.example.near",
  payer: "0x1111111111111111111111111111111111111111",
  deadline: new Date(now + 30 * 60_000).toISOString(),
});
const credit = cases.find((c) => c.name === "5 basic merchant credit")!.route;

type Changes = { echo?: Record<string, unknown>; quote?: Record<string, unknown>; timestamp?: string };

/** A reply the provider really signed. Changes are part of what it signed, as far as the SDK covers them. */
function signed(route: DryRoute, { echo, quote, timestamp }: Changes = {}): QuoteResponse {
  const [amountIn, amountOut] = route.swapType === "EXACT_OUTPUT" ? ["10109643000000000000", route.amount] : [route.amount, "9990000"];
  const reply = {
    correlationId: "synthetic",
    timestamp: timestamp ?? new Date(now).toISOString(),
    signature: "",
    quoteRequest: { ...route, dry: true, depositMode: "SIMPLE", quoteWaitingTimeMs: 0, ...echo },
    quote: {
      amountIn, amountInFormatted: "10.1", amountInUsd: "10.1", minAmountIn: route.swapType === "EXACT_OUTPUT" ? "10009547524752475247" : amountIn,
      amountOut, amountOutFormatted: "10", amountOutUsd: "10", minAmountOut: route.swapType === "EXACT_OUTPUT" ? amountOut : "9890100",
      timeEstimate: 60, ...quote,
    },
  } as unknown as QuoteResponse;
  const { signature } = provider.sign(new TextEncoder().encode(quoteHash(reply)));
  return { ...reply, signature: "ed25519:" + baseEncode(signature) };
}

const check = (reply: unknown, route = credit) => checkDryQuote(route, reply, { now, managerKey });
const refuses = (reply: unknown, code: string, route = credit) => assert.throws(() => check(reply, route), { code });
const genuine = (reply: QuoteResponse) => assert.equal(verifyQuoteSignature(reply, managerKey), true, "the SDK alone accepts this reply");

test("rejects a properly signed quote whose recipient type was changed", () => {
  for (const recipientType of ["DESTINATION_CHAIN", "INTENTS"]) {
    const reply = signed(credit, { echo: { recipientType } });
    genuine(reply);
    refuses(reply, "route_mismatch");
  }
});

test("rejects a downgraded or missing mode even though the signature still verifies", () => {
  for (const confidentiality of ["public", "advanced", undefined]) {
    const reply = signed(credit);
    reply.quoteRequest = { ...reply.quoteRequest, confidentiality } as QuoteRequest;
    genuine(reply);
    refuses(reply, "mode_mismatch");
  }
});

test("rejects a signed quote that changes any other part of the route", () => {
  const changes = {
    swapType: "EXACT_INPUT", slippageTolerance: 500, originAsset: NEAR_USDC.assetId, depositType: "INTENTS", destinationAsset: BSC_USDT.assetId,
    amount: "1", refundTo: "0x2222222222222222222222222222222222222222", refundType: "INTENTS", recipient: "other.example.near",
    deadline: new Date(now + 60 * 60_000).toISOString(),
  };
  for (const [key, value] of Object.entries(changes)) refuses(signed(credit, { echo: { [key]: value } }), "route_mismatch");
});

test("rejects deposit instructions and a live quote, which the dry signature does not cover", () => {
  for (const key of ["depositAddress", "depositMemo", "deadline", "timeWhenInactive"]) {
    const reply = signed(credit);
    reply.quote = { ...reply.quote, [key]: "injected" };
    genuine(reply);
    refuses(reply, "unexpected_deposit");
  }
  refuses(signed(credit, { quote: { chainDepositAddresses: [{ blockchain: "bsc" }] } }), "unexpected_deposit");
  refuses(signed(credit, { echo: { dry: false } }), "unexpected_deposit");
});

test("rejects added fees, rebates, insurance and custom messages", () => {
  const extras = { appFees: [{ recipient: "x.near", fee: 100 }], rebates: [{ recipient: "x.near", share: 100 }], insured: true, depositMode: "MEMO", customRecipientMsg: "x", somethingNew: "x" };
  for (const [key, value] of Object.entries(extras)) {
    const reply = signed(credit, { echo: { [key]: value } });
    genuine(reply);
    refuses(reply, "unexpected_field");
  }
  refuses(signed(credit, { quote: { customRecipientMsg: "x" } }), "unexpected_field");
  assert.ok(check(signed(credit, { echo: { appFees: [], rebates: [], insured: false, partnerId: "p" } })));
});

test("rejects forged, tampered and unreadable replies", () => {
  assert.throws(() => checkDryQuote(credit, signed(credit), { now }), { code: "bad_signature" }, "only 1Click's own key is trusted by default");
  const cheaper = signed(credit);
  cheaper.quote = { ...cheaper.quote, amountIn: "10009547524752475248" };
  refuses(cheaper, "bad_signature");
  for (const signature of ["ed25519:nonsense", 1, undefined]) refuses({ ...signed(credit), signature }, "bad_signature");
  for (const reply of [undefined, null, "text", [], {}, { quote: {} }, { ...signed(credit), quoteRequest: null }]) refuses(reply, "malformed");
});

test("rejects stale, future and expired quotes", () => {
  for (const timestamp of [new Date(now - 121_000).toISOString(), new Date(now + 31_000).toISOString(), "not a date"]) refuses(signed(credit, { timestamp }), "stale");
  const expired = { ...credit, deadline: new Date(now).toISOString() };
  refuses(signed(expired), "stale", expired);
});

test("rejects amounts that are inexact, inconsistent or not safe integers", () => {
  const bad = [
    { amountOut: "9999999" }, { minAmountOut: "9999999" }, { minAmountIn: "10109643000000000001" }, { amountIn: "0" }, { amountIn: "-5" }, { amountIn: "1.5" },
    { amountIn: "1e19" }, { amountIn: "0x10" }, { amountIn: 10109643000000000000 }, { amountIn: "340282366920938463463374607431768211456" }, { amountIn: undefined },
  ];
  for (const quote of bad) refuses(signed(credit, { quote }), "unsafe_amount");
  const input = cases[1].route;
  refuses(signed(input, { quote: { amountIn: "10000000000000000001" } }), "unsafe_amount", input);
  const flexible = { ...credit, swapType: QuoteRequest.swapType.FLEX_INPUT };
  refuses(signed(flexible), "route_not_allowed", flexible);
});

const secret = "synthetic-partner-key";
const replyWith = (status: number, body: string) => (async () => new Response(body, { status })) as typeof fetch;

test("all seven groups pass with a matching provider, always dry and with per-request credentials", async () => {
  assert.deepEqual([...new Set(cases.map((c) => c.name[0]))], ["1", "2", "3", "4", "5", "6", "7"]);
  const sent: { key: string | null; auth: string | null; body: any; url: string }[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    const body = JSON.parse(String(init.body));
    sent.push({ key: headers.get("x-api-key"), auth: headers.get("authorization"), body, url });
    assert.equal(init.redirect, "error");
    const { dry: _, ...route } = body;
    return Response.json(signed(route), { status: 201 });
  }) as unknown as typeof fetch;
  await Promise.all(cases.map((c, i) => dryQuote(c.route, { fetch: fake, managerKey, partnerKey: c.anonymous ? undefined : `${secret}-${i}` })));
  assert.equal(sent.length, cases.length);
  sent.forEach((s, i) => {
    assert.equal(s.url, "https://1click.chaindefuser.com/v0/quote");
    assert.equal(s.body.dry, true);
    assert.equal(s.key, cases[i].anonymous ? null : `${secret}-${i}`);
    assert.equal(s.auth, null);
  });
});

test("a deposit quote above the client's agreed maximum is refused", async () => {
  const fetch = (async () => Response.json(signed(credit))) as unknown as typeof globalThis.fetch;
  const bound = { kind: "deposit", merchant: credit.recipient, payer: credit.refundTo, maxInput: "10109643000000000000" } as const;
  const opts = { fetch, managerKey, partnerKey: secret };
  assert.equal((await dryQuote(credit, { ...opts, bound })).amountIn, bound.maxInput);
  await assert.rejects(dryQuote(credit, { ...opts, bound: { ...bound, maxInput: "10109642999999999999" } }), { code: "too_expensive" });
});

test("a caller cannot turn off dry mode or slip in extra fields", async () => {
  let body: any;
  const fake = (async (_: string, init: RequestInit) => ((body = JSON.parse(String(init.body))), Response.json(signed(credit)))) as unknown as typeof fetch;
  await dryQuote({ ...credit, dry: false, appFees: [{ recipient: "x.near", fee: 1 }] } as DryRoute, { fetch: fake, managerKey, partnerKey: secret });
  assert.equal(body.dry, true);
  assert.equal("appFees" in body, false);
});

test("provider failures give a fixed error, make one attempt and never leak the reply or the key", async () => {
  const leak = JSON.stringify({ message: `bad token ${secret} for merchant.example.near` });
  const failures: [typeof fetch, string][] = [
    [replyWith(401, leak), "unauthorized"], [replyWith(403, leak), "unauthorized"], [replyWith(400, leak), "rejected"], [replyWith(429, leak), "unavailable"],
    [replyWith(500, leak), "unavailable"], [replyWith(200, "<html>" + leak), "malformed"], [replyWith(200, leak), "malformed"],
    [(async () => { throw new Error(leak); }) as typeof fetch, "unavailable"],
  ];
  for (const [answer, code] of failures) {
    let calls = 0;
    const counted = ((...a: Parameters<typeof fetch>) => (calls++, answer(...a))) as typeof fetch;
    const e = await dryQuote(credit, { fetch: counted, managerKey, partnerKey: secret }).then(() => assert.fail("accepted"), (e) => e);
    assert.ok(e instanceof OneClickError);
    assert.equal(e.code, code);
    assert.doesNotMatch(`${e.stack} ${JSON.stringify(e)} ${e.cause}`, /synthetic-partner-key|merchant\.example/);
    assert.equal(calls, 1, "no retry and no public fallback");
  }
});

test("a slow provider times out", async () => {
  const hang = ((_: string, init: RequestInit) => new Promise((_r, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason)))) as unknown as typeof fetch;
  // AbortSignal.timeout does not keep Node alive by itself.
  const alive = setTimeout(() => {}, 5_000);
  await assert.rejects(dryQuote(credit, { fetch: hang, partnerKey: secret, timeoutMs: 20 }), { code: "timeout" });
  clearTimeout(alive);
});

test("a confidential quote without a partner key, or with an expired deadline, is never sent", async () => {
  const never = (async () => assert.fail("sent a request")) as unknown as typeof fetch;
  await assert.rejects(dryQuote(credit, { fetch: never }), { code: "unauthorized" });
  await assert.rejects(dryQuote({ ...credit, deadline: "2020-01-01T00:00:00Z" }, { fetch: never, partnerKey: secret }), { code: "stale" });
  const bound = { kind: "deposit", merchant: credit.recipient, payer: credit.refundTo, maxInput: "10109643000000000000" } as const;
  for (const change of [{ amount: "200000001" }, { recipient: "other.near" }, { confidentiality: QuoteRequest.confidentiality.PUBLIC }])
    await assert.rejects(dryQuote({ ...credit, ...change }, { fetch: never, partnerKey: secret, bound }), { code: "route_not_allowed" });
  await assert.rejects(dryQuote({ ...credit, amount: "1.5" }, { fetch: never, partnerKey: secret }), { code: "unsafe_amount" });
});

test("route tokens must match by exact id, chain, contract and decimals", async () => {
  const list = (tokens: unknown) => ({ fetch: replyWith(200, JSON.stringify(tokens)) });
  await checkRouteTokens(list([{ assetId: "other" }, { ...BSC_USDT, price: 1 }, NEAR_USDC]));
  for (const change of [{ decimals: 6 }, { decimals: "18" }, { blockchain: "eth" }, { contractAddress: "0x0" }, { assetId: "nep141:other" }])
    await assert.rejects(checkRouteTokens(list([{ ...BSC_USDT, ...change }, NEAR_USDC])), { code: "token_mismatch" });
  await assert.rejects(checkRouteTokens(list([BSC_USDT, BSC_USDT, NEAR_USDC])), { code: "token_mismatch" });
  await assert.rejects(checkRouteTokens(list({})), { code: "malformed" });
});

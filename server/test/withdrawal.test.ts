import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteHash } from "@defuse-protocol/one-click-sdk-typescript";
import { KeyPair, baseEncode } from "near-api-js";
import { BSC_USDT, NEAR_USDC } from "../oneclick.ts";
import { checkWithdrawalIntent, previewWithdrawal, type Payment } from "../withdrawal.ts";
import { assertHarmless } from "../../web/src/lib/signing.ts";

// Synthetic accounts, a throwaway provider key and a fake provider. No network.
const now = Date.parse("2026-12-22T12:00:00.000Z");
const TOKEN = `imt:51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe:${NEAR_USDC.assetId}`;
const payment: Payment = { account: "merchant.example.near", depositAddress: "a".repeat(64), amount: "5000000", deadline: now + 600_000 };
const transfer = { intent: "transfer", receiver_id: payment.depositAddress, tokens: { [TOKEN]: payment.amount } };
const body = { deadline: "2026-12-22T12:05:00.000Z", intents: [transfer] as unknown[], signer_id: payment.account };
const payload = { message: JSON.stringify(body), nonce: Buffer.alloc(32, 1).toString("base64"), recipient: "intents.far" };
const intent = { standard: "nep413", payload };
const withBody = (changes: object) => ({ ...intent, payload: { ...payload, message: JSON.stringify({ ...body, ...changes }) } });
const withTransfer = (changes: object) => withBody({ intents: [{ ...transfer, ...changes }] });

test("accepts only one transfer of exactly the quoted amount to exactly the quoted deposit address", () => {
  assert.deepEqual(checkWithdrawalIntent(payment, intent, now), payload);
  assert.deepEqual(checkWithdrawalIntent(payment, { ...intent, payload: { ...payload, callbackUrl: null } }, now), payload);
});

test("refuses a payload that differs from what the merchant was shown in any way", () => {
  const cases: Record<string, unknown> = {
    "another receiver": withTransfer({ receiver_id: "b".repeat(64) }),
    "more money": withTransfer({ tokens: { [TOKEN]: "5000001" } }),
    "a number amount": withTransfer({ tokens: { [TOKEN]: 5000000 } }),
    "a second token": withTransfer({ tokens: { [TOKEN]: payment.amount, "nep141:wrap.near": "1" } }),
    "the public token": withTransfer({ tokens: { [NEAR_USDC.assetId]: payment.amount } }),
    "another minter": withTransfer({ tokens: { [TOKEN.replace("51e8", "51e9")]: payment.amount } }),
    "a memo": withTransfer({ memo: "x" }),
    "a contract call": withTransfer({ msg: "{}" }),
    "another action": withTransfer({ intent: "ft_withdraw" }),
    "an extra action": withBody({ intents: [transfer, { intent: "add_public_key", public_key: "ed25519:x" }] }),
    "a repeated transfer": withBody({ intents: [transfer, transfer] }),
    "no action": withBody({ intents: [] }),
    "another signer": withBody({ signer_id: "other.near" }),
    "an extra field": withBody({ note: "x" }),
    "an expired deadline": withBody({ deadline: new Date(now).toISOString() }),
    "a deadline after the quote's": withBody({ deadline: new Date(payment.deadline + 1).toISOString() }),
    "an unreadable deadline": withBody({ deadline: "soon" }),
    "the public contract": { ...intent, payload: { ...payload, recipient: "intents.near" } },
    "a callback": { ...intent, payload: { ...payload, callbackUrl: "https://evil.example" } },
    "a short nonce": { ...intent, payload: { ...payload, nonce: "AAAA" } },
    "a non-canonical nonce": { ...intent, payload: { ...payload, nonce: payload.nonce + "\n" } },
    "another standard": { ...intent, standard: "erc191" },
    "an extra payload field": { ...intent, payload: { ...payload, extra: 1 } },
    // JSON readers disagree on repeated keys, so none are allowed.
    "a repeated key": { ...intent, payload: { ...payload, message: payload.message.replace('"signer_id"', '"signer_id":"other.near","signer_id"') } },
    "not JSON": { ...intent, payload: { ...payload, message: "hello" } },
    "a JSON null": { ...intent, payload: { ...payload, message: "null" } },
    "nothing": undefined,
  };
  for (const [name, bad] of Object.entries(cases)) assert.throws(() => checkWithdrawalIntent(payment, bad, now), { code: "intent_mismatch" }, name);
});

// ---- preview

const provider = KeyPair.fromRandom("ed25519");
const DEST = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"; // the EIP-55 example address
function preview(input: object, change: (reply: any) => void = () => {}) {
  const sent: any[] = [];
  const fake = (async (_url: string, init: RequestInit) => {
    const quoteRequest = JSON.parse(String(init.body));
    sent.push(quoteRequest);
    const reply: any = {
      correlationId: "synthetic", timestamp: new Date().toISOString(), signature: "", quoteRequest,
      quote: {
        amountIn: quoteRequest.amount, amountInFormatted: "5", amountInUsd: "5", minAmountIn: quoteRequest.amount,
        amountOut: "4900000000000000000", amountOutFormatted: "4.9", amountOutUsd: "4.9", minAmountOut: "4850000000000000000", timeEstimate: 60, withdrawFee: "80000000000000000",
      },
    };
    change(reply);
    reply.signature = "ed25519:" + baseEncode(provider.sign(new TextEncoder().encode(quoteHash(reply))).signature);
    return Response.json(reply);
  }) as unknown as typeof fetch;
  const run = previewWithdrawal({ account: payment.account, destination: DEST, amount: "5", available: "7000000", ...input } as any, { fetch: fake, partnerKey: "synthetic", managerKey: provider.getPublicKey().toString() });
  return { run, sent };
}

test("the preview asks for a dry private-to-BSC quote that refunds to the merchant's own private balance", async () => {
  const { run, sent } = preview({});
  const p = await run;
  assert.doesNotThrow(() => assertHarmless("withdrawal-test", payment.account, p.request)); // the page runs this before the wallet opens
  assert.equal(sent.length, 1);
  const { deadline, ...route } = sent[0];
  assert.ok(Date.parse(deadline) > Date.now());
  assert.deepEqual(route, {
    dry: true, swapType: "EXACT_INPUT", slippageTolerance: 100, originAsset: NEAR_USDC.assetId, depositType: "CONFIDENTIAL_INTENTS", destinationAsset: BSC_USDT.assetId,
    amount: "5000000", refundTo: payment.account, refundType: "CONFIDENTIAL_INTENTS", recipient: DEST, recipientType: "DESTINATION_CHAIN", confidentiality: "basic",
  });
  assert.deepEqual({ ...p.shown, deadline: 0 }, { account: payment.account, destination: DEST, amount: "5000000", expectedOut: "4900000000000000000", minOut: "4850000000000000000", withdrawFee: "80000000000000000", enough: true, deadline: 0 });
});

test("the simulated payload can't pay anyone: it goes back to the signer and its nonce is invalid on purpose", async () => {
  const { request, simulated } = await preview({}).run;
  assert.equal(simulated, true);
  const message = JSON.parse(request.message);
  assert.equal(message.intents[0].receiver_id, message.signer_id);
  assert.equal(Buffer.from(request.nonce, "base64").subarray(5, 9).toString("hex"), "00000000", "no valid contract salt");
  assert.ok(Date.parse(message.deadline) - Date.now() <= 300_000);
});

test("a quote for another destination, amount, asset or mode is refused, even if the provider signed it", async () => {
  const changes: [object, string][] = [
    [{ recipient: "0x0000000000000000000000000000000000000bad" }, "route_mismatch"], [{ amount: "5000001" }, "route_mismatch"],
    [{ destinationAsset: "nep141:other" }, "route_mismatch"], [{ refundTo: "other.near" }, "route_mismatch"], [{ confidentiality: "public" }, "mode_mismatch"], [{ appFees: [{ recipient: "x", fee: 1 }] }, "unexpected_field"],
  ];
  for (const [change, code] of changes) await assert.rejects(preview({}, (r) => Object.assign(r.quoteRequest, change)).run, { code });
  for (const fee of ["-1", 1]) await assert.rejects(preview({}, (r) => (r.quote.withdrawFee = fee)).run, { code: "unsafe_amount" });
});

test("bad addresses and amounts never reach the provider, and a short balance is reported", async () => {
  const bad: [object, string][] = [
    ...["", "0x123", DEST.slice(2), DEST.replace("5aA", "5AA"), "0x" + "0".repeat(40), "0x55d398326f99059ff775485246999027b3197955", "merchant.near", 5].map((destination) => [{ destination }, "bad_destination"] as [object, string]),
    ...["", "0", "0.0", "-1", "1e3", "1.0000001", "1,5", " 1", "9".repeat(13), 5, null].map((amount) => [{ amount }, "bad_amount"] as [object, string]),
  ];
  for (const [input, code] of bad) {
    const { run, sent } = preview(input);
    await assert.rejects(run, { code }, JSON.stringify(input));
    assert.equal(sent.length, 0);
  }
  assert.equal((await preview({ available: "4999999" }).run).shown.enough, false);
  assert.equal((await preview({ available: "5000000", destination: DEST.toLowerCase() }).run).shown.enough, true);
});

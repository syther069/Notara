import { test } from "node:test";
import assert from "node:assert/strict";
import { ApiError } from "./api.ts";
import { assertWithdrawal, MaybeSent, signAndSend, startWithdrawal, type RealWithdrawal } from "./privateWithdraw.ts";

const T = Date.parse("2026-12-26T12:00:00.000Z");
const me = "merchant.example.near", box = "a".repeat(64), to = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const TOKEN = "imt:51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe:nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1";
const shown: RealWithdrawal = {
  id: "wd_1", state: "ready", createdAt: "", destination: to, amount: "5000000",
  terms: { account: me, destination: to, depositAddress: box, amount: "5000000", expectedOut: "4950000000000000000", minOut: "4900000000000000000", withdrawFee: null, refundFee: null, closes: T + 900_000, signBy: T + 780_000, knownBy: T + 1_500_000 },
};
const transfer = { intent: "transfer", receiver_id: box, tokens: { [TOKEN]: "5000000" } };
const body = { deadline: new Date(T + 600_000).toISOString(), intents: [transfer] as object[], signer_id: me };
const good = { message: JSON.stringify(body), nonce: Buffer.alloc(32, 1).toString("base64"), recipient: "intents.far" };
const say = (change: object) => ({ ...good, message: JSON.stringify({ ...body, ...change }) });
const pay = (change: object) => say({ intents: [{ ...transfer, ...change }] });

test("only the withdrawal on screen may go to the wallet", () => {
  assert.doesNotThrow(() => assertWithdrawal(me, shown, good, T));
  // The order of the fields is the provider's choice.
  assert.doesNotThrow(() => assertWithdrawal(me, shown, { ...good, message: JSON.stringify({ signer_id: me, deadline: body.deadline, intents: [{ tokens: transfer.tokens, receiver_id: box, intent: "transfer" }] }) }, T));
  const texts: Record<string, { message: string; nonce: string; recipient: string }> = {
    "another signer": say({ signer_id: "thief.near" }), "another address": pay({ receiver_id: "b".repeat(64) }), "more money": pay({ tokens: { [TOKEN]: "5000001" } }), "a number": pay({ tokens: { [TOKEN]: 5000000 } }),
    "another token": pay({ tokens: { [TOKEN.replace("51e8", "51e9")]: "5000000" } }), "a second token": pay({ tokens: { ...transfer.tokens, x: "1" } }), "another action": pay({ intent: "ft_withdraw" }), "a memo": pay({ memo: "x" }),
    "a second action": say({ intents: [transfer, transfer] }), "no action": say({ intents: [] }), "an extra field": say({ note: "x" }), "it has ended": say({ deadline: new Date(T).toISOString() }), "it ends after the address": say({ deadline: new Date(T + 900_001).toISOString() }),
    "no end": say({ deadline: "soon" }), "another contract": { ...good, recipient: "intents.near" }, "a short number": { ...good, nonce: "AAAA" }, "not JSON": { ...good, message: "hello" }, "null": { ...good, message: "null" },
    "a hidden second signer": { ...good, message: good.message.replace('"signer_id"', '"signer_id":"thief.near","signer_id"') },
    "a hidden second amount": { ...good, message: good.message.replace(`"${TOKEN}"`, `"${TOKEN}":"9","${TOKEN}"`) },
  };
  for (const [name, r] of Object.entries(texts)) assert.throws(() => assertWithdrawal(me, shown, r, T), /Nothing was signed/, name);
  const screens: Record<string, RealWithdrawal> = {
    "no terms": { ...shown, terms: undefined }, "someone else's": { ...shown, terms: { ...shown.terms!, account: "thief.near" } },
    "another payout address": { ...shown, terms: { ...shown.terms!, destination: "0x1111111111111111111111111111111111111111" } }, "another amount": { ...shown, amount: "4000000" },
  };
  for (const [name, w] of Object.entries(screens)) assert.throws(() => assertWithdrawal(me, w, good, T), /Nothing was signed/, name);
});

test("terms for anything but what was typed are refused", async () => {
  const get = async () => shown;
  assert.equal(await startWithdrawal(me, { destination: to, amount: "5" }, get), shown);
  for (const typed of [{ destination: to, amount: "5.000001" }, { destination: to.toLowerCase(), amount: "5" }, { destination: to, amount: "50" }]) await assert.rejects(startWithdrawal(me, typed, get), /don't match what you entered/);
});

/** A wallet and a server that count what they were asked. */
function world(over: { send?: () => Promise<RealWithdrawal>; text?: object; signer?: string; wallet?: () => void } = {}) {
  const seen = { signed: 0, sent: [] as object[], shown: [] as string[] };
  const text = { ...good, message: JSON.stringify({ ...body, deadline: new Date(Date.now() + 60_000).toISOString() }), ...over.text };
  const live = { ...shown, terms: { ...shown.terms!, closes: Date.now() + 900_000 } };
  const run = () => signAndSend(me, live, {
    sign: async (request) => { const r = await request(over.signer ?? me); over.wallet?.(); seen.signed++; assert.deepEqual(r, text); return { accountId: me, publicKey: "ed25519:k", signature: "s" }; },
    onText: (t) => seen.shown.push(t),
    text: async () => ({ request: text }),
    send: async (b) => { seen.sent.push(b); return over.send ? over.send() : { ...live, state: "sending" as const }; },
  });
  return { seen, run, text };
}

test("signs once, sends the signature once and shows the text first", async () => {
  const { seen, run, text } = world();
  const [first, second] = await Promise.allSettled([run(), run()]);
  assert.equal(first.status === "fulfilled" && first.value.state, "sending");
  assert.match(String(second.status === "rejected" && second.reason), /already/, "a double click does nothing");
  assert.deepEqual([seen.signed, seen.shown], [1, [text.message]]);
  assert.deepEqual(seen.sent, [{ account: me, id: "wd_1", publicKey: "ed25519:k", signature: "s" }]);
});

test("a wrong account, a changed text or a closed wallet sends nothing", async () => {
  for (const over of [{ signer: "other.near" }, { text: { recipient: "intents.near" } }, { wallet: () => { throw new Error("User rejected"); } }]) {
    const { seen, run } = world(over);
    await assert.rejects(run());
    assert.deepEqual([seen.signed, seen.sent.length], [0, 0]);
    await assert.rejects(run(), (e: Error) => !/already/.test(e.message), "and it can be tried again");
  }
});

test("only a refusal with a reason means it wasn't sent", async () => {
  const fails = (e: unknown) => world({ send: async () => { throw e; } }).run();
  await assert.rejects(fails(new ApiError(409, "No", "too_late")), { code: "too_late" });
  for (const e of [new ApiError(0, "Couldn't reach Notara's server"), new ApiError(500, "Something went wrong"), new ApiError(504, "Notara's server didn't respond"), new Error("x")]) await assert.rejects(fails(e), MaybeSent);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { assertHarmless } from "./signing.ts";
import { loginMessage } from "../../../server/private-session.ts";

const me = "merchant.example.near";
const until = Date.parse("2026-12-23T12:05:00.000Z");
const login = { message: loginMessage(me, until), recipient: "intents.near" };
const deadline = new Date(until).toISOString();
const text = (body: object) => JSON.stringify({ deadline, intents: [], signer_id: me, ...body });
const pay = (receiver_id: string, extra = {}) => ({ intent: "transfer", receiver_id, tokens: { "imt:x": "5" }, ...extra });

test("the server's own sign-in text may go to the wallet", () => {
  assert.doesNotThrow(() => assertHarmless("sign-in", me, login));
});

test("a sign-in text that could do anything never reaches the wallet", () => {
  const cases: Record<string, { message: string; recipient: string }> = {
    "a transfer": { ...login, message: text({ intents: [pay("thief.near")] }) },
    "a transfer to myself": { ...login, message: text({ intents: [pay(me)] }) },
    "a second list hidden by a repeated name": { ...login, message: `{"deadline":"${deadline}","intents":[${JSON.stringify(pay("thief.near"))}],"intents":[],"signer_id":"${me}"}` },
    "another account": { ...login, message: loginMessage("other.near", until) },
    "an extra field": { ...login, message: text({ note: "x" }) },
    "no deadline": { ...login, message: JSON.stringify({ intents: [], signer_id: me }) },
    "another contract": { ...login, recipient: "intents.far" },
    "not JSON": { ...login, message: "hello" },
    "null": { ...login, message: "null" },
  };
  for (const [name, r] of Object.entries(cases)) assert.throws(() => assertHarmless("sign-in", me, r), /Nothing was signed/, name);
});

test("the withdrawal test may only pay the signer back", () => {
  const r = (intents: object[], recipient = "intents.far") => ({ message: text({ intents }), recipient });
  assert.doesNotThrow(() => assertHarmless("withdrawal-test", me, r([pay(me)])));
  for (const bad of [r([pay("thief.near")]), r([pay(me), pay("thief.near")]), r([pay(me, { memo: "x" })]), r([]), r([pay(me)], "intents.near")])
    assert.throws(() => assertHarmless("withdrawal-test", me, bad), /Nothing was signed/);
});

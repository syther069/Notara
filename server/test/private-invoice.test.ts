import { test } from "node:test";
import assert from "node:assert/strict";
import { KeyPair } from "near-api-js";
import { sign } from "near-sign-verify";
import { privateTerms, privateTermsMessage, verifyPrivateTerms, type PrivateTerms } from "../private-invoice.ts";

const NOW = Date.parse("2026-12-24T12:00:00.000Z");
const raw = { payer: "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed", amount: "99.50", description: " Logo design ", dueDate: "2026-12-31" };
const merchant = "merchant.example.near";

test("the merchant signs every term, in words they can read", () => {
  const t = privateTerms(raw, merchant, NOW);
  assert.deepEqual(t, { merchant, payer: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", amount: "99500000", description: "Logo design", dueDate: "2026-12-31", expires: "2027-01-31T00:00:00.000Z" });
  assert.equal(
    privateTermsMessage(t),
    `Notara private invoice, version 1
Pay to: merchant.example.near, private NEAR Intents balance
Only for: 0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed on BNB Smart Chain
Amount: 99.5 USDC
For: Logo design
Due: 2026-12-31
Payable until: 2027-01-31T00:00:00.000Z
Network: mainnet
Route: basic confidential, exact amount received
Client pays with: nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near
You receive: nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1`,
  );
  // Sent back with the signature a little later, the same details give the same text.
  assert.equal(privateTermsMessage(privateTerms({ ...raw, expires: t.expires }, merchant, NOW + 60_000)), privateTermsMessage(t));
  const changes: Partial<PrivateTerms>[] = [{ merchant: "other.near" }, { payer: "0x1111111111111111111111111111111111111111" }, { amount: "99500001" }, { description: "Logo" }, { dueDate: "2027-01-01" }, { dueDate: undefined }, { expires: "2027-02-01T00:00:00.000Z" }];
  for (const c of changes) assert.notEqual(privateTermsMessage({ ...t, ...c }), privateTermsMessage(t), JSON.stringify(c));
  assert.equal(privateTerms({ ...raw, dueDate: undefined }, merchant, NOW).expires, "2027-01-23T12:00:00.000Z");
});

test("terms that are wrong or could be misread are refused in plain words", () => {
  for (const [change, why] of [
    [{ payer: "client.near" }, /BNB Smart Chain/], [{ payer: undefined }, /BNB Smart Chain/], [{ payer: "0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed" }, /BNB Smart Chain/],
    [{ amount: "0" }, /amount/], [{ amount: 5 }, /amount/], [{ amount: undefined }, /amount/], [{ amount: "200.000001" }, /200 USDC/],
    [{ description: "" }, /what the invoice is for/], [{ description: "x".repeat(201) }, /200 characters/],
    [{ description: "Logo\nAmount: 1 USDC" }, /one line/], [{ description: "Logo\u2028Due: 2027" }, /one line/], [{ description: "Logo \u202etxt" }, /one line/],
    [{ dueDate: "2026-02-30" }, /real date/], [{ dueDate: "2020-01-01" }, /past/],
    [{ expires: "2026-12-24T12:00:00.000Z" }, /expired/], [{ expires: "2030-01-01T00:00:00.000Z" }, /expired/], [{ expires: "soon" }, /expired/], [{ expires: 5 }, /expired/],
  ] as const) assert.throws(() => privateTerms({ ...raw, ...change }, merchant, NOW), { name: "Error", message: why }, JSON.stringify(change));
});

test("a signature counts for the merchant's own key, these terms and ten minutes", async (t) => {
  const key = KeyPair.fromRandom("ed25519");
  const terms = privateTerms(raw, merchant, NOW);
  const token = (message = privateTermsMessage(terms), signer = key, o: object = {}) => sign(message, { signer: signer.toString() as any, accountId: merchant, recipient: "notara", ...o } as any);
  const mine = key.getPublicKey().toString();
  t.mock.method(globalThis, "fetch", async (_: string, init: RequestInit) => {
    const { params } = JSON.parse(String(init.body));
    return Response.json(params.public_key === mine ? { result: { permission: "FullAccess" } } : { error: { cause: { name: "UNKNOWN_ACCESS_KEY" }, message: "access key does not exist" } });
  });
  assert.equal((await verifyPrivateTerms(await token(), terms)).length, 32);
  await assert.rejects(verifyPrivateTerms(await token(), { ...terms, amount: "1" }), /doesn't match/);
  await assert.rejects(verifyPrivateTerms(await token(undefined, undefined, { recipient: "other" }), terms), /Recipient/);
  await assert.rejects(verifyPrivateTerms(await token(undefined, KeyPair.fromRandom("ed25519")), terms), /doesn't belong/);
  await assert.rejects(verifyPrivateTerms(await token(undefined, undefined, { accountId: "other.near" }), terms), /Signed by other\.near/);
  for (const none of [undefined, "", "x"]) await assert.rejects(verifyPrivateTerms(none, terms), /Signature check failed/);
  const real = Date.now;
  const signed = await token();
  t.mock.method(Date, "now", () => real() + 601_000);
  await assert.rejects(verifyPrivateTerms(signed, terms), /too old/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { KeyPair } from "near-api-js";
import { sign } from "near-sign-verify";
import { signedText } from "../nep413.ts";
import { NEAR_USDC } from "../oneclick.ts";

// The real router, with the chain and the provider faked at fetch. No request leaves the machine.
process.env.VERCEL = "1"; // index.ts must not start its own listener
delete process.env.NOTARA_CONFIDENTIAL;
delete process.env.DATABASE_URL;
delete process.env.NOTARA_DATA_KEY;
process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-http-"));
const { app } = await import("../index.ts");
const host = createServer(app);
const port = await new Promise<number>((r) => host.listen(0, "127.0.0.1", () => r((host.address() as AddressInfo).port)));

const post = (path: string, body: unknown, headers: Record<string, string> = {}) => ask(`/session${path}`, body, headers);
const ask = (path: string, body: unknown, headers: Record<string, string> = {}, method = "POST") =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; text: string; json: any; cookie: string }>((resolve, reject) => {
    const r = request({ port, host: "127.0.0.1", path: path.startsWith("/api/") ? path : `/api/confidential${path}`, method, headers: { "content-type": "application/json", ...headers } }, async (res) => {
      let text = "";
      for await (const c of res) text += c;
      resolve({ status: res.statusCode!, headers: res.headers, text, json: JSON.parse(text), cookie: res.headers["set-cookie"]?.[0] ?? "" });
    });
    r.on("error", reject);
    r.end(method === "GET" ? undefined : JSON.stringify(body));
  });

test("private session over HTTP: off by default, then sign in, read and sign out without exposing a token", async (t) => {
  t.after(() => host.close());
  // Requests are counted per ten minutes by the clock, so don't start right before a new ten minutes.
  const untilNext = 600_000 - (Date.now() % 600_000);
  if (untilNext < 15_000) await new Promise((r) => setTimeout(r, untilNext));
  for (const path of ["/challenge", "", "/balance", "/withdrawal", "/withdrawal/test", "/end"]) assert.equal((await post(path, { account: "alice.near" })).status, 404);

  process.env.NOTARA_CONFIDENTIAL = "1";
  for (const path of ["/session/challenge", "/session", "/client/challenge", "/invoices/list"]) assert.equal((await ask(path, { account: "alice.near" })).status, 503, "no storage key, no private payments");
  process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; for (const k of ["NOTARA_CONFIDENTIAL", "NOTARA_PAUSE_DEPOSITS", "NOTARA_REAL_PAYMENTS", "ONECLICK_JWT"]) delete process.env[k]; });
  for (const k of ["NOTARA_PAUSE_DEPOSITS", "NOTARA_REAL_PAYMENTS"]) delete process.env[k];
  process.env.ONECLICK_JWT = "SYNTHETIC-PARTNER-KEY";
  const views: string[] = [];
  const quotes: { body: any; key: string }[] = [];
  let providerSays = (_body: any): object => ({ message: "CANARY-provider" });
  /** Addresses the provider was asked about, and what it says about their money. */
  const checks: string[] = [];
  let money = "PENDING_DEPOSIT";
  /** The rest of a reply about a payment that arrived, and the chain's records of it. */
  let arrived: (depositAddress: string) => object = () => ({});
  const chain: Record<string, unknown> = {};
  let registered = false;
  globalThis.fetch = (async (url: any, init: any) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes("bnbchain")) return Response.json({ result: chain[body.params[0]] ?? null });
    if (u.includes("rpc")) {
      const p = body.params;
      views.push(p.method_name ?? p.request_type);
      if (p.request_type === "view_access_key") return Response.json({ result: { permission: "FullAccess" } });
      if (p.request_type === "view_account") return Response.json({ result: { amount: "1", code_hash: "11111111111111111111111111111111", storage_usage: 1, block_height: 1 } });
      assert.equal(p.account_id, "intents.near");
      const value = p.method_name === "current_salt" ? "e110f317" : registered;
      return Response.json({ result: { result: [...Buffer.from(JSON.stringify(value))] } });
    }
    if (u.endsWith("/v0/quote")) {
      quotes.push({ body, key: init.headers["x-api-key"] });
      return Response.json(providerSays(body));
    }
    if (u.includes("/v0/status")) {
      const depositAddress = new URL(u).searchParams.get("depositAddress")!;
      checks.push(depositAddress);
      return Response.json({ status: money, quoteResponse: { quote: { depositAddress, note: "CANARY-status" } }, ...(money === "SUCCESS" && arrived(depositAddress)) });
    }
    if (u.endsWith("/auth/authenticate")) return Response.json({ accessToken: "ACCESS-SECRET", refreshToken: "REFRESH-SECRET", expiresIn: 3600, refreshExpiresIn: 2_592_000 });
    return Response.json({ balances: [{ tokenId: NEAR_USDC.assetId, available: "12345678901234567890", source: "private" }] });
  }) as typeof fetch;

  const key = KeyPair.fromRandom("ed25519");
  const start = async (headers: Record<string, string> = {}) => {
    const c = await post("/challenge", { account: "alice.near" }, headers);
    assert.equal(c.status, 200);
    assert.deepEqual(Object.keys(c.json).sort(), ["message", "nonce", "recipient"], "the cookie's id is not in the body");
    const hash = signedText({ ...c.json, nonce: Buffer.from(c.json.nonce, "base64") });
    return { cookie: c.cookie.split(";")[0], answer: { publicKey: key.getPublicKey().toString(), signature: Buffer.from(key.sign(hash).signature).toString("base64") } };
  };

  const first = await start();
  const unregistered = await post("", first.answer, { cookie: first.cookie });
  assert.deepEqual([unregistered.status, unregistered.json.code], [409, "key_not_registered"]);
  assert.deepEqual(views, ["current_salt", "has_public_key", "view_access_key"], "nothing but reads");

  registered = true;
  const second = await start();
  const opened = await post("", second.answer, { cookie: second.cookie });
  assert.equal(opened.status, 201);
  assert.match(opened.cookie, /^notara_private=[\w-]{43}; Path=\/api\/confidential; HttpOnly; SameSite=Strict; Max-Age=28800$/);
  assert.equal(opened.headers["cache-control"], "no-store");
  const cookie = opened.cookie.split(";")[0];
  assert.notEqual(cookie, second.cookie);

  const balance = await post("/balance", { account: "alice.near" }, { cookie });
  assert.equal(balance.json.available, "12345678901234567890");
  for (const r of [unregistered, opened, balance]) assert.doesNotMatch(r.text + JSON.stringify(r.headers), /SECRET/);

  // The rehearsal needs the session, refuses bad input in plain words and only says whether a signature is good.
  const bad = await post("/withdrawal", { account: "alice.near", destination: "0x1", amount: "1" }, { cookie });
  assert.deepEqual([bad.status, bad.json.code], [400, "bad_destination"]);
  const answer = { account: "alice.near", ...second.answer };
  const unasked = await post("/withdrawal/test", answer, { cookie });
  assert.deepEqual([unasked.status, unasked.json.code], [400, "challenge_expired"], "no test was issued");
  for (const path of ["/withdrawal", "/withdrawal/test"]) assert.equal((await post(path, answer)).status, 401);

  // Private invoices: signed in first, then only your own. Every other answer looks the same.
  const { createInvoice } = await import("../private-store.ts");
  const evm = secp256k1.utils.randomSecretKey();
  const address = "0x" + Buffer.from(keccak_256(secp256k1.getPublicKey(evm, false).subarray(1)).subarray(12)).toString("hex");
  const save = (merchant: string) => createInvoice({ merchant, payer: address, nonce: randomBytes(32), terms: { description: "CANARY" }, deleteAt: Date.now() + 1e9 });
  const [own, foreign] = [await save("alice.near"), await save("bob.near")];
  const read = (id: unknown, headers: Record<string, string> = { cookie }, account = "alice.near") => ask("/invoices/read", { account, id }, headers);
  const found = await read(own);
  assert.deepEqual([found.status, found.json.id, found.json.role, found.json.terms.description], [200, own, "merchant", "CANARY"]);
  assert.deepEqual(Object.keys(found.json).sort(), ["createdAt", "id", "role", "state", "terms"]);
  const list = await ask("/invoices/list", { account: "alice.near" }, { cookie });
  assert.deepEqual(list.json.invoices.map((i: any) => i.id), [own]);
  const headersOf = ({ headers: { date: _, ...h } }: { headers: IncomingHttpHeaders }) => h;
  const nothing = await read("cp_" + "A".repeat(43));
  assert.equal(nothing.status, 404);
  for (const id of [foreign, "INV-0001", "", undefined, null, 5, {}, ["x"]]) {
    const r = await read(id);
    assert.deepEqual([r.status, r.text, headersOf(r)], [404, nothing.text, headersOf(nothing)], JSON.stringify(id));
  }
  const outside = await read(own, {});
  for (const r of [await read(foreign, {}), await read("nope", {}), await read(own, { cookie: "notara_private=" + "A".repeat(43) })]) assert.deepEqual([r.status, r.text], [outside.status, outside.text]);
  assert.equal(outside.status, 401);
  for (const r of [found, list, nothing, outside]) assert.deepEqual([r.headers["cache-control"], r.headers["referrer-policy"]], ["no-store", "no-referrer"]);
  assert.equal((await ask("/invoices/read", { account: "alice.near", id: own }, { cookie, origin: "https://evil.example" })).status, 403);
  assert.equal((await ask(`/invoices/${own}`, {}, { cookie }, "GET")).status, 404, "no id ever belongs in an address");
  assert.equal((await ask(`/api/invoices/${own}`, {}, { cookie }, "GET")).status, 404, "the public routes don't know it");
  for (const step of ["/pay", "/quote"]) assert.equal((await ask(`/api/invoices/${own}${step}`, {}, { cookie })).status, 404);

  // The client's door: their own cookie, one invoice, and the same "not found" for everything else.
  const clientStart = async (id: unknown) => {
    const c = await ask("/client/challenge", { address, id });
    if (c.status !== 200) return { c, opened: c };
    assert.match(c.cookie, /^notara_client=[\w-]{43,2000}; Path=\/api\/confidential; HttpOnly; SameSite=Strict; Max-Age=300$/);
    assert.match(c.json.message, new RegExp(`^127\\.0\\.0\\.1:${port} wants you to sign in`));
    const s = secp256k1.sign(keccak_256(Buffer.from(`\x19Ethereum Signed Message:\n${c.json.message.length}${c.json.message}`)), evm, { prehash: false, format: "recovered" });
    const signature = "0x" + Buffer.concat([s.subarray(1), Buffer.from([s[0] + 27])]).toString("hex");
    return { c, opened: await ask("/client", { signature }, { cookie: c.cookie.split(";")[0] }) };
  };
  const { opened: entered } = await clientStart(own);
  assert.deepEqual([entered.status, entered.text], [201, "{}"]);
  assert.match(entered.cookie, /^notara_client=[\w-]{43}; Path=\/api\/confidential; HttpOnly; SameSite=Strict; Max-Age=28800$/);
  const pass = entered.cookie.split(";")[0];
  const see = (id: unknown, headers: Record<string, string> = { cookie: `${cookie}; ${pass}` }, who: unknown = address) => ask("/invoices/read", { address: who, id }, headers);
  const seen = await see(own);
  assert.deepEqual([seen.status, seen.json.role, seen.json.terms.description], [200, "payer", "CANARY"]);
  for (const r of [await see(foreign), await see("nope"), await see(undefined), await ask("/invoices/list", { address }, { cookie: pass }), (await clientStart("cp_" + "A".repeat(43))).opened, (await clientStart("INV-0001")).opened])
    assert.deepEqual([r.status, r.text, r.cookie], [404, nothing.text, ""], "even this client's other invoice needs its own signature");
  assert.equal((await read(own, { cookie: pass })).status, 401, "a client's cookie is not a merchant's");
  assert.equal((await see(own, { cookie: pass.replace("notara_client", "notara_private") })).status, 401);
  assert.equal((await read(own, { cookie: pass.replace("notara_client", "notara_private") })).status, 401);
  assert.equal((await see(own, { cookie: "x" + pass })).status, 401, "a longer cookie name is another cookie");
  assert.equal((await ask("/client/challenge", { address, id: own }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await see(own, { cookie: pass }, "0x1111111111111111111111111111111111111111")).status, 401);
  assert.equal((await see(own)).status, 401, "a wallet switch ended the session");
  assert.equal((await read(own)).status, 200, "and left the merchant's alone");
  const left = await ask("/client/end", {}, { cookie: pass });
  assert.match(left.cookie, /^notara_client=; .*Max-Age=0/);

  const { rows } = await import("../db.ts");
  // Making one: the merchant's session, then their wallet's signature over the exact terms.
  const entry = { account: "alice.near", payer: address, amount: "12.5", description: "CANARY-NEW" };
  const ready = await ask("/invoices/terms", entry, { cookie });
  assert.equal(ready.status, 200);
  assert.deepEqual(Object.keys(ready.json).sort(), ["expires", "message"]);
  assert.match(ready.json.message, /^Notara private invoice, version 1\nPay to: alice\.near,[^]*Amount: 12\.5 USDC\nFor: CANARY-NEW\n/);
  assert.match((await ask("/invoices/terms", { ...entry, merchant: "bob.near" }, { cookie })).json.message, /Pay to: alice\.near,/, "the request can't name the merchant");
  const token = await sign(ready.json.message, { signer: key.toString() as any, accountId: "alice.near", recipient: "notara" });
  const full = { ...entry, expires: ready.json.expires, token };
  const make = (over: object = {}, headers: Record<string, string> = { cookie }) => ask("/invoices/create", { ...full, ...over }, headers);
  const count = async () => (await rows("select id from private_invoices")).length;
  const before = await count();
  for (const step of ["/invoices/terms", "/invoices/create"]) assert.equal((await ask(step, full, {})).status, 401, "signed in first");
  assert.equal((await make({}, { cookie: pass })).status, 401, "a client can't make one");
  assert.equal((await make({}, { cookie, origin: "https://evil.example" })).status, 403);
  for (const over of [{ amount: "12.6" }, { description: "x" }, { payer: "0x1111111111111111111111111111111111111111" }, { dueDate: new Date().toISOString().slice(0, 10) }, { expires: undefined }, { expires: new Date(Date.parse(full.expires) + 1000).toISOString() }, { amount: "201" }, { token: undefined }, { token: "x" }]) {
    const r = await make(over);
    assert.deepEqual([r.status, /CANARY/.test(r.text)], [400, false], JSON.stringify(over));
  }
  assert.equal(await count(), before, "nothing was saved");
  const both = await Promise.all([make(), make()]);
  assert.deepEqual(both.map((r) => r.status), [201, 201]);
  assert.equal(both[0].json.id, both[1].json.id, "a double click makes one invoice");
  assert.equal(await count(), before + 1);
  const fresh = both[0].json.id;
  const mineNow = await read(fresh);
  assert.deepEqual(mineNow.json.terms, { merchant: "alice.near", payer: mineNow.json.terms.payer, amount: "12500000", description: "CANARY-NEW", expires: full.expires });
  assert.doesNotMatch(mineNow.text, /signature|token|nonce/i, "the signature itself stays on the server");
  const listed = await ask("/invoices/list", { account: "alice.near" }, { cookie });
  assert.match(listed.text, /CANARY-NEW/);
  assert.doesNotMatch(listed.text, /signature|token|nonce/i, "not in the list either");
  const [due] = await rows("select delete_at from private_invoices where id = $1", [fresh]);
  assert.equal(Date.parse(due.delete_at) - Date.parse(full.expires), 30 * 86_400_000);
  // A quote: only for the signed-in client, only for their invoice, and only on the merchant's signed terms.
  const { countUse, saveTested } = await import("../private-store.ts");
  const enter = async (id: string) => (await clientStart(id)).opened.cookie.split(";")[0];
  const buyer = await enter(fresh);
  const price = (body: object = {}, headers: Record<string, string> = { cookie: buyer }) => ask("/invoices/quote", { address, id: fresh, ...body }, headers);
  const paused = await price();
  assert.deepEqual([paused.status, paused.json.code], [503, "paused"], "off until deposits are switched on");
  process.env.NOTARA_PAUSE_DEPOSITS = "0";
  const early = await price();
  assert.deepEqual([early.status, early.json.code], [409, "not_ready"], "the merchant hasn't passed the withdrawal test");
  await saveTested("alice.near", key.getPublicKey().toString(), Date.now());
  for (const r of [await price({ id: own }), await price({ id: foreign }), await price({ id: undefined }), await ask("/invoices/quote", { account: "alice.near", id: fresh }, { cookie })])
    assert.deepEqual([r.status, r.text], [404, nothing.text], "someone else's invoice, or the merchant asking");
  assert.equal((await price({}, {})).status, 401);
  assert.equal((await price({}, { cookie: buyer, origin: "https://evil.example" })).status, 403);
  assert.equal(quotes.length, 0, "none of that reached the provider");
  const plain = await price();
  const stuffed = await price({
    amount: "1", merchant: "thief.near", recipient: "thief.near", refundTo: "0x1111111111111111111111111111111111111111", maxInput: "9".repeat(30), dry: false, confidentiality: "public",
    destinationAsset: "nep141:thief.near", slippageTolerance: 10000, terms: { amount: "1" }, state: "unpaid", signed: true, ready: true, deadline: "2030-01-01T00:00:00.000Z",
  });
  for (const r of [plain, stuffed]) {
    assert.deepEqual([r.status, r.json.code], [502, "malformed"], "the fake provider's reply is not a quote");
    assert.doesNotMatch(r.text + JSON.stringify(r.headers), /PARTNER|CANARY/);
  }
  assert.equal(quotes.length, 2);
  const [asked, askedAgain] = quotes.map(({ body: { deadline: _, ...rest }, key: k }) => ({ ...rest, k }));
  assert.deepEqual(asked, askedAgain, "nothing in the request changes what is asked for");
  assert.deepEqual([asked.dry, asked.amount, asked.recipient, asked.refundTo.toLowerCase(), asked.confidentiality, asked.k], [true, "12500000", "alice.near", address, "basic", "SYNTHETIC-PARTNER-KEY"]);
  assert.ok(Math.abs(Date.parse(quotes[1].body.deadline) - Date.parse(quotes[0].body.deadline)) < 60_000);

  // Paying: a real quote needs its own switch, and a forged one leaves nothing behind.
  const pay = (body: object = {}, headers: Record<string, string> = { cookie: buyer }) => ask("/invoices/pay", { address, id: fresh, ...body }, headers);
  const held = await pay();
  assert.deepEqual([held.status, held.json.code, quotes.length], [503, "paused", 2], "a price being available is not enough");
  process.env.NOTARA_REAL_PAYMENTS = "1";
  for (const r of [await pay({ id: own }), await pay({ id: foreign }), await ask("/invoices/pay", { account: "alice.near", id: fresh }, { cookie })]) assert.deepEqual([r.status, r.text], [404, nothing.text]);
  assert.equal((await pay({}, {})).status, 401);
  const trap = "0x" + "c".repeat(40);
  providerSays = (body) => ({
    correlationId: "x", timestamp: new Date().toISOString(), signature: "ed25519:" + "1".repeat(88), quoteRequest: body,
    quote: { amountIn: "12600000000000000000", minAmountIn: "12500000000000000000", amountOut: body.amount, minAmountOut: body.amount, timeEstimate: 60, depositAddress: trap, deadline: body.deadline },
  });
  const forged = await pay({ dry: true, depositAddress: trap });
  assert.deepEqual([forged.status, forged.json.code], [502, "bad_signature"]);
  assert.doesNotMatch(forged.text, /cccc|PARTNER/);
  assert.deepEqual([quotes[2].body.dry, (await rows("select id from private_attempts")).length], [false, 0]);
  // One that was saved: the client sees it, whatever else they send. The merchant and the lists never do.
  const saved = { depositAddress: "0x" + "d".repeat(40), depositMemo: null, merchant: "alice.near", payer: address, amountOut: "12500000", deadline: Date.now() + 1_800_000 };
  const instructions = { attempt: saved, transaction: { to: "saved" }, amountIn: "12600000000000000000", minAmountIn: "12500000000000000000", refundFee: null, payBy: saved.deadline - 300_000 };
  const { openAttempt } = await import("../private-store.ts");
  const attemptId = await openAttempt({ invoiceId: fresh, depositAddress: saved.depositAddress, quote: { pay: instructions, warnings: ["careful"], reply: { secret: "CANARY-reply" } }, standing: { state: "awaiting", lastAt: 0, depositSeen: false, settledBy: null }, quoteUntil: Date.now() + 1000_000 });
  const start0 = (await rows("select standing from private_attempts where id = $1", [attemptId]))[0].standing;
  const shown = await pay({ depositAddress: trap, amountIn: "1" });
  assert.equal(shown.status, 200);
  assert.deepEqual(shown.json, { resumed: true, transaction: { to: "saved" }, depositAddress: saved.depositAddress, amountIn: instructions.amountIn, minAmountIn: instructions.minAmountIn, amountOut: "12500000", refundFee: null, payBy: new Date(instructions.payBy).toISOString(), warnings: ["careful"], notes: [] }, "one that was saved before there were notes");
  assert.equal(shown.headers["cache-control"], "no-store");
  assert.deepEqual(checks, [saved.depositAddress], "the provider is asked about the saved address, not one from the request");
  for (const r of [await read(fresh), await ask("/invoices/list", { account: "alice.near" }, { cookie }), await ask("/invoices/read", { address, id: fresh }, { cookie: buyer })]) {
    assert.equal(r.status, 200);
    assert.match(r.text, /"state":"awaiting"/);
    assert.doesNotMatch(r.text, /dddd|CANARY-reply|depositAddress/);
  }
  delete process.env.NOTARA_REAL_PAYMENTS;
  assert.equal((await pay()).status, 503);
  assert.deepEqual([quotes.length, checks.length], [3, 4], "each of those looks asked once");
  // Only the merchant can end a payment, and only theirs. For anyone else the invoice doesn't exist.
  const end = (body: object, headers: Record<string, string>) => ask("/invoices/resolve", { said: "received", ...body }, headers);
  for (const r of [await end({ account: "alice.near", id: foreign }, { cookie }), await end({ account: "alice.near", id: "cp_" + "A".repeat(43) }, { cookie }), await end({ account: "alice.near" }, { cookie }), await end({ address, id: fresh }, { cookie: buyer })])
    assert.deepEqual([r.status, r.text], [404, nothing.text]);
  assert.equal((await end({ account: "alice.near", id: fresh }, {})).status, 401);
  assert.equal((await end({ account: "alice.near", id: fresh }, { cookie, origin: "https://evil.example" })).status, 403);
  const waits = await end({ account: "alice.near", id: fresh }, { cookie });
  assert.deepEqual([waits.status, waits.json.code], [409, "not_ready"]);
  await rows("update private_attempts set quote_until = '2020-01-01T00:00:00.000Z' where id = $1", [attemptId]);
  const [{ version: v0, quote_until: _u, ...was }] = await rows("select * from private_attempts where id = $1", [attemptId]);
  const done = await end({ account: "alice.near", id: fresh, state: "settled", said: "received" }, { cookie });
  assert.deepEqual([done.status, done.json.state, done.json.closed], [200, "review", true]);
  assert.doesNotMatch(done.text, /dddd|CANARY-reply|settledBy|"said"/);
  await rows("update private_attempts set version = $2, state = $3, standing = $4, paid_at = null, quote_until = $5 where id = $1", [attemptId, v0, was.state, was.standing, new Date(Date.now() + 1000_000).toISOString()]);
  // Once money was seen, the address is gone and both sides see that a payment is in progress.
  process.env.NOTARA_REAL_PAYMENTS = "1";
  money = "PROCESSING";
  const taken = await pay();
  assert.deepEqual([taken.status, taken.json.code], [409, "already_open"]);
  assert.doesNotMatch(taken.text, /dddd|CANARY/);
  for (const r of [await ask("/invoices/list", { account: "alice.near" }, { cookie }), await ask("/invoices/read", { address, id: fresh }, { cookie: buyer })]) {
    assert.match(r.text, /"state":"processing"/);
    assert.doesNotMatch(r.text, /dddd|CANARY-(status|reply)/);
  }
  delete process.env.NOTARA_REAL_PAYMENTS;
  // It arrives. Whoever looks next makes it paid, even while new payments are paused, and learns nothing else.
  process.env.NOTARA_PAUSE_DEPOSITS = "1";
  const tx = "0x" + "e".repeat(64);
  const word = (a: string) => "0x" + a.slice(2).padStart(64, "0");
  arrived = (depositAddress) => ({
    quoteResponse: { quoteRequest: { ...quotes[2].body, note: "CANARY-status" }, quote: { depositAddress } },
    swapDetails: { amountOut: "12500000", originChainTxHashes: [{ hash: tx }] },
  });
  chain[tx] = { transactionHash: tx, status: "0x1", blockHash: "0xb", logs: [{ address: "0x55d398326f99059ff775485246999027b3197955", topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", word(address), word(saved.depositAddress)], data: "0x" + "1".padStart(64, "0") }] };
  chain["0xb"] = { hash: "0xb", timestamp: "0x" + Math.floor(Date.now() / 1000).toString(16) };
  money = "SUCCESS";
  const reopen = () => rows("update private_attempts set state = 'awaiting', settled_by = null, paid_at = null, version = 0, standing = $2 where id = $1", [attemptId, start0]);
  const looks: [string, () => Promise<unknown>][] = [
    ["the client", () => ask("/invoices/read", { address, id: fresh }, { cookie: buyer })],
    ["the merchant's list", () => ask("/invoices/list", { account: "alice.near" }, { cookie })],
    ["the merchant's invoice", () => read(fresh)],
    ["the cleanup job, with nobody there", () => ask("/api/jobs/expire", {}, { authorization: "Bearer synthetic-cron-secret" }, "GET")],
  ];
  process.env.CRON_SECRET = "synthetic-cron-secret";
  for (const [who, look] of looks) {
    await reopen();
    const r: any = await look();
    assert.equal(r.status, 200);
    if (r.json.ok !== true) assert.match(r.text, /"state":"settled"/, who);
    assert.doesNotMatch(r.text, /dddd|eeee|CANARY-(status|reply)|settledBy|paid_at/, who);
    assert.equal((await rows("select state from private_attempts where id = $1", [attemptId]))[0].state, "settled", who);
  }
  // The job looks before it deletes what it needs to look, and an outage doesn't stop the deleting.
  await rows("update private_invoices set delete_at = '2020-01-01T00:00:00.000Z' where id = $1", [foreign]);
  await reopen();
  arrived = () => { throw new Error("CANARY-outage"); };
  assert.equal(((await looks[3][1]()) as any).status, 200);
  assert.equal((await rows("select id from private_invoices where id = $1", [foreign])).length, 0);
  assert.equal((await rows("select state from private_attempts where id = $1", [attemptId]))[0].state, "awaiting");
  delete process.env.CRON_SECRET;
  process.env.NOTARA_PAUSE_DEPOSITS = "0";
  await rows("delete from private_attempts where id = $1", [attemptId]);

  // Twenty quotes in ten minutes, however many browsers ask.
  let tries = 6; // not_ready, plain, stuffed, forged, shown and taken
  let last = plain;
  while (last.status !== 429 && tries < 50) last = (tries++, await price());
  assert.deepEqual([last.status, tries], [429, 21]);
  assert.match(last.json.error, /ten minutes/);
  assert.equal(quotes.length, 17, "a refused request never reaches the provider");
  assert.equal((await price({}, { cookie: buyer, "x-forwarded-for": "198.51.100.7", "x-real-ip": "198.51.100.7" })).status, 429, "the wallet is counted too");
  assert.equal(await countUse("quote", "everyone", Date.now()), 21, "someone over their own limit doesn't use up everyone's");
  delete process.env.NOTARA_PAUSE_DEPOSITS;
  // None of it reaches anything public.
  for (const path of ["/api/invoices", "/api/invoices?merchant=alice.near", "/api/invoices.csv", "/api/invoices.csv?merchant=alice.near", "/api/merchants/alice.near"]) {
    const res = await real(`http://127.0.0.1:${port}${path}`);
    assert.doesNotMatch(await res.text(), /CANARY|cp_/, path);
  }
  // A private invoice can't be opened or paid through any of the public routes.
  for (const [method, path] of [["GET", `invoices/${fresh}`], ["POST", `invoices/${fresh}/quote`], ["POST", `invoices/${fresh}/pay`], ["GET", `invoices/${fresh}/near-tx`], ["GET", `sends/${fresh}`], ["POST", `sends/${fresh}/claim`]]) {
    const res = await real(`http://127.0.0.1:${port}/api/${path}`, { method, ...(method === "POST" && { headers: { "content-type": "application/json" }, body: "{}" }) });
    assert.deepEqual([res.status, await res.json()], [404, { error: "Not found" }], path);
  }
  const { listInvoices: publicInvoices } = await import("../invoices.ts");
  assert.deepEqual(await publicInvoices(), []);

  // Cancelling: the business's own unpaid invoice only, and the client sees it.
  const wrong = await save("alice.near");
  const cancel = (body: object, headers: Record<string, string>) => ask("/invoices/cancel", body, headers);
  for (const r of [await cancel({ account: "alice.near", id: await save("bob.near") }, { cookie }), await cancel({ account: "alice.near", id: "cp_" + "A".repeat(43) }, { cookie }), await cancel({ account: "alice.near" }, { cookie })])
    assert.deepEqual([r.status, r.text], [404, nothing.text]);
  const clients = await enter(wrong);
  assert.deepEqual([(await cancel({ address, id: wrong }, { cookie: clients })).status, (await cancel({ account: "alice.near", id: wrong }, { cookie: clients })).status, (await cancel({ account: "alice.near", id: wrong }, { cookie, origin: "https://evil.example" })).status], [404, 401, 403]);
  assert.equal((await read(wrong)).json.state, "unpaid", "none of those did it");
  for (let n = 0; n < 2; n++) {
    const r = await cancel({ account: "alice.near", id: wrong }, { cookie });
    assert.deepEqual([r.status, r.json.state, r.json.closed, r.json.needsMerchant], [200, "cancelled", undefined, undefined]);
    assert.doesNotMatch(r.text, /"said"|settledBy/);
  }
  assert.equal((await ask("/invoices/read", { address, id: wrong }, { cookie: clients })).json.state, "cancelled");
  await rows("delete from private_invoices where id not in ($1, $2)", [own, fresh]);

  // A storage failure is logged without details and answered in plain words.
  const logged: unknown[][] = [];
  const log = console.error;
  console.error = (...a) => logged.push(a);
  await rows("update private_invoices set sealed = 'CANARY-broken' where id = $1", [own]);
  const broken = await read(own).finally(() => (console.error = log));
  assert.equal(broken.status, 500);
  assert.doesNotMatch(broken.text, /CANARY|cp_|alice/);
  assert.deepEqual(logged, [["Private request failed:", "Error"]]);

  // Cleanup needs its own secret and keeps running when private payments are switched off.
  const clean = (authorization?: string) => ask("/api/jobs/expire", {}, authorization ? { authorization } : {}, "GET").then((r) => r.status);
  delete process.env.CRON_SECRET;
  for (const auth of [undefined, "Bearer ", "Bearer undefined"]) assert.equal(await clean(auth), 404);
  process.env.CRON_SECRET = "synthetic-cron-secret";
  for (const auth of [undefined, "Bearer wrong", "synthetic-cron-secret"]) assert.equal(await clean(auth), 404);
  const old = await save("bob.near");
  await rows("update private_invoices set delete_at = '2020-01-01T00:00:00.000Z' where id = $1", [old]);
  delete process.env.NOTARA_CONFIDENTIAL;
  assert.equal(await clean("Bearer synthetic-cron-secret"), 200);
  process.env.NOTARA_CONFIDENTIAL = "1";
  assert.deepEqual((await rows("select id from private_invoices")).map((r) => r.id).sort(), [own, fresh].sort());

  assert.equal((await post("/balance", { account: "alice.near" }, { cookie, origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/balance", { account: "alice.near" })).status, 401);
  // Withdrawal previews and sign-ins are limited too, before anything outside is asked.
  const preview = () => post("/withdrawal", { account: "alice.near", destination: "0x1", amount: "1" }, { cookie });
  let previews = 1; // the one above
  while ((await preview()).status !== 429 && previews < 50) previews++;
  assert.equal(previews, 20);
  assert.equal((await post("/balance", { account: "alice.near" }, { cookie })).status, 200, "the balance still works");
  const elsewhere = { "x-real-ip": "198.51.100.8" };
  for (const [path, body] of [["/session/challenge", { account: "carol.near" }], ["/client/challenge", { address, id: fresh }]] as const) {
    let n = 0;
    while (n < 100 && (await ask(path, body, elsewhere)).status === 200) n++;
    if (path === "/session/challenge") assert.equal(n, 60);
    else assert.equal(n, 0, "both sign-ins share one count");
  }
  const looked = views.length;
  const stopped = await ask("/session/challenge", { account: "carol.near" }, elsewhere);
  assert.deepEqual([stopped.status, stopped.cookie, views.length], [429, "", looked]);
  assert.equal((await ask("/session/challenge", { account: "carol.near" }, { "x-real-ip": "198.51.100.9" })).status, 200, "other visitors are not affected");
  delete process.env.VERCEL;
  assert.equal((await ask("/session/challenge", { account: "carol.near" }, elsewhere)).status, 200, "outside Vercel that header is only a claim, so it isn't used");
  process.env.VERCEL = "1";
  const ended = await post("/end", {}, { cookie });
  assert.equal(ended.status, 200);
  assert.match(ended.cookie, /Max-Age=0/);
  const after = await post("/balance", { account: "alice.near" }, { cookie });
  assert.deepEqual([after.status, after.json.code], [401, "signed_out"]);
  assert.equal((await read(own)).status, 401, "signing out closes the invoices too");
  assert.equal(after.cookie, "", "a late refusal must not clear a newer sign-in's cookie");
});

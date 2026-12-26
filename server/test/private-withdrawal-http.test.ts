import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KeyPair } from "near-api-js";
import { signedText } from "../nep413.ts";
import { NEAR_USDC } from "../oneclick.ts";
import { fakeProvider, TX } from "./fake-provider.ts";

// The real router, with the chain and the provider faked at fetch. No request leaves the machine.
process.env.VERCEL = "1"; // index.ts must not start its own listener
for (const k of ["NOTARA_CONFIDENTIAL", "NOTARA_REAL_WITHDRAWALS", "NOTARA_PAUSE_DEPOSITS", "NOTARA_REAL_PAYMENTS", "DATABASE_URL", "NOTARA_DATA_KEY"]) delete process.env[k];
process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-withdrawal-http-"));
const { app } = await import("../index.ts");
const host = createServer(app);
const port = await new Promise<number>((r) => host.listen(0, "127.0.0.1", () => r((host.address() as AddressInfo).port)));

const ME = "alice.near", TO = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
const ask = (path: string, body: object = {}, headers: Record<string, string> = {}, method = "POST") =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; text: string; json: any; cookie: string }>((resolve, reject) => {
    const r = request({ port, host: "127.0.0.1", path: path.startsWith("/api/") ? path : `/api/confidential${path}`, method, headers: { "content-type": "application/json", ...headers } }, async (res) => {
      let text = "";
      for await (const c of res) text += c;
      resolve({ status: res.statusCode!, headers: res.headers, text, json: JSON.parse(text), cookie: (res.headers["set-cookie"]?.[0] ?? "").split(";")[0] });
    });
    r.on("error", reject);
    r.end(method === "GET" ? undefined : JSON.stringify({ account: ME, ...body }));
  });

test("withdrawals over HTTP: off by default, one merchant only, and sent once", async (t) => {
  const real = globalThis.fetch;
  t.after(() => { host.close(); globalThis.fetch = real; });
  const steps = ["/current", "/terms", "/text", "/send", "/cancel"].map((s) => `/withdrawals${s}`);
  for (const s of steps) assert.equal((await ask(s)).status, 404, "private payments are off");
  process.env.NOTARA_CONFIDENTIAL = "1";
  process.env.NOTARA_REAL_WITHDRAWALS = "1";
  for (const s of steps) assert.equal((await ask(s)).status, 503, "no storage key");
  delete process.env.NOTARA_REAL_WITHDRAWALS;
  process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.ONECLICK_JWT = "SYNTHETIC-PARTNER-KEY";

  const provider = fakeProvider();
  globalThis.fetch = (async (url: any, init: any) => {
    const u = String(url);
    if (u.includes("rpc")) return Response.json({ result: { result: [...Buffer.from(JSON.stringify(JSON.parse(init.body).params.method_name === "current_salt" ? "e110f317" : true))] } });
    if (u.endsWith("/auth/authenticate")) return Response.json({ accessToken: "ACCESS-SECRET", refreshToken: "REFRESH-SECRET", expiresIn: 3600, refreshExpiresIn: 2_592_000 });
    if (u.includes("/account/balances")) return Response.json({ balances: [{ tokenId: NEAR_USDC.assetId, available: "7000000", source: "private" }] });
    return provider.fetch(url, init);
  }) as typeof fetch;

  const key = KeyPair.fromRandom("ed25519");
  const sign = (r: { message: string; nonce: string; recipient: string }) => ({ publicKey: key.getPublicKey().toString(), signature: Buffer.from(key.sign(signedText({ ...r, nonce: Buffer.from(r.nonce, "base64") })).signature).toString("base64") });
  const challenge = await ask("/session/challenge");
  const { cookie } = await ask("/session", sign(challenge.json), { cookie: challenge.cookie });
  const mine = { cookie };

  for (const s of steps) {
    const stranger = await ask(s);
    assert.deepEqual([stranger.status, stranger.json.code], [401, "signed_out"], s);
    assert.equal((await ask(s, {}, { ...mine, origin: "https://evil.example" })).status, 403);
  }
  const idle = await ask("/withdrawals/current", {}, mine);
  assert.deepEqual([idle.status, idle.json], [200, { real: false, withdrawal: null }]);
  assert.deepEqual([idle.headers["cache-control"], idle.headers["referrer-policy"]], ["no-store", "no-referrer"]);
  const entry = { destination: TO, amount: "5" };
  for (const s of ["/terms", "/text", "/send"]) {
    const off = await ask(`/withdrawals${s}`, entry, mine);
    assert.deepEqual([off.status, off.json.code], [503, "paused"]);
  }
  assert.equal(provider.calls.length, 0);
  // The rehearsal has no real terms with the switch off or on.
  for (const on of [undefined, "1"]) {
    if (on) process.env.NOTARA_REAL_WITHDRAWALS = on;
    await ask("/session/withdrawal", entry, mine);
    assert.equal(provider.calls.at(-1)!.body.dry, true);
  }

  const { saveTested } = await import("../private-store.ts");
  assert.deepEqual([(await ask("/withdrawals/terms", entry, mine)).json.code, provider.calls.length], ["not_ready", 2]);
  await saveTested(ME, key.getPublicKey().toString(), Date.now());
  const bad = await ask("/withdrawals/terms", { ...entry, destination: "0x1" }, mine);
  assert.deepEqual([bad.status, bad.json.code], [400, "bad_destination"]);
  // Signed with a key that isn't NEAR Intents' own, so the router refuses it. Nothing in the request changes what is asked for.
  const forged = await ask("/withdrawals/terms", { ...entry, dry: true, refundTo: "thief.near", available: "9".repeat(20), tested: true }, mine);
  assert.deepEqual([forged.status, forged.json.code], [502, "bad_signature"]);
  const asked = provider.calls.at(-1)!;
  assert.deepEqual([asked.body.dry, asked.body.refundTo, asked.body.recipient, asked.headers["x-api-key"]], [false, ME, TO, "SYNTHETIC-PARTNER-KEY"]);
  const { rows } = await import("../db.ts");
  assert.equal((await rows("select id from private_withdrawals")).length, 0);

  // One that was accepted, to go on from.
  const { decide } = await import("../core.ts");
  const { openWithdrawal } = await import("../private-withdrawal.ts");
  const [reply] = [...provider.quotes.values()].slice(-1);
  const { dry: _, depositMode: __, ...route } = reply.quoteRequest;
  const terms = decide({ op: "withdrawalTerms", now: Date.now(), signatureVerified: true, account: ME, route, reply }) as any;
  const { id } = (await openWithdrawal(ME, { destination: TO, amount: "5000000" }, { terms: terms.result, reply: { secret: "CANARY-reply" } }, Date.now()))!;
  const shown = await ask("/withdrawals/current", {}, mine);
  assert.deepEqual([shown.json.real, shown.json.withdrawal.state, shown.json.withdrawal.terms], [true, "ready", terms.result]);

  const nothing = await ask("/withdrawals/text", { id: "wd_" + "A".repeat(43) }, mine);
  assert.equal(nothing.status, 404);
  for (const r of [await ask("/withdrawals/resend", { id }, mine), await ask("/withdrawals/", { id }, mine), await ask("/withdrawals/cancel", { id: [id] }, mine)]) assert.deepEqual([r.status, r.text], [404, nothing.text]);
  assert.equal((await ask(`/withdrawals/current`, {}, mine, "GET")).status, 404, "nothing here answers to an address alone");

  const text = await ask("/withdrawals/text", { id }, mine);
  assert.equal(text.status, 200);
  const answer = sign(text.json.request);
  const clicks = await Promise.all([1, 2, 3].map(() => ask("/withdrawals/send", { id, ...answer }, mine)));
  assert.deepEqual(clicks.map((r) => r.status).sort(), [200, 409, 409]);
  assert.equal(provider.count("/submit-intent"), 1);
  provider.status = "SUCCESS";
  const paid = await ask("/withdrawals/current", {}, mine);
  assert.deepEqual([paid.json.withdrawal.state, paid.json.withdrawal.paid.tx], ["done", TX]);
  for (const r of [shown, text, paid, ...clicks]) assert.doesNotMatch(r.text + JSON.stringify(r.headers), /SECRET|SYNTHETIC|CANARY/);
  assert.doesNotMatch(clicks.map((r) => r.text).join() + paid.text, new RegExp(answer.signature.slice(0, 20).replace(/[+/]/g, ".")), "the signature is never shown again");

  // The cleanup job reaches this file too.
  process.env.CRON_SECRET = "synthetic-cron-secret";
  await rows("update private_withdrawals set delete_at = '2020-01-01T00:00:00.000Z'");
  assert.equal((await ask("/api/jobs/expire", {}, { authorization: "Bearer synthetic-cron-secret" }, "GET")).status, 200);
  assert.equal((await rows("select id from private_withdrawals")).length, 0);
});

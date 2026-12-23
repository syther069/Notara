import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KeyPair } from "near-api-js";
import { signedText } from "../nep413.ts";
import { NEAR_USDC } from "../oneclick.ts";

// The real router, with the chain and the provider faked at fetch. No request leaves the machine.
process.env.VERCEL = "1"; // index.ts must not start its own listener
delete process.env.NOTARA_CONFIDENTIAL;
delete process.env.DATABASE_URL;
delete process.env.NOTARA_DATA_KEY;
const dir = (process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-http-")));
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
  t.after(() => (host.close(), rmSync(dir, { recursive: true, force: true, maxRetries: 3 })));
  for (const path of ["/challenge", "", "/balance", "/withdrawal", "/withdrawal/test", "/end"]) assert.equal((await post(path, { account: "alice.near" })).status, 404);

  process.env.NOTARA_CONFIDENTIAL = "1";
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; delete process.env.NOTARA_CONFIDENTIAL; });
  const views: string[] = [];
  let registered = false;
  globalThis.fetch = (async (url: any, init: any) => {
    const u = String(url);
    const body = init?.body ? JSON.parse(init.body) : {};
    if (u.includes("rpc")) {
      const p = body.params;
      views.push(p.method_name ?? p.request_type);
      if (p.request_type === "view_access_key") return Response.json({ result: { permission: "FullAccess" } });
      assert.equal(p.account_id, "intents.near");
      const value = p.method_name === "current_salt" ? "e110f317" : registered;
      return Response.json({ result: { result: [...Buffer.from(JSON.stringify(value))] } });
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
  assert.equal((await ask("/invoices/list", { account: "alice.near" }, { cookie })).status, 503, "no storage key, no private invoices");
  process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
  const save = (merchant: string) => createInvoice({ merchant, payer: "0x1111111111111111111111111111111111111111", terms: { description: "CANARY" }, deleteAt: Date.now() + 1e9 });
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

  // A storage failure is logged without details and answered in plain words.
  const { rows } = await import("../db.ts");
  const logged: unknown[][] = [];
  const log = console.error;
  console.error = (...a) => logged.push(a);
  await rows("update private_invoices set sealed = 'CANARY-broken' where id = $1", [own]);
  const broken = await read(own).finally(() => (console.error = log));
  assert.equal(broken.status, 500);
  assert.doesNotMatch(broken.text, /CANARY|cp_|alice/);
  assert.deepEqual(logged, [["Private invoice request failed:", "Error"]]);

  // Cleanup needs its own secret and keeps running when private payments are switched off.
  const clean = (authorization?: string) => ask("/api/jobs/expire", {}, authorization ? { authorization } : {}, "GET").then((r) => r.status);
  delete process.env.CRON_SECRET;
  for (const auth of [undefined, "Bearer ", "Bearer undefined"]) assert.equal(await clean(auth), 404);
  process.env.CRON_SECRET = "synthetic-cron-secret";
  for (const auth of [undefined, "Bearer wrong", "synthetic-cron-secret"]) assert.equal(await clean(auth), 404);
  await rows("update private_invoices set delete_at = '2020-01-01T00:00:00.000Z' where id = $1", [foreign]);
  delete process.env.NOTARA_CONFIDENTIAL;
  assert.equal(await clean("Bearer synthetic-cron-secret"), 200);
  process.env.NOTARA_CONFIDENTIAL = "1";
  assert.deepEqual((await rows("select id from private_invoices")).map((r) => r.id), [own]);

  assert.equal((await post("/balance", { account: "alice.near" }, { cookie, origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/balance", { account: "alice.near" })).status, 401);
  const ended = await post("/end", {}, { cookie });
  assert.equal(ended.status, 200);
  assert.match(ended.cookie, /Max-Age=0/);
  const after = await post("/balance", { account: "alice.near" }, { cookie });
  assert.deepEqual([after.status, after.json.code], [401, "signed_out"]);
  assert.equal((await read(own)).status, 401, "signing out closes the invoices too");
  assert.equal(after.cookie, "", "a late refusal must not clear a newer sign-in's cookie");
});

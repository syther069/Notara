import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { KeyPair } from "near-api-js";
import { signedText } from "../nep413.ts";
import { NEAR_USDC } from "../oneclick.ts";

// The real router, with the chain and the provider faked at fetch. No request leaves the machine.
process.env.VERCEL = "1"; // index.ts must not start its own listener
delete process.env.NOTARA_CONFIDENTIAL;
const { app } = await import("../index.ts");
const host = createServer(app);
const port = await new Promise<number>((r) => host.listen(0, "127.0.0.1", () => r((host.address() as AddressInfo).port)));

const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; text: string; json: any; cookie: string }>((resolve, reject) => {
    const r = request({ port, host: "127.0.0.1", path: `/api/confidential/session${path}`, method: "POST", headers: { "content-type": "application/json", ...headers } }, async (res) => {
      let text = "";
      for await (const c of res) text += c;
      resolve({ status: res.statusCode!, headers: res.headers, text, json: JSON.parse(text), cookie: res.headers["set-cookie"]?.[0] ?? "" });
    });
    r.on("error", reject);
    r.end(JSON.stringify(body));
  });

test("private session over HTTP: off by default, then sign in, read and sign out without exposing a token", async (t) => {
  t.after(() => host.close());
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
  const ask = async (headers: Record<string, string> = {}) => {
    const c = await post("/challenge", { account: "alice.near" }, headers);
    assert.equal(c.status, 200);
    assert.deepEqual(Object.keys(c.json).sort(), ["message", "nonce", "recipient"], "the cookie's id is not in the body");
    const hash = signedText({ ...c.json, nonce: Buffer.from(c.json.nonce, "base64") });
    return { cookie: c.cookie.split(";")[0], answer: { publicKey: key.getPublicKey().toString(), signature: Buffer.from(key.sign(hash).signature).toString("base64") } };
  };

  const first = await ask();
  const unregistered = await post("", first.answer, { cookie: first.cookie });
  assert.deepEqual([unregistered.status, unregistered.json.code], [409, "key_not_registered"]);
  assert.deepEqual(views, ["current_salt", "has_public_key", "view_access_key"], "nothing but reads");

  registered = true;
  const second = await ask();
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
  const text = { message: "{}", nonce: Buffer.alloc(32, 1).toString("base64") };
  const signature = Buffer.from(key.sign(signedText({ message: text.message, nonce: Buffer.alloc(32, 1), recipient: "intents.far" })).signature).toString("base64");
  const answer = { account: "alice.near", ...text, publicKey: key.getPublicKey().toString(), signature };
  assert.deepEqual((await post("/withdrawal/test", answer, { cookie })).json, { ok: true });
  assert.equal((await post("/withdrawal/test", { ...answer, message: "{ }" }, { cookie })).json.code, "bad_signature");
  for (const path of ["/withdrawal", "/withdrawal/test"]) assert.equal((await post(path, answer)).status, 401);

  assert.equal((await post("/balance", { account: "alice.near" }, { cookie, origin: "https://evil.example" })).status, 403);
  assert.equal((await post("/balance", { account: "alice.near" })).status, 401);
  assert.equal((await post("/end", {}, { cookie })).status, 200);
  const after = await post("/balance", { account: "alice.near" }, { cookie });
  assert.deepEqual([after.status, after.json.code], [401, "signed_out"]);
  assert.match(after.cookie, /Max-Age=0/);
});

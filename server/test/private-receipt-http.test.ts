import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { KeyPair } from "near-api-js";
import { sign } from "near-sign-verify";
import { NEAR_USDC } from "../oneclick.ts";
import { privateTermsMessage } from "../private-invoice.ts";

// The real router, with the provider faked at fetch. No request leaves the machine.
process.env.VERCEL = "1"; // index.ts must not start its own listener
for (const k of ["NOTARA_CONFIDENTIAL", "DATABASE_URL", "NOTARA_DATA_KEY"]) delete process.env[k];
process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-receipts-http-"));
const { app } = await import("../index.ts");
const store = await import("../private-store.ts");
const { rows } = await import("../db.ts");
const host = createServer(app);
const port = await new Promise<number>((r) => host.listen(0, "127.0.0.1", () => r((host.address() as AddressInfo).port)));

const ask = (step: string, body: unknown, headers: Record<string, string> = {}, method = "POST") =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; text: string; json: any; cookie: string }>((resolve, reject) => {
    const r = request({ port, host: "127.0.0.1", path: step.startsWith("/api/") ? step : `/api/confidential/receipts${step}`, method, headers: { "content-type": "application/json", ...headers } }, async (res) => {
      let text = "";
      for await (const c of res) text += c;
      resolve({ status: res.statusCode!, headers: res.headers, text, json: JSON.parse(text), cookie: res.headers["set-cookie"]?.join() ?? "" });
    });
    r.on("error", reject);
    r.end(method === "GET" ? undefined : JSON.stringify(body));
  });

test("receipts over HTTP: off by default, for the two parties, and for one named person until it ends", async (t) => {
  t.after(() => host.close());
  // Requests are counted per ten minutes by the clock, so don't start right before a new ten minutes.
  const untilNext = 600_000 - (Date.now() % 600_000);
  if (untilNext < 15_000) await new Promise((r) => setTimeout(r, untilNext));
  const steps = ["/read", "/preview", "/share", "/links", "/end", "/shared"];
  for (const step of steps) assert.equal((await ask(step, {})).status, 404, "off");
  process.env.NOTARA_CONFIDENTIAL = "1";
  for (const step of steps) assert.equal((await ask(step, {})).status, 503, "no storage key");
  process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.CRON_SECRET = "synthetic-cron-secret";
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; for (const k of ["NOTARA_CONFIDENTIAL", "NOTARA_DATA_KEY", "CRON_SECRET"]) delete process.env[k]; });
  const provider: string[] = [];
  globalThis.fetch = (async (url: any) => {
    provider.push(new URL(String(url)).pathname);
    return Response.json({ balances: [{ tokenId: NEAR_USDC.assetId, available: "250500000", source: "private" }] });
  }) as typeof fetch;
  const logged = t.mock.method(console, "error", () => {});

  const payer = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", hour = 3_600_000;
  const wallet = KeyPair.fromRandom("ed25519").toString() as any;
  const invoice = async (merchant: string, paid = true) => {
    const terms = { merchant, payer, amount: "12500000", description: "CANARY logo", expires: new Date(Date.now() + 720 * hour).toISOString() };
    const token = await sign(privateTermsMessage(terms), { signer: wallet, accountId: merchant, recipient: "notara" });
    const id = await store.createInvoice({ merchant, payer, terms: { ...terms, token }, nonce: randomBytes(32), deleteAt: Date.now() + 1440 * hour });
    if (!paid) return id;
    const settledBy = "0x" + randomBytes(32).toString("hex");
    await store.openAttempt({ invoiceId: id, depositAddress: settledBy, quote: { note: "CANARY-quote" }, standing: { state: "settled", lastAt: Date.now(), depositSeen: true, settledBy }, quoteUntil: Date.now() + hour });
    await rows("update private_attempts set paid_at = $1 where invoice_id = $2", [new Date().toISOString(), id]);
    return id;
  };
  const signIn = async (door: "merchant" | "client", value: object) => {
    const until = Date.now() + 8 * hour, asked = store.sealChallenge(door, {}, until);
    await store.claimChallenge(door, asked, until, Date.now());
    return `${door === "merchant" ? "notara_private" : "notara_client"}=${await store.startSession(door, asked, value, until)}`;
  };
  const merchantAs = (account: string) => signIn("merchant", { account, publicKey: "ed25519:x", access: "ACCESS-SECRET", accessUntil: Date.now() + hour, refresh: "REFRESH-SECRET" });

  const [mine, unpaid, foreign] = [await invoice("alice.near"), await invoice("alice.near", false), await invoice("bob.near")];
  const cookie = await merchantAs("alice.near"), account = "alice.near";
  const client = await signIn("client", { address: payer.toLowerCase(), invoice: mine });

  // The two parties.
  const receipt = await ask("/read", { account, id: mine }, { cookie });
  assert.deepEqual([receipt.status, receipt.json.receipt.amount, receipt.json.receipt.merchantBalance], [200, "12.5", "250.5"]);
  assert.deepEqual(provider, ["/v0/account/balances"]);
  const theirs = await ask("/read", { address: payer, id: mine }, { cookie: client });
  assert.deepEqual([theirs.status, theirs.json.receipt.description, theirs.json.receipt.merchantBalance], [200, "CANARY logo", undefined]);
  assert.equal(provider.length, 1, "the client's look never asks about the merchant's balance");
  const nothing = await ask("/nope", { account }, { cookie });
  assert.equal(nothing.status, 404);
  const headersOf = ({ date: _, "set-cookie": __, ...h }: IncomingHttpHeaders) => h;
  for (const r of [await ask("/read", { account, id: unpaid }, { cookie }), await ask("/read", { account, id: foreign }, { cookie }), await ask("/share", { account, id: foreign, person: "x", fields: ["amount"], until: new Date(Date.now() + hour).toISOString() }, { cookie }), await ask("/read", { address: payer, id: foreign }, { cookie: client }), await ask("/share", { address: payer, id: mine }, { cookie: client })])
    assert.deepEqual([r.status, r.text, headersOf(r.headers)], [404, nothing.text, headersOf(nothing.headers)]);
  for (const step of steps.slice(0, 5)) {
    for (const headers of [{}, { cookie: client }, { cookie: "notara_private=" + "A".repeat(43) }]) assert.equal((await ask(step, { account, id: mine }, headers as {})).status, 401, `${step} needs the merchant`);
    assert.equal((await ask(step, { account, id: mine }, { cookie, origin: "https://evil.example" })).status, 403);
  }
  assert.equal((await ask("/read", { address: payer, id: mine }, { cookie })).status, 401, "a merchant's cookie is not a client's");
  assert.equal((await ask("/links", {}, { cookie }, "GET")).status, 404);

  // Showing it to one person.
  const choice = { account, id: mine, person: "Priya, accountant", fields: ["amount", "asset", "paidAt"], until: new Date(Date.now() + 48 * hour).toISOString() };
  const bad = await ask("/share", { ...choice, fields: ["amount", "payerAddress"] }, { cookie });
  assert.deepEqual([bad.status, bad.json.code], [400, "not_allowed"]);
  const preview = await ask("/preview", choice, { cookie });
  const make = async (over: object = {}): Promise<{ link: string; code: string }> => (await ask("/share", { ...choice, ...over }, { cookie })).json;
  const made = await make();
  const first = await ask("/shared", { link: made.link });
  assert.match(first.cookie, /^notara_viewer=[\w-]{43}; Path=\/api\/confidential; HttpOnly; SameSite=Strict; Max-Age=7776000$/);
  const browser = first.cookie.split(";")[0];
  const seen = await ask("/shared", made, { cookie: browser });
  assert.deepEqual([seen.status, seen.text], [200, preview.text], "what the merchant saw is what they get, to the letter");
  assert.doesNotMatch(seen.text, /alice|5aAeb|0x|CANARY|250\.5|cp_/i);
  assert.equal(seen.json.receipt.paidAt, receipt.json.receipt.paidAt.slice(0, 10));
  assert.equal((await ask("/shared", { link: made.link }, { cookie: browser })).text, seen.text);
  assert.equal((await ask("/shared", { link: made.link }, { cookie: browser, origin: "https://evil.example" })).status, 403);
  for (const r of [receipt, theirs, preview, seen, first]) {
    assert.deepEqual([r.headers["cache-control"], r.headers["referrer-policy"]], ["no-store", "no-referrer"]);
    assert.doesNotMatch(r.text + JSON.stringify(r.headers), /SECRET|CANARY-quote|token|signature/i);
  }

  // Everything that doesn't open looks the same: a stranger, the wrong person, ended, over and made up.
  const [ended, over, unopened] = [await make(), await make(), await make()];
  const list = (await ask("/links", { account }, { cookie })).json.links;
  assert.equal(list.length, 4);
  for (const l of [ended, over]) assert.equal((await ask("/shared", l, { cookie: browser })).status, 200);
  const byLink = async (l: { link: string }) => list.find((x: any) => x.id === store.ref("receipt link", l.link)).id;
  assert.equal((await ask("/end", { account, link: await byLink(ended) }, { cookie })).text, "{}");
  const real = Date.now;
  const wrong = String((Number(unopened.code) + 1) % 1_000_000).padStart(6, "0");
  const refused: [string, object, string][] = [
    ["a stranger with the link", { link: unopened.link }, browser],
    ["the wrong code", { link: unopened.link, code: wrong }, browser],
    ["someone the opened link was passed on to", made, "notara_viewer=" + "B".repeat(43)],
    ["ended", { link: ended.link }, browser],
    ["ended, with its code", ended, browser],
    ["made up", { link: "A".repeat(43) }, browser],
    ["made up, with a code", { link: "A".repeat(43), code: "123456" }, browser],
    ["not a link", { link: "x" }, browser],
    ["nothing", {}, browser],
  ];
  for (const [who, body, viewer] of refused) {
    const r = await ask("/shared", body, { cookie: viewer });
    assert.deepEqual([r.status, r.text, headersOf(r.headers), r.cookie], [404, nothing.text, headersOf(nothing.headers), `${viewer}; Path=/api/confidential; HttpOnly; SameSite=Strict; Max-Age=7776000`], who);
  }
  Date.now = () => real() + 48 * hour;
  try {
    for (const l of [over, made, unopened]) {
      const r = await ask("/shared", l, { cookie: browser });
      assert.deepEqual([r.status, r.text, headersOf(r.headers)], [404, nothing.text, headersOf(nothing.headers)], "over");
    }
  } finally {
    Date.now = real;
  }
  assert.equal((await ask("/shared", unopened, { cookie: browser })).status, 200, "the clock was the only reason");

  // A broken row says nothing about itself, in the answer or in the log.
  await rows("update private_receipt_links set sealed = 'CANARY-broken' where ended_at is null");
  const broken = await ask("/shared", { link: made.link }, { cookie: browser });
  assert.equal(broken.status, 500);
  assert.doesNotMatch(broken.text + JSON.stringify(logged.mock.calls.map((c) => c.arguments)), /CANARY|private_receipt|[\w-]{43}/);

  // The cleanup job takes ended links along, and only the scheduler can start it.
  const count = async () => (await rows("select id from private_receipt_links")).length;
  assert.equal(await count(), 4);
  assert.equal((await ask("/api/jobs/expire", {}, { authorization: "Bearer synthetic-cron-secret" }, "GET")).status, 200);
  assert.equal(await count(), 3);

  // Sixty looks in ten minutes from one address.
  let last = 0;
  for (let i = 0; i < 61 && last !== 429; i++) last = (await ask("/shared", { link: "A".repeat(43) })).status;
  assert.equal(last, 429);
  assert.equal((await ask("/read", { account, id: mine }, { cookie })).status, 200, "the merchant isn't held up by it");
});

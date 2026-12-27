import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request, type IncomingHttpHeaders } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { KeyPair } from "near-api-js";
import { sign } from "near-sign-verify";
import { checksumAddress } from "../private-client.ts";
import { privateTermsMessage } from "../private-invoice.ts";
import { evmWallet } from "./private-origin-cases.ts";

// The real router, with BNB Smart Chain faked at fetch. No request leaves the machine.
process.env.VERCEL = "1"; // index.ts must not start its own listener
for (const k of ["NOTARA_CONFIDENTIAL", "DATABASE_URL", "NOTARA_DATA_KEY"]) delete process.env[k];
process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-origins-http-"));
const { app } = await import("../index.ts");
const store = await import("../private-store.ts");
const { recordPayout } = await import("../private-origin.ts");
const { rows } = await import("../db.ts");
const host = createServer(app);
const port = await new Promise<number>((r) => host.listen(0, "127.0.0.1", () => r((host.address() as AddressInfo).port)));

const ask = (step: string, body: unknown, headers: Record<string, string> = {}, method = "POST") =>
  new Promise<{ status: number; headers: IncomingHttpHeaders; text: string; json: any; cookie: string }>((resolve, reject) => {
    const r = request({ port, host: "127.0.0.1", path: step.startsWith("/api/") ? step : `/api/confidential/origins${step}`, method, headers: { "content-type": "application/json", ...headers } }, async (res) => {
      let text = "";
      for await (const c of res) text += c;
      resolve({ status: res.statusCode!, headers: res.headers, text, json: JSON.parse(text), cookie: res.headers["set-cookie"]?.join() ?? "" });
    });
    r.on("error", reject);
    r.end(method === "GET" ? undefined : JSON.stringify(body));
  });

test("where a withdrawal came from, over HTTP: off by default, for the two parties, and for one named person until it ends", async (t) => {
  t.after(() => host.close());
  // Requests are counted per ten minutes by the clock, so don't start right before a new ten minutes.
  const untilNext = 600_000 - (Date.now() % 600_000);
  if (untilNext < 15_000) await new Promise((r) => setTimeout(r, untilNext));
  const business = ["/withdrawals", "/invoices", "/preview", "/share", "/links", "/end"], clients = ["/statement", "/ask", "/sign", "/decline"];
  for (const step of [...business, ...clients, "/shared"]) assert.equal((await ask(step, {})).status, 404, "off");
  process.env.NOTARA_CONFIDENTIAL = "1";
  for (const step of [...business, ...clients, "/shared"]) assert.equal((await ask(step, {})).status, 503, "no storage key");
  process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.CRON_SECRET = "synthetic-cron-secret";
  const realFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = realFetch; for (const k of ["NOTARA_CONFIDENTIAL", "NOTARA_DATA_KEY", "CRON_SECRET"]) delete process.env[k]; });
  const asked: string[] = [];
  globalThis.fetch = (async (url: any) => (asked.push(new URL(String(url)).host), Response.json({ result: null }))) as typeof fetch;
  const logged = t.mock.method(console, "error", () => {});

  const hour = 3_600_000, near = KeyPair.fromRandom("ed25519").toString() as any, wallet = evmWallet(), payer = checksumAddress(wallet.address);
  const invoice = async (merchant: string) => {
    const terms = { merchant, payer, amount: "12500000", description: "CANARY logo", expires: new Date(Date.now() + 720 * hour).toISOString() };
    const token = await sign(privateTermsMessage(terms), { signer: near, accountId: merchant, recipient: "notara" });
    const id = await store.createInvoice({ merchant, payer, terms: { ...terms, token }, nonce: randomBytes(32), deleteAt: Date.now() + 1440 * hour });
    const settledBy = "0x" + randomBytes(32).toString("hex");
    await store.openAttempt({ invoiceId: id, depositAddress: settledBy, quote: {}, standing: { state: "settled", lastAt: Date.now(), depositSeen: true, settledBy }, quoteUntil: Date.now() + hour });
    await rows("update private_attempts set paid_at = $1 where invoice_id = $2", [new Date(Date.now() - 48 * hour).toISOString(), id]);
    return id;
  };
  const withdrawal = async (merchant: string) => {
    const id = store.newId("wd_");
    await recordPayout({ id, createdAt: new Date().toISOString(), merchant, state: "done", destination: "0x1111111111111111111111111111111111111111", amount: "5000000", paid: { amountOut: "4950000000000000000", tx: "0x" + randomBytes(32).toString("hex") } });
    return id;
  };
  const signIn = async (door: "merchant" | "client", value: object) => {
    const until = Date.now() + 8 * hour, challenge = store.sealChallenge(door, {}, until);
    await store.claimChallenge(door, challenge, until, Date.now());
    return `${door === "merchant" ? "notara_private" : "notara_client"}=${await store.startSession(door, challenge, value, until)}`;
  };
  const account = "alice.near", [mine, foreign, w, theirs] = [await invoice(account), await invoice("bob.near"), await withdrawal(account), await withdrawal("bob.near")];
  const cookie = await signIn("merchant", { account, publicKey: "ed25519:x", access: "ACCESS-SECRET", accessUntil: Date.now() + hour, refresh: "REFRESH-SECRET" });
  const client = await signIn("client", { address: wallet.address, invoice: mine });
  const choice = { account, id: w, invoices: [mine], person: "Priya, exchange", name: "Alice", until: new Date(Date.now() + 48 * hour).toISOString() };
  const headersOf = ({ date: _, "set-cookie": __, ...h }: IncomingHttpHeaders) => h;
  const nothing = await ask("/nope", { account }, { cookie });

  // Who may ask what.
  for (const step of business) {
    for (const headers of [{}, { cookie: client }]) assert.equal((await ask(step, choice, headers as {})).status, 401, `${step} needs the merchant`);
    assert.equal((await ask(step, choice, { cookie, origin: "https://evil.example" })).status, 403);
  }
  for (const step of clients) assert.equal((await ask(step, { address: payer, id: mine }, { cookie })).status, 401, `${step} needs the client`);
  for (const r of [await ask("/invoices", { ...choice, id: theirs }, { cookie }), await ask("/preview", { ...choice, id: theirs }, { cookie }), await ask("/share", { ...choice, id: "wd_x" }, { cookie }), await ask("/ask", { address: payer, id: foreign }, { cookie: client }), await ask("/share", { ...choice, address: payer }, { cookie: client })])
    assert.deepEqual([r.status, r.text, headersOf(r.headers)], [404, nothing.text, headersOf(nothing.headers)]);
  const made_up = await ask("/preview", { ...choice, invoices: ["cp_" + "A".repeat(43)] }, { cookie }), other = await ask("/preview", { ...choice, invoices: [foreign] }, { cookie });
  assert.deepEqual([other.status, other.text], [made_up.status, made_up.text], "someone else's invoice looks like one that doesn't exist");

  for (const step of ["/preview", "/share", "/links", "/end"]) assert.equal((await ask(`/api/confidential/earnings${step}`, choice, { cookie: client })).status, 401);
  const earned = await ask("/api/confidential/earnings/preview", { ...choice, from: new Date(Date.now() - 96 * hour).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10), atLeast: "12.5" }, { cookie });
  assert.deepEqual([earned.status, earned.json.shown.proof.enough], [200, true]);
  assert.doesNotMatch(earned.text, /alice\.near|CANARY|0x|cp_/);

  // The client agrees, the business shows it, one person opens it.
  const toSign = await ask("/ask", { address: payer, id: mine }, { cookie: client });
  assert.match(toSign.json.text, new RegExp(`Site: http://127\\.0\\.0\\.1:${port}\\n`), "the page's own address");
  assert.deepEqual((await ask("/sign", { address: payer, id: mine, asked: toSign.json.asked, signature: wallet.signs(toSign.json.text) }, { cookie: client })).json, { agreed: true });
  const preview = await ask("/preview", choice, { cookie });
  assert.equal(preview.json.shown.origin.invoices[0].client.signedByClient.wallet, payer);
  const made = await ask("/share", { ...choice, look: preview.json.look }, { cookie });
  const link = { link: made.json.link, code: made.json.code };
  const first = await ask("/shared", { link: link.link });
  const browser = first.cookie.split(";")[0];
  const seen = await ask("/shared", link, { cookie: browser });
  assert.deepEqual([seen.status, seen.json], [200, preview.json.shown]);
  for (const r of [toSign, preview, made, first, seen]) {
    assert.deepEqual([r.headers["cache-control"], r.headers["referrer-policy"]], ["no-store", "no-referrer"]);
    assert.doesNotMatch(r.text + JSON.stringify(r.headers), /SECRET|token/i);
  }

  // Everything that doesn't open looks the same.
  const { links } = (await ask("/links", { account }, { cookie })).json;
  const real = Date.now, late = () => real() + 48 * hour;
  const same = async (who: string, body: object, viewer = browser) => {
    const r = await ask("/shared", body, { cookie: viewer });
    assert.deepEqual([r.status, r.text, headersOf(r.headers), r.cookie.startsWith(`${viewer};`)], [404, nothing.text, headersOf(nothing.headers), true], who);
  };
  await same("passed on", link, "notara_viewer=" + "B".repeat(43));
  await same("made up", { link: "A".repeat(43), code: "123456" });
  await same("nothing", {});
  Date.now = late;
  try {
    await same("over", { link: link.link });
  } finally {
    Date.now = real;
  }
  assert.equal((await ask("/shared", { link: link.link }, { cookie: browser })).status, 200);
  assert.equal((await ask("/end", { account, link: links[0].id }, { cookie })).text, "{}");
  await same("ended", { link: link.link });
  assert.equal((await ask("/api/confidential/receipts/shared", link, { cookie: browser })).status, 404, "it isn't a receipt's link");

  // The job, and what was asked and logged.
  assert.equal((await ask("/api/jobs/expire", {}, { authorization: "Bearer synthetic-cron-secret" }, "GET")).status, 200);
  assert.equal((await rows("select id from private_origin_links")).length, 0);
  assert.deepEqual([...new Set(asked)], ["bsc-dataseed.bnbchain.org"]);
  await rows("update private_payouts set sealed = 'CANARY-broken'");
  const broken = await ask("/withdrawals", { account }, { cookie });
  assert.equal(broken.status, 500);
  assert.doesNotMatch(broken.text + inspect(logged.mock.calls.map((c) => c.arguments), { depth: 5 }), /CANARY|private_payouts|alice|0x[\da-f]{8}|[\w-]{43}/);
});

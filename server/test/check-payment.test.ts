import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";

// Runs the owner's look at a real payment against a fake provider and chain. It must save nothing and print nothing private.
delete process.env.DATABASE_URL;
const dir = (process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-look-")));
const key = (process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64"));
const { createInvoice, openAttempt } = await import("../private-store.ts");
const { rows } = await import("../db.ts");
const { BSC_USDT, NEAR_USDC } = await import("../oneclick.ts");

const payer = "0x00000000000000000000000000000000000000aa", to = "0x00000000000000000000000000000000000000bb", merchant = "hidden-merchant.near", tx = "0x" + "cd".repeat(32);
const word = (a: string) => "0x" + a.slice(2).padStart(64, "0");
const good = {
  status: "SUCCESS", updatedAt: "2026-12-26T00:00:00Z",
  quoteResponse: { quoteRequest: { originAsset: BSC_USDT.assetId, destinationAsset: NEAR_USDC.assetId, recipient: merchant, recipientType: "CONFIDENTIAL_INTENTS", confidentiality: "basic" }, quote: { depositAddress: to } },
  swapDetails: { amountOut: "1234567", originChainTxHashes: [{ hash: tx, explorerUrl: "https://hidden.example" }] },
};
const chain = {
  eth_getTransactionReceipt: { transactionHash: tx, status: "0x1", blockHash: "0xb", logs: [{ address: BSC_USDT.contractAddress, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", word(payer), word(to)], data: word("0x01") }] },
  eth_getBlockByHash: { hash: "0xb", timestamp: "0x" + Math.floor(Date.now() / 1000).toString(16) },
};
const look = (reply: unknown, records: unknown = chain, env: object = {}) => {
  const fake = `const reply = ${JSON.stringify(reply)}, chain = ${JSON.stringify(records)};
globalThis.fetch = async (url, init) => String(url).includes("/v0/status") ? (reply === null ? new Response("{}", { status: 404 }) : Response.json(reply)) : Response.json({ result: chain[JSON.parse(init.body).method] ?? null });`;
  return new Promise<{ failed: boolean; out: string }>((resolve) =>
    execFile(process.execPath, ["--import", "tsx", "--import", `data:text/javascript,${encodeURIComponent(fake)}`, "scripts/check-payment.ts"],
      { env: { ...process.env, CI: "", NOTARA_DATA_DIR: dir, NOTARA_DATA_KEY: key, ONECLICK_JWT: "HIDDEN-KEY", ...env } },
      (e, stdout, stderr) => resolve({ failed: !!e, out: stdout + stderr })));
};
const but = (path: string, value: unknown) => {
  const copy = structuredClone(good) as any, keys = path.split("."), last = keys.pop()!;
  const at = keys.reduce((o, k) => o[k], copy);
  if (value === undefined) delete at[last]; else at[last] = value;
  return copy;
};

test("a look at a real payment says what the rule would do, saves nothing and prints nothing private", async () => {
  const none = await look(good);
  assert.match(none.out, /No payment in progress/);
  const id = await createInvoice({ merchant, payer, terms: {}, nonce: randomBytes(32), deleteAt: Date.now() + 1e9 });
  const attempt = { depositAddress: to, depositMemo: null, merchant, payer, amountOut: "1234567", deadline: Date.now() + 1_800_000 };
  await openAttempt({ invoiceId: id, depositAddress: to, quote: { pay: { attempt } }, standing: { state: "unclear", lastAt: 1, depositSeen: true, settledBy: null }, quoteUntil: Date.now() + 1e6 });
  const before = await rows("select * from private_attempts");
  const cases: [string, unknown, RegExp[], unknown?][] = [
    ["good", good, [/status word: SUCCESS/, /delivered amount equals the invoice: yes/, /transactions listed: 1, read on BNB Smart Chain: 1/, /RESULT: this code would call it paid/, /fields with a value: .*swapDetails\.originChainTxHashes\.0\.hash/]],
    ["one unit more", but("swapDetails.amountOut", "1234568"), [/delivered amount equals the invoice: NO, it is higher/, /RESULT: STOP.*evidenceMismatch/]],
    ["less", but("swapDetails.amountOut", "1"), [/delivered amount equals the invoice: NO, it is lower/, /RESULT: STOP/]],
    ["no amount", but("swapDetails.amountOut", undefined), [/delivered amount equals the invoice: missing/, /RESULT: it would stay in progress.*missingEvidence/]],
    ["odd amount", but("swapDetails.amountOut", "hidden 1"), [/delivered amount equals the invoice: NO, it isn't a whole number/, /RESULT: STOP/]],
    ["another route", but("quoteResponse.quoteRequest.recipientType", "INTENTS"), [/private destination repeated: NO/, /RESULT: STOP/]],
    ["another merchant", but("quoteResponse.quoteRequest.recipient", "hidden-other.near"), [/merchant repeated: NO/, /RESULT: STOP/]],
    ["no route", but("quoteResponse.quoteRequest", {}), [/merchant repeated: missing/, /RESULT: it would stay in progress/]],
    ["chain silent", good, [/transactions listed: 1, read on BNB Smart Chain: 0/, /RESULT: it would stay in progress/], {}],
    ["waiting", but("status", "PENDING_DEPOSIT"), [/status word: PENDING_DEPOSIT/, /address repeated: yes/, /RESULT: it would stay in progress/]],
    ["new word", but("status", "hidden word"), [/status word: not one we know/, /RESULT: no clear answer/]],
    ["another address", but("quoteResponse.quote.depositAddress", payer), [/RESULT: no clear answer \(malformed\)/]],
    ["not found", null, [/RESULT: no clear answer \(rejected\)/]],
  ];
  await Promise.all(cases.map(async ([name, reply, lines, records]) => {
    const r = await look(reply, records);
    for (const line of lines) assert.match(r.out, line, name);
    assert.equal(r.failed, !/would call it paid|stay in progress/.test(r.out), `${name}: only a surprise fails`);
    assert.doesNotMatch(r.out, /hidden|0{38}(aa|bb)|cdcd|123456|cp_|at_/i, name);
  }));
  // While the server holds the verdict, the owner still sees what it would be.
  const held = await look(good, chain, { NOTARA_HOLD_VERDICT: "1" });
  assert.match(held.out, /The verdict is held/);
  assert.match(held.out, /RESULT: this code would call it paid/);
  assert.equal(held.failed, false);
  for (const [env, why] of [[{ ONECLICK_JWT: "" }, /Set ONECLICK_JWT/], [{ CI: "1" }, /Not available in CI/], [{ DATABASE_URL: "postgres://hidden" }, /local test database only/]] as const) {
    const r = await look(good, chain, env);
    assert.match(r.out, why);
    assert.ok(r.failed && !/RESULT|hidden/i.test(r.out), JSON.stringify(Object.keys(env)));
  }
  assert.deepEqual(await rows("select * from private_attempts"), before);
});

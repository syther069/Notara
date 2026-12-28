import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.VERCEL = "1"; // index.ts must not start its own listener
for (const k of ["NOTARA_CONFIDENTIAL", "DATABASE_URL", "NOTARA_DATA_KEY"]) delete process.env[k];
process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-switch-"));
const { app } = await import("../index.ts");

test("the site learns whether private payments are on, and nothing else about them", async (t) => {
  const host = createServer(app).listen(0, "127.0.0.1");
  await new Promise((r) => host.once("listening", r));
  t.after(() => host.close());
  const site = `http://127.0.0.1:${(host.address() as AddressInfo).port}`;
  const says = async () => (await (await fetch(`${site}/api/deployment`)).json()) as Record<string, unknown>;
  /** What the private pages really get: 404 or 503 while they can't work. */
  const works = async () => ![404, 503].includes((await fetch(`${site}/api/confidential/session/challenge`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status);

  const off = await says();
  assert.deepEqual([off.privatePayments, await works()], [false, false]);
  process.env.NOTARA_CONFIDENTIAL = "1";
  assert.deepEqual([(await says()).privatePayments, await works()], [false, false], "no storage key, so the pages can't work");
  process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
  Object.assign(process.env, { NOTARA_PAUSE_DEPOSITS: "0", NOTARA_REAL_PAYMENTS: "1", NOTARA_REAL_WITHDRAWALS: "1" });
  const on = await says();
  assert.deepEqual([on.privatePayments, await works()], [true, true]);
  // Not whether prices, real payments or withdrawals are open.
  assert.deepEqual({ ...on, privatePayments: false }, off);
});

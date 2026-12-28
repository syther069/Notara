import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

delete process.env.DATABASE_URL;
delete process.env.NOTARA_DATA_KEY;
const dir = mkdtempSync(join(tmpdir(), "notara-job-"));
const KEY = Buffer.alloc(32, 7).toString("base64");
process.env.NOTARA_DATA_DIR = join(dir, "CANARY-data");
const { default: job } = await import("../vercel-job.ts");

test("the scheduled job does nothing without private storage, and a failure is reported without details", async (t) => {
  const said: unknown[][] = [];
  for (const kind of ["log", "error"] as const) t.mock.method(console, kind, (...a: unknown[]) => void said.push(a));
  const server = createServer(job).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((r) => server.once("listening", r));
  const run = async () => {
    const r = await fetch(`http://127.0.0.1:${(server.address() as any).port}`, { method: "POST" });
    return [r.status, await r.text()];
  };
  assert.deepEqual(await run(), [200, ""]);
  assert.deepEqual(said, [["Private payments job: nothing to do, private storage isn't set up"]]);
  assert.equal(existsSync(process.env.NOTARA_DATA_DIR!), false);

  // The database can't be made where a file already is.
  process.env.NOTARA_DATA_KEY = KEY;
  process.env.NOTARA_CONFIDENTIAL = "1";
  writeFileSync(process.env.NOTARA_DATA_DIR!, "");
  assert.deepEqual(await run(), [500, ""]);
  // Node 22 also logs that its SQLite is experimental.
  assert.deepEqual(said.map(([line]) => line).filter((line) => /^Private/.test(String(line))).slice(1),
    ["payments in progress", "invoices", "receipt links", "withdrawals", "withdrawal links", "earnings links"].map((part) => `Private payments job: ${part} failed:`));
  assert.doesNotMatch(JSON.stringify(said), /CANARY/);
});

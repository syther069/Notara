// The parts of the hourly job, with a working database. A broken one is in private-job.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const k of ["DATABASE_URL", "NOTARA_CONFIDENTIAL", "ONECLICK_JWT"]) delete process.env[k];
const KEY = Buffer.alloc(32, 7).toString("base64");
const PAST = "2020-01-01T00:00:00.000Z";
Object.assign(process.env, { VERCEL: "1", CRON_SECRET: "synthetic-cron-secret", NOTARA_DATA_KEY: KEY, NOTARA_DATA_DIR: mkdtempSync(join(tmpdir(), "notara-job-")) });
const { app } = await import("../index.ts");
const { rows } = await import("../db.ts");
const { runPrivateJob, startPrivateJob } = await import("../private-job.ts");

test("one part that fails doesn't keep the others from running, and the job says which one it was", async (t) => {
  await runPrivateJob(); // makes the tables
  const server = createServer(app).listen(0, "127.0.0.1");
  t.after(() => server.close());
  await new Promise((r) => server.once("listening", r));
  const call = async () => {
    const r = await fetch(`http://127.0.0.1:${(server.address() as any).port}/api/jobs/expire`, { headers: { authorization: "Bearer synthetic-cron-secret" } });
    return [r.status, await r.json()];
  };
  assert.deepEqual(await call(), [200, { ok: true, failed: [] }]);
  const errors = t.mock.method(console, "error", () => {});
  const left = async () => [await count(rows, "private_invoices"), await count(rows, "private_receipt_links"), await count(rows, "private_withdrawals")];

  // Deleting invoices fails, and it comes before links and withdrawals.
  await due(rows);
  await rows("create trigger no_deleting before delete on private_invoices begin select raise(abort, 'CANARY'); end");
  assert.deepEqual(await call(), [500, { ok: false, failed: ["invoices"] }]);
  assert.deepEqual(await left(), [1, 0, 0]);
  await rows("drop trigger no_deleting");
  assert.deepEqual(await call(), [200, { ok: true, failed: [] }]);
  assert.deepEqual(await left(), [0, 0, 0]);

  // Looking at payments fails. That used to be logged and then reported as done.
  process.env.NOTARA_CONFIDENTIAL = "1";
  t.after(() => void delete process.env.NOTARA_CONFIDENTIAL);
  await rows("alter table private_attempts rename to hidden_attempts");
  await due(rows);
  assert.deepEqual(await call(), [500, { ok: false, failed: ["payments in progress", "invoices"] }]);
  assert.deepEqual((await left()).slice(1), [0, 0]);
  await rows("alter table hidden_attempts rename to private_attempts");
  assert.deepEqual(await call(), [200, { ok: true, failed: [] }]);
  // So is a payment that was found but couldn't be looked at.
  const { createInvoice, openAttempt } = await import("../private-store.ts");
  const invoiceId = await createInvoice({ merchant: "m.near", payer: "0x1", terms: {}, nonce: randomBytes(32), deleteAt: Date.now() + 1e9 });
  await openAttempt({ invoiceId, depositAddress: "0x2", quote: {}, standing: { state: "awaiting", lastAt: 0, depositSeen: false, settledBy: null }, quoteUntil: Date.now() + 1e6 });
  await rows("create trigger no_counting before insert on private_counts begin select raise(abort, 'CANARY'); end");
  assert.deepEqual(await call(), [500, { ok: false, failed: ["payments in progress"] }]);
  await rows("drop trigger no_counting");
  await rows("delete from private_invoices");
  assert.doesNotMatch(JSON.stringify(errors.mock.calls.map((c) => c.arguments)), /CANARY/);
});

test("on a computer without Vercel the job runs at the start and every hour, one at a time", async (t) => {
  const [a, b] = [runPrivateJob(), runPrivateJob()];
  assert.equal(a, b, "a second start joins the first");
  await a;
  const log = t.mock.method(console, "log", () => {});
  t.mock.timers.enable({ apis: ["setInterval"] });
  const gone = async (why: string) => {
    for (let n = 0; n < 200 && (await count(rows, "private_invoices")); n++) await new Promise((r) => setTimeout(r, 10));
    assert.equal(await count(rows, "private_invoices"), 0, why);
    await runPrivateJob(); // whatever still runs has ended after this
  };
  await due(rows);
  startPrivateJob();
  await gone("at the start");
  for (const hour of [1, 2]) {
    await due(rows);
    t.mock.timers.tick(3_599_999);
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(await count(rows, "private_invoices"), 1, "not before the hour is over");
    t.mock.timers.tick(1);
    await gone(`after ${hour} hours`);
  }
  assert.deepEqual([...new Set(log.mock.calls.map((c) => c.arguments[0]))], ["Private payments job: done"]);
});

test("the server starts the job by itself, and the timer doesn't keep a script alive", async (t) => {
  const run = (args: string[], env: object) => {
    const child = spawn(process.execPath, ["--import", "tsx", ...args], { env: { ...process.env, NOTARA_DATA_KEY: KEY, NOTARA_DATA_DIR: mkdtempSync(join(tmpdir(), "notara-job-")), ...env }, stdio: ["ignore", "pipe", "pipe"] });
    t.after(() => child.kill());
    let out = "";
    for (const s of [child.stdout, child.stderr]) s.on("data", (d) => (out += d));
    return { child, out: () => out, ended: new Promise<number | null>((r) => child.once("exit", r)) };
  };
  const script = run(["--input-type=module", "-e", `const { startPrivateJob } = await import("./server/private-job.ts"); startPrivateJob();`], {});
  const server = run(["server/index.ts"], { VERCEL: "", PORT: "0" });
  assert.equal(await script.ended, 0, "it ends by itself");
  assert.match(script.out(), /Private payments job: done/);
  for (let n = 0; n < 1200 && !/Private payments job/.test(server.out()); n++) await new Promise((r) => setTimeout(r, 50));
  assert.match(server.out(), /Private payments job: done/);
});

type Rows = (sql: string, params?: unknown[]) => Promise<any[]>;
const count = async (rows: Rows, table: string) => (await rows(`select id from ${table}`)).length;
/** One invoice, receipt link and withdrawal whose day to be deleted has come. */
async function due(rows: Rows) {
  const id = () => randomBytes(8).toString("hex");
  const invoice = id();
  await rows("insert into private_invoices (id, merchant, payer, created_at, delete_at, sealed) values ($1, 'm', 'p', $2, $2, 'x')", [invoice, PAST]);
  await rows("insert into private_receipt_links (id, invoice_id, merchant, until, sealed) values ($1, $2, 'm', $3, 'x')", [id(), invoice, PAST]);
  await rows("insert into private_withdrawals (id, merchant, state, created_at, delete_at, sealed, deposit, details_until) values ($1, 'm', 'done', $2, $2, 'x', $3, $2)", [id(), PAST, id()]);
}

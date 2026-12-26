// Run against the disposable Vercel Build Output, without a deployment or wallet.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const output = new URL("../.vercel/output/", import.meta.url);
const fn = new URL("functions/api.func/", output);
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const config = json(new URL(".vc-config.json", fn));
assert.equal(config.environment.NOTARA_PUBLIC, "1");
assert.equal(config.handler, "index.mjs");
// The trigger takes a function off the internet, so the backend must never have it and the job must have nothing else.
const job = new URL("functions/private-job.func/", output), jobConfig = json(new URL(".vc-config.json", job));
assert.equal(config.experimentalTriggers, undefined);
assert.deepEqual(jobConfig, { ...config, experimentalTriggers: [{ type: "schedule/v1beta" }] });
const { schedules, routes } = json(new URL("config.json", output));
assert.deepEqual(schedules, { "private-job": { schedule: "0 * * * *", function: "private-job" } });
assert.ok(routes.every((r) => !r.dest?.includes("job")), "nothing leads to the job");
assert.match(readFileSync(new URL("static/index.html", output), "utf8"), /<script/);
const headers = json(new URL("config.json", output)).routes.find((r) => r.src === "/(.*)" && r.headers)?.headers;
assert.equal(headers?.["X-Content-Type-Options"], "nosniff");
assert.match(headers?.["Content-Security-Policy"], /frame-ancestors '(self|none)'(?:;|$)/);
assert.match(headers?.["Strict-Transport-Security"], /max-age=/);

for (const path of readdirSync(output, { recursive: true })) {
  assert.doesNotMatch(path, /(^|[\\/])(keys|\.env(?:\..*)?|[^\\/]+\.(?:pem|key|db))($|[\\/])/i);
  if (/\.(js|mjs|json|html|map)$/.test(path)) {
    const text = readFileSync(new URL(path.replaceAll("\\", "/"), output), "utf8");
    // Match literal connection strings, excluding the driver's unexpanded JS template.
    assert.ok(!/-----BEGIN .*PRIVATE KEY-----|eyJ[\w-]{20,}\.[\w-]+\.[\w-]+|postgres(?:ql)?:\/\/[^\s/{}]+:[^\s/{}]+@|cp00-secret-canary/.test(text),
      "Unexpected credentials in " + path);
  }
}

// The packaged payment core, away from the repository so it can't lean on files outside the function. Every shared
// vector must get the answer native Rust gives, which includes allowed and refused routes.
const CORE = "crates/payment-core/pkg";
const vectors = json(new URL("../crates/payment-core/vectors.json", import.meta.url));
const alone = mkdtempSync(join(tmpdir(), "notara-fn-")), jobAlone = mkdtempSync(join(tmpdir(), "notara-job-"));
cpSync(fileURLToPath(fn), alone, { recursive: true });
cpSync(fileURLToPath(job), jobAlone, { recursive: true });
const start = performance.now();
const { decide } = createRequire(import.meta.url)(join(alone, CORE, "notara_payment_core.js"));
const loadMs = performance.now() - start;
for (const { name, request, response } of vectors) assert.deepEqual(JSON.parse(decide(JSON.stringify(request))), response, name);
for (const ok of [true, false]) assert.ok(vectors.some((v) => v.request.op === "route" && v.response.ok === ok));

// The same function in fresh processes: private payments answer with the core, and only they disappear without it.
const probe = `
  const { default: handler } = await import(${JSON.stringify(new URL("file://" + join(alone, config.handler)).href)});
  const s = require("node:http").createServer(handler).listen(0, "127.0.0.1", async () => {
    const at = (path, init) => fetch("http://127.0.0.1:" + s.address().port + path, init).then((r) => r.status);
    console.log(JSON.stringify([await at("/v1/health"), await at("/api/confidential/session/challenge", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })]));
    s.close();
    s.closeAllConnections(); // not process.exit(), which crashes Node on Windows while fetch is closing its sockets
  });`;
const cold = () => JSON.parse(execFileSync(process.execPath, ["-e", `(async () => {${probe}})()`], {
  cwd: alone, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, ...config.environment, VERCEL: "1", NOTARA_CONFIDENTIAL: "1", NOTARA_DATA_KEY: Buffer.alloc(32, 7).toString("base64") },
}).trim().split("\n").at(-1));
// The packaged job, called the way the scheduler does: an empty POST. With no storage key it must not touch a database.
const runJob = (env) => execFileSync(process.execPath, ["-e", `(async () => {
  const { default: handler } = await import(${JSON.stringify(new URL("file://" + join(jobAlone, jobConfig.handler)).href)});
  const s = require("node:http").createServer(handler).listen(0, "127.0.0.1", async () => {
    const r = await fetch("http://127.0.0.1:" + s.address().port, { method: "POST" });
    console.log(r.status + JSON.stringify(await r.text()));
    s.close();
    s.closeAllConnections();
  });})()`], { cwd: jobAlone, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, ...jobConfig.environment, VERCEL: "1", CRON_SECRET: "", DATABASE_URL: "", NOTARA_DATA_DIR: join(jobAlone, "data"), NOTARA_DATA_KEY: "", ...env } }).trim().split("\n");
try {
  assert.deepEqual(runJob({}), ["Private payments job: nothing to do, private storage isn't set up", '200""']);
  assert.ok(!existsSync(join(jobAlone, "data")));
  assert.deepEqual(runJob({ NOTARA_CONFIDENTIAL: "1", NOTARA_DATA_KEY: Buffer.alloc(32, 7).toString("base64") }), ["Private payments job: done", '200""']);
  assert.deepEqual(cold(), [200, 400], "with the core");
  rmSync(join(alone, CORE, "notara_payment_core_bg.wasm"));
  assert.deepEqual(cold(), [200, 404], "without the core");
} finally {
  for (const dir of [alone, jobAlone]) rmSync(dir, { recursive: true, force: true });
}

process.chdir(fileURLToPath(fn));
Object.assign(process.env, config.environment, { VERCEL: "1" });
const { default: handler } = await import(new URL(config.handler, fn));
const server = createServer(handler).listen(0, "127.0.0.1");
await once(server, "listening");
try {
  const get = (path) => fetch("http://127.0.0.1:" + server.address().port + path);
  const health = await get("/v1/health");
  assert.equal(health.status, 200);
  assert.equal(health.headers.get("cache-control"), "no-store");
  assert.equal((await health.json()).public, true);
  assert.equal((await get("/api/assets")).status, 200);
  assert.equal((await get("/api/demo/run")).status, 404);
  assert.equal((await get("/api/confidential/invoices")).status, 404);
  console.log("Packaged public server, route restrictions, static output and headers passed");
  console.log(`Payment core: ${vectors.length} shared vectors passed in the package, loads in ${loadMs.toFixed(0)} ms`);
} finally {
  server.close();
}

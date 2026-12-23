import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ROOT } from "../../passport/src/config.ts";
import { coreReady, decide } from "../core.ts";

const PKG = "crates/payment-core/pkg";

test("the WASM build gives the same answer as native Rust on every shared vector", () => {
  const vectors = JSON.parse(readFileSync(join(ROOT, "crates/payment-core/vectors.json"), "utf8"));
  assert.ok(vectors.length > 200);
  for (const { name, request, response } of vectors) assert.deepEqual({ v: 1, ...decide(request) }, response, name);
});

test("a missing, broken or incompatible build turns confidential payments off and nothing else", () => {
  const root = mkdtempSync(join(tmpdir(), "notara-core-"));
  const pkg = join(root, PKG);
  const fake = (answer: string) => `exports.decide = (r) => ${answer};`;
  const builds: Record<string, () => void> = {
    missing: () => rmSync(pkg, { recursive: true, force: true }),
    "missing WASM": () => (cpSync(join(ROOT, PKG), pkg, { recursive: true }), rmSync(join(pkg, "notara_payment_core_bg.wasm"))),
    "cut-off WASM": () => (cpSync(join(ROOT, PKG), pkg, { recursive: true }), writeFileSync(join(pkg, "notara_payment_core_bg.wasm"), readFileSync(join(ROOT, PKG, "notara_payment_core_bg.wasm")).subarray(0, 5000))),
    "another version": () => writeFileSync(join(pkg, "notara_payment_core.js"), fake(`JSON.stringify({ v: 2, ...(r.includes('"0"') ? { ok: false, code: "bad_amount" } : { ok: true, result: "1500000" }) })`)),
    "one that refuses everything": () => writeFileSync(join(pkg, "notara_payment_core.js"), fake(`'{"code":"bad_amount","ok":false,"v":1}'`)),
    "one that accepts everything": () => writeFileSync(join(pkg, "notara_payment_core.js"), fake(`'{"ok":true,"result":"1500000","v":1}'`)),
  };
  const probe = `
    process.env.VERCEL = "1";
    const { app } = await import(${JSON.stringify(pathToFileURL(join(ROOT, "server/index.ts")).href)});
    const { createServer } = await import("node:http");
    const s = createServer(app).listen(0, "127.0.0.1", async () => {
      const at = (path, init) => fetch("http://127.0.0.1:" + s.address().port + path, init).then((r) => r.status);
      console.log(JSON.stringify([await at("/v1/health"), await at("/api/confidential/session/challenge", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })]));
      s.close();
      s.closeAllConnections(); // not process.exit(), which crashes Node on Windows while fetch is closing its sockets
    });`;
  try {
    mkdirSync(join(root, "passport"));
    cpSync(join(ROOT, "passport/policy.json"), join(root, "passport/policy.json"));
    const run = () => {
      const out = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", probe], {
        cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, NOTARA_ROOT: root, NOTARA_DATA_DIR: join(root, "data"), NOTARA_CONFIDENTIAL: "1", NOTARA_PUBLIC: "1", DATABASE_URL: "" },
      });
      return JSON.parse(out.trim().split("\n").at(-1)!);
    };
    cpSync(join(ROOT, PKG), pkg, { recursive: true });
    const [health, confidential] = run();
    assert.equal(health, 200);
    assert.notEqual(confidential, 404, "control: a good build is on");
    for (const [name, install] of Object.entries(builds)) {
      install();
      mkdirSync(pkg, { recursive: true });
      assert.deepEqual(run(), [200, 404], name);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("a request the core can't read is refused, and the core keeps working", () => {
  assert.equal(coreReady(), true);
  assert.deepEqual(decide({ op: "nope" }), { ok: false, code: "bad_request" });
  assert.throws(() => decide({ op: "withdrawalInput", amount: 1n }), { message: "Payment checks are unavailable" });
  assert.deepEqual(decide({ op: "withdrawalInput", destination: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", amount: "5" }), { ok: true, result: "5000000" });
});

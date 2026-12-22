// Run against the disposable Vercel Build Output, without a deployment or wallet.
import assert from "node:assert/strict";
import { once } from "node:events";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const output = new URL("../.vercel/output/", import.meta.url);
const fn = new URL("functions/api.func/", output);
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const config = json(new URL(".vc-config.json", fn));
assert.equal(config.environment.NOTARA_PUBLIC, "1");
assert.equal(config.handler, "index.mjs");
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
} finally {
  server.close();
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { neonConfig } from "@neondatabase/serverless";

// Exercise the real Neon query builder and Postgres SQL without a remote database.
// Node's test runner isolates this file (and the db module singleton) in its own process.
test("Postgres preserves concurrent invoice fields and refuses a second settlement", async (t) => {
  const pg = new PGlite();
  const originalFetch = neonConfig.fetchFunction;
  const originalUrl = process.env.DATABASE_URL;
  t.after(async () => {
    neonConfig.fetchFunction = originalFetch;
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
    await pg.close();
  });
  process.env.DATABASE_URL = "postgresql://test:test@fixture.invalid/notara";
  let queries = 0;
  neonConfig.fetchFunction = async (_url: string, { body }: { body: string }) => {
    const { query, params } = JSON.parse(body);
    const result = await pg.query<unknown[]>(query, params, { rowMode: "array" });
    queries++;
    // Neon transports raw PG fields over HTTP. The driver decodes JSONB from text.
    return Response.json({
      fields: result.fields,
      rows: result.rows.map((row) => row.map((v) => typeof v === "object" ? JSON.stringify(v) : String(v))),
      rowCount: result.affectedRows ?? result.rows.length,
    });
  };

  const { docs } = await import("../db.ts");
  const invoices = docs<{ status: string; note?: string; paidAt?: string }>("invoices");
  const id = "INV-0001";
  const now = "2026-12-21T00:00:00Z";
  assert.equal(await invoices.insert(id, now, { status: "unpaid" }), true);
  assert.equal(await invoices.insert(id, now, { status: "unpaid" }), false);
  await Promise.all([
    invoices.merge(id, { note: "synthetic" }),
    invoices.mergeUnless(id, { status: "paid" }, "status", "paid"),
  ]);
  assert.equal(await invoices.mergeUnless(id, { status: "failed" }, "status", "paid"), undefined);
  const claims = await Promise.all([invoices.setOnce(id, "paidAt", now), invoices.setOnce(id, "paidAt", now)]);
  assert.equal(claims.filter(Boolean).length, 1);
  assert.deepEqual(await invoices.get(id), { status: "paid", note: "synthetic", paidAt: now });
  assert.ok(queries > 0);
});

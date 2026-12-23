import { test } from "node:test";
import assert from "node:assert/strict";
import { usePglite } from "./pglite.ts";

// Exercise the real Neon query builder and Postgres SQL without a remote database.
// Node's test runner isolates this file (and the db module singleton) in its own process.
test("Postgres preserves concurrent invoice fields and refuses a second settlement", async (t) => {
  const db = usePglite(t);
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
  assert.ok(db.queries > 0);
});

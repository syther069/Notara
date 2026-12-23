import { test } from "node:test";
import assert from "node:assert/strict";
import { usePglite } from "./pglite.ts";
import { privateStoreCases } from "./private-store-cases.ts";

test("private records on Postgres", async (t) => {
  const { pg } = usePglite(t);
  const { docs } = await import("../db.ts");
  await docs("invoices").count();
  const tables = async () => (await pg.query("select tablename from pg_tables where tablename like 'private_%'")).rows.length;
  assert.equal(await tables(), 0, "ordinary use never creates private tables");
  await privateStoreCases(t, async (sql) => (await pg.query<any>(sql)).rows);
  assert.equal(await tables(), 5);
});

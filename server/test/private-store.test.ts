import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateStoreCases } from "./private-store-cases.ts";

test("private records on SQLite", async (t) => {
  delete process.env.DATABASE_URL;
  const dir = (process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-private-")));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const { docs } = await import("../db.ts");
  await docs("invoices").count();
  const db = new DatabaseSync(join(dir, "notara.db"));
  t.after(() => db.close());
  const tables = () => db.prepare("select name from sqlite_master where name like 'private_%'").all().length;
  assert.equal(tables(), 0, "ordinary use never creates private tables");
  await privateStoreCases(t, async (sql) => db.prepare(sql).all());
  assert.ok(tables() > 0);
});

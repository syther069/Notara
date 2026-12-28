import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateOriginCases } from "./private-origin-cases.ts";

test("where a withdrawal came from, on SQLite", async (t) => {
  delete process.env.DATABASE_URL;
  const dir = (process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-origins-")));
  const { docs } = await import("../db.ts");
  await docs("invoices").count();
  const db = new DatabaseSync(join(dir, "notara.db"));
  t.after(() => db.close());
  const hook: { before?: (sql: string) => unknown } = {}, { prepare } = DatabaseSync.prototype;
  t.mock.method(DatabaseSync.prototype, "prepare", function (this: DatabaseSync, sql: string) {
    // The server's own statements only.
    if (this !== db) hook.before?.(sql);
    return prepare.call(this, sql);
  });
  await privateOriginCases(t, async (sql) => db.prepare(sql).all(), hook);
});

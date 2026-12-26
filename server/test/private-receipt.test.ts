import { test } from "node:test";
import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateReceiptCases } from "./private-receipt-cases.ts";

test("receipts on SQLite", async (t) => {
  delete process.env.DATABASE_URL;
  const dir = (process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-receipts-")));
  const { docs } = await import("../db.ts");
  await docs("invoices").count();
  const db = new DatabaseSync(join(dir, "notara.db"));
  t.after(() => db.close());
  await privateReceiptCases(t, async (sql) => db.prepare(sql).all());
});

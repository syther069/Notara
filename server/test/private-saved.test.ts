import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateTerms, privateTermsMessage } from "../private-invoice.ts";
import signed from "./fixture-signed-terms.json" with { type: "json" };
import { savedInvoiceCases } from "./private-saved-cases.ts";

// Written by the first version of these rules, before they moved to Rust. A changed letter would make saved signatures worthless.
test("the text a business signs, and what is refused, is the same as when the first invoices were signed", () => {
  assert.ok(signed.length > 140);
  for (const { name, raw, now, merchant = "merchant.example.near", message, error } of signed as any[]) {
    const make = () => privateTermsMessage(privateTerms(raw, merchant, now));
    if (error) assert.throws(make, { message: error }, name);
    else assert.equal(make(), message, name);
  }
  // Half an emoji was let through to the wallet once, but no signature over it ever passed. Now it is refused before that.
  assert.throws(() => privateTerms({ payer: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", amount: "10", description: "a\ud83cb" }, "merchant.example.near"), { message: "These invoice details can't be used" });
});

test("invoices saved by the first version still open, check out and get paid, on SQLite", async (t) => {
  delete process.env.DATABASE_URL;
  const dir = (process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-saved-")));
  const db = new DatabaseSync(join(dir, "notara.db"));
  t.after(() => db.close());
  await savedInvoiceCases(t, async (sql) => db.prepare(sql).all());
});

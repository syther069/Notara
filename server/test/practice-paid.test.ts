// The practice script makes a paid invoice that every later step accepts, and only ever in the practice database.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { KeyPair } from "near-api-js";
import { sign } from "near-sign-verify";
import type { PrivateAsk } from "../confidential.ts";

test("a practice payment works for the report about a withdrawal, and only in the practice database", async () => {
  delete process.env.DATABASE_URL;
  const dir = join(mkdtempSync(join(tmpdir(), "notara-")), "practice");
  Object.assign(process.env, { NOTARA_DATA_DIR: dir, NOTARA_DATA_KEY: randomBytes(32).toString("base64") });
  const { practisePaid } = await import("../../scripts/practice-paid.ts");
  const { createInvoice, listInvoices } = await import("../private-store.ts");
  const { privateTerms, privateTermsMessage } = await import("../private-invoice.ts");
  const { privateOrigins } = await import("../private-origin.ts");
  const merchant = "studio.near", now = Date.now();
  assert.deepEqual(await listInvoices({ merchant }), []);
  assert.equal(await practisePaid(), undefined, "nothing to mark");

  const terms = privateTerms({ payer: "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", amount: "12.5", description: "Logo" }, merchant);
  const token = await sign(privateTermsMessage(terms), { signer: KeyPair.fromRandom("ed25519").toString() as any, accountId: merchant, recipient: "notara" });
  const id = await createInvoice({ merchant, payer: terms.payer, terms: { ...terms, token }, nonce: randomBytes(32), deleteAt: now + 1e9 });
  for (const [name, value] of [["NOTARA_DATA_DIR", join(dir, "..")], ["DATABASE_URL", "postgres://hosted"]] as const) {
    const before = process.env[name];
    process.env[name] = value;
    await assert.rejects(practisePaid(), /only on the practice database/);
    before === undefined ? delete process.env[name] : (process.env[name] = before);
  }
  assert.equal(await practisePaid(), "Logo");
  assert.equal(await practisePaid(), undefined, "each invoice once");
  assert.equal((await listInvoices({ merchant }))[0].state, "settled");

  const ask = { merchant: async () => merchant, limit: async () => {} } as unknown as PrivateAsk;
  const nobody = (async () => Response.json({ result: null })) as unknown as typeof fetch;
  const run = (step: string, body: object = {}) => privateOrigins(step, body, ask, { fetch: nobody }) as Promise<any>;
  const [w] = (await run("/withdrawals")).withdrawals;
  assert.equal(w.seen, "notYet", "it never claims to be on the chain");
  const { shown } = await run("/preview", { id: w.id, invoices: [id], person: "Priya", name: "Studio", until: new Date(now + 1e8).toISOString() });
  assert.equal(shown.origin.unexplained, "0");
});

import { test } from "node:test";
import { usePglite } from "./pglite.ts";
import { savedInvoiceCases } from "./private-saved-cases.ts";

test("invoices saved by the first version still open, check out and get paid, on Postgres", async (t) => {
  const { pg } = usePglite(t);
  await savedInvoiceCases(t, async (sql) => (await pg.query<any>(sql)).rows);
});

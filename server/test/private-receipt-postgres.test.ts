import { test } from "node:test";
import { usePglite } from "./pglite.ts";
import { privateReceiptCases } from "./private-receipt-cases.ts";

test("receipts on Postgres", async (t) => {
  const { pg } = usePglite(t);
  await privateReceiptCases(t, async (sql) => (await pg.query<any>(sql)).rows);
});

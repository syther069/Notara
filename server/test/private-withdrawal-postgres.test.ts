import { test } from "node:test";
import { usePglite } from "./pglite.ts";
import { privateWithdrawalCases } from "./private-withdrawal-cases.ts";

test("real withdrawals on Postgres", async (t) => {
  const { pg } = usePglite(t);
  await privateWithdrawalCases(t, async (sql) => (await pg.query<any>(sql)).rows);
});

import { test } from "node:test";
import { usePglite } from "./pglite.ts";
import { privateOriginCases } from "./private-origin-cases.ts";

test("where a withdrawal came from, on Postgres", async (t) => {
  const { pg } = usePglite(t);
  const hook: { before?: (sql: string) => unknown } = {}, query = pg.query.bind(pg);
  // Only the server asks for arrays.
  pg.query = (async (sql: string, params?: any[], options?: any) => {
    if (options?.rowMode === "array") await hook.before?.(sql);
    return query(sql, params, options);
  }) as typeof pg.query;
  await privateOriginCases(t, async (sql) => (await pg.query<any>(sql)).rows, hook);
});

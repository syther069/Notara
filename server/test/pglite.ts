import type { TestContext } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { neonConfig } from "@neondatabase/serverless";

/** Points DATABASE_URL at an in-memory Postgres behind Neon's real driver. Import the db module after calling this. */
export function usePglite(t: TestContext) {
  const pg = new PGlite();
  const originalFetch = neonConfig.fetchFunction;
  const originalUrl = process.env.DATABASE_URL;
  t.after(async () => {
    neonConfig.fetchFunction = originalFetch;
    if (originalUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalUrl;
    await pg.close();
  });
  process.env.DATABASE_URL = "postgresql://test:test@fixture.invalid/notara";
  const state = { pg, queries: 0 };
  neonConfig.fetchFunction = async (_url: string, { body }: { body: string }) => {
    const { query, params } = JSON.parse(body);
    state.queries++;
    try {
      const result = await pg.query<unknown[]>(query, params, { rowMode: "array" });
      // Neon transports raw PG fields over HTTP. The driver decodes JSONB from text.
      return Response.json({
        fields: result.fields,
        rows: result.rows.map((row) => row.map((v) => (v === null ? null : typeof v === "object" ? JSON.stringify(v) : String(v)))),
        rowCount: result.affectedRows ?? result.rows.length,
      });
    } catch (e: any) {
      return Response.json({ message: e.message, code: e.code, detail: e.detail }, { status: 400 }); // as Neon does
    }
  };
  return state;
}

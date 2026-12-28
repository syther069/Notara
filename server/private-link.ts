// A link that shows one thing to one person, opened with a six-digit code that the merchant sends another way. Used for
// receipts (private-receipt.ts) and for where a withdrawal came from (private-origin.ts). This file stores the links and
// finds out who is asking. What a link may show, for how long and to whom, is decided in Rust.
//  - The code works once and ties the link to the browser it was typed into.
//  - A link that is ended, over, someone else's or made up gets the same answer as an address that doesn't exist.
//  - The database holds only keyed hashes of the link, its code and that browser.

import { randomInt } from "node:crypto";
import { PrivateError, type PrivateAsk } from "./confidential.ts";
import { iso, moreTables, newId, open, ref, seal } from "./private-store.ts";

/** The random key of a viewer's browser. One for all links, so an accountant with many clients keeps one cookie. */
const BROWSER_COOKIE = "notara_viewer";
/** As long as the longest link in receipt.rs, counted from the last visit. */
const BROWSER_COOKIE_S = 90 * 24 * 3600;

/** How a link stands for whoever is asking, as the Rust rules want it. */
export interface LinkState { revoked: boolean; browser: "same" | "new" | "other"; code: boolean; tries: number }
/** The merchant's own look at what a link would show. */
export const PREVIEW: LinkState = { revoked: false, browser: "same", code: false, tries: 0 };

const PROBLEMS: Record<string, string> = {
  bad_expiry: "Pick an end date in the next 90 days",
  bad_person: "Say who may open it, in 80 characters at most and on one line",
  bad_name: "Write your business name, in 80 characters at most and on one line",
};
export const refuseLink = (code: string, other: string): never => {
  throw new PrivateError(400, code, PROBLEMS[code] ?? other);
};

/** One readable line. A line break or a hidden direction mark could make it read as something else. */
export function line(value: unknown, code: "bad_person" | "bad_name"): string {
  const text = typeof value === "string" ? value.trim() : "";
  return text && text.length <= 80 && !/[\p{Cc}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(text) ? text : refuseLink(code, "");
}

/**
 * One kind of link, in its own table. `parent` is the column that says what a link is about, and `S` is what is stored
 * with it, encrypted for its exact row. `before` makes the tables the parent needs.
 */
export function privateLinks<S extends { person: string }>(kind: string, table: string, parent: { column: string; type: string }, before: string[] = []) {
  type Stored = S & { merchant: string; code: string };
  const sql = moreTables([
    ...before,
    // The id, the code and the browser are keyed hashes. "browser" is empty until the code was used.
    `create table if not exists ${table} (
    id text primary key, ${parent.column} ${parent.type}, merchant text not null, until text not null,
    tries integer not null default 0, browser text, opened_at text, ended_at text, sealed text not null, check ((browser is null) = (opened_at is null)))`,
    `create index if not exists ${table}_merchant on ${table} (merchant, until)`,
  ]);
  const codeRef = (code: string) => ref(`${kind} code`, code);
  /** A row moved to another parent, or given a later end, no longer opens. */
  const place = (r: any) => [`${kind} link`, r.id, r[parent.column], r.until];

  return {
    /** Makes a link. Its secret and its code are answered once and can't be looked up again. */
    async make(about: string, merchant: string, until: number, shown: S): Promise<{ link: string; code: string }> {
      const link = newId("");
      const code = String(randomInt(1_000_000)).padStart(6, "0");
      const id = ref(`${kind} link`, link);
      const sealed = seal(place({ id, [parent.column]: about, until: iso(until) }), { ...shown, merchant, code: codeRef(code) } satisfies Stored);
      await sql(`insert into ${table} (id, ${parent.column}, merchant, until, sealed) values ($1, $2, $3, $4, $5)`, [id, about, ref("merchant", merchant), iso(until), sealed]);
      return { link, code };
    },

    /** Every link that can still be opened, so none is out of the merchant's reach. */
    async list(merchant: string, now: number) {
      const found = await sql(`select * from ${table} where merchant = $1 and until > $2 and ended_at is null order by until, id`, [ref("merchant", merchant), iso(now)]);
      return found.map((r) => {
        const shown: Stored = open(place(r), r.sealed);
        // Once it was opened, codes no longer count. Before that, every one so far was wrong.
        return { about: r[parent.column] as string, shown, link: { id: r.id as string, person: shown.person, until: r.until as string, openedAt: r.opened_at as string | null, wrongCodes: r.browser ? 0 : (r.tries as number) } };
      });
    },

    /** Someone else's link stays open, and nothing says so. */
    async end(merchant: string, link: unknown, now: number): Promise<void> {
      await sql(`update ${table} set ended_at = $3 where id = $1 and merchant = $2 and ended_at is null`, [String(link), ref("merchant", merchant), iso(now)]);
    },

    /** Answers the person behind a link. `view` asks the rules, and gets how the link stands. Undefined means "not found". */
    async open<V>(b: any, ask: PrivateAsk, now: number, view: (shown: Stored, about: string, until: number, state: LinkState) => Promise<V | undefined>): Promise<V | undefined> {
      await ask.limit("signIn");
      // Set on every answer, before anything is looked up. The browser has it before it sends a code, so an answer that
      // gets lost on the way can't lock the right person out.
      const key = ask.cookie(BROWSER_COOKIE) ?? newId("");
      ask.setCookie(BROWSER_COOKIE, key, BROWSER_COOKIE_S);
      if (typeof b.link !== "string" || !/^[\w-]{43}$/.test(b.link)) return undefined;

      const id = ref(`${kind} link`, b.link);
      const code = typeof b.code === "string" && /^\d{6}$/.test(b.code) ? b.code : undefined;
      // A try is counted before the code is compared, so tries sent at the same moment can't get past the limit.
      const [r] = code === undefined
        ? await sql(`select * from ${table} where id = $1`, [id])
        : await sql(`update ${table} set tries = tries + 1 where id = $1 returning *`, [id]);
      if (!r) return undefined;

      const s: Stored = open(place(r), r.sealed);
      // With the link in it, the database can't tell that two links were opened in the same browser.
      const mine = ref(`${kind} browser`, JSON.stringify([id, key]));
      const browser = r.browser === null ? "new" : r.browser === mine ? "same" : "other";
      const seen = await view(s, r[parent.column], Date.parse(r.until), { revoked: r.ended_at !== null, browser, code: code !== undefined && codeRef(code) === s.code, tries: r.tries });
      if (!seen || browser === "same") return seen;
      // Two people can type the code at the same moment. The first one gets the link.
      const claimed = await sql(`update ${table} set browser = $2, opened_at = $3 where id = $1 and ended_at is null and (browser is null or browser = $2) returning id`, [id, mine, iso(now)]);
      return claimed.length ? seen : undefined;
    },

    /** Removes links that are over or were ended. */
    async expire(now: number): Promise<void> {
      await sql(`delete from ${table} where until <= $1 or ended_at is not null`, [iso(now)]);
    },
  };
}

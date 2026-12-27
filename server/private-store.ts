// Private invoices, their payment attempts and who is signed in to see them. Kept apart from server/invoices.ts, whose records are public by link.
//  - Every read names who is asking, and that is part of the query. "Not yours" and "doesn't exist" look the same.
//  - The database never sees names, amounts, wording or transactions. Values are encrypted with NOTARA_DATA_KEY, and
//    the columns we search by hold keyed hashes. Notara's server can read them, so this is not end-to-end encryption.
//  - The money rules are database constraints, so they hold when several copies of the server run at once.
// The tables are created on first use, which needs that key. Ordinary payments never touch them.
// shortcut: one key and no rotation, add a key id to `seal` before the key ever has to change.

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { rows } from "./db.ts";

/** The provider's terms let us keep its data for 24 hours. Cleanup runs once an hour, up to 15 minutes late, so it is due before that. */
export const PROVIDER_DATA_MS = 22 * 3_600_000;
const ENDED = "('refunded', 'failed')";
const SCHEMA = [
  `create table if not exists private_invoices (
    id text primary key, merchant text not null, payer text not null, created_at text not null, delete_at text not null, sealed text not null)`,
  "create index if not exists private_invoices_merchant on private_invoices (merchant, created_at)",
  "create index if not exists private_invoices_payer on private_invoices (payer, created_at)",
  // The state names are the Rust core's. "settled_by" is a hash of the deposit transaction that paid the invoice.
  `create table if not exists private_attempts (
    id text primary key, invoice_id text not null references private_invoices (id) on delete cascade, version integer not null default 0,
    state text not null check (state in ('awaiting', 'incomplete', 'processing', 'unclear', 'review', 'settled', 'refunded', 'failed')),
    standing text not null, deposit text not null unique, settled_by text unique, quote text, quote_until text not null, paid_at text, cancelled_at text,
    check ((state = 'settled') = (settled_by is not null)))`,
  // One open or paid attempt per invoice. Cancelling an invoice takes that place too, as a row in review with "cancelled_at".
  `create unique index if not exists private_attempts_open on private_attempts (invoice_id) where state not in ${ENDED}`,
  // One row per sign-in, from the signature to the end, so ending it and finishing it can't both win. Both ids are hashes.
  `create table if not exists private_sessions (
    challenge text primary key, id text unique, until text not null, state text not null check (state in ('opening', 'open', 'ended')), sealed text,
    check ((state = 'open') = (id is not null)), check ((state = 'open') = (sealed is not null)))`,
  // Merchants who proved they can sign a withdrawal, and with which key.
  "create table if not exists private_tested (merchant text primary key, until text not null, sealed text not null)",
  // How many requests came from one caller. The id is a hash of the action, the caller and the ten minutes it is for.
  "create table if not exists private_counts (id text primary key, until text not null, used integer not null)",
];

export type State = "awaiting" | "incomplete" | "processing" | "unclear" | "review" | "settled" | "refunded" | "failed";
/** Where an attempt stands, exactly as the Rust core returns it. */
export interface Standing {
  state: State;
  lastAt: number;
  depositSeen: boolean;
  settledBy: string | null;
  /** Set once the merchant ended it: they have the money, it never came or went back, or they cancelled the invoice unpaid. */
  said?: "received" | "returned" | "cancelled";
}
export type Viewer = { merchant: string } | { payer: string };
export interface PrivateInvoice {
  id: string;
  role: "merchant" | "payer";
  createdAt: string;
  terms: unknown;
  /** "unpaid" when no attempt is open or paid. "cancelled" when the merchant took it back before that. */
  state: State | "unpaid" | "cancelled";
  /** Attempts that ended without paying it, and how the newest one ended. */
  earlier?: { count: number; last: "unpaid" | "refunded" | "failed" | "cleared" };
  /** The merchant said the money arrived. Nothing proved it, so it isn't paid, but it can't be paid again either. */
  closed?: true;
  /** Only the merchant can say what became of the payment. Nothing will find out by itself any more. */
  needsMerchant?: true;
}

// ---- encryption

function secret(): Buffer | undefined {
  const text = process.env.NOTARA_DATA_KEY ?? "";
  const key = Buffer.from(text, "base64");
  return key.length === 32 && key.toString("base64") === text ? key : undefined;
}
/** Whether a usable key is set: 32 random bytes in base64 (`openssl rand -base64 32`). */
export const storeReady = () => secret() !== undefined;

function subkey(use: string): Buffer {
  const key = secret();
  if (!key) throw new Error("Private storage isn't set up");
  return Buffer.from(hkdfSync("sha256", key, "", `notara private ${use} v1`, 32));
}

/** A keyed hash to search and compare by. `kind` keeps, say, a merchant and a payer of the same name apart. */
const ref = (kind: string, value: string) => createHmac("sha256", subkey("lookup")).update(JSON.stringify([kind, value.toLowerCase()])).digest("base64url");

/** Encrypts for one exact place. Moved to another row or column, it no longer opens. */
function seal(place: unknown[], value: unknown): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", subkey("text"), iv).setAAD(Buffer.from(JSON.stringify(place)));
  return Buffer.concat([iv, c.update(JSON.stringify(value), "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
}

function open(place: unknown[], sealed: string): any {
  const key = subkey("text");
  try {
    const b = Buffer.from(sealed, "base64url");
    const d = createDecipheriv("aes-256-gcm", key, b.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(JSON.stringify(place))).setAuthTag(b.subarray(-16));
    return JSON.parse(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString("utf8"));
  } catch {
    throw new Error("Private data can't be read");
  }
}

// ---- storage

let created: Promise<unknown> | undefined;
async function sql(text: string, params: unknown[] = []) {
  subkey("text"); // no key, no tables
  await (created ??= (async () => {
    for (const s of SCHEMA) await rows(s);
    // Tables made before paid dates were kept, or before an invoice could be cancelled. SQLite can't add a column "if not exists".
    for (const column of ["paid_at", "cancelled_at"]) await rows(`select ${column} from private_attempts limit 0`).catch(() => rows(`alter table private_attempts add column ${column} text`));
  })().catch((e) => { created = undefined; throw e; }));
  return rows(text, params);
}
const newId = (prefix: string) => prefix + randomBytes(32).toString("base64url");
const iso = (ms: number) => new Date(ms).toISOString();

/** Runs SQL for private tables that live in another file. Their `schema` runs on first use, after the tables above. */
export function moreTables(schema: string[]) {
  let made: Promise<unknown> | undefined;
  return async (text: string, params: unknown[] = []) => {
    await (made ??= (async () => { await sql("select 1 as ok"); for (const s of schema) await rows(s); })().catch((e) => { made = undefined; throw e; }));
    return sql(text, params);
  };
}
export { iso, newId, open, ref, seal };

/**
 * Saves an invoice and returns its id. The caller has checked the merchant's signature. The id comes from that
 * signature's nonce, so sending the same signature again finds the same invoice instead of making another.
 */
export async function createInvoice(i: { merchant: string; payer: string; terms: unknown; nonce: Uint8Array; deleteAt: number; now?: number }): Promise<string> {
  const id = `cp_${ref("invoice", JSON.stringify([i.merchant, Buffer.from(i.nonce).toString("hex")]))}`;
  const [merchant, payer] = [ref("merchant", i.merchant), ref("payer", i.payer)];
  await sql("insert into private_invoices (id, merchant, payer, created_at, delete_at, sealed) values ($1, $2, $3, $4, $5, $6) on conflict do nothing",
    [id, merchant, payer, iso(i.now ?? Date.now()), iso(i.deleteAt), seal(["invoice", id, merchant, payer], i.terms)]);
  return id;
}

async function find(viewer: Viewer, now: number, id?: string): Promise<PrivateInvoice[]> {
  const role = "merchant" in viewer ? "merchant" : "payer";
  const who = "merchant" in viewer ? viewer.merchant : viewer.payer;
  if (!who) return [];
  const found = await sql(
    `select i.id, i.merchant, i.payer, i.created_at, i.sealed, a.state, a.id as attempt, a.version, a.standing, a.quote is not null and a.quote_until > $2 as tracked from private_invoices i
     left join private_attempts a on a.invoice_id = i.id and a.state not in ${ENDED}
     where i.${role} = $1${id === undefined ? "" : " and i.id = $3"} order by i.created_at desc limit 100`,
    [ref(role, who), iso(now), ...(id === undefined ? [] : [id])],
  );
  const ended = await sql(
    `select a.* from private_attempts a join private_invoices i on i.id = a.invoice_id
     where i.${role} = $1 and a.state in ${ENDED}${id === undefined ? "" : " and i.id = $2"} order by a.quote_until`,
    id === undefined ? [ref(role, who)] : [ref(role, who), id],
  );
  const earlier = new Map<string, PrivateInvoice["earlier"]>();
  for (const r of ended) {
    const { depositSeen, said } = open(["standing", r.id, r.version, r.state], r.standing) as Standing;
    earlier.set(r.invoice_id, { count: (earlier.get(r.invoice_id)?.count ?? 0) + 1, last: r.state === "refunded" ? "refunded" : said ? "cleared" : depositSeen ? "failed" : "unpaid" });
  }
  return found.map((r) => {
    const said = r.state === "review" ? (open(["standing", r.attempt, r.version, r.state], r.standing) as Standing).said : undefined;
    const cancelled = said === "cancelled", closed = !!said && !cancelled;
    return {
      id: r.id, role, createdAt: r.created_at, terms: open(["invoice", r.id, r.merchant, r.payer], r.sealed), state: cancelled ? "cancelled" : (r.state ?? "unpaid"),
      ...(earlier.has(r.id) && { earlier: earlier.get(r.id) }),
      ...(closed && { closed }),
      ...(!said && r.state && r.state !== "settled" && (r.state === "review" || !r.tracked) && { needsMerchant: true as const }),
    };
  });
}
/** The invoice, if this signed-in viewer is its merchant or its client. */
export const readInvoice = async (id: string, viewer: Viewer, now = Date.now()): Promise<PrivateInvoice | undefined> => (await find(viewer, now, id))[0];
/** The viewer's newest 100 invoices. */
export const listInvoices = (viewer: Viewer): Promise<PrivateInvoice[]> => find(viewer, Date.now());

/** Starts a payment attempt. Undefined if the invoice has one that is open or paid, or the deposit address was used before. */
export async function openAttempt(a: { invoiceId: string; depositAddress: string; depositMemo?: string; quote: unknown; standing: Standing; quoteUntil: number; now?: number }): Promise<string | undefined> {
  if (a.quoteUntil > (a.now ?? Date.now()) + PROVIDER_DATA_MS) throw new Error("Provider data can be kept for 24 hours at most");
  const id = newId("at_");
  const r = await sql(
    `insert into private_attempts (id, invoice_id, state, standing, deposit, settled_by, quote, quote_until) values ($1, $2, $3, $4, $5, $6, $7, $8)
     on conflict do nothing returning id`,
    [id, a.invoiceId, a.standing.state, seal(["standing", id, 0, a.standing.state], a.standing), ref("deposit", JSON.stringify([a.depositAddress, a.depositMemo ?? null])),
      settledRef(a.standing), seal(["quote", id], a.quote), iso(a.quoteUntil)],
  );
  return r[0]?.id;
}
/** Saves the core's cancelling in the invoice's one place for an open payment. False if something already has that place. */
export async function saveCancelled(invoiceId: string, standing: Standing, now = Date.now()): Promise<boolean> {
  const id = newId("at_");
  const r = await sql(
    `insert into private_attempts (id, invoice_id, state, standing, deposit, quote_until, cancelled_at) values ($1, $2, $3, $4, $5, $6, $6)
     on conflict do nothing returning id`,
    [id, invoiceId, standing.state, seal(["standing", id, 0, standing.state], standing), ref("cancelled", invoiceId), iso(now)],
  );
  return r.length > 0;
}
const settledRef = (s: Standing) => (s.settledBy === null ? null : ref("tx", s.settledBy));

export interface Attempt { id: string; invoiceId: string; version: number; standing: Standing; quote: unknown }
const attempt = (r: any, now: number): Attempt | undefined => r && {
  id: r.id, invoiceId: r.invoice_id, version: r.version, standing: open(["standing", r.id, r.version, r.state], r.standing),
  quote: r.quote !== null && r.quote_until > iso(now) ? open(["quote", r.id], r.quote) : null,
};
export const readAttempt = async (id: string, now = Date.now()) => attempt((await sql("select * from private_attempts where id = $1", [id]))[0], now);
/** Payments that may still arrive and whose details we may still use: one invoice's, one merchant's, or all of them. */
export async function pendingAttempts(now: number, which: { invoice?: string; merchant?: string }): Promise<Attempt[]> {
  const [only, value] = which.invoice ? ["and i.id = $2", which.invoice] : which.merchant ? ["and i.merchant = $2", ref("merchant", which.merchant)] : ["", undefined];
  const found = await sql(
    `select a.* from private_attempts a join private_invoices i on i.id = a.invoice_id
     where a.state in ('awaiting', 'incomplete', 'processing', 'unclear') and a.quote is not null and a.quote_until > $1 ${only}`,
    value === undefined ? [iso(now)] : [iso(now), value],
  );
  return found.flatMap((r) => {
    try {
      return [attempt(r, now)!];
    } catch {
      // One damaged row must not keep the others from being checked.
      console.error("A private payment can't be read");
      return [];
    }
  });
}
/** The invoice's attempt that is open or paid. There is at most one. */
export const currentAttempt = async (invoiceId: string, now: number) =>
  attempt((await sql(`select * from private_attempts where invoice_id = $1 and state not in ${ENDED}`, [invoiceId]))[0], now);

/**
 * Saves the core's decision, but only if nothing changed since `version` was read. On "conflict", read again and ask
 * the core again. A paid attempt can't become unpaid, and one deposit can't pay two invoices. Whoever gets "saved" for
 * a settling decision is the only one who does, so only they may act on it. The first one also dates the payment, and so
 * does the merchant's word that the money arrived.
 */
export async function saveStanding(id: string, version: number, standing: Standing, now = Date.now()): Promise<"saved" | "conflict"> {
  try {
    const r = await sql(
      `update private_attempts set version = version + 1, state = $3, standing = $4, settled_by = $5, paid_at = coalesce(paid_at, $6)
       where id = $1 and version = $2 and (settled_by is null or settled_by = $5) returning id`,
      [id, version, standing.state, seal(["standing", id, version + 1, standing.state], standing), settledRef(standing), standing.settledBy !== null || standing.said === "received" ? iso(now) : null],
    );
    return r.length ? "saved" : "conflict";
  } catch (e: any) {
    if (e?.code === "23505" || e?.errcode === 2067) return "conflict"; // unique violation in Postgres, SQLite
    throw e;
  }
}

// ---- sign-ins

/** Which sign-in: the merchant's or the client's. An id for one means nothing to the other. */
export type Door = "merchant" | "client";
const sessionRef = (door: Door, id: string) => ref(`${door} session`, id);
const sessionPlace = (door: Door, id: string) => ["session", sessionRef(door, id)];

/** What a wallet is asked to sign, encrypted for the browser to hold. Nothing is stored, so asking can't fill the database. */
export const sealChallenge = (door: Door, value: object, until: number): string => seal(["challenge", door], { ...value, until });
/** The value back, unless it was changed, has expired or was for the other door. */
export function openChallenge(door: Door, sealed: string, now: number): any {
  try {
    const c = open(["challenge", door], sealed);
    return c.until > now ? c : undefined;
  } catch {
    return undefined;
  }
}

/** Uses up a challenge. True only the first time. */
export async function claimChallenge(door: Door, sealed: string, until: number, now: number): Promise<boolean> {
  await sql("delete from private_sessions where until <= $1", [iso(now)]);
  return (await sql("insert into private_sessions (challenge, until, state) values ($1, $2, 'opening') on conflict do nothing returning state", [sessionRef(door, sealed), iso(until)])).length > 0;
}

/** Turns a claimed challenge into a session and returns its new id. Undefined if it was ended while we checked the wallet. */
export async function startSession(door: Door, challenge: string, value: object, until: number): Promise<string | undefined> {
  const id = newId("");
  const r = await sql("update private_sessions set state = 'open', id = $2, sealed = $3, until = $4 where challenge = $1 and state = 'opening' returning state",
    [sessionRef(door, challenge), sessionRef(door, id), seal(sessionPlace(door, id), value), iso(until)]);
  return r.length ? id : undefined;
}

const sessionRow = async (door: Door, id: string, now: number) => (await sql("select sealed from private_sessions where id = $1 and until > $2", [sessionRef(door, id), iso(now)]))[0]?.sealed as string | undefined;
export async function readSession<T>(door: Door, id: string, now: number): Promise<T | undefined> {
  const sealed = await sessionRow(door, id, now);
  return sealed && open(sessionPlace(door, id), sealed);
}

/** Changes a session's contents without losing another request's change. Undefined if it has ended. */
export async function changeSession<T extends object>(door: Door, id: string, now: number, change: (value: T) => T): Promise<T | undefined> {
  for (let tries = 0; tries < 10; tries++) {
    const before = await sessionRow(door, id, now);
    if (!before) return undefined;
    const value = change(open(sessionPlace(door, id), before));
    if ((await sql("update private_sessions set sealed = $1 where id = $2 and sealed = $3 returning state", [seal(sessionPlace(door, id), value), sessionRef(door, id), before])).length) return value;
  }
  throw new Error("The session is busy");
}

/** Ends whatever this cookie stands for: a session, or a sign-in still being checked. The row stays, empty, until it is due. */
export async function endSession(door: Door, id: string): Promise<void> {
  await sql("update private_sessions set state = 'ended', id = null, sealed = null where challenge = $1 or id = $1", [sessionRef(door, id)]);
}

// ---- merchants who passed the withdrawal test

const TESTED_MS = 90 * 24 * 3_600_000;
const testedPlace = (merchant: string) => ["tested", ref("merchant", merchant)];
/** Remembers which key passed. A later test replaces it. */
export async function saveTested(merchant: string, publicKey: string, now: number): Promise<void> {
  await sql("insert into private_tested (merchant, until, sealed) values ($1, $2, $3) on conflict (merchant) do update set until = excluded.until, sealed = excluded.sealed",
    [ref("merchant", merchant), iso(now + TESTED_MS), seal(testedPlace(merchant), publicKey)]);
}
/** The key that passed in the last 90 days. The caller checks that NEAR Intents still accepts it. */
export async function testedKey(merchant: string, now: number): Promise<string | undefined> {
  const [r] = await sql("select sealed from private_tested where merchant = $1 and until > $2", [ref("merchant", merchant), iso(now)]);
  return r && open(testedPlace(merchant), r.sealed);
}

// ---- request limits

/** The limits in crates/payment-core/src/limit.rs are for this long. */
const COUNT_MS = 10 * 60_000;
/** Counts one request and returns how many this caller has made, this one included, in the current ten minutes. */
export async function countUse(action: string, caller: string, now: number): Promise<number> {
  await sql("delete from private_counts where until <= $1", [iso(now)]);
  const slot = Math.floor(now / COUNT_MS);
  const [r] = await sql("insert into private_counts (id, until, used) values ($1, $2, 1) on conflict (id) do update set used = private_counts.used + 1 returning used",
    [ref("count", JSON.stringify([action, caller, slot])), iso((slot + 1) * COUNT_MS)]);
  return Number(r.used);
}

/** How long a paid invoice stays, counted from the payment. */
const KEEP_PAID_MS = 365 * 24 * 3_600_000;
/**
 * Removes provider data that is due, old sign-ins, tests and counts, then invoices that are due, except while a payment
 * on them is unresolved or was made within the last year. One in review with a date was ended or cancelled by the merchant.
 */
export async function expire(now = Date.now()): Promise<void> {
  for (const table of ["private_sessions", "private_tested", "private_counts"]) await sql(`delete from ${table} where until <= $1`, [iso(now)]);
  await sql("update private_attempts set quote = null where quote is not null and quote_until <= $1", [iso(now)]);
  await sql(
    `delete from private_invoices where delete_at <= $1 and not exists
     (select 1 from private_attempts a where a.invoice_id = private_invoices.id and (a.state in ('incomplete', 'processing', 'unclear') or (a.state = 'review' and a.paid_at is null and a.cancelled_at is null) or a.paid_at > $2))`,
    [iso(now), iso(now - KEEP_PAID_MS)],
  );
}

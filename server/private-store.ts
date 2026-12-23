// Private invoices and their payment attempts. Kept apart from server/invoices.ts, whose records are public by link.
//  - Every read names who is asking, and that is part of the query. "Not yours" and "doesn't exist" look the same.
//  - The database never sees names, amounts, wording or transactions. Values are encrypted with NOTARA_DATA_KEY, and
//    the columns we search by hold keyed hashes. Notara's server can read them, so this is not end-to-end encryption.
//  - The money rules are database constraints, so they hold when several copies of the server run at once.
// The tables are created on first use, which needs that key. Ordinary payments never touch them.
// shortcut: one key and no rotation, add a key id to `seal` before the key ever has to change.

import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { rows } from "./db.ts";

/** The provider's terms let us keep its data for 24 hours. */
const PROVIDER_DATA_MS = 24 * 3_600_000;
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
    standing text not null, deposit text not null unique, settled_by text unique, quote text, quote_until text not null,
    check ((state = 'settled') = (settled_by is not null)))`,
  // One open or paid attempt per invoice.
  `create unique index if not exists private_attempts_open on private_attempts (invoice_id) where state not in ${ENDED}`,
];

export type State = "awaiting" | "incomplete" | "processing" | "unclear" | "review" | "settled" | "refunded" | "failed";
/** Where an attempt stands, exactly as the Rust core returns it. */
export interface Standing {
  state: State;
  lastAt: number;
  depositSeen: boolean;
  settledBy: string | null;
}
export type Viewer = { merchant: string } | { payer: string };
export interface PrivateInvoice {
  id: string;
  role: "merchant" | "payer";
  createdAt: string;
  terms: unknown;
  /** "unpaid" when no attempt is open or paid. */
  state: State | "unpaid";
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
  return Buffer.concat([iv, c.update(JSON.stringify(value), "utf8"), c.final(), c.getAuthTag()]).toString("base64");
}

function open(place: unknown[], sealed: string): any {
  const key = subkey("text");
  try {
    const b = Buffer.from(sealed, "base64");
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
  await (created ??= (async () => { for (const s of SCHEMA) await rows(s); })().catch((e) => { created = undefined; throw e; }));
  return rows(text, params);
}
const newId = (prefix: string) => prefix + randomBytes(32).toString("base64url");
const iso = (ms: number) => new Date(ms).toISOString();

/** Saves an invoice and returns its id. The caller has checked the merchant's signature. */
export async function createInvoice(i: { merchant: string; payer: string; terms: unknown; deleteAt: number; now?: number }): Promise<string> {
  const id = newId("cp_");
  const [merchant, payer] = [ref("merchant", i.merchant), ref("payer", i.payer)];
  await sql("insert into private_invoices (id, merchant, payer, created_at, delete_at, sealed) values ($1, $2, $3, $4, $5, $6)",
    [id, merchant, payer, iso(i.now ?? Date.now()), iso(i.deleteAt), seal(["invoice", id, merchant, payer], i.terms)]);
  return id;
}

async function find(viewer: Viewer, id?: string): Promise<PrivateInvoice[]> {
  const role = "merchant" in viewer ? "merchant" : "payer";
  const who = "merchant" in viewer ? viewer.merchant : viewer.payer;
  if (!who) return [];
  const found = await sql(
    `select i.id, i.merchant, i.payer, i.created_at, i.sealed, a.state from private_invoices i
     left join private_attempts a on a.invoice_id = i.id and a.state not in ${ENDED}
     where i.${role} = $1${id === undefined ? "" : " and i.id = $2"} order by i.created_at desc limit 100`,
    id === undefined ? [ref(role, who)] : [ref(role, who), id],
  );
  return found.map((r) => ({ id: r.id, role, createdAt: r.created_at, terms: open(["invoice", r.id, r.merchant, r.payer], r.sealed), state: r.state ?? "unpaid" }));
}
/** The invoice, if this signed-in viewer is its merchant or its client. */
export const readInvoice = async (id: string, viewer: Viewer): Promise<PrivateInvoice | undefined> => (await find(viewer, id))[0];
/** The viewer's newest 100 invoices. */
export const listInvoices = (viewer: Viewer): Promise<PrivateInvoice[]> => find(viewer);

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
const settledRef = (s: Standing) => (s.settledBy === null ? null : ref("tx", s.settledBy));

export async function readAttempt(id: string, now = Date.now()): Promise<{ id: string; invoiceId: string; version: number; standing: Standing; quote: unknown } | undefined> {
  const [r] = await sql("select * from private_attempts where id = $1", [id]);
  if (!r) return undefined;
  const quote = r.quote !== null && r.quote_until > iso(now) ? open(["quote", id], r.quote) : null;
  return { id, invoiceId: r.invoice_id, version: r.version, standing: open(["standing", id, r.version, r.state], r.standing), quote };
}

/**
 * Saves the core's decision, but only if nothing changed since `version` was read. On "conflict", read again and ask
 * the core again. A paid attempt can't become unpaid, and one deposit can't pay two invoices. Whoever gets "saved" for
 * a settling decision is the only one who does, so only they may act on it.
 */
export async function saveStanding(id: string, version: number, standing: Standing): Promise<"saved" | "conflict"> {
  try {
    const r = await sql(
      `update private_attempts set version = version + 1, state = $3, standing = $4, settled_by = $5
       where id = $1 and version = $2 and (settled_by is null or settled_by = $5) returning id`,
      [id, version, standing.state, seal(["standing", id, version + 1, standing.state], standing), settledRef(standing)],
    );
    return r.length ? "saved" : "conflict";
  } catch (e: any) {
    if (e?.code === "23505" || e?.errcode === 2067) return "conflict"; // unique violation in Postgres, SQLite
    throw e;
  }
}

/** Removes provider data that is due, then invoices that are due, except while a payment on them is unresolved. */
export async function expire(now = Date.now()): Promise<void> {
  await sql("update private_attempts set quote = null where quote is not null and quote_until <= $1", [iso(now)]);
  await sql(
    `delete from private_invoices where delete_at <= $1 and not exists
     (select 1 from private_attempts a where a.invoice_id = private_invoices.id and a.state in ('incomplete', 'processing', 'unclear', 'review'))`,
    [iso(now)],
  );
}

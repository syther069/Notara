// Receipts for paid private invoices, under /api/confidential/receipts. This file gathers facts, stores and answers.
// Who may see which field, and what a link to a receipt may show and for how long, is decided in Rust (receipt.rs in
// crates/payment-core).
//  - A receipt is made only of our own records: the signed terms, the deposit it was settled on and when. The
//    provider's details are deleted after 24 hours, so it never needs them.
//  - The merchant can show one receipt to one person, with a link and a six-digit code that they send another way. The
//    code works once and ties the link to the browser it was typed into.
//  - A link that is ended, over, someone else's or made up gets the same answer as an address that doesn't exist.

import { randomInt } from "node:crypto";
import { formatAmount } from "../passport/src/assets.ts";
import { PrivateError, type PrivateAsk } from "./confidential.ts";
import { decide } from "./core.ts";
import { NEAR_USDC } from "./oneclick.ts";
import { signedTermsKey, type PrivateTerms } from "./private-invoice.ts";
import { currentAttempt, iso, moreTables, newId, open, readInvoice, ref, seal, type Viewer } from "./private-store.ts";

const sql = moreTables([
  // The id, the code and the browser are keyed hashes. "browser" is empty until the code was used.
  `create table if not exists private_receipt_links (
    id text primary key, invoice_id text not null references private_invoices (id) on delete cascade, merchant text not null, until text not null,
    tries integer not null default 0, browser text, opened_at text, ended_at text, sealed text not null, check ((browser is null) = (opened_at is null)))`,
  "create index if not exists private_receipt_links_merchant on private_receipt_links (merchant, until)",
]);

/** The random key of a viewer's browser. One for all links, so an accountant with many clients keeps one cookie. */
const BROWSER_COOKIE = "notara_viewer";
/** As long as the longest link in receipt.rs, counted from the last visit. */
const BROWSER_COOKIE_S = 90 * 24 * 3600;

type Receipt = Record<string, string>;
/** What is stored about a link, encrypted for its exact row. */
interface Shown {
  merchant: string;
  /** Who the link is for, in the merchant's words. */
  person: string;
  /** The merchant's business name as they typed it. Nobody checks it. */
  name?: string;
  fields: string[];
  description: string;
  code: string;
}

/** An invoice as our own records have it. Whether that makes a receipt is up to the rule. */
async function facts(id: unknown, viewer: Viewer, now: number) {
  const i = typeof id === "string" ? await readInvoice(id, viewer) : undefined;
  if (!i) return undefined;
  const { token, ...terms } = i.terms as PrivateTerms & { token?: unknown };
  const standing = (await currentAttempt(i.id, now))?.standing;
  const [paid] = await sql("select paid_at from private_attempts where invoice_id = $1 and paid_at is not null", [i.id]);
  const [amount, asset] = formatAmount(terms.amount, NEAR_USDC.contractAddress).split(" ");
  return {
    settled: standing?.state === "settled",
    signed: signedTermsKey(terms, token) !== undefined,
    record: { invoiceId: i.id, description: terms.description, amount, asset, paidAt: paid?.paid_at, merchantAccount: terms.merchant, payerAddress: terms.payer, depositTx: standing?.settledBy ?? undefined },
  };
}
type Facts = NonNullable<Awaited<ReturnType<typeof facts>>>;

/** The receipt this viewer may see, or undefined. */
function view({ settled, signed, record }: Facts, viewer: object, now: number, more: { merchantBalance?: string; merchantName?: string } = {}): Receipt | undefined {
  const answer = decide({ op: "receipt", now, viewer, settled, signed, record: { ...record, ...more } });
  return answer.ok ? (answer.result as Receipt) : undefined;
}

/** Exactly what the person behind a link sees. The merchant's preview is made here too, so the two can't differ. */
function shared(f: Facts, s: Pick<Shown, "person" | "name" | "fields">, until: number, state: { revoked: boolean; browser: "same" | "new" | "other"; code: boolean; tries: number }, now: number) {
  const receipt = view(f, { kind: "shared", fields: s.fields, expiresAt: until, ...state }, now, { merchantName: s.name });
  return receipt && { person: s.person, until: iso(until), receipt };
}

/** Answers one request. Undefined means "not found". */
export async function privateReceipts(step: string, b: any, ask: PrivateAsk): Promise<object | undefined> {
  const now = Date.now();
  if (step === "/shared") return openLink(b, ask, now);
  if (b.address !== undefined) {
    const { address, invoice } = await ask.client();
    const f = step === "/read" && b.id === invoice ? await facts(invoice, { payer: address }, now) : undefined;
    const receipt = f && view(f, { kind: "payer" }, now);
    return receipt && { receipt };
  }
  const merchant = await ask.merchant();
  if (step === "/links") return { links: await links(merchant, now) };
  if (step === "/end") {
    // The same answer for someone else's link, which stays open.
    await sql("update private_receipt_links set ended_at = $3 where id = $1 and merchant = $2 and ended_at is null", [String(b.link), ref("merchant", merchant), iso(now)]);
    return {};
  }
  const f = ["/read", "/preview", "/share"].includes(step) ? await facts(b.id, { merchant }, now) : undefined;
  const receipt = f && view(f, { kind: "merchant" }, now);
  if (!receipt) return undefined;
  if (step === "/read") {
    // It takes a call to the provider and proves nothing about this payment, so a receipt never waits on it to be shown.
    const available = await ask.balance().then((r) => r.available, () => undefined);
    const merchantBalance = available && formatAmount(available, NEAR_USDC.contractAddress).split(" ")[0];
    return { receipt: view(f, { kind: "merchant" }, now, { merchantBalance }) };
  }
  return step === "/preview" ? shareable(f, b, now).seen : share(f, b, merchant, now);
}

// ---- the merchant's side of a link

const PROBLEMS: Record<string, string> = {
  bad_expiry: "Pick an end date in the next 90 days",
  bad_person: "Say who may open it, in 80 characters at most and on one line",
  bad_name: "Write your business name, in 80 characters at most and on one line",
};
const refuse = (code: string): never => {
  throw new PrivateError(400, code, PROBLEMS[code] ?? "Pick what to show, from the list");
};

/** One readable line. A line break or a hidden direction mark could make it read as something else. */
function line(value: unknown, code: string): string {
  const text = typeof value === "string" ? value.trim() : "";
  return text && text.length <= 80 && !/[\p{Cc}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(text) ? text : refuse(code);
}

/** Checks what the merchant picked, and shows it as the other person will see it. Saves nothing. */
function shareable(f: Facts, b: any, now: number) {
  const answer = decide({ op: "receiptLink", now, fields: b.fields ?? null, until: b.until ?? null });
  if (!answer.ok) return refuse(answer.code);
  const { fields, until } = answer.result as { fields: string[]; until: number };
  const picked = { person: line(b.person, "bad_person"), fields, ...(fields.includes("merchantName") && { name: line(b.name, "bad_name") }) };
  return { picked, until, seen: shared(f, picked, until, { revoked: false, browser: "same", code: false, tries: 0 }, now) };
}

const codeRef = (id: string, code: string) => ref("receipt code", JSON.stringify([id, code]));
/** A row moved to another invoice, or given a later end, no longer opens. */
const place = (id: string, invoice: string, until: string) => ["receipt link", id, invoice, until];

/** Makes a link. Its secret and its code are answered once and can't be looked up again. */
async function share(f: Facts, b: any, merchant: string, now: number) {
  const { picked, until, seen } = shareable(f, b, now);
  if (!seen) return undefined;
  const link = newId("");
  const code = String(randomInt(1_000_000)).padStart(6, "0");
  const id = ref("receipt link", link);
  const { invoiceId, description } = f.record;
  const sealed = seal(place(id, invoiceId, iso(until)), { ...picked, merchant, description, code: codeRef(id, code) } satisfies Shown);
  await sql("insert into private_receipt_links (id, invoice_id, merchant, until, sealed) values ($1, $2, $3, $4, $5)", [id, invoiceId, ref("merchant", merchant), iso(until), sealed]);
  return { link, code };
}

/** Every link that can still be opened, so none is out of the merchant's reach. */
async function links(merchant: string, now: number) {
  const found = await sql("select * from private_receipt_links where merchant = $1 and until > $2 and ended_at is null order by until, id", [ref("merchant", merchant), iso(now)]);
  return found.map((r) => {
    const { description, person, fields }: Shown = open(place(r.id, r.invoice_id, r.until), r.sealed);
    // Once it was opened, codes no longer count. Before that, every one so far was wrong.
    return { id: r.id, invoice: r.invoice_id, description, person, fields, until: r.until, openedAt: r.opened_at, wrongCodes: r.browser ? 0 : r.tries };
  });
}

// ---- the other person's side

async function openLink(b: any, ask: PrivateAsk, now: number) {
  await ask.limit("signIn");
  // Set on every answer, before anything is looked up. The browser has it before it sends a code, so an answer that
  // gets lost on the way can't lock the right person out.
  const key = ask.cookie(BROWSER_COOKIE) ?? newId("");
  ask.setCookie(BROWSER_COOKIE, key, BROWSER_COOKIE_S);
  if (typeof b.link !== "string" || !/^[\w-]{43}$/.test(b.link)) return undefined;

  const id = ref("receipt link", b.link);
  const code = typeof b.code === "string" && /^\d{6}$/.test(b.code) ? b.code : undefined;
  // A try is counted before the code is compared, so tries sent at the same moment can't get past the limit.
  const [r] = code === undefined
    ? await sql("select * from private_receipt_links where id = $1", [id])
    : await sql("update private_receipt_links set tries = tries + case when browser is null then 1 else 0 end where id = $1 returning *", [id]);
  if (!r) return undefined;

  const s: Shown = open(place(id, r.invoice_id, r.until), r.sealed);
  const mine = ref("receipt browser", JSON.stringify([id, key]));
  const f = await facts(r.invoice_id, { merchant: s.merchant }, now);
  const browser = r.browser === null ? "new" : r.browser === mine ? "same" : "other";
  const seen = f && shared(f, s, Date.parse(r.until), { revoked: r.ended_at !== null, browser, code: code !== undefined && codeRef(id, code) === s.code, tries: r.tries }, now);
  if (!seen || browser === "same") return seen;
  // Two people can type the code at the same moment. The first one gets the link.
  const claimed = await sql("update private_receipt_links set browser = $2, opened_at = $3 where id = $1 and (browser is null or browser = $2) and ended_at is null returning id", [id, mine, iso(now)]);
  return claimed.length ? seen : undefined;
}

/** Removes links that are over or were ended. Called by the cleanup job. */
export async function expireReceipts(now = Date.now()): Promise<void> {
  await sql("delete from private_receipt_links where until <= $1 or ended_at is not null", [iso(now)]);
}

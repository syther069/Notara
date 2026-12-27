// A merchant's real withdrawals from their private balance, under /api/confidential/withdrawals. This file gathers facts,
// asks the provider and saves. What may be signed and sent, and what a reply means, is decided in Rust (payout.rs and
// withdrawal.rs in crates/payment-core). The rehearsal is in withdrawal.ts.
//  - One open withdrawal per merchant, and one text to sign for it. Both are database rules, so two tabs can't get two.
//  - "sending" is saved before the signed text goes out, and only the request that saved it sends. Nothing sends again.
//    The signature is never stored, so nothing could.

import { verifyQuoteSignature, type QuoteResponse } from "@defuse-protocol/one-click-sdk-typescript";
import { confidentialAccess, PrivateError, type PrivateAsk } from "./confidential.ts";
import { decide } from "./core.ts";
import { call, OneClickError, paymentStatus, type CallOptions, type DryRoute } from "./oneclick.ts";
import { recordPayout } from "./private-origin.ts";
import { signedData, type LoginRequest } from "./private-session.ts";
import { countUse, iso, moreTables, newId, open, PROVIDER_DATA_MS, ref, seal, testedKey } from "./private-store.ts";
import { WithdrawalError } from "./withdrawal.ts";

const QUOTE_MS = 15 * 60_000;
const LOOK_MS = 5_000;
/** The address, the amount and how it ended. Everything from the provider goes after 24 hours. */
const KEEP_MS = 30 * 24 * 3_600_000;
const OPEN = "('ready', 'sending', 'moving')";

const sql = moreTables([
  // The state names are the Rust core's. "merchant" and "deposit" are keyed hashes.
  `create table if not exists private_withdrawals (
    id text primary key, merchant text not null, version integer not null default 0,
    state text not null check (state in ('ready', 'sending', 'moving', 'done', 'refunded', 'failed', 'review', 'cancelled', 'expired', 'notSent')),
    created_at text not null, delete_at text not null, sealed text not null, deposit text not null unique, details text, details_until text not null)`,
  `create unique index if not exists private_withdrawals_open on private_withdrawals (merchant) where state in ${OPEN}`,
  "create index if not exists private_withdrawals_merchant on private_withdrawals (merchant, created_at)",
]);

type State = "ready" | "sending" | "moving" | "done" | "refunded" | "failed" | "review" | "cancelled" | "expired" | "notSent";
interface Outcome { paid?: { amountOut: string; tx: string }; refunded?: string | null }
interface Details extends Outcome {
  /** Exactly as the core returned them. */
  terms: { account: string; depositAddress: string } & Record<string, unknown>;
  text?: LoginRequest;
  /** The provider's whole signed quote. It asks for this in a dispute. */
  reply: unknown;
  /** The provider said it took the signed text. That is not proof that money moved. */
  accepted?: boolean;
}
interface Withdrawal { id: string; version: number; state: State; createdAt: string; destination: string; amount: string; details: Details | null }

const PROBLEMS: Record<string, [number, string]> = {
  paused: [503, "Real withdrawals aren't switched on here. You can still practise one here, or use near.com"],
  already_open: [409, "This withdrawal has moved on, or another one is still open. Look at where it stands first"],
  low_balance: [409, "Your private balance is smaller than this amount. Nothing was signed or sent"],
  not_ready: [409, "Do the wallet test on this page first. Nothing was signed or sent"],
  too_late: [409, "The time to sign these terms is over. Nothing was sent. Get new terms"],
  too_expensive: [409, "The terms are much worse than usual right now. Nothing was signed. Try again later"],
  bad_signature: [400, "The signature doesn't fit this withdrawal. Nothing was sent"],
  not_allowed: [403, "Your wallet signed with another key than the one that passed the wallet test. Nothing was sent"],
};
const MISMATCH = "NEAR Intents sent something that doesn't match your withdrawal, so Notara stopped. Nothing was signed or sent";
const problem = (code: string, about: "merchant" | "provider" = "merchant") => {
  const [status, message] = (about === "merchant" || code === "too_expensive" ? PROBLEMS[code] : undefined) ?? [502, MISMATCH];
  return new PrivateError(status, code, message);
};

/** The second switch. Without it there are no real terms, no text and no submit. Pausing deposits doesn't touch it. */
const isReal = () => confidentialAccess("withdraw") && process.env.NOTARA_REAL_WITHDRAWALS === "1";
const needReal = (opts: CallOptions) => {
  if (!isReal()) throw problem("paused");
  if (!opts.partnerKey) throw new OneClickError("unauthorized");
};

export type Options = CallOptions & { managerKey?: string; now?: () => number };
const clockOf = (opts: Options) => (opts.now ?? Date.now)();

/** Asks the core what this event does. Throws if the answer is no. */
function step(w: Withdrawal, event: { kind: string } & Record<string, unknown>, now: number) {
  const answer = decide({ op: "withdrawalStep", now, state: w.state, terms: w.details?.terms ?? null, text: w.details?.text ?? null, event });
  if (!answer.ok) throw problem(answer.code);
  return answer.result as { state: State; terms?: Details["terms"]; text?: LoginRequest } & Outcome;
}

// ---- storage

const merchantRef = (merchant: string) => ref("merchant", merchant);
/** Bound to the state and version, so a changed row no longer opens. */
const detailsPlace = (id: string, version: number, state: State) => ["withdrawal details", id, version, state];

const read = (r: any, now: number): Withdrawal => ({
  id: r.id, version: r.version, state: r.state, createdAt: r.created_at, ...open(["withdrawal", r.id, r.merchant], r.sealed),
  details: r.details !== null && r.details_until > iso(now) ? open(detailsPlace(r.id, r.version, r.state), r.details) : null,
});
/** The merchant's newest withdrawal, or the one with this id if it is theirs. An open one is always the newest. */
async function find(merchant: string, now: number, id?: string): Promise<Withdrawal | undefined> {
  const [r] = await sql(`select * from private_withdrawals where merchant = $1 ${id === undefined ? "" : "and id = $2"} order by created_at desc limit 1`, [merchantRef(merchant), ...(id === undefined ? [] : [id])]);
  return r && read(r, now);
}

/** Saves the first state. Undefined if this merchant has an open withdrawal, or the one-time address was used before. */
export async function openWithdrawal(merchant: string, own: { destination: string; amount: string }, details: Details, now: number): Promise<Withdrawal | undefined> {
  const [id, by] = [newId("wd_"), merchantRef(merchant)];
  const r = await sql(
    `insert into private_withdrawals (id, merchant, state, created_at, delete_at, sealed, deposit, details, details_until) values ($1, $2, 'ready', $3, $4, $5, $6, $7, $8)
     on conflict do nothing returning id`,
    [id, by, iso(now), iso(now + KEEP_MS), seal(["withdrawal", id, by], own), ref("deposit", details.terms.depositAddress), seal(detailsPlace(id, 0, "ready"), details), iso(now + PROVIDER_DATA_MS)],
  );
  return r.length ? find(merchant, now, id) : undefined;
}

/** Saves a decision, but only if nothing was saved since `w` was read. Whoever gets a value back is the only one who does. */
async function save(w: Withdrawal, state: State, details = w.details): Promise<Withdrawal | undefined> {
  const version = w.version + 1;
  const r = await sql("update private_withdrawals set version = $3, state = $4, details = $5 where id = $1 and version = $2 returning id",
    [w.id, w.version, version, state, details && seal(detailsPlace(w.id, version, state), details)]);
  return r.length ? { ...w, version, state, details } : undefined;
}

// ---- what happens to one

/** Saves what an event does. If another request saved first, the core decides again on top of that. */
async function apply(w: Withdrawal, event: { kind: string } & Record<string, unknown>, opts: Options): Promise<Withdrawal> {
  for (let tries = 0; tries < 5; tries++) {
    const { state, paid, refunded } = step(w, event, clockOf(opts));
    if (state === w.state) return w;
    const saved = await save(w, state, w.details && { ...w.details, paid, refunded });
    if (saved) return saved;
    const [r] = await sql("select * from private_withdrawals where id = $1", [w.id]);
    if (!r) return w;
    w = read(r, clockOf(opts));
  }
  throw new OneClickError("unavailable");
}

/** A finished one leaves a record that outlives the provider's details, so that the merchant can explain it later. */
async function ended(w: Withdrawal): Promise<Withdrawal> {
  const { paid, terms } = w.details ?? {};
  if (w.state === "done" && paid && terms)
    await recordPayout({ ...w, merchant: terms.account, paid }).catch((e) => console.error("Keeping a finished withdrawal failed:", e?.code ?? e?.name)); // the next look does it
  return w;
}

/** Where it stands now. Asks the provider only about money that may be on its way, and shows the last answer if that fails. */
async function refresh(w: Withdrawal, opts: Options): Promise<Withdrawal> {
  w = await apply(w, { kind: "clock" }, opts);
  if (!w.details || (w.state !== "sending" && w.state !== "moving")) return ended(w);
  try {
    const at = clockOf(opts);
    const callers = [await countUse("check", w.id, at)];
    const allowed = (total: number) => decide({ op: "limit", action: "check", callers, total }).ok;
    if (!allowed(0) || !allowed(await countUse("check", "everyone", at))) return w;
    const reply = await paymentStatus(w.details.terms.depositAddress, { ...opts, timeoutMs: LOOK_MS });
    return await ended(await apply(w, { kind: "report", at, reply, accepted: w.details.accepted === true }, opts));
  } catch (e: any) {
    // Errors can quote rows or replies, so only the kind of error is logged.
    console.error("Checking a withdrawal failed:", e?.code ?? e?.name);
    return w;
  }
}

/** What the merchant may see: their own terms and how it went. Never the provider's reply, and the text only to sign it. */
const view = ({ id, state, createdAt, destination, amount, details }: Withdrawal) => {
  const { terms, accepted, paid, refunded } = details ?? {};
  return { id, state, createdAt, destination, amount, terms, accepted, paid, refunded };
};

async function newTerms(merchant: string, b: any, ask: PrivateAsk, opts: Options) {
  needReal(opts);
  await ask.limit("withdrawalPreview", merchant);
  const [last, { available }, tested] = await Promise.all([find(merchant, clockOf(opts)), ask.balance(), testedKey(merchant, clockOf(opts))]);
  const now = clockOf(opts);
  const approved = decide({
    op: "withdrawalRoute", now, account: merchant, destination: b.destination ?? null, amount: b.amount ?? null, available, tested: tested !== undefined,
    last: last ? (await refresh(last, opts)).state : null, deadline: iso(now + QUOTE_MS),
  });
  if (!approved.ok) {
    if (approved.code === "bad_destination" || approved.code === "bad_amount") throw new WithdrawalError(approved.code);
    throw problem(approved.code);
  }
  needReal(opts);
  const route = approved.result as DryRoute;
  const reply = await call("/quote", { method: "POST", body: JSON.stringify({ ...route, dry: false }) }, opts);
  const checked = decide({ op: "withdrawalTerms", now: clockOf(opts), signatureVerified: verifyQuoteSignature(reply as QuoteResponse, opts.managerKey), account: merchant, route, reply: reply ?? null });
  if (!checked.ok) throw problem(checked.code, "provider");
  const saved = await openWithdrawal(merchant, { destination: route.recipient, amount: route.amount }, { terms: checked.result as Details["terms"], reply }, now);
  if (!saved) throw problem("already_open");
  return view(saved);
}

/** The one text for this withdrawal. The first request saves it, and every other one gets that same text. */
async function textToSign(merchant: string, w: Withdrawal, ask: PrivateAsk, opts: Options) {
  await ask.limit("withdrawalPreview", merchant);
  const { available } = await ask.balance();
  for (let tries = 0; tries < 3; tries++) {
    let intent: unknown = null;
    if (!w.details?.text && w.details && w.state === "ready") {
      const body = { type: "swap_transfer", standard: "nep413", signerId: merchant, depositAddress: w.details.terms.depositAddress };
      const reply = (await call("/generate-intent", { method: "POST", body: JSON.stringify(body) }, opts)) as any;
      intent = reply?.intent ?? {};
    }
    const { terms, text } = step(w, { kind: "confirm", available, intent }, clockOf(opts));
    needReal(opts);
    const saved = w.details!.text ? w : await save(w, "ready", { ...w.details!, terms: terms!, text });
    if (saved) return { request: text, withdrawal: view(saved) };
    w = (await find(merchant, clockOf(opts), w.id)) ?? w;
  }
  throw problem("already_open");
}

async function send(merchant: string, w: Withdrawal, b: any, opts: Options) {
  const answer = { publicKey: b.publicKey, signature: b.signature };
  let signed: ReturnType<typeof signedData> | undefined;
  try {
    signed = w.details?.text && signedData(w.details.text, answer);
  } catch {
    // Stays undefined, which the core refuses.
  }
  const tested = await testedKey(merchant, clockOf(opts));
  const { state } = step(w, { kind: "send", signatureVerified: signed !== undefined, sameKey: signed !== undefined && signed.public_key === tested }, clockOf(opts));
  needReal(opts);
  const mine = await save(w, state);
  if (!mine) throw problem("already_open");
  // From here on it may have been sent, so nothing below may fail loudly or try again.
  const reply = (await call("/submit-intent", { method: "POST", body: JSON.stringify({ type: "swap_transfer", signedData: signed }) }, opts).catch((e) => {
    console.error("A withdrawal was submitted without a clear answer:", e?.code ?? e?.name);
  })) as any;
  const accepted = typeof reply?.intentHash === "string" && reply.intentHash !== "";
  const noted = await save(mine, mine.state, { ...mine.details!, accepted }).catch(() => undefined);
  return view(noted ?? mine);
}

/** Answers one request. Undefined means "not found". */
export async function privateWithdrawals(name: string, b: any, ask: PrivateAsk, options: Options = {}): Promise<object | undefined> {
  const merchant = await ask.merchant();
  const opts = { partnerKey: ask.partnerKey, ...options };
  const now = clockOf(opts);
  if (name === "/current") {
    const last = await find(merchant, now);
    return { real: isReal(), withdrawal: last ? view(await refresh(last, opts)) : null };
  }
  if (name === "/terms") return newTerms(merchant, b, ask, opts);
  if (!["/text", "/send", "/cancel"].includes(name)) return undefined;
  if (name !== "/cancel") needReal(opts);
  const w = typeof b.id === "string" ? await find(merchant, now, b.id) : undefined;
  if (!w) return undefined;
  if (name === "/text") return textToSign(merchant, w, ask, opts);
  if (name === "/send") return send(merchant, w, b, opts);
  return view(await apply(w, { kind: "cancel" }, opts));
}

/**
 * Follows up withdrawals nobody is looking at, and removes what is due. Called by the cleanup job.
 * shortcut: the 50 oldest per call. Go through all of them once more than that are on their way at a time.
 */
export async function expireWithdrawals(opts: CallOptions, now = Date.now()): Promise<void> {
  if (confidentialAccess("reconcile")) {
    // A finished one is only recorded, in case that failed when it ended.
    const out = await sql("select * from private_withdrawals where state in ('sending', 'moving') or (state = 'done' and details is not null) order by state = 'done', created_at limit 50");
    await Promise.allSettled(out.map(async (r) => refresh(read(r, now), { ...opts, now: () => now })));
  }
  await sql("update private_withdrawals set details = null where details is not null and details_until <= $1", [iso(now)]);
  await sql("delete from private_withdrawals where delete_at <= $1", [iso(now)]);
}

// Where a withdrawal's money came from, under /api/confidential/origins: the paid invoices behind it, what the client
// signed, and the payout on BNB Smart Chain, shown to one person the merchant names. This file gathers facts, stores and
// answers. What explains what, what a signature means and what a reviewer sees is decided in Rust (origin.rs).
//  - No part of a paid invoice explains two withdrawals. Rust does the counting, and the database makes sure that nobody
//    counts from old facts: every use of an invoice has the next number for it, and a number exists only once.
//  - A link shows the invoices and the clients that were in the preview, never more. A client who says no later is gone
//    from it at the next look.

import { randomBytes } from "node:crypto";
import { recoverSigner } from "../agent/src/attest.ts";
import { confidentialAccess, PrivateError, type PrivateAsk } from "./confidential.ts";
import { decide } from "./core.ts";
import type { CallOptions } from "./oneclick.ts";
import { signedTermsKey, type PrivateTerms } from "./private-invoice.ts";
import { line, PREVIEW, privateLinks, refuseLink, type LinkState } from "./private-link.ts";
import { mayAsk, mined } from "./private-settle.ts";
import { iso, moreTables, newId, open, readInvoice, ref, seal, type Standing } from "./private-store.ts";

/** How long a finished withdrawal can be explained. A link to it keeps it until that link ends. */
const KEEP_MS = 30 * 24 * 3_600_000;
const LOOK_MS = 5_000;

const TABLES = [
  // Notara's own record of a finished withdrawal, made when it ends. The rest of it is deleted sooner.
  `create table if not exists private_payouts (
    id text primary key, merchant text not null, made_at text not null, delete_at text not null,
    seen text not null check (seen in ('notYet', 'confirmed', 'wrong')), sealed text not null)`,
  "create index if not exists private_payouts_merchant on private_payouts (merchant, made_at)",
  // Never changed and never released: deleted only with its invoice. "turn" counts an invoice's uses, "place" a
  // withdrawal's parts. Two requests that counted from the same facts want the same number, and only one gets it.
  `create table if not exists private_origin_uses (
    id text primary key, merchant text not null, invoice_id text not null references private_invoices (id) on delete cascade, turn integer not null,
    withdrawal_id text not null, place integer not null, sealed text not null, unique (invoice_id, turn), unique (withdrawal_id, place))`,
  "create index if not exists private_origin_uses_merchant on private_origin_uses (merchant)",
  // The client's last answer about an invoice. Empty means no.
  `create table if not exists private_statements (
    invoice_id text primary key references private_invoices (id) on delete cascade, answered_at text not null, sealed text)`,
];
const sql = moreTables(TABLES);

/** What is stored about a link: whose it is, the uses it shows, and the invoices whose client was in the preview. */
interface Shown { person: string; name: string; uses: string[]; clients: string[] }
const originLinks = privateLinks<Shown>("origin", "private_origin_links", { column: "withdrawal_id", type: "text not null references private_payouts (id) on delete cascade" }, TABLES);

const PROBLEMS: Record<string, [number, string]> = {
  not_needed: [400, "The other invoices already cover this withdrawal. Leave out the ones that aren't needed"],
  already_used: [409, "One of these invoices already explains other withdrawals completely. Pick again"],
  too_many: [400, "A withdrawal can be explained with 20 invoices at most"],
  too_late: [400, "One of these invoices was paid after this withdrawal was made. Pick again"],
  changed: [409, "Something changed since you looked. Look at it again, then make the link"],
  busy: [409, "These invoices are being used right now. Try again in a minute"],
};
const problem = (code: string) => {
  const [status, message] = PROBLEMS[code] ?? [400, "Pick at least one paid invoice from the list"];
  return new PrivateError(status, code, message);
};

// ---- finished withdrawals

type Seen = "notYet" | "confirmed" | "wrong";
interface Payout { id: string; made: string; seen: Seen; merchant: string; state: string; destination: string; amount: string; received: string; tx: string; at?: string }

const payoutPlace = (id: string, merchant: string, made: string, seen: Seen) => ["payout", id, merchant, made, seen];
const payout = (r: any): Payout => ({ id: r.id, made: r.made_at, seen: r.seen, ...open(payoutPlace(r.id, r.merchant, r.made_at, r.seen), r.sealed) });

/** Keeps what is needed of a withdrawal that just ended. Doing it again changes nothing. */
export async function recordPayout(w: { id: string; createdAt: string; merchant: string; state: string; destination: string; amount: string; paid: { amountOut: string; tx: string } }): Promise<void> {
  const { id, createdAt, merchant, state, destination, amount, paid } = w;
  const by = ref("merchant", merchant);
  await sql("insert into private_payouts (id, merchant, made_at, delete_at, seen, sealed) values ($1, $2, $3, $4, 'notYet', $5) on conflict do nothing",
    [id, by, createdAt, iso(Date.parse(createdAt) + KEEP_MS), seal(payoutPlace(id, by, createdAt, "notYet"), { merchant, state, destination, amount, received: paid.amountOut, tx: paid.tx })]);
}

/** Looks for a payout on BNB Smart Chain, the way deposits are looked up. Without a clear answer nothing changes. */
async function look(p: Payout, opts: CallOptions, now: number): Promise<Payout> {
  if (p.seen !== "notYet") return p;
  try {
    if (!(await mayAsk(p.id, now))) return p;
    const [found] = await mined({ swapDetails: { originChainTxHashes: [{ hash: p.tx }] } }, { ...opts, timeoutMs: LOOK_MS });
    const answer = decide({ op: "payoutSeen", made: p.made, destination: p.destination, amount: p.received, tx: p.tx, mined: found ?? null });
    const { seen, at } = (answer.ok ? answer.result : { seen: "notYet" }) as { seen: Seen; at?: number };
    if (seen === "notYet") return p;
    const { id, made, seen: _, ...rest } = p;
    const by = ref("merchant", p.merchant), next = { ...rest, ...(at !== undefined && { at: iso(at) }) };
    await sql("update private_payouts set seen = $2, sealed = $3 where id = $1 and seen = 'notYet'", [id, seen, seal(payoutPlace(id, by, made, seen), next)]);
    return { id, made, seen, ...next };
  } catch (e: any) {
    // Errors can quote rows or replies, so only the kind of error is logged.
    console.error("Looking for a payout failed:", e?.code ?? e?.name);
    return p;
  }
}

async function findPayout(merchant: string, id: unknown, now: number): Promise<Payout | undefined> {
  const [r] = typeof id === "string" ? await sql("select * from private_payouts where id = $1 and merchant = $2 and delete_at > $3", [id, ref("merchant", merchant), iso(now)]) : [];
  return r && payout(r);
}
const withdrawalOf = ({ merchant, state, amount, made }: Payout) => ({ merchant, state, amount, made });

// ---- the client's statement

interface Signed { site: string; nonce: string; asked: string; signature: string }
const statementPlace = (invoice: string, answeredAt: string) => ["statement", invoice, answeredAt];
const askedPlace = (invoice: string) => ["statement to sign", invoice];

/** The exact text about this invoice, or undefined if the rule refuses it. */
function statementText(id: string, t: PrivateTerms, s: Pick<Signed, "site" | "nonce" | "asked">): string | undefined {
  const { site, nonce, asked } = s;
  const answer = decide({ op: "statement", site, nonce, asked, invoice: id, merchant: t.merchant, payer: t.payer, amount: t.amount, description: t.description, dueDate: t.dueDate ?? null });
  return answer.ok ? (answer.result as string) : undefined;
}
/** Whose signature this is over exactly that statement. */
function signerOf(id: string, t: PrivateTerms, s: Signed): string | null {
  try {
    return recoverSigner(statementText(id, t, s)!, s.signature);
  } catch {
    return null;
  }
}
const statementProblem = (code: string) => {
  if (code === "bad_signature") return new PrivateError(400, code, "The signature doesn't match. Sign with the wallet this invoice was made for");
  return new PrivateError(409, code, "This text was already answered, or it's too old. Ask for a new one");
};

/** What the signed-in client may do about their own invoice. */
async function clientSide(step: string, b: any, ask: PrivateAsk, now: number): Promise<object | undefined> {
  const { address, invoice } = await ask.client();
  const i = b.id === invoice ? await readInvoice(invoice, { payer: address }) : undefined;
  if (!i) return undefined;
  const t = i.terms as PrivateTerms;
  const last = async () => (await sql("select answered_at, sealed from private_statements where invoice_id = $1", [invoice]))[0];
  const answered = (r: any) => ({ agreed: r ? r.sealed !== null : null });

  if (step === "/statement") return answered(await last());
  if (step === "/decline") {
    // A no counts at any time and needs no signature. The time never goes back, or an old yes could count again.
    await sql(
      `insert into private_statements (invoice_id, answered_at, sealed) values ($1, $2, null) on conflict (invoice_id) do update set sealed = null,
       answered_at = case when private_statements.answered_at > excluded.answered_at then private_statements.answered_at else excluded.answered_at end`, [invoice, iso(now)]);
    return { agreed: false };
  }
  if (step === "/ask") {
    const s = { site: ask.origin, nonce: randomBytes(16).toString("hex"), asked: iso(now) };
    // The browser holds it, encrypted, so asking stores nothing.
    return { text: statementText(invoice, t, s), asked: seal(askedPlace(invoice), s) };
  }
  if (step !== "/sign") return undefined;
  await ask.limit("signIn");
  let s: Signed;
  try {
    s = { ...open(askedPlace(invoice), String(b.asked)), signature: String(b.signature) };
  } catch {
    throw statementProblem("too_late");
  }
  const checked = decide({ op: "statementAnswer", now, asked: s.asked, last: (await last())?.answered_at ?? null, payer: t.payer, signer: signerOf(invoice, t, s) });
  if (!checked.ok) throw statementProblem(checked.code);
  const at = iso(now);
  // Another answer may be saved at the same moment. The database keeps to the same rule: only a text asked for later counts.
  const saved = await sql(
    `insert into private_statements (invoice_id, answered_at, sealed) values ($1, $2, $3)
     on conflict (invoice_id) do update set answered_at = excluded.answered_at, sealed = excluded.sealed where private_statements.answered_at < $4 returning invoice_id`,
    [invoice, at, seal(statementPlace(invoice, at), s), s.asked]);
  if (!saved.length) throw statementProblem("already_used");
  return { agreed: true };
}

// ---- paid invoices and what they already explain

interface PaidInvoice { id: string; terms: PrivateTerms; payment: { merchant: string; settled: boolean; signed: boolean; amount: string; paidAt: string }; depositTx: string; client: (Signed & { signer: string | null }) | null }

/**
 * The merchant's settled invoices, newest payment first, as one query. The rows are encrypted the way private-store.ts does it.
 * shortcut: every one that matches is opened. Page through them once a business has thousands.
 */
export async function paidInvoices(merchant: string, only = "", params: unknown[] = []): Promise<PaidInvoice[]> {
  const found = await sql(
    `select i.id, i.merchant, i.payer, i.sealed, a.id as attempt, a.version, a.state, a.standing, a.paid_at, s.answered_at, s.sealed as said
     from private_invoices i join private_attempts a on a.invoice_id = i.id left join private_statements s on s.invoice_id = i.id
     where i.merchant = $1 and a.state = 'settled' and a.paid_at is not null ${only}`,
    [ref("merchant", merchant), ...params]);
  return found.map((r) => {
    const { token, ...terms } = open(["invoice", r.id, r.merchant, r.payer], r.sealed) as PrivateTerms & { token?: unknown };
    const standing = open(["standing", r.attempt, r.version, r.state], r.standing) as Standing;
    const said = r.said === null ? null : (open(statementPlace(r.id, r.answered_at), r.said) as Signed);
    return {
      id: r.id, terms, depositTx: standing.settledBy ?? "", client: said && { ...said, signer: signerOf(r.id, terms, said) },
      payment: { merchant: terms.merchant, settled: standing.state === "settled", signed: signedTermsKey(terms, token) !== undefined, amount: terms.amount, paidAt: r.paid_at },
    };
  });
}

interface Use { id: string; invoice: string; turn: number; withdrawal: string; place: number; amount: string }
const usePlace = (u: Pick<Use, "id" | "invoice" | "turn" | "withdrawal" | "place">) => ["origin use", u.id, u.invoice, u.turn, u.withdrawal, u.place];
/** Every use of this merchant's invoices, in the order they explain a withdrawal. */
async function usesOf(merchant: string): Promise<Use[]> {
  const found = await sql("select * from private_origin_uses where merchant = $1 order by withdrawal_id, place", [ref("merchant", merchant)]);
  return found.map((r) => {
    const u = { id: r.id, invoice: r.invoice_id, turn: Number(r.turn), withdrawal: r.withdrawal_id, place: Number(r.place) };
    return { ...u, amount: open(usePlace(u), r.sealed) };
  });
}
const withUses = (all: Use[]) => (i: PaidInvoice) => ({ id: i.id, used: all.filter((u) => u.invoice === i.id).map((u) => u.amount), payment: i.payment });

/** What explains this withdrawal once the picked invoices are added. Saves nothing. */
async function explain(merchant: string, p: Payout, picked: unknown) {
  const ids: unknown[] = Array.isArray(picked) ? picked : [];
  // Read before the invoices: whatever is saved after this moment makes these numbers taken.
  const all = await usesOf(merchant);
  const before = all.filter((u) => u.withdrawal === p.id);
  if (ids.length > 50 || !ids.every((id) => typeof id === "string")) throw problem("bad_request");
  const wanted = [...new Set([...ids, ...before.map((u) => u.invoice)])];
  const invoices = wanted.length ? await paidInvoices(merchant, `and i.id in (${wanted.map((_, n) => `$${n + 2}`).join(", ")})`, wanted) : [];
  const chosen = ids.map((id) => invoices.find((i) => i.id === id));
  if (chosen.includes(undefined)) throw problem("not_allowed");
  const answer = decide({ op: "origin", withdrawal: withdrawalOf(p), before: before.map((u) => u.amount), invoices: (chosen as PaidInvoice[]).map(withUses(all)) });
  if (!answer.ok) throw problem(answer.code);
  const added = (answer.result as { parts: { invoice: string; amount: string }[] }).parts.map(({ invoice, amount }, n): Use => ({
    id: newId("ou_"), invoice, turn: Math.max(0, ...all.filter((u) => u.invoice === invoice).map((u) => u.turn)) + 1, withdrawal: p.id, place: before.length + n, amount,
  }));
  return { before, added, invoices };
}

/** Saves all of them or none. False if another request counted from the same facts and was first. */
async function saveUses(merchant: string, added: Use[]): Promise<boolean> {
  if (!added.length) return true;
  const by = ref("merchant", merchant), params: unknown[] = [];
  // In one order for everyone, so that two requests can't wait for each other.
  const values = [...added].sort((a, b) => (a.invoice < b.invoice ? -1 : 1)).map((u) => {
    params.push(u.id, by, u.invoice, u.turn, u.withdrawal, u.place, seal(usePlace(u), u.amount));
    return `(${Array.from({ length: 7 }, (_, n) => `$${params.length - 6 + n}`).join(", ")})`;
  });
  try {
    await sql(`insert into private_origin_uses (id, merchant, invoice_id, turn, withdrawal_id, place, sealed) values ${values.join(", ")}`, params);
    return true;
  } catch (e: any) {
    // Unique violation or a deadlock in Postgres, unique violation in SQLite.
    if (e?.code === "23505" || e?.code === "40P01" || e?.errcode === 2067) return false;
    throw e;
  }
}

/** Exactly what a reviewer sees. The merchant's preview is made here too, so the two can't differ. */
function pack(p: Payout, uses: Use[], invoices: PaidInvoice[], s: { person: string; name: string; clients: string[] | "all" }, until: number, link: LinkState, now: number) {
  const parts = uses.flatMap((u) => {
    const i = invoices.find((x) => x.id === u.invoice);
    return i ? [{
      used: u.amount, payment: i.payment, invoice: i.id, description: i.terms.description, dueDate: i.terms.dueDate ?? null, payer: i.terms.payer, depositTx: i.depositTx,
      showClient: s.clients === "all" || s.clients.includes(i.id), client: i.client,
    }] : [];
  });
  const answer = decide({ op: "originPack", now, link: { ...link, expiresAt: until }, payout: { withdrawal: withdrawalOf(p), destination: p.destination, received: p.received, tx: p.tx, seen: p.seen, at: p.at ?? null }, parts });
  return answer.ok ? { person: s.person, name: s.name, until: iso(until), origin: answer.result as { invoices: { client: unknown; signedByBusiness: { invoice: string } }[] } } : undefined;
}

// ---- the merchant's side

/** How the finished withdrawals stand. Payouts that weren't found yet are looked for again, a few at a time. */
async function withdrawals(merchant: string, opts: CallOptions, now: number) {
  const found = (await sql("select * from private_payouts where merchant = $1 and delete_at > $2 order by made_at desc limit 100", [ref("merchant", merchant), iso(now)])).map(payout);
  const waiting = found.filter((p) => p.seen === "notYet").slice(0, 5);
  const looked = new Map((await Promise.all(waiting.map((p) => look(p, opts, now)))).map((p) => [p.id, p]));
  const all = await usesOf(merchant);
  return found.map((p) => {
    const { id, made, destination, amount, received, tx, seen } = looked.get(p.id) ?? p;
    const mine = all.filter((u) => u.withdrawal === id).map((u) => u.amount);
    const answer = mine.length ? decide({ op: "origin", withdrawal: withdrawalOf(p), before: mine, invoices: [] }) : undefined;
    return { id, made, destination, amount, received, tx, seen, invoices: mine.length, unexplained: answer?.ok ? (answer.result as { unexplained: string }).unexplained : amount };
  });
}

/** The paid invoices that can still explain this withdrawal. */
async function choices(merchant: string, p: Payout) {
  const all = await usesOf(merchant);
  const invoices = await paidInvoices(merchant, "and a.paid_at < $2 order by a.paid_at desc limit 200", [p.made]);
  const answer = decide({ op: "originChoices", withdrawal: withdrawalOf(p), invoices: invoices.map(withUses(all)) });
  if (!answer.ok) throw problem(answer.code);
  return (answer.result as { invoice: string; left: string }[]).map(({ invoice, left }) => {
    const { terms: t, payment, client } = invoices.find((i) => i.id === invoice)!;
    // Whether the client said no or nothing at all is their business.
    return { id: invoice, description: t.description, amount: t.amount, left, paidAt: payment.paidAt, client: client?.signer?.toLowerCase() === t.payer.toLowerCase() };
  });
}

async function show(merchant: string, p: Payout, b: any, now: number) {
  const end = decide({ op: "linkEnd", now, until: b.until ?? null });
  if (!end.ok) return refuseLink(end.code, "");
  const until = end.result as number;
  const who = { person: line(b.person, "bad_person"), name: line(b.name, "bad_name") };
  const { before, added, invoices } = await explain(merchant, p, b.invoices);
  const uses = [...before, ...added];
  const seen = pack(p, uses, invoices, { ...who, clients: "all" }, until, PREVIEW, now);
  if (!seen) throw problem("not_allowed");
  return { who, until, uses, added, seen, look: ref("origin look", JSON.stringify(seen)) };
}

/** Uses up the picked parts for good, then makes a link to exactly what the merchant looked at. */
async function share(merchant: string, p: Payout, b: any, now: number) {
  for (let tries = 0; tries < 5; tries++) {
    const s = await show(merchant, p, b, now);
    if (s.look !== b.look) throw problem("changed");
    // First, so that the record can't be deleted before the link to it ends.
    if (!(await sql("update private_payouts set delete_at = case when delete_at < $2 then $2 else delete_at end where id = $1 returning id", [p.id, iso(s.until)])).length) return undefined;
    if (!(await saveUses(merchant, s.added))) continue;
    const clients = s.seen.origin.invoices.filter((i) => i.client !== null).map((i) => i.signedByBusiness.invoice);
    const made = await originLinks.make(p.id, merchant, s.until, { ...s.who, uses: s.uses.map((u) => u.id), clients });
    return { ...made, shown: s.seen };
  }
  throw problem("busy");
}

/** Answers one request. Undefined means "not found". `options` is for tests. */
export async function privateOrigins(step: string, b: any, ask: PrivateAsk, options: CallOptions & { now?: () => number } = {}): Promise<object | undefined> {
  const now = (options.now ?? Date.now)();
  if (step === "/shared")
    return originLinks.open(b, ask, now, async (s, id, until, state) => {
      const p = await findPayout(s.merchant, id, now);
      if (!p) return undefined;
      const uses = (await usesOf(s.merchant)).filter((u) => s.uses.includes(u.id));
      const invoices = await paidInvoices(s.merchant, "and i.id in (select invoice_id from private_origin_uses where withdrawal_id = $2)", [id]);
      return pack(p, uses, invoices, s, until, state, now);
    });
  if (b.address !== undefined) return clientSide(step, b, ask, now);
  const merchant = await ask.merchant();
  if (step === "/withdrawals") return { withdrawals: await withdrawals(merchant, options, now) };
  if (step === "/links") return { links: (await originLinks.list(merchant, now)).map(({ about, link }) => ({ ...link, withdrawal: about })) };
  if (step === "/end") {
    await originLinks.end(merchant, b.link, now);
    return {};
  }
  const found = ["/invoices", "/preview", "/share"].includes(step) ? await findPayout(merchant, b.id, now) : undefined;
  if (!found) return undefined;
  if (step === "/invoices") return { invoices: await choices(merchant, found) };
  const p = await look(found, options, now);
  if (step === "/share") return share(merchant, p, b, now);
  const { seen, look: looked } = await show(merchant, p, b, now);
  return { shown: seen, look: looked };
}

/**
 * Looks for payouts nobody is looking at, and removes what is due. Called by the cleanup job.
 * shortcut: the 50 oldest per call. Go through all of them once more than that wait at a time.
 */
export async function expireOrigins(opts: CallOptions, now = Date.now()): Promise<void> {
  // Deleting goes on when private payments are switched off, asking doesn't.
  const waiting = confidentialAccess("reconcile") ? await sql("select * from private_payouts where seen = 'notYet' and delete_at > $1 order by made_at limit 50", [iso(now)]) : [];
  await Promise.allSettled(waiting.map(async (r) => look(payout(r), opts, now)));
  await originLinks.expire(now);
  await sql("delete from private_payouts where delete_at <= $1", [iso(now)]);
}

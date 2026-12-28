// Receipts for paid private invoices, under /api/confidential/receipts. This file gathers facts, stores and answers.
// Who may see which field, and what a link to a receipt may show and for how long, is decided in Rust (receipt.rs in
// crates/payment-core).
//  - A receipt is made only of our own records: the signed terms, the deposit it was settled on and when. The
//    provider's details are deleted after 24 hours, so it never needs them.
//  - The merchant can show one receipt to one person, with a link and a six-digit code (private-link.ts).

import { formatAmount } from "../passport/src/assets.ts";
import { type PrivateAsk } from "./confidential.ts";
import { decide } from "./core.ts";
import { NEAR_USDC } from "./oneclick.ts";
import { signedTermsKey, type PrivateTerms } from "./private-invoice.ts";
import { line, PREVIEW, privateLinks, refuseLink, type LinkState } from "./private-link.ts";
import { currentAttempt, iso, moreTables, readInvoice, type Viewer } from "./private-store.ts";

const sql = moreTables([]);

type Receipt = Record<string, string>;
/** What is stored about a link. */
interface Shown {
  /** Who the link is for, in the merchant's words. */
  person: string;
  /** The merchant's business name as they typed it. Nobody checks it. */
  name?: string;
  fields: string[];
  description: string;
}
const receiptLinks = privateLinks<Shown>("receipt", "private_receipt_links", { column: "invoice_id", type: "text not null references private_invoices (id) on delete cascade" });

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
function shared(f: Facts, s: Pick<Shown, "person" | "name" | "fields">, until: number, state: LinkState, now: number) {
  const receipt = view(f, { kind: "shared", fields: s.fields, expiresAt: until, ...state }, now, { merchantName: s.name });
  return receipt && { person: s.person, until: iso(until), receipt };
}

/** Answers one request. Undefined means "not found". */
export async function privateReceipts(step: string, b: any, ask: PrivateAsk): Promise<object | undefined> {
  const now = Date.now();
  if (step === "/shared")
    return receiptLinks.open(b, ask, now, async (s, id, until, state) => {
      const f = await facts(id, { merchant: s.merchant }, now);
      return f && shared(f, s, until, state, now);
    });
  if (b.address !== undefined) {
    const { address, invoice } = await ask.client();
    const f = step === "/read" && b.id === invoice ? await facts(invoice, { payer: address }, now) : undefined;
    const receipt = f && view(f, { kind: "payer" }, now);
    return receipt && { receipt };
  }
  const merchant = await ask.merchant();
  if (step === "/links")
    return { links: (await receiptLinks.list(merchant, now)).map(({ about, shown: { description, person, fields }, link }) => ({ ...link, invoice: about, description, person, fields })) };
  if (step === "/end") {
    await receiptLinks.end(merchant, b.link, now);
    return {};
  }
  const f = ["/read", "/preview", "/share"].includes(step) ? await facts(b.id, { merchant }, now) : undefined;
  const receipt = f && view(f, { kind: "merchant" }, now);
  if (!receipt) return undefined;
  if (step === "/read") {
    // It takes a call to the provider and proves nothing about this payment, so a failed one never hides the receipt.
    const available = await ask.balance().then((r) => r.available, () => undefined);
    const merchantBalance = available && formatAmount(available, NEAR_USDC.contractAddress).split(" ")[0];
    return { receipt: view(f, { kind: "merchant" }, now, { merchantBalance }) };
  }
  return step === "/preview" ? shareable(f, b, now).seen : share(f, b, merchant, now);
}

// ---- the merchant's side of a link

const refuse = (code: string) => refuseLink(code, "Pick what to show, from the list");

/** Checks what the merchant picked, and shows it as the other person will see it. Saves nothing. */
function shareable(f: Facts, b: any, now: number) {
  const answer = decide({ op: "receiptLink", now, fields: b.fields ?? null, until: b.until ?? null });
  if (!answer.ok) return refuse(answer.code);
  const { fields, until } = answer.result as { fields: string[]; until: number };
  const picked = { person: line(b.person, "bad_person"), fields, ...(fields.includes("merchantName") && { name: line(b.name, "bad_name") }) };
  return { picked, until, seen: shared(f, picked, until, PREVIEW, now) };
}

/** Makes a link. Its secret and its code are answered once and can't be looked up again. */
async function share(f: Facts, b: any, merchant: string, now: number) {
  const { picked, until } = shareable(f, b, now);
  return receiptLinks.make(f.record.invoiceId, merchant, until, { ...picked, description: f.record.description });
}

/** Removes links that are over or were ended. Called by the cleanup job. */
export const expireReceipts = (now = Date.now()): Promise<void> => receiptLinks.expire(now);

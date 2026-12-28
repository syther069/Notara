// The terms of a private invoice, and the merchant's signature over them (NEP-413). What a merchant may enter, the exact
// text they sign, how long an invoice lasts and what is shown of it are decided in Rust (crates/payment-core/src/invoice.rs).

import { decide } from "./core.ts";
import { freshNonce, SIGN_RECIPIENT } from "./merchants.ts";
import { checkSignature, verifySigned } from "./nep413.ts";
import { createInvoice, type PrivateInvoice } from "./private-store.ts";

export interface PrivateTerms {
  /** The merchant's NEAR account. The money goes to its private NEAR Intents balance. */
  merchant: string;
  /** The only wallet that may see and pay it. */
  payer: string;
  /** USDC on NEAR, in base units. */
  amount: string;
  description: string;
  dueDate?: string;
  expires: string;
}

const PROBLEMS: Record<string, string> = {
  bad_description: "Say what the invoice is for, in 200 characters at most",
  hidden_text: "Write the description on one line, without special formatting",
  bad_due_date: "Due date must be a real date like 2026-12-01",
  due_past: "Due date can't be in the past",
  due_too_far: "Due date must be within a year",
  bad_payer: "Enter your client's BNB Smart Chain wallet address",
  bad_amount: "Enter an amount in USDC, like 50 or 99.50",
  over_limit: "A private invoice can be for 200 USDC at most",
  bad_expiry: "This invoice has expired. Start again.",
};
export class TermsError extends Error {}

/** Checks what the merchant entered. `expires` is set the first time, then sent back with the signature. */
export function privateTerms(raw: { payer?: unknown; amount?: unknown; description?: unknown; dueDate?: unknown; expires?: unknown }, merchant: string, now = Date.now()): PrivateTerms {
  const { payer = null, amount = null, dueDate, expires = null } = raw;
  const checked = decide({
    op: "invoice", now, merchant, payer, amount, expires, description: String(raw.description ?? ""),
    dueDate: dueDate === undefined || dueDate === null || dueDate === "" ? null : String(dueDate),
  });
  if (!checked.ok) throw new TermsError(PROBLEMS[checked.code] ?? "These invoice details can't be used");
  return checked.result as PrivateTerms;
}

/** The text for these terms, and when the invoice is deleted if nobody pays it. Undefined for terms that no version of the rules made. */
function signedForm({ merchant, payer, amount, description, dueDate, expires }: PrivateTerms) {
  const answer = decide({ op: "invoiceText", terms: { merchant, payer, amount, description, dueDate, expires } });
  return answer.ok ? (answer.result as { text: string; deleteAt: number }) : undefined;
}

/** Everything the merchant agrees to, in the words their wallet shows. */
export function privateTermsMessage(t: PrivateTerms): string {
  const form = signedForm(t);
  if (!form) throw new TermsError("These invoice details can't be used");
  return form.text;
}

/** Passes only for a signature made in the last ten minutes, by the merchant, over exactly these terms. Returns its nonce, which names the invoice. */
export async function verifyPrivateTerms(token: unknown, t: PrivateTerms): Promise<Uint8Array> {
  const r = await verifySigned(String(token), { expectedRecipient: SIGN_RECIPIENT, expectedMessage: privateTermsMessage(t), validateNonce: freshNonce(600_000) }, "mainnet").catch((e) => {
    throw new TermsError(`Signature check failed: ${e.message}`);
  });
  if (r.accountId !== t.merchant) throw new TermsError(`Signed by ${r.accountId}, not ${t.merchant}`);
  return r.nonce;
}

/** The key that signed a saved invoice, if the signature is still over exactly these terms. Whether the key is still the merchant's needs the chain. */
export function signedTermsKey(t: PrivateTerms, token: unknown): string | undefined {
  const form = signedForm(t);
  if (!form) return undefined;
  try {
    const r = checkSignature(String(token), { expectedRecipient: SIGN_RECIPIENT, expectedMessage: form.text, validateNonce: () => true });
    return r.accountId === t.merchant ? r.publicKey : undefined;
  } catch {
    return undefined;
  }
}

/** Saves a signed invoice and returns its id. The signature is kept with the terms, as the merchant's proof. */
export async function createPrivateInvoice(t: PrivateTerms, token: unknown): Promise<string> {
  const nonce = await verifyPrivateTerms(token, t);
  return createInvoice({ merchant: t.merchant, payer: t.payer, terms: { ...t, token }, nonce, deleteAt: signedForm(t)!.deleteAt });
}

/** What the merchant and the client may see. */
export function privateInvoiceView(invoice: PrivateInvoice) {
  const answer = decide({ op: "invoiceView", invoice });
  if (!answer.ok) throw new Error("An invoice can't be shown");
  return answer.result as object;
}

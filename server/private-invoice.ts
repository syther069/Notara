// The terms of a private invoice, and the exact text the merchant's wallet signs for them (NEP-413).
// The rules for the client, the amount and the expiry are in Rust (crates/payment-core/src/invoice.rs).

import { formatAmount } from "../passport/src/assets.ts";
import { decide } from "./core.ts";
import { cleanDueDate } from "./invoices.ts";
import { freshNonce, SIGN_RECIPIENT } from "./merchants.ts";
import { checkSignature, verifySigned } from "./nep413.ts";
import { BSC_USDT, NEAR_USDC } from "./oneclick.ts";
import { checksumAddress } from "./private-client.ts";
import { createInvoice, type PrivateInvoice } from "./private-store.ts";

const DAY = 86_400_000;
/** How long after its due date, or after it was made, an invoice can still be paid. */
const PAYABLE_MS = 30 * DAY;
/** How long an unpaid invoice is kept after that. */
const KEEP_UNPAID_MS = 30 * DAY;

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
  bad_payer: "Enter your client's BNB Smart Chain wallet address",
  bad_amount: "Enter an amount in USDC, like 50 or 99.50",
  over_limit: "A private invoice can be for 200 USDC at most",
  bad_expiry: "This invoice has expired. Start again.",
};
export class TermsError extends Error {}

/** Checks what the merchant entered. `expires` is set here the first time, then sent back with the signature. */
export function privateTerms(raw: { payer?: unknown; amount?: unknown; description?: unknown; dueDate?: unknown; expires?: unknown }, merchant: string, now = Date.now()): PrivateTerms {
  const description = String(raw.description ?? "").trim();
  if (!description || description.length > 200) throw new TermsError("Say what the invoice is for, in 200 characters at most");
  // A line break or a hidden direction mark could make the signed text read as something else.
  if (/[\p{Cc}\u2028\u2029\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(description)) throw new TermsError("Write the description on one line, without special formatting");
  let dueDate: string | undefined;
  try {
    dueDate = cleanDueDate(raw.dueDate, new Date(now));
  } catch (e: any) {
    throw new TermsError(e.message);
  }
  const expires = raw.expires ?? new Date(Math.max(now, dueDate ? Date.parse(dueDate) + DAY : 0) + PAYABLE_MS).toISOString();
  const checked = decide({ op: "invoice", now, payer: raw.payer ?? null, amount: raw.amount ?? null, expires });
  if (!checked.ok) throw new TermsError(PROBLEMS[checked.code] ?? "These invoice details can't be used");
  return {
    merchant, payer: checksumAddress(String(raw.payer)), amount: String(checked.result), description,
    ...(dueDate && { dueDate }), expires: new Date(String(expires)).toISOString(),
  };
}

/** Everything the merchant agrees to. A new meaning needs a new version number, so an old signature can't be read as it. */
export const privateTermsMessage = (t: PrivateTerms) =>
  `Notara private invoice, version 1
Pay to: ${t.merchant}, private NEAR Intents balance
Only for: ${t.payer} on BNB Smart Chain
Amount: ${formatAmount(t.amount, NEAR_USDC.contractAddress)}
For: ${t.description}${t.dueDate ? `\nDue: ${t.dueDate}` : ""}
Payable until: ${t.expires}
Network: mainnet
Route: basic confidential, exact amount received
Client pays with: ${BSC_USDT.assetId}
You receive: ${NEAR_USDC.assetId}`;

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
  try {
    const r = checkSignature(String(token), { expectedRecipient: SIGN_RECIPIENT, expectedMessage: privateTermsMessage(t), validateNonce: () => true });
    return r.accountId === t.merchant ? r.publicKey : undefined;
  } catch {
    return undefined;
  }
}

/** Saves a signed invoice and returns its id. The signature is kept with the terms, as the merchant's proof. */
export async function createPrivateInvoice(t: PrivateTerms, token: unknown): Promise<string> {
  const nonce = await verifyPrivateTerms(token, t);
  return createInvoice({ merchant: t.merchant, payer: t.payer, terms: { ...t, token }, nonce, deleteAt: Date.parse(t.expires) + KEEP_UNPAID_MS });
}

/** What the merchant and the client may see. Named field by field, so a new stored field stays private until it is added here. */
export function privateInvoiceView(i: PrivateInvoice) {
  const { merchant, payer, amount, description, dueDate, expires } = i.terms as PrivateTerms;
  return { id: i.id, role: i.role, createdAt: i.createdAt, state: i.state, earlier: i.earlier, closed: i.closed, needsMerchant: i.needsMerchant, terms: { merchant, payer, amount, description, dueDate, expires } };
}

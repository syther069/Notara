// Receipts for paid private invoices, under /api/confidential/receipts. Which fields a viewer sees is decided in Rust
// (receipt.rs in crates/payment-core).

import type { PrivateAsk } from "./confidential.ts";

/** Answers one request. Undefined means "not found". */
export async function privateReceipts(_step: string, _body: any, _ask: PrivateAsk): Promise<object | undefined> {
  return undefined;
}

/** Removes what is due. Called by the cleanup job. */
export async function expireReceipts(_now = Date.now()): Promise<void> {}

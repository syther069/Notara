// A merchant's real withdrawals from their private balance, under /api/confidential/withdrawals. What may be signed and
// sent is decided in Rust (withdrawal.rs in crates/payment-core). The rehearsal is in withdrawal.ts.

import type { PrivateAsk } from "./confidential.ts";
import type { CallOptions } from "./oneclick.ts";

/** Answers one request. Undefined means "not found". */
export async function privateWithdrawals(_step: string, _body: any, _ask: PrivateAsk): Promise<object | undefined> {
  return undefined;
}

/** Follows up withdrawals nobody is looking at, and removes what is due. Called by the cleanup job. */
export async function expireWithdrawals(_opts: CallOptions, _now = Date.now()): Promise<void> {}

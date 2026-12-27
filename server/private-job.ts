// The hourly background job: it finds payments whose page nobody opens again, and deletes what is due. Vercel's
// schedule runs it (server/vercel-job.ts), and so does GET /api/jobs/expire. It is safe to run twice or at the same time.

import { expireEarnings } from "./private-earnings.ts";
import { expireOrigins } from "./private-origin.ts";
import { expireReceipts } from "./private-receipt.ts";
import { reconcile } from "./private-settle.ts";
import { expire, storeReady } from "./private-store.ts";
import { expireWithdrawals } from "./private-withdrawal.ts";

/** False if there is no private storage, so nothing to do. Deleting goes on when private payments are switched off. */
export async function runPrivateJob(): Promise<boolean> {
  if (!storeReady()) return false;
  const opts = { partnerKey: process.env.ONECLICK_JWT };
  // Looks before it deletes what it needs to look.
  await reconcile({}, opts);
  await expire();
  await expireReceipts();
  await expireWithdrawals(opts);
  // After the withdrawals, because one that just ended is looked for on the chain right away.
  await expireOrigins(opts);
  await expireEarnings();
  return true;
}

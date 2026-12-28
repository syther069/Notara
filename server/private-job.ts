// The hourly background job: it finds payments whose page nobody opens again, and deletes what is due. Vercel's
// schedule runs it (server/vercel-job.ts), so does the server itself anywhere else, and so does GET /api/jobs/expire.
// It is safe to run twice or at the same time.

import type { CallOptions } from "./oneclick.ts";
import { expireEarnings } from "./private-earnings.ts";
import { expireOrigins } from "./private-origin.ts";
import { expireReceipts } from "./private-receipt.ts";
import { checkPayments } from "./private-settle.ts";
import { expire, storeReady } from "./private-store.ts";
import { expireWithdrawals } from "./private-withdrawal.ts";

const HOUR = 3_600_000;
/** In this order: it looks before it deletes what it needs to look. The names are logged, so they say nothing private. */
const PARTS: [name: string, run: (opts: CallOptions) => Promise<void>][] = [
  ["payments in progress", (opts) => checkPayments({}, opts)],
  ["invoices", () => expire()],
  ["receipt links", () => expireReceipts()],
  ["withdrawals", (opts) => expireWithdrawals(opts)],
  // After the withdrawals, because one that just ended is looked for on the chain right away.
  ["withdrawal links", (opts) => expireOrigins(opts)],
  ["earnings links", () => expireEarnings()],
];

async function runParts(): Promise<string[] | undefined> {
  if (!storeReady()) return undefined;
  const failed: string[] = [];
  for (const [name, run] of PARTS) {
    try {
      await run({ partnerKey: process.env.ONECLICK_JWT });
    } catch (e: any) {
      // Database errors can quote rows, so only the kind of error is logged.
      console.error(`Private payments job: ${name} failed:`, e?.code ?? e?.name);
      failed.push(name);
    }
  }
  return failed;
}

let running: ReturnType<typeof runParts> | undefined;
/**
 * Runs every part, whatever happens to the others, and returns the names of those that failed. Undefined if there is no
 * private storage, so nothing to do. Deleting goes on when private payments are switched off. While it runs, another
 * start in this process joins it.
 */
export const runPrivateJob = () => (running ??= runParts().finally(() => (running = undefined)));

/** Runs the job, logs how it went and says whether all of it worked. */
export async function logPrivateJob(): Promise<boolean> {
  const failed = await runPrivateJob();
  if (!failed?.length) console.log(failed ? "Private payments job: done" : "Private payments job: nothing to do, private storage isn't set up");
  return !failed?.length;
}

/** For a server without Vercel's schedule: now, and then every hour. The timer alone keeps no process running. */
export function startPrivateJob(): void {
  if (!storeReady()) return;
  void logPrivateJob();
  setInterval(() => void logPrivateJob(), HOUR).unref();
}

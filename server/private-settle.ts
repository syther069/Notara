// What became of a payment to a private invoice. This file only gathers facts: the provider's status reply, and what
// BNB Smart Chain says about the transactions it lists, because the reply doesn't say who sent the money or when.
// What they prove is decided in Rust (evidence.rs and settlement.rs in crates/payment-core).

import { confidentialAccess, PrivateError } from "./confidential.ts";
import { decide } from "./core.ts";
import { BSC_USDT, OneClickError, paymentStatus, type CallOptions, type Instructions } from "./oneclick.ts";
import { countUse, currentAttempt, pendingAttempts, readAttempt, saveCancelled, saveStanding, type Attempt, type Standing } from "./private-store.ts";

/** They see which public transactions and addresses we ask about. They never get a key, a name or an invoice. The second is on BNB Chain's own list too. */
const bscSources = () => [process.env.BSC_RPC || "https://bsc-dataseed.bnbchain.org", "https://bsc-dataseed-public.bnbchain.org"];
const LOOK_MS = 5_000;

/** While this is on, a payment is followed and locked, but NEAR Intents' word never ends it. For the first real payment. */
export const verdictHeld = () => process.env.NOTARA_HOLD_VERDICT === "1";

type Ask = (method: string, params: unknown[]) => Promise<any>;
/**
 * Reads something from BNB Smart Chain. If the first source doesn't answer, or answers with an error, all of it is read
 * again from the second, so one fact never mixes the two. "I don't know that one" (null) is an answer.
 */
async function fromBsc<T>(opts: CallOptions, read: (ask: Ask) => Promise<T>): Promise<T> {
  let failure: unknown;
  for (const url of bscSources()) {
    try {
      return await read(async (method, params) => {
        const res = await (opts.fetch ?? fetch)(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
          redirect: "error",
          signal: AbortSignal.timeout(LOOK_MS),
        });
        const { result } = await res.json();
        if (!res.ok || result === undefined) throw new Error("no answer");
        return result;
      });
    } catch (e) {
      failure = e;
    }
  }
  throw failure;
}

/** Each transaction's receipt and block. One that can't be read is left out, and the core then waits for it. */
export async function mined(reply: any, opts: CallOptions) {
  const listed: unknown = reply?.swapDetails?.originChainTxHashes;
  const found = (Array.isArray(listed) ? listed.slice(0, 10) : []).map((t) => fromBsc(opts, async (ask) => {
    const receipt = await ask("eth_getTransactionReceipt", [t?.hash]);
    return receipt && { receipt, block: await ask("eth_getBlockByHash", [receipt.blockHash, false]) };
  }));
  return (await Promise.allSettled(found)).flatMap((r) => (r.status === "fulfilled" && r.value ? [r.value] : []));
}

/**
 * Asks the provider about this payment and saves what the core makes of the answer. Without a clear answer it saves
 * nothing and throws.
 */
export async function checkMoney(saved: Attempt, opts: CallOptions): Promise<Standing> {
  const { attempt } = (saved.quote as { pay: Instructions }).pay;
  const at = Date.now();
  const reply = await paymentStatus(attempt.depositAddress, opts);
  const chain = reply.status === "SUCCESS" ? await mined(reply, opts) : [];
  // Once the time is over, an empty address is half of the proof that nobody paid.
  const held = reply.status === "PENDING_DEPOSIT" && at >= attempt.deadline
    ? await fromBsc(opts, (ask) => ask("eth_call", [{ to: BSC_USDT.contractAddress, data: `0x70a08231${attempt.depositAddress.slice(2).toLowerCase().padStart(64, "0")}` }, "latest"])).catch(() => null) : null;
  // Another check may save first. Then this answer is judged again on top of that one, so neither gets lost.
  for (let tries = 0, now: Attempt | undefined = saved; now && tries < 5; tries++) {
    const answer = decide({ op: "reconcile", now: Date.now(), at, attempt, standing: now.standing, reply, chain, held, hold: verdictHeld() });
    const next = answer.ok ? (answer.result as { standing: Standing; reason: string }) : undefined;
    if (!next || next.reason === "noAnswer") throw new OneClickError("malformed");
    if ((await saveStanding(now.id, now.version, next.standing)) === "saved") return next.standing;
    now = await readAttempt(now.id);
  }
  throw new OneClickError("unavailable");
}

/** Counts one question about this payment, and says whether it may be asked. */
export async function mayAsk(attempt: string, now: number): Promise<boolean> {
  const callers = [await countUse("check", attempt, now)];
  const allowed = (total: number) => decide({ op: "limit", action: "check", callers, total }).ok;
  return allowed(0) && allowed(await countUse("check", "everyone", now));
}

/**
 * Checks payments in progress: one invoice's, one merchant's, or all of them. Works while new payments are paused,
 * because money may already be on its way. No answer from NEAR Intents is nothing special, but anything else that goes
 * wrong is thrown, after every payment had its turn.
 * shortcut: ten per call, the longest unchecked first. Go through all of them once more than ten are open at a time.
 */
export async function checkPayments(which: { invoice?: string; merchant?: string }, opts: CallOptions): Promise<void> {
  if (!confidentialAccess("reconcile")) return;
  const now = Date.now();
  const due = (await pendingAttempts(now, which)).sort((a, b) => a.standing.lastAt - b.standing.lastAt).slice(0, 10);
  const looks = await Promise.allSettled(due.map(async (a) => {
    if (await mayAsk(a.id, now)) await checkMoney(a, { ...opts, timeoutMs: LOOK_MS });
  }));
  for (const l of looks) if (l.status === "rejected" && !(l.reason instanceof OneClickError)) throw l.reason;
}

/** The same for a page, which can always show what was saved last. So this never throws. */
export async function reconcile(which: { invoice?: string; merchant?: string }, opts: CallOptions): Promise<void> {
  try {
    await checkPayments(which, opts);
  } catch (e: any) {
    // Database errors can quote rows, so only the kind of error is logged.
    console.error("Checking private payments failed:", e?.code ?? e?.name);
  }
}

const PROBLEMS: Record<string, [number, string]> = {
  ended: [409, "This payment has already ended. Look at the invoice again"],
  not_ready: [409, "Notara is still checking this payment, so there is nothing to decide yet"],
  not_returned: [409, "NEAR Intents doesn't say that this money went back, so your client can't pay again yet. Look at your private balance first. You can decide on your own a day after the payment was started"],
  already_open: [409, "A payment for this invoice was already started, so it can't be cancelled. Look at the invoice again"],
  too_many: [429, "Too many requests. Wait ten minutes and try again"],
  busy: [409, "This payment is being checked right now. Try again in a minute"],
};
const problem = (code: string) => {
  const [status, message] = PROBLEMS[code] ?? [400, "Say whether the money arrived"];
  return new PrivateError(status, code, message);
};

/** The merchant takes back an invoice nobody is paying. The caller has checked that it is theirs. It can't be undone. */
export async function cancelInvoice(invoiceId: string): Promise<void> {
  // If a payment gets the place first, this is decided again on top of that.
  for (let tries = 0; tries < 5; tries++) {
    const now = Date.now();
    const answer = decide({ op: "cancel", standing: (await currentAttempt(invoiceId, now))?.standing ?? null });
    if (!answer.ok && answer.code === "cancelled") return; // a second press
    if (!answer.ok) throw problem(answer.code);
    if (await saveCancelled(invoiceId, answer.result as Standing, now)) return;
  }
  throw problem("busy");
}

/** The merchant ends a payment nothing else can decide. The caller has checked that the invoice is theirs. It never becomes paid. */
export async function resolvePayment(invoiceId: string, said: unknown, opts: CallOptions): Promise<void> {
  // Another look may save first. Then this is decided again on top of that.
  for (let tries = 0; tries < 5; tries++) {
    const now = Date.now();
    const saved = await currentAttempt(invoiceId, now);
    if (!saved) throw problem("ended");
    const pay = (saved.quote as { pay: Instructions } | null)?.pay;
    const ask = (status: string | null) => decide({ op: "resolve", standing: saved.standing, said: said ?? null, tracked: pay !== undefined, status, hold: verdictHeld() });
    let answer = ask(null);
    // Only then does the provider's word matter.
    if (pay && !answer.ok && answer.code === "not_returned") {
      if (!(await mayAsk(saved.id, now))) throw problem("too_many");
      answer = ask((await paymentStatus(pay.attempt.depositAddress, { ...opts, timeoutMs: LOOK_MS })).status ?? null);
    }
    if (!answer.ok) throw problem(answer.code);
    if ((await saveStanding(saved.id, saved.version, answer.result as Standing, now)) === "saved") return;
  }
  throw problem("busy");
}

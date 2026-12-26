// What became of a payment to a private invoice. This file only gathers facts: the provider's status reply, and what
// BNB Smart Chain says about the transactions it lists, because the reply doesn't say who sent the money or when.
// What they prove is decided in Rust (evidence.rs and settlement.rs in crates/payment-core).

import { confidentialAccess } from "./confidential.ts";
import { decide } from "./core.ts";
import { BSC_USDT, OneClickError, paymentStatus, type CallOptions, type Instructions } from "./oneclick.ts";
import { countUse, pendingAttempts, readAttempt, saveStanding, type Attempt, type Standing } from "./private-store.ts";

/** Sees which public transactions we ask about. Never gets a key, a name or an invoice. */
const BSC_RPC = process.env.BSC_RPC ?? "https://bsc-dataseed.bnbchain.org";
const LOOK_MS = 5_000;

async function bsc(method: string, params: unknown[], opts: CallOptions): Promise<any> {
  const res = await (opts.fetch ?? fetch)(BSC_RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    redirect: "error",
    signal: AbortSignal.timeout(LOOK_MS),
  });
  return (await res.json()).result;
}

/** Each transaction's receipt and block. One that can't be read is left out, and the core then waits for it. */
export async function mined(reply: any, opts: CallOptions) {
  const listed: unknown = reply?.swapDetails?.originChainTxHashes;
  const found = (Array.isArray(listed) ? listed.slice(0, 10) : []).map(async (t) => {
    const receipt = await bsc("eth_getTransactionReceipt", [t?.hash], opts);
    return { receipt, block: await bsc("eth_getBlockByHash", [receipt.blockHash, false], opts) };
  });
  return (await Promise.allSettled(found)).flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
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
    ? await bsc("eth_call", [{ to: BSC_USDT.contractAddress, data: `0x70a08231${attempt.depositAddress.slice(2).toLowerCase().padStart(64, "0")}` }, "latest"], opts).catch(() => null) : null;
  // Another check may save first. Then this answer is judged again on top of that one, so neither gets lost.
  for (let tries = 0, now: Attempt | undefined = saved; now && tries < 5; tries++) {
    const answer = decide({ op: "reconcile", now: Date.now(), at, attempt, standing: now.standing, reply, chain, held: held ?? null });
    const next = answer.ok ? (answer.result as { standing: Standing; reason: string }) : undefined;
    if (!next || next.reason === "noAnswer") throw new OneClickError("malformed");
    if ((await saveStanding(now.id, now.version, next.standing)) === "saved") return next.standing;
    now = await readAttempt(now.id);
  }
  throw new OneClickError("unavailable");
}

/**
 * Checks payments in progress: one invoice's, one merchant's, or all of them. Never throws, so a page can always show
 * what was saved last. Works while new payments are paused, because money may already be on its way.
 * shortcut: ten per call, the longest unchecked first. Go through all of them once more than ten are open at a time.
 */
export async function reconcile(which: { invoice?: string; merchant?: string }, opts: CallOptions): Promise<void> {
  if (!confidentialAccess("reconcile")) return;
  try {
    const now = Date.now();
    const due = (await pendingAttempts(now, which)).sort((a, b) => a.standing.lastAt - b.standing.lastAt).slice(0, 10);
    await Promise.allSettled(due.map(async (a) => {
      const callers = [await countUse("check", a.id, now)];
      const allowed = (total: number) => decide({ op: "limit", action: "check", callers, total }).ok;
      if (allowed(0) && allowed(await countUse("check", "everyone", now))) await checkMoney(a, { ...opts, timeoutMs: LOOK_MS });
    }));
  } catch (e: any) {
    // Database errors can quote rows, so only the kind of error is logged.
    console.error("Checking private payments failed:", e?.code ?? e?.name);
  }
}

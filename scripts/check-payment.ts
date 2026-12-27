// The owner's look at payments in progress on this computer: what NEAR Intents really answers, and what our rule would
// make of it. Run it before that rule gets to decide about a real payment. Never run in CI.
// It reads only. No payment changes, and nothing is sent but the lookup itself.
// Prints field names and yes or no, never an account, an address, an amount or a transaction.
// Usage: npx tsx --env-file=.env.local --env-file=.env.private.local scripts/check-payment.ts
import { decide } from "../server/core.ts";
import { BSC_USDT, NEAR_USDC, OneClickError, paymentStatus, type Instructions } from "../server/oneclick.ts";
import { mined, verdictHeld } from "../server/private-settle.ts";
import { pendingAttempts } from "../server/private-store.ts";

const { ONECLICK_JWT: partnerKey, CI, DATABASE_URL } = process.env;
if (CI || !partnerKey) throw new Error("Set ONECLICK_JWT. Not available in CI.");
if (DATABASE_URL) throw new Error("This looks at the local test database only. Leave DATABASE_URL empty.");

const WORDS = ["PENDING_DEPOSIT", "KNOWN_DEPOSIT_TX", "PROCESSING", "INCOMPLETE_DEPOSIT", "SUCCESS", "REFUNDED", "FAILED"];
const names = (v: unknown, at = ""): string[] =>
  v === null || v === undefined || v === "" ? [] : typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => names(x, at ? `${at}.${k}` : k)) : [at];

const open = await pendingAttempts(Date.now(), {});
if (!open.length) console.log("No payment in progress whose details are still kept. They are deleted after 24 hours.");
if (verdictHeld()) console.log("The verdict is held here (NOTARA_HOLD_VERDICT=1). This shows what it would be.");
for (const [n, saved] of open.entries()) {
  console.log(`\nPayment ${n + 1} of ${open.length}, saved as "${saved.standing.state}"`);
  const { attempt } = (saved.quote as { pay: Instructions }).pay;
  try {
    const at = Date.now();
    const reply: any = await paymentStatus(attempt.depositAddress, { partnerKey });
    const chain = await mined(reply, {});
    const asked = reply.quoteResponse?.quoteRequest, swap = reply.swapDetails;
    const same = (what: string, got: unknown, want: string) => console.log(`${what}: ${got === undefined || got === null ? "missing" : got === want ? "yes" : "NO"}`);
    console.log(`status word: ${WORDS.includes(reply.status) ? reply.status : "not one we know"}`);
    console.log("address repeated: yes"); // or paymentStatus had refused the reply
    same("token to pay with repeated", asked?.originAsset, BSC_USDT.assetId);
    same("token to receive repeated", asked?.destinationAsset, NEAR_USDC.assetId);
    same("merchant repeated", asked?.recipient, attempt.merchant);
    same("private destination repeated", asked?.recipientType, "CONFIDENTIAL_INTENTS");
    same("privacy mode repeated", asked?.confidentiality, "basic");
    const out = swap?.amountOut, whole = typeof out === "string" && /^\d+$/.test(out);
    console.log(`delivered amount equals the invoice: ${out === undefined || out === null ? "missing" : out === attempt.amountOut ? "yes" : !whole ? "NO, it isn't a whole number" : BigInt(out) > BigInt(attempt.amountOut) ? "NO, it is higher" : "NO, it is lower"}`);
    console.log(`transactions listed: ${Array.isArray(swap?.originChainTxHashes) ? swap.originChainTxHashes.length : "missing"}, read on BNB Smart Chain: ${chain.length}`);
    // Names only. A name here that suggests something private needs a look.
    console.log(`fields with a value: ${names(reply).join(", ")}`);
    const answer: any = decide({ op: "reconcile", now: Date.now(), at, attempt, standing: saved.standing, reply, chain });
    if (!answer.ok || answer.result.reason === "noAnswer") throw new OneClickError("malformed");
    const { standing: { state }, reason } = answer.result;
    if (state === "settled") console.log("RESULT: this code would call it paid");
    else if (state !== "review") console.log(`RESULT: it would stay in progress (${reason})`);
    else {
      process.exitCode = 1;
      console.log(`RESULT: STOP. This code would hold it for a person, for good (${reason}). Fix the rule before this code runs on it`);
    }
  } catch (e) {
    process.exitCode = 1;
    console.log(`RESULT: no clear answer (${e instanceof OneClickError ? e.code : "unexpected"})`);
  }
}

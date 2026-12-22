// Opt-in check of the seven confidential quote groups against the live 1Click API. Never run in CI.
// Every quote is dry: no deposit address, no signature, no funds. Use accounts you control.
// Usage: ONECLICK_JWT=… MERCHANT=you.near PAYER=0x… tsx scripts/check-oneclick.ts --quotes
//        tsx scripts/check-oneclick.ts            (public token details only, no credentials)
import { checkRouteTokens, dryQuote } from "../server/oneclick.ts";
import { dryCases } from "../server/test/oneclick-cases.ts";

await checkRouteTokens();
console.log("PASS token ids, chains, contracts and decimals");

if (process.argv.includes("--quotes")) {
  const { ONECLICK_JWT: partnerKey, MERCHANT: merchant, PAYER: payer } = process.env;
  if (process.env.CI || !partnerKey || !merchant || !payer) throw new Error("Set ONECLICK_JWT, MERCHANT and PAYER. Not available in CI.");
  const deadline = new Date(Date.now() + 30 * 60_000).toISOString();
  for (const c of dryCases({ merchant, payer, deadline })) {
    try {
      const q = await dryQuote(c.route, { partnerKey: c.anonymous ? undefined : partnerKey });
      console.log(`PASS ${c.name}: in ${q.amountIn} (min ${q.minAmountIn}), out ${q.amountOut}, withdraw fee ${q.withdrawFee ?? "not given"}, refund fee ${q.refundFee ?? "not given"}`);
    } catch (e) {
      process.exitCode = 1;
      console.log(`FAIL ${c.name}: ${(e as { code?: string }).code ?? "unknown"}`);
    }
  }
}

// Opt-in check of the seven confidential quote groups against the live 1Click API. Never run in CI.
// --quotes sends dry quotes only: no deposit address, no signature, no funds. Use accounts you control.
// --visibility opens ONE real quote, without paying it, to see what a stranger can read about it. It expires unused.
// Usage: ONECLICK_JWT=… MERCHANT=you.near PAYER=0x… tsx scripts/check-oneclick.ts --quotes
//        ONECLICK_JWT=… MERCHANT=you.near PAYER=0x… tsx scripts/check-oneclick.ts --visibility
//        tsx scripts/check-oneclick.ts            (public token details only, no credentials)
import { call, checkRouteTokens, dryQuote } from "../server/oneclick.ts";
import { dryCases } from "../server/test/oneclick-cases.ts";

function settings() {
  const { ONECLICK_JWT: partnerKey, MERCHANT: merchant, PAYER: payer } = process.env;
  if (process.env.CI || !partnerKey || !merchant || !payer) throw new Error("Set ONECLICK_JWT, MERCHANT and PAYER. Not available in CI.");
  return { partnerKey, merchant, payer };
}

await checkRouteTokens();
console.log("PASS token ids, chains, contracts and decimals");

if (process.argv.includes("--quotes")) {
  const { partnerKey, merchant, payer } = settings();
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

// The deposit address of a payment is public on BSC. If a status lookup by that address answers without a key, anyone
// watching the chain could learn who was paid and how much. Prints yes or no only, never the address or an account.
if (process.argv.includes("--visibility")) {
  const { partnerKey, merchant, payer } = settings();
  const { route } = dryCases({ merchant, payer, deadline: new Date(Date.now() + 10 * 60_000).toISOString() }).find((c) => c.name === "5 basic merchant credit")!;
  const live = (await call("/quote", { method: "POST", body: JSON.stringify({ ...route, dry: false }) }, { partnerKey })) as any;
  if (!live?.quote?.depositAddress) throw new Error("No usable quote came back");
  const path = `/status?${new URLSearchParams({ depositAddress: live.quote.depositAddress, ...(live.quote.depositMemo ? { depositMemo: live.quote.depositMemo } : {}) })}`;
  for (const [who, opts] of [["a stranger with no key", {}], ["any partner key", { partnerKey }]] as const) {
    const reply = (await call(path, {}, opts).catch((e) => e)) as any;
    if (reply instanceof Error) {
      console.log(`${who}: refused (${(reply as { code?: string }).code ?? "unknown"})`);
      continue;
    }
    const text = JSON.stringify(reply);
    const sees = { status: !!reply?.status, "merchant account": text.includes(merchant), "payer address": text.toLowerCase().includes(payer.toLowerCase()), "exact amount": text.includes(`"${route.amount}"`), "private destination": text.includes("CONFIDENTIAL_INTENTS") };
    console.log(`${who} can see: ${Object.entries(sees).map(([k, v]) => `${k} ${v ? "YES" : "no"}`).join(", ")}`);
  }
  console.log("Do not pay this quote. Repeat this check after a funded test, because visible fields can change once a payment arrives.");
}

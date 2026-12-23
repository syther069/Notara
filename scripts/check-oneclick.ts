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
  const { deadline: _, ...terms } = route;
  if (!live?.quote?.depositAddress || !Object.entries({ ...terms, dry: false }).every(([k, v]) => live.quoteRequest?.[k] === v)) throw new Error("INCONCLUSIVE: the provider didn't quote the confidential route we asked for");
  const path = `/status?${new URLSearchParams({ depositAddress: live.quote.depositAddress, ...(live.quote.depositMemo ? { depositMemo: live.quote.depositMemo } : {}) })}`;
  const amounts = ["amountIn", "amountInFormatted", "minAmountIn", "amountOut", "amountOutFormatted", "minAmountOut"].map((k) => String(live.quote[k])).concat(route.amount);
  const secrets: Record<string, (v: string) => boolean> = {
    "merchant account": (v) => v.includes(merchant),
    "payer address": (v) => v.toLowerCase().includes(payer.toLowerCase()),
    "exact amount": (v) => amounts.includes(v),
    "private destination": (v) => v.includes("CONFIDENTIAL_INTENTS"),
  };
  const leaves = (v: unknown, at: string): [string, string][] =>
    v === null || v === undefined || v === "" ? [] : typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => leaves(x, at ? `${at}.${k}` : k)) : [[at, String(v)]];
  for (const [who, opts] of [["a stranger with no key", {}], ["our partner key", { partnerKey }]] as const) {
    let reply: any;
    try {
      reply = await call(path, {}, opts);
      if (typeof reply?.status !== "string") throw new Error();
    } catch (e) {
      const code = (e as { code?: string }).code ?? "malformed";
      // Only a refused credential shows that access is closed. An outage or an unknown address shows nothing.
      if (code !== "unauthorized") process.exitCode = 1;
      console.log(code === "unauthorized" ? `${who}: access refused` : `${who}: INCONCLUSIVE (${code}), run this again`);
      continue;
    }
    const found = leaves(reply, "");
    for (const [name, matches] of Object.entries(secrets)) {
      const where = found.filter(([, v]) => matches(v)).map(([k]) => k);
      console.log(`${who}, ${name}: ${where.length ? `YES in ${where.join(", ")}` : "not found"}`);
    }
    // Names only. A name here that suggests an account or amount needs a look, even if nothing above matched.
    console.log(`${who}, fields with a value: ${found.map(([k]) => k).join(", ")}`);
  }
  console.log("Do not pay this quote. Repeat this check after a funded test, because visible fields can change once a payment arrives.");
}

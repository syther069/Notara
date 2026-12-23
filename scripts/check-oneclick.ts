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
// A refused stranger proves something only if the quote could be looked up at that moment, so our key asks before and after.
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
  const ask = async (key?: string) => {
    let http = 0;
    const watched: typeof fetch = async (...a) => {
      const res = await fetch(...a);
      http = res.status;
      return res;
    };
    try {
      const reply = (await call(path, {}, { partnerKey: key, fetch: watched })) as any;
      if (typeof reply?.status !== "string") throw new Error();
      return { found: leaves(reply, "") };
    } catch (e) {
      const code = (e as { code?: string }).code ?? "malformed";
      const hidden = code === "unauthorized" ? "access refused" : http === 404 ? "not found" : "";
      return { hidden, why: hidden ? `${hidden} (HTTP ${http})` : `no answer (${code}, HTTP ${http || "none"})` };
    }
  };
  /** Prints what one lookup showed and returns the names of the secrets in it. */
  const show = (who: string, { found, why }: Awaited<ReturnType<typeof ask>>) => {
    if (!found) return console.log(`${who}: ${why}`), [];
    const seen = Object.entries(secrets).filter(([name, matches]) => {
      const where = found.filter(([, v]) => matches(v)).map(([k]) => k);
      console.log(`${who}, ${name}: ${where.length ? `YES in ${where.join(", ")}` : "not found"}`);
      return where.length;
    });
    // Names only. A name here that suggests an account or amount needs a look, even if nothing above matched.
    console.log(`${who}, fields with a value: ${found.map(([k]) => k).join(", ")}`);
    return seen.map(([name]) => name);
  };

  let before = await ask(partnerKey);
  for (let tries = 1; !before.found && tries < 5; tries++) {
    await new Promise((r) => setTimeout(r, 1000)); // a new quote may need a moment before it can be looked up
    before = await ask(partnerKey);
  }
  const stranger = await ask();
  const after = await ask(partnerKey);

  show("our partner key", before);
  const exposed = show("a stranger with no key", stranger).filter((name) => name === "merchant account" || name === "exact amount");
  console.log(`our partner key, asked again: ${after.found ? "still sees the quote" : after.why}`);
  const result = exposed.length ? `FAIL: a stranger can see the ${exposed.join(", ")}`
    : stranger.found ? "REVIEW: a stranger gets an answer. Read its field names above before calling this private"
    : stranger.hidden && before.found && after.found ? "PASS: a stranger could not look up a quote that our key could see before and after"
    : "INCONCLUSIVE: run this again";
  console.log(`RESULT: ${result}`);
  if (!result.startsWith("PASS")) process.exitCode = 1;
  console.log("Do not pay this quote. Repeat this check after a funded test, because visible fields can change once a payment arrives.");
}

// The price of paying one private invoice. This file only gathers facts: who signed in, the stored terms, what the
// chain says and the risk check. Whether that is enough, and the exact route, is decided in Rust
// (crates/payment-core/src/payable.rs), so nothing the browser sends can change the amount, merchant or refund.
// shortcut: dry quotes only, so there is nothing to pay yet. CP-04.2 adds the live quote and its deposit address.

import { check } from "../passport/src/check.ts";
import { loadPolicy } from "../passport/src/config.ts";
import { decide } from "./core.ts";
import { dryQuote, NEAR_USDC, OneClickError, type Bound, type CallOptions, type DryRoute } from "./oneclick.ts";
import { signedTermsKey, type PrivateTerms } from "./private-invoice.ts";
import { fromChain, mainnet } from "./private-session.ts";
import { testedKey, type PrivateInvoice } from "./private-store.ts";

const QUOTE_MS = 30 * 60_000;

const PROBLEMS: Record<string, string> = {
  already_open: "This invoice is already paid, or a payment for it is in progress",
  bad_expiry: "This invoice has expired or is about to. Ask for a new one.",
  bad_signature: "The signature on this invoice no longer checks out. Ask for a new one.",
  not_ready: "This business hasn't finished setting up private payments. Ask them to run the withdrawal test on their private balance page.",
  blocked: "A serious policy rule applies to this business, so there is no price to show",
  too_expensive: "The price is much higher than usual right now. Try again later.",
};
export class QuoteError extends Error {
  constructor(readonly code: string) {
    super(PROBLEMS[code] ?? "This invoice can't be paid");
  }
}

/** The price for the client who is signed in. `i` is the stored invoice and `payer` the wallet that signed in. */
export async function quotePrivateInvoice(i: PrivateInvoice, payer: string, opts: CallOptions & { managerKey?: string } = {}) {
  const { token, ...terms } = i.terms as PrivateTerms & { token?: unknown };
  const { merchant, amount, expires } = terms;
  const key = signedTermsKey(terms, token);
  if (!key) throw new QuoteError("bad_signature");
  const isReady = async () => {
    const tested = await testedKey(merchant, Date.now());
    return tested !== undefined && fromChain(mainnet.registered(merchant, tested));
  };
  const [signed, ready, { report }] = await Promise.all([
    fromChain(mainnet.ownsKey(merchant, key)),
    isReady(),
    check({ network: "mainnet", recipient: merchant, amount, asset: NEAR_USDC.contractAddress }, { privateCredit: true }),
  ]);

  const now = Date.now();
  const { network, recipient, asset, amount: checked } = report.request;
  const answer = decide({
    op: "payable", now, payer, state: i.state, signed, ready,
    terms: { merchant, payer: terms.payer, amount, expires },
    risk: { network, recipient, asset, amount: checked, decision: report.decision, firstPaymentWarnAbove: loadPolicy().firstPaymentWarnAbove[asset] ?? null },
    deadline: new Date(Math.min(now + QUOTE_MS, Date.parse(expires))).toISOString(),
  });
  if (!answer.ok) throw new QuoteError(answer.code);
  const { route, bound, firstPaymentUnchecked } = answer.result as { route: DryRoute; bound: Bound; firstPaymentUnchecked: boolean };

  const q = await dryQuote(route, { ...opts, bound }).catch((e) => {
    throw e instanceof OneClickError && e.code === "too_expensive" ? new QuoteError(e.code) : e;
  });
  const warnings = report.reasons
    .filter((r) => r.severity === "warn")
    // The report's own wording quotes server addresses and raw errors.
    .map((r) => (r.code === "SIGNAL_UNAVAILABLE" ? `Notara couldn't check ${r.signals[0].replaceAll("_", " ")} for this business, so treat that as unknown.` : r.message));
  if (firstPaymentUnchecked) warnings.push("Notara can't tell whether you have paid this business before. Make sure you know them.");
  return { simulated: true, amountIn: q.amountIn, minAmountIn: q.minAmountIn, amountOut: q.amountOut, deadline: route.deadline, warnings };
}

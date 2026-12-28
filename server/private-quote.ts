// The price of paying one private invoice, and the real deposit address to pay it to. This file only gathers facts: who
// signed in, the stored terms, what the chain says and the risk check. Whether that is enough, the exact route and
// whether an address may be shown are decided in Rust (payable.rs, quote.rs and settlement.rs in crates/payment-core),
// so nothing the browser sends can change the amount, merchant or refund.

import { check } from "../passport/src/check.ts";
import { loadDeployment, loadPolicy } from "../passport/src/config.ts";
import { confidentialAccess } from "./confidential.ts";
import { decide } from "./core.ts";
import { dryQuote, liveQuote, NEAR_USDC, OneClickError, type Bound, type CallOptions, type DryRoute, type Instructions } from "./oneclick.ts";
import { signedTermsKey, type PrivateTerms } from "./private-invoice.ts";
import { fromChain, mainnet } from "./private-session.ts";
import { checkMoney } from "./private-settle.ts";
import { currentAttempt, openAttempt, PROVIDER_DATA_MS, readInvoice, testedKey, type PrivateInvoice } from "./private-store.ts";

const QUOTE_MS = 30 * 60_000;

const PROBLEMS: Record<string, string> = {
  already_open: "This invoice is already paid, or a payment for it is in progress",
  bad_expiry: "This invoice has expired or is about to. Ask for a new one.",
  bad_signature: "The signature on this invoice no longer checks out. Ask for a new one.",
  not_ready: "This business hasn't finished setting up private payments. Ask them to run the withdrawal test on their private balance page.",
  blocked: "A serious policy rule applies to this business, so there is no price to show",
  cancelled: "The business cancelled this invoice, so there is nothing to pay",
  ended: "An earlier payment for this invoice has ended. Reload this page to start a new one.",
  too_late: "The time to pay is over. If you didn't pay, you can start again about 20 minutes later on this page.",
  paused: "Paying isn't available right now",
  too_expensive: "The price is much higher than usual right now. Try again later.",
};
export class QuoteError extends Error {
  constructor(readonly code: string) {
    super(PROBLEMS[code] ?? "This invoice can't be paid");
  }
}

/** `confirmed` is how many ended payments the client knows about. Another one needs exactly that. */
type Options = CallOptions & { managerKey?: string; confirmed?: unknown };
const priced = (e: unknown): never => {
  throw e instanceof OneClickError && e.code === "too_expensive" ? new QuoteError(e.code) : e;
};

/** The price for the client who is signed in. `i` is the stored invoice and `payer` the wallet that signed in. */
export async function quotePrivateInvoice(i: PrivateInvoice, payer: string, opts: Options = {}) {
  const { route, bound, warnings, notes } = await approve(i, payer);
  const q = await dryQuote(route, { ...opts, bound }).catch(priced);
  return { simulated: true, amountIn: q.amountIn, minAmountIn: q.minAmountIn, amountOut: q.amountOut, deadline: route.deadline, warnings, notes };
}

/**
 * Where and how much the signed-in client pays. The first call opens one real deposit address and saves it. Every
 * answer comes from what was saved, so a reload or a second click shows the same address and never opens another.
 * `resumed` says it was opened earlier, so the client may already have paid. Such an address is shown only after the
 * provider says, in this same request, that no money has arrived.
 * shortcut: the provider needs time to notice a payment. Until then only the browser's own checks stop a second one.
 */
export async function payPrivateInvoice(i: PrivateInvoice, payer: string, opts: Options = {}) {
  const open = await savedInstructions(i, payer, opts);
  if (open) return { ...open, resumed: true };
  // Read again: the check above may just have ended one, and that press must not open the next.
  const ended = (await readInvoice(i.id, { payer }))?.earlier?.count ?? 0;
  const next = decide({ op: "retry", ended, confirmed: opts.confirmed ?? 0 });
  if (!next.ok) throw new QuoteError("ended");
  const { route, bound, warnings, notes } = await approve(i, payer);
  needPayments();
  const { pay, reply } = await liveQuote(route, { ...opts, bound }).catch(priced);
  const opened = await openAttempt({ invoiceId: i.id, depositAddress: pay.attempt.depositAddress, quote: { pay, warnings, notes, reply }, standing: pay.standing, quoteUntil: Date.now() + PROVIDER_DATA_MS });
  // Not saved and nothing else is open: this address belongs to an older payment.
  const saved = await savedInstructions(i, payer, opened ? undefined : opts);
  if (!saved) throw new OneClickError("bad_deposit");
  return { ...saved, resumed: !opened };
}

const needPayments = () => {
  if (!confidentialAccess("pay")) throw new QuoteError("paused");
};

/** `opts` asks the provider about the money first. Left out only for an address that nobody has seen yet. */
async function savedInstructions(i: PrivateInvoice, payer: string, opts?: Options) {
  const saved = await currentAttempt(i.id, Date.now());
  if (!saved) return undefined;
  const quote = saved.quote as { pay: Instructions; warnings: string[]; notes?: string[] } | null;
  if (opts) needPayments();
  const standing = opts && quote ? await checkMoney(saved, opts) : saved.standing;
  const answer = decide({ op: "resume", now: Date.now(), payer, attempt: quote?.pay.attempt ?? null, standing });
  if (!answer.ok) throw new QuoteError(answer.code);
  needPayments();
  const { pay: { transaction, amountIn, minAmountIn, refundFee, payBy, attempt }, warnings, notes = [] } = quote!;
  return { transaction, depositAddress: attempt.depositAddress, amountIn, minAmountIn, amountOut: attempt.amountOut, refundFee, payBy: new Date(payBy).toISOString(), warnings, notes };
}

/** Whether this client may pay this invoice now, and by which route. */
async function approve(i: PrivateInvoice, payer: string) {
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
  // Where no registry exists, a check that can't happen is the same for every business. A warning that never goes away
  // teaches people to skip warnings, so it is said once, apart from them. The decision above still counts it.
  const noRegistry = !loadDeployment("mainnet");
  const isAboutThat = (r: (typeof report.reasons)[number]) => noRegistry && r.code === "SIGNAL_UNAVAILABLE" && r.signals[0] === "shared_reports";
  const notes = report.reasons.some(isAboutThat) ? ["Shared reports don't exist on mainnet yet, so Notara can't say whether others had trouble with this business."] : [];
  const warnings = report.reasons
    .filter((r) => r.severity === "warn" && !isAboutThat(r))
    // The report's own wording quotes server addresses and raw errors.
    .map((r) => (r.code === "SIGNAL_UNAVAILABLE" ? `Notara couldn't check ${r.signals[0].replaceAll("_", " ")} for this business, so treat that as unknown.` : r.message));
  if (firstPaymentUnchecked) warnings.push("Notara can't tell whether you have paid this business before. Make sure you know them.");
  return { route, bound, warnings, notes };
}

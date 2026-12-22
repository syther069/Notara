// Dry-run NEAR Intents 1Click quotes for confidential payments. Server only. Kept apart from checkout.ts,
// which can open real deposit addresses: this module always sends `dry: true` and refuses any reply that
// carries deposit instructions. The official SDK supplies the types and the signature check. Its HTTP client
// is not used because it keeps one global token and has no timeout.
// shortcut: these checks live in TypeScript, move the route and amount rules to crates/payment-core in CP-02.

import { QuoteRequest, verifyQuoteSignature, type Quote, type QuoteResponse } from "@defuse-protocol/one-click-sdk-typescript";
import { USDC_MAINNET } from "../passport/src/assets.ts";

const API = "https://1click.chaindefuser.com/v0";
const MAX_AGE_MS = 120_000;
const MAX_SKEW_MS = 30_000;
const U128_MAX = 2n ** 128n - 1n;

const REASONS = {
  unauthorized: "The quote provider refused the credentials",
  rejected: "The quote provider refused the request",
  unavailable: "The quote provider is unavailable",
  timeout: "The quote provider did not answer in time",
  malformed: "The quote provider sent an unreadable reply",
  bad_signature: "The quote signature is not valid",
  route_mismatch: "The quote is for a different route",
  mode_mismatch: "The quote has a different confidentiality mode",
  unexpected_field: "The quote adds terms that were not requested",
  unexpected_deposit: "A dry quote returned deposit instructions",
  stale: "The quote or its deadline is out of date",
  unsafe_amount: "The quote amounts are not safe to use",
  token_mismatch: "The provider's token details do not match this route",
} as const;

/** Carries a fixed code and sentence only. Provider replies can hold account data, so they never get in here. */
export class OneClickError extends Error {
  constructor(readonly code: keyof typeof REASONS) {
    super(REASONS[code]);
  }
}
const need = (ok: unknown, code: keyof typeof REASONS) => {
  if (!ok) throw new OneClickError(code);
};

const ROUTE_FIELDS = [
  "swapType", "slippageTolerance", "originAsset", "depositType", "destinationAsset",
  "amount", "refundTo", "refundType", "recipient", "recipientType",
] as const;
/** Everything that decides where money goes. There is no `dry` field to set: every request here is dry. */
export type DryRoute = Pick<QuoteRequest, (typeof ROUTE_FIELDS)[number] | "deadline"> & Required<Pick<QuoteRequest, "confidentiality">>;

// Echoed fields that identify the caller and never change the payment.
const ECHO_INFO = new Set(["correlationId", "partnerId", "userAccountId", "sessionId", "connectedWallets", "quoteWaitingTimeMs"]);
const QUOTE_FIELDS = new Set([
  "amountIn", "amountInFormatted", "amountInUsd", "minAmountIn", "amountOut", "amountOutFormatted", "amountOutUsd", "minAmountOut",
  "timeEstimate", "refundFee", "withdrawFee",
]);
const DEPOSIT_FIELDS = ["depositAddress", "depositMemo", "chainDepositAddresses", "deadline", "timeWhenInactive"];

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
/** False for the ways the provider can say "not set", including the documented defaults. */
const isSet = (key: string, v: unknown) =>
  !(v === undefined || v === null || v === "" || v === false || (Array.isArray(v) && v.length === 0) || (key === "depositMode" && v === "SIMPLE"));

function units(v: unknown): bigint {
  need(typeof v === "string" && /^[1-9]\d{0,38}$/.test(v), "unsafe_amount");
  const n = BigInt(v as string);
  need(n <= U128_MAX, "unsafe_amount");
  return n;
}

/**
 * Accepts a reply only if 1Click signed it for exactly this route, dry, now. The signature leaves out the
 * confidentiality mode, fees and (for dry quotes) any deposit address, so those are compared here. A match
 * shows what the provider offered. It does not prove that a later payment would settle privately.
 */
export function checkDryQuote(route: DryRoute, body: unknown, opts: { now?: number; managerKey?: string } = {}): Quote {
  const now = opts.now ?? Date.now();
  need(isObject(body) && isObject(body.quoteRequest) && isObject(body.quote), "malformed");
  const reply = body as unknown as QuoteResponse;
  need(typeof reply.signature === "string" && typeof reply.timestamp === "string", "malformed");
  const echo = reply.quoteRequest as unknown as Record<string, unknown>;
  const quote = reply.quote as unknown as Record<string, unknown>;

  need(echo.dry === true && !DEPOSIT_FIELDS.some((k) => isSet(k, quote[k])), "unexpected_deposit");
  need(verifyQuoteSignature(reply, opts.managerKey), "bad_signature");
  need(ROUTE_FIELDS.every((k) => echo[k] === route[k]), "route_mismatch");
  need(echo.confidentiality === route.confidentiality, "mode_mismatch");
  const expected = new Set<string>([...ROUTE_FIELDS, "dry", "deadline", "confidentiality"]);
  need(Object.keys(echo).every((k) => expected.has(k) || ECHO_INFO.has(k) || !isSet(k, echo[k])), "unexpected_field");
  need(Object.keys(quote).every((k) => QUOTE_FIELDS.has(k) || !isSet(k, quote[k])), "unexpected_field");

  const deadline = Date.parse(route.deadline);
  need(Date.parse(String(echo.deadline)) === deadline, "route_mismatch");
  const age = now - Date.parse(reply.timestamp);
  need(deadline > now && age <= MAX_AGE_MS && age >= -MAX_SKEW_MS, "stale");

  const wanted = units(route.amount);
  const [amountIn, minIn, amountOut, minOut] = [quote.amountIn, quote.minAmountIn, quote.amountOut, quote.minAmountOut].map(units);
  need(minIn <= amountIn && minOut <= amountOut, "unsafe_amount");
  if (route.swapType === QuoteRequest.swapType.EXACT_OUTPUT) need(amountOut === wanted && minOut === wanted, "unsafe_amount");
  else if (route.swapType === QuoteRequest.swapType.EXACT_INPUT) need(amountIn === wanted, "unsafe_amount");
  else need(false, "route_mismatch");
  return reply.quote;
}

export interface CallOptions {
  /** Partner key for this call only. Never stored, so one caller's credentials cannot reach another's request. */
  partnerKey?: string;
  /** A merchant's own session token for this call only. Reads that merchant's private balance. */
  userToken?: string;
  fetch?: typeof fetch;
  timeoutMs?: number;
}

/** One request to 1Click. Throws OneClickError and never retries. */
export async function call(path: string, init: RequestInit, opts: CallOptions): Promise<unknown> {
  let res: Response;
  let text: string;
  try {
    res = await (opts.fetch ?? fetch)(API + path, {
      ...init,
      // Two different credentials in two different headers: the partner key is Notara's, Authorization is the merchant's.
      headers: {
        "content-type": "application/json",
        ...(opts.partnerKey ? { "x-api-key": opts.partnerKey } : {}),
        ...(opts.userToken ? { authorization: `Bearer ${opts.userToken}` } : {}),
      },
      redirect: "error",
      signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
    });
    text = await res.text();
  } catch (e) {
    throw new OneClickError((e as Error)?.name === "TimeoutError" ? "timeout" : "unavailable");
  }
  if (res.status === 401 || res.status === 403) throw new OneClickError("unauthorized");
  if (!res.ok) throw new OneClickError(res.status >= 400 && res.status < 500 && res.status !== 429 ? "rejected" : "unavailable");
  try {
    return JSON.parse(text);
  } catch {
    throw new OneClickError("malformed");
  }
}

/** One dry quote. A failure is final: it never retries in a different mode or falls back to a public route. */
export async function dryQuote(route: DryRoute, opts: CallOptions & { managerKey?: string } = {}): Promise<Quote> {
  if (route.confidentiality !== QuoteRequest.confidentiality.PUBLIC) need(opts.partnerKey, "unauthorized");
  units(route.amount);
  need(Date.parse(route.deadline) > Date.now(), "stale");
  const { deadline, confidentiality } = route;
  const fields = Object.fromEntries(ROUTE_FIELDS.map((k) => [k, route[k]]));
  const body = JSON.stringify({ ...fields, deadline, confidentiality, dry: true });
  return checkDryQuote(route, await call("/quote", { method: "POST", body }, opts), { managerKey: opts.managerKey });
}

const BSC_USDT_CONTRACT = "0x55d398326f99059ff775485246999027b3197955";
export const BSC_USDT = { assetId: `nep141:bnb-${BSC_USDT_CONTRACT}.omdep.near`, blockchain: "bsc", contractAddress: BSC_USDT_CONTRACT, decimals: 18, symbol: "USDT" };
export const NEAR_USDC = { assetId: `nep141:${USDC_MAINNET}`, blockchain: "near", contractAddress: USDC_MAINNET, decimals: 6, symbol: "USDC" };

/** Confirms the provider still lists both route tokens with the exact chain, contract and decimals we rely on. */
export async function checkRouteTokens(opts: CallOptions = {}): Promise<void> {
  const list = await call("/tokens", {}, opts);
  need(Array.isArray(list), "malformed");
  for (const token of [BSC_USDT, NEAR_USDC]) {
    const found = (list as unknown[]).filter((t): t is Record<string, unknown> => isObject(t) && t.assetId === token.assetId);
    need(found.length === 1 && Object.entries(token).every(([k, v]) => found[0][k] === v), "token_mismatch");
  }
}

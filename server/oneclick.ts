// NEAR Intents 1Click quotes for confidential payments. Server only. Kept apart from checkout.ts, which is for public
// payments. `dryQuote` gets a price and refuses any reply that carries deposit instructions. Only `liveQuote` opens a
// real deposit address, and only server/private-quote.ts may call it. The official SDK supplies the types and the
// signature check. Its HTTP client is not used because it keeps one global token and has no timeout.
// Which quotes are acceptable is decided in crates/payment-core.

import { QuoteRequest, verifyQuoteSignature, type GetExecutionStatusResponse, type Quote, type QuoteResponse } from "@defuse-protocol/one-click-sdk-typescript";
import { USDC_MAINNET } from "../passport/src/assets.ts";
import { decide } from "./core.ts";
import type { Standing } from "./private-store.ts";

const API = "https://1click.chaindefuser.com/v0";

const REASONS = {
  unauthorized: "The quote provider refused the credentials",
  rejected: "The quote provider refused the request",
  unavailable: "The quote provider is unavailable",
  timeout: "The quote provider did not answer in time",
  malformed: "The quote provider sent an unreadable reply",
  bad_signature: "The quote signature is not valid",
  route_not_allowed: "This payment route is not allowed",
  route_mismatch: "The quote is for a different route",
  mode_mismatch: "The quote has a different confidentiality mode",
  unexpected_field: "The quote adds terms that were not requested",
  unexpected_deposit: "A dry quote returned deposit instructions",
  stale: "The quote or its deadline is out of date",
  unsafe_amount: "The quote amounts are not safe to use",
  too_expensive: "The quote costs more than the agreed maximum",
  not_live: "The provider sent a price instead of a real quote",
  bad_deposit: "The quote has no usable deposit address",
  unexpected_memo: "The deposit address needs a memo, which a token transfer can't carry",
  too_short: "The deposit address closes too soon",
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
/** Everything that decides where money goes. There is no `dry` field to set: the function called decides that. */
export type DryRoute = Pick<QuoteRequest, (typeof ROUTE_FIELDS)[number] | "deadline"> & Required<Pick<QuoteRequest, "confidentiality">>;

/** The one payment a quote is for. Without it a quote is a price comparison and must never lead to a payment. */
export type Bound =
  | { kind: "deposit"; merchant: string; payer: string; maxInput: string }
  | { kind: "withdrawal"; merchant: string; destination: string };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

function allow(op: "route" | "quote" | "live", route: DryRoute, bound: Bound | undefined, rest: object) {
  const answer = decide({ op, purpose: bound ? "pay" : "compare", bound, route, ...rest });
  // The core also refuses values it doesn't know, such as another swap type. That is not an allowed route either.
  if (!answer.ok) throw new OneClickError(Object.hasOwn(REASONS, answer.code) ? (answer.code as keyof typeof REASONS) : "route_not_allowed");
  return answer.result;
}

/**
 * Accepts a reply only if 1Click signed it for exactly this route, dry, now. The signature leaves out the
 * confidentiality mode, fees and (for dry quotes) any deposit address, so the core compares those too. A match
 * shows what the provider offered. It does not prove that a later payment would settle privately.
 */
export function checkDryQuote(route: DryRoute, body: unknown, opts: { now?: number; managerKey?: string; bound?: Bound } = {}): Quote {
  const reply = body as QuoteResponse;
  allow("quote", route, opts.bound, { now: opts.now ?? Date.now(), signatureVerified: verifyQuoteSignature(reply, opts.managerKey), reply: body ?? null });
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
export async function dryQuote(input: DryRoute, opts: CallOptions & { managerKey?: string; bound?: Bound } = {}): Promise<Quote> {
  const { route, reply } = await ask(input, true, opts);
  return checkDryQuote(route, reply, opts);
}

/** What a client needs to pay one invoice, exactly as the core approved it, and the attempt to save for later. */
export interface Instructions {
  attempt: { depositAddress: string; depositMemo: null; merchant: string; payer: string; amountOut: string; deadline: number };
  standing: Standing;
  /** The USDT transfer the client's wallet is asked to make. */
  transaction: { from: string; to: string; value: string; data: string; chainId: string };
  amountIn: string;
  minAmountIn: string;
  refundFee: string | null;
  payBy: number;
}

/**
 * One real quote for one payment: the provider opens a deposit address for it. Money sent there moves, so save the
 * attempt before anyone sees the address. Keep the whole signed reply too: the provider asks for it in a dispute.
 */
export async function liveQuote(input: DryRoute, opts: CallOptions & { managerKey?: string; bound: Bound }): Promise<{ pay: Instructions; reply: unknown }> {
  const { route, reply } = await ask(input, false, opts);
  const signatureVerified = verifyQuoteSignature(reply as QuoteResponse, opts.managerKey);
  return { pay: allow("live", route, opts.bound, { now: Date.now(), signatureVerified, reply: reply ?? null }) as Instructions, reply };
}

/**
 * The provider's own word for where the payment to this address stands. What it means is decided in the core. Nothing
 * else in the reply is used, and a reply about another address is no answer.
 */
export async function paymentStatus(depositAddress: string, opts: CallOptions): Promise<string | undefined> {
  need(opts.partnerKey, "unauthorized");
  const reply = (await call(`/status?${new URLSearchParams({ depositAddress })}`, {}, opts)) as Partial<GetExecutionStatusResponse> | null;
  const about = reply?.quoteResponse?.quote?.depositAddress;
  need(typeof about === "string" && about.toLowerCase() === depositAddress.toLowerCase(), "malformed");
  return reply!.status;
}

async function ask(input: DryRoute, dry: boolean, opts: CallOptions & { bound?: Bound }) {
  const { deadline, confidentiality } = input;
  const route = { ...Object.fromEntries(ROUTE_FIELDS.map((k) => [k, input[k]])), deadline, confidentiality } as DryRoute;
  if (confidentiality !== QuoteRequest.confidentiality.PUBLIC) need(opts.partnerKey, "unauthorized");
  allow("route", route, opts.bound, { now: Date.now() });
  const body = JSON.stringify({ ...route, dry });
  return { route, reply: await call("/quote", { method: "POST", body }, opts) };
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

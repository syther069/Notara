// Moving a merchant's private USDC to a BSC address. This is a rehearsal: it shows real dry-run terms and a
// simulated payload, and it never submits anything. checkWithdrawalIntent is the rule the live flow must use.
// The signed text names only a one-time deposit address, not the BSC destination. The link between the two exists
// only in the provider's signed quote, so a wallet can't show it and we have to check it.
// shortcut: these rules live in TypeScript, move them to crates/payment-core in CP-02.

import { keccak_256 } from "@noble/hashes/sha3.js";
import { QuoteRequest } from "@defuse-protocol/one-click-sdk-typescript";
import { BSC_USDT, dryQuote, NEAR_USDC, OneClickError, type CallOptions } from "./oneclick.ts";
import { encodeNonce, type LoginRequest } from "./private-session.ts";

/** Where private balances live. A NEAR account keeps the same name and key here as on intents.near. */
export const PRIVATE_VERIFIER = "intents.far";
/** The bridge that mints private tokens. Published by NEAR Intents as part of every private token id. */
const MINTER = "51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe";
const PRIVATE_USDC = `imt:${MINTER}:${NEAR_USDC.assetId}`;
const QUOTE_MS = 10 * 60_000;
const SIGN_MS = 5 * 60_000;

const PROBLEMS = {
  bad_destination: "Enter a BNB Smart Chain address you control, starting with 0x",
  bad_amount: "Enter an amount in USDC, with up to 6 decimals",
  intent_mismatch: "The withdrawal to sign doesn't match what you were shown. Nothing was signed.",
} as const;
export class WithdrawalError extends Error {
  constructor(readonly code: keyof typeof PROBLEMS) {
    super(PROBLEMS[code]);
  }
}

/** The one payment a merchant agreed to, taken from a checked quote. */
export interface Payment {
  account: string;
  depositAddress: string;
  /** USDC base units */
  amount: string;
  /** ms, from the quote */
  deadline: number;
}

const has = (v: unknown, ...keys: string[]): v is Record<string, any> =>
  typeof v === "object" && v !== null && !Array.isArray(v) && Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));

/** Returns the text to sign only if it does exactly this payment and nothing else. */
export function checkWithdrawalIntent(p: Payment, intent: unknown, now = Date.now()): LoginRequest {
  const need = (ok: unknown) => {
    if (!ok) throw new WithdrawalError("intent_mismatch");
  };
  need(has(intent, "standard", "payload") && intent.standard === "nep413");
  const { callbackUrl, ...payload } = (intent as any).payload ?? {};
  need(callbackUrl === undefined || callbackUrl === null);
  need(has(payload, "message", "nonce", "recipient") && payload.recipient === PRIVATE_VERIFIER);
  const { message, nonce } = payload as unknown as LoginRequest;
  need(typeof nonce === "string" && Buffer.from(nonce, "base64").length === 32 && Buffer.from(nonce, "base64").toString("base64") === nonce);

  let m: unknown;
  try {
    m = JSON.parse(message);
  } catch {}
  // Written back it must be the same text, so no repeated key or odd spacing can mean something else to the contract.
  need(has(m, "deadline", "intents", "signer_id") && JSON.stringify(m) === message);
  const { deadline, intents, signer_id } = m as Record<string, any>;
  const until = Date.parse(deadline);
  need(signer_id === p.account && until > now && until <= p.deadline);
  need(Array.isArray(intents) && intents.length === 1 && has(intents[0], "intent", "receiver_id", "tokens"));
  const [t] = intents;
  need(t.intent === "transfer" && t.receiver_id === p.depositAddress && has(t.tokens, PRIVATE_USDC) && t.tokens[PRIVATE_USDC] === p.amount);
  return { message, nonce, recipient: PRIVATE_VERIFIER };
}

/** True for a usable EVM address. Mixed case must carry a valid EIP-55 checksum, which catches typos. */
function isDestination(v: unknown): v is string {
  if (typeof v !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(v)) return false;
  const plain = v.slice(2).toLowerCase();
  if (/^0+$/.test(plain) || `0x${plain}` === BSC_USDT.contractAddress) return false;
  if (v.slice(2) === plain) return true;
  const hash = Buffer.from(keccak_256(new TextEncoder().encode(plain))).toString("hex");
  return [...plain].every((c, i) => v[i + 2] === (parseInt(hash[i], 16) >= 8 ? c.toUpperCase() : c));
}

function usdcUnits(v: unknown): string {
  const m = typeof v === "string" && v.match(/^(\d{1,12})(?:\.(\d{1,6}))?$/);
  const units = m ? BigInt(m[1] + (m[2] ?? "").padEnd(6, "0")) : 0n;
  if (units === 0n) throw new WithdrawalError("bad_amount");
  return units.toString();
}

export interface WithdrawalPreview {
  simulated: true;
  shown: { account: string; destination: string; amount: string; expectedOut: string; minOut: string; withdrawFee: string | null; deadline: string; enough: boolean };
  request: LoginRequest;
}

/** Real terms for this withdrawal, plus a payload for trying out the wallet. `available` is the merchant's checked balance. */
export async function previewWithdrawal(
  i: { account: string; destination: unknown; amount: unknown; available: string },
  opts: CallOptions & { managerKey?: string },
): Promise<WithdrawalPreview> {
  const { account, destination } = i;
  if (!isDestination(destination)) throw new WithdrawalError("bad_destination");
  const amount = usdcUnits(i.amount);
  const deadline = new Date(Date.now() + QUOTE_MS).toISOString();
  const { swapType, depositType, refundType, recipientType, confidentiality } = QuoteRequest;
  const q = await dryQuote(
    {
      swapType: swapType.EXACT_INPUT, slippageTolerance: 100, amount, deadline, confidentiality: confidentiality.BASIC,
      originAsset: NEAR_USDC.assetId, depositType: depositType.CONFIDENTIAL_INTENTS,
      destinationAsset: BSC_USDT.assetId, recipient: destination, recipientType: recipientType.DESTINATION_CHAIN,
      refundTo: account, refundType: refundType.CONFIDENTIAL_INTENTS,
    },
    opts,
  );
  // A dry quote's signature doesn't cover the fee, so at least make sure it is an amount.
  const withdrawFee = q.withdrawFee ?? null;
  if (withdrawFee !== null && !(typeof withdrawFee === "string" && /^\d{1,39}$/.test(withdrawFee))) throw new OneClickError("unsafe_amount");

  // Shaped like the provider's payload, but it pays the signer back and carries a salt no contract uses.
  const now = Date.now();
  const message = JSON.stringify({
    deadline: new Date(now + SIGN_MS).toISOString(),
    intents: [{ intent: "transfer", receiver_id: account, tokens: { [PRIVATE_USDC]: amount } }],
    signer_id: account,
  });
  const nonce = encodeNonce("00000000", now + SIGN_MS, now).toString("base64");
  const request = checkWithdrawalIntent({ account, depositAddress: account, amount, deadline: Date.parse(deadline) }, { standard: "nep413", payload: { message, nonce, recipient: PRIVATE_VERIFIER } }, now);
  return {
    simulated: true, request,
    shown: { account, destination, amount, expectedOut: q.amountOut, minOut: q.minAmountOut, withdrawFee, deadline, enough: BigInt(i.available) >= BigInt(amount) },
  };
}

// Moving a merchant's private USDC to a BSC address. This is a rehearsal: it shows real dry-run terms and a
// simulated payload, and it never submits anything. checkWithdrawalIntent is the check the live flow must use.
// The signed text names only a one-time deposit address, not the BSC destination. The link between the two exists
// only in the provider's signed quote, so a wallet can't show it and we have to check it.
// The rules themselves are in crates/payment-core.

import { QuoteRequest } from "@defuse-protocol/one-click-sdk-typescript";
import { decide } from "./core.ts";
import { BSC_USDT, dryQuote, NEAR_USDC, type CallOptions } from "./oneclick.ts";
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

/** Returns the text to sign only if it does exactly this payment and nothing else. */
export function checkWithdrawalIntent(p: Payment, intent: unknown, now = Date.now()): LoginRequest {
  const { account, depositAddress, amount, deadline } = p;
  if (!decide({ op: "withdrawalIntent", now, payment: { account, depositAddress, amount, deadline }, intent: intent ?? null }).ok) throw new WithdrawalError("intent_mismatch");
  const { message, nonce, recipient } = (intent as { payload: LoginRequest }).payload;
  return { message, nonce, recipient };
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
  const { account } = i;
  const input = decide({ op: "withdrawalInput", destination: i.destination ?? null, amount: i.amount ?? null });
  if (!input.ok) throw new WithdrawalError(input.code === "bad_destination" ? "bad_destination" : "bad_amount");
  const destination = i.destination as string;
  const amount = input.result as string;
  const deadline = new Date(Date.now() + QUOTE_MS).toISOString();
  const { swapType, depositType, refundType, recipientType, confidentiality } = QuoteRequest;
  const q = await dryQuote(
    {
      swapType: swapType.EXACT_INPUT, slippageTolerance: 100, amount, deadline, confidentiality: confidentiality.BASIC,
      originAsset: NEAR_USDC.assetId, depositType: depositType.CONFIDENTIAL_INTENTS,
      destinationAsset: BSC_USDT.assetId, recipient: destination, recipientType: recipientType.DESTINATION_CHAIN,
      refundTo: account, refundType: refundType.CONFIDENTIAL_INTENTS,
    },
    { ...opts, bound: { kind: "withdrawal", merchant: account, destination } },
  );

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
    shown: { account, destination, amount, expectedOut: q.amountOut, minOut: q.minAmountOut, withdrawFee: q.withdrawFee ?? null, deadline, enough: BigInt(i.available) >= BigInt(amount) },
  };
}

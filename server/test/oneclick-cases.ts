// The seven feasibility groups from docs/CONFIDENTIAL_HANDOFF.md. Shared by the synthetic tests and
// scripts/check-oneclick.ts, so CI and an authorized live check assert the same thing.
import { QuoteRequest } from "@defuse-protocol/one-click-sdk-typescript";
import { BSC_USDT, NEAR_USDC, type DryRoute } from "../oneclick.ts";

const { swapType, depositType, refundType, recipientType, confidentiality } = QuoteRequest;
const { PUBLIC, BASIC, ADVANCED } = confidentiality;
const usdc = (n: number) => String(n * 1_000_000);

export interface DryCase {
  name: string;
  route: DryRoute;
  /** Sent without the partner key, for the price comparison only. */
  anonymous?: boolean;
}

export function dryCases(i: { merchant: string; payer: string; deadline: string }): DryCase[] {
  const base = {
    slippageTolerance: 100, originAsset: BSC_USDT.assetId, depositType: depositType.ORIGIN_CHAIN, destinationAsset: NEAR_USDC.assetId,
    refundTo: i.payer, refundType: refundType.ORIGIN_CHAIN, recipient: i.merchant, deadline: i.deadline,
  };
  type Mode = QuoteRequest.confidentiality;
  const input = (mode: Mode): DryRoute =>
    ({ ...base, swapType: swapType.EXACT_INPUT, amount: "10000000000000000000", recipientType: recipientType.DESTINATION_CHAIN, confidentiality: mode });
  const output = (mode: Mode, to: QuoteRequest.recipientType, n = 10): DryRoute =>
    ({ ...base, swapType: swapType.EXACT_OUTPUT, amount: usdc(n), recipientType: to, confidentiality: mode });
  const withdraw = (mode: Mode): DryRoute => ({
    ...base, swapType: swapType.EXACT_INPUT, amount: usdc(10), originAsset: NEAR_USDC.assetId, depositType: depositType.CONFIDENTIAL_INTENTS,
    destinationAsset: BSC_USDT.assetId, recipient: i.payer, recipientType: recipientType.DESTINATION_CHAIN,
    refundTo: i.merchant, refundType: refundType.CONFIDENTIAL_INTENTS, confidentiality: mode,
  });
  const modes = [BASIC, ADVANCED];
  return [
    { name: "1 public control", route: input(PUBLIC) },
    { name: "2 basic exact input", route: input(BASIC) },
    { name: "3 advanced exact input", route: input(ADVANCED) },
    ...modes.map((m) => ({ name: `4 ${m} exact output to an ordinary account`, route: output(m, recipientType.DESTINATION_CHAIN) })),
    ...modes.map((m) => ({ name: `5 ${m} merchant credit`, route: output(m, recipientType.CONFIDENTIAL_INTENTS) })),
    ...modes.map((m) => ({ name: `6 ${m} withdrawal to BSC`, route: withdraw(m) })),
    ...[1, 10, 100].flatMap((n) => [
      { name: `7 ${n} USDC public anonymous`, route: output(PUBLIC, recipientType.DESTINATION_CHAIN, n), anonymous: true },
      ...[PUBLIC, ...modes].map((m) => ({ name: `7 ${n} USDC ${m}`, route: output(m, recipientType.DESTINATION_CHAIN, n) })),
    ]),
  ];
}

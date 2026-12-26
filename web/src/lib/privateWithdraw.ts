// Signs and sends one real withdrawal with the merchant's own wallet. Rust has already checked the text. This file reads
// it a second time and compares it with what the page shows, because some wallets don't show the text they sign.
import { ApiError, post } from "./api";
import { USDC_MAINNET } from "./format";
import { toUnits } from "./invoice";

const PRIVATE_USDC = `imt:51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe:nep141:${USDC_MAINNET}`;

/** USDC amounts are in 6-decimal units, BSC USDT amounts in 18. Times are in milliseconds. */
export interface RealTerms {
  account: string;
  destination: string;
  /** An account inside private NEAR Intents, made for this withdrawal only. */
  depositAddress: string;
  amount: string;
  expectedOut: string;
  minOut: string;
  withdrawFee: string | null;
  refundFee: string | null;
  closes: number;
  signBy: number;
  knownBy: number;
}
export interface RealWithdrawal {
  id: string;
  state: "ready" | "sending" | "moving" | "done" | "refunded" | "failed" | "review" | "cancelled" | "expired" | "notSent";
  createdAt: string;
  destination: string;
  amount: string;
  /** Gone after a day, with everything else from the provider. */
  terms?: RealTerms;
  accepted?: boolean;
  paid?: { amountOut: string; tx: string };
  refunded?: string | null;
}
type Text = { message: string; nonce: string; recipient: string };
type Signature = { publicKey: string; signature: string };

const at = (step: string) => `/api/confidential/withdrawals/${step}`;
export const withdrawals = {
  /** The newest withdrawal and whether real ones are switched on. Looks up what happened if one is on its way. */
  current: (account: string) => post<{ real: boolean; withdrawal: RealWithdrawal | null }>(at("current"), { account }),
  terms: (b: { account: string; destination: string; amount: string }) => post<RealWithdrawal>(at("terms"), b),
  text: (account: string, id: string) => post<{ request: Text }>(at("text"), { account, id }),
  send: (b: { account: string; id: string } & Signature) => post<RealWithdrawal>(at("send"), b),
  cancel: (account: string, id: string) => post<RealWithdrawal>(at("cancel"), { account, id }),
};

/** It may be on its way. Never send again because of this one. */
export class MaybeSent extends Error {}

const names = (o: unknown) => Object.keys(o as object).sort().join();

/** Throws unless the text is one transfer of this amount to this one-time address, by this account, in time. */
export function assertWithdrawal(account: string, w: RealWithdrawal, r: Text, now = Date.now()) {
  const ok = () => {
    const t = w.terms;
    const m = JSON.parse(r.message);
    // Writing it out again drops repeated names, so a text that hides something comes out different.
    if (!t || JSON.stringify(m) !== r.message || names(m) !== "deadline,intents,signer_id" || m.intents.length !== 1) return false;
    const [pay] = m.intents;
    const until = Date.parse(m.deadline);
    return t.account === account && t.destination === w.destination && t.amount === w.amount
      && m.signer_id === account && until > now && until <= t.closes
      && names(pay) === "intent,receiver_id,tokens" && pay.intent === "transfer" && pay.receiver_id === t.depositAddress
      && names(pay.tokens) === PRIVATE_USDC && pay.tokens[PRIVATE_USDC] === t.amount
      && r.recipient === "intents.far" && /^[A-Za-z\d+/]{43}=$/.test(r.nonce);
  };
  let good = false;
  try {
    good = ok();
  } catch {
    // Stays false.
  }
  if (!good) throw new Error("The text to sign doesn't match the withdrawal on this page. Nothing was signed");
}

/** Gets real terms, and refuses them if they aren't for exactly what was typed. */
export async function startWithdrawal(account: string, typed: { destination: string; amount: string }, terms = withdrawals.terms): Promise<RealWithdrawal> {
  const w = await terms({ account, ...typed });
  if (w.destination !== typed.destination || w.amount !== toUnits(typed.amount, 6)?.toString()) throw new Error("The terms don't match what you entered. Nothing was signed. Cancel them and tell Notara");
  return w;
}

/** Withdrawals this tab is signing right now. */
const busy = new Set<string>();

/**
 * Asks the wallet for one signature and hands it over once. Nothing here retries. The server sends at most once, however
 * often it is asked, so after an error the page only has to look up what happened.
 */
export async function signAndSend(account: string, w: RealWithdrawal, use: {
  sign: (request: (signer: string) => Promise<Text>) => Promise<Signature>;
  onText: (message: string) => void;
  text?: (account: string, id: string) => Promise<{ request: Text }>;
  send?: (b: { account: string; id: string } & Signature) => Promise<RealWithdrawal>;
}): Promise<RealWithdrawal> {
  if (busy.has(w.id)) throw new Error("Your wallet is already asked about this withdrawal");
  busy.add(w.id);
  try {
    const { publicKey, signature } = await use.sign(async (signer) => {
      if (signer !== account) throw new Error(`Your wallet is now on ${signer}, not ${account}. Nothing was signed`);
      const { request } = await (use.text ?? withdrawals.text)(account, w.id);
      assertWithdrawal(account, w, request);
      use.onText(request.message);
      return request;
    });
    return await (use.send ?? withdrawals.send)({ account, id: w.id, publicKey, signature }).catch((e) => {
      // Only a refusal that names its reason comes from before the sending. Anything else could be a lost answer.
      throw e instanceof ApiError && e.code ? e : new MaybeSent();
    });
  } finally {
    busy.delete(w.id);
  }
}

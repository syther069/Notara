// The made-up facts behind /private-demo, the simulation without money. Nothing here talks to a wallet or a server.
// privateDemo.test.ts checks that, and that the sentences in SCREEN are still the ones on the real screens.
import type { PrivateInvoice } from "./api";
import type { SharedOrigin } from "./privateOrigin";
import type { SharedReceipt } from "./privateReceipt";

/** Made-up people. No real account or address. */
export const WHO = {
  agency: "studio.example.near",
  client: "0x1111111111111111111111111111111111111111",
  /** The one-time address NEAR Intents would give for this payment. */
  oneTime: "0x2222222222222222222222222222222222222222",
};

/** An example price, 1.13% over the invoice, like the practice quotes of 24 December 2026. after-pilot */
export const PAYMENT = { send: "121.36", least: "120.16", receive: "120", refundFee: "0.01" };

export const inUnits = (decimal: string, places: number) => {
  const [whole, part = ""] = decimal.split(".");
  return BigInt(whole + part.padEnd(places, "0"));
};
export const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

const DAY = 86_400_000;
/** Dates count from now, so the invoice never shows as expired. */
export const demoInvoice = (state: PrivateInvoice["state"], now = Date.now()): PrivateInvoice => ({
  id: "cp_simulation",
  role: "payer",
  createdAt: new Date(now - DAY).toISOString(),
  state,
  terms: {
    merchant: WHO.agency,
    payer: WHO.client,
    amount: String(inUnits(PAYMENT.receive, 6)),
    description: "Website redesign, second half",
    dueDate: new Date(now + 7 * DAY).toISOString().slice(0, 10),
    expires: new Date(now + 37 * DAY).toISOString(),
  },
});

export const ACCOUNTANT = { name: "Priya Shah, accountant", code: "042 917" };
/** What the agency chose to show its accountant: the amount, the day and what it was for. */
export const demoReceipt = (now = Date.now()): SharedReceipt => ({
  person: ACCOUNTANT.name,
  until: new Date(now + 14 * DAY).toISOString(),
  receipt: { amount: PAYMENT.receive, asset: "USDC", description: demoInvoice("settled", now).terms.description, paidAt: new Date(now).toISOString().slice(0, 10) },
});

export const REVIEWER = { name: "Sam Okafor, at the agency's exchange", code: "718 305" };
/** What the agency took out later. Less than the invoice, because the same amount would make the two easy to match. */
export const CASH_OUT = { taken: "100", arrived: "98.9" };
const made = (digit: string, length: number) => `0x${digit.repeat(length)}`;
/** The report on that withdrawal. privateDemoReport.test.ts checks that the real rules make exactly this of the same facts. */
export const demoReport = (now = Date.now()): SharedOrigin => {
  const { terms, id } = demoInvoice("settled", now);
  const { merchant, payer, amount, description, dueDate } = terms;
  const [paid, out, landed] = [now - 3 * 3_600_000, now - 3_600_000, now - 3_300_000].map((t) => new Date(t).toISOString());
  const text = `Statement about a private Notara invoice

This is my wallet, and I pay or have paid this invoice with it:
${payer}

Business: ${merchant}
Amount: ${PAYMENT.receive} USDC
For: ${description}
Due: ${dueDate}
Invoice: ${id}

The business may show this statement, my wallet and my payment to someone who has to check where its money came from.

This signature can't move money.

Site: https://notara.example
Chain ID: 56
Version: 1
Number: ${"5".repeat(32)}
Time: ${paid}`;
  return {
    person: REVIEWER.name,
    name: "Studio Example",
    until: new Date(now + 14 * DAY).toISOString(),
    origin: {
      withdrawn: String(inUnits(CASH_OUT.taken, 6)),
      madeOn: out.slice(0, 10),
      payout: { checkedOnChain: { destination: made("3", 40), received: String(inUnits(CASH_OUT.arrived, 18)), tx: made("4", 64), at: landed } },
      invoices: [{
        used: String(inUnits(CASH_OUT.taken, 6)),
        signedByBusiness: { account: merchant, invoice: id, description, amount },
        checkedByNotara: { paidOn: paid.slice(0, 10) },
        client: { signedByClient: { wallet: payer, text, signature: made("6", 130) }, checkedOnChain: { depositTx: made("7", 64) } },
      }],
      explained: String(inUnits(CASH_OUT.taken, 6)),
      unexplained: "0",
    },
  };
};

/** Copied word for word from the real private screens. */
export const SCREEN = {
  locked: "Only the BNB Smart Chain wallet it was made for can open it. You'll sign a short message, which is free and can't move money.",
  open: "Open with my wallet",
  wrongWallet: "This wallet can't open this link. Switch to the wallet you gave the sender, or ask them to check the link.",
  public: "Your payment is public on BNB Smart Chain: your wallet, the amount, the time and the one-time address. NEAR Intents carries it out and sees you, the business and the amount.",
  compare: "Someone who compares amounts and times may still connect you.",
  pay: "Pay with my wallet",
  sent: "Your wallet sent the payment",
  sentMore: 'Don\'t send it again. This page checks every few seconds and shows "Paid" once the payment is confirmed. That can take a few minutes.',
  paid: "This invoice is paid",
  paidMore: "arrived in the business's private balance. There's nothing left to do.",
  signIn: "Sign in with wallet",
  balance: "This is only the private USDC you hold on NEAR Intents.",
  receiptCode: "Someone wants to show you a receipt for one payment. Type the six-digit code they gave you. You don't need a wallet or an account.",
  receiptOpen: "Open the receipt",
  reportCode: "A business wants to show you where one of its withdrawals came from. Type the six-digit code they gave you. You don't need a wallet or an account.",
  reportOpen: "Open the report",
};

interface Seen {
  seen: boolean;
  text: string;
}
const wallet: Seen = { seen: true, text: `${shortAddress(WHO.client)}, on BNB Smart Chain` };
const amount: Seen = { seen: true, text: `${PAYMENT.send} USDT to a one-time address, with the time` };

/**
 * What someone who only watches can find out about the same payment, made both ways. The private side is what we expect.
 * It isn't proven with a real payment yet. after-pilot
 */
export const BYSTANDER: { question: string; ordinary: Seen; private: Seen }[] = [
  { question: "Which wallet paid?", ordinary: wallet, private: wallet },
  { question: "How much, and when?", ordinary: amount, private: amount },
  {
    question: "Which business was paid?",
    ordinary: { seen: true, text: `${WHO.agency} receives ${PAYMENT.receive} USDC in its public NEAR account` },
    private: { seen: false, text: "The money goes into a private balance" },
  },
  {
    question: "What was it for?",
    ordinary: { seen: true, text: `"${demoInvoice("unpaid").terms.description}", for anyone who has the link` },
    private: { seen: false, text: "The link stays locked" },
  },
  {
    question: "Where does it go next?",
    ordinary: { seen: true, text: "Every transfer from its account" },
    private: { seen: true, text: "A withdrawal to BNB Smart Chain shows its address, amount and time" },
  },
];

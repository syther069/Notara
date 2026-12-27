// Where a withdrawal came from: the business explains it to one person, and the client says whether they may be shown.
// Every rule is on the server.
import { post } from "./api";
import type { ReceiptLink } from "./privateReceipt";

/** Whether the payout was found on BNB Smart Chain. */
export type Seen = "notYet" | "confirmed" | "wrong";
/** USDC amounts are in 6-decimal units, USDT amounts in 18. */
export interface FinishedWithdrawal {
  id: string;
  made: string;
  destination: string;
  amount: string;
  received: string;
  tx: string;
  seen: Seen;
  /** How many invoices explain it, and how much USDC they don't cover. */
  invoices: number;
  unexplained: string;
}
export interface OriginInvoice {
  id: string;
  description: string;
  amount: string;
  /** What no other withdrawal has used yet. */
  left: string;
  paidAt: string;
  /** The client agreed to be shown. */
  client: boolean;
}

interface Payout { destination: string; received: string; tx: string }
/** What the person behind a link sees. Each fact is under the one who vouches for it. */
export interface SharedOrigin {
  person: string;
  /** The business name as they typed it. */
  name: string;
  until: string;
  origin: {
    withdrawn: string;
    madeOn: string;
    payout: { checkedOnChain: Payout & { at: string } } | { onlyReported: Payout & { seen: Exclude<Seen, "confirmed"> } };
    invoices: {
      used: string;
      signedByBusiness: { account: string; invoice: string; description: string; amount: string };
      checkedByNotara: { paidOn: string };
      /** Nothing if the client didn't agree to be shown. */
      client: { signedByClient: { wallet: string; text: string; signature: string }; checkedOnChain: { depositTx: string } } | null;
    }[];
    explained: string;
    unexplained: string;
  };
}
export interface OriginChoice {
  account: string;
  id: string;
  /** Added to the ones that already explain it. */
  invoices: string[];
  person: string;
  name: string;
  until: string;
}
export type OriginLink = Omit<ReceiptLink, "invoice" | "description"> & { withdrawal: string };

const at = "/api/confidential/origins";
export const origins = {
  withdrawals: (account: string) => post<{ withdrawals: FinishedWithdrawal[] }>(`${at}/withdrawals`, { account }),
  invoices: (account: string, id: string) => post<{ invoices: OriginInvoice[] }>(`${at}/invoices`, { account, id }),
  /** Exactly what the other person would see. Saves nothing. `look` names this very preview. */
  preview: (choice: OriginChoice) => post<{ shown: SharedOrigin; look: string }>(`${at}/preview`, choice),
  /** Only for the preview that was just looked at. The link and its code can't be shown again. */
  share: (choice: OriginChoice & { look: string }) => post<{ link: string; code: string; shown: SharedOrigin }>(`${at}/share`, choice),
  links: (account: string) => post<{ links: OriginLink[] }>(`${at}/links`, { account }),
  end: (account: string, link: string) => post<object>(`${at}/end`, { account, link }),
  /** For the person it was shown to. The code is needed once per link. */
  open: (link: string, code?: string) => post<SharedOrigin>(`${at}/shared`, { link, code }),
};

/** The client's side. `agreed` is null while they haven't answered. */
export const statements = {
  read: (address: string, id: string) => post<{ agreed: boolean | null }>(`${at}/statement`, { address, id }),
  /** The text to sign. `asked` goes back with the signature. */
  ask: (address: string, id: string) => post<{ text: string; asked: string }>(`${at}/ask`, { address, id }),
  sign: (b: { address: string; id: string; asked: string; signature: string }) => post<{ agreed: true }>(`${at}/sign`, b),
  decline: (address: string, id: string) => post<{ agreed: false }>(`${at}/decline`, { address, id }),
};

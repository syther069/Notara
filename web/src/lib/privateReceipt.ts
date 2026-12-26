// Receipts for paid private invoices, and the links that show one receipt to one person. Every rule is on the server.
import { post } from "./api";

/** The fields a merchant may show someone else. */
export type ShareableField = "invoiceId" | "merchantName" | "description" | "amount" | "asset" | "paidAt";
/** Amounts are decimals, such as "12.5". The server leaves out what this viewer may not see. */
export type Receipt = Partial<Record<ShareableField | "merchantAccount" | "payerAddress" | "depositTx" | "merchantBalance", string>>;

/** What the person behind a link sees. `paidAt` is only a day here. */
export interface SharedReceipt {
  person: string;
  until: string;
  receipt: Receipt;
}
export interface ReceiptChoice {
  account: string;
  id: string;
  person: string;
  fields: ShareableField[];
  name?: string;
  until: string;
}
export interface ReceiptLink {
  id: string;
  invoice: string;
  description: string;
  person: string;
  until: string;
  openedAt: string | null;
  wrongCodes: number;
}

const at = "/api/confidential/receipts";
export const receipts = {
  forMerchant: (account: string, id: string) => post<{ receipt: Receipt }>(`${at}/read`, { account, id }),
  forClient: (address: string, id: string) => post<{ receipt: Receipt }>(`${at}/read`, { address, id }),
  /** Exactly what the other person would see. Saves nothing. */
  preview: (choice: ReceiptChoice) => post<SharedReceipt>(`${at}/preview`, choice),
  /** The link's secret and its code. The server can't show either of them again. */
  share: (choice: ReceiptChoice) => post<{ link: string; code: string }>(`${at}/share`, choice),
  links: (account: string) => post<{ links: ReceiptLink[] }>(`${at}/links`, { account }),
  end: (account: string, link: string) => post<object>(`${at}/end`, { account, link }),
  /** For the person it was shown to. The code is needed once per link. */
  open: (link: string, code?: string) => post<SharedReceipt>(`${at}/shared`, { link, code }),
};

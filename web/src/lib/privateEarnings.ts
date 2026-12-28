// "I was paid at least this much between these two days", shown to one person. Worked out on the server.
import { post } from "./api";
import type { ReceiptLink } from "./privateReceipt";

/** Days are like "2026-12-24", in UTC. The amount is USDC in 6-decimal units. */
export interface Proof { from: string; to: string; atLeast: string; enough: boolean }
export interface SharedEarnings {
  person: string;
  /** The business name as they typed it. */
  name: string;
  until: string;
  proof: Proof;
  madeOn: string;
}
export interface EarningsChoice { account: string; person: string; name: string; from: string; to: string; atLeast: string; until: string }
export type EarningsLink = Omit<ReceiptLink, "invoice" | "description"> & { proof: Proof };

const at = "/api/confidential/earnings";
export const earnings = {
  /** Exactly what the other person would see. Saves nothing. `look` names this very preview. */
  preview: (choice: EarningsChoice) => post<{ shown: SharedEarnings; look: string }>(`${at}/preview`, choice),
  /** Only for the preview that was just looked at. The link and its code can't be shown again. */
  share: (choice: EarningsChoice & { look: string }) => post<{ link: string; code: string; shown: SharedEarnings }>(`${at}/share`, choice),
  links: (account: string) => post<{ links: EarningsLink[] }>(`${at}/links`, { account }),
  end: (account: string, link: string) => post<object>(`${at}/end`, { account, link }),
  /** For the person it was shown to. The code is needed once per link. */
  open: (link: string, code?: string) => post<SharedEarnings>(`${at}/shared`, { link, code }),
};

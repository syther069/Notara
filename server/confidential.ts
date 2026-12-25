import { coreReady } from "./core.ts";

/** Server capability only. Handlers must still authenticate the actor and check payment policy.
 * "deposit" allows a price. "pay" allows a real deposit address, so it needs a second switch. Recheck it right
 * before showing one.
 * Off without a working payment core. Only checked when switched on, so standard links never depend on it.
 * Use the deposit pause during incidents so existing payments can still be reconciled. */
type Action = "read" | "reconcile" | "withdraw" | "deposit" | "pay";

export function confidentialAccess(action: Action, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NOTARA_CONFIDENTIAL !== "1" || !coreReady()) return false;
  switch (action) {
    case "deposit":
      return env.NOTARA_PAUSE_DEPOSITS === "0";
    case "pay":
      return env.NOTARA_PAUSE_DEPOSITS === "0" && env.NOTARA_REAL_PAYMENTS === "1";
    case "read":
    case "reconcile":
    case "withdraw":
      return true;
    default:
      return false;
  }
}

/** An answer other than 200. The message is shown to people, so it never holds private data. */
export class PrivateError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

/** What a group of private routes may use of the request. Everything else about it stays in index.ts. */
export interface PrivateAsk {
  /** The signed-in merchant. Fails with 401 for anyone else. */
  merchant(): Promise<string>;
  /** The signed-in client and the one invoice they signed in for. Fails with 401 for anyone else. */
  client(): Promise<{ address: string; invoice: string }>;
  /** The signed-in merchant's private USDC. */
  balance(): Promise<{ account: string; available: string }>;
  /** Counts this request, and fails with 429 when there were too many. */
  limit(action: "signIn" | "quote" | "withdrawalPreview", account?: string): Promise<void>;
  cookie(name: string): string | undefined;
  setCookie(name: string, value: string, maxAge: number): void;
  /** Such as "https://notara.example". */
  origin: string;
  partnerKey: string | undefined;
}

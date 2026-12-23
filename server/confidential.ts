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

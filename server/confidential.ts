/** Server capability only. Handlers must still authenticate the actor and check payment policy.
 * At CP-00 there are no live confidential routes. Recheck before issuing deposit instructions.
 * Use the deposit pause during incidents so existing payments can still be reconciled. */
type Action = "read" | "reconcile" | "withdraw" | "deposit";

export function confidentialAccess(action: Action, env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.NOTARA_CONFIDENTIAL !== "1") return false;
  switch (action) {
    case "deposit":
      return env.NOTARA_PAUSE_DEPOSITS === "0";
    case "read":
    case "reconcile":
    case "withdraw":
      return true;
    default:
      return false;
  }
}

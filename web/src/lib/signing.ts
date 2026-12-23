// Checks a NEAR Intents text before the wallet opens. Some wallets don't show the text they sign, so the page
// can't leave this to the person approving. Pure, so it can be tested.

/** Throws unless the text is an empty sign-in, or a practice transfer from this account back to itself. */
export function assertHarmless(kind: "sign-in" | "withdrawal-test", account: string, r: { message: string; recipient: string }) {
  let m: any;
  try {
    m = JSON.parse(r.message);
  } catch {
    // Stays undefined, which the comparison below refuses.
  }
  const signIn = kind === "sign-in";
  const intents = signIn ? [] : [{ intent: "transfer", receiver_id: account, tokens: m?.intents?.[0]?.tokens }];
  // Rebuilt and compared as text, so extra fields and repeated names can't hide anything.
  const same = typeof m?.deadline === "string" && r.message === JSON.stringify({ deadline: m.deadline, intents, signer_id: account });
  if (!same || r.recipient !== (signIn ? "intents.near" : "intents.far"))
    throw new Error("The message to sign isn't the harmless one this page promised. Nothing was signed");
}

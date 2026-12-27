// Proof of earnings, under /api/confidential/earnings: "I was paid at least this much between these two days", for one
// person the merchant names, such as a landlord. No clients and no single amounts. The answer is worked out in Rust
// (origin.rs) from the merchant's settled invoices when the link is made, and kept with the link. Later it couldn't be
// worked out again, because a paid invoice is deleted after a year.

import { PrivateError, type PrivateAsk } from "./confidential.ts";
import { decide } from "./core.ts";
import { line, PREVIEW, privateLinks, refuseLink, type LinkState } from "./private-link.ts";
import { paidInvoices } from "./private-origin.ts";
import { iso, newId, ref } from "./private-store.ts";

interface Proof { from: string; to: string; atLeast: string; enough: boolean }
interface Shown { person: string; name: string; proof: Proof; madeOn: string }
/** A proof is about no other record, so its id is only a random one. */
const links = privateLinks<Shown>("earnings", "private_earnings_links", { column: "proof_id", type: "text not null" });

const PROBLEMS: Record<string, string> = {
  bad_dates: "Pick a first and a last day within the past year, the last one today at the latest",
  bad_amount: "Enter an amount in USDC, like 5000",
};

/** Exactly what the person behind a link sees. The merchant's preview is made here too, so the two can't differ. */
function view({ person, name, proof, madeOn }: Shown, until: number, link: LinkState, now: number) {
  return decide({ op: "linkOpen", now, link: { ...link, expiresAt: until } }).ok ? { person, name, until: iso(until), proof, madeOn } : undefined;
}

/** Works it out and shows it as the other person will see it. Saves nothing. */
async function show(merchant: string, b: any, now: number) {
  const end = decide({ op: "linkEnd", now, until: b.until ?? null });
  if (!end.ok) return refuseLink(end.code, "");
  const until = end.result as number;
  const who = { person: line(b.person, "bad_person"), name: line(b.name, "bad_name") };
  const payments = (await paidInvoices(merchant)).map((i) => i.payment);
  const answer = decide({ op: "earnings", now, merchant, from: b.from ?? null, to: b.to ?? null, atLeast: b.atLeast ?? null, payments });
  if (!answer.ok) throw new PrivateError(400, answer.code, PROBLEMS[answer.code] ?? "Something in this proof can't be used");
  const shown: Shown = { ...who, proof: answer.result as Proof, madeOn: iso(now).slice(0, 10) };
  const seen = view(shown, until, PREVIEW, now);
  return { shown, until, seen, look: ref("earnings look", JSON.stringify(seen)) };
}

/** Answers one request. Undefined means "not found". */
export async function privateEarnings(step: string, b: any, ask: PrivateAsk): Promise<object | undefined> {
  const now = Date.now();
  if (step === "/shared") return links.open(b, ask, now, async (s, _, until, state) => view(s, until, state, now));
  const merchant = await ask.merchant();
  if (step === "/links") return { links: (await links.list(merchant, now)).map(({ link, shown: { proof } }) => ({ ...link, proof })) };
  if (step === "/end") {
    await links.end(merchant, b.link, now);
    return {};
  }
  if (step !== "/preview" && step !== "/share") return undefined;
  const { shown, until, seen, look } = await show(merchant, b, now);
  if (step === "/preview") return { shown: seen, look };
  if (look !== b.look) throw new PrivateError(409, "changed", "Something changed since you looked. Look at it again, then make the link");
  return { ...(await links.make(newId(""), merchant, until, shown)), shown: seen };
}

/** Removes links that are over or were ended. Called by the cleanup job. */
export const expireEarnings = (now = Date.now()): Promise<void> => links.expire(now);

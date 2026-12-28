// Practice only: marks your newest unpaid private invoice as paid and adds a finished withdrawal of the same amount, so
// receipts, the report about a withdrawal and the proof of earnings can be tried without money. No payment happens and
// nothing is asked of NEAR Intents. It works only on the practice database, so a made-up payment never gets among real ones.
// Usage: npm run practice:paid
import { randomBytes } from "node:crypto";
import { basename, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { rows } from "../server/db.ts";
import type { PrivateTerms } from "../server/private-invoice.ts";
import { recordPayout } from "../server/private-origin.ts";
import { newId, open, openAttempt, saveStanding, type Standing } from "../server/private-store.ts";

const tx = () => `0x${randomBytes(32).toString("hex")}`;

/** Returns what the invoice was for, or undefined if there is none to mark. */
export async function practisePaid(now = Date.now()): Promise<string | undefined> {
  if (process.env.DATABASE_URL || basename(process.env.NOTARA_DATA_DIR ?? "") !== "practice") throw new Error("This works only on the practice database");
  const [i] = await rows(
    `select * from private_invoices i where not exists (select 1 from private_attempts a where a.invoice_id = i.id and a.state not in ('refunded', 'failed'))
     order by created_at desc limit 1`, []);
  if (!i) return undefined;
  const t = open(["invoice", i.id, i.merchant, i.payer], i.sealed) as PrivateTerms;
  const settledBy = tx(), paidAt = now - 1000;
  const standing: Standing = { state: "awaiting", lastAt: 0, depositSeen: false, settledBy: null };
  const attempt = await openAttempt({ invoiceId: i.id, depositAddress: tx(), quote: {}, standing, quoteUntil: now });
  if (!attempt || (await saveStanding(attempt, 0, { state: "settled", lastAt: paidAt, depositSeen: true, settledBy }, paidAt)) !== "saved") throw new Error("Couldn't mark it. Try again");
  await recordPayout({ id: newId("wd_"), createdAt: new Date(now).toISOString(), merchant: t.merchant, state: "done", destination: t.payer, amount: t.amount, paid: { amountOut: `${t.amount}000000000000`, tx: tx() } });
  return t.description;
}

if (import.meta.url === pathToFileURL(resolve(process.argv[1] ?? "")).href) {
  const what = await practisePaid();
  console.log(what === undefined ? "There is no unpaid private invoice. Make one on the page first, then run this again." : `Practice: "${what}" now shows as paid, with a finished withdrawal of the same amount. Reload the page. No money moved.`);
}

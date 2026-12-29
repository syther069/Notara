// The simulation shows a report on a withdrawal. The real rules have to make exactly that report of the same facts.
import assert from "node:assert/strict";
import { test } from "node:test";
import { demoInvoice, demoReport } from "./privateDemo.ts";
import { decide } from "../../../server/core.ts";

test("the simulation's report is what the rules make of the same facts", () => {
  const now = Date.parse("2026-12-29T00:30:00.000Z"); // just after midnight, so the days differ
  const { terms: t, id } = demoInvoice("settled", now), { origin: o, until } = demoReport(now);
  assert.ok("checkedOnChain" in o.payout);
  const [i] = o.invoices, { text, signature } = i.client!.signedByClient, { at, ...payout } = o.payout.checkedOnChain;
  const line = (name: string) => text.match(new RegExp(`^${name}: (.*)$`, "m"))![1];
  const answer = decide({
    op: "originPack", now, link: { expiresAt: Date.parse(until), revoked: false, browser: "same", code: false, tries: 1 },
    payout: { withdrawal: { merchant: t.merchant, state: "done", amount: o.withdrawn, made: new Date(now - 3_600_000).toISOString() }, ...payout, seen: "confirmed", at },
    parts: [{
      used: i.used, payment: { merchant: t.merchant, settled: true, signed: true, amount: t.amount, paidAt: new Date(now - 3 * 3_600_000).toISOString() },
      invoice: id, description: t.description, dueDate: t.dueDate, payer: t.payer, depositTx: i.client!.checkedOnChain.depositTx, showClient: true,
      client: { site: line("Site"), nonce: line("Number"), asked: line("Time"), signature, signer: t.payer },
    }],
  });
  assert.deepEqual(answer, { ok: true, result: o });
});

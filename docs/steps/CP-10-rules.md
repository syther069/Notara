# CP-10 · Rules: findings 1 to 7

Branch `claude/private-rules-e21e59`, from `746faba`. Built on 27 December 2026 with stand-ins only. **No real payment, signature, deployment or call to NEAR Intents, NEAR or BNB Smart Chain was made.** It fixes findings 1 to 7 of [the audit](CP-10-private-audit.md).

## Built

| # | What happens now | Where |
|---|---|---|
| 1 | `NOTARA_HOLD_VERDICT=1` holds the verdict. A payment is followed and locked, but nothing NEAR Intents says makes it paid, "Needs a look", refunded or failed. Taking the switch out lets the next look decide as usual | `evidence.rs`, `settlement.rs`, `private-settle.ts`, `check-payment.ts` |
| 2 | A business can cancel its own invoice while no payment is open, paid or in review. The client reads that it was cancelled and gets no price and no address | `settlement.rs` (`cancel`), `payable.rs`, `private-store.ts`, `CancelInvoice.tsx` |
| 3 | Every part of the hourly job runs, whatever happens to the others. The log and `GET /api/jobs/expire` name the parts that failed, and the run counts as failed | `private-job.ts`, `vercel-job.ts` |
| 4 | A server that isn't on Vercel runs the job at the start and every hour. Two runs in one process are never at the same time | `private-job.ts`, `index.ts` |
| 5 | If the first BNB Smart Chain address doesn't answer, or answers with an error, a second one is asked | `private-settle.ts` |
| 6 | "Shared reports don't exist on mainnet yet" is one plain note under the price. A registry that exists but doesn't answer is still a warning | `private-quote.ts`, `PrivatePay.tsx` |
| 7 | Rust decides what a business may enter, the text it signs, how long an invoice can be paid and is kept, where it stands and what is shown of it | `invoice.rs`, `settlement.rs`, `units.rs` |

New operations in the core: `cancel`, `invoiceText`, `invoiceView`, `invoiceState` and `keepPaid`. `invoice` now answers with the whole terms, not only the amount. New route: `POST /api/confidential/invoices/cancel`. New column: `cancelled_at` in `private_attempts`. No dependency was added, and no contract, `privatePay.ts` or passport file was changed.

To add a part to the job, add one line to `PARTS` in `server/private-job.ts`: its name and its function. The function should throw when it fails.

## Decisions

- **The hold saves a payment as "unclear".** That state means "a later clear answer can still settle it", so nothing new was needed. Money that was seen can't be paid a second time. A payment nobody sent stays open.
- **The hold also covers a business ending a payment.** While it is on, "it went back" isn't accepted on NEAR Intents' word. Once the provider's details are gone, the business still decides alone, as before.
- **`check-payment.ts` ignores the hold.** It shows what the verdict would be, and says that the server holds it.
- **A cancel takes the place of an open payment.** An invoice has one place for an open or paid payment, kept by a unique index. A cancel is saved in that same place. So the database lets exactly one of a cancel and a payment win, on SQLite and on Postgres. A mark on the invoice itself would not do: on Postgres, each of the two could miss what the other is just writing.
- **An older version of the server reads a cancelled invoice as "closed".** It can't be paid there either.
- **A payment that ended doesn't stop a cancel**, for example one that was returned.
- **A transaction's receipt and block come from one address.** If the block can't be read, both are read again from the second. "I don't know this transaction" counts as an answer, so it doesn't lead to a second question.
- **The second address is `bsc-dataseed-public.bnbchain.org`**, from [BNB Chain's own list](https://docs.bnbchain.org/bnb-smart-chain/developers/json_rpc/json-rpc-endpoint/).
- **The risk decision is the same.** Only where the words are shown changed. The passport files were not touched.
- **The text of version 1 can't change.** 148 cases were answered by the TypeScript rules before anything was moved, and they are now shared vectors: accents, emoji, other scripts, hidden characters, amounts, due dates and the exact 200th letter. Text length is counted in UTF-16 units, as before. Spaces at the ends are removed as JavaScript does it, which isn't Rust's own way.
- **One difference.** Half an emoji in a description is now refused at once. Before, the wallet was asked to sign it, and the signature then never passed. So no saved invoice has one.

**Left in TypeScript, on purpose.**

- The 22 hours that provider details are kept. The storage enforces it in its own queries, the withdrawals file uses it too, and that file belongs to another session.
- The ten minutes a fresh signature counts, and the 90 days of a withdrawal test. They belong to checking signatures, which stays in TypeScript.
- Which unfinished states keep an invoice from being deleted. That is one condition inside one database statement, so splitting it would open a gap between the decision and the deletion.
- The due date rule for ordinary links, which are not part of private payments.

## Evidence

EVIDENCE

## Not proven

- Nothing here has met the real NEAR Intents, a real wallet or a real BNB Smart Chain address. The second address was never called, only read in BNB Chain's documents.
- A cancel and a payment at the same moment were tried on SQLite and on in-memory Postgres, which runs one statement at a time. Not on a Postgres server with several connections, and not on Neon. The rule is the unique index that already keeps two payments apart, and that one was tried with 20 connections in CP-03.1.
- The scheduled job was not run on Vercel. The packaged job was run on this computer.
- A computer that sleeps doesn't run the job. It runs again when the timer continues, or when the server starts.

## Needs from the integrator

- `web/src/docs/pages/private.tsx` and `README.md` said that an invoice can't be cancelled. One sentence in each was corrected here.
- `expireWithdrawals` looks at withdrawals without reporting that a look failed. If the paper trail session wants the job to say so, that function has to throw.
- The design session restyles `PrivateInvoices.tsx` and `PrivatePay.tsx`. This branch adds one status, one button and its own file `CancelInvoice.tsx` there, and one status, one error code and the note in `PrivatePay.tsx`. `state` can now be `"cancelled"`.
- `graphify-out` is local and was not committed.

## Next

1. The owner's go-ahead for the first real payment, in the [safe order](../CONFIDENTIAL_HANDOFF.md#cp-051--showing-paid).
2. Take `NOTARA_HOLD_VERDICT` out again after it. Left on, no payment is ever finished.

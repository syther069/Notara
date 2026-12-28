# CP-09 · Paper trail

Built on its own branch, from `ab1406e`. Built on 27 December 2026 with stand-ins only. No real payment, withdrawal or signature was made, and nothing was pushed. The idea and its limits are in [the upgrade plan](../CONFIDENTIAL_UPGRADES.md).

## Built

When an exchange or a bank asks where a withdrawal came from, the business shows one named person the payout, the paid invoices behind it, the signatures, the client's payment and what Notara checked. Nobody else sees anything.

| Step | What happens | Where |
|---|---|---|
| The client's say | On the invoice page, apart from paying, the client reads a text and signs it with the invoice's own wallet, or says no. They can change it at any time. | `ClientStatement.tsx`, `statement` and `statementAnswer` in Rust |
| Finished withdrawals | Every withdrawal that was paid out is listed, with what BNB Smart Chain says about it: found, not yet, or something else. | `FinishedWithdrawals.tsx`, `payoutSeen` in Rust |
| Picking invoices | The business picks from its paid invoices. Rust decides how much of each explains the withdrawal, oldest payment first. | `origin` and `originChoices` in Rust |
| Looking | The business sees exactly what the other person will see. | `OriginView.tsx`, `originPack` in Rust |
| Link and code | The same as for a receipt: one browser, one use of the code, five tries, an end date, and it can be ended. Or a PDF. | `private-link.ts`, `ClosedLink.tsx`, `LinkParts.tsx` |
| Proof of earnings | "Paid at least this much between these two days", yes or no, with the same kind of link and no clients or single amounts. | `private-earnings.ts`, `EarningsProof.tsx`, `earnings` in Rust |

- **Routes**, all under `/api/confidential/origins`. Business: `/withdrawals`, `/invoices`, `/preview`, `/share`, `/links`, `/end`. Client: `/statement`, `/ask`, `/sign`, `/decline`. The other person: `/shared`. Proof of earnings has its own, `/api/confidential/earnings`, with `/preview`, `/share`, `/links`, `/end` and `/shared`.
- **The other person's page** is `/private-origin#<secret>`, and `/private-earnings#<secret>` for earnings. Each part says who vouches for it: signed by the business, signed by the client, checked on BNB Smart Chain, only reported by NEAR Intents, or only said by the business.
- **Five new tables**, made on first use: `private_payouts`, `private_origin_uses`, `private_statements`, `private_origin_links` and `private_earnings_links`. No old table changed. No new dependency, no contract change.
- **Moved, not copied.** The link with a code left `private-receipt.ts` for `private-link.ts`, and the page behind it left `pages/PrivateReceipt.tsx` for `ClosedLink.tsx`. Stored receipt links still open, and the receipt tests pass without a change.

## Decisions

**For the owner to confirm:**

1. **How long a finished withdrawal is kept.** The default is 30 days, as today, or until the end date of the last link to it, at most 90 days after that link was made. Ending a link early doesn't shorten it. A longer time, such as a year, would help a business that is asked late. Section 4.1(e) of the provider's terms allows longer storage only for static transaction records that are strictly necessary to show people their history. We keep five facts: address, USDC amount, USDT amount, transaction and day. The USDT amount and the transaction first came from the provider. Somebody has to judge whether they fall under that section before real use.
2. **A choice is final once the link is made.** The parts of the invoices used can't be freed, because a reviewer may have seen them. More invoices can be added while something is still unexplained. The page warns before the link is made. The other way would be to allow a new choice until someone has opened a link.
3. **What the other person sees without the client's agreement**: what the invoice was for, its amount, its number and the day it was paid. Someone who knows amount and day could look for the payment on the public chain. The client's page and the business's preview both say so.
4. **The business learns only "agreed" or "hasn't agreed"**, never that a client said no.

5. **The business's signature can't be checked by the reader**, only by Notara. The upgrade plan says that both can be. The signed text names the client's wallet, so it can only be shown for a client who agreed. Showing it for those is a small step, if the owner wants it. The client's signature is shown in full and can be checked with other tools.

**Made here:**

- **No double use, and what the database does for it.** Rust counts. The database makes sure nobody counts from old facts: every use of an invoice carries the next number for that invoice, every part of a withdrawal the next number for that withdrawal, and both are unique. Two requests that counted from the same facts want the same number. One gets it, and the other's whole insert fails and it counts again. The database can't add up the amounts itself, because they are encrypted.
- A use is deleted only with its invoice, never with the withdrawal or a link. Otherwise the same USDC could explain a second withdrawal later.
- Everything is counted in the USDC that left the balance. The USDT that arrived is only compared with the chain.
- An invoice counts only if Notara confirmed it as paid before the withdrawal's terms were made. A payment that arrived in time but was confirmed later doesn't count.
- **The link is tied to the look.** If anything changed since the preview, such as the payout being found, no link is made and the business looks again. A client who agrees later is not added to an old link. A client who takes it back is gone from every link at the next look.
- **An answer by the client counts only for a text asked for after their last answer.** So an old yes can't undo a no. A text is good for ten minutes and names the invoice, its terms, the wallet, the chain and the site. It isn't a sign-in text.
- "No" needs no signature, only the client's sign-in.
- The payout must be one USDT transfer of exactly the reported amount to exactly the address, in a block that isn't older than the withdrawal. Missing or unreadable means "not confirmed yet". Anything else is "doesn't match" and is not looked up again.
- At most 20 invoices per withdrawal, so that a person can still read it.
- **A proof of earnings keeps its answer.** It is worked out when the link is made, for days within the past year, because older invoices are deleted. Working it out again later could turn a true yes into a no. The page shows "no" as openly as "yes".

## Evidence

- **Rust.** 175 new shared vectors with answers written by hand, 880 in all. One test tries 300 random sets of invoices and withdrawals. 76 guards were removed one at a time in throwaway copies. 75 were noticed, and the last one after one more vector.
- **Server.** 14 groups of cases on both SQLite and in-memory Postgres, and one test through the real router. Four races are forced: another request saves right between the decision and the insert.
- **Server guards.** 63 were removed one at a time. 48 were noticed at first. Nine got a test and are noticed now, one check was superfluous and is gone, and five are covered by a second check in Rust or by the encryption. Nine more were tried after that, for the proof of earnings and the last changes, and all were noticed.
- **Screens.** `screens/origin.test.ts` clicks through the whole story four times: desktop and phone, light and dark. It covers a client who agrees before paying, one who says no, a payout that is first only reported, a wrong code, a stranger with link and code, a client who takes it back, a withdrawal that is only partly explained, an ended link, the PDF and a proof of earnings for a landlord.
- **Full matrix**, once each on clean copies of `8387e0a`. Only this file changed after it.
  - Windows with Node 24.15: both installs, type check, 335 app tests, 14 screen journeys, both audits without a finding, web build, Vercel build, the package check with 880 vectors, unchanged lockfiles, format, lint and 61 Rust tests. All passed.
  - Linux with Node 22.24: both installs, type check, 335 app tests, web build, Vercel build, the package check with 880 vectors and unchanged lockfiles. All passed. Screens, format, lint and the native Rust tests were not run there.
  - Not run, as agreed: the contract builds and the Sandbox test. No contract changed.
  - The first Linux run found a fault that the targeted tests had missed: a sentence of the receipt page had moved to a file where the demo's own test doesn't look. It was fixed before the runs above.

## Not proven

- **Everything with real money.** No real withdrawal exists, so nothing here has seen a real payout.
- **Which field of the provider names the payout's transaction.** We use the first entry of `destinationChainTxHashes`. If that is another transaction, such as one of a bridge, the page says "doesn't match". Look at the first real one before showing it to anyone.
- **That the real payout is one plain USDT transfer of exactly the reported amount.** A payout in two transfers would show as "doesn't match".
- Two requests at once on Neon itself. The races ran on SQLite and on an in-memory Postgres, which runs one statement at a time.
- A real MetaMask or OKX Wallet showing and signing the client's text.
- That an exchange or a bank accepts such a page or file. No one was asked.
- The PDF was only made in Edge.

## Limits

- The step between the client's payment and the payout can't be checked by the reader, and the page says so.
- An invoice is deleted a year after it was paid, and what it explained goes with it. A report that is still open then shows one invoice less and more that isn't explained.
- Money taken out at near.com can't be explained here.
- A proof of earnings counts only private invoices paid through Notara, and Notara doesn't check who the clients are.
- The list of invoices to pick from holds the newest 200 that were paid before the withdrawal.
- A withdrawal that ended before this was built has no record. There are none.

## Needs from the integrator

1. **Joining with the design branch.** The frame of the receipt page (`max-w-[560px]`) moved from `pages/PrivateReceipt.tsx` to `components/app/ClosedLink.tsx`. Put the new layout there, and both pages get it. My cards on `/private` have no fixed width, so before that branch is joined they are wider than their neighbours. In `PrivateWithdrawal.tsx` I changed the class of `SignText`, so that a text with line breaks keeps them, and added `onEnded`.
2. **Joining with the rules branch.** `private-job.ts` has two new calls after `expireWithdrawals(opts)`: `expireOrigins(opts)`, which must come after it, and `expireEarnings()`. `private-settle.ts` has one new `export`, on `mayAsk`. If the business's signed text moves to Rust, `paidInvoices` in `private-origin.ts` still needs `signedTermsKey`. If `mined` gets a second RPC, the payout uses it by itself.
3. **`PrivacyNote`** in `PrivateInvoices.tsx` says what a business can show of a paid invoice. It should add: "If you agree, it can also show your wallet and your payment to someone who has to check its money." The client's step says it already.
4. **Handoff, operations review and docs pages.** Add the data map rows below and the retention decision. The public pages and the demo don't mention any of this yet.
5. **Other shared files with small additions.** `evidence.rs`: `Mined`, `TRANSFER`, `word` and `address_in` are visible to the crate, and reading a block's time is a function of its own. `units.rs`: `decimal` and `DAY_MS`. `receipt.rs`: `Access` and `link_end` were taken out of the old rules, and the old vectors didn't change. `lib.rs`: nine operations after `ReceiptLink`, and the codes `bad_dates`, `already_used` and `not_needed`. `server/index.ts`: two imports and two groups. `main.tsx`: two pages. `PrivateBalance.tsx` and `PrivateInvoice.tsx`: three new cards.
6. The name of the branch itself holds the name of a tool. Join it under another name if that should not show in the history.
7. `screens/origin.test.ts` repeats a few small helpers of `private.test.ts`, which can't be imported without running it. They could move to a file of their own. `screens/world.ts` has one new helper, `payOut`.
8. A test trap: `page.clock.fastForward` moves a page's clock ahead of the browser's animation clock, and then side panels don't finish closing. It isn't a fault in the product.

## Data map row

| Record | Visibility and purpose | Storage and deletion rule |
|---|---|---|
| Finished withdrawal | The business sees its own. It needs the facts to explain the money later. | Table `private_payouts`. Address, both amounts, transaction and block time are encrypted for that exact row. The hashed merchant, the time and whether the chain confirmed it are readable. Deleted 30 days after the withdrawal, or at the end date of the last link made for it. |
| What an invoice explains | Notara only, so that no part explains two withdrawals. | Table `private_origin_uses`. The amount is encrypted. The invoice, the withdrawal's random id and the numbers are readable. Deleted with the invoice. |
| Client's statement | The client signs that they pay or paid, and that the business may show it. The business sees whether they agreed, and what they signed. | Table `private_statements`. Text parts and signature are encrypted. The time of the last answer, and whether it was a yes, are readable. A no deletes the signature at once. Deleted with the invoice. |
| Link that explains a withdrawal | The business sees who it is for, its end and when it was first opened. That person sees the report. | Table `private_origin_links`, with the rules of a receipt link. Deleted after its end date or once it was ended. |
| Proof of earnings | The business and the one person see the amount asked about, the two days and yes or no. | Table `private_earnings_links`, with the rules of a receipt link. The answer is encrypted. Deleted after its end date or once it was ended. |

BNB Smart Chain's RPC operator also sees that a Notara server asks about a payout's transaction, without a name or a key.

## Next

The first real withdrawal, and a look at how its payout really appears on the chain.

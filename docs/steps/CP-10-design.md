# CP-10 · One look for the private pages

On its own branch, from `746faba`. Built on 27 December 2026 with stand-ins only. It answers findings 8 to 15 of [the audit](CP-10-private-audit.md). **No real payment, withdrawal, signature or call to the provider was made.** Which rules apply, and how a client pays, did not change.

## Built

| # | What it does now | Where |
|---|---|---|
| 8 | "Private payments" is in the menu, the phone's menu and the search, with the existing lock icon and the usual highlight. Only where the server has them on | `AppShell.tsx`, `server/index.ts` |
| 9 | The business's page has the two columns of Get Paid and Send. Left: the new invoice, the list, the receipts being shown. Right: the balance, the first steps, the withdrawal, the way out at near.com. One column on a phone, balance first | `PrivateBalance.tsx`, `PrivateInvoices.tsx` |
| 10 | The client's page has the ordinary payment page's width, steps, title, large amount and details. `/private-receipt` has its width and title | `PrivateInvoice.tsx`, `PrivatePay.tsx`, `PrivateReceipt.tsx` |
| 11 | No "Connect NEAR wallet" on either page. The notice and the footer say what is true there | `PublicShell.tsx` |
| 12 | The private page has its own guide | `guide.ts` |
| 13 | The hint about the withdrawal test shows only until the test is done | `PrivateInvoices.tsx` |
| 14 | While a payment is in progress, the list looks again every 15 seconds for ten minutes. "Paid" also refreshes the balance and an open side panel. "Check payments" stays | `PrivateInvoices.tsx` |
| 15 | `/terms`, marked as a draft, linked from the footers, the client's page and the new-invoice card. The support contacts are next to it: an e-mail address and an X account, given by the owner on 27 December | `Terms.tsx`, `TermsAndSupport.tsx`, `support.ts` |

The simulation shows the same sheet and the same balance panel. New files: the three of row 15 with a test, `server/test/private-switch.test.ts` and `screens/design.test.ts`. No dependency, colour or font was added.

## Decisions

- **On or off comes with an answer the site already gets.** `/api/deployment` is asked once each time the site is opened. It now has `privatePayments`, true or false, by the same two checks the private routes use: the switch and the storage key. It doesn't say whether prices, real payments or withdrawals are open. No answer counts as off.
- **Off is said before a wallet is asked for.** `/private` used to ask for a wallet and then say it was of no use. A private link used to ask for a signature and then blame the wallet. Both now say that private payments are off. The client is also told not to pay again.
- **The right column doesn't stick.** With exact withdrawal terms it is taller than a screen, and next to a long list "Sign and withdraw" would be out of reach until the end of the page. The balance and the withdrawal need to be read in that order too.
- **The order in the page is the order on a phone and of the Tab key:** balance, first steps, new invoice, list, receipts, withdrawal. On a wide screen the Tab key therefore starts at the balance, top right.
- **The new-invoice form uses the fields of Get Paid.** Only empty fields are caught in the browser. What an invoice may say stays with the server.
- **The look by itself** pauses while the page is hidden and carries on when it's seen again. The ten minutes count only looks that were made. It ends at sign-out. A failed look shows no error. One look at a time, and an old answer never replaces a newer one.
- **The states that count as "in progress" are listed by name**, so that "cancelled" from the rules branch never makes the page look again.
- **Terms open in a new tab**, because leaving a half-finished payment or form would lose it.
- **No countries, company or address are named in the terms**, and nothing says that paying means accepting them.
- `PrivatePay.tsx` changed in class names only. The payment part now comes before the receipt, and stays the same part of the page when an invoice turns to "Paid".

## Evidence

- Pictures of every state at 1440, 1024, 768 and 375 px in both themes, before and after, next to Get Paid, Send, the Dashboard and an ordinary payment link. They are in the shared notes folder under `design-pictures`, not in the repository. Nothing was wider than the screen.
- `screens/design.test.ts` clicks through the menu, the search and the phone's menu, the site with private payments off, the look by itself, a slow answer, a client without a NEAR button, a locked page that says nothing about the invoice, the terms and the support contacts. The same test passes with an empty list of contacts.
- Saving a receipt as a PDF still gives one sheet, checked by the existing journeys.
- Every new guard was removed once, and a test noticed each: 14 in all. Two had no test at first, and got one. One flag that nothing needed was taken out instead.

**The matrix**, on 27 December, without contract builds:

| | Windows, Node 24 | Linux (WSL), Node 22, clean clone |
|---|---|---|
| Type check, both parts | Passed | Passed |
| `npm test` | 308 of 308 | 308 of 308 |
| Website build | Passed | Passed |
| `npm run test:screens` | 17 of 17 | Not run, there is no browser |
| Packaged site and `check-bundle` | Passed, 705 vectors | Passed, 705 vectors |
| `cargo fmt`, `clippy`, `cargo test` | Passed, 60 tests | Passed, 60 tests |
| Lockfiles and whitespace | Unchanged, clean | Lockfiles unchanged |

Linux ran on `01e7800`, the last commit with code. On Windows the type check, the website build and the screen tests ran on it too. The other steps ran on `5d2a97d`, which differs only in a screen test, and Rust on `e8b506e`, which has the same Rust source. Earlier runs of the screen tests found four mistakes in the new tests, each about waiting or order, and none in the pages.

## Not proven

- The screen tests on Linux. Only GitHub's machines have the browser for that.
- A real wallet, a real phone and a real payment. Everything ran against stand-ins.
- A screen reader. The order, the names and the visible focus come from the shared parts and were checked in the page's structure, not by listening.
- Whether the support contacts are read. The links are written as the owner gave them, and nothing was sent to them.
- The terms against the full text of NEAR Intents.

## Needs from the integrator

- **Joining with the rules branch** (tried against `76f328f`, not merged) conflicts in one file, `PrivateInvoices.tsx`, at the imports. Keep both sides. `StateChip` and the side panel were left where they were. In `PrivateInvoice.tsx` a cancelled invoice stays at step 2 of 3 with the notice under it.
- **Joining with the paper trail** (tried against `8387e0a`, not merged) conflicts in `main.tsx`, `PrivateBalance.tsx`, `PrivateInvoice.tsx` and `PrivateReceipt.tsx`. On the business's page a new card goes into the right column, next to `withdrawal`, or into the left one under the list, without `mt-5` and `max-w-[560px]`. On the client's page it goes after `PrivatePay`.
- **The step bar and the large amount on `/private-receipt`** need markup in a file where this branch could only change class names. `Frame` can take the `StepBar` the way `PrivateInvoice.tsx` does, with "Type the code" and "Receipt", and the amount can use the classes of `PrivateInvoiceSheet`.
- The withdrawal form still has labels inside its fields, unlike the new-invoice form. That needs markup in `PrivateWithdrawal.tsx`.
- `/private-receipt` still asks for the code when private payments are off, and then says that it didn't open.
- **An older problem, not from here:** at about 1024 px, with a wallet connected and the sidebar open, the search box overlaps the buttons in the app's top bar on every page.

## Next

1. **The owner** reads `/terms` and approves or changes it, and decides which countries are excluded. Until then the page stays marked as a draft.
   The support contacts are set. To change them, edit `SUPPORT` in `web/src/lib/support.ts`. With an empty list, nothing about support shows.
2. Recording that someone accepted the terms is a later step.
3. After the first real payment, the sentences marked `after-pilot` change, also the one in `Terms.tsx`.

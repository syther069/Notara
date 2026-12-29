# CP-08.1 and CP-08.2 · Judge story

Branch `cp-08-story`, from `60ea7f4`. Written for the integrator and the owner.

**Markers in the code and the documents.** Search for them with `git grep -n`.

- `after-pilot` marks each sentence that must change after the first real payment.
- `after-receipts` and `after-withdrawals` mark sentences that must change when those two streams are merged.

## Claims and where each one comes from

Every public sentence uses one of these. The last column says how far the evidence goes.

- **Real**: seen with a real wallet or the real provider. No money moved.
- **Stand-ins**: works in tests and in a browser with a pretend wallet and provider.
- **By design**: a rule or a fixed value in the code.
- **Expected**: what we think will happen. Not proven with a real payment yet.

| # | Claim | Source | Evidence |
|---|---|---|---|
| 1 | A client pays USDT on BNB Smart Chain and the merchant is credited exact USDC in a private NEAR Intents balance | Handoff CP-04.1 to CP-04.3, `quote.rs` | Stand-ins. `after-pilot` |
| 2 | An invoice opens only for the one BNB wallet it was made for. A stranger or a wrong wallet sees no amount, name, description or status, and gets the answer a made-up link gets | Handoff CP-03.2 and CP-03.3, `server/private-client.ts` | Stand-ins |
| 3 | The invoice's id is after `#` in the link, which browsers don't send | Handoff CP-03.3, `PrivateInvoices.tsx` | By design |
| 4 | Outsiders can't see which business was paid, or what for | Plan, "What the public explorer shows". Handoff, visibility check | Expected. `after-pilot` |
| 5 | The payment is public on BNB Smart Chain: the client's wallet, the amount, the time and a one-time address | Handoff CP-04.3, `PrivatePay.tsx` | By design |
| 6 | A withdrawal is public on BNB Smart Chain: the address, the amount and the time | Handoff CP-01.3, `PrivateWithdrawal.tsx` | By design |
| 7 | Someone who compares amounts and times may still connect the two sides | Plan, "What a successful payment looks like" | By design |
| 8 | Notara's server can read private invoices, because it has to check the payment. They are stored encrypted | Handoff CP-03.1, `server/private-store.ts` | Stand-ins |
| 9 | NEAR Intents sees the client, the business and the amount, but not the description | Handoff CP-04.3, `PrivacyNote` | By design |
| 10 | An invoice becomes "Paid" only when NEAR Intents and BNB Smart Chain both prove it. Missing proof waits, wrong proof goes to a person | Handoff CP-05.1, `evidence.rs` | Stand-ins. `after-pilot` |
| 11 | Private payments are switched off on the public site, and no real payment has been made | Handoff, "Start here". `server/confidential.ts` | Fact on 26 December 2026. `after-pilot` |
| 12 | 200 USDC at most per invoice. About 25 minutes to pay. A failed payment is refunded to the client's wallet | `payable.rs`, `quote.rs`, handoff CP-04.2 | By design. The refund is Expected. `after-pilot` |
| 13 | On 23 December 2026 a real NEAR wallet signed in, read its private balance (0 USDC), signed in again, and signed a practice withdrawal. near.com showed the same balance | Handoff, "Dry quotes and wallet sign-in" | Real |
| 14 | On 24 December 2026 practice quotes from the live service for 1, 2, 10 and 200 USDC came back about 1.13% above the invoice, and all fitted the cap. A real quote can differ | Handoff CP-04.1 | Real. `after-pilot` |
| 15 | On 23 December 2026 a stranger without a key could not look up an unpaid quote | Handoff, "Visibility check" | Real, for an unpaid quote only. `after-pilot` |
| 16 | The balance belongs to the merchant's NEAR account. near.com with the same wallet is a way out that doesn't need Notara, but it needs NEAR Intents | Handoff CP-01.3, `RecoveryNote` | Real for a balance of 0. `after-pilot` |
| 17 | Notara adds no fee. It asks for none and refuses a reply that adds one | `server/oneclick.ts`, vector "quote: added appFees" | Stand-ins |
| 18 | The money rules are one Rust module. The same shared cases run in Rust, in WebAssembly and in the packaged server | Handoff CP-02, `scripts/check-bundle.mjs` | Stand-ins |
| 19 | An invoice is deleted 30 days after it expires, or a year after it is paid. Provider details are kept for 24 hours | Handoff CP-03.1, `PrivacyNote` | Stand-ins. The clean-up job runs every hour, and has nothing to delete while private payments are off |
| 20 | Which receipt fields each person may see is a rule in Rust. There is no receipt screen on this branch | `receipt.rs`, `server/private-receipt.ts` | Stand-ins. `after-receipts` |
| 21 | Withdrawing is a rehearsal: real terms and a signing test, and nothing can be sent | Handoff CP-01.3, `PrivateWithdrawal.tsx` | Real for the terms and the signing test. `after-withdrawals` |
| 22 | The client needs no NEAR account | Handoff CP-03.2, `server/private-client.ts` | By design |
| 23 | The Arbitrum payment of 9 November 2026 paid a public NEAR account. It shows public settlement only | `web/src/docs/pages/getpaid.tsx`, plan | Real |
| 24 | NEAR Intents has settled every 1Click swap privately since 27 October 2026, so that alone isn't new. New here are the merchant's private balance and the invoice locked to one client | Handoff CP-01.3, plan | From the provider's changelog |
| 25 | The payment on screen can't differ from the one the wallet gets. It is built in Rust, built again in the browser and compared field by field | Handoff CP-04.3, `web/src/lib/privatePay.ts` | Stand-ins |
| 26 | Notara's server can't move money by itself. A transfer needs the client's or the merchant's wallet to sign. The client relies on the server for the right one-time address | `web/src/lib/privatePay.ts`. For the private balance, handoff CP-01.2: NEAR Intents moves it only with a signed intent | By design, and from the provider's documents |
| 27 | A business can explain one withdrawal to one person. The report says who vouches for each part and what isn't explained, and shows the client only if they signed that they agree | [CP-09](CP-09-paper-trail.md), `origin.rs` | Stand-ins. Nobody at an exchange or a bank was asked |
| 28 | No part of a paid invoice explains two withdrawals | [CP-09](CP-09-paper-trail.md), `origin.rs`, `server/private-origin.ts` | Stand-ins |

## Built

- **Homepage.** Private invoices are the main story. The first screen says who it is for, what outsiders can't see, what stays public, and that it isn't proven or switched on yet. Then: the same payment seen from outside, four steps, and what is ready. Ordinary links, sending, the vault and the account check follow under "Also in Notara". The intro, the page title and the link preview match.
- **`/private-demo`.** Six views: stranger, client, payment, credit, bystander, afterwards. Since 29 December seven: the last one is split into the accountant's receipt and the cash-out report, and a test checks that the real rules make exactly that report. Marked as a simulation in the header at all times and on each pretend screen. New files are `web/src/pages/PrivateDemo.tsx`, `web/src/components/landing/Bystander.tsx`, `web/src/lib/privateDemo.ts` and its test.
- **README, JUDGE.md and ARCHITECTURE.md**, written again around private payments. The Arbitrum payment and the vault stay as background, marked as public settlement only.
- **Documentation pages.** New are `private-payments` and `privacy`. The page at `hackathon` keeps its address, now covers this event, and has a short note on the old one. Out-of-date lines are corrected on the overview, networks, payment links, mainnet proof, CSV, architecture, API, run-locally, security and FAQ pages.
- **Phone fixes.** The pay, claim, merchant and invoice pages had no side margins. The two input boxes on the homepage collapsed to a thin strip. Step numbers in the documentation were cut off.

## Decisions

- **`web/src/styles/theme.css` is outside the story's list.** The customer pages use a class called `container`, and Tailwind makes a class of that name that is as wide as the screen and wins. One line stops it. Margins are now 16, 40 and 72 px at 375, 768 and 1280 px wide.
- **The payment and locked screens are drawn again in the demo.** The real ones call a wallet or the server when they open. A visitor with a real wallet must never get a request from a simulation. `PrivateInvoiceDetails`, `PrivacyNote` and `RecoveryNote` only show things, so the real ones are used. The copied sentences are in one place, and a test fails if they are no longer on the real screens.
- **The demo has its own small header**, without the "Connect wallet" button and the "real money" notice of the customer pages.
- **"Built for the track", not "entered".** Registration is the owner's to confirm.
- **No test counts in the README.** They were out of date and change with every stream. The badge shows the state of the automatic checks instead.
- **The old judge guide's testnet walkthrough** now lives in the documentation (Quickstart, Attack tests, Run it locally). The original is at `e2768b0`.

## Evidence

26 December 2026, Windows 11, on this branch.

- `npm run typecheck`, `npm run web:build`, `node scripts/build-vercel.mjs` and `node scripts/check-bundle.mjs` pass. The package check ran 458 shared cases. The built CSS has no full-width `container` rule.
- Web library tests: 29 pass, 5 of them new. The full `npm test` passes: 226 tests. No Rust, server or contract file changed, so those checks were not repeated.
- Each rule in the new test was broken once, 10 in all. A test noticed every time.
- Built-in browser at 1280 and 375 px: the homepage, all six demo views and the changed documentation pages. All 27 documentation pages were measured at both widths, and none scrolls sideways.
- Keyboard only: skip link, view list, every button, visible focus, and focus moves to each new view's title.
- The demo was finished once as a new visitor on the built site, served by the real server without any setting. Nothing the visitor did made a request or was saved in the browser, and the stranger saw no detail. Opening the page directly loads what every page of the site loads: a font stylesheet, the testnet contract addresses and the public list of NEAR wallets. The demo uses none of the last two.
- The README's run steps work. The server and the demo also start without the Rust build, as the README says.
- 136 inside links and 21 outside links work. Blockchain explorer links were not opened, because this stream makes no calls there. They are unchanged from the older pages.

### After the integrator's review

Two layout faults on the homepage, both in `Landing.tsx`.

- **The main button was below the first screen on a small laptop.** The note about what is public and not proven now stands right under the two buttons, with the same words. The space above the headline is smaller.
- **The front card covered "Pay with my wallet" in the picture** on phones and between about 1024 and 1230 px, because the cards were pinned in a box of fixed height while the invoice grew with a longer title. The front card now follows the invoice and laps only its empty bottom edge.

| Window | Main button ends at | Note ends at | Front card and the pictured button |
|---|---|---|---|
| 1024×768 | 858, now 722 | 770, now 843 | covered 37 px, now 12 px apart |
| 1100×800 | 871, now 715 | 784, now 836 | covered 13 px, now 12 px apart |
| 1230×800 | 776, now 642 | 688, now 740 | 22 px apart, now 12 |
| 1280×720 | 782, now 649 | 695, now 747 | 22 px apart, now 12 |
| 1366×768 | 794, now 660 | 706, now 758 | 22 px apart, now 12 |
| 1440×900 | 881, now 747 | 793, now 845 | 22 px apart, now 12 |
| 1920×1080 | 888, now 754 | 800, now 852 | 22 px apart, now 12 |
| 375×812 | 770, now 638 | 682, now 846 | covered 29 px, now 12 px apart |

The cost is that the end of the note falls just below the first screen at 1024×768, 1100×800, 1280×720 and 375×812. The gap was measured at 225 widths from 1024 to 1920 px and was 12 px at each. It only grows while scrolling. Nothing scrolls sideways.

Settled in the review: the words "isn't end-to-end encrypted" and "This isn't anonymous" stay on the real screens, and the integrator rewords rule 10. The integrator also takes over the menu, both footers, `package.json` and `llms.txt` from the list below.

## Not proven

- Everything marked `after-pilot`. No real private payment has been made, so the private column of the comparison is what we expect.
- The pages were not seen on a real phone, only at phone width.
- The public addresses of the new pages work only after the merge.

## What must change after the first real payment

`git grep -n after-pilot` lists every place. In short:

1. "Not proven with a real payment yet", "switched off on this site" and "no real payment has been made": homepage, demo (views 5 and 6), README, JUDGE.md, ARCHITECTURE.md, and the overview, networks, private payments, privacy, hackathon, security, FAQ and API pages.
2. The comparison of what a bystander sees. Replace "what we expect" with what the search after the payment found, also if it is worse.
3. The example price in `web/src/lib/privateDemo.ts`, if the real one is different.
4. The X post, the video script and claims 1, 4, 10 to 12 and 14 to 16 above.

## Needs from the integrator

1. **`web/src/components/shell/MarketingShell.tsx`** (menu and footer of the homepage).
   - Put `{ id: "private", title: "Private payments" }` first in `SECTIONS`. The section exists.
   - Footer text: "Private invoices paid from BNB Smart Chain, ordinary payment links, and a vault for AI agents. Built on NEAR."
   - Add "Private payment simulation" (`/private-demo`) to the footer's App list.
   - "Testnet prototype, not audited" at the bottom should be "Prototype, not audited".
2. **`web/src/components/shell/PublicShell.tsx`**, footer: "Notara: payment links people can trust" can become "Notara: private and ordinary invoices".
3. **`package.json`**, description: "Private invoices paid from BNB Smart Chain, credited in a private NEAR Intents balance".
4. **`web/public/llms.txt`**: the last line points to `/agents`, which opens the vault. It should be `/docs`.
5. **When receipts are merged.** `git grep -n after-receipts`. The demo has a marked place in its last view (`PrivateDemo.tsx`). The sentences are in README, JUDGE.md, ARCHITECTURE.md, the homepage list `STANDING`, and the private payments, hackathon and security pages.
6. **When withdrawals are merged.** `git grep -n after-withdrawals`. Same places.
7. **After either merge**, run `web/src/lib/privateDemo.test.ts`. If a sentence on a real screen changed, copy the new one into `SCREEN` in `web/src/lib/privateDemo.ts`. Then open the demo once and check that it still makes no request, because it uses `PrivateInvoiceDetails`, `PrivacyNote` and `RecoveryNote`.
8. **After the merge to `main`**, open `/private-demo`, `/docs/private-payments`, `/docs/privacy` and `/docs/hackathon` on the public site. README and JUDGE.md link to them there.
9. Update the CP-08 row in the handoff.

## For the owner to decide

- **When this goes live.** The public site will then say that private payments are built but switched off and not proven. That is honest, and it is also the first thing visitors read. The alternative is to merge it only after the first real payment.
- The X post, the video, and which accounts and hashtags to name. I didn't check any account names.

## Data map row

| Record | Visibility and purpose | Storage and deletion rule |
|---|---|---|
| Simulation at `/private-demo` | Made-up people, amounts and addresses, for anyone | Nothing is stored or sent. A reload starts again |

## Next

The integrator reviews and merges after receipts and withdrawals, then fills the two places in the demo. After the first real payment, follow the list above.

## Draft · X post

The owner publishes. An X link counts as 23 characters, and both posts fit in 280.

**Now** (`after-pilot`: use the second one instead)

> Your client pays you on chain. Now everyone can read what you charge.
>
> Notara: private invoices, paid in USDT on BNB Chain, credited privately on NEAR Intents. Your exchange asks where it came from? Show that one payment.
>
> Prototype. Try it, no wallet:
> https://notara-sable.vercel.app/private-demo

**After the first real payment**, only if the search afterwards found no link to the business

> Your client pays you on chain. Now everyone can read what you charge.
>
> Notara: private invoices for small agencies, paid in USDT on BNB Smart Chain, credited in a private NEAR Intents balance.
>
> A real one has now been paid. See it from every side:
> https://notara-sable.vercel.app/private-demo

## Draft · Video script

One complete story: one invoice, from a stranger's closed door to the exchange that asks where the money came from. Just under three minutes. Record the simulation at 1280 px wide in the light theme, and let the "Simulation" label show.

| Time | On screen | Words |
|---|---|---|
| 0:00 | Homepage, then scroll to the two cards. Stay on the left one | You run a small agency. A client pays you on chain. From that day, anyone who knows your account can read what you were paid, and when. Your prices are public. |
| 0:15 | The first screen of the homepage | This is Notara. You invoice one client in private. They pay USDT from BNB Smart Chain. You're credited in USDC, in your own private balance on NEAR Intents. |
| 0:30 | Simulation, view 1. Press "Open with my wallet" | This is our simulation, with one invoice. The link was forwarded to someone else. They try to open it, and they get nothing. No amount, no names, no reason. |
| 0:47 | View 2. Press "Open with my wallet". Scroll slowly | The client opens the same link with the wallet it was made for. A website redesign, a hundred and twenty USDC, signed by the agency. They don't need a NEAR account. |
| 1:05 | View 3. Point at the amounts, then at "What others can see". Press "Pay with my wallet" and wait for "This invoice is paid" | They see every number before paying, and what stays public. One transfer, from their own wallet. Notara calls it paid only when NEAR Intents and BNB Smart Chain both prove it. |
| 1:28 | View 4. Press "Sign in with wallet" | The agency signs in. There it is. Exactly the invoiced amount, in a balance that belongs to its own NEAR account, not to us. |
| 1:43 | View 5. Move from the left card to the right one, row by row | Now stand outside. With an ordinary link you can see who paid, how much, which business got it and what for. With a private invoice, the last two are gone. The payment itself is still public, and so is a later withdrawal. The client is told so before paying. |
| 2:07 | View 7. Press "Open the report". Scroll slowly past the payout, the business's part and the client's signature. Stop at "What you can't check here" | Then comes the hard question. The agency cashes out, and the exchange asks: where is this from? Usually you'd open your books. Here you answer that one question, for that one person. The invoice, the client's signature, because they agreed, and what nobody can check. Everything else stays private. |
| 2:32 | Homepage, "What is ready, and what isn't yet" | What you saw is a simulation. The real screens are built and tested with stand-ins. A real wallet has signed in, and the live service has quoted prices. A real payment is the next step. |
| 2:47 | The address of the simulation, large | Try it yourself. No wallet, no money, three minutes. Notara. |

`after-pilot`: record views 2 to 4 on the real screens with the real payment. Blur both accounts, the one-time address and the transaction, and never show the two halves of the payment together. Then change the words at 2:32 to what the search after the payment found.

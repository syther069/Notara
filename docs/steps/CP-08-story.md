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
| 14 | On 24 December 2026 real price checks for 1, 2, 10 and 200 USDC came back about 1.13% above the invoice, and all fitted the cap | Handoff CP-04.1 | Real. `after-pilot` |
| 15 | On 23 December 2026 a stranger without a key could not look up an unpaid quote | Handoff, "Visibility check" | Real, for an unpaid quote only. `after-pilot` |
| 16 | The balance belongs to the merchant's NEAR account. near.com with the same wallet is a way out that doesn't need Notara, but it needs NEAR Intents | Handoff CP-01.3, `RecoveryNote` | Real for a balance of 0. `after-pilot` |
| 17 | Notara adds no fee. It asks for none and refuses a reply that adds one | `server/oneclick.ts`, vector "quote: added appFees" | Stand-ins |
| 18 | The money and access rules are one Rust module. The same shared cases run in Rust, in WebAssembly and in the packaged server | Handoff CP-02, `scripts/check-bundle.mjs` | Stand-ins |
| 19 | An invoice is deleted 30 days after it expires, or a year after it is paid. Provider details are kept for 24 hours | Handoff CP-03.1, `PrivacyNote` | Stand-ins. The clean-up job has no schedule yet. `after-pilot` |
| 20 | Which receipt fields each person may see is a rule in Rust. There is no receipt screen on this branch | `receipt.rs`, `server/private-receipt.ts` | Stand-ins. `after-receipts` |
| 21 | Withdrawing is a rehearsal: real terms and a signing test, and nothing can be sent | Handoff CP-01.3, `PrivateWithdrawal.tsx` | Real for the terms and the signing test. `after-withdrawals` |
| 22 | The client needs no NEAR account | Handoff CP-03.2, `server/private-client.ts` | By design |
| 23 | The Arbitrum payment of 9 November 2026 paid a public NEAR account. It shows public settlement only | `web/src/docs/pages/getpaid.tsx`, plan | Real |
| 24 | NEAR Intents has settled every 1Click swap privately since 27 October 2026, so that alone isn't new. New here are the merchant's private balance and the invoice locked to one client | Handoff CP-01.3, plan | From the provider's changelog |

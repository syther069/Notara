# CP-10 · Audit of private payments

27 December 2026, on `ab1406e`. Read in full: the private server files, the Rust rules without their tests, and the client's and the business's screens. The screens were compared with Get Paid, Send and the ordinary payment page at 1440 px. The withdrawal and receipt rules were read but are changed only by [the paper trail](../CONFIDENTIAL_UPGRADES.md).

**In short.** No way was found to mark an invoice paid without proof, to pay another address, or to see someone else's invoice. The gaps are in what happens when something goes wrong, in rules that are still in TypeScript, and in pages that don't look like the rest of Notara. A real payment is still unproven, and no reading replaces it.

## Findings

"Rules" and "Design" are the sessions that fix them. Both work on their own branch, on this computer only.

| # | What is wrong | Why it matters | Fix | Session |
|---|---|---|---|---|
| 1 | The plan for the first real payment uses the branch `cp-04-bsc-checkout`. It is 70 commits behind | It would run real money on old code | A switch that holds the verdict on `main`: the payment is followed and locked, but nothing becomes "Paid" or "Needs a look" until the owner has seen the real reply | Rules |
| 2 | A business can't cancel an unpaid invoice | A wrong amount stays payable for 30 days or more | "Cancel this invoice", only while no payment is open, decided in Rust | Rules |
| 3 | The hourly job does its four parts in a row. If deleting invoices fails, receipts, withdrawals and their provider data aren't looked at | Provider data could stay longer than 24 hours, and a withdrawal isn't followed | Each part runs by itself, and the job reports which part failed | Rules |
| 4 | Off Vercel nothing runs that job | On this computer a payment nobody looks at goes to "Needs a look" after 22 hours | The local server runs it every hour | Rules |
| 5 | One BNB Smart Chain RPC address | While it is down, a paid invoice can't become "Paid" | A second address, asked only when the first doesn't answer | Rules |
| 6 | Every client on mainnet reads "Notara couldn't check shared reports". There is no mainnet registry at all | A permanent warning teaches people to ignore warnings | Say once, as a plain note, that shared reports don't exist on mainnet yet. The risk decision doesn't change | Rules |
| 7 | Rules still in TypeScript: how long an invoice can be paid, what a description may contain, the exact text the business signs, what counts as closed or needing the business, and which fields each side sees | The owner wants what matters in Rust, and these decide what is signed and shown | Move them to `crates/payment-core`, with shared vectors. Texts that were already signed must stay valid, byte for byte | Rules |
| 8 | No menu link to the private page | Nobody finds the main product | "Private payments" in the menu, only where it is switched on | Design |
| 9 | The private page is one 560 px column on the left. Get Paid and Send use the full width with a panel on the right | It looks like another product | The same two-column layout and spacing | Design |
| 10 | The client's page is plain. The ordinary payment page has steps, a large amount and a wider sheet | The client is asked to trust it with money | The same sheet, steps and amount | Design |
| 11 | The client sees "Connect NEAR wallet", and a notice about mainnet and testnet links | They need a BNB wallet, not a NEAR one | Neither on private pages. The notice says what is true there | Design |
| 12 | "Guide" on the private page opens the dashboard's guide | Wrong help | Its own guide | Design |
| 13 | "Do the withdrawal test first" still shows after it was done | Confusing | Only until it is done | Design |
| 14 | The business has to press "Check payments" by itself | Money arrives and nothing says so | Look again by itself while a payment is in progress, like the client's page does | Design |
| 15 | No terms page, no support contact | The [operations review](../CONFIDENTIAL_OPERATIONS.md#human-review-before-provider-use-and-public-release) asks for both before release | The pages and links. The owner supplies the contact and approves the terms. Recording that someone accepted them is a later step | Design |

**Kept as it is.** If someone else sends USDT to a payment's one-time address and NEAR Intents lists it, the payment goes to "Needs a look". That is on purpose: the business can end it, and a wrong "Paid" would be worse.

## Ideas for later

- A QR code on the client's page, to open the invoice on a phone.
- "Make another like this" for repeat clients.
- "Withdraw everything", with the warning about matching amounts.
- [The private tab](../CONFIDENTIAL_UPGRADES.md#later--private-tab).

## Order of joining

Rules first, then Design, then the paper trail. The integrating session reviews each branch, runs every check and joins it on this computer. Nothing is pushed until the owner says so.

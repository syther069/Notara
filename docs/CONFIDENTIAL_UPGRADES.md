# Upgrade plan · The private loop

Written on 27 December 2026. A proposal for the owner. Nothing here is built yet. It adds to [the plan](CONFIDENTIAL_PAYMENTS.md) and, once the owner agrees, its [order](#order) replaces [the days to 2 January](CONFIDENTIAL_HANDOFF.md#days-to-2-january).

**The idea in one line.** Money goes in once, in public. After that a client pays invoices, a business can pay its freelancers, without a public transaction for each payment. Everyone can still prove what they need to. Taking money out to a normal wallet stays public.

## Why change anything

The track judges three things: a distinctly new use of confidential intents, a clear target user, and a flow that is ready to use today.

- Today each invoice still leaves a public BNB Smart Chain transfer with the client's wallet, the amount and the time. That is the weakest point in our own comparison of what a bystander sees.
- From press coverage read on 27 December 2026, not checked with the companies: NEAR Business, launched in October 2026, offers a private treasury, payroll from a file and PDF receipts. Toku with Aleo offers private payroll. So "private payroll" or "private balance" alone isn't new.
- Not found in a short search: an invoice locked to one client, paid privately from an ordinary BNB wallet, with proof that can be shown in small pieces. That is our ground.

## What was checked

Practice quotes on 27 December 2026 with the partner key. They had no address to pay to, and no money moved.

| Route | Answer |
|---|---|
| Private balance to another private balance, 2 USDC exact input | 2 USDC arrive, no withdrawal fee, about 10 seconds |
| The same with exact output | Asks for about 1% extra as a buffer, so exact input fits better |
| BNB wallet into a private balance owned by a `0x` address | Priced |
| That `0x`-owned balance paying a business | Priced |
| Private balance to a BNB wallet, 0.05 USDC | Priced, about 0.01 USDT fee |

From the provider's documentation: a `0x` wallet signs in with an ordinary message, its account is its address in lowercase, and it needs no registration on chain.

**Not proven.** A price isn't a payment. The documentation shows no complete example of a `0x` wallet signing a private transfer. We also don't know yet what outsiders see of a private-to-private payment. About 80 recent entries of the public NEAR Intents Explorer had none, but on 23 December it did list private deposits and withdrawals with amount and time. If it lists these too, the private tab hides less than we hope and the story must change. Confidential state is protected by access rules, not by cryptography: the operators of the private shard, NEAR Intents and its solvers can see it.

## The upgrades

Scores are our own estimate, 1 to 5.

| # | Upgrade | New | Real user | Ready by 2 Jan | Verdict |
|---|---|---|---|---|---|
| 1 | Private tab | 5 | 5 | 2 | The big bet. Build only if three checks pass |
| 2 | Stranger's view | 4 | 5 | 5 | Build first |
| 3 | Proof of earnings | 5 | 5 | 4 | Build |
| 4 | Private split | 4 | 5 | 3 | Build after the first real withdrawal |
| 5 | Book for the accountant | 3 | 4 | 4 | Only if time is left |
| 6 | Agent that pays invoices | 4 | 3 | 1 | After the hackathon |

### 1 · Private tab

A client tops up once from their BNB wallet, in a round amount such as 50 or 100 USDT. The balance belongs to their own `0x` address, not to Notara. After that they pay each invoice from it with one free signature.

- **What confidentiality adds.** The top-up is public. The invoices paid from it have no transaction on a public chain: no amount, no time, no number of invoices. Round amounts mean that no invoice amount shows at the top-up either.
- **How.** The client signs in with their wallet the way merchants do now. Sending follows the withdrawal steps: terms, text, check in Rust, one signature, sent once. Two parts are new Rust rules with their own shared vectors:
  1. **The signed text.** Our check reads the NEAR format. A BNB wallet signs a plain text, and the signer is worked out from the signature.
  2. **When it counts as paid.** Today "Paid" needs NEAR Intents and BNB Smart Chain to agree. Here there is no public transaction, so the second proof has to be the client's own signed text for exactly this payment, plus the provider's final answer for its one-time address. That is weaker, because no public chain confirms it, and the receipt must say so.
- **Safety.** No top-up before the client's wallet has passed a sign-in and a signing test, the same rule merchants have. A way to take the rest out is there from the first day.
- **Biggest risk.** This is the one item that can cost us the 2 January date. Decide only after three checks: a free sign-in with a real BNB wallet, the field names of one real text to sign (it needs a real quote and the owner's approval, but moves no money), and what the public explorer shows. If one fails, invoices keep working as today.

### 2 · Stranger's view

A button on every invoice and withdrawal: "See what strangers see". It shows the real public records side by side with what the business sees. Before a withdrawal it warns in plain words, for example "You were paid this same amount yesterday. Anyone can match the two. Wait, or take out a different amount."

- **What confidentiality adds.** It makes the value visible, which is what the track asks for, and it is honest about the limits.
- **How.** A Rust rule compares amount and time of payments in and out, and returns low, medium or high with a reason. The public side comes from BNB Smart Chain and the check already planned for CP-04.4.

### 3 · Proof of earnings

A freelancer or an agency proves "I was paid at least 5,000 USDC between July and December" to a landlord, a bank or a visa office. The viewer sees that sentence and nothing else: no clients, no single amounts, no balance.

- **What confidentiality adds.** Private income is useless if it can't be proven. This is the missing half of private payments.
- **How.** It grows from the receipt links that exist: named person, six-digit code, end date, can be ended. Rust adds up only paid invoices and answers yes or no for the chosen amount.
- **Honest limit.** Notara vouches for the sum. It is not a zero-knowledge proof, and the page must say so. It counts only invoices paid through Notara.

### 4 · Private split

When a job is paid, the agency shares it out from its private balance: 60% stays, 30% to the designer, 10% to the translator. Each person gets their own pay slip and sees only their own line. They receive in a private balance, or in a BNB wallet.

- **What confidentiality adds.** Freelancers don't learn what the client paid or what the others earn. A payout to a BNB wallet is public, a payout to a private balance isn't.
- **How.** One private transfer for each person, with the withdrawal steps. One signature each, at most five people at first.

### 5 · Book for the accountant

One link for a month or a quarter, with the receipts and a total, that ends on a set day. Grows from the receipt links.

### 6 · Agent that pays invoices

NEAR's Agent API gives an agent a private wallet with limits and a list of allowed payees. It is a beta that warns of losing funds, and it fits another nomination better.

## The story for the judges

1. A client tops up 50 USDT from an ordinary BNB wallet. That is the only public line.
2. They pay two invoices with two free signatures.
3. The agency pays its designer from the same private money.
4. "See what strangers see" shows one top-up and no invoice. (Only if the explorer check confirms it.)
5. The designer proves to a landlord that they earn enough. The landlord sees one sentence.

**Target user.** Small agencies and freelancers who are paid in stablecoins and don't want clients, colleagues and competitors to read their prices.

## Order

The first real payment comes before everything here. A working real flow is worth more to the judges than any new screen.

| Day | Building | Needs from the owner |
|---|---|---|
| 28 Dec | Terms page, support contact, menu link. Stranger's view. The three checks for the private tab | Support contact, one free signature in the BNB wallet, approval for one real quote that nobody pays |
| 29 Dec | First real payment, 1–2 USDC, and the search for traces. Proof of earnings | About 6 USDT and 0.001 BNB for all tests, approval |
| 30 Dec | First real withdrawal. Private tab, if its three checks passed | A separate approval |
| 31 Dec | A real top-up and a real private payment. Private split | A separate approval |
| 1 Jan | The hosted site, the demo and all texts | Approval for production |
| 2 Jan | Full rehearsal and fixes. There is no spare day in this order, so the private tab or the split moves to after 2 January if anything slips. Submissions close on 15 January | Video, X post, registration |

**When to stop.** If no real payment has worked by 30 December, no new feature starts until one has. Cut in this order: 5, 4, 1. Stranger's view and proof of earnings don't depend on anything unproven.

**Changes to the plan.** Item 1 is CP-06.4, which the plan had as a stretch goal after CP-07. Items 2 to 4 are new. Payroll and new custody stay excluded: a split only shares out one paid job, and Notara never holds money.

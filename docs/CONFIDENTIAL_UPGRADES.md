# Upgrade plan · Private money with a paper trail

Written on 27 December 2026, and rewritten the same day after a look at the competition. A proposal for the owner. Nothing here is built yet. Once the owner agrees, its [order](#order) replaces [the days to 2 January](CONFIDENTIAL_HANDOFF.md#days-to-2-january).

**In one line.** Get paid in private, and when an exchange or a bank asks where the money came from, show that one person the whole story and nobody else anything.

## The problem

**Plausible, but not yet confirmed by users.** Reddit refuses automated reading, so no thread was read. The evidence is from help pages of exchanges and from company blogs.

A freelancer is paid in stablecoins and sends the money to an exchange. The exchange holds it and asks for its origin.

- Exchanges ask for income papers with names, dates and amounts. Of the pages read, [one for businesses](https://support.kraken.com/articles/source-of-funds-document) names signed contracts and invoices, and [one for people](https://help.crypto.com/en/articles/2821189-what-is-source-of-funds-sof) has no line for freelance income paid on chain.
- [A payment company describes](https://volet.com/blog/post/dirty-crypto) a freelancer whose 1,400 USDT was held for nine days, until a note from the client explained the payment. It advises keeping the agreement, the invoice, proof that the work was accepted, the transaction and a note from the client. This is a company blog, not a neutral source.
- [Another company's guide](https://blindpay.com/resources/more/source-of-funds-crypto-off-ramps) says to pair the invoice or contract with the transfer that paid it. Guides also say to explain every part of a deposit, not only the part one invoice covers.
- **Privacy makes this worse.** Money that leaves a private balance arrives from an address that says nothing about the client or the job. On 23 December the public explorer showed private withdrawals with no sender. So the more private the income, the harder it is to explain.

**Target user.** A freelancer or small agency, paid in stablecoins by clients abroad, who has to cash out.

## The idea

Notara already has the pieces that such a reviewer wants. The upgrade joins them to one withdrawal.

1. **The client says so, once.** When paying, the client signs a free text with their own wallet: this is my wallet, I pay this amount for this work, and the business may show this to someone who has to check the money. Later they can sign that the work was accepted.
2. **Every withdrawal knows its invoices.** The business picks the paid invoices a withdrawal comes from. A Rust rule makes sure they cover it, and that no paid USDC is used to explain two withdrawals.
3. **One file for one reviewer.** An origin pack holds the payout transaction, the invoices behind it, both signatures, the client's deposit and what Notara checked. The business sees exactly what the reviewer will see, names them, sets an end date, and sends a link with a six-digit code or a PDF.
4. **Everyone else sees nothing new.**

The same pack answers a smaller question: "I was paid at least 5,000 USDC between July and December", without clients or single amounts, for a landlord or a visa office.

**Where confidential intents are used.** In the core flow, as now: the client's payment lands in a private NEAR Intents balance, and the withdrawal leaves from it. The pack exists because of that private step.

**What confidentiality adds.** On a public chain you must show everyone everything. In a plain private balance you can show nothing. This gives one person the full chain for one payout.

## Honest limits

- The reviewer can check the client's deposit and the payout on BNB Smart Chain, and both signatures. **They can't check the step in between.** That the payout came out of this private balance rests on NEAR Intents' answer and on Notara's record, and which invoices it came from is the business's own statement, within what the Rust rule allows.
- Money taken out at near.com gets no pack.
- No exchange or bank has agreed to accept this. It is the paperwork they ask for, put together and checkable. They decide.
- Notara checks signatures, amounts and transactions. It doesn't check who somebody is, or that the work was real. It is not a zero-knowledge proof and not legal advice.
- The pack shows the client's wallet and deposit to the reviewer, because that is what gets asked. So the client has to agree first. Without that, the pack leaves both out and says so.
- It covers only money paid through Notara invoices.

## Concepts that were weighed

About 216 public repositories were read on 27 December, found by searching GitHub for this hackathon and for confidential intents. 51 of them mention NEAR Intents. The counts are word matches in their descriptions, so they show crowding, not quality.

| Concept | Others in this space | Verdict |
|---|---|---|
| **Paper trail for cashing out** | None of the entries read ties a payout to the invoices behind it. The nearest prove that one payment settled, or that both sides signed one receipt | **Build** |
| Proof of income | 5 mention it, none on NEAR Intents | Small mode of the paper trail |
| Private tab: top up once, then pay invoices in private | A few private wallets and pockets | Later. Strong, but needs three checks first |
| Stranger's view: how easily can someone match two payments | 24 of 51 on NEAR Intents mention it, and two do exactly this | Only one warning before a withdrawal |
| Private payroll or split | 57, 12 of them on NEAR Intents | Drop as a headline |
| Receipts for an auditor | 100 mention receipts | We have it. Not a headline alone |
| Agent with a private treasury | 37 of 51 on NEAR Intents | Drop |
| Sealed bids, private bounties | Several | Drop, too far from invoices |

This changes the first version of this file. It had put the stranger's view first, and that space is full.

**Outside the hackathon.** Privacy Pools and Railgun let someone prove that money didn't come from a flagged source. That is a different question: it says what the money is not, and an exchange asks what it is. Request Finance offers private payments through a partner that [holds the money](https://help.request.finance/en/articles/12958312-private-payments-overview), as search results describe it. The page itself didn't load.

## How it is built

| Part | Exists | New |
|---|---|---|
| Client's signature | The client already signs to open the invoice | Its own step on the invoice page, before or after paying, so the tested payment screen doesn't change |
| Choosing invoices | Paid invoices and withdrawals are stored | A link between them. A Rust rule for cover and no double use, with shared vectors |
| The pack | Receipt links with code, end date, preview and PDF | A new kind of link, with its own list of allowed fields in Rust |
| The payout on chain | "Paid out" is only the provider's word today | Read the payout on BNB Smart Chain, the way deposits are read. Which field names the transaction is only known after a real withdrawal |
| Checking it | Signatures are checked on the server | A page where the reviewer sees each check and its source |

**To decide before building.** A finished withdrawal is deleted after 30 days today. The pack needs the payout's transaction, amount and date for longer, up to a year like a paid invoice. The provider's terms on keeping history have to be read again for this.

## Later · Private tab

A client tops up once from a BNB wallet, then pays each invoice from a private balance that belongs to their own `0x` address. Practice quotes on 27 December priced every route it needs: 2 USDC from one private balance to another arrive as 2 USDC, in about 10 seconds. It needs a new rule for the signed text and a new rule for when it counts as paid, because no public transaction exists. Start only after three checks: a free sign-in with a real BNB wallet, the field names of one real text to sign, and what the public explorer shows.

## Order

The first real payment still comes first, on the code that is tested today. Few of the entries read say that real money has moved, and neither can we yet.

| Day | Building | Needs from the owner |
|---|---|---|
| 28 Dec | Terms page, support contact, menu link. The Rust rule that links a withdrawal to its invoices. The two free checks for the private tab | Support contact, a look at the terms, one free signature in the BNB wallet |
| 29 Dec | First real payment, 1–2 USDC, and the search for traces. After it, the client's signed statement | About 4 USDT and 0.001 BNB in the client's wallet, approval |
| 30 Dec | First real withdrawal, and reading its payout on chain. The origin pack | A separate approval |
| 31 Dec | The pack for that real withdrawal, or for a stand-in if a field is missing. The hosted site | Approval for production |
| 1 Jan | Homepage, demo, README and judge guide tell this story | A look at the new story |
| 2 Jan | Full rehearsal and fixes | Video, X post, HackQuest registration |

**When to stop.** If no real payment has worked by 30 December, everything else waits. If time runs short, cut in this order: the work-accepted signature, proof of income, the reviewer's check page. Submissions close on 15 January.

## The story for the judges

1. A client pays a private invoice from an ordinary BNB wallet. A stranger sees no business and no job.
2. The freelancer cashes out. The exchange asks where the money came from.
3. On a public chain they would open their whole wallet. With a private balance they would have nothing to show.
4. One link, one code: the reviewer sees the payout, the invoice, both signatures and the deposit.
5. Next to it, what everyone else sees.

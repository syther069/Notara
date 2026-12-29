# Notara in three minutes

A guide for judges of the BNB Privacy Hackathon, NEAR Intents track "Confidential Payments".

- **Simulation:** https://notara-sable.vercel.app/private-demo
- **Site:** https://notara-sable.vercel.app
- **What is new since the event began:** https://github.com/syther069/Notara/compare/e2768b0...main

## What it is

A small agency's clients pay from BNB Smart Chain. With Notara the agency signs an invoice that only one client's wallet can open. The client pays USDT, and the agency is credited exact USDC in its own **private NEAR Intents balance**.

<!-- after-pilot -->
**What confidentiality adds:** outsiders see no invoice, and can't see which business was paid or what for. The client's payment and any later withdrawal stay public on BNB Smart Chain.

<!-- after-pilot -->
> **Where it stands.** The simulation works today. The real screens are built and tested with a pretend wallet and provider, and switched off on the public site. No real private payment has been made yet, so what an outsider sees of one is our expectation, not a result.

## Do this, see that

Open the [simulation](https://notara-sable.vercel.app/private-demo). No wallet, no key, no money, about three minutes.

| | Do this | See that |
|---|---|---|
| 1 | You are a stranger. Press **Open with my wallet** | The link shows nothing: no amount, no names, no reason |
| 2 | **Next**. You are the client. Press **Open with my wallet** | The same link opens, with a note on who can read it |
| 3 | **Next**, then **Pay with my wallet** | Every amount before paying, what stays public, then "This invoice is paid" |
| 4 | **Next**. You are the agency. Press **Sign in with wallet** | 120 USDC in its private balance, and the invoice marked Paid |
| 5 | **Next**. You are a bystander | An ordinary payment and a private one side by side. "Which business" and "what for" are gone, the rest isn't |
| 6 | **Next**, then **Open the receipt** | The one payment the agency shows its accountant, and nothing else |
| 7 | **Next**, then **Open the report** | An exchange asks where a withdrawal came from. The report ties it to the paid invoice, says who vouches for each part, and says what the reader can't check |

## What is new, and what isn't

The baseline is [`e2768b0`](https://github.com/syther069/Notara/commit/e2768b010d00de85ebd74634cf61f72a9e61c4f8), the last commit before the event. [Compare it with today](https://github.com/syther069/Notara/compare/e2768b0...main).

| New | Before the event |
|---|---|
| Invoices encrypted in storage and locked to one BNB wallet | Payment links anyone can read |
| Credit to the merchant's own private NEAR Intents balance | Credit to a public NEAR account |
| Client sign-in and a payment screen for BNB Smart Chain | Paying a link from another chain through NEAR Intents |
| "Paid" only when NEAR Intents and BNB Smart Chain both prove it | A payment from another chain counts as paid when NEAR Intents says so |
| The money rules in one [Rust module](crates/payment-core) | Account check, send links, and a vault for AI agents on testnet |
| A receipt for both sides, and a link that shows one payment to one person who needs no wallet | |
| Withdrawing the private balance to BNB Smart Chain, signed and sent once, behind its own switch | |
| A report for one reviewer on where a withdrawal came from. The client is in it only if they agree | |
| A proof of earnings for one person: at least this much between two days, yes or no | |

NEAR Intents already settles every 1Click swap in private, so that alone isn't new.

## What is proven

<!-- after-pilot -->

| Claim | Evidence |
|---|---|
| A stranger or a wrong wallet learns nothing from the link | Tests on SQLite and Postgres, and by hand in a browser with a pretend wallet |
| The payment can't be changed between screen and wallet | Built in Rust, rebuilt in the browser and compared field by field. Tested with stand-ins |
| A merchant controls the private balance | A real NEAR wallet signed in on 23 December 2026 and signed a practice withdrawal. The balance was 0, and near.com showed the same |
| One receipt can be shown without the rest of the books | Tests on SQLite and Postgres: a stranger, a wrong person, an ended and an expired link all get the same answer |
| No part of an invoice explains two withdrawals, and what isn't explained is always said | Decided in Rust and enforced by the database. Tests on SQLite and Postgres, also with requests that cross |
| An exchange or a bank accepts the report | **Not proven.** Nobody there was asked |
| The price stays close to the invoice | Practice quotes from the live service on 24 December 2026: about 1.13% over it for 1, 2, 10 and 200 USDC |
| A stranger can't look the payment up at NEAR Intents | Checked for one unpaid quote on 23 December 2026. **Not checked for a paid one** |
| A real payment, its private credit and a real withdrawal | **Not proven yet** |

Each step, its tests and its open questions are in the [handoff](docs/CONFIDENTIAL_HANDOFF.md).

## Who can see what

- **Notara's server** can read private invoices, because it has to check the payment. They are encrypted in storage. It can't move money by itself, because that needs the agency's or the client's wallet to sign. The client does rely on it for the right payment address.
- **NEAR Intents** sees the client, the agency and the amount, but not what the payment is for. The private balance relies on it.
- **Anyone** can see the client's transfer on BNB Smart Chain, and a later withdrawal. Someone who compares amounts and times may still connect them.

The whole table is on [Privacy and its limits](https://notara-sable.vercel.app/docs/privacy).

## Run it yourself

You need Node.js 22.13 or later and Git.

```bash
git clone https://github.com/syther069/Notara.git
cd Notara
npm ci
npm --prefix web ci
npm run web:build
npm run serve
```

Open http://127.0.0.1:8787/private-demo. The tests also need [Rust](https://rustup.rs), because they build the payment rules first:

```bash
npm test
```

## Background: what Notara did before

These work on the site today, and their payments are public.

- **A real payment through an ordinary link.** On 9 November 2026 a client paid with ETH on Arbitrum, and exactly 0.1 USDC arrived in a public NEAR account. [Every transaction is linked](https://notara-sable.vercel.app/docs/mainnet-proof). It shows public settlement only.
- **A vault for AI agents** on NEAR testnet that refuses a tricked or hacked agent. [Ten attack tests](https://notara-sable.vercel.app/docs/attack-tests), and you can [run them on your own vault](https://notara-sable.vercel.app/agents/vault).
- **Ordinary payment links and the account check.** The [Quickstart](https://notara-sable.vercel.app/docs/quickstart) takes about five minutes with free test money.

Notara is a prototype and hasn't been audited.

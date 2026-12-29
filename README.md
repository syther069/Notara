<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/notara-logo-dark.svg">
  <img src="docs/assets/notara-logo-light.svg" alt="Notara" width="232" height="56">
</picture>

**Private invoices, paid from BNB Smart Chain.**

For small agencies whose clients pay in USDT · Credited in USDC in a private NEAR Intents balance

[![Checks](https://github.com/syther069/Notara/actions/workflows/ci.yml/badge.svg)](https://github.com/syther069/Notara/actions/workflows/ci.yml)
[![Status](https://img.shields.io/badge/status-prototype%2C_not_audited-c8a96a?style=flat-square)](#limits)
[![License: MIT](https://img.shields.io/badge/license-MIT-2a4a3a?style=flat-square)](LICENSE)

[**Simulation**](https://notara-sable.vercel.app/private-demo) · [**Judge guide**](JUDGE.md) · [**Documentation**](https://notara-sable.vercel.app/docs) · [**Architecture**](docs/ARCHITECTURE.md)

</div>

> [!TIP]
> **Judges:** open the [simulation](https://notara-sable.vercel.app/private-demo). It needs no wallet, no money and about three minutes. [JUDGE.md](JUDGE.md) says what to look for.

## What it is

A small agency invoices a client. The client pays USDT from their own wallet on BNB Smart Chain. The agency is credited exactly the invoiced USDC, in its own private balance on NEAR Intents.

<!-- after-pilot -->
With an ordinary payment link, anyone who knows the agency's account can read every payment it receives. A private invoice changes that:

| What a bystander can find out | Ordinary link | Private invoice |
|---|---|---|
| Which wallet paid, how much and when | Visible | Visible |
| Which business was paid | Visible | **Hidden** |
| What it was for | Visible to anyone with the link | **Hidden** |
| A later withdrawal to BNB Smart Chain | n/a, the money is already public | Visible: address, amount and time |

<!-- after-pilot -->
The private column is what we expect, and **it is not proven with a real payment yet**. Someone who compares amounts and times may still connect the two sides. NEAR Intents sees both sides and the amount. Notara's server can read the invoice, because it has to check the payment. More on [Privacy and its limits](https://notara-sable.vercel.app/docs/privacy).

## How it works

1. **Sign it for one wallet.** The agency enters the client's BNB address, the amount and what it's for. Its NEAR wallet signs those exact words.
2. **Only that client can open it.** They sign a short message with that wallet. Anyone else with the link sees nothing about the invoice.
3. **They pay in USDT.** They see every amount first, then send one transfer to a one-time address from NEAR Intents. They don't need a NEAR account.
4. **The agency is credited in private.** The invoice shows Paid only when NEAR Intents and BNB Smart Chain both prove it.

**And when someone asks.** Privacy is hard to keep when an exchange or a bank wants to know where a withdrawal came from. The agency can answer that one question for that one person: a report that ties the withdrawal to the paid invoices behind it, opened with a link and a code. It says who vouches for each part and what isn't explained. The client is in it only if they signed that they agree.

## What is ready

<!-- after-pilot -->

| | State |
|---|---|
| The simulation | Works today, for anyone |
| Locked invoices, sign-in for both sides, the payment screen, "Paid" on full proof | Built, tested with a pretend wallet and provider. **Switched off on the public site** |
| Signing in with a NEAR wallet and reading a private balance | Done with a real wallet on 23 December 2026. The balance was 0 |
| Prices from NEAR Intents | Practice quotes from the live service on 24 December 2026 for 1 to 200 USDC, about 1.13% over the invoice |
| Withdrawing to BNB Smart Chain | Built, tested with stand-ins, and behind its own switch, which is off. A rehearsal with real terms and a signing test works without it. The balance can also be moved at near.com with the same wallet |
| A receipt for both sides, and showing one payment to one person, such as an accountant | Built, tested with stand-ins. The person needs a link and a code, and no wallet |
| A report on where a withdrawal came from, the client's statement, and a proof of earnings | Built, tested with stand-ins. No exchange or bank was asked whether it accepts one |
| A real payment from start to finish | **Not done yet** |

## What is new

Built for the NEAR Intents track "Confidential Payments" of the [BNB Privacy Hackathon](https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon). The baseline is [`e2768b0`](https://github.com/syther069/Notara/commit/e2768b010d00de85ebd74634cf61f72a9e61c4f8), the last commit before the event, from 14 November 2026.

**[Compare the baseline with today](https://github.com/syther069/Notara/compare/e2768b0...main)**


| New since the baseline | Where |
|---|---|
| The money rules, in one Rust module that the server runs as WebAssembly | [crates/payment-core](crates/payment-core) |
| Merchant sign-in to a private NEAR Intents balance | [server/private-session.ts](server/private-session.ts), [web/src/pages/PrivateBalance.tsx](web/src/pages/PrivateBalance.tsx) |
| Encrypted invoices, locked to one BNB wallet | [server/private-invoice.ts](server/private-invoice.ts), [server/private-store.ts](server/private-store.ts), [server/private-client.ts](server/private-client.ts) |
| Prices, the one-time address and the payment screen | [server/private-quote.ts](server/private-quote.ts), [web/src/components/app/PrivatePay.tsx](web/src/components/app/PrivatePay.tsx) |
| "Paid" from two sources that agree | [server/private-settle.ts](server/private-settle.ts), [crates/payment-core/src/evidence.rs](crates/payment-core/src/evidence.rs) |
| Receipts, and a link that shows one of them to one person | [server/private-receipt.ts](server/private-receipt.ts), [crates/payment-core/src/receipt.rs](crates/payment-core/src/receipt.rs) |
| Withdrawals that are signed and sent once, and a rehearsal | [server/private-withdrawal.ts](server/private-withdrawal.ts), [crates/payment-core/src/payout.rs](crates/payment-core/src/payout.rs), [server/withdrawal.ts](server/withdrawal.ts) |
| The report on a withdrawal, and the proof of earnings | [server/private-origin.ts](server/private-origin.ts), [server/private-earnings.ts](server/private-earnings.ts), [crates/payment-core/src/origin.rs](crates/payment-core/src/origin.rs) |
| The simulation | [web/src/pages/PrivateDemo.tsx](web/src/pages/PrivateDemo.tsx) |
| Automatic checks on every pull request | [.github/workflows/ci.yml](.github/workflows/ci.yml) |

**What existed before:** payment links signed by the merchant's wallet, paying them from another chain through NEAR Intents, the account check, send links, and the vault and registry contracts for AI agents on NEAR testnet.

NEAR Intents already settles every 1Click swap in private, so that alone isn't new. New here are the invoice locked to one client's wallet, the credit to the merchant's own private balance, and explaining one withdrawal to one person without opening the rest of the books.

## Who is trusted with what

| Who | Can | Can't |
|---|---|---|
| The agency's NEAR wallet | Sign invoices, read the private balance, sign a withdrawal | |
| The client's BNB wallet | Open its one invoice and pay it | See other invoices or the balance |
| Notara's server | Read private invoices, ask NEAR Intents for prices and status, tell the client which one-time address to pay | Move money by itself. That needs the agency's or the client's wallet to sign |
| NEAR Intents | See both sides and the amount, carry out the swap, hold the private balance | See what the payment is for |
| Everyone else | See the transfer on BNB Smart Chain | Open the invoice |

Private records are encrypted in storage. Losing the server's storage key loses them. The design and its data flows are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), and every step with its evidence is in the [handoff](docs/CONFIDENTIAL_HANDOFF.md).

## Run it

You need **Node.js 22.13 or later** and Git.

```bash
git clone https://github.com/syther069/Notara.git
cd Notara
npm ci
npm --prefix web ci
npm run web:build
npm run serve
```

Open http://127.0.0.1:8787/private-demo. No key and no wallet needed.

The tests build the payment rules first, so they also need [Rust](https://rustup.rs):

```bash
npm test
cargo test
npm run test:screens
```

The last one clicks through the private payment screens. It needs the built website and Microsoft Edge. Wallets and payment services are stand-ins, so no money moves.

On Windows, set `AWS_LC_SYS_PREBUILT_NASM=1` before `cargo test`. The real private screens stay off until the server gets its [settings](https://notara-sable.vercel.app/docs/run-locally#private-payments-on-your-machine).

## Also in Notara

These came first and work on the site today. Their payments are public.

| | What it does | Try or read |
|---|---|---|
| **Ordinary payment links** | A USDC link signed by the merchant's wallet. Clients pay from a NEAR wallet or, on mainnet, from another chain | [Get Paid](https://notara-sable.vercel.app/get-paid) · [Payment links](https://notara-sable.vercel.app/docs/payment-links) |
| **Account check** | Reads a NEAR account's history and reports before you pay, and answers ALLOW, WARN or BLOCK with reasons | [Check an account](https://notara-sable.vercel.app/agents/check) · [Signals](https://notara-sable.vercel.app/docs/signals) |
| **Send links** | USDC as a link that someone without a wallet can claim. Testnet only | [Send links](https://notara-sable.vercel.app/docs/send-links) |
| **Vault for AI agents** | A NEAR contract that pays only with a signed verdict and within its limits, even if the agent is hacked. Testnet only | [Vault Console](https://notara-sable.vercel.app/agents/vault) · [Attack tests](https://notara-sable.vercel.app/docs/attack-tests) |

**Older proof.** On 9 November 2026 a client paid an ordinary link with ETH on Arbitrum, and exactly 0.1 USDC arrived in a public NEAR account: [deposit](https://arbiscan.io/tx/0x0df6ead66cb171ca58fd0353c629fb6b8aee038c43d1bac177e123734c8a6bab), [delivery](https://nearblocks.io/txns/BX4uoqWgo1SGJXrEuuba7qvq8rgDGw8rvdx7Gy95WxPb), [all four transactions](https://notara-sable.vercel.app/docs/mainnet-proof). **It shows public settlement only.** It says nothing about private payments.

Contracts on NEAR testnet: vault [`spend-vault.agentspend-1104-p6zw.testnet`](https://testnet.nearblocks.io/address/spend-vault.agentspend-1104-p6zw.testnet) and registry [`registry.agentspend-1104-p6zw.testnet`](https://testnet.nearblocks.io/address/registry.agentspend-1104-p6zw.testnet). No Notara contract is on mainnet. Private payments need none.

## Limits

> [!WARNING]
> Notara is a prototype and has **not** had an independent security audit. Don't use it with meaningful funds.

- One route: USDT on BNB Smart Chain to USDC on NEAR, 200 USDC at most for each invoice.
- A private invoice can't be edited. The business can cancel it while no payment was started. A client who misses the time to pay can start again about 20 minutes later.
- A payment that doesn't match its invoice waits for a person, and Notara has no screen for that yet.
- An account check reflects the evidence it found. It isn't proof that anyone is safe or malicious.

## Project structure

```
crates/      rules for private payments (Rust, run by the server as WebAssembly)
server/      backend API, private payments in private-*.ts
web/         website, app, simulation and documentation
passport/    account checks and verdict signing
contracts/   vault and registry contracts (Rust)
agent/       demo AI agent and attack demo
scripts/     builds, checks, testnet setup, owner commands
docs/        architecture, and the plan and log of the private payments work
```

## History

Notara was first built for the NEAR Hackathon in November 2026, in the tracks Real-World Money, AI Security & Defense and Open Innovation. The first commit is dated 4 November 2026. [How it met those briefs](https://github.com/syther069/Notara/blob/e2768b0/web/src/docs/pages/hackathon.tsx) is kept as it was.

## Built with

React, Vite, Tailwind CSS, Rust, NEAR Intents (1Click API), near-api-js, near-sign-verify, NEAR Connect and Neon Postgres. UI components adapted from HeroUI, SmoothUI, Vengeance UI and Skiper UI; icons from Iconoir. Parts of the code, tests and documentation were written with an AI coding assistant and reviewed by the author.

## License

[MIT](LICENSE). Use, copy, modify and share it freely, including commercially, as long as the copyright notice stays. No warranty.

## Author

Built by [**Syther**](https://x.com/SYther069). Thanks to [NEAR](https://near.org), [NEAR Intents](https://docs.near-intents.org), [NEAR AI Cloud](https://docs.near.ai), [FastNear](https://fastnear.com) and [Circle](https://www.circle.com/usdc).

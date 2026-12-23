# Notara confidential payments

Implementation plan • 21 December 2026, order revised 23 December 2026 • Confidential Payments nomination

Start a session with the [handoff](CONFIDENTIAL_HANDOFF.md). Use the [PR and release runbook](CONFIDENTIAL_RELEASES.md) for every numbered step. This plan describes future work. No funded confidential payment has been verified.

## What a successful payment looks like

A small agency signs a 10 USDC invoice for a specific client. The client opens it with their BNB Smart Chain wallet, checks the payee and pays USDT on chain 56. The agency can see the exact USDC credit in its own Confidential Intents balance, give its client a receipt and authorize a withdrawal to BSC. A visitor with only the link sees no invoice details. The customer never needs a NEAR account.

The value to demonstrate is the absence of an immediate, individual public merchant payout and the ability to disclose one payment without displaying the rest of the merchant's books. BSC deposits and eventual withdrawals remain public. Amounts, addresses and timing may permit correlation. Notara processes settlement metadata. The provider can see transaction data. Never promise anonymity, unlinkability, or that a signed quote proves private execution.

## Competition and scope

- [HackQuest track and judging](https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon) requires Confidential Intents in the core flow and a demonstrable privacy benefit. Enter **Confidential Payments**. Use a real BSC payer and show the BSC return path. The posted NEAR brief does not require a new Solidity or NEAR contract.
- [BNB Chain schedule](https://www.bnbchain.org/en/blog/introducing-the-bnb-chain-privacy-hackathon-with-65-000-in-base-prizes) lists 15 January 2027, 23:59 UTC as the closing time (16 January, 05:29 IST). Target 12 January. Recheck both pages before submitting. Provide the codebase, running app, introductory X post and video pitch. Verify registration and eligibility for an existing project with the organizer. The previous November application, dates, tags and submission endpoint do not apply.
- **Judged on** a distinctly new use of confidential intents, a clear target user, and a working flow that is ready to use today. The NEAR brief says nothing about projects that existed before the event, so the owner must ask the organizer and confirm registration.
- Preserve the pre-event baseline and list only this event's contributions. Existing work includes signed links, public 1Click, FastNEAR checks, BSC wallet support and the testnet vault/registry. The Arbitrum proof in the old judge guide demonstrates public settlement only.
- Every 1Click swap has settled privately since 27 October 2026, so private settlement alone is not new. Originality evidence is the merchant's private balance, an invoice locked to one client wallet, and a receipt that proves one payment without showing the rest. Real-world evidence is one agency and one payer completing a job invoice. Readiness evidence is a reproducible demo, recovery from interrupted checkout, negative tests and a documented withdrawal.
- Exclude changes to agent authority, spending caps, payroll, send links, broad token selection, additional chains, public invoice registries and new custody. Keep ordinary invoices and their signatures compatible. Feature flags default off.

## How far the evidence goes

Prior production dry runs returned HTTP 201 for BSC USDT → NEAR USDC, public controls, basic and advanced confidential quotes, exact output to both destination types, and the opposite direction from a confidential balance. The second series checked 17 quote signatures. The direct route quoted 10.109643 USDT including the input buffer for 10 USDC in one sample. These are observations, never acceptance thresholds. Example recipients do not establish ownership, accessibility or withdrawal rights.

| Question | Evidence required before release |
|---|---|
| Can this merchant control the account? | Named wallet login, correct signer mapping, separate authenticated balance read, second login after logout and an independently usable exit path. |
| Can a specific invoice be credited? | A funded attempt tied to one unique quote, provider success, matching asset, amount and destination, and observed credit in an isolated merchant account. Balance changes alone cannot identify an invoice. |
| Can the merchant get the funds back? | Successful authorized withdrawal, verified BSC token transfer and reconciled remaining balance. |
| What can an outsider learn? | Compare the public checkout with confidential checkout using synthetic business data. Inspect both chains, public provider lookup by deposit address, Notara endpoints and browser storage. Record limitations even when inconvenient. |

**What the public explorer shows.** On 23 December 2026 one page of the [NEAR Intents Explorer](https://explorer.near-intents.org/) was read without a key. Deposits into private balances listed the sender, input amount, deposit address and time, with no recipient. Private withdrawals listed the recipient, output amount and time, with no sender. This is an observation of other people's entries, not a test of our route. Until CP-04.4 confirms it, the promise is limited to "outsiders can't see which business you paid, or what for".

## Architecture decisions

| Layer | Decision and integration point |
|---|---|
| Web | Keep React 19, Vite, TypeScript, HTML, Tailwind 4 and existing CSS. Extend [GetPaid](../web/src/pages/GetPaid.tsx), [Pay](../web/src/pages/Pay.tsx), [Invoice](../web/src/pages/Invoice.tsx) and [Dashboard](../web/src/pages/Dashboard.tsx). Preserve existing routing and design. |
| Wallets | Keep [NEAR Connect and the local React provider](../web/src/lib/wallet.tsx), near-api-js v7 and NEP-413. Test Intear first, then HOT and Meteor where supported. Preserve [EIP-1193 payment helpers](../web/src/lib/evm.ts) for BSC. Use a maintained SIWE verifier for the client. No additional login provider or wallet state library unless a documented capability is missing. |
| Server | Keep [Node routes](../server/index.ts), [Vercel function](../scripts/build-vercel.mjs), SQLite locally and Neon Postgres in hosted environments. Use the official 1Click TypeScript SDK on the server for quotes, status and signature verification. Build the empty sign-in intent and its versioned nonce to the documented layout, pinned by test to the Intents SDK's output. Use 1Click's generate and submit endpoints for confidential withdrawals. The Intents SDK is not installed (see the CP-01.2 decision in the [handoff](CONFIDENTIAL_HANDOFF.md)). Pin tested versions and commit lockfiles. |
| Rust | Add a pure Rust workspace crate at `crates/payment-core` for route validation, checked amounts, allowed settlement transitions and receipt field selection. Compile for native tests and server-side WebAssembly. Keep I/O, SDK verification, sessions, storage and wallet dialogs outside Rust. Make the Rust decision mandatory on confidential routes. |
| Contracts and data | Retain near-sdk-rs, cargo-near, near-cli-rs and the existing vault and registry. Use near-mock for quick contract regressions and near-sandbox for integration checks. Keep FastNEAR RPC/index data and NearBlocks for public NEAR evidence. Use BscScan for the public BSC legs. No public chain, IPFS or permanent archive for invoices, keys or receipts. |

The stack list offers alternatives. Next.js migration, extra hooks, Chain Signatures, Privy, additional RPC vendors and new indexing infrastructure have no required role here. A public contract would expose metadata and cannot independently observe private settlement. The new Rust module enforces application policy, with no claim of on-chain enforcement.

### Proposed data and trust boundaries

1. **Merchant** signs a versioned invoice containing a unique ID, environment, payee, verified confidential account, allowed client, asset IDs, integer amount, mode, due date, expiry and encrypted-content commitment. Bind the exact purpose and schema version. Reject unsigned confidential links, replay and any downgrade. A signature proves wallet control, not business legitimacy.
2. **Client** proves control of the bound EVM address with a single-use, short-lived challenge scoped to domain, URI, chain and invoice. The deposit still needs an explicit wallet transaction. Verify actual sender, token, amount and destination before attributing the payment to that client. An authenticated viewer alone does not prove who funded a deposit.
3. **Notara** stores private records separately from the legacy public invoice document. Prefer dedicated tables for invoices, attempts, challenges, grants and minimal receipts. Use opaque random IDs, unique attempt and settlement references, atomic transitions and separate read models for payer, merchant and shared views. No public invoice serialization by object spreading.
4. **Provider** receives only required route/account data including the actual originating wallet, never business descriptions. Keep partner credentials server-only and wallet sessions scoped to one user. Never mutate a shared SDK authorization token per request. Keep full responses ephemeral, enforce the [API terms](https://docs.near-intents.org/security-compliance/terms-of-service) retention rule including its narrow transaction-history exception, and resolve disputes or retention conflicts with the provider before launch.
5. **Sensitive text** stays encrypted in storage. For end-to-end encryption, pre-enroll both parties' device encryption keys, prove wallet binding and verify key fingerprints. Use an established envelope-encryption library with authenticated encryption, a fresh key per invoice and separately wrapped copies. Bind invoice ID and version, check the signed commitment, and test recovery on a second device. Never derive encryption keys from wallet signatures. If enrollment or recovery is infeasible, ship restricted access and managed encryption at rest with an explicit server-readable disclosure. Never label that fallback end-to-end encrypted.

## Implementation sequence

Each phase has one PR. Execute numbered steps in order, test and review each step, then run the full release checks. A failed exit check leaves that phase open. Start each new branch from the merged predecessor. Dates are scheduling targets for one developer, subject to wallet compatibility, review and provider access.

**Order revised on 23 December 2026, approved by the owner.** The first real payment moves from CP-07 to CP-04.4, because CP-05 needs to know what the provider really returns and four days before the deadline is too late to learn it. Receipt sharing (CP-06.3) is now required. Build only what paying, the receipt and the withdrawal need.

### CP-00 · Baseline and safeguards · Dec 21–22

1. Record the actual upstream SHA and the last pre-event commit separately. Inventory existing public checkout, old demo evidence and current worktree changes. Record hackathon eligibility status and open questions. Confirm plan files are included explicitly.
2. Reproduce the current build and tests in a clean checkout. Add CI for both npm installs, Rust, package and Vercel build checks. Use synthetic fixtures only on PRs. Add a default-off capability switch, an incident switch for new deposits and a release checklist. Separate reads and withdrawals from the deposit switch.
3. Document the data map, provider terms, permitted test accounts and reviewer responsibilities. Cover screening, sender identification, user disclosures, binding terms, support and branding under sections 2–4 and 7 before making live checkout available.

**Exit:** green baseline, legacy routes unchanged, no production secrets in CI, no confidential payment action enabled. Record any pre-existing failures rather than reducing coverage.

### CP-01 · Prove merchant control and the exit path · Dec 22–24

1. Isolate the 1Click adapter from [checkout.ts](../server/checkout.ts). Implement a dry-only compatibility test for the seven groups in the handoff. Fetch live token metadata and check exact asset IDs and decimals. Test wrong credentials, timeout, mode downgrade and malformed responses with fixtures.
2. Connect a merchant via NEAR Connect. Check account and key registration on `intents.near` before using a named NEAR signer. Explain any required `add_public_key` transaction and obtain wallet approval separately. Use an empty authenticated intent, the current salt read from `intents.near` and versioned timestamp nonce. Keep app login and provider login distinct. Prove session isolation, refresh, expiry and logout. Read the precise USDC balance.
3. Prototype the withdrawal flow with a simulated payload and merchant consent screen. Confirm signer support, supported account format and an independent recovery/withdrawal procedure before accepting money. Check which status fields are actually visible on a confidential attempt. Keep transaction history optional because access is restricted.

**Exit:** a controlled merchant can reconnect and read the same balance. Capture a dry direct quote and return quote for that account. If the NEAR wallet cannot control the destination, block deposits. Evaluate a merchant-owned EVM Intents account with separate signed binding only through a documented design revision. Never use an operator key.

### CP-02 · Rust payment core · Dec 24–27

1. Add the workspace member, versioned request and decision types, decimal-string conversion to checked unsigned integers and typed errors. Include asset ID, decimals, source network, destination type, recipient, refund address, mode, validity, exact output and maximum input. Reject unknown values and numeric overflow. No floats or lossy JS numbers.
2. Implement deterministic state transitions from normalized evidence and field permissions for receipts. Pass current time explicitly. Require the adapter's verified quote result and independently compare the mode and fields. Expose reason codes without secret data. Test Rust with boundary values, stale updates, replay, wrong account, wrong mode and randomized event order.
3. Build a pinned wasm-bindgen Node target and a thin TypeScript adapter. Generate the artifact before server bundling, include the WASM and loader in the Vercel function or embed bytes at build time. Verify clean Linux deployment builds with the pinned Rust toolchain. If the host lacks Rust, use a trusted CI prebuild and deploy that exact tested output. Smoke-test a cold start and measure bundle size. No duplicate TypeScript policy fallback.

**Exit:** identical decisions from native Rust, Node WASM and the packaged function on shared vectors. A missing or incompatible artifact disables confidential actions while standard links still work.

### CP-03 · Protected invoices and client access · Dec 27–30

1. Extend [db.ts](../server/db.ts) with additive migrations for the private records, transactional uniqueness and expiration jobs. Add dedicated routes under `/api/confidential` with authenticated responses, no-store and no-referrer handling. Authorize before lookup side effects, quote, polling or export. Prevent enumeration. Keep legacy public IDs outside this namespace.
2. Extend [merchants.ts](../server/merchants.ts) and [nep413.ts](../server/nep413.ts) with the new signed schema. Implement BSC wallet challenges, secure sessions, replay prevention, CSRF checks and account-switch invalidation. Test cross-tenant reads, replay, expired tokens and copied URLs. Establish the encryption choice and recovery behavior described above.
3. Add creation, locked link and authorized detail screens. Isolate from [public invoices](../server/invoices.ts), merchant totals, CSV, [notifications](../server/notify.ts), local activity, previews and analytics. Keep sensitive fields out of logs, query strings, browser persistence and exception messages. Ensure old payment routes cannot accept a confidential ID.

**Exit:** authorized client and merchant see the signed terms. A stranger with the URL, a second merchant and a stale session learn no amount, identities, description, status or transaction references. Test on both databases, including recovery and wrong-key behavior.

### CP-04 · Exact-output BSC checkout and first real payment · Dec 24–29

1. Require the real owner, current signed terms, authenticated payer, valid risk decision and tested merchant account before quoting. Preserve [risk limits](../passport/policy.json), including the 200 USDC hard ceiling and mainnet warnings. Explain unavailable signals honestly. Treat public token storage registration separately from confidential account readiness. No elevated limits for demos. Limit how often anyone can ask for sign-ins, quotes and withdrawal previews, because each can use the partner key's quota.
2. Lock the first route to BSC 56 USDT (18 decimals, `nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near`) → [native NEAR USDC](../passport/src/assets.ts) (6 decimals). Use ORIGIN_CHAIN deposit and refund, authenticated payer refund address, EXACT_OUTPUT, CONFIDENTIAL_INTENTS recipient and explicit basic mode. Keep advanced as a tested capability without claiming stronger guarantees. Verify SDK signature and match the response to the requested policy in Rust before showing deposit instructions.
3. Add the BSC wallet transaction preview with exact output, required deposit, minimum input, buffer, gas, deadline, refund and disclosure. Recheck account and network on confirmation. Use one active quote per signed invoice and payer. Validate contract, calldata and integer units. Hide public alternatives and enforce this on the server. Require separate explicit feature enablement for funded operations.
4. **First real payment.** Start only after the four CP-01 exit checks pass and the owner approves the wallets, the amount (1–2 USDC) and the fees. Run locally, with production off. Pay one invoice from a controlled BSC wallet. Record the status values and field names the provider returns, and check the exact credit in the merchant's private balance. Then, without a key, search the public explorer and `/v0/status` by deposit address, sender and merchant account. If the merchant account appears in any of them, stop and redesign. Finally move the money out at near.com, which proves the exit that doesn't depend on Notara.

**Exit:** a mocked 10 USDC checkout produces exactly 10,000,000 output units. Wrong network, public fallback, changed refund, stale quote, unexpected memo, forged quote, duplicate clicks and signature rejection cannot produce an unsafe send. Cold reload resumes the existing attempt safely. One real payment is credited, not linked to the merchant in public lookups, and taken out again.

### CP-05 · Settlement, reconciliation and receipts · Dec 29–Jan 1

1. Poll status by deposit address and memo when returned. Use persisted attempt IDs, capped retries with jitter, guarded background reconciliation independent of an open tab, and idempotent writes across concurrent Vercel invocations. Preserve attempts when a quote expires. Never assume expiry means no late deposit. Before 24 hours, flag unresolved cases for the owner. Purge transient API payloads within the allowed window, including caches and logs. Keep only permitted history fields and Notara-originated state. Test the 24-hour boundary with a fake clock. If essential recovery references cannot be retained lawfully, resolve this with the provider before allowing deposits.
2. Map evidence using the state rules below and the real fields recorded in CP-04.4. Require the original bound quote, verified provider status source, exact output and destination. If fields are unavailable, show pending review rather than Paid. Check concurrent same-amount invoices, interrupted polling, partial deposits, refunds, late success, duplicate success and reused references.
3. Deliver a minimal protected receipt to the parties. Label merchant signature, provider-reported settlement, Notara's checks and observed balance separately. Avoid public payout links for a private credit. Keep refund receipts separate. Allow a merchant to share one redacted receipt only after CP-06 controls are in place.

**Exit:** exactly one paid transition and receipt per invoice under concurrent writes in SQLite and Neon. A balance delta alone cannot mark an invoice paid. One provider event cannot settle two invoices. Closed browser recovery works. The expiry test preserves the unresolved state, blocks duplicate payment and leaves an approved support path without retaining raw payloads.

| Provider or local evidence | Required result |
|---|---|
| PENDING_DEPOSIT | Await payment. Show unexpired instructions only. |
| KNOWN_DEPOSIT_TX or PROCESSING | Lock further sends and continue reconciliation. |
| INCOMPLETE_DEPOSIT | Show provider instructions or refund expectation. Never auto-send a top-up. |
| SUCCESS and matching evidence | Atomically settle the invoice and record the winning attempt. |
| REFUNDED or FAILED | End that attempt. A retry requires reconciliation of earlier attempts and a fresh explicit action. |
| Timeout, unknown status, conflicting evidence, late or duplicate deposit | Hold for reconciliation. Preserve existing paid state. Escalate discrepancies without issuing a second credit or auto-refund. |

### CP-06 · Merchant withdrawal and controlled disclosure · Jan 1–5

1. Display private balances only to the authenticated account owner. Quote CONFIDENTIAL_INTENTS USDC → DESTINATION_CHAIN BSC USDT with EXACT_INPUT and refund inside the same confidential account. Show amount, minimum output, destination, fees, public visibility and expiry. Warn that taking out the same amount soon after a payment can link the two. Require fresh confirmation.
2. Generate the intent server-side using the bound withdrawal quote. Decode and check the signer, verifier, token, amount, destination binding via quote, allowed actions, nonce and deadline before wallet signing. Reject extra actions. Submit the unchanged wallet-signed intent once. Reconcile unknown results before retry. Test cancellation, insufficient balance, wrong signer, expired intent, interrupted submission and duplicate requests.
3. **Required.** Add expiring, revocable receipt grants scoped to one receipt and an allowlist of fields. Use a specified viewer and require authentication. Store only token digests, prevent referrer leaks and caching, show the merchant a preview and explain that downloaded copies cannot be revoked. Keep access to the underlying invoice and other receipts separate. The case to show is a merchant proving one payment to an accountant without opening the rest of the books.
4. **Stretch, only after CP-07.** Let a client pay from their own private balance, topped up earlier, using the same signing steps as the withdrawal. That could also hide the sender and amount of each payment. The provider's docs suggest it is possible with `CONFIDENTIAL_INTENTS` on both sides. Not tested. Start with a dry quote.

**Exit:** mocked withdrawal succeeds only for the controlling merchant and matches the permitted route. A revoked or expired grant discloses nothing. Keep withdrawal available for existing funds when pausing new payments, with a separate emergency response if withdrawal integrity fails.

### CP-07 · Full pilot and operational review · Jan 5–8

1. Rehearse the full flow using synthetic data in a non-production environment. Run wallet and mobile checks. Test the packaged function, migrations, cleanup, server restart and rollback. Confirm transaction evidence, fee terms, recovery and support path. Keep production disabled by default.
2. Repeat the payment through the finished product, this time with the receipt and Notara's own withdrawal. With explicit authorization for the network, wallets, asset, maximum spend and fees, use dedicated controlled accounts and the smallest viable invoice (target 1–2 USDC). Re-quote first. Require wallet approval for each on-chain action. No live funds in CI. Compare pre/post balances, deposit sender, status, credited asset and amount. Reconnect independently, then withdraw to the approved BSC address and check the actual transfer and residual balance.
3. Inspect public discoverability using only owned demo data. Check the 1Click status lookup and the NEAR Intents Explorer with the public deposit reference, chain explorers, logs, public invoice endpoints, merchant stats, notifications and exports. Record what remains visible. Never publish the pair of legs for a real client. If the check fails, pause new deposits, reconcile existing funds and document the limitation before any further pilot.

**Exit:** funded credit and withdrawal evidenced, failure cases tested and reviewer signs off on remaining disclosures. If blocked, leave the feature disabled and describe the demonstration as simulated or quote-only. No public route substitution.

### CP-08 · Judge experience and release · Jan 8–12

1. Provide a clearly labeled, no-money demo and separately redacted proof of the official funded run. Show a copied link denied, payer approval, private credit, restricted receipt and merchant-controlled exit. Compare what a bystander sees for ordinary and confidential payment.
2. Make private payments the main story on the homepage, README, JUDGE.md and the web documentation, which still describe the November event. State what is new since 15 December. Include provenance, setup, trust boundaries, evidence, reviewer checklist, incident steps and limitations. Include a pinned source commit and distinguish the old testnet agent flow. Verify a new visitor can complete the demo without keys.
3. Verify all four HackQuest links, sponsor requirements and event deadline. Prepare post and video materials for owner review. Obtain explicit permission before publishing, contacting organizers or submitting. Record submission confirmation separately.

**Exit:** fresh install and full review pass, evidence is sanitized, links work signed out, track eligibility is resolved and the release tag points to the approved merged commit. Reserve Jan 13–15 for fixes. If time is short, cut CP-06.4, then secondary wallet coverage. Keep receipt sharing, ownership, confidentiality, reconciliation, safe exit and truthful evidence mandatory.

## Official implementation references

- [NEAR web app and wallet provider](https://docs.near.org/web3-apps/quickstart) · [Rust tooling and CLI](https://docs.near.org/smart-contracts/quickstart) · [unit tests](https://docs.near.org/smart-contracts/testing/unit-test) · [near-sandbox and near-mock](https://docs.near.org/smart-contracts/testing/integration-test)
- [1Click SDK](https://docs.near-intents.org/integration/distribution-channels/1click-api/sdk) · [partner vs user authentication](https://docs.near-intents.org/integration/distribution-channels/1click-api/authentication) · [wallet registration and empty login](https://docs.near-intents.org/api-reference/user-auth/authenticate-user-with-signed-data) · [balances](https://docs.near-intents.org/api-reference/account/get-user-token-balances) · [history restrictions](https://docs.near-intents.org/api-reference/account/get-transaction-history)
- [Confidential swaps](https://docs.near-intents.org/integration/distribution-channels/1click-api/quickstart/confidential-swaps) · [quote fields](https://docs.near-intents.org/api-reference/oneclick/request-a-swap-quote) · [signature verification](https://docs.near-intents.org/integration/distribution-channels/1click-api/verify-quote-signature) · [exact output](https://docs.near-intents.org/integration/distribution-channels/1click-api/swap-types) · [status](https://docs.near-intents.org/api-reference/oneclick/check-swap-execution-status) · [signed withdrawals](https://docs.near-intents.org/integration/distribution-channels/1click-api/quickstart/signed-intent-execution)
- [Official network availability](https://docs.near-intents.org/integration/distribution-channels/1click-api/quickstart/introduction) · [fees](https://docs.near-intents.org/resources/fees) · [API terms including confidential fees](https://docs.near-intents.org/security-compliance/terms-of-service). Confirm the active confidential fee separately from public stablecoin pricing. Do not assume an app fee or revenue share.

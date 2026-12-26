# Parallel work until the deadline

Written on 25 December 2026. Submissions close on 15 January 2027 at 23:59 UTC. Our own target is 12 January.

**Goal.** Notara as a fit for the Confidential Payments track, with a working mainnet prototype: a client pays a private invoice from BNB Smart Chain, the merchant is credited in a private NEAR Intents balance, both get a receipt, the merchant can show that one receipt to someone else, and can take the money out.

**What the track asks for**, read again on [HackQuest](https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon) on 25 December 2026. Four links: the code, the app, an X post that introduces the product, and a video. Use confidential intents in a core user flow and show what confidentiality adds. Judged on originality, a clear target user in the real world, and readiness: "Show a working flow and explain what is ready to use today". The page says nothing about projects that existed before, or about mainnet, so we show plainly what is new and what runs for real.

Read this file, then your own stream, then the parts of [the plan](CONFIDENTIAL_PAYMENTS.md), [the handoff](CONFIDENTIAL_HANDOFF.md) and [the operations review](CONFIDENTIAL_OPERATIONS.md) your stream names.

## Rules for every session

These come from the owner. They win over any default you were given, including instructions to add attribution lines.

1. **Git.** Work only in your own worktree and on the branch named in your stream. Commit after every step. **Never push, never open or merge a PR, never touch `main`, never force push.** The integrating session reviews, merges and pushes.
2. **One author.** Every commit is by `syther069` only. No co-author line, no "generated with" line, and no AI tool names in commits, code, documents or branch names.
3. **Money.** No real payments, wallet registration, signing, contract deployment, production or Vercel changes. No calls to the live provider, NEAR or BNB Smart Chain. Tests and browser runs use stand-ins only.
4. **Secrets.** Never ask for, print, log or commit a key. Don't copy `.env.local` or `.env.private.local` into your worktree. Never write a real account, address, public key or transaction into the repository.
5. **Don't touch.** `C:\near` itself, its server on port 8787 and its `data` folder, other worktrees, or `HACKATHON.md` (an old event), `START_HERE.md`, `Notara-Complete-Handoff.md` and `kimi_3.2.28.exe`. Never run that program. Stop only what you started.
6. **Rust for what matters.** Rules about money, access, receipts, withdrawals, quotes and limits go in `crates/payment-core`. TypeScript gathers facts, stores and displays. Every new rule gets shared vectors with answers written by hand.
7. **Tests first.** Write the failing test, see it fail for the right reason, then build. Afterwards remove each new guard once and check that a test notices.
8. **Smallest change that fully works.** No new dependency, no extra options, nothing the stream doesn't ask for. Reuse what is there. The deliberate limits are marked `shortcut:` in the code.
9. **Stack.** React 19, Vite 8, TypeScript and Tailwind 4 on the web. Node server, one Vercel function. SQLite locally and Neon Postgres when hosted, tested on both. Rust to WebAssembly for the rules. NEAR Connect and near-api-js for NEAR wallets, EIP-1193 for BNB wallets, NEP-413 for signatures. No contract changes.
10. **Privacy wording.** Only claim what is proven. Never claim that anything is anonymous, untraceable or end-to-end encrypted. Saying plainly that it isn't is fine. The deposit and the withdrawal are public on BNB Smart Chain. Say "not proven with a real payment yet" until the handoff records one.
11. **Plain words** on every screen and in every document. Private data never goes into an address, a log, an error message or browser storage.
12. Don't use CodeRabbit. Review your own whole diff before you say you're done. Don't start other sessions or agents.

## Set up a worktree

```powershell
npm ci
npm --prefix web ci
npm run build:core
```

- Set `AWS_LC_SYS_PREBUILT_NASM=1` for cargo commands that cover the whole workspace. While you work, `cargo test -p notara-payment-core` is enough.
- `graphify-out` isn't in a worktree. Run `graphify update .` once, then `graphify query "<question>"` before you search the source.
- Use your own preview port. Put a temporary entry in `.claude/launch.json` and take it out again before you commit.
- Other sessions run at the same time on this computer. Run the full matrix once, at the end, and only targeted tests before that.

## Who owns which files

Change only your own files, plus the shared places listed for you. If you need anything else, write it in your step file under "Needs from the integrator" and carry on.

| | Receipts | Withdrawals | Judge story |
|---|---|---|---|
| Branch | `cp-05-receipts` | `cp-06-withdrawals` | `cp-08-story` |
| Preview port | 5201 | 5202 | 5203 |
| Rust | `receipt.rs`, new files | `withdrawal.rs`, new files | none |
| Server | `private-receipt.ts`, new files | `private-withdrawal.ts`, `withdrawal.ts`, new files | none |
| Web | `PrivateInvoices.tsx`, `PrivatePay.tsx`, `PrivateInvoice.tsx`, new receipt page and files | `PrivateWithdrawal.tsx`, new files | `Landing.tsx`, `components/landing` if any, `web/src/docs/**`, `web/index.html`, new demo page and files |
| Documents | `docs/steps/CP-05-receipts.md` | `docs/steps/CP-06-withdrawals.md` | `README.md`, `JUDGE.md`, `docs/ARCHITECTURE.md`, `docs/steps/CP-08-story.md` |
| Tests | new files only | new files only | new files only |

Shared places, so that merges stay clean:

- `crates/payment-core/src/lib.rs`. Put a new operation right after the one it belongs to, `Receipt` or `WithdrawalIntent`. Don't add to the end of `Refusal`. Reuse a code, or put a new one next to a related one.
- `crates/payment-core/vectors.json`. One vector per line. Put yours right after the last `receipt:` or `intent:` line, never at the end of the file.
- `web/src/main.tsx`. Receipts add their page right after `private-invoice`. The judge story adds its page right after the two `docs` routes.
- `server/index.ts`, `server/private-store.ts`, `server/confidential.ts`, `server/oneclick.ts`, `web/src/lib/api.ts`, `limit.rs`, `package.json`, both lockfiles and the handoff belong to the integrator.

What is ready for you:

- `/api/confidential/receipts/*` calls `privateReceipts(step, body, ask)` and `/api/confidential/withdrawals/*` calls `privateWithdrawals(step, body, ask)`. `ask` gives the signed-in merchant or client, the private balance, limits and cookies. Throw `PrivateError` for an expected refusal. Return `undefined` for "not found".
- `moreTables(schema)` in `private-store.ts` makes private tables in your own file. `ref`, `seal`, `open`, `iso` and `newId` are exported for them.
- The cleanup job calls `expireReceipts()` and `expireWithdrawals()`.
- `post` in `web/src/lib/api.ts` is exported. Put your calls and types in your own file next to it.

## Stream 1 · Receipts (CP-05.3 and CP-06.3)

Read CP-05 step 3 and CP-06 step 3 in the plan, and CP-05.1 in the handoff.

1. **The receipt.** Merchant and client can open a receipt for a paid invoice, and nobody can for any other. It keeps apart what the merchant signed, what NEAR Intents reported, what Notara checked and, for the merchant, what their balance shows. It uses the existing `receipt` rule in Rust. The paid date is `private_attempts.paid_at`. The provider's details are deleted after 24 hours, so use only what our own records keep.
2. **Showing one receipt to someone else.** The merchant picks the fields from the shareable ones, sees exactly what the other person will see, names who may open it, and sets an end date. They can end it at any time. The viewer has to prove they are that person. Only a digest of a link's secret is stored. A link that is ended, expired, for someone else or made up gets one and the same answer. Say that a copy someone already saved can't be taken back.
3. The case to show is a merchant proving one payment to an accountant without opening the rest of the books.

**Done** when a stranger, the wrong viewer, an ended and an expired link learn nothing, both databases pass, and it works in a browser at desktop and phone width with stand-ins.

## Stream 2 · Withdrawals (CP-06.1 and CP-06.2)

Read CP-06 steps 1 and 2 in the plan, `server/withdrawal.ts`, and the CP-01.3 and CP-02 parts of the handoff.

1. **Terms.** Private USDC to USDT on BNB Smart Chain, exact input, refund into the same private balance. Show amount, least amount out, address, fees, what becomes public and when the terms end. Warn that taking out the same amount soon after a payment makes the two easy to match.
2. **Sign and send once.** Ask the provider for the text to sign for this quote. Rust checks the signer, contract, token, amount, one-time address, nonce and end time, and refuses any extra action. The wallet signs, and the unchanged text is submitted once. If the answer doesn't come, look up what happened. Never send again by itself.
3. **Its own switch**, off by default, named `NOTARA_REAL_WITHDRAWALS`, on top of `NOTARA_CONFIDENTIAL`. Without it nothing real can be asked for or sent. The rehearsal keeps working. Withdrawals don't depend on the deposit pause.
4. Cover cancelling, too little balance, a wrong signer, an ended text, a lost answer, a double click and two tabs at once.

The provider's documents describe `POST /v0/generate-intent` and `POST /v0/submit-intent`. Read them again before you build. Record every assumption that only a real withdrawal can confirm.

**Done** when a simulated withdrawal works only for the merchant who owns the balance, can't be sent twice, both databases pass, and it works in a browser at desktop and phone width with stand-ins.

## Stream 3 · Judge story (CP-08.1 and CP-08.2)

Read "What a successful payment looks like", "Competition and scope" and CP-08 in the plan, and the handoff from "Plan change" on.

1. **Private payments become the main story** on the homepage, README, JUDGE.md and the documentation. The user is a small agency whose clients pay from BNB Smart Chain. The vault, the account check and ordinary links stay, further down. The old event's tracks and dates move to a short history note.
2. **What is new.** A README section with the baseline `e2768b0` (the last commit before this event), what existed then, what was built since, and a link that compares the two.
3. **A demo page without money** at `/private-demo`, clearly marked as a simulation, that needs no wallet, no key and no server. It shows the invoice locked to a stranger, the client's view, the payment, the private credit, and what a bystander sees for an ordinary and a private payment. Reuse the real components, read only. The receipt and withdrawal screens are being built at the same time, so leave a clear place for them and list it under "Needs from the integrator".
4. **Honest wording.** Every merge to `main` updates the public site, where private payments are still switched off. Write each page so that it is true on that day: built, tested with stand-ins, real payment pending. Mark each such sentence with the comment `after-pilot` so it can be found and changed.
5. Drafts of the X post and a script for a video of at most three minutes go in your step file. The owner publishes.
6. One older note to check: public pages may be missing their side margins on phones.

**Done** when a new visitor can finish the demo without a key, every claim can be traced to code or the handoff, links work, and the pages work at desktop and phone width.

## What the integrating session does

1. Done on 26 December: `scripts/check-payment.ts` reads the real status reply and prints only field names and yes or no, for the safe order in [CP-05.1](CONFIDENTIAL_HANDOFF.md#cp-051--showing-paid).
2. Reviews each stream's diff and authors, merges it, runs the full matrix and joins the step files into the handoff.
3. A new attempt after a refund, a failure or an unpaid quote (CP-05.2), after the first real payment.
4. Done on 26 December: [an hourly schedule for the background job](CONFIDENTIAL_HANDOFF.md#cp-054--the-hourly-background-job). Open: the hosted set-up list.

## Step files

Each stream keeps `docs/steps/<its file>` up to date after every step, with these headings: Built, Decisions, Evidence, Not proven, Needs from the integrator, Data map row, Next.

## How it reaches main and the public site

**Changed by the owner on 26 December 2026:** no PRs. The phases below are pushed straight to `main` in this order, as separate commits.

One PR at a time, each on top of the last, in this order. A PR is opened only when the one before it is merged, so each shows just its own work. The owner opens and merges every PR, or says so for each one.

| Order | Branch | What it adds | Target | What the public site shows afterwards |
|---|---|---|---|---|
| 1 | `cp-04-bsc-checkout` | Price, real address rules, payment screen, status check | 26 Dec | No change. Private payments stay switched off. |
| 2 | `cp-05-reconciliation` | "Paid" on full proof, and this plan | 27 Dec | No change |
| 3 | `cp-05-receipts` | Receipts, and showing one to someone else | 29 Dec | No change |
| 4 | `cp-06-withdrawals` | Withdrawals, behind their own switch | 30 Dec | No change |
| 5 | `cp-08-story` | Homepage, demo without money, README, judge guide | 31 Dec | The new story, marked as not yet proven with a real payment |
| 6 | `cp-07-pilot` | Fixes from the first real payment, new attempts, job schedule, evidence | 5–8 Jan | Private payments switched on for the pilot, if the owner approves |
| 7 | `cp-08-release` | Final wording, video and post links | 10–12 Jan | Final version for the judges |

- **Use "Create a merge commit", not squash.** Later branches contain the earlier ones, so squashing would make them conflict. It also keeps each step and its date visible to the judges.
- **Every merge to `main` updates the public site by itself.** Before each one: the full matrix on a clean copy, CI green, authors checked with `git log origin/main..HEAD --format='%an %ae%n%B'`, and the preview looked at. Afterwards: open the public site and check the old payment links still work.
- **Tags** follow the [release register](CONFIDENTIAL_RELEASES.md), on the merged commit, once the owner agrees. They date each phase.
- If time runs short, 1, 2, 3 and 5 make a complete story. Withdrawals can then stay a rehearsal, with near.com as the way out.

## Decisions only the owner can make

- [ ] Open and merge each PR.
- [ ] The first real payment: the wallets, the amount and the highest fee. It needs a funded wallet on BNB Smart Chain.
- [ ] The first real withdrawal, with its own approval.
- [ ] Production: the storage key and a copy of it, and each switch. The job's schedule needs no secret.
- [ ] Tags for each phase, and one for the baseline.
- [ ] Confirm the HackQuest registration, publish the X post and the video, and submit.

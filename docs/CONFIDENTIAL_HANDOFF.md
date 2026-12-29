# Resume Notara confidential payments

This is the continuation record for whoever works on this next. Update after each numbered step and before switching sessions. Treat the worktree and remote PR history as authoritative if this file is stale.

## Start here

| Item | Current state |
|---|---|
| Stage | CP-00 to CP-06, CP-08.1, CP-08.2, the audit fixes (CP-10) and the paper trail (CP-09) are built and tested with stand-ins. The last two were pushed to `main` on 28 December 2026. Private payments are switched off on the public site. No real payment or withdrawal has been made. |
| Next action | The owner tries everything on this computer with `npm run practice` and reports what to fix. Then the first real payment (CP-04.4), which waits for a funded BSC wallet and the owner's approval. Follow the [safe order](#cp-051--showing-paid) for it. |
| Repository | [syther069/Notara](https://github.com/syther069/Notara). Fetched main and tags before branching. See [baseline](#cp-001--baseline). |
| Preserve | Exclude unrelated local files and prior-event instructions. The three planning documents belong in CP-00. |
| Local guidance | Read applicable repo rules and local CLAUDE.md. If the launcher fails, use `uv tool run --from graphifyy==0.9.103 graphify` with the normal arguments. Query and post-change update both succeeded using this command. Keep generated output local. |
| Credentials | Prior dry checks used a locally configured partner key. Never print it or put it in a prompt, PR, log, screenshot or browser. CI and examples use fake data. No user wallet keys needed for development. |
| Approval boundary | A plan or previous dry-run permission does not authorize funded tests, key registration, signing, changes to live secrets, deploying, publishing or contacting anyone. Check current owner instructions before external actions. |
| Release process | Since 26 December 2026: separate commits straight to `main`, never with force, each after every check passed. No PRs. Tags wait for the owner. |

Read [the plan](CONFIDENTIAL_PAYMENTS.md) and [release register](CONFIDENTIAL_RELEASES.md) before beginning. Each numbered item under a phase is its step ID, e.g. CP-02.3 means step 3 of CP-02. Check the remote tag target and review state before advancing. Do not repeat a completed or ambiguous money movement.

## Plan change · 23 December 2026

The owner asked whether this really builds what the NEAR track wants, then approved a new order. The [plan](CONFIDENTIAL_PAYMENTS.md) holds the details.

- **Finding.** The design fits the track. The product does not yet, because no client can pay privately and nothing private is live or proven with a real wallet or real money. Private invoices use Notara's own sign-in and encryption, not Confidential Intents.
- **First real payment moves from CP-07 to CP-04.4.** 1–2 USDC, run locally, with a search of the public explorer afterwards. The visibility check covers only an unpaid quote and only `/v0/status`, so it can't replace this.
- **Receipt sharing (CP-06.3) is required.** It was first to be cut. It is the most original part.
- **Added.** Request limits in CP-04.1, a withdrawal warning in CP-06.1, and paying from a private balance as a stretch goal in CP-06.4.
- **Waiting on the owner.** Confirm registration on HackQuest. The owner reported on 23 December 2026 that the organizer allows both AI tools and a project from before 15 December. The wallets, the amount and the highest fee for CP-04.4.
- **Rust for critical rules.** Owner decision on 23 December 2026. New rules about money or access go in `crates/payment-core`. TypeScript gathers facts, stores and displays.
- **Straight to main.** Owner decision on 26 December 2026. Finished phases are pushed to `main` as separate commits, without PRs, never with force, one phase at a time and each after the checks pass.
- **One author.** From 23 December 2026 every commit, PR and merge has the owner, `syther069`, as its only author, with no co-author lines. Before opening or merging a PR, check with `git log origin/main..HEAD --format='%an %ae%n%B'`. Earlier commits with another author stay on main, because history is not rewritten.

## Phase ledger

Use `[ ]` for pending and `[x]` only after the step's review and build evidence is recorded. A checked step does not imply a merged PR. Keep the status below synchronized with GitHub when resuming.

| Phase | Step 1 | Step 2 | Step 3 | Exit evidence | PR / merged SHA / tag |
|---|---|---|---|---|---|
| CP-00 | [x] Baseline | [x] CI | [x] Terms | Matrix and integrated CI passed | [#1](https://github.com/syther069/Notara/pull/1) / `e8f1d2a` / `notara-payments-v0.1.0-alpha.1` |
| CP-01 | [x] Adapter | [x] Wallet | [x] Exit path | Passed, except switching accounts with a real wallet | [#2](https://github.com/syther069/Notara/pull/2) and [#3](https://github.com/syther069/Notara/pull/3) / `9309fc5` for step 1 / not tagged |
| CP-02 | [x] Types | [x] Rules | [x] WASM | On main, CI passed | [#4](https://github.com/syther069/Notara/pull/4) / `c6c6dfb` / not tagged |
| CP-03 | [x] Private tables | [x] Auth | [x] Views | On main, CI passed | [#4](https://github.com/syther069/Notara/pull/4) / `c6c6dfb` / not tagged |
| CP-04 | [x] Policy | [x] Quote | [x] BSC | Steps 1 to 3 passed on a clean local copy. CI runs only when a PR opens. Open: step 4, first real payment, which also has to prove the exit check "cold reload resumes safely" with a real provider | — |
| CP-05 | [x] Polling | [x] Reconcile | [x] Receipt | Built and on main with stand-ins, see [CP-05.1](#cp-051--showing-paid) and [receipts](steps/CP-05-receipts.md). Open: proof with a real payment | — |
| CP-06 | [x] Preview | [x] Withdraw | [x] Grants | Built and on main with stand-ins, see [withdrawals](steps/CP-06-withdrawals.md) and [receipts](steps/CP-05-receipts.md). Real withdrawals are switched off and unproven | — |
| CP-07 | [ ] Rehearse | [ ] Pilot | [ ] Exposure | Pending | — |
| CP-08 | [x] Demo | [x] Docs | [ ] Submission readiness | See [the judge story](steps/CP-08-story.md). Sentences marked `after-pilot` change after the first real payment | — |

## CP-00.1 · Baseline

- Upstream branch point after `git fetch origin --tags` was [e2768b0](https://github.com/syther069/Notara/commit/e2768b010d00de85ebd74634cf61f72a9e61c4f8). GitHub reported no protection on main. Enforce PR review even without server enforcement. No conflicting branch or tag existed.
- Last pre-event commit from `git log -1 --before=2026-12-15T12:00:00Z origin/main` was independently identified as `e2768b010d00de85ebd74634cf61f72a9e61c4f8` (14 November). Local main was one README change behind. The topic branch starts at upstream without moving local main.
- Existing features include wallet-signed links, public 1Click checkout, risk checks, BSC wallet support, send links and two Rust testnet contracts. The previous [public demonstration](https://notara-sable.vercel.app/docs/mainnet-proof) used Arbitrum ETH and NEAR USDC. The confidential work starts after this baseline.
- Initial worktree had three untracked planning documents, a previous event brief and an unrelated executable. Only the three documents are included. No application changes in this step. Review checked local links, phase and release IDs, Git refs and the upstream README delta.
- Open competition questions for the owner are eligibility of pre-existing projects with a new flow, registration status and whether judges request additional proof. No organizer confirmation yet. Use [the BNB event rules](https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon).

## CP-00.2 · Safeguards and build evidence

- 21 December 2026, Codex. Baseline record in `1f8da46`. In isolation the original 103 app tests, 39 Rust tests, typecheck, web build and Vercel packaging passed. Rustfmt and strict Clippy failed. Commit `8331097` applied formatting and the equivalent `Option::is_some_and` predicate. No change to vault permissions, storage or registry limits. No tracked WASM update or deployment.
- The [CI workflow](../.github/workflows/ci.yml), [server capability](../server/confidential.ts) and namespace guard leave every confidential action unavailable. First test failed on the missing module. Reviewed malformed flags, unknown actions, pause behavior and unchanged legacy routing. No confidential handlers, payment calls, migrations or live attempts.
- Node 24.15 on Windows. Both npm installs, `npm run typecheck`, `npm test` (107 passed), `npm run web:build`, `node scripts/build-vercel.mjs` and `node scripts/check-bundle.mjs` succeeded. The existing large-chunk warning remains. Tests include SQLite and an isolated PostgreSQL engine through a simulated Neon transport. No hosted database access. The package check covers the public cold start, restricted routes, security headers and a synthetic secret.
- Rust 1.95.0. All three Rust commands in the [matrix](CONFIDENTIAL_RELEASES.md) passed with 10 registry and 29 vault tests. Built each crate with `cargo near build non-reproducible-wasm --locked --abi-features near-sdk/unit-testing`. The extra host flag resolved Windows ABI linker errors. near-mock 0.3.0 lacked a required WASM import. Used the supported Sandbox alternative. On Linux Node 22.22, `node scripts/smoke-contracts.mjs` verified both fresh contracts reject another account, preserve state and accept the owner. Both pinned archives were checked. All listed final checks exited 0.
- Review found critical npm advisories in the existing Vite build tool and the new sandbox library's downloader. Updated Vite to 8.3.7 and scoped a tar 8.1.12 override to near-sandbox. Both full npm audits then passed. Rechecked application, bundle and Sandbox. Keep the override until a patched upstream dependency is verified. actionlint 1.7.12 passed. The [release checklist](CONFIDENTIAL_RELEASES.md) covers the remaining gates.

## CP-00.3 · Operations and release checkpoint

- 21 December 2026, Codex. [Operations review](CONFIDENTIAL_OPERATIONS.md) maps actors, data, retention, permitted accounts, incident response, disclosures and approval owners to the 9 December provider terms. The checklist records obligations. Live use, pilot approval and competition eligibility remain open. No change to live settings. Both switches default closed. There are no payments to reconcile.
- Vite fix `d70a30b` and safeguards `9213ac2`. The final application matrix used clean installs from `9213ac2`. Compared Rust inputs against that commit, repeated both builds and Sandbox checks. All passed. The remaining changes are documentation only. Validate rendered Markdown, relative links, tables and the nine unique registered refs of each kind. Verify the candidate and GitHub results in the PR log. Never tag a branch head.
- Proposed tag `notara-payments-v0.1.0-alpha.1` after review, merge and integrated checks. Record the actual PR, merged SHA and verified annotated tag in the next branch. The first CP-01.1 test should reject a response whose route differs from a dry request, using a synthetic fixture. Do not use a partner credential on PR CI.

## CP-00 · Merge record

- 22 December 2026. The owner reported approval in the working session and directed the merge. GitHub shows no formal review because the owner is also the PR author. [PR #1](https://github.com/syther069/Notara/pull/1) was squash-merged from head `1870a036e5c0ddf26c475b7fbc61e7c981aaf9d1` as `e8f1d2a3fae147dd6ecbef1e09c68dd4b6dfcc1b`. The merged tree is identical to that head.
- A clean rerun on the head passed the application matrix (107 tests), both audits, rustfmt, Clippy, 39 Rust tests and both contract builds. The Sandbox smoke test could not start in that container (open file limit 20,000, nearcore needs 65,535). It passed in CI on the head and again on the merge commit.
- [Integrated CI](https://github.com/syther069/Notara/actions/runs/51108230186) passed both jobs on the merge commit and the production deployment completed. The live site was probed afterwards: public pages, health and assets returned 200, and the confidential and demo routes returned 404.
- The owner pushed `notara-payments-v0.1.0-alpha.1`. The remote tag is annotated and points to `e8f1d2a3fae147dd6ecbef1e09c68dd4b6dfcc1b`.

## CP-01.1 · Dry-only quote adapter

- Base `e8f1d2a3fae147dd6ecbef1e09c68dd4b6dfcc1b`. Paths are `server/oneclick.ts`, `server/test/oneclick.test.ts`, `server/test/oneclick-cases.ts`, `scripts/check-oneclick.ts` and the pinned `@defuse-protocol/one-click-sdk-typescript@0.1.26` with its lockfile. No route imports the adapter yet and both switches stay unset.
- The first test failed on the missing module, then on an accept-everything stub. 14 tests now cover all seven groups and each rejection. Removing any single guard makes a test fail.
- Signature limits found in the installed SDK. The signature leaves out `confidentiality`, `appFees`, `rebates`, `insured` and `depositMode`. For dry quotes it covers only eight price fields, so an added `depositAddress` still verifies. The adapter compares or refuses all of these itself. A matching echo is still not proof of private execution.
- The SDK's HTTP client keeps one global token and sets no timeout, so only its types and verifier are used. Each request carries its own partner key in `X-API-Key`, which the current docs recommend. `Authorization` is left for the merchant session in CP-01.2. The earlier dry checks may have used `Authorization`, so confirm this header live.
- Live and unauthenticated, `/v0/tokens` matched both route tokens by exact ID, chain, contract and decimals. **No live quote was requested.** Fixtures follow the published schema and are synthetic. The exact echoed fields, and `minAmountOut` equal to the requested amount for exact output, remain assumptions until the live check. A difference fails closed.
- To finish the step, with an authorized partner key and controlled accounts run `npx tsx scripts/check-oneclick.ts --quotes` with `ONECLICK_JWT`, `MERCHANT` and `PAYER` set. It refuses to run in CI and prints amounts and reason codes only.
- Merged by the owner on 22 December 2026 as [PR #2](https://github.com/syther069/Notara/pull/2), merge commit `9309fc53d97dc87ce6177ae0cfc62d7a7fa05a55`. The merge came before CI finished. [CI on main](https://github.com/syther069/Notara/actions/runs/51112018616) then passed. CodeRabbit did **not** review it: it skips automatic reviews on repositories with fewer than 10 stars and must be started by hand on each PR. It was reviewed by hand in PR #3 instead, see [CP-01 · Review fixes](#cp-01--review-fixes).

## CP-01.2 · Merchant sign-in and private balance

- Base `9309fc53d97dc87ce6177ae0cfc62d7a7fa05a55`. New paths are `server/private-session.ts`, its two test files and `web/src/pages/PrivateBalance.tsx`. Changed paths are `server/index.ts`, `server/nep413.ts`, `server/oneclick.ts`, `web/src/main.tsx`, `web/src/lib/api.ts`, `web/src/lib/wallet.tsx` and `web/src/components/shell/AppShell.tsx`. No migration. Both switches stay unset, so every route returns 404 and the unlinked `/private` page says it is not available.
- Flow. The server reads the current salt from `intents.near` and issues an empty intent with a versioned timestamp nonce. The wallet signs it. The server checks the signature against exactly the request it issued, checks the key on `intents.near`, then exchanges it with 1Click. This is separate from connecting a wallet and from payment-link signatures, which use the recipient `notara`.
- Sessions. A challenge works once, in the browser that asked, for five minutes. A session is bound to one account, ends on logout, disconnect, account change or a refused refresh, and lasts at most eight hours. Provider tokens stay in server memory. The browser holds a random id in an HttpOnly, SameSite=Strict cookie. Balances are exact strings.
- Registration. A named account whose key is unknown to `intents.near` gets an explanation and a separate button. That sends `add_public_key` from the merchant's own wallet, for the same account only. The server never registers anything.
- **SDK decision, 22 December 2026. The owner asked for research and a decision.** Keep the official 1Click SDK (types and signature check). Do not install the Intents SDK. Reasons, each checked at the source:
  - The [NEAR track rules](https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon) ask for confidential intents in a core user flow and judge originality, real-world use and production readiness. They name no SDK. Other tracks (Privacy Pools, Hinkal) do.
  - NEAR documents this path without the SDK. The [sign-in](https://docs.near-intents.org/api-reference/user-auth/authenticate-user-with-signed-data) and [confidential liquidity](https://docs.near-intents.org/integration/market-makers/confidential-liquidity) pages both give the nonce layout for people who build it themselves.
  - Withdrawals (CP-06) do not need it. [Signed intent execution](https://docs.near-intents.org/integration/distribution-channels/1click-api/quickstart/signed-intent-execution) builds the payload with `/v0/generate-intent` and submits it with `/v0/submit-intent`. That is the required path for confidential balances. Version 0.99.0 of the Intents SDK has no confidential support in its code.
  - `@defuse-protocol/intents-sdk@0.99.0` adds about 555 packages, a second near-api-js and more than 50 audit advisories (28 high), which fails our audit gate.
  - A test pins our payload byte for byte to one that SDK built and signed. Revisit if a needed feature exists only in the SDK, or if it ships a small nonce entry point.
- CP-06 warning. `/v0/generate-intent` returns the text the merchant signs. Never pass it to the wallet unread. Decode it and compare it with what the merchant was shown.
- Read-only checks on mainnet with a throwaway key. `simulate_intents` on the real contract accepted our signed empty intent, refused a wrong salt with "invalid salt" and refused an unregistered key. `has_public_key` was true for a key-derived account and false for an unknown key. The live salt was `252812b3`, not the `e110f317` printed in the docs. The Intents SDK also reads it live, so never hard-code it. Only a real sign-in proves the provider accepts it.
- Limit of that check. NEAR states that `simulate_intents` does not check the nonce's start time, while `/v0/auth/authenticate` does. The start time is covered only by the byte comparison with the SDK's output until a real sign-in.
- Terms read on 22 December 2026. [Sections 2.9 and 7.1](https://docs.near-intents.org/security-compliance/terms-of-service) say access to confidential swaps can require approval and can be withdrawn, and that the provider still sees transactions and may share them with screening services and authorities. Say "hidden from the public", never "anonymous" or "hidden from everyone".
- **Not proven.** No real wallet has signed in, no key was registered, and `/auth/authenticate`, `/auth/refresh` and `/account/balances` have only been called as fakes built from the published docs. A difference in format fails closed.
- Known limits. Sessions lived in one process until CP-03.2 moved them to encrypted rows. The provider documents no way to revoke tokens, so logout only forgets them here. Sign-in has no rate limit.
- To finish the step, the owner runs the app locally with `NOTARA_CONFIDENTIAL=1`, opens `/private` with a controlled mainnet account, signs in, compares the balance, switches account, signs out and signs in again. Registering a key costs a small fee and needs the owner's decision at that moment.

## CP-01.3 · Withdrawal rehearsal and recovery

- Base `eb39cbe`. New paths are `server/withdrawal.ts`, `server/test/withdrawal.test.ts` and `web/src/components/app/PrivateWithdrawal.tsx`. Changed paths are `server/index.ts`, `server/test/private-session-http.test.ts`, `scripts/check-oneclick.ts`, `web/src/lib/api.ts`, `web/src/lib/wallet.tsx` and `web/src/pages/PrivateBalance.tsx`. No dependency or migration. Still behind `NOTARA_CONFIDENTIAL`.
- What it does. A signed-in merchant enters a BSC address and an amount. The server gets a real dry quote (exact input, basic mode, refund to the same private balance) and shows amount, expected and minimum output, fee, expiry and the public payout warning. Nothing is submitted and no route can submit.
- `checkWithdrawalIntent` is the rule for the live flow. It accepts one `transfer` of exactly the quoted amount of private USDC to exactly the quoted deposit address, for `intents.far`, signed by the merchant, due before the quote ends. It refuses everything else, including repeated JSON keys. The format comes from the published [confidential deposit rules](https://docs.near-intents.org/integration/agent-api/native-accounts) and is unproven against a real `/v0/generate-intent` reply. A difference fails closed.
- **The signed text does not contain the BSC destination.** It names a one-time deposit address, and only the provider's signed quote links the two. A wallet can't show this. CP-06 must check the live quote's signature, which covers the recipient and deposit address, before calling this rule.
- Wallet test. The payload pays the signer back, has a zero contract salt and expires in five minutes. The signature is checked and dropped. `intents.near` refused that salt in simulation. `intents.far` has no public access, so that part is by design and not tested.
- Recovery. The balance belongs to the NEAR account, so a merchant can sign in at near.com with the same wallet and move it from Confidential to Main, then withdraw through the public `intents.near` contract. This is independent of Notara but **not** of NEAR Intents: `intents.far` has no public RPC, so nobody can move private funds while the provider is down. Tell merchants this before accepting money.
- **Open privacy risk.** `/v0/status` answers without any key (a made-up address returned 404, not 401). Its schema includes the recipient and amounts, and a payment's deposit address is public on BSC. If confidential payments are not redacted there, a stranger can learn who was paid and how much. The docs do not say. NEAR also states that ordinary 1Click swap data [stays on its Explorer](https://docs.near-intents.org/changelog). The visibility check answers this for an unpaid quote. Repeat it in CP-04.4 and CP-07 after a funded payment.
- 1Click has settled all swaps on the private shard since 27 October 2026. Private settlement alone is therefore not new. The distinct part of this project is crediting a private merchant balance and controlling who sees the invoice.

## CP-01 · Review fixes

CodeRabbit reviewed `ea28d2f` on PR #3 and all its findings were valid. The fixes are in the commit that adds this section.

- Signing out, or starting a new sign-in, now cancels one the server is still checking. An ended session no longer clears the cookie, because another tab may have replaced it.
- In the browser, every wallet account change ends the private session, not only the Disconnect button. A failed sign-out is shown and retried. A signature approved after the wallet changed is refused. Sign-in needs local storage, which records that a session exists. A page reload keeps the session.
- The wallet test now passes only if the key that signed in also signed the exact text the server issued, once.
- A withdrawal fee sent as a number is refused.
- The visibility check confirms the quoted route, reports outages as `INCONCLUSIVE` with a failing exit code, and lists the names of the fields a stranger can see. How it treats an unknown address changed later, see [the results](#visibility-check--results).
- On 23 December 2026 the owner dropped the CodeRabbit requirement because it needs a paid plan. The implementing engineer then reviewed the whole of CP-01 by hand, including `server/oneclick.ts`. **No independent reviewer has checked the fixes.**
- That review found one problem, now fixed: a provider outage during Refresh showed the merchant as signed out while the session was still valid. 756 malformed provider replies, payloads and inputs were all refused with a fixed error.
- Left as they are, and to be handled before a public launch: sign-in and withdrawal previews have no rate limit, and each preview uses the partner key's quota. A second open tab keeps showing the last balance until it is refreshed.
- The wallet changes were checked in a browser with a stub wallet. This repo has no automated web tests, so nothing in CI covers them.

## CP-01 · Exit checks

All need the owner, a controlled mainnet account and a partner key set locally. None moves money. Record yes or no results here, never accounts or addresses. Set `ONECLICK_JWT`, `MERCHANT` and `PAYER` first.

1. `npx tsx scripts/check-oneclick.ts --visibility` opens one real quote and does not pay it. Only `RESULT: PASS` is a pass. On `FAIL` a stranger can see the merchant account or the exact amount, so stop and redesign. On `REVIEW` a stranger gets some answer, so read the listed field names, because an amount in another format would not match. On `INCONCLUSIVE` run it again. If the key is in `.env.local`, run it as `npx tsx --env-file=.env.local scripts/check-oneclick.ts --visibility`.
2. `npx tsx scripts/check-oneclick.ts --quotes` runs the seven dry groups. Groups 5 and 6 are the direct and return quotes this phase requires.
3. Run the app with `NOTARA_CONFIDENTIAL=1` and `ONECLICK_JWT` set, open `/private`, sign in, read the balance, sign out, sign in again and compare. Then switch accounts and confirm the first balance is gone. Registering a key is a separate paid transaction and the owner's decision.
4. On the same page, review a withdrawal and press "Test signing". Then sign in at near.com with the same wallet and confirm it shows the same private balance.

### Visibility check · Results

- **Second run, 23 December 2026, by the owner: `PASS`.** Our key saw the quote before and after. A stranger without a key got 404 in between. This covers an unpaid quote and `/v0/status` only.
- First run, same day, by the owner. **Not a pass.** The stranger's lookup was refused as `rejected`, which covers several HTTP errors. Our key then saw the whole quote, including merchant, payer, amounts and private destination.
- The old script asked the stranger first. So a refusal could mean "hidden", or that the new quote could not be looked up yet. A made-up address also gives 404 without a key. The provider's status, confidential swap and authentication pages do not say that strangers are refused.
- The owner approved a change to what counts as a pass. Our key now asks before and after the stranger. `PASS` needs both of those to work and the stranger to get 401, 403 or 404 in between. A leak now also gives a failing exit code. Only `scripts/check-oneclick.ts` and `server/test/check-oneclick.test.ts` changed.
- The run also showed that the live API accepts our partner key in `X-API-Key` and echoes the confidential route we asked for, which CP-01.1 had left open. No signature was checked and no dry group ran, so exit check 2 is still needed.
- Not covered. Someone with a different partner key may see more than a stranger with no key. A paid quote may show more, so CP-04.4 and CP-07 repeat this.
- Windows. On Windows 11 with Node 24.15, five private payment tests and `scripts/check-bundle.mjs` failed before this change too. The causes were deleting an open SQLite file, importing a Windows path, and `process.exit()` during a `fetch`. Only the tests and that script were fixed.
- Evidence from a clean copy on that machine. Type check, 175 tests, both audits, web and Vercel builds, the package check, rustfmt, Clippy, the Rust tests and both contract builds pass. **Not run:** the Sandbox smoke test, which needs Linux with Node. No Rust or contract file changed. CI runs it once there is a PR.

### Dry quotes and wallet sign-in · Results

- **Check 2, 23 December 2026, by the owner: pass.** Every dry quote group passed, 22 lines in all, including the direct confidential credit and the withdrawal to BSC.
- **Check 3: passed except for one part, 23 December 2026, by the owner.** After the key was registered, the owner signed in, saw a private balance of 0 USDC, signed out, signed in again and saw the same. **Not tested with a real wallet:** switching accounts, because the owner has only one. A server test covers it: a session asked for another account's balance is refused and ended. A balance above zero has not been seen.
- **Check 4: passed, 23 December 2026, by the owner.** The owner's real wallet signed the practice withdrawal and Notara accepted the signature. Nothing was sent. With a balance of 0, the page warned that a real withdrawal would be refused. near.com showed the same private balance, 0 USDC. Both were zero, so CP-04.4 must compare them again with real money.
- How it started. The app ran locally with deposits off and a separate local database. A real wallet signed the empty sign-in message. Notara then said the key is not registered on `intents.near` and sent nothing. A read-only mainnet lookup agreed, and showed the key is a full-access key of that account.
- The owner then approved and sent the registration from their own wallet. A read-only lookup confirmed that it is the only registered key. It cost about 0.0004 NEAR.
- Found and fixed. The wallet's approval screen did not visibly show the message text. `web/src/lib/signing.ts` now compares the text with the harmless one the page promised, before the wallet opens. A sign-in must have an empty list of intents. The withdrawal test may only pay the same account. Both pages show the exact text.
- Found and fixed. The owner expected the page to show the NEAR in their wallet. The page now says that the balance is only private USDC on NEAR Intents.
- For CP-06. A real withdrawal signs a different text, so it needs its own rule there. Don't loosen these two.
- Evidence, from a clean copy of `809f6a7` on Windows. Type check, 178 tests, both audits, the web and Vercel builds, the package check with 292 vectors, rustfmt, Clippy and the Rust tests pass. Both screens were tried in a browser with a stand-in wallet, at desktop and phone width. A changed text never reached the wallet. The contract builds were not repeated, because no Rust or contract file changed. **Not run:** the Sandbox smoke test, and the new screens with a real wallet.

## CP-02 · Rust payment core

- Branch `cp-02-payment-core`, stacked on CP-01 at `af6c678` by owner decision on 23 December 2026, because the CP-01 exit checks are still open. Open its PR only after PR #3 is merged. A bad visibility result would change what the product promises, not these amount and route rules.
- `crates/payment-core` is one function, `decide(json) -> json`, with version 1 of the request format. It has no I/O and no clock. Dependencies are `serde`, `serde_json` and `sha3`, all already in the lockfile. Every refusal is a fixed code. Unknown fields, values and versions are refused.
- Operations. `route` checks a route before anything is sent. `quote` matches a provider reply, and for `purpose: "pay"` also requires the one allowed deposit or withdrawal route, 200 USDC at most for a deposit and the client's maximum input. `withdrawalInput` reads what a merchant typed. `withdrawalIntent` checks the text to sign. `settle` applies one piece of evidence to an attempt. `receipt` returns the fields a viewer may see.
- `signatureVerified` comes from the adapter, because that check needs the provider's SDK. The adapter must pass the real result.
- Settlement. An invoice is paid once, only on complete matching evidence with one deposit from the bound payer before the deadline. Missing evidence holds the attempt. Contradictions go to a person and never settle by themselves. The server must save each decision in one transaction, and CP-05 still needs a unique constraint on the deposit reference across invoices.
- `vectors.json` holds 256 shared cases. Expected answers for the `quote:` and `intent:` cases came from the TypeScript rules, except `intent: a fraction of a millisecond too late`. The rest were written by hand. The same file runs through native Rust, the WASM build and the packaged function.
- One intended difference from the old TypeScript rules. Extra spaces in the text to sign are accepted, because the Rust types refuse repeated keys directly. Deadlines must be UTC with a `Z`.
- Not included. Live quotes with a deposit address are refused until CP-04.
- Evidence. 11 native tests, including all 720 orders of a normal payment and every state reachable from a set of 66 events. Each of 85 broken rules made a test fail. Both contract builds are byte for byte the same with and without the new workspace member.
- WASM (CP-02.3). `scripts/build-core.mjs` builds `crates/payment-core/pkg` with Rust 1.95.0 and `wasm-bindgen` 0.2.130, Node target. Tools are pinned by checksum. The output is not committed. `npm test`, CI and the Vercel build all run it first. On Vercel it also installs Rust when the machine has none. It never does that on a personal computer.
- `server/core.ts` is the only caller and has no fallback. The TypeScript copies of the quote, amount, address and signing rules are gone from `server/oneclick.ts` and `server/withdrawal.ts`.
- `confidentialAccess` is false without a working build. A build must accept one known input and refuse another before it is trusted. This also turns off withdrawals in Notara, so merchants would use near.com until it is fixed.
- The function package carries the WASM and its loader. `scripts/check-bundle.mjs` copies the package out of the repository, runs all shared cases against it, then starts it with and without the WASM file. That probe caught a real fault, a name clash in the bundle that would have stopped the whole server. The build script's banner now uses a name that can't clash.
- Cost. 423 KB of WASM, 129 KB compressed, on top of a 1.2 MB server bundle. It loads in about 3 ms, and only when `NOTARA_CONFIDENTIAL=1`. Cold start of the packaged function measured the same with and without it, about 100 ms.
- Limits. The build depends on `static.rust-lang.org`, `crates.io` and GitHub being up. If one is down the deployment fails and the previous one stays live.

## CP-03 · Private invoices

- Branch `cp-03-private-invoices`, stacked on CP-02 at `9f4641f` by owner decision on 23 December 2026, because this step doesn't depend on the provider.
- CP-03.1 paths. New are `server/private-store.ts` and its tests. Changed are `server/db.ts` (one helper for tables with real columns), `server/index.ts` and `server/private-session.ts`. No dependency added.
- **Two tables**, `private_invoices` and `private_attempts`, are created on first use and only when `NOTARA_DATA_KEY` is set. Merging or deploying this without the key changes no database. CP-03.2 adds `private_sessions`. Share grants come in CP-06. A receipt needs no table, because it is the settled attempt seen through the core's `receipt` rule.
- **Encryption choice, approved by the owner on 23 December 2026.** Encryption at rest with a server key, which the plan allows as the fallback. The server must read the amount, the parties and the destination to check a payment, and enrolling device keys for both sides would add a recovery risk to every payment. **Notara can read private invoices. Say so in the product and never call this end-to-end encrypted.**
- Values use AES-256-GCM bound to their row and column. Merchant, client, deposit address and deposit transaction are searchable only as keyed hashes. Someone with a copy of the database but not the key sees times, states and how many invoices each unnamed party has.
- **Losing `NOTARA_DATA_KEY` loses every private invoice for good.** The owner must keep a copy outside Vercel before launch. There is no key rotation yet.
- Money rules are database constraints. An invoice has at most one open or paid attempt. A deposit address belongs to one attempt. A deposit transaction pays one invoice. A decision is saved only if nothing changed since it was read, and a paid attempt stays paid.
- Routes are `POST /api/confidential/invoices/list` for a signed-in merchant, and `/read` for that merchant or the signed-in client. Sign-in comes before any lookup. Another merchant's id, an unknown id and a malformed id get the same answer. Ids go in the body, never in an address. Every answer is `no-store` and `no-referrer`.
- Cleanup is `GET /api/jobs/expire` with Vercel's `CRON_SECRET`. It removes provider data after 24 hours and invoices at their own deletion date, except while a payment on them is unresolved. Reads refuse provider data after 24 hours even if cleanup is late. Since CP-05.4 [an hourly schedule](#cp-054--the-hourly-background-job) runs it on Vercel without an address or a secret.
- **Retention, approved by the owner on 23 December 2026.** 30 days after an unpaid invoice expires, one year after a paid one. Creation sets the first as `deleteAt`. Since CP-05.1 the write that settles an invoice also dates the payment, and cleanup counts the year from there.
- Evidence for CP-03.1. The same cases pass on SQLite and in-memory Postgres in CI. By hand they also passed on a PostgreSQL 16 server with 20 connections, where each of 240 races had one winner. Not tested on Neon itself.

### CP-03.2 · Sign-in and signed terms

- New paths are `server/private-client.ts`, `server/private-invoice.ts`, `crates/payment-core/src/invoice.rs` and two test files. Changed are `server/private-store.ts`, `server/private-session.ts`, `server/index.ts`, `server/nep413.ts` (also returns the nonce), the core's `lib.rs`, `quote.rs` and `vectors.json`, and `scripts/check-bundle.mjs`. No dependency added and no web code changed.
- **Everything under `/api/confidential` now needs `NOTARA_DATA_KEY`**, the merchant's private balance included. Without it the answer is 503. To try `/private` locally on this branch, set that key too.
- Sessions are rows in `private_sessions`, encrypted, for the merchant and the client alike. The browser's ids are stored only as keyed hashes, so a copied database can't be used to sign in. NEAR Intents tokens are now stored too, encrypted, for eight hours at most.
- A request to sign is not stored. It goes to the browser as an encrypted cookie for five minutes, so asking can't fill the database. The first valid signature uses it up. Sign-out, a new sign-in or an account switch ends the session, or a sign-in still being checked, in one row update.
- Client sign-in. `POST /api/confidential/client/challenge` with `address` and `id`, then `/client` with `signature`, then `/client/end`. The wallet signs a standard Sign-In with Ethereum text (EIP-4361) for chain 56, naming this site and one invoice. The session opens that invoice only. A wallet the invoice isn't for gets "Not found", the same as for an unknown invoice, and nothing is stored.
- **Change from the plan.** It asked for a maintained SIWE verifier. Those parse a text the browser sends. Here the server writes the text and gets back only a signature, so checking it needs only the installed `@noble/curves`. A test pins the text and signature to viem 2.58.15.
- Signed terms. `privateTerms` checks what the merchant entered and `privateTermsMessage` writes the text to sign, version 1. It binds merchant, client, amount, description, due date, expiry, network, mode and both assets. `verifyPrivateTerms` accepts it for ten minutes and returns the nonce. The invoice id comes from that nonce, so sending a signature twice makes one invoice. The client, amount, 200 USDC ceiling and expiry are checked by the new core operation `invoice`. An invoice can be paid until 30 days after its due date, or after it was made if it has none.
- Evidence. 292 shared vectors. Every guard was removed in turn. Tests caught 41 of 43 in TypeScript, and the other two are covered by a second check. They caught 8 of 8 in Rust. On a PostgreSQL 16 server, 300 sign-ins raced against sign-out and no session outlived it.
- **Not proven.** No real MetaMask or Rabby has signed the text. Sign-in has not run on Neon or on Vercel. Contract wallets (EIP-1271) can't sign in. CP-04.1 added the sign-in limit.

### CP-03.3 · Create, locked link and details

- New paths are `web/src/components/app/PrivateInvoices.tsx` and `web/src/pages/PrivateInvoice.tsx`. Changed are `server/index.ts`, `server/private-invoice.ts`, two test files, and in `web/src` the `api.ts`, `evm.ts`, `main.tsx`, `PrivateBalance.tsx`, `AppShell.tsx` and `PublicShell.tsx` files.
- `POST /api/confidential/invoices/terms` returns the text to sign and its expiry. `/create` takes the same details with that expiry and the signature, and returns the id. Both need the merchant's session, and the merchant is always the signed-in account. The signature is stored encrypted with the terms and never returned.
- The merchant makes, lists and reopens private invoices on `/private`, now titled "Private payments" and still not in the menu.
- The client's link is `/private-invoice#<id>`. Browsers don't send the part after `#`, so the id reaches no address log, referrer or link preview. The page shows nothing about the invoice until the right wallet signs. It clears itself and ends the session when that wallet changes account. Nothing is written to browser storage or the page title.
- Both screens say that Notara's server can read the invoice and that paying isn't available yet. CP-04.3 removed that second notice and added that NEAR Intents sees the payment.
- Kept out of public invoices, the merchant page, CSV, vault, notifications and the browser's activity list, because none of them read the private tables. A test checks the public routes. Old payment routes don't accept a `cp_` id.
- Evidence. HTTP tests cover creation, changed terms, a double click and what is returned. The whole flow also ran by hand in Chromium at 1280 and 390 px against the real server, with throwaway keys making real signatures, a stand-in for both wallets and a fake provider. A stranger, a wrong wallet, a wallet switched in the middle of signing in, an account switch and a locked page all showed nothing, and none of about 1,100 requests carried the id in its address. This repo has no automated web tests, so CI doesn't cover the screens.
- **Exit check.** Met with synthetic wallets on SQLite and Postgres, wrong key included. Not yet done with real wallets, on Neon or on a deployed preview.
- Limits. An invoice can't be edited. Cancelling came with [CP-10](#cp-10--what-the-audit-found). The merchant sees their newest 100. One browser opens one client invoice at a time.
- First CP-04 test. A quote needs the signed-in client, that invoice's stored terms and an unexpired invoice, and nothing from the request may change the amount, merchant or refund address.

## CP-04 · BSC checkout

### CP-04.1 · Who may get a price

- New paths are `crates/payment-core/src/payable.rs` and `limit.rs`, `server/private-quote.ts` and its test. Changed are the core's `lib.rs`, `quote.rs`, `units.rs` and `vectors.json`, `server/index.ts`, `private-invoice.ts`, `private-session.ts` and `private-store.ts`, four test files, and in `passport/src` the `check.ts`, `signals/index.ts` and `signals/codeHashCache.ts` files. No dependency added and no web code changed.
- `POST /api/confidential/invoices/quote` with `address` and `id`, for the signed-in client of that one invoice. Everyone else gets the same "Not found" as for an unknown invoice. It answers 503 unless `NOTARA_PAUSE_DEPOSITS=0`. **It is still a dry quote, with no deposit address, and no page uses it yet.**
- **The rule is in Rust.** The new operation `payable` takes the stored terms and the facts the server gathered, and returns a refusal or the exact route to ask for. Nothing else from the request goes in, so it can't change the amount, merchant, refund address, price cap or privacy mode.
- It requires all of these. The invoice is unpaid with no open attempt, at most 200 USDC, and valid until the quote ends (30 minutes, never under 10). The merchant's signature is over exactly these terms with a key that is still theirs. The merchant is ready. The risk check is about this payment and isn't BLOCK.
- **Ready** means the merchant passed the withdrawal test in the last 90 days, and NEAR Intents still accepts the key that passed it. The test's result was not saved before this step, so **every merchant must run it once more.** The owner did on 24 December 2026, on the local test database only. A hosted server has its own database, so it needs the test there too.
- **Price cap.** The invoice amount plus 2% plus 0.50 USDT. A dry quote for 10 USDC asked for about 1.1% more. Checked on 24 December 2026 with real dry quotes through the same rule and our partner key, three rounds each, made-up accounts, no deposit address opened. All 12 were accepted.

  | Invoice | Asked for | Our cap | Room left |
  | --- | --- | --- | --- |
  | 1 USDC | 1.0114 USDT | 1.52 USDT | 0.51 USDT |
  | 2 USDC | 2.0227 USDT | 2.54 USDT | 0.52 USDT |
  | 10 USDC | 10.1134 USDT | 10.70 USDT | 0.59 USDT |
  | 200 USDC | 202.2679 USDT | 204.50 USDT | 2.23 USDT |

  The price is about 1.13% over the invoice at every size, and about 1% of that is the slippage allowance. No flat cost showed up, so the 0.50 USDT part wasn't needed and makes the cap loose on small invoices, 52% at 1 USDC. The client still sees the exact amount before paying. The refund fee was about 0.01 USDT. These were dry quotes at one time of day, so a real quote can still differ.
- **Warnings** come back with the price, and CP-04.3 must show them before the client pays. A failed check is named as unknown. Mainnet has no report registry, so every mainnet price says so. Since [CP-10](#cp-10--what-the-audit-found) that is a note, not a warning. A BSC wallet has no NEAR history, so above 5 USDC the client is told that Notara can't tell whether they paid this business before.
- The private risk check skips public token storage, which a private credit doesn't need, and doesn't write the merchant's name to the code-hash file. The public check is unchanged.
- **Request limits**, per ten minutes, in the new operation `limit`. Sign-ins 60 per address. Prices and withdrawal previews 20 per address and per wallet, and 300 for everyone together, which protects the partner key's quota from these private routes. The counts are one atomic database write, so they hold across several copies of the server. Someone over their own limit does not add to the total. If counting fails, the request fails.
- The visitor's address is Vercel's `x-real-ip` there, and the connection's own address anywhere else. Behind another proxy all visitors would share one count.
- Two tables added, `private_tested` and `private_counts`, both holding keyed hashes and removed when due.
- Evidence. 355 shared vectors, 63 of them new with answers written by hand. Every new guard was removed in turn. Tests caught 21 of 21 in Rust and 22 of 23 in TypeScript. The last makes no difference, because old counts are deleted in the same call.
- **Not proven.** No real partner-key quote has gone through this route, and the limits have not run on Neon or on Vercel. The provider's real quota is unknown. One person with 15 wallets and invoices could use up the shared 300 prices and lock everyone out for ten minutes. Raise or split that limit once the quota is known. The older public checkout uses the same partner key and has no limit, so it can still use up the quota. Decide before launch whether to limit it too. The balance has no limit of its own, and it uses the merchant's session, not the partner key.

### CP-04.2 · The real quote

- No new files. Changed are the core's `lib.rs`, `quote.rs`, `settlement.rs` and `vectors.json`, and in `server` the `confidential.ts`, `index.ts`, `oneclick.ts`, `private-quote.ts` and `private-store.ts` files and four test files. No dependency, table or web change.
- `POST /api/confidential/invoices/pay` with `address` and `id`, for the signed-in client of that one invoice. The first call passes the same `payable` rule as a price. It returns the chain, token, deposit address, amount to send, minimum, exact output, refund fee, time to pay by and warnings.
- **It has its own switch, `NOTARA_REAL_PAYMENTS=1`**, on top of `NOTARA_PAUSE_DEPOSITS=0`. Turning on prices can't hand out a real address. Either switch also hides an address that was already saved.
- **What the provider's signature covers.** Read in SDK source. For a real quote it covers the route, amounts, deposit address, memo, both times and the fees. It leaves out the privacy mode, app fees, deposit mode and addresses on other chains. Someone could change those and the SDK alone would still accept the reply.
- **The rule is in Rust.** The new operation `live` makes every check a price gets, and needs `dry: false`, one valid BSC address that isn't the client's own or the token's, no memo, no address on another chain and enough time to pay. It returns the instructions, so TypeScript never picks fields from the raw reply.
- **Time to pay.** The deadline is the earliest of our own, the address's end and when it slows down. Instructions stop five minutes before it, so a payment sent late still has time to arrive. `settle` uses the same margin now.
- A reload does not repeat the merchant and risk checks. They are at most 25 minutes old by then.
- **Saved first, then shown.** Every answer is read back from the saved attempt. A reload or double click shows the same address and never opens a second attempt. The new operation `resume` decides whether to show it again: same wallet, no deposit seen, still in time. The merchant and the invoice views never see the address.
- The provider's signed reply is kept encrypted for up to 24 hours, for a dispute and for matching the payment in CP-05.
- Evidence. 440 shared vectors, 85 of them new with answers written by hand. One older case, `settle: waiting`, got a later deadline because of the five minutes, with the same answer. Every new guard was removed in turn. Tests caught 26 of 26 in Rust and 23 of 23 in TypeScript. `private-session-http.test.ts` failed once as a whole file on Windows, with no named check and its error not kept. It then passed 37 times in a row, 12 of them in full-suite runs. The cause is unknown, so keep the log if it happens again.
- Each call counts against the limit of 20 prices per ten minutes, reloads included, so the page doesn't poll it.
- A refused quote, or the second of two clicks at the same moment, leaves an unused address open at the provider. Nobody is shown it.
- **Not proven.** No real quote was opened, so the rules rest on the SDK's types and docs. If the provider's real reply has a field we don't know, the client is refused with a fixed code and nothing is saved. The first try may need a small rule change.
- A client who already paid would still have seen the address after a reload. The [payment status check](#payment-status-check--before-cp-044) closed that.
- Attempts now hold provider data. Since [CP-05.4](#cp-054--the-hourly-background-job) the encrypted copy is deleted within 24 hours.
- An attempt nobody paid keeps its invoice closed after the time is over, because a late deposit could still arrive. The client needs a new invoice until CP-05 can tell.

### CP-04.3 · The payment screen

- New files are `web/src/components/app/PrivatePay.tsx`, `web/src/lib/privatePay.ts` and its test. Changed are the core's `quote.rs` and `vectors.json`, `oneclick.ts` and `private-quote.ts` in `server` with two test files, and `api.ts`, `evm.ts`, `PrivateInvoices.tsx` and `PrivateInvoice.tsx` in `web/src`. No dependency, table, route or switch was added.
- **Rust builds the transfer.** `live` now returns the whole wallet transaction instead of the chain and token: from the client, to the USDT contract, no BNB, `transfer(deposit address, amount)`, chain 56. It is saved with the attempt. `/pay` returns it, plus `resumed`, which says the address was opened earlier.
- **The browser builds it a second time** from the address and amount on screen and sends only if every field matches. A changed token, address, amount, network, call or extra field stops it.
- **Before the wallet is asked.** One click asks once, the wallet must be on the signed-in account and on BNB Smart Chain, and the server must still return the same payment. The account and network are then read again. The server's clock and both switches therefore have the last word.
- **After the wallet answers.** A rejection (code 4001) sent nothing and can be tried again. Any other error, or an answer that isn't a transaction hash, counts as "may have been sent", and that tab never offers the payment again.
- **The screen.** A price with the warnings comes first. The client then asks for the one-time address and sees what they send, the exact amount received, the minimum, the extra for price changes, the refund and its fee, the network, the address, the time to pay by, the network fee, their balance and who can see what. No amount is rounded. There is no QR code, copy button or public alternative. When a switch is off, the page says that paying isn't available right now.
- **What it says about privacy.** The BNB Smart Chain transfer is public. NEAR Intents sees both sides and the amount. The description isn't sent to it. It isn't anonymous, and amounts and times may still connect people.
- Public routes answer 404 for a `cp_` id, for reading, pricing, paying and claiming. A test now checks each one.
- Evidence. 203 app tests, 7 of them new for the sending rules, 50 Rust tests, 440 shared vectors, both audits, format, lint, web build, Vercel build and bundle check on a clean copy. The transfer data in the vectors was worked out separately. Every new guard was removed in turn. Tests caught 24 of 24 in TypeScript and 8 of 9 in Rust. The ninth can't be reached, because the amount was already checked before that line. Contract builds and the Sandbox test were not rerun, because no contract changed.
- Tried by hand in the built-in Chromium at desktop width and 375 px, with a stand-in wallet and a stand-in server. Covered: wrong network, triple click, rejection, unclear answer, reopening after it, reload, another account, both kinds of pause, expiry, low USDT and BNB, a changed payment and a wrong address. Each sent nothing, or one correct transfer.
- **Not proven.** No real wallet, real provider reply or real BSC node was used. MetaMask's docs name codes 4001 and 4902, but other wallets may answer differently. An unknown answer is treated as "may have been sent". The transaction names its network in `chainId`, which stops a last-second network change but isn't in MetaMask's docs. A wallet that refuses it sends nothing, and the page then says to check the wallet. This repo still has no automated screen tests, so CI covers the sending rules and not the page.
- The exit check "cold reload resumes safely" was still open after this step. See the [payment status check](#payment-status-check--before-cp-044).
- **For CP-05.** "Pay" asks `/pay` again, and that call can also open an address. Once an unpaid attempt can end, a press in an old tab must not open a new one.
- A price, an address and each press of "Pay" all count towards the limit of 20 per ten minutes.

### Payment status check · Before CP-04.4

A small part of CP-05, moved forward with the owner's approval on 24 December 2026.

- **An address that was opened earlier comes back only if the provider says, in the same request, that no money has arrived.** `/pay` asks `/v0/status` with our partner key, about the saved address and never one from the request. The page calls `/pay` after a reload and again right before the wallet opens, so both are covered. A brand-new address is shown without asking, because nobody has seen it.
- **The rules were already in Rust.** The status word goes through `settle`, the result is saved, and `resume` decides whether the address may be shown. No new operation, route, table, switch or dependency was added. The core and its vectors are unchanged.
- **Any other known word locks the invoice.** Money that was seen stays seen, even if the provider later says "pending" again. If two checks finish together, each answer is judged on top of the other, so neither is lost.
- **No clear answer shows nothing and saves nothing.** That covers a timeout, any error code, an unreadable reply, an unknown word and a reply about another address. The client can try again.
- **On `cp-04-bsc-checkout` it can't mark an invoice paid.** Only the status word is used there, so even `SUCCESS` ends as "in progress". [CP-05.1](#cp-051--showing-paid) adds the rest of the evidence. `REFUNDED` and `FAILED` stay locked on both branches, so the client needs a new invoice.
- **The browser checks too.** Right before the wallet opens it reads how much USDT the one-time address holds. Anything above zero, or no answer, stops the payment. This is for the minutes before the provider notices a payment.
- Evidence. 207 app tests, 4 of them new, 50 Rust tests, both audits, format, lint, web build, Vercel build and bundle check on a clean copy. Each of the 14 new guards was removed in turn and a test noticed every time. Tried in the built-in Chromium with a stand-in wallet and server: money already on the address, money seen after a reload, money seen between the last two clicks, and an outage. No second payment was sent.
- **What is left of the gap.** A payment that was sent but isn't in a BSC block yet is invisible to both checks. A client who reloads in those seconds sees the warning "You already started this payment" and has to press "I haven't sent it" to go on. In the same tab the page refuses by itself.
- **Not proven.** The real `/v0/status` was not called by this code, so a safe reload is more likely now but not proven.
- **First thing to confirm in CP-04.4, before any money moves.** Every press of "Pay" now needs a status reply that names the address. The owner's visibility run got a reply for a new quote, but that the reply repeats the address rests on the docs. If it doesn't, nobody can pay and nothing is sent.
- **Watch in CP-04.4.** Note how long the provider takes to notice a payment, which words it uses, and the address's USDT balance at the same moments. If the provider empties the address before its word changes, both checks would pass for a while.
- What this left for CP-05, showing "Paid" within the 24 hours the details are kept, is in [CP-05.1](#cp-051--showing-paid).

### CP-05.1 · Showing "Paid"

Branch `cp-05-reconciliation`, from the head of `cp-04-bsc-checkout`. Built on 25 December 2026 with stand-ins only.

- **"Paid" needs two sources that agree.** NEAR Intents must say `SUCCESS` and repeat the route, the merchant, the private destination, the address and the delivered amount. Its reply lists transactions but not who sent them or when, so the server then reads those on BNB Smart Chain.
- **The rule is in Rust** (`evidence.rs`, operation `reconcile`). It gets the raw reply and the raw receipts, builds the evidence and passes it to the existing `settle` rule. No value is taken from our own saved attempt, or a match would prove nothing.
- **A deposit is a USDT transfer into this payment's address.** The sender is the one in the transfer log, so a smart wallet works. Other listed transactions, such as money going back to the client, are ignored. If any listed transaction can't be read, nothing is settled yet.
- **Missing means wait, wrong means a person.** A missing fact keeps the payment in progress, and a later look can still settle it. A wrong wallet, amount or merchant, a late deposit or a second one ends in `review`. The page then says "Needs a look", and only the merchant can [end it](#cp-053--ending-a-payment-that-needs-a-look).
- **Who looks.** The client opening the invoice, the merchant opening their list or an invoice, "Pay", and `GET /api/jobs/expire`. The client's page looks every 15 seconds for ten minutes once money may be on its way. The merchant has "Check payments". It works while new payments are paused.
- **Limits.** 60 looks per payment and 600 in total in ten minutes, counted before the provider is asked. A look that fails never breaks the page. It shows what was saved last.
- **Paid date.** `private_attempts` has a new column, `paid_at`, set by the write that settles. Older tables get it on first use. A paid invoice is kept for a year from that date.
- Evidence. 219 app tests on SQLite and Postgres, 57 Rust tests, 458 shared vectors, 18 of them new with answers written by hand, both audits, format, lint, web build, Vercel build and bundle check on a clean copy. 48 guards were removed in turn. Tests noticed 45 at first and all 48 after three tests were added. Tried in the built-in Chromium with a stand-in wallet and server, at desktop and phone width: the page changes to "Paid" by itself, then stops asking. The chain part was also run on five real public USDT transfers, read only: the real sender settled and another wallet did not.
- **Not proven.** No real status reply of a paid quote has been seen. CP-04.4 must confirm that `swapDetails.amountOut` is there and equals the invoice amount exactly, that the deposit is in `originChainTxHashes`, and that the route is repeated. A field that is missing keeps the payment "in progress". An amount that differs by even one unit goes to `review` for good, so the first real reply must be looked at before this code judges it.
- **Safe order for CP-04.4.** Rewritten on 27 December 2026. It runs on `main`. Only with the owner's approval of the wallets, the amount and the fees.
  1. Set `NOTARA_HOLD_VERDICT=1` next to the other private switches, then start the server. While it is on, a payment is followed and locked, so nobody pays twice, but nothing the provider says can make it "Paid", "Needs a look", refunded or failed.
  2. Open the address in the browser. **Before any money moves**, run `npx tsx --env-file=.env.local --env-file=.env.private.local scripts/check-payment.ts`. Its first line has to say that the verdict is held. If it doesn't, stop: the switch is missing from the files, and the server has to be started with those same files. The status word should be `PENDING_DEPOSIT` and "address repeated" should be yes.
  3. Pay. The page then shows a payment in progress. It stays that way however long you wait, and that is right.
  4. Run the same script again once NEAR Intents is done. It prints field names, yes or no for each match, and what the rule would decide without the hold. It changes no payment. "this code would call it paid" is the good answer. "STOP" means the rule has to be fixed before the hold is lifted.
  5. Take the switch out, start the server again and open the invoice. That look decides as usual. **Do it within 22 hours of opening the address**, because the provider's details are deleted then, and after that only the business can say what became of the payment.
- **Still open for CP-05.2.** `REFUNDED` and `FAILED` stay locked as "in progress", and an unpaid quote still closes its invoice. Ending an attempt lets the next `/pay` open a second address, and "Pay" in an old tab calls the same route. So a new attempt needs its own request first.
- The background job got its schedule in [CP-05.4](#cp-054--the-hourly-background-job).
- One wallet transaction that pays two invoices at once settles only the first. The second stays in progress.

### Prepared for parallel work · 25 December 2026

- The owner asked for several sessions in separate worktrees, planned so that they don't collide or build the same thing twice. [The sprint plan](CONFIDENTIAL_SPRINT.md) holds the shared rules, who owns which file, the order of PRs and the owner's open decisions.
- `server/index.ts` now hands `/receipts/*` and `/withdrawals/*` to their own files, which answer "not found" until they are built. `moreTables` lets those files keep their own private tables, and the cleanup job calls both.

### CP-05.2 · Paying again, and clearer screens

Built on 26 December 2026 with stand-ins only. The owner asked for both.

- **An unpaid payment ends** when its deadline was over for 15 minutes, NEAR Intents still says `PENDING_DEPOSIT`, and the one-time address holds no USDT on BNB Smart Chain. If one of the three is missing or unread, it stays open. The rule is in `evidence.rs`.
- **`REFUNDED` and `FAILED` end a payment** when the reply names its address. The client is told which one it was, and a failed one warns them to check their wallet first.
- **Another payment needs the client's own request.** They confirm how many payments have ended (`retry` in `settlement.rs`). An old tab, a reload, or the press that finds out never opens a new address. A double click opens one.
- **Screens.** The client sees three steps, each something Notara really knows: sent, seen by NEAR Intents, paid. The payment screen shows the two amounts first and folds the rest. The merchant gets a list of what to do first, and "See what a stranger sees" on a new invoice.
- **Not proven.** What NEAR Intents reports for an unpaid quote after its deadline, and what it does with money that arrives after an attempt ended. We expect `PENDING_DEPOSIT` and a refund to the client's wallet. If it answers something else for an unpaid quote, the payment just stays open.
- A payment nobody opens is now looked at by [the hourly job](#cp-054--the-hourly-background-job).

### CP-05.3 · Ending a payment that "needs a look"

Built on 26 December 2026 with stand-ins only.

- **The merchant gives one of two answers**, on the invoice in their list. "The money arrived" closes the invoice: it can't be paid again, shows as "Closed" and has no receipt. "It never arrived, or it went back" ends the payment, and the client may pay again after they say that they have their money. An answer is final.
- **Their word never makes an invoice paid.** "Paid" still needs both sources. Two answers exist because a payment that is off by the smallest unit also lands here, and then "pay again" alone would invite a second payment.
- **When.** For a payment in `review` at any time. For any other unfinished payment once the provider's details are gone, because nothing finds out by itself after that. The page then says "Needs a look" too.
- **A check against paying twice.** While the provider can still be asked, "it went back" also needs its `REFUNDED` or `FAILED`. After that the merchant decides alone, and the client is told to check their wallet first.
- The rule is `resolve` in `settlement.rs`. The answer is kept inside the encrypted standing, so the tables didn't change. A closed invoice is kept for a year, like a paid one. A client, another merchant and a made-up id all get the same "not found".
- Evidence. 301 app tests, 60 Rust tests, 705 shared vectors, both builds and the bundle check on a clean copy. Ten guards were removed in turn. Tests noticed nine, and the tenth after one more test. Tried in the browser at phone width with a stand-in server.
- **Not kept.** Which detail didn't match. The page names the four possibilities.

### CP-05.4 · The hourly background job

Built on 26 December 2026.

- **What runs.** Every hour, up to 15 minutes late: look at payments in progress and withdrawals on their way, then delete what is due. The work is in `server/private-job.ts`. It is safe to run twice or at the same time.
- **How.** A Vercel Schedule (beta) in the build output, `scripts/build-vercel.mjs`, that calls its own function, `server/vercel-job.ts`. Vercel's `schedule/v1beta` trigger makes that function private: it has no address, so there is no secret to set. **Never put that trigger on the `api` function**, or the whole backend goes offline. The bundle check refuses it.
- **Plans.** Vercel's limits page allows this on every plan. Hobby has 5,000 scheduled runs per team and billing period, and an hourly job uses about 744.
- **Without `NOTARA_DATA_KEY` it does nothing**, not even open the database. That is the public site today.
- **Provider details are now due after 22 hours** instead of 24. With the longest gap between two runs, 75 minutes, they are gone within the 24 hours the provider allows.
- `GET /api/jobs/expire` with `CRON_SECRET` still does the same job. Since [CP-10](#cp-10--what-the-audit-found) a server that isn't on Vercel also runs it by itself.
- **Limit.** Ten payments per run, the longest unchecked first. That is enough for about 200 open payments a day. Raise it when more are open.
- The first push failed in CI on a test that counted log lines: Node 22, which CI uses, logs an extra SQLite notice. Run the tests on Node 22 before a push, not only on a newer version.
- Evidence. 302 app tests on Windows and on Linux with Node 22, and the bundle check calls the packaged job from an empty folder, with and without a storage key.
- **It runs on Vercel.** The owner saw a run in the Schedules tab on 26 December 2026. Private storage isn't set up there, so it had nothing to do. A run with real data is not proven yet. Each run shows in the project's Schedules tab and in the logs as "Private payments job: ...". Vercel doesn't retry a failed run. The next hour does the work.

### CP-05.5 · Automatic screen tests

Built on 27 December 2026.

- **What runs.** `npm run web:build`, then `npm run test:screens`. Eight journeys are clicked through in Microsoft Edge with an empty profile: pay and show a receipt to an accountant, a stranger with the link, a returned payment paid again, a wallet that is closed or gives no clear answer, both answers to "Needs a look", a withdrawal, and the site with private payments off.
- **What is real.** The server, its storage and encryption, the Rust rules, the built website and every signature check.
- **What is a stand-in**, in `screens/world.ts`. NEAR, NEAR Intents, BNB Smart Chain and both wallets. The key that NEAR Intents signs its quotes with is replaced in the test process only. Any address the stand-ins don't know fails the test, on the server and in the browser, so nothing leaves the computer.
- **A gap it found.** A business that had its list open got no way to see a new payment without reloading the page. "Check payments" now shows whenever there is an invoice.
- Evidence. Nineteen things were broken on purpose in throwaway copies, one at a time. The tests notice 18. The other one only loads a price earlier than needed, with no payment address and nothing to see on the page. The width check first missed content that is too wide for a phone, because `<main>` and the side panel hide it. It looks inside them now.
- **Limit.** Stand-ins can only answer the way we think the real services do. This proves the screens and the rules together, not a real payment, a real wallet or a real phone.

### CP-05.6 · Opening an invoice on a phone

Built on 27 December 2026.

- **The problem.** A phone's normal browser has no wallet in it, so a client who tapped the link got stuck at "No BNB wallet found".
- **Now** the page offers "Open in MetaMask", "Open in OKX Wallet" and "Copy link" for any other wallet. It also notices a wallet that the app adds after the page has started.
- **The part after "#" isn't sent with a web request on the way.** MetaMask's link keeps it after "#", and its app opens the address with it, as its source shows. OKX's own scheme goes straight to the app. The wallet app itself sees the whole address and may report it to its maker. That part alone opens nothing without the client's signature.
- **When MetaMask's app doesn't catch the link**, its server sends the phone to the app or the app store without the part after "#". The client then sees "This link isn't complete", which now says to use "Copy link".
- **OKX's format is second-hand.** OKX's own page about it is offline today. It's the format other projects use.
- **No button for Trust Wallet or Binance.** Trust's developer pages are offline and iPhones may not have its browser. Binance's package has no such link. "Copy link" covers both. Don't add a button from memory.
- **A wallet without BNB Smart Chain** is offered the network, and shows it before it adds it. The payment still stops unless the wallet is really on chain 56.
- **Not proven.** No wallet app on a real phone has opened a link yet. Try both buttons on Android and on an iPhone before the first real payment.
- Evidence for this step and the next. 304 app tests on Windows and on Linux with Node 22, 60 Rust tests, both builds, the bundle check and nine screen journeys. Eleven things were broken on purpose. The tests noticed ten, and the eleventh after one test was fixed.

### CP-05.7 · Saving a receipt as a PDF

Built on 27 December 2026.

- **Who.** The business, the client and the person who was shown a receipt. Each file has only what that person sees, without the business's balance.
- **How.** The browser's own print window, so there is no new library, every language works and the file is made on the person's device. `SaveReceipt.tsx` prints only the receipt.
- **A trap.** Browsers print the page's address on the paper. The secret part of a private link is taken out of the address while the window is open, and put back after. This was tested in Edge only. Safari and Firefox may report the end of printing at another moment, so look at a real file from each. If a browser never says that printing ended, the next touch or key puts it back.
- **Limit.** The browser inside a wallet app may not be able to print. The page tells the client to take a screenshot then. Someone can change a file, and each file says so.

### CP-05.8 · A try in a real browser with real wallets

Done on 27 December 2026 on the owner's computer, with real payments and withdrawals off.

- **Worked.** In Brave, a real NEAR wallet connected on mainnet and signed in, a private invoice was made, and a real BNB Smart Chain wallet opened it as the client. Paying said that it isn't available. No money moved.
- **Fixed after it.** The wallet chooser started on testnet on the private page. It starts on mainnet there now. The tip about a testnet wallet also showed on mainnet. "Check payments" said nothing when nothing had changed. Now it gives the time and what it found, without claiming that no payment exists, because a look at NEAR Intents can fail.
- **Found by the new tests.** A wallet that never answered while connecting left no message at all. The page's own text contains the word "reject", which was read as the person closing the wallet.
- **A test that failed by chance.** GitHub's first run of this stopped on an older test. It looked for the balance, "250", anywhere in a saved receipt, and a random transaction hash has those digits about once in forty runs. It looks for the whole number now.
- **Not proven.** A real payment, a paid receipt and the wallet buttons on a real phone.

### CP-10 · What the audit found

Built on 27 December 2026 with stand-ins only. The [audit](steps/CP-10-private-audit.md) lists the findings, and [the notes](steps/CP-10-rules.md) say how each one was fixed and what isn't proven.

- **Holding the verdict.** `NOTARA_HOLD_VERDICT=1`, for the first real payment. See the [safe order](#cp-051--showing-paid).
- **Cancelling.** A business can cancel its own invoice while no payment is open, paid or in review. The client then sees that and gets no price or address. It can't be undone, and it is deleted on the same day as before. A cancel takes the one place an invoice has for an open payment, so the same database rule that allows one payment lets only one of a cancel and a payment win.
- **The hourly job.** Each part runs even if another fails, and a failed part makes the run fail with its name in the log. A server that isn't on Vercel runs it by itself, at the start and every hour.
- **A second BNB Smart Chain address.** Asked only when the first (`BSC_RPC` or its default) doesn't answer or answers with an error. A transaction's receipt and block always come from the same one.
- **No registry on mainnet.** The client reads that once, as a plain note under the price. A registry that exists but doesn't answer is still a warning. The risk decision didn't change.
- **More rules in Rust.** What a business may enter, the exact text it signs, how long an invoice can be paid and is kept, where it stands and what is shown of it. The signed text of version 1 is pinned byte for byte by vectors that the earlier TypeScript answered. **Never change it.** Saved invoices are checked against it again.

### CP-10.1 · Everything joined, on this computer

28 December 2026. The owner asked for every feature in one local Notara, to try and to fix. The three pieces were reviewed and joined into the local `main`: [the rules](steps/CP-10-rules.md), [the design](steps/CP-10-design.md) and [the paper trail](steps/CP-09-paper-trail.md). The owner then asked to push it, and it went to `main` in four steps on the same day: the plan notes, the rules, the design, and the paper trail with everything finished while joining.

- **Finished while joining.** The pages behind private links have the steps and the title of a payment page, and a receipt shows its amount large. They say so when private payments are off, instead of asking for a code. A cancelled invoice shows no steps and doesn't ask the client to agree to anything. The guide, the docs page and the data map cover the new features.
- **Two older faults on every page, fixed.** The search box ran over the buttons of the top bar at about 1024 px. Every text field and checkbox looked as if someone was in it, because the focus ring was always on.
- **One gap from joining, fixed.** The job's test expected four parts, and there are six now.
- **Practice mode.** `npm run practice` and `npm run practice:paid`, see the [operations review](CONFIDENTIAL_OPERATIONS.md#trying-it-without-money). Its payments are made up, in a database of their own.

| Check | Windows, Node 24 | Linux (WSL), Node 22, clean clone |
|---|---|---|
| Type checks | Passed | Passed |
| App tests | 359 of 359 | 359 of 359 |
| Screen journeys | 23 of 23 | Not run, there is no browser |
| Rust format, lint and tests | Passed, 61 tests | Not run again |
| npm audits, Vercel build, bundle check | Passed, 1,199 shared vectors | Not run again |

Linux ran before the focus ring fix, which changed only two styles and a screen test. No contract changed, so none was built.

**Not proven:** the same as before joining. No real payment, withdrawal or payout, no real phone, no Neon, and nobody at an exchange or a bank was asked. The owner hasn't tried the joined version with real wallets yet.

### CP-08.3 · The paper trail in what judges see

29 December 2026. Private payments are off on the public site, so the simulation is all a judge can click through, and it didn't show the paper trail.

- **A seventh view, "Cash-out".** An exchange asks where a withdrawal came from, and the visitor opens the report as its reviewer. It uses the real report component with made-up facts. A test gives the same facts to the Rust rules and requires exactly the same report.
- **Same story everywhere.** Homepage, README, JUDGE.md, the hackathon page, the [X post and the video script](steps/CP-08-story.md). Each says that no exchange or bank was asked.
- **Checks.** Types, 360 app tests on Windows and on Linux with Node 22, 24 screen journeys, 61 Rust tests, both audits, the Vercel build and the bundle check. No server or Rust code changed.
- **Pushed to main** on 29 December 2026, step by step, after the owner said yes. GitHub and Vercel passed each time.
- **Live site opened page by page** after the push, on a desktop and a phone, without a wallet. The simulation runs to its seventh step, and the private API answers "not found". One fault, older than this work: the vault's name on the Vault Console opened a doubled explorer address. Fixed with a screen test and pushed the same day.

### Days to 2 January

A bolder order with new features waits for the owner's choice in [the upgrade plan](CONFIDENTIAL_UPGRADES.md). Until then, this one counts.

Written on 27 December 2026. The owner wants the building finished before 2 January. The track page was read again that day. Its four links, its dates and what it judges are unchanged.

**Tried that day with real wallets, no money moved.** With live prices on and real payments off, the client opened an invoice in Brave and saw a real mainnet price, about 1.1% above the invoice. "Get the payment address" refused, as it should. All seven groups of practice quotes passed again. The wallet chooser and "Check payments" fixes from CP-05.8 work there. The tip for a silent wallet was not tried again by hand. The client's wallet holds no USDT and no BNB yet.

**Missing against the plan**, found by comparing it with the code:

- Nobody accepts terms before paying or making an invoice, and there is no terms page. The [operations review](CONFIDENTIAL_OPERATIONS.md#human-review-before-provider-use-and-public-release) asks for it before release.
- No support contact is shown anywhere. The same review asks for one.
- No menu link leads to `/private`.

| Day | Work | Needs from the owner |
|---|---|---|
| 27–28 Dec | The three missing parts | The support contact, and a look at the terms |
| 28–29 Dec | CP-04.4: one real payment of 1–2 USDC, run locally, then the search for traces | USDT and a little BNB in the client's wallet, and approval of the wallets, the amount and the fees |
| 30 Dec | CP-06: one real withdrawal, after reading the field names of the real text | A separate approval |
| 31 Dec | CP-07: storage, key and switches on the hosted site, then a rehearsal there | Approval for production |
| 1 Jan | Every `after-pilot` sentence, and the video script | The video and the X post |
| 2 Jan | Spare day for what the real payment teaches us | HackQuest registration confirmed |

## Evidence carried forward

The seven prior checks used the official production quote endpoint with dry mode, example recipients and a replacement partner key. Recheck using the current SDK and a controlled address. Store no real signed payloads in fixtures. None of these results demonstrate a funded transfer.

| Check | Required assertion for the repeatable dry suite |
|---|---|
| 1. Authenticated public control | Valid signature and matching public route. Never rely on a public quote alone to establish privileged access. |
| 2. Basic | 10 USDT exact input, BSC → NEAR public destination, basic mode echoed. |
| 3. Advanced | Same route and input, advanced mode echoed. |
| 4. Confidential exact output | Basic and advanced return exactly 10,000,000 USDC base units to an ordinary destination. |
| 5. Merchant credit quote | Both modes return the same exact output to CONFIDENTIAL_INTENTS for the merchant account. No immediate public withdrawal requested. |
| 6. Withdrawal quote | Both modes quote 10 USDC from CONFIDENTIAL_INTENTS to BSC USDT, refund into the merchant's confidential account. |
| 7. Cost comparison | Compare anonymous public and authenticated controls with confidential prices. Repeat 1, 10 and 100 USDC amounts. Separate required input, minimum input, possible refund, network costs and withdrawal fee. Never infer the confidential fee from the token difference. |

Every dry case must assert dry mode, matching policy, valid SDK signature and absence of a deposit address. Do not assume the signature by itself covers the confidentiality field. Recheck the pinned SDK's signed fields. A provider mismatch stops checkout. Keep quote and execution evidence separate.

## Plan review and open decisions

| Finding from review | Disposition and owner checkpoint |
|---|---|
| Current code accepts any successful checkout and returns checkout data through public invoice views. | CP-03 isolates records. CP-05 requires attempt-specific evidence. Test paid-state monotonicity and concurrent writers. |
| A signed link proves control of the signing account. It does not establish a legitimate business or control of a different payout address. | CP-01 proves account control. CP-03 binds the destination. Require separate verification for any changed identity. |
| Existing policy blocks above 200 USDC. Mainnet shared reports have been unavailable. | Use a small invoice and show honest WARN reasons. No weakening of the agent vault or merchant policy in this release. |
| A merchant may receive a quote for an account they cannot use. | CP-01 requires recovery and withdrawal feasibility before deposits. CP-04.4 and CP-07 require a real exit before public enablement. |
| A private payout may still be correlated through public status data or an immediate withdrawal. | CP-04.4 checks discoverability with a real payment and CP-07 repeats it. Disclose limitations in the demo. |
| Named NEAR wallet support, retention vs dispute evidence, signing permissions and available status fields need verification. | CP-00 and CP-01 document decisions. If evidence cannot uniquely identify a credit, keep manual review and disable automatic finality. |
| Browser encryption adds enrollment and recovery friction. | CP-03 must record the selected privacy model and test key loss. Receipt sharing is required since 23 December 2026, but never at the cost of payment recovery. |
| Timing and competition eligibility remain external risks. | Confirm new-work eligibility early, recheck the brief at CP-08 and document prior work. Keep the pre-event project intact. |

## Session checkpoint template

Append a short checkpoint in this file or the branch's PR log. Never paste secrets, real customer records or identifying transaction pairs. Record the final commit ID in the PR or next checkpoint to avoid a self-referential commit.

~~~text
Date / agent / phase.step / branch / base SHA / latest committed SHA
Completed work and exact paths
Uncommitted work and unrelated files to preserve
Commands run, exit codes, build artifacts and sanitized evidence
Diff review findings and fixes, outstanding reviewer or approval
Environment, flag state, migration status and live attempts requiring reconciliation
PR URL, CI result, merged SHA and remote tag when applicable
Blocker or decision, exact next step and first test to run
~~~

## Copy into Claude or Codex when resuming implementation

> Continue Notara confidential payments from docs/CONFIDENTIAL_HANDOFF.md. Read the current owner instructions, repository rules, implementation plan and release runbook. Inspect the working tree, open PRs, CI and merged tags. Reconcile the ledger and resume the first unfinished step without touching unrelated work. Preserve ordinary checkout and the vault. Use official NEAR and Intents docs. Test, build and review each step and the complete phase before any push. Use the exact registered branch, PR title and post-merge tag. Never push directly to main. Do not initiate funded actions or publish externally without the required permission. Update the handoff before stopping, including any blocked checks and the exact next action.

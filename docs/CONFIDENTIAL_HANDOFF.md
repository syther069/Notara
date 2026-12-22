# Resume Notara confidential payments

This is the continuation record for Codex, Claude or a human maintainer. Update after each numbered step and before switching sessions. Treat the worktree and remote PR history as authoritative if this file is stale.

## Start here

| Item | Current state |
|---|---|
| Stage | CP-00 merged, verified and tagged. CP-01.1 is on main through PR #2. CP-01.2 is implemented on `cp-01-merchant-access`, without a PR yet. |
| Next action | Two owner checks: the dry quotes for CP-01.1 and a real wallet sign-in for CP-01.2 (steps in each section). Then CP-01.3. Do not tag `alpha.2` until all of CP-01 is merged. |
| Repository | [syther069/Notara](https://github.com/syther069/Notara). Fetched main and tags before branching. See [baseline](#cp-001--baseline). |
| Preserve | Exclude unrelated local files and prior-event instructions. The three planning documents belong in CP-00. |
| Local guidance | Read applicable repo rules and local CLAUDE.md. If the launcher fails, use `uv tool run --from graphifyy==0.9.103 graphify` with the normal arguments. Query and post-change update both succeeded using this command. Keep generated output local. |
| Credentials | Prior dry checks used a locally configured partner key. Never print it or put it in a prompt, PR, log, screenshot or browser. CI and examples use fake data. No user wallet keys needed for development. |
| Approval boundary | A plan or previous dry-run permission does not authorize funded tests, key registration, signing, changes to live secrets, deploying, publishing or contacting anyone. Check current owner instructions before external actions. |
| Release process | One branch per phase. Review, test and build each step, then gate the entire diff before each push. Draft PR, review, checks, PR merge, post-merge verification, annotated tag. No direct main pushes. |

Read [the plan](CONFIDENTIAL_PAYMENTS.md) and [release register](CONFIDENTIAL_RELEASES.md) before beginning. Each numbered item under a phase is its step ID, e.g. CP-02.3 means step 3 of CP-02. Check the remote tag target and review state before advancing. Do not repeat a completed or ambiguous money movement.

## Phase ledger

Use `[ ]` for pending and `[x]` only after the step's review and build evidence is recorded. A checked step does not imply a merged PR. Keep the status below synchronized with GitHub when resuming.

| Phase | Step 1 | Step 2 | Step 3 | Exit evidence | PR / merged SHA / tag |
|---|---|---|---|---|---|
| CP-00 | [x] Baseline | [x] CI | [x] Terms | Matrix and integrated CI passed | [#1](https://github.com/syther069/Notara/pull/1) / `e8f1d2a` / `notara-payments-v0.1.0-alpha.1` |
| CP-01 | [x] Adapter (live quotes pending) | [x] Wallet (real sign-in pending) | [ ] Exit path | Pending | [#2](https://github.com/syther069/Notara/pull/2) holds step 1 only / `9309fc5` / — |
| CP-02 | [ ] Types | [ ] Rules | [ ] WASM | Pending | — |
| CP-03 | [ ] Private tables | [ ] Auth | [ ] Views | Pending | — |
| CP-04 | [ ] Policy | [ ] Quote | [ ] BSC | Pending | — |
| CP-05 | [ ] Polling | [ ] Reconcile | [ ] Receipt | Pending | — |
| CP-06 | [ ] Preview | [ ] Withdraw | [ ] Grants | Pending | — |
| CP-07 | [ ] Rehearse | [ ] Pilot | [ ] Exposure | Pending | — |
| CP-08 | [ ] Demo | [ ] Docs | [ ] Submission readiness | Pending | — |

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
- Merged by the owner on 22 December 2026 as [PR #2](https://github.com/syther069/Notara/pull/2), merge commit `9309fc53d97dc87ce6177ae0cfc62d7a7fa05a55`. The merge came before CI finished. [CI on main](https://github.com/syther069/Notara/actions/runs/51112018616) then passed. CodeRabbit did **not** review it: it skips automatic reviews on repositories with fewer than 10 stars and must be started by hand on each PR. This code still needs that review, so include `server/oneclick.ts` in the CP-01 PR's review request.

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
- Known limits. Sessions live in one process, so on Vercel a request can land on another instance and look signed out. Move them to encrypted rows in CP-03 before any hosted use. The provider documents no way to revoke tokens, so logout only forgets them here. Challenges have no rate limit, only a cap of 5,000 held at once.
- To finish the step, the owner runs the app locally with `NOTARA_CONFIDENTIAL=1`, opens `/private` with a controlled mainnet account, signs in, compares the balance, switches account, signs out and signs in again. Registering a key costs a small fee and needs the owner's decision at that moment.
- First CP-01.3 test. A withdrawal request must be refused if its destination, asset, amount or fee differs from what the merchant was shown.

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
| A merchant may receive a quote for an account they cannot use. | CP-01 requires recovery and withdrawal feasibility before deposits. CP-07 requires a real exit before public enablement. |
| A private payout may still be correlated through public status data or an immediate withdrawal. | CP-07 checks discoverability and documents it. Disclose limitations in the demo. |
| Named NEAR wallet support, retention vs dispute evidence, signing permissions and available status fields need verification. | CP-00 and CP-01 document decisions. If evidence cannot uniquely identify a credit, keep manual review and disable automatic finality. |
| Browser encryption adds enrollment and recovery friction. | CP-03 must record the selected privacy model and test key loss. Cut optional sharing before sacrificing payment recovery. |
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

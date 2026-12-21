# Resume Notara confidential payments

This is the continuation record for Codex, Claude or a human maintainer. Update after each numbered step and before switching sessions. Treat the worktree and remote PR history as authoritative if this file is stale.

## Start here

| Item | Current state |
|---|---|
| Stage | CP-00.2 local checks passed on `codex/cp-00-baseline`. |
| Next action | **CP-00.3** document data flow, operator responsibilities and release blockers. |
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
| CP-00 | [x] Baseline | [x] CI | [ ] Terms | Local checks passed | Pending |
| CP-01 | [ ] Adapter | [ ] Wallet | [ ] Exit path | Pending | — |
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

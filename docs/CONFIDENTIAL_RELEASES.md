# Notara confidential payments · PR and release runbook

Use with the [implementation plan](CONFIDENTIAL_PAYMENTS.md) and [session handoff](CONFIDENTIAL_HANDOFF.md). The rows describe intended changes. Use GitHub and the handoff to check actual release status.

## Release register

Use the exact branch, title and annotated tag for each phase. The last column is the planned PR summary and tag description. At release, adjust descriptions to the verified contents, explicitly list deferrals and record any approved naming change. Never tag a capability that did not ship. These tags version the confidential payments workstream independently of package.json. Branch names from CP-01 onward carry no prefix, by owner decision on 22 December 2026. CP-00 keeps its original branch name.

| Phase | Branch | PR title | Post-merge tag | Description |
|---|---|---|---|---|
| CP-00 | `codex/cp-00-baseline` | chore(ci): establish confidential payment release checks | `notara-payments-v0.1.0-alpha.1` | Record the pre-event baseline, add reproducible CI checks and keep confidential actions disabled by default. |
| CP-01 | `cp-01-merchant-access` | feat(intents): verify merchant ownership and quote capabilities | `notara-payments-v0.1.0-alpha.2` | Introduce the server-side 1Click adapter, isolated wallet sessions, balance access and dry-run route tests. |
| CP-02 | `cp-02-payment-core` | feat(core): validate confidential settlement decisions in Rust | `notara-payments-v0.1.0-alpha.3` | Enforce amount, route, transition and disclosure rules in a Rust crate tested natively and packaged as server-side WASM. |
| CP-03 | `cp-03-private-invoices` | feat(invoices): restrict signed invoices to authorized wallets | `notara-payments-v0.1.0-alpha.4` | Bind payment terms to authenticated parties, protect invoice content and isolate private records from legacy public views. |
| CP-04 | `cp-04-bsc-checkout` | feat(checkout): quote exact USDC receivables from BSC USDT | `notara-payments-v0.1.0-beta.1` | Validate the confidential destination, present payment terms, protect the BSC wallet flow against stale or substituted quotes and record one small real payment. |
| CP-05 | `cp-05-reconciliation` | feat(settlement): reconcile deposits and issue protected receipts | `notara-payments-v0.1.0-beta.2` | Persist attempt history, reconcile late and partial deposits, and issue one receipt per verified settlement. |
| CP-06 | `cp-06-withdrawals` | feat(merchant): authorize confidential withdrawals to BSC | `notara-payments-v0.1.0-beta.3` | Bind withdrawal requests to the merchant wallet and BSC destination, handle ambiguous submissions and constrain receipt access. |
| CP-07 | `cp-07-pilot` | test(payments): verify the complete confidential payment lifecycle | `notara-payments-v0.1.0-rc.1` | Document the controlled pilot, recovery checks, metadata exposure, residual risks and operational rollback procedure. |
| CP-08 | `cp-08-release` | docs(release): publish the confidential payments judge guide | `notara-payments-v0.1.0` | Deliver the reproducible demo, integration guide, privacy boundaries and verified evidence for the Confidential Payments nomination. |

## Workflow for every numbered step

1. Start from the latest merged predecessor. Inspect branch, remote, worktree, untracked files and branch protection. Fetch remote refs and tags when implementation begins. Compare with the recorded baseline. Do not overwrite local work, repurpose another feature branch, commit secrets or include unrelated files. Use an isolated branch and name it from the register. Stop on a conflicting tag.
2. Define the acceptance case and a failing test first for code changes. Make the smallest change for that step. Run targeted tests and the relevant build. Check both expected success and at least one rejection. Review the actual diff for access, privacy, money movement, duplicate actions, failure handling and regressions. Rework and rerun until clean. Record the step ID, commands, results, review findings and next action in the handoff. Use focused local commits per step. For documentation-only steps, check links, commands, published claims and rendered output.
3. Follow local repository workflow including Graphify after source changes. Check the resulting diff and generated files. Do not stage ignored local metadata. Use explicit paths for staging. Verify the complete staged diff including new files. An unavailable local tool is a recorded gap, never a passing result.
4. **Before any branch push or PR creation**, rerun the phase exit scenarios and complete clean build matrix below. Read the full diff against the intended base including migrations, workflows and lockfiles. Verify no unrelated changes, keys, auth responses, private account data, raw quote dumps or customer metadata. Record the candidate SHA and unresolved risks. Do not push failed, unreviewed or partial work. Reapply these checks before each corrective push.
5. Push only the topic branch. Open a draft PR into `main` with the registered title, full description and proposed tag. No direct commits or pushes to `main`. Complete GitHub checks on the exact head, review the rendered preview, resolve comments and request a human review of fund handling, privacy and release risks. Never invent reviewer approval. Refresh the branch and rerun checks if the base changes. Switch to ready only when all applicable checks pass.
6. Merge only through GitHub PR review with required checks and approvals satisfied. Prefer a squash merge with the PR title and number. No bypass, force push or unreviewed auto-merge. Confirm the resulting SHA is on upstream main and the integrated build and smoke tests pass. A merged feature does not automatically authorize live payments or public launch.
7. Create the annotated tag at that **specific merged SHA** with the verified description, PR number and evidence reference. Publish only that tag. Verify its remote target. Never move or overwrite a published tag. Record the remote PR URL, merge SHA, tag, review evidence and next step in the handoff at the next branch start. For the final tag use the GitHub release notes as the durable post-merge record. No direct main edit to update a log.

## Test and build matrix

Run in an isolated clean checkout with Node 22.13+ and the repository Rust toolchain. Keep real credentials out of test and preview builds. Before every step commit run targeted checks and the affected build. Before each push, PR and merge ensure the complete candidate passed the full matrix. Reuse results only for identical source, dependency lockfiles, toolchain and environment. Document exact commands and exit statuses.

| Check | Commands or acceptance |
|---|---|
| Install and compile | `npm ci`, `npm --prefix web ci`, `npm run typecheck`, `npm run web:build`. Both lockfiles must stay clean. |
| Regression | `npm test` covers passport, agent, server and web libraries. Include standard public invoice, NEAR direct pay, gasless links, owner approval and vault policy. Run service tests on SQLite and disposable Postgres. |
| Rust | `cargo fmt --all -- --check`, `cargo clippy --workspace --all-targets --locked -- -D warnings`, `cargo test --workspace --locked`. Follow the README's Windows NASM setting. Establish any pre-existing lint failures at CP-00 and resolve separately, without silently weakening CI. |
| Contract checks | Build both existing contract crates from their own directories with `cargo near build non-reproducible-wasm --locked` in isolation. Run vault and registry smoke tests via near-mock or near-sandbox. Reproduce changed contract artifacts using the pinned metadata before any contract release. No contract deployment in this plan. |
| New Rust artifact | From CP-02, add and document a pinned build task for the payment crate and wasm-bindgen Node bindings. Generate the module before any dependent tests. Run native/WASM parity tests and a packaged cold-start probe with an accepted and rejected route. Validate WASM loading without relying on files outside the package. |
| Deployment bundle | At every phase build with `node scripts/build-vercel.mjs` in a disposable checkout. The script replaces generated output. Check public mode, headers, static files and absence of secrets. From CP-02 run this after WASM generation. |
| UI and privacy | For new screens run browser tests with two isolated wallet roles plus a stranger. Cover desktop and narrow screen, keyboard, reload, account change, expired links, failed provider calls and network mismatch. Inspect server responses, storage, logs, telemetry and public stats. |
| Review and integrity | `git status --short`, `git diff --check`, `git diff --cached --check`, `git diff --check origin/main...HEAD`, `git diff origin/main...HEAD`. Inspect new files too. Review dependency changes and production advisories. Capture sanitized results in PR evidence. |

**New test targets** such as WASM parity, contract smoke tests, database integration, feature flags and browser automation are deliverables, not existing npm scripts. Introduce each harness with its first relevant phase and require it thereafter. CP-00 sets up baseline CI and contract smoke coverage. Use separate trusted manual checks for live dry quotes. No funded checks, private credentials or access to production databases on PR CI.

## CP-00 checks and release checklist

Use [the workflow](../.github/workflows/ci.yml) as the executable reference. The application job runs the npm matrix and `node scripts/check-bundle.mjs` after packaging with a synthetic `ONECLICK_JWT=cp00-secret-canary`. Use an isolated checkout without local environment files or credentials. The bundle test starts the packaged function on loopback. The PostgreSQL test uses in-memory PGlite behind the Neon driver's HTTP interface. It checks SQL and atomic updates in one engine, without testing Neon networking or distributed contention.

The contracts job uses Rust 1.95.0 with rustfmt, Clippy and the wasm32-unknown-unknown target, cargo-near 0.23.0 and NEAR Sandbox 2.15.0. CI verifies the Linux archives before running them. On Windows, set `AWS_LC_SYS_PREBUILT_NASM=1` and append `--abi-features near-sdk/unit-testing` to the contract build commands for the host ABI linker. Keep that flag out of WASM features. Run `node scripts/smoke-contracts.mjs` from the root on Linux or WSL with the two fresh artifacts and root npm dependencies. Set `NEAR_SANDBOX_BIN_PATH` to the verified Linux binary to skip automatic download. Use a disposable sandbox. No public RPC or testnet keys are needed.

- [ ] Author records the base, candidate, clean installs, targeted negative tests, full matrix, advisory review and both contract checks. Verify the lockfiles and workflow before publishing the branch.
- [ ] Release reviewer confirms the PR head, green CI, review of the preview and privacy boundaries, and the absence of credentials or live calls. Check that the ordinary checkout and recovery paths still work.
- [ ] Keep `NOTARA_CONFIDENTIAL` unset and `NOTARA_PAUSE_DEPOSITS` unset for CP-00. Neither variable belongs in the browser. Confirm the public package refuses confidential routes. Future enablement requires the [operations review](CONFIDENTIAL_OPERATIONS.md) and separate owner approval.
- [ ] Before merging, record human approval, clear outstanding comments and rerun on any new head or changed base. After merging, check integrated main, tag only the tested merge and update the handoff at the next branch start.

## PR description template

Copy this into the PR body and replace each bracketed item. Paste the exact register title into GitHub's title field.

~~~md
## Purpose
[User outcome and phase ID. Explain why the change is needed.]

## Release
- Proposed annotated tag `[exact registered tag]`
- Base `[base SHA]` and candidate `[head SHA]`
- [Verified summary, changes to existing behavior, explicit exclusions]

## Design and risk
- [Data read or retained, signing authority, fees, public exposure]
- [Migration compatibility, feature flag defaults, failure behavior]

## Verification
| Step | Test and build commands | Result and evidence | Review and corrections |
|---|---|---|---|
| [CP-xx.1] | [exact commands] | [result and sanitized link] | [findings and resolution] |

## Rollout and rollback
[Enablement criteria, owner, disable procedure, outstanding deposits and withdrawals]

## Remaining limitations
[Unverified paths, simulations, deferred items and follow-up owner]
~~~

## Incident and rollback rule

Disable new deposits first. Keep reconciliation, authenticated history and safe exits working. Freeze only the affected action if its integrity is uncertain. Inventory pending references, investigate and notify the owner without publishing customer data. Prefer backward-compatible schema changes and rollback through a tested revert PR. Never erase paid records, retry an uncertain transfer automatically or roll back to an application unable to service outstanding funds. A correction gets a new reviewed PR and unique tag.

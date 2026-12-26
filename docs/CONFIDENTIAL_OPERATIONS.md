# Confidential payments operations review

CP-00.3 · 21 December 2026 · **Live checkout remains disabled.** This is the release review for the proposed flow. Only the switches, namespace guard and offline checks exist at CP-00. No customer account is approved for testing. Use this with the [plan](CONFIDENTIAL_PAYMENTS.md), [release checklist](CONFIDENTIAL_RELEASES.md) and [handoff](CONFIDENTIAL_HANDOFF.md).

## Switches and incident handling

[Server policy](../server/confidential.ts) reads exact strings at each check. Deployment configuration may require a restart or redeploy. Verify the effective state across instances. No flag bypasses wallet authorization or the payment policy.

| NOTARA_CONFIDENTIAL | NOTARA_PAUSE_DEPOSITS | NOTARA_REAL_PAYMENTS | Permitted by the capability check |
|---|---|---|---|
| Missing or anything except `1` | Any | Any | None. The server returns 404 for the reserved namespace. |
| `1` | Missing or anything except `0` | Any | Authenticated reads, reconciliation and withdrawals only. |
| `1` | `0` | Missing or anything except `1` | Prices too. They are dry quotes with nothing to pay to. |
| `1` | `0` | `1` | Real deposit addresses too, so real money can move. Keep off until the owner approves CP-04.4. |

Real withdrawals have their own switch, `NOTARA_REAL_WITHDRAWALS`. Exactly `1` allows them, on top of `NOTARA_CONFIDENTIAL=1`, whatever the deposit switches say. Keep it off until the owner approves the first real withdrawal. To stop withdrawals in an incident, remove it. Those on their way are still followed.

Everything private, sign-in included, also needs `NOTARA_DATA_KEY`, 32 random bytes in base64 (`openssl rand -base64 32`). Without it private requests answer 503. Keep a copy outside the host, because losing it loses every private invoice. On Vercel a private hourly schedule runs the cleanup job, which keeps working when `NOTARA_CONFIDENTIAL` is off. `CRON_SECRET` is needed only to call it by its address.

1. For a deposit incident set `NOTARA_PAUSE_DEPOSITS=1`. After rollout, test that new instructions cannot be issued or redisplayed. The server checks `pay` before it asks for a real quote and again right before it returns an address, new or saved. An issued address cannot be recalled. Inventory pending attempts and continue watching late deposits.
2. Keep the master switch on for an active service with outstanding funds. Verify history, reconciliation and safe merchant exits independently. If an exit itself is suspect, isolate that action and escalate to the owner. A global shutdown requires a separate recovery route. Never resubmit an uncertain transfer.
3. Record detection time, affected actions and a private reference. Escalate suspected API incidents to the security owner immediately. Section 4.5 requires provider notice within 24 hours, cooperation and prior written consent for public statements or regulatory notices unless law requires otherwise. Have the responsible owner handle notices and legal deadlines. Restore deposits only after reconciliation, reviewed remediation, repeat checks and owner sign-off.

## Permitted accounts

| Environment | Scope |
|---|---|
| Pull requests and local automation | Synthetic invoices, in-memory PostgreSQL, isolated SQLite and ephemeral Sandbox validator and subaccounts. No partner key, customer data, public transactions, production database or wallet session. |
| Manual provider checks | Only after authorization and eligibility review. Use dedicated operator-controlled BSC payer and refund accounts and a separate merchant-controlled NEAR account. Use a third isolated test wallet for access denials. Start with dry requests and confirm there is no deposit address. Never use a stranger's address or a shared session. |
| First real payment (CP-04.4) | One payment of 1–2 USDC from a controlled BSC wallet to a controlled merchant account, run locally with production off. Blocked until the CP-01 exit checks pass. The same approval record, owner permission and wallet confirmation apply as for the pilot. |
| Controlled pilot | Blocked until CP-07 requirements are met. Record participants, control and recovery proofs, permitted jurisdictions, chain, assets, fee and spend caps, support contact and expiry in a restricted approval record. Require specific owner permission and a fresh wallet confirmation for each funded action. No automatic retry. |

## Data map for implementation and review

| Record | Visibility and purpose | Storage and deletion rule |
|---|---|---|
| Legacy invoices and existing demo | Current public links, views and statistics may expose checkout fields. | Leave legacy behavior intact. Never write confidential attempts, parties or receipts into these documents, feeds or reports. |
| Invoice, audience and business text | Merchant and bound payer. Notara needs signed policy, integer amount and destination for checks. | Separate access-controlled tables with opaque IDs. Encrypt text, document who can decrypt and test recovery. Agree a deletion schedule before collecting it. No descriptions in provider calls, URLs or permanent storage. |
| Wallet challenge and provider session | Signing wallet and isolated backend session. Partner credential stays in server secret storage. | Consume challenges once. Expire sessions, invalidate on account switch and logout. Never log signatures, bearer headers, wallet keys or raw signed payloads. |
| Request counts and withdrawal test | Notara only. Counts limit how often one address or wallet can ask. The test result shows a merchant can sign a withdrawal. | Keyed hashes, never a readable address. Counts last ten minutes. The test result keeps the encrypted public key for 90 days. |
| Quote and attempt | Notara and provider need the actual sender, token IDs, exact output, route, merchant destination, refund wallet and status. Restrict instructions to the authorized payer. | Keep the signed reply encrypted with the attempt, because the provider asks for it in a dispute. Process other raw responses in memory. Track source and expiry of derived fields. Delete API data within 24 hours subject only to the narrow history exception below. Exclude raw data from logs, caches, traces and backups. |
| Settlement and receipt | Merchant and payer get separate views. A grant reveals only the authorized receipt fields. | Retain the minimum static history allowed. Revoke or expire grants. Test for leaks in public lookups, analytics, exports, browser state and support tickets. |
| Link to one receipt | The merchant who made it sees the person's name, what is shown, the end date and when it was first opened. The person sees only the chosen fields. | The link's secret, the code and the viewer's browser are kept only as keyed hashes. The name and the fields are encrypted. Deleted by the cleanup job after the end date or once it was ended, and always with its invoice. The viewer's browser keeps a random key in a cookie for 90 days. |
| Withdrawal | The merchant sees their own. NEAR Intents sees the merchant's account, the address and the amount. The payout is public on BNB Smart Chain. | Encrypted, and bound to its state. The cleanup job deletes terms, text and the provider's quote within 24 hours. The address, amount and outcome go after 30 days. The wallet's signature is never stored or logged. |
| Chain and infrastructure records | BSC transfers, times, amounts and addresses can be observed indefinitely. Provider, infrastructure operators and permitted counterparties may see execution data. Each price request also makes Notara look up the merchant on NEAR RPC and FastNear, so those operators see that name and time, but not the client or the amount. After NEAR Intents reports a success, Notara looks up the deposit transaction on a BNB Smart Chain RPC (`BSC_RPC`, by default BNB Chain's public one). That operator sees which public transaction a Notara server asked about, but gets no name, invoice or key. | No blockchain deletion guarantee. Never publish paired client transactions. Test discoverability through provider status lookup and delayed withdrawal before making privacy claims. |

Under §4.1(e), only static transaction records strictly necessary to show end-user history qualify for extended API retention. A dispute, recovery job or backup does not automatically qualify. Before CP-03 storage approval classify each field and its origin, test timed deletion and restore, and document how to reconcile attempts older than 24 hours. If required evidence cannot be kept lawfully, obtain provider clarification and keep new deposits disabled. Do not reuse API data for model training or resale.

## Human review before provider use and public release

Review the [1ClickSwap API Terms of Use](https://docs.near-intents.org/security-compliance/terms-of-service) (9 December 2026 version), applicable partner agreement and [fee documentation](https://docs.near-intents.org/resources/fees) again at release. The owner records the responsible person, date, reviewed version, evidence and any exceptions privately. This checklist leaves each approval open.

- [ ] **Product owner and partner administrator, §§2–3.** Verify registration, current confidential access, geographic and volume conditions, KYB requests, credential handling, updates and rate limits. A successful dry quote alone cannot clear this gate. Integrate only within the approved product. Review use of marks in the listing, video and site. Obtain written marketing consent where required and avoid endorsement claims.
- [ ] **Compliance reviewer, §§4.1, 4.4, 4.6 and 7.** Document risk-based screening of parties, beneficial control, sanctions, geography, KYC, KYB, AML and ongoing transaction monitoring as applicable. Record blocked cases and test enforcement. Check UK and asset-specific restrictions before offering access. Route lawful requests to a named contact for preservation and the five-business-day response obligation in §4.4.
- [ ] **Payments engineer, §§4.1 and 7.1.** Preserve the actual verifiable originating wallet for every transaction. Match the funding sender to the approved payer. No masking intermediary. Verify signed terms, asset IDs, fees, expiry and destination. Fail closed on route changes or ambiguous evidence. Rehearse refunds, interrupted deposits and independent merchant withdrawal.
- [ ] **Product and legal reviewers, §§4.1–4.3, 4.7 and 7.1.** Require recorded acceptance of binding end-user terms meeting the provider's protections, restrictions, releases and disclaimers. Cover wallet responsibility, irreversible transfers, fees, slippage, bridging, possible loss, restricted persons and absence of guaranteed execution, price or uptime. Explain the provider's technology role, lack of a direct end-user contract, private-shard limitations, screening and correlation risks before payment. Review active confidential fees under §6.8 and Schedule 1.
- [ ] **Privacy and security reviewers.** Test access as payer, merchant and stranger. Inspect storage, deletion, logs, CI and the packaged preview. Confirm a restricted support channel, tested incident contacts and independent recovery. Verify the effective switches and rollback plan.
- [ ] **Support lead and release reviewer.** Notara handles user issues. Publish a monitored channel before launch. Rehearse wrong-network deposits, missing credits and delayed exits without requesting secrets. Record human PR approval and verify the [release gates](CONFIDENTIAL_RELEASES.md). Hackathon eligibility and publication permission remain separate owner decisions.

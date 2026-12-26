# CP-06.1 and CP-06.2 · Withdrawals

Branch `cp-06-withdrawals`, from `60ea7f4`. Built on 25 and 26 December 2026 with stand-ins only. **No real withdrawal, signature or call to the provider was made.** Real withdrawals are off unless the owner switches them on.

## Built

A merchant can take private USDC out to a BNB Smart Chain address as USDT, from the page that shows their private balance.

| Step | What happens | Who decides |
|---|---|---|
| Terms | The server asks NEAR Intents for a real quote: private USDC in, USDT on BNB Smart Chain out, exact input, refund into the same private balance. It checks the reply, saves it, then shows it. | Rust, `withdrawalRoute` and `withdrawalTerms` |
| Go-ahead | The merchant sees every amount, both addresses, the fees, what becomes public and the time to sign by. They tick that the address is theirs, then press the button. | The merchant |
| Text | The server asks `POST /v0/generate-intent` for the text to sign, checks it, saves it, then hands it out. There is only ever one text per withdrawal. The browser reads it again before the wallet opens. | Rust, `withdrawalStep`, then `web/src/lib/privateWithdraw.ts` |
| Send | The signature is checked. "Sending" is saved. Only the request that saved it calls `POST /v0/submit-intent`, once, with the text unchanged. | Rust and one database write |
| Follow-up | `GET /v0/status` says what happened. The page looks every 15 seconds and the cleanup job looks too. | Rust, `withdrawalStep` |

- **The switch** is `NOTARA_REAL_WITHDRAWALS=1`, on top of `NOTARA_CONFIDENTIAL=1`. Without it there are no real terms, no text and no submit. It is checked again right before the quote, before the text is shown and before sending. Pausing deposits changes nothing here. With the switch off, the rehearsal works as before, and a withdrawal that is already on its way is still followed and shown.
- **Routes**, all under `/api/confidential/withdrawals` and only for the signed-in merchant: `/current`, `/terms`, `/text`, `/send`, `/cancel`. Another merchant's id, a made-up id and an unknown step get the same "Not found".
- **Every way it can end** has its own words: paid out, came back, failed, needs a look, cancelled, time over, and never went through. The way out at near.com stays on the page.

New files: `crates/payment-core/src/payout.rs`, `server/test/private-withdrawal*.ts`, `server/test/fake-provider.ts`, `web/src/components/app/RealWithdrawal.tsx`, `web/src/lib/privateWithdraw.ts` and its test. Changed: `withdrawal.rs`, `lib.rs`, `vectors.json`, `server/private-withdrawal.ts` and `PrivateWithdrawal.tsx`. One new table, `private_withdrawals`, made on first use. No dependency added. `server/withdrawal.ts` is unchanged.

## Decisions

- **Sent at most once.** One open withdrawal per merchant is a unique index, so two tabs can't start two. "Sending" is saved before anything goes out, and only the request that saved it sends. The signature is never stored, so nothing could send it again later.
- **A lost answer is looked up, never repeated.** Until NEAR Intents reports the money, the page says that nobody knows yet. If it still reports no deposit ten minutes after the one-time address closed, the text has ended and the withdrawal counts as "didn't go through". Only then can the merchant start a new one, by hand. That is about 25 minutes after getting the terms.
- **The wallet test comes first.** The signature must be from the key that passed the signing test in the last 90 days. A wrong key is refused before sending and uses nothing up.
- **What the text must be.** One transfer, by this merchant, on `intents.far`, of exactly the agreed private USDC, to exactly the one-time address. It must end before that address closes. Its one-time number must have the documented versioned layout and must not end before the text. A memo, a message, a second action or a repeated name is refused.
- **Time.** Terms last 15 minutes at most. Nothing is signed or sent in the last two minutes, because money that reaches a closed address can be lost.
- **A price floor.** Terms are refused if the least amount out is below the amount less 2% and 0.50 USDT. That is the same margin a client's price gets. Below about 0.51 USDC the floor is zero, so only the merchant's own look at the terms protects very small amounts.
- **No upper limit**, because this is a way out for the merchant's own money.
- **The live quote needed no change in `quote.rs` or `oneclick.ts`.** Rust checks the live-only parts itself, then runs the existing price rules on the rest of the reply.
- **Missing means wait, wrong means a person.** "Paid out" needs the amount, the transaction, both tokens, the address and the mode in the provider's reply. If one is missing, the page keeps saying "on its way". If one is wrong, or nothing clear came within 24 hours, it says "Look at this one yourself". A withdrawal that needs a look doesn't block a new one, because by then the old text can't be used any more.
- **"Paid out" is the provider's word.** The page says so and links to BscScan. Notara doesn't read the payout from the chain itself, because no invoice or receipt depends on it.

## Evidence

- 185 new shared vectors with answers written by hand, 643 in all. The Rust tests also try every event in every state: nothing can be sent twice, and an ended withdrawal stays ended.
- The same 17 groups of cases pass on SQLite and on in-memory Postgres, plus one test through the real router. They cover cancelling, too little balance, a wrong signer, an ended text, a changed text, a lost answer in five forms, a double click, two tabs at once, a cancel at the same moment as a send, another merchant, a changed database row, the switch going off halfway, and timed deletion.
- Every new guard was removed once: 58 in Rust and 73 in TypeScript. Nine removals were not noticed at first. Seven got a test, and two were a repeated check that is now gone. A test notices each of the rest.
- Tried in the built-in browser on port 5202 with a stand-in wallet and provider, at desktop width and 375 px. Six withdrawals made exactly six submits, a triple click included. Also tried: closing the wallet, a wrong key, a text changed on its way to the browser, a connection lost right after signing, the switch turned off halfway and terms that ran out. Nothing about a withdrawal was in browser storage, the address or the title.
- Found that way and fixed: after a lost answer the page said "This is a rehearsal". It now shows only that the outcome is unknown.
- The full matrix is running on a clean copy. Its result comes with the next commit.

## Not proven

Only a real withdrawal can confirm these. Each one fails safely: nothing is signed, or the page keeps waiting.

1. **The text NEAR Intents really returns.** The only published example shows `intents.near` and a `token_diff`, for a public balance. We expect `intents.far`, one `transfer` and the `imt:` token, which other pages of the documentation describe. If it has a `memo`, `msg` or `min_gas`, or spaces in the text, nobody can sign until the rule is changed.
2. **When that text ends.** The documentation mentions up to 96 hours for some deposits. We refuse a text that ends after the one-time address or our own 15 minutes. If real texts last longer, this needs a decision and not just a wider limit, because a long-lived text could still run after Notara calls the withdrawal over.
3. **The layout of the one-time number** on `intents.far`. We check the tag, the version and the end. We don't check the salt.
4. **The one-time address.** We accept any valid NEAR account name except the merchant's own, the two contracts and the bridge.
5. **What submitting does** with too little balance, or with the same text twice. The documentation says nothing about either.
6. **What status says** before, during and after a private withdrawal, how fast it notices the transfer, and whether ten minutes is long enough before "not seen" means "never happened".
7. **The fields of a finished withdrawal**: `amountOut`, `destinationChainTxHashes`, and the repeated route. If one is missing, the page stays at "on its way" for 24 hours and then says "Look at this one yourself", even though the money arrived.
8. **Real prices** against the price floor, and the real fees.
9. **A real wallet** signing this text. The wallet test signs a very similar one.
10. Nothing ran on Neon or on Vercel. This repository still has no automated screen tests, so CI covers the checks before the wallet but not the page.

## Needs from the integrator

1. **`docs/CONFIDENTIAL_OPERATIONS.md`**: add `NOTARA_REAL_WITHDRAWALS` to the switches. Exactly `1` allows real withdrawals, on top of `NOTARA_CONFIDENTIAL=1`, whatever the deposit switches say. Keep it off until the owner approves the first real withdrawal. To stop withdrawals in an incident, remove it. Those on their way are still followed.
2. **The data map row** below, and a decision by the owner on keeping the merchant's own record for 30 days.
3. **A schedule for the cleanup job.** The same open point as for payments. Without it, encrypted details stay in the database after 24 hours, although nothing uses them.
4. **Before the first real withdrawal**: look at the field names of one real `generate-intent` reply before anyone signs, the same way as planned for the first status reply. It moves no money, but it needs a real quote, so it needs the owner's approval.
5. **`crates/payment-core/src/payable.rs` and others**: nothing to change. `Refusal` has one new code, `low_balance`, next to `over_limit`.
6. Seen in passing and not touched: on a phone, the page title "Private payments" in the top bar runs under the bell icon.

## Data map row

| Record | Visibility and purpose | Storage and deletion rule |
|---|---|---|
| Withdrawal | The merchant sees their own. Notara needs the address, amount, terms and text to check and follow it. NEAR Intents sees the merchant's account, the address and the amount. The payout is public on BNB Smart Chain. | Encrypted, and bound to its state, so a changed row can't be used. The merchant and the one-time address are keyed hashes. The state and times are readable. Terms, text and the provider's signed quote are not used after 24 hours, and the cleanup job deletes them. The address, amount and outcome go after 30 days. The wallet's signature is never stored or logged. |

## Next

The integrating session reviews and merges. After that comes the first real withdrawal of 1 to 2 USDC, only with the owner's own approval, and after a first real payment has put money into the private balance.

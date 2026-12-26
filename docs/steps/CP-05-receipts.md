# Receipts · CP-05.3 and CP-06.3

Branch `cp-05-receipts`, from `60ea7f4`. Built on 25 and 26 December 2026 with stand-ins only. No real payment has been made, so no real receipt exists yet.

## Built

**The receipt.** The merchant and the client of a paid invoice can open its receipt. Nobody gets one for any other invoice. It has separate parts, and each says who vouches for it:

| Part | What it shows | Where it comes from |
|---|---|---|
| Signed by the business | What it was for, amount, both parties, invoice number | The stored terms. The merchant's signature is checked again each time. |
| Reported by NEAR Intents | The amount delivered to the private balance | Our own record that the payment settled. The report itself is deleted after 24 hours. |
| Checked by Notara | When it was confirmed as paid, and the client's transaction | `paid_at` and the deposit the payment settled on |
| Your private balance now | The merchant's whole balance | A fresh read. Merchant only. If it fails, the receipt still shows. |

**Showing it to one person.** The merchant names the person, picks what they see and the last day, looks at exactly that, and gets a link and a six-digit code. They can see every open link in one list and end any of them. The person opens the link, types the code once, and needs no wallet or account.

| Where | What |
|---|---|
| `crates/payment-core/src/receipt.rs` | The rule: who sees which field, who may open a shared receipt, and what a link may show and for how long. `receiptLink` is a new operation next to `receipt`. |
| `server/private-receipt.ts` | Gathers the facts, stores the links, answers `/read`, `/preview`, `/share`, `/links`, `/end` and `/shared` |
| `web/src/components/app/PrivateReceipt.tsx` | The full receipt, and the short one that the preview and the viewer's page share |
| `web/src/components/app/ShareReceipt.tsx` | The merchant's dialog and list of open links |
| `web/src/pages/PrivateReceipt.tsx` | The viewer's page, `/private-receipt#<secret>` |
| `web/src/lib/privateReceipt.ts` | Calls and types |

## Decisions

### How the person proves who they are

**The owner can overturn this one.** The case to show is an accountant, who probably has no crypto wallet. The choices were:

| Way | Good | Why not |
|---|---|---|
| Sign with a BSC or NEAR wallet | The strongest proof. We already have the code for it. | Most accountants have no wallet, so it fails the one case we want to show. |
| Code sent to their email | Proves they own a named mailbox. The best choice for a finished product. | Notara can't send email. It needs a new service, a new secret and one more company that learns who is being shown what. |
| Passkey on their device | Strong, and can't be passed on. | It only proves "the same device as last time". Somebody still has to say whose device it is the first time, which is the same question again. |
| **A link, and a six-digit code given another way** | Needs no wallet, account or email service. | **Chosen.** Its limit is below. |

How it works:

- The merchant gets a link and a six-digit code. They send the link, and give the code by phone or in person.
- **The code works once.** It ties the link to the browser it was typed into. After that the link opens only there, without the code, until its end date. So a link and code that are passed on later open nothing.
- **Five tries and the link is dead.** Someone who found only the link has a chance of 5 in a million. Tries are counted in the database before the code is compared, so sending many at once doesn't help.
- The merchant sees when the link was first opened, and how many wrong codes were tried. If the right person says "it doesn't work" and it was already opened, somebody else has it, and the merchant ends it.

**What it proves, said plainly.** That this person got both the link and the code, which the merchant sent separately. It doesn't check a name or an identity document. If someone steals both before the right person uses them, they get in first, and the right person is locked out and notices. A person can also always show their own screen or save a copy.

If the owner later wants email or a wallet instead, only `browser` and `code` in the Rust rule would change.

### What a shared receipt can show

- Only the fields the Rust rule already called shareable: invoice number, business name, what it was for, amount, currency and paid date. Never the client's wallet, the merchant's account, the transaction or a balance.
- **Only the day, not the time.** The exact minute next to the amount would make the client's payment easy to find on BNB Smart Chain. Rust cuts it. Amount and day together can still be searched for, and the merchant is told so before making the link.
- The page lists what the business left out, so a partial receipt can't pass for a full one.
- The business name isn't in our records, so the merchant types it, and the page says that Notara didn't check it.
- The preview and the real page come from the same rule, the same server function and the same component. A test compares them byte for byte.

### Smaller ones

- **One rule, not two.** `receipt` now also asks for the browser, the code, the tries and whether the signature is good. Without them it refuses. So the 13 older receipt vectors gained those facts. Their answers are the same, except that a shared date is now a day.
- A receipt needs a good signature. If the stored terms no longer match it, there is no receipt.
- `paid_at` is when Notara confirmed the payment, not when the block was made, and the page says "Confirmed as paid".
- The merchant sees the transaction as text without a link, because opening it would tell the explorer which business asks. The client gets a link, since it's their own transaction.
- One cookie per browser, `notara_viewer`, for all links, so an accountant with many clients stays signed in to each. It's set before a code is sent, so an answer that gets lost can't lock the right person out.
- 90 days is the longest a link can last.

## Evidence

- **Rust.** 31 new shared vectors with answers written by hand, 489 in total.
- **Server.** 10 cases that run on both SQLite and Postgres, and one test through the real router. A stranger, the wrong person, an ended link, one that is over and a made-up one get the same status, text and headers.
- **Guards.** 35 were removed in Rust and checked with the shared vectors. 41 were removed in the server file and checked with the SQLite and HTTP tests. Each was removed alone. All were noticed except one: treating another browser as a new one. A second check in the database still stops that. One test was added along the way, for a code that was readable inside its encrypted row.
- **Browser.** Tried in the built-in browser on port 5201 at 1280 and 390 px, with the real server, throwaway keys and stand-ins for both wallets and the provider. At both widths: the merchant's receipt, the preview, the list of open links, the viewer's page and the client's receipt. At one width: the finished link with its code, the dialog by keyboard, preview and page identical, a wrong code, a reload, a second browser with the same link and code, ending a link, a link that ran out, an unreadable balance and the rate limit. In 242 requests no link, code, invoice number or client address was in an address, and nothing about a receipt was kept in browser storage.
- **Full matrix.** Passed once at `d66c995`: 244 app tests, type check, web build, Vercel build, bundle check with all 489 vectors, both audits and unchanged lockfiles on clean clones, and format, lint and 57 Rust tests in this worktree. Left out as agreed: the contract builds and the Sandbox test. After it, one sentence on the code page and two fragile checks in the receipt tests changed. The receipt tests, both type checks and the web build were run again and passed.

## Not proven

- No receipt from a real payment. The first one also has to confirm that "Paid" works with real replies (see CP-05.1 in the handoff).
- Not run on Neon itself, on Vercel, or with real wallets.
- This repository has no automated tests for screens, so CI doesn't cover them.
- Someone who already has the link could tell from tiny differences in timing whether it still exists. The answers themselves are the same.

## Limits

- An invoice is deleted a year after it was paid, and its links go with it. A link made in the last 90 days of that year can end earlier than its date.
- If the person clears their cookies or changes device, they need a new link. The same happens if they first open it inside a chat or mail app and later in their normal browser, because each keeps its own cookies. The code page says so.
- Opening shared receipts counts towards the sign-in limit, 60 per address in ten minutes. A busy office could use it up and then have to wait before signing in with a wallet.

## Needs from the integrator

1. **Handoff.** Tick CP-05 step 3 and CP-06 step 3, and add the data map row below to the operations review.
2. **The background job's schedule.** Done, it runs every hour. `expireReceipts` deletes links that are over or were ended. Until the job runs, they open nothing, but the encrypted name of the person stays.
3. **`lib.rs` header.** It lists the answers that carry data on purpose. `receiptLink` returns the names of the chosen fields and the end time, so it could be mentioned there. I left it alone because the text is shared.
4. **The `receipt` request changed.** It now needs `signed`, and for a shared view also `browser`, `code` and `tries`. The 13 older receipt vectors were edited for that. Only this branch calls it, so the version stays 1.
5. **Own limit, if you want one.** A separate action for opening shared receipts needs `limit.rs` and the `PrivateAsk` type, which are yours. It isn't needed for the pilot.
6. **Judge demo.** `SharedReceiptView` in `PrivateReceipt.tsx` takes plain data and makes no request, so the demo page can show it as it is: `{ person, until, receipt: { description, amount, asset, paidAt } }`. The full `PrivateReceipt` loads from the server, so the demo can't use it as it is.
7. **Owner.** Confirm the choice of link and code above.

No change to another stream's file is needed.

## Data map row

| Record | Visibility and purpose | Storage and deletion rule |
|---|---|---|
| Link to one receipt | The merchant who made it sees the person's name, what is shown, the end date and when it was first opened. The person sees only the chosen fields. Notara needs it to check who may look. | Table `private_receipt_links`. The link's secret, the code and the viewer's browser are kept only as keyed hashes. The name, the fields and the description are encrypted for that exact row. Times, the number of tries and which hashed merchant are readable. Deleted by the cleanup job after the end date or once it was ended, and always with its invoice. The viewer's browser keeps a random key in a cookie for 90 days. |

## Next

The integrator's review. Then the first real payment, which gives the first real receipt.

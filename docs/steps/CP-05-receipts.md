# Receipts · CP-05.3 and CP-06.3

Branch `cp-05-receipts`, from `60ea7f4`. Started on 25 December 2026. Stand-ins only, no real payment.

## Built

Nothing yet. This is the design.

## Decisions

### How the person proves who they are

The case to show is an accountant, who probably has no crypto wallet. The choices were:

| Way | Good | Why not |
|---|---|---|
| Sign with a BSC or NEAR wallet | The strongest proof. We already have the code for it. | Most accountants have no wallet, so it fails the one case we want to show. |
| Code sent to their email | Proves they own a named mailbox. The best choice for a finished product. | Notara can't send email. It needs a new service, a new secret and one more company that learns who is being shown what. |
| Passkey on their device | Strong, and can't be passed on. | It only proves "the same device as last time". Somebody still has to say whose device it is the first time, which is the same question again. |
| **A link, and a six-digit code given another way** | Needs no wallet, account or email service. | **Chosen.** Its limit is below. |

How it works:

- The merchant gets a link and a six-digit code. They send the link, and give the code by phone or in person.
- **The code works once.** It ties the link to the browser it was typed into. After that the link opens only there, without the code, until its end date. So a link and code that are passed on later open nothing.
- **Five wrong codes and the link is dead.** Someone who found only the link has a chance of 5 in a million.
- The merchant sees when the link was first opened. If the right person says "it doesn't work" and it was already opened, somebody else has it, and the merchant ends it.

**What it proves, said plainly.** That this person got both the link and the code, which the merchant sent separately. It doesn't check a name or an identity document. If someone steals both before the right person uses them, they get in first, and the right person is locked out and notices. A person can also always show their own screen or save a copy.

The owner can add email or a wallet later. Only `browser` and `code` in the Rust rule would change.

### What a shared receipt can show

- Only the fields the Rust rule already called shareable: invoice number, business name, what it was for, amount, currency and paid date. Never the client's wallet, the merchant's account, the transaction or a balance.
- **Only the day, not the time.** The exact minute next to the amount would make the client's payment easy to find on BNB Smart Chain. Rust cuts it.
- The business name isn't in our records, so the merchant types it, and the page says that Notara didn't check it.
- The preview and the real page come from the same rule and the same component, so they can't differ.

### What a receipt is made of

The provider's details are deleted after 24 hours. A receipt uses only the signed terms, the deposit transaction we settled on, and `private_attempts.paid_at`. That is when Notara confirmed the payment, not when the block was made, and the page says so.

## Evidence

None yet.

## Not proven

No real payment has been made, so no real receipt exists.

## Needs from the integrator

Nothing yet.

## Data map row

To be written with the table.

## Next

The Rust rule and its shared vectors.

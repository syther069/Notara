// A receipt for a paid private invoice: the full one for the merchant and the client, and the short one a merchant shows
// someone else. Each part says who vouches for it, because a wallet signature, a report and a check aren't the same.
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ApiError, type PrivateInvoice } from "@/lib/api";
import { asSentence } from "@/lib/format";
import { receipts, type Receipt, type SharedReceipt, type ShareableField } from "@/lib/privateReceipt";
import { SaveReceipt } from "@/components/app/SaveReceipt";
import { Button, Notice, Row, Shimmer } from "@/components/app/ui";

export const moment = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const mono = "break-all font-mono text-[13px]";

export function Part({ title, note, children }: { title: string; note: ReactNode; children?: ReactNode }) {
  return (
    <section className="border-t border-border pt-4 first:border-0 first:pt-0">
      <h3 className="text-[15px] font-bold tracking-[-0.01em]">{title}</h3>
      <p className="mt-1 text-[13px] leading-relaxed text-muted">{note}</p>
      <div className="mt-1">{children}</div>
    </section>
  );
}

/** The whole receipt. Only the invoice's merchant and client can load it. */
export function PrivateReceipt({ invoice, onSignedOut }: { invoice: PrivateInvoice; onSignedOut: () => void }) {
  const { id, role, terms: { merchant, payer } } = invoice;
  const [r, setReceipt] = useState<Receipt | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setReceipt((await (role === "merchant" ? receipts.forMerchant(merchant, id) : receipts.forClient(payer, id))).receipt);
    } catch (e: any) {
      if (e instanceof ApiError && e.code === "signed_out") return onSignedOut();
      setError(e instanceof ApiError && e.status === 404 ? "There's no receipt for this invoice." : asSentence(String(e?.message ?? e)));
    }
  }, [id, role, merchant, payer, onSignedOut]);
  useEffect(() => void load(), [load]);

  if (error) return <Notice tone="danger" action={<Button size="sm" variant="secondary" onClick={load}>Try again</Button>}>{error}</Notice>;
  if (!r) return <Shimmer className="h-64 w-full rounded-2xl" />;
  const parts = (
    <>
      <Part title="Signed by the business" note="The business signed these terms with its wallet when it made the invoice. Notara checked the signature.">
        <Row label="For">{r.description}</Row>
        <Row label="Amount">{r.amount} {r.asset}</Row>
        <Row label="Business"><span className="break-all">{r.merchantAccount}</span></Row>
        <Row label="Client's wallet"><span className={mono}>{r.payerAddress}</span></Row>
        <Row label="Invoice number"><span className={mono}>{r.invoiceId}</span></Row>
      </Part>
      <Part title="Reported by NEAR Intents" note="NEAR Intents carried out the payment and told Notara about it. Its own details are deleted after 24 hours, so this is Notara's record of that report.">
        <Row label="Delivered">{r.amount} {r.asset} to the business's private balance</Row>
      </Part>
      <Part title="Checked by Notara" note="Notara looked up the payment on BNB Smart Chain: one USDT payment, from the client's wallet, to this invoice's one-time address, on time.">
        <Row label="Confirmed as paid">{r.paidAt && moment(r.paidAt)}</Row>
        <Row label="Transaction">
          {role === "payer" ? (
            <a href={`https://bscscan.com/tx/${r.depositTx}`} target="_blank" rel="noopener noreferrer" className={`${mono} underline underline-offset-4`}>{r.depositTx}</a>
          ) : (
            // No link for the merchant: opening it would tell the explorer which business asks about this payment.
            <span className={mono}>{r.depositTx}</span>
          )}
        </Row>
      </Part>
    </>
  );
  return (
    <div className="flex flex-col gap-4">
      {parts}
      {role === "merchant" && (
        <Part title="Your private balance now" note="Only you see this. It's everything in your private balance, so it can't prove this one payment.">
          <Row label="Balance">{r.merchantBalance === undefined ? "Couldn't be read right now" : `${r.merchantBalance} USDC`}</Row>
        </Part>
      )}
      {/* Never the balance, because it's about the whole business. */}
      <SaveReceipt note={role === "merchant" ? "The file has the client's wallet and the transaction, but not your balance. To show someone less, use \"Show it to someone\"." : "The file has your wallet and the transaction. A wallet app's browser may not be able to save files. Then take a screenshot."}>
        <div className="flex flex-col gap-4">{parts}</div>
      </SaveReceipt>
    </div>
  );
}

/** A day such as "2026-12-24" the way people write it, the same everywhere. */
export const dayUtc = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "long", timeZone: "UTC" });
const SHAREABLE: Record<Exclude<ShareableField, "asset">, string> = { merchantName: "Business name", description: "What it was for", amount: "Amount", paidAt: "Day it was paid", invoiceId: "Invoice number" };

/** What the person behind a link sees. The merchant's preview is this same component, with the same answer from the server. `saved` is for a copy in a file. */
export function SharedReceiptView({ shown: { person, until, receipt: r }, saved }: { shown: SharedReceipt; saved?: boolean }) {
  const hidden = Object.entries(SHAREABLE).filter(([field]) => r[field as ShareableField] === undefined).map(([, label]) => label.toLowerCase());
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Row label="Shown to">{person}</Row>
        {!saved && <Row label="Can be opened until">{moment(until)}</Row>}
      </div>
      {r.merchantName !== undefined && (
        <Part title="Written by the business" note="The business typed this name for you. Notara didn't check it.">
          <Row label="Business name">{r.merchantName}</Row>
        </Part>
      )}
      {(r.description ?? r.amount ?? r.invoiceId) !== undefined && (
        <Part title="Signed by the business" note="This is part of the invoice that the business signed with its wallet. Notara checked the signature.">
          {r.description !== undefined && <Row label="For">{r.description}</Row>}
          {r.amount !== undefined && <Row label="Amount">{r.amount} {r.asset}</Row>}
          {r.invoiceId !== undefined && <Row label="Invoice number"><span className={mono}>{r.invoiceId}</span></Row>}
        </Part>
      )}
      <Part title="Checked by Notara" note="NEAR Intents reported that the full amount reached the business. Notara then found the client's payment on BNB Smart Chain.">
        <Row label="Status">Paid</Row>
        {r.paidAt !== undefined && <Row label="Confirmed on">{dayUtc(r.paidAt)} (UTC)</Row>}
      </Part>
      <Notice title="What isn't shown">
        {hidden.length > 0 && <>The business left out: {hidden.join(", ")}. </>}
        The client's wallet, the business's account and the transaction are never shown here. This is Notara's record. It isn't a bank statement.
      </Notice>
    </div>
  );
}

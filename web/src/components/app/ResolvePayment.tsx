// The merchant ends a payment that Notara can't decide. Their word never makes an invoice paid: the server's rules only let
// it close the invoice, or let the client pay again.
import { useState } from "react";
import { api, ApiError, type PrivateInvoice } from "@/lib/api";
import { asSentence } from "@/lib/format";
import { Button, Notice } from "@/components/app/ui";

const CHOICES = [
  ["received", "The money arrived", "Your client can't pay this invoice again. It shows as Closed, not Paid, and has no receipt."],
  ["returned", "It never arrived, or it went back", "Your client can pay again. If the first payment still arrives, you have to return it yourself."],
] as const;

export function ResolvePayment({ invoice: i, account, onDone, onSignedOut }: { invoice: PrivateInvoice; account: string; onDone: (i: PrivateInvoice) => void; onSignedOut: () => void }) {
  const [said, setSaid] = useState<(typeof CHOICES)[number][0] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(await api.resolvePrivateInvoice(account, i.id, said!));
    } catch (e: any) {
      if (e instanceof ApiError && e.code === "signed_out") return onSignedOut();
      setError(asSentence(String(e?.message ?? e)));
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Notice tone="warning" title="Only you can finish this">
        {i.state === "review"
          ? "Something about the payment didn't match: the wallet, the amount, the time or how many payments came."
          : "Notara couldn't find out in time what became of this payment."}{" "}
        Look at your private balance on this page and ask your client to check their wallet. Then choose.
      </Notice>
      <fieldset disabled={busy} className="flex flex-col gap-2">
        <legend className="mb-2 text-[14px] font-semibold">What happened to the money?</legend>
        {CHOICES.map(([value, title, body]) => (
          <label key={value} className="flex cursor-pointer items-start gap-3 rounded-xl border border-border px-4 py-3 text-[14px] hover:bg-default has-checked:border-foreground">
            <input type="radio" name="what-happened" value={value} checked={said === value} onChange={() => setSaid(value)} className="mt-1 shrink-0" />
            <span>
              <span className="block font-semibold">{title}</span>
              <span className="block leading-relaxed text-muted">{body}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" busy={busy} disabled={!said} onClick={close}>{busy ? "Saving…" : "End this payment"}</Button>
        <span className="text-[13px] text-muted">You can't change this later.</span>
      </div>
    </div>
  );
}

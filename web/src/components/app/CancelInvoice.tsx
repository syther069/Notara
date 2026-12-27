// The merchant takes back an invoice nobody has started to pay. The server's rules decide whether that is still possible,
// because a client may ask for a payment address at the same moment.
import { useState } from "react";
import { api, ApiError, type PrivateInvoice } from "@/lib/api";
import { asSentence } from "@/lib/format";
import { Button, Notice } from "@/components/app/ui";

export function CancelInvoice({ invoice: i, account, onDone, onSignedOut }: { invoice: PrivateInvoice; account: string; onDone: (i: PrivateInvoice) => void; onSignedOut: () => void }) {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      onDone(await api.cancelPrivateInvoice(account, i.id));
    } catch (e: any) {
      if (e instanceof ApiError && e.code === "signed_out") return onSignedOut();
      setError(asSentence(String(e?.message ?? e)));
      setBusy(false);
    }
  };

  if (!sure) return <Button size="sm" variant="secondary" onClick={() => setSure(true)} className="self-start">Cancel this invoice</Button>;
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="warning" title="Cancel this invoice for good?">Your client can't pay it any more and sees that you cancelled it. You can't undo this. If a detail was wrong, make a new invoice.</Notice>
      {error && <Notice tone="danger">{error}</Notice>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" busy={busy} onClick={cancel}>{busy ? "Cancelling…" : "Yes, cancel it"}</Button>
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => setSure(false)}>Keep it</Button>
      </div>
    </div>
  );
}

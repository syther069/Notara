// The page behind a link to one receipt. The person it's for types a code once, and after that only their browser opens
// it. A link that has ended, is over, is someone else's or never existed looks the same here, because the server gives
// one answer for all of them. The link's secret is after "#" in the address.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ApiError } from "@/lib/api";
import { asSentence } from "@/lib/format";
import { receipts, type SharedReceipt } from "@/lib/privateReceipt";
import { SharedReceiptView } from "@/components/app/PrivateReceipt";
import { SaveReceipt } from "@/components/app/SaveReceipt";
import { Button, Card, FloatInput, Notice, Shimmer } from "@/components/app/ui";

export function PrivateReceiptPage() {
  const link = useLocation().hash.slice(1);
  if (!/^[\w-]{43}$/.test(link)) return <Frame><Notice tone="warning" title="This link isn't complete">Ask the person who sent it to copy the whole link again.</Notice></Frame>;
  return <Closed key={link} link={link} />;
}

const Frame = ({ children }: { children: ReactNode }) => (
  <div className="mx-auto flex max-w-[720px] flex-col gap-5">
    <h1 className="text-[clamp(34px,2.2vw+18px,56px)] font-semibold leading-[1.04] tracking-[-0.035em]">Payment receipt</h1>
    {children}
  </div>
);

function Closed({ link }: { link: string }) {
  const [shown, setShown] = useState<SharedReceipt | null>(null);
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback(async (code?: string) => {
    setBusy(true);
    setError(null);
    try {
      setShown(await receipts.open(link, code));
      setReady(true);
    } catch (e: any) {
      const closed = e instanceof ApiError && e.status === 404;
      // Without a code, "not open" is what everyone sees first. Any other problem isn't about the link.
      if (closed) setReady(true);
      if (closed && code) setError("That didn't open. The code may be wrong, or the link may have ended or belong to another browser. A few wrong codes also close it. Ask the person who sent it.");
      if (!closed) setError(asSentence(String(e?.message ?? e)));
    } finally {
      setBusy(false);
    }
  }, [link]);
  // A browser that already used the code gets the receipt right away.
  useEffect(() => void open(), [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void open(code.replace(/\s/g, ""));
  };

  if (shown) {
    return (
      <Frame>
        <Card className="flex flex-col gap-4 shadow-none sm:!p-7">
          <SharedReceiptView shown={shown} />
          <SaveReceipt note="The file has only what you see here."><SharedReceiptView shown={shown} saved /></SaveReceipt>
        </Card>
        <p className="text-[13px] leading-relaxed text-muted">Only this browser can open the link now. The person who sent it can end it at any time.</p>
      </Frame>
    );
  }
  if (!ready) return <Frame>{error ? <Notice tone="danger" action={<Button size="sm" variant="secondary" busy={busy} onClick={() => open()}>Try again</Button>}>{error}</Notice> : <Shimmer className="h-40 w-full rounded-2xl" />}</Frame>;
  return (
    <Frame>
      <Card className="shadow-none sm:!p-7">
        <form onSubmit={submit} className="flex flex-col items-start gap-4">
          <p className="text-[15px] leading-relaxed text-muted">Someone wants to show you a receipt for one payment. Type the six-digit code they gave you. You don't need a wallet or an account.</p>
          <FloatInput label="Six-digit code" value={code} onChange={(e) => setCode(e.target.value)} disabled={busy} inputMode="numeric" autoComplete="one-time-code" pattern="\s*(\d\s*){6}" title="Six digits" required className="w-full max-w-[260px]" />
          {error && <Notice tone="danger">{error}</Notice>}
          <Button type="submit" busy={busy}>{busy ? "Checking…" : "Open the receipt"}</Button>
          <p className="text-[13px] leading-relaxed text-muted">The code works once and ties this link to this browser with a cookie. So first open the link in the browser you normally use, on your own device, and not inside a chat or mail app.</p>
        </form>
      </Card>
    </Frame>
  );
}

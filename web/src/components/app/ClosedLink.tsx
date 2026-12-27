// The page behind a link that a business sent to one person. They type a code once, and after that only their browser
// opens it. A link that has ended, is over, is someone else's or never existed looks the same here, because the server
// gives one answer for all of them. The link's secret is after "#" in the address.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ApiError } from "@/lib/api";
import { asSentence } from "@/lib/format";
import { Button, Card, FloatInput, Notice, Shimmer } from "@/components/app/ui";

interface Words {
  title: string;
  /** What someone who only has the link reads first. */
  intro: string;
  /** What the button opens, such as "the receipt". */
  what: string;
}

/** `ask` must stay the same function, because a new one asks the server again. */
export function ClosedLink<T>({ ask, children, ...words }: Words & { ask: (link: string, code?: string) => Promise<T>; children: (shown: T) => ReactNode }) {
  const link = useLocation().hash.slice(1);
  if (!/^[\w-]{43}$/.test(link)) return <Frame title={words.title}><Notice tone="warning" title="This link isn't complete">Ask the person who sent it to copy the whole link again.</Notice></Frame>;
  return <Closed key={link} link={link} ask={ask} {...words}>{children}</Closed>;
}

const Frame = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="mx-auto flex max-w-[560px] flex-col gap-5 py-10">
    <h1 className="text-[clamp(28px,2.4vw+14px,40px)] font-extrabold leading-[1.08] tracking-[-0.035em]">{title}</h1>
    {children}
  </div>
);

function Closed<T>({ link, ask, title, intro, what, children }: Words & { link: string; ask: (link: string, code?: string) => Promise<T>; children: (shown: T) => ReactNode }) {
  const [shown, setShown] = useState<T | null>(null);
  const [ready, setReady] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const open = useCallback(async (code?: string) => {
    setBusy(true);
    setError(null);
    try {
      setShown(await ask(link, code));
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
  }, [link, ask]);
  // A browser that already used the code sees it right away.
  useEffect(() => void open(), [open]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    void open(code.replace(/\s/g, ""));
  };

  if (shown) {
    return (
      <Frame title={title}>
        <Card className="flex flex-col gap-4">{children(shown)}</Card>
        <p className="text-[13px] leading-relaxed text-muted">Only this browser can open the link now. The person who sent it can end it at any time.</p>
      </Frame>
    );
  }
  if (!ready) return <Frame title={title}>{error ? <Notice tone="danger" action={<Button size="sm" variant="secondary" busy={busy} onClick={() => open()}>Try again</Button>}>{error}</Notice> : <Shimmer className="h-40 w-full rounded-2xl" />}</Frame>;
  return (
    <Frame title={title}>
      <Card>
        <form onSubmit={submit} className="flex flex-col items-start gap-4">
          <p className="text-[15px] leading-relaxed text-muted">{intro} Type the six-digit code they gave you. You don't need a wallet or an account.</p>
          <FloatInput label="Six-digit code" value={code} onChange={(e) => setCode(e.target.value)} disabled={busy} inputMode="numeric" autoComplete="one-time-code" pattern="\s*(\d\s*){6}" title="Six digits" required className="w-full max-w-[260px]" />
          {error && <Notice tone="danger">{error}</Notice>}
          <Button type="submit" busy={busy}>{busy ? "Checking…" : `Open ${what}`}</Button>
          <p className="text-[13px] leading-relaxed text-muted">The code works once and ties this link to this browser with a cookie. So first open the link in the browser you normally use, on your own device, and not inside a chat or mail app.</p>
        </form>
      </Card>
    </Frame>
  );
}

// A merchant shows one receipt to one person: pick what they see, look at exactly that, then send a link and a code.
// The link and the code are only ever on this screen. Nothing here is saved in the browser.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import type { PrivateInvoice } from "@/lib/api";
import { receipts, type ReceiptChoice, type ReceiptLink, type ShareableField, type SharedReceipt } from "@/lib/privateReceipt";
import { CheckboxGroup, CheckboxGroupItem } from "@/components/smoothui/checkbox-group";
import { EndNote, endOf, inDays, LastDay, LinkMade, LinkRow, useRequest } from "@/components/app/LinkParts";
import { SharedReceiptView } from "@/components/app/PrivateReceipt";
import { Button, Card, FloatInput, Notice, Shimmer } from "@/components/app/ui";

const PARTS: [string, string, ShareableField[]][] = [
  ["amount", "The amount", ["amount", "asset"]],
  ["paidAt", "The day it was paid", ["paidAt"]],
  ["description", "What it was for", ["description"]],
  ["merchantName", "Your business name", ["merchantName"]],
  ["invoiceId", "The invoice number", ["invoiceId"]],
];

export function ShareReceipt({ invoice, account, onMade, onSignedOut }: { invoice: PrivateInvoice; account: string; onMade: () => void; onSignedOut: () => void }) {
  const [person, setPerson] = useState("");
  const [name, setName] = useState("");
  const [parts, setParts] = useState(["amount", "paidAt"]);
  const [date, setDate] = useState(() => inDays(14));
  /** What was picked, with what it looks like. Making the link sends these same choices. */
  const [preview, setPreview] = useState<{ choice: ReceiptChoice; shown: SharedReceipt } | null>(null);
  const [made, setMade] = useState<{ link: string; code: string } | null>(null);
  const { busy, error, run } = useRequest(onSignedOut);
  // Each step replaces the one before and its button, so the keyboard and the scroll start again at the top.
  const top = useRef<HTMLHeadingElement>(null);
  const step = made ? "made" : preview ? "preview" : "form";
  useEffect(() => top.current?.focus(), [step]);
  const heading = (text: string) => <h3 ref={top} tabIndex={-1} className="text-[15px] font-bold outline-none">{text}</h3>;

  const look = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const choice: ReceiptChoice = {
        account, id: invoice.id, person, name: parts.includes("merchantName") ? name : undefined,
        fields: PARTS.filter(([part]) => parts.includes(part)).flatMap(([, , fields]) => fields),
        until: endOf(date),
      };
      setPreview({ choice, shown: await receipts.preview(choice) });
    });
  };
  const make = (choice: ReceiptChoice) => run(async () => {
    setMade(await receipts.share(choice));
    onMade();
  });

  if (made) return <LinkMade heading={heading("Your link is ready")} page="private-receipt" made={made} person={preview?.shown.person} />;

  if (preview) {
    return (
      <div className="flex flex-col gap-4">
        {heading("Check it first")}
        <p className="-mt-3 text-[14px] leading-relaxed text-muted">This is exactly what {preview.shown.person} will see, and nothing else.</p>
        <Card><SharedReceiptView shown={preview.shown} /></Card>
        <Notice tone="warning" title="Before you make the link">
          You can end it at any time, but you can't take back a copy they already saved. Someone who knows the amount and the day could look for a matching payment on BNB Smart Chain, which is public.
        </Notice>
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button busy={busy} onClick={() => make(preview.choice)}>{busy ? "Making it…" : "Make the link"}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setPreview(null)}>Change something</Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={look} className="flex flex-col gap-4">
      {heading("Prove this one payment")}
      <p className="-mt-3 text-[14px] leading-relaxed text-muted">Show it to someone, such as your accountant, without showing the rest of your books. They don't need a wallet or an account.</p>
      <FloatInput label="Who is it for?" note="They see this too. For example: Priya Shah, accountant." value={person} onChange={(e) => setPerson(e.target.value)} disabled={busy} maxLength={80} autoComplete="off" required />
      <div>
        <p id="receipt-parts" className="text-[13.5px] font-semibold">What may they see?</p>
        <CheckboxGroup aria-labelledby="receipt-parts" value={parts} onValueChange={setParts} disabled={busy} className="mt-2.5">
          {PARTS.map(([part, label]) => <CheckboxGroupItem key={part} value={part}>{label}</CheckboxGroupItem>)}
        </CheckboxGroup>
      </div>
      {parts.includes("merchantName") && <FloatInput label="Your business name" note="The page will say that Notara didn't check it." value={name} onChange={(e) => setName(e.target.value)} disabled={busy} maxLength={80} autoComplete="organization" required />}
      <LastDay date={date} onDate={setDate} disabled={busy} />
      {error && <Notice tone="danger">{error}</Notice>}
      <Button type="submit" busy={busy} className="self-start">See what they'll see</Button>
    </form>
  );
}

/** Every link that still works, for all of the merchant's receipts. `made` goes up when a new one is made. */
export function ReceiptLinks({ account, made, onSignedOut }: { account: string; made: number; onSignedOut: () => void }) {
  const [links, setLinks] = useState<ReceiptLink[] | null>(null);
  const { busy, error, run } = useRequest(onSignedOut);
  const load = useCallback(async () => setLinks((await receipts.links(account)).links), [account]);
  useEffect(() => void run(load), [run, load, made]);

  return (
    <Card className="mt-5 max-w-[560px]">
      <h2 className="text-[17px] font-bold tracking-[-0.02em]">Receipts you're showing</h2>
      {!links ? (
        !error && <Shimmer className="mt-3 h-11 w-full rounded-xl" />
      ) : links.length === 0 ? (
        <p className="mt-1 text-[14px] text-muted">None. Open a paid invoice to show its receipt to someone.</p>
      ) : (
        <>
          <ul className="mt-2">
            {links.map((l) => <LinkRow key={l.id} link={l} about={l.description} busy={busy} onEnd={() => run(async () => { await receipts.end(account, l.id); await load(); })} />)}
          </ul>
          <EndNote />
        </>
      )}
      {error && <div className="mt-3"><Notice tone="danger" action={<Button size="sm" variant="secondary" disabled={busy} onClick={() => run(load)}>Try again</Button>}>{error}</Notice></div>}
    </Card>
  );
}

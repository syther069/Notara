// A business shows one person that it was paid at least an amount between two days, such as a landlord or a visa office.
// They see yes or no, never a client or a single amount. Nothing here is saved in the browser.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { earnings, type EarningsChoice, type EarningsLink, type SharedEarnings } from "@/lib/privateEarnings";
import { EndNote, endOf, inDays, LastDay, LinkMade, LinkRow, useRequest } from "@/components/app/LinkParts";
import { usdc } from "@/components/app/OriginView";
import { dayUtc, moment, Part } from "@/components/app/PrivateReceipt";
import { SaveReceipt } from "@/components/app/SaveReceipt";
import { Button, Card, FloatInput, FormField, Notice, Row, Sheet, TextInput } from "@/components/app/ui";

/** What the person behind a link sees. The business's preview is this same component. `saved` is for a copy in a file. */
export function EarningsView({ shown: { person, name, until, proof: p, madeOn }, saved }: { shown: SharedEarnings; saved?: boolean }) {
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Row label="Shown to">{person}</Row>
        {!saved && <Row label="Can be opened until">{moment(until)}</Row>}
      </div>
      <Part title="Worked out by Notara" note="Notara added up this business's private invoices that it confirmed as paid on these days. The business had signed each of them.">
        <Row label="Paid at least">{usdc(p.atLeast)}</Row>
        <Row label="First day">{dayUtc(p.from)} (UTC)</Row>
        <Row label="Last day">{dayUtc(p.to)} (UTC)</Row>
        <Row label="Worked out on">{dayUtc(madeOn)}</Row>
      </Part>
      <Notice tone={p.enough ? "success" : "warning"} title={p.enough ? "Yes, at least this much" : "No, less than this"}>
        {p.enough ? "It can be more. The business only shows that it reached this amount." : "Only private invoices paid through Notara count. The business may have earned more in other ways."}
      </Notice>
      <Part title="Said by the business" note="The business typed this name for you. Notara didn't check it.">
        <Row label="Business name">{name}</Row>
      </Part>
      <Notice title="What isn't shown">
        The clients, the single payments and the exact sum. Notara checks that invoices were paid, not who the clients are or whether the work was real. This is Notara's record. It isn't a bank statement.
      </Notice>
    </div>
  );
}

export const SaveEarnings = ({ shown }: { shown: SharedEarnings }) => (
  <SaveReceipt title="Proof of earnings" what="proof" note="The file has only what you see here."><EarningsView shown={shown} saved /></SaveReceipt>
);

export function EarningsProof({ account, onSignedOut }: { account: string; onSignedOut: () => void }) {
  const [links, setLinks] = useState<EarningsLink[]>([]);
  const [open, setOpen] = useState(false);
  const { busy, error, run } = useRequest(onSignedOut);
  const load = useCallback(async () => setLinks((await earnings.links(account)).links), [account]);
  useEffect(() => void run(load), [run, load]);
  const close = useCallback(() => setOpen(false), []);

  return (
    <>
      <Card className="mt-5">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-[17px] font-bold tracking-[-0.02em]">Prove what you earned</h2>
          <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>New proof</Button>
        </div>
        <p className="mt-1 text-[14px] leading-relaxed text-muted">For a landlord or a visa office: show that you were paid at least an amount between two days, without your clients or single payments.</p>
        {links.length > 0 && (
          <>
            <ul className="mt-2">
              {links.map((l) => <LinkRow key={l.id} link={l} about={`At least ${usdc(l.proof.atLeast)}`} busy={busy} onEnd={() => run(async () => { await earnings.end(account, l.id); await load(); })} />)}
            </ul>
            <EndNote />
          </>
        )}
        {error && <div className="mt-3"><Notice tone="danger" action={<Button size="sm" variant="secondary" disabled={busy} onClick={() => run(load)}>Try again</Button>}>{error}</Notice></div>}
      </Card>
      <Sheet open={open} onClose={close} title="Prove what you earned">
        {open && <NewProof account={account} onMade={() => run(load)} onSignedOut={onSignedOut} />}
      </Sheet>
    </>
  );
}

/** The day it is in UTC, some days back. The rule counts in UTC, and a day that hasn't started there is refused. */
const utcDay = (back = 0) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);

function NewProof({ account, onMade, onSignedOut }: { account: string; onMade: () => void; onSignedOut: () => void }) {
  const [form, setForm] = useState({ person: "", name: "", atLeast: "", from: "", to: utcDay() });
  const [date, setDate] = useState(() => inDays(14));
  /** What was entered, with what it looks like. Making the link sends these same choices. */
  const [preview, setPreview] = useState<{ choice: EarningsChoice; shown: SharedEarnings; look: string } | null>(null);
  const [made, setMade] = useState<{ link: string; code: string; shown: SharedEarnings } | null>(null);
  const { busy, error, run } = useRequest(onSignedOut);
  // Each step replaces the one before and its button, so the keyboard and the scroll start again at the top.
  const top = useRef<HTMLHeadingElement>(null);
  const step = made ? "made" : preview ? "preview" : "form";
  useEffect(() => top.current?.focus(), [step]);
  const heading = (text: string) => <h3 ref={top} tabIndex={-1} className="text-[15px] font-bold outline-none">{text}</h3>;
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const oldest = utcDay(364);

  const look = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const choice: EarningsChoice = { account, ...form, atLeast: form.atLeast.trim(), until: endOf(date) };
      setPreview({ choice, ...(await earnings.preview(choice)) });
    });
  };
  const make = ({ choice, look }: { choice: EarningsChoice; look: string }) => run(async () => {
    setMade(await earnings.share({ ...choice, look }));
    onMade();
  });

  if (made) {
    return (
      <LinkMade heading={heading("Your link is ready")} page="private-earnings" made={made} person={made.shown.person}>
        <SaveEarnings shown={made.shown} />
      </LinkMade>
    );
  }
  if (preview) {
    return (
      <div className="flex flex-col gap-4">
        {heading("Check it first")}
        <p className="-mt-3 text-[14px] leading-relaxed text-muted">This is exactly what {preview.shown.person} will see, and nothing else.</p>
        <Card><EarningsView shown={preview.shown} /></Card>
        <Notice tone="warning" title="Before you make the link">You can end it at any time, but you can't take back a copy they already saved.</Notice>
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button busy={busy} onClick={() => make(preview)}>{busy ? "Making it…" : "Make the link"}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => setPreview(null)}>Change something</Button>
        </div>
      </div>
    );
  }
  return (
    <form onSubmit={look} className="flex flex-col gap-4">
      {heading("Show that you earned enough")}
      <p className="-mt-3 text-[14px] leading-relaxed text-muted">Only your private invoices that were paid through Notara count. The other person sees yes or no.</p>
      <FloatInput label="At least, in USDC" value={form.atLeast} onChange={set("atLeast")} disabled={busy} inputMode="decimal" autoComplete="off" required />
      <FormField label="First day" note="Within the past year. Older records are deleted.">
        <TextInput type="date" value={form.from} onChange={set("from")} disabled={busy} min={oldest} max={form.to} required className="max-w-[220px]" />
      </FormField>
      <FormField label="Last day" note="Days start and end in UTC.">
        <TextInput type="date" value={form.to} onChange={set("to")} disabled={busy} min={form.from || oldest} max={utcDay()} required className="max-w-[220px]" />
      </FormField>
      <FloatInput label="Who is it for?" note="They see this too. For example: Priya Shah, landlord." value={form.person} onChange={set("person")} disabled={busy} maxLength={80} autoComplete="off" required />
      <FloatInput label="Your business name" note="The page will say that Notara didn't check it." value={form.name} onChange={set("name")} disabled={busy} maxLength={80} autoComplete="organization" required />
      <LastDay date={date} onDate={setDate} disabled={busy} />
      {error && <Notice tone="danger">{error}</Notice>}
      <Button type="submit" busy={busy} className="self-start">See what they'll see</Button>
    </form>
  );
}

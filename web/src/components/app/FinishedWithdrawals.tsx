// The merchant's finished withdrawals, and the way to explain one to someone who asks where the money came from. Nothing
// here is saved in the browser.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { origins, type FinishedWithdrawal, type OriginChoice, type OriginInvoice, type OriginLink, type Seen, type SharedOrigin } from "@/lib/privateOrigin";
import { shortHash } from "@/lib/format";
import { CheckboxGroup, CheckboxGroupItem } from "@/components/smoothui/checkbox-group";
import { EndNote, endOf, inDays, LastDay, LinkMade, LinkRow, useRequest } from "@/components/app/LinkParts";
import { OriginView, SaveOrigin, Tx, usdc, usdt } from "@/components/app/OriginView";
import { moment, mono } from "@/components/app/PrivateReceipt";
import { Button, Card, Chip, FloatInput, Notice, Row, Sheet, Shimmer, type Tone } from "@/components/app/ui";

const SEEN: Record<Seen, [Tone, string, string]> = {
  confirmed: ["success", "On the chain", "Notara found this payout on BNB Smart Chain."],
  notYet: ["neutral", "Not confirmed yet", "NEAR Intents says it paid out. Notara hasn't found it on BNB Smart Chain yet."],
  wrong: ["danger", "Doesn't match", "The transaction NEAR Intents named didn't bring this amount to this address."],
};
const SeenChip = ({ seen }: { seen: Seen }) => {
  const [tone, text, hint] = SEEN[seen];
  return <Chip tone={tone} hint={hint}>{text}</Chip>;
};
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

/** `ended` goes up when a withdrawal on this page is paid out, so the list loads again. */
export function FinishedWithdrawals({ account, ended, onSignedOut }: { account: string; ended: number; onSignedOut: () => void }) {
  const [list, setList] = useState<FinishedWithdrawal[] | null>(null);
  const [links, setLinks] = useState<OriginLink[]>([]);
  const [open, setOpen] = useState<FinishedWithdrawal | null>(null);
  const [explaining, setExplaining] = useState(false);
  const { busy, error, run } = useRequest(onSignedOut);
  const load = useCallback(async () => {
    const [w, l] = await Promise.all([origins.withdrawals(account), origins.links(account)]);
    setList(w.withdrawals);
    setLinks(l.links);
  }, [account]);
  useEffect(() => void run(load), [run, load, ended]);
  const close = useCallback(() => {
    setOpen(null);
    setExplaining(false);
  }, []);
  const about = (l: OriginLink) => {
    const w = list?.find((x) => x.id === l.withdrawal);
    return w ? `${usdc(w.amount)}, ${day(w.made)}` : "";
  };

  return (
    <>
      <Card className="mt-5">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-[17px] font-bold tracking-[-0.02em]">Finished withdrawals</h2>
          {!!list?.length && <Button size="sm" variant="secondary" busy={busy} onClick={() => run(load)}>Look again</Button>}
        </div>
        {!list ? (
          !error && <Shimmer className="mt-3 h-11 w-full rounded-xl" />
        ) : list.length === 0 ? (
          <p className="mt-1 text-[14px] leading-relaxed text-muted">None yet. When a withdrawal is paid out, you can show here where it came from.</p>
        ) : (
          <>
            <p className="mt-1 text-[14px] leading-relaxed text-muted">Does an exchange or a bank ask where the money came from? Open the withdrawal and show it to that one person.</p>
            <ul className="mt-2">
              {list.map((w) => (
                <li key={w.id} className="border-b border-border/70 last:border-0">
                  <button type="button" onClick={() => setOpen(w)} className="flex w-full items-center justify-between gap-4 rounded-lg px-1 py-3 text-left text-[14px] hover:bg-default">
                    <span className="min-w-0">
                      <span className="block truncate font-semibold">{day(w.made)}</span>
                      <span className="block font-mono text-[12px] text-muted">{shortHash(w.destination)}</span>
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-1">
                      <span className="tnum font-bold">{usdc(w.amount)}</span>
                      <SeenChip seen={w.seen} />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-[13px] leading-relaxed text-muted">A withdrawal stays here for 30 days, or until the end date of the last link you make for it.</p>
          </>
        )}
        {error && <div className="mt-3"><Notice tone="danger" action={<Button size="sm" variant="secondary" disabled={busy} onClick={() => run(load)}>Try again</Button>}>{error}</Notice></div>}
      </Card>
      {links.length > 0 && (
        <Card className="mt-5">
          <h2 className="text-[17px] font-bold tracking-[-0.02em]">Withdrawals you're explaining</h2>
          <ul className="mt-2">
            {links.map((l) => <LinkRow key={l.id} link={l} about={about(l)} busy={busy} onEnd={() => run(async () => { await origins.end(account, l.id); await load(); })} />)}
          </ul>
          <EndNote />
        </Card>
      )}
      <Sheet
        open={!!open}
        onClose={close}
        title={explaining ? "Show where it came from" : "Withdrawal"}
        footer={open && !explaining && <Button size="sm" onClick={() => setExplaining(true)}>Show where it came from</Button>}
      >
        {open && (explaining ? <Explain key={open.id} w={open} account={account} onMade={() => run(load)} onSignedOut={onSignedOut} /> : <Details w={open} />)}
      </Sheet>
    </>
  );
}

function Details({ w }: { w: FinishedWithdrawal }) {
  const [, , hint] = SEEN[w.seen];
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Row label="Status"><SeenChip seen={w.seen} /></Row>
        <Row label="Taken out">{usdc(w.amount)}</Row>
        <Row label="Arrived">{usdt(w.received)}</Row>
        <Row label="To"><span className={mono}>{w.destination}</span></Row>
        <Row label="Started">{moment(w.made)}</Row>
        <Row label="Transaction"><Tx hash={w.tx} /></Row>
        <Row label="Explained by">{w.invoices === 0 ? "Nothing yet" : `${w.invoices} ${w.invoices === 1 ? "invoice" : "invoices"}`}</Row>
        {w.invoices > 0 && w.unexplained !== "0" && <Row label="Not explained">{usdc(w.unexplained)}</Row>}
      </div>
      <p className="text-[13px] leading-relaxed text-muted">{hint}</p>
    </div>
  );
}

function Explain({ w, account, onMade, onSignedOut }: { w: FinishedWithdrawal; account: string; onMade: () => void; onSignedOut: () => void }) {
  const [choices, setChoices] = useState<OriginInvoice[] | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [person, setPerson] = useState("");
  const [name, setName] = useState("");
  const [date, setDate] = useState(() => inDays(14));
  /** What was picked, with what it looks like. Making the link sends these same choices. */
  const [preview, setPreview] = useState<{ choice: OriginChoice; shown: SharedOrigin; look: string } | null>(null);
  const [made, setMade] = useState<{ link: string; code: string; shown: SharedOrigin } | null>(null);
  const { busy, error, run } = useRequest(onSignedOut);
  const load = useCallback(async () => setChoices((await origins.invoices(account, w.id)).invoices), [account, w.id]);
  useEffect(() => void run(load), [run, load]);
  // Each step replaces the one before and its button, so the keyboard and the scroll start again at the top.
  const top = useRef<HTMLHeadingElement>(null);
  const step = made ? "made" : preview ? "preview" : "form";
  useEffect(() => top.current?.focus(), [step]);
  const heading = (text: string) => <h3 ref={top} tabIndex={-1} className="text-[15px] font-bold outline-none">{text}</h3>;

  const look = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      const choice: OriginChoice = { account, id: w.id, invoices: picked, person, name, until: endOf(date) };
      setPreview({ choice, ...(await origins.preview(choice)) });
    });
  };
  const make = ({ choice, look }: { choice: OriginChoice; look: string }) => run(async () => {
    setMade(await origins.share({ ...choice, look }));
    onMade();
  });

  if (made) {
    return (
      <LinkMade heading={heading("Your link is ready")} page="private-origin" made={made} person={made.shown.person}>
        <SaveOrigin shown={made.shown} />
      </LinkMade>
    );
  }
  if (preview) {
    return (
      <div className="flex flex-col gap-4">
        {heading("Check it first")}
        <p className="-mt-3 text-[14px] leading-relaxed text-muted">This is exactly what {preview.shown.person} will see, and nothing else.</p>
        <Card><OriginView shown={preview.shown} /></Card>
        <Notice tone="warning" title="Before you make the link">
          The invoices you picked are used for this withdrawal for good. That part of them can't explain another one, and you can't pick again. You can end the link at any time, but you can't take back a copy they already saved.
          {preview.shown.origin.invoices.some((i) => !i.client) && " Where a client is hidden, someone could still look for a payment of that amount on that day on BNB Smart Chain, which is public."}
        </Notice>
        {error && <Notice tone="danger">{error}</Notice>}
        <div className="flex flex-wrap gap-2">
          <Button busy={busy} onClick={() => make(preview)}>{busy ? "Making it…" : "Make the link"}</Button>
          <Button variant="secondary" disabled={busy} onClick={() => { setPreview(null); void run(load); }}>Change something</Button>
        </div>
      </div>
    );
  }

  const covered = w.invoices > 0 && w.unexplained === "0";
  return (
    <form onSubmit={look} className="flex flex-col gap-4">
      {heading("Explain this one withdrawal")}
      <p className="-mt-3 text-[14px] leading-relaxed text-muted">One person sees this payout and the paid invoices behind it. Nobody else sees anything. They don't need a wallet or an account.</p>
      <div>
        <p id="origin-invoices" className="text-[13.5px] font-semibold">Which invoices paid for it?</p>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">
          {covered ? "Your invoices already explain all of it." : `${usdc(w.unexplained)} to explain${w.invoices > 0 ? `, on top of the ${w.invoices === 1 ? "invoice" : `${w.invoices} invoices`} you picked before` : ""}. What your invoices don't cover is shown as not explained.`}
        </p>
        {covered ? null : !choices ? (
          !error && <Shimmer className="mt-2.5 h-11 w-full rounded-xl" />
        ) : choices.length === 0 ? (
          <div className="mt-2.5"><Notice>{w.invoices > 0 ? "There are no other invoices that were paid before it." : "No private invoice was paid before this withdrawal, or all of them already explain others. So there's nothing to show."}</Notice></div>
        ) : (
          <CheckboxGroup aria-labelledby="origin-invoices" value={picked} onValueChange={setPicked} disabled={busy} className="mt-2.5">
            {choices.map((i) => (
              <CheckboxGroupItem key={i.id} value={i.id}>
                <span className="block text-[14.5px] font-semibold [overflow-wrap:anywhere]">{i.description}</span>
                <span className="mt-0.5 block text-[13px] font-normal leading-snug text-muted">{usdc(i.amount)}{i.left !== i.amount && `, ${usdc(i.left)} of it unused`}. Paid {day(i.paidAt)}. {i.client ? "The client agreed to be shown." : "The client hasn't agreed to be shown, so they stay hidden."}</span>
              </CheckboxGroupItem>
            ))}
          </CheckboxGroup>
        )}
        {!covered && <p className="mt-2.5 text-[13px] leading-relaxed text-muted">Is a client hidden? Send them their invoice link again. They can agree on that page, before or after paying.</p>}
      </div>
      <FloatInput label="Who is it for?" note="They see this too. For example: Priya Shah, at your exchange." value={person} onChange={(e) => setPerson(e.target.value)} disabled={busy} maxLength={80} autoComplete="off" required />
      <FloatInput label="Your business name" note="The page will say that Notara didn't check it." value={name} onChange={(e) => setName(e.target.value)} disabled={busy} maxLength={80} autoComplete="organization" required />
      <LastDay date={date} onDate={setDate} disabled={busy} />
      {error && <Notice tone="danger" action={!choices && <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(load)}>Try again</Button>}>{error}</Notice>}
      <Button type="submit" busy={busy} disabled={!picked.length && w.invoices === 0} className="self-start">See what they'll see</Button>
    </form>
  );
}

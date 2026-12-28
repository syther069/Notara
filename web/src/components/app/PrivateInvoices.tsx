// A merchant's private invoices: make one, copy its locked link, look at it again. Nothing here is saved in the browser.
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { api, ApiError, type PrivateInvoice } from "@/lib/api";
import { useWallet } from "@/lib/wallet";
import { asSentence, shortHash, unitsToDecimal, USDC_MAINNET } from "@/lib/format";
import { isoDay, todayIso } from "@/lib/invoice";
import { CircleCheck, Lock, Plus, RefreshCw } from "@/components/icons";
import { AmountInput, DrawnCheck } from "@/components/app/preview";
import { CancelInvoice } from "@/components/app/CancelInvoice";
import { PrivateReceipt } from "@/components/app/PrivateReceipt";
import { ResolvePayment } from "@/components/app/ResolvePayment";
import { ReceiptLinks, ShareReceipt } from "@/components/app/ShareReceipt";
import { TermsAndSupport } from "@/components/app/TermsAndSupport";
import { MainnetBadge } from "@/components/ui";
import { cn } from "@/lib/utils";
import { Button, buttonClass, Card, CharCount, Chip, CopyChip, EmptyState, FormField, Notice, Row, Sheet, Shimmer, TextInput, type Tone } from "@/components/app/ui";

/** The id goes after "#", which browsers keep to themselves, so it reaches no server log and no link preview. */
const linkTo = (id: string) => `${location.origin}/private-invoice#${id}`;
const usdc = (i: PrivateInvoice) => `${unitsToDecimal(i.terms.amount, USDC_MAINNET)} USDC`;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
const clock = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function StateChip({ invoice: i }: { invoice: PrivateInvoice }) {
  const [tone, text, hint]: [Tone, string, string] =
    i.state === "settled" ? ["success", "Paid", "The payment arrived."]
    : i.state === "cancelled" ? ["neutral", "Cancelled", "The business cancelled this invoice, so it can't be paid."]
    : i.closed ? ["neutral", "Closed", "The business said the money arrived. Notara couldn't confirm it, so it isn't counted as paid."]
    : i.needsMerchant ? ["danger", "Needs a look", i.state === "review" ? "A payment doesn't match this invoice, so it isn't counted as paid." : "Notara can't follow this payment any more, so it isn't counted as paid."]
    : i.state !== "unpaid" ? ["warning", "In progress", "A payment was started and isn't finished."]
    : Date.parse(i.terms.expires) <= Date.now() ? ["neutral", "Expired", "It can't be paid any more."]
    : i.earlier ? ["neutral", "Not paid", { unpaid: "The client started a payment but didn't send it in time. They can try again.", refunded: "A payment was returned to the client. They can pay again.", failed: "A payment failed at NEAR Intents. Ask the client whether their money is back.", cleared: "The business said a payment didn't arrive or went back. The client can pay again." }[i.earlier.last]]
    : ["neutral", "Not paid", "No payment has been started."];
  return <Chip tone={tone} hint={hint}>{text}</Chip>;
}

/** A payment was started and isn't finished, so looking again can bring news. By name, so that a new state never counts by accident. */
const inProgress = (i: PrivateInvoice) => ["awaiting", "incomplete", "processing", "unclear"].includes(i.state) && !i.closed && !i.needsMerchant;

/** Everything the merchant signed. The same for both sides. `short` is for a sheet that already shows the first three large. */
export function PrivateInvoiceDetails({ invoice: i, short }: { invoice: PrivateInvoice; short?: boolean }) {
  const { terms: t } = i;
  return (
    <div>
      {!short && <Row label="Status"><StateChip invoice={i} /></Row>}
      {!short && <Row label="For">{t.description}</Row>}
      {!short && <Row label="Amount">{usdc(i)}</Row>}
      <Row label="From"><span className="break-all">{t.merchant}</span></Row>
      <Row label="Only for"><span className="break-all font-mono text-[13px]">{t.payer}</span></Row>
      {t.dueDate && <Row label="Due">{day(`${t.dueDate}T12:00:00`)}</Row>}
      <Row label="Payable until">{day(t.expires)}</Row>
    </div>
  );
}

/** The client's sheet, like the one on an ordinary payment page. `as` is for the simulation, which has its own page title. */
export function PrivateInvoiceSheet({ invoice: i, as: Title = "h1" }: { invoice: PrivateInvoice; as?: "h1" | "h3" }) {
  return (
    <Card className="shadow-none sm:!p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex flex-wrap items-center gap-2 text-[14px] text-muted"><Lock size={15} aria-hidden /> Private invoice {Title === "h1" && <MainnetBadge />}</span>
        <StateChip invoice={i} />
      </div>
      <Title className={cn("mt-4", SHEET_TITLE)}>{i.terms.description}</Title>
      <p className={cn("mt-4", SHEET_AMOUNT)}>{usdc(i)}</p>
      <div className="mt-3"><PrivateInvoiceDetails invoice={i} short /></div>
    </Card>
  );
}
/** The title of a payment page, in the sizes of pages.css, which these pages don't use. */
export const SHEET_TITLE = "text-[clamp(34px,2.2vw+18px,56px)] font-semibold leading-[1.04] tracking-[-0.035em] [overflow-wrap:anywhere] [text-wrap:balance]";

export const SHEET_AMOUNT = "tnum break-words text-[36px] font-extrabold leading-[1.1] tracking-[-0.03em] sm:text-[44px]";

/** Who can see it. Shown to both sides, before anyone relies on it. */
export const PrivacyNote = () => (
  <Notice title="Who can see this">
    You, the other person and Notara's server, which has to check the payment. When it's paid, NEAR Intents sees who pays whom and how much, but not what it's for. It isn't end-to-end encrypted. It's never listed publicly. The business can show a short receipt of a paid invoice to someone it names, such as its accountant. That never includes the client's wallet or the transaction. Only if the client agrees can it also show the client's wallet and payment to someone who has to check its money. Notara deletes it 30 days after it expires, or a year after it's paid or the business closes it.
  </Notice>
);

const BLANK = { payer: "", amount: "", description: "", dueDate: "" };

/** What is left before the first private invoice can be paid. Gone once all of it is done. */
function Setup({ tested, sent }: { tested: boolean; sent: boolean }) {
  if (tested && sent) return null;
  const steps: [boolean, string, ReactNode][] = [
    [true, "Sign in with your NEAR wallet", "Done."],
    [tested, "Test your wallet", <>It shows that you can take your money out. Nothing is sent. <a href="#withdraw" className="font-semibold text-foreground underline underline-offset-4">Go to the test</a></>],
    [sent, "Send your first private invoice", "You need your client's BNB Smart Chain address."],
  ];
  return (
    <Card>
      <h2 className="text-[17px] font-bold tracking-[-0.02em]">Get ready for your first private payment</h2>
      <ol className="mt-3 flex flex-col gap-3">
        {steps.map(([done, title, body]) => (
          <li key={title} className="flex items-start gap-3 text-[14px]">
            <CircleCheck size={19} aria-hidden className={done ? "mt-px shrink-0 text-highlight" : "mt-px shrink-0 text-muted opacity-40"} />
            <span>
              <span className="block font-semibold">{title}<span className="sr-only">{done ? ", done" : ", not done yet"}</span></span>
              {!done && <span className="block leading-relaxed text-muted">{body}</span>}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

/**
 * The signed-in page in the two columns of Get Paid: the new invoice and the list on the left, the balance, the first steps
 * and the withdrawal on the right. Written in the order of a phone, which is also the order of the Tab key.
 * `tests` goes up when the wallet test passes, so the list and the steps load again. `onPaid` runs when an invoice turns to Paid.
 */
export function PrivateInvoices({ account, tests, balance, withdrawal, note, onPaid, onSignedOut }: { account: string; tests: number; balance: ReactNode; withdrawal: ReactNode; note: ReactNode; onPaid: () => void; onSignedOut: () => void }) {
  const { signLink } = useWallet();
  const [form, setForm] = useState(BLANK);
  const [list, setList] = useState<PrivateInvoice[] | null>(null);
  const [tested, setTested] = useState(false);
  const [made, setMade] = useState<string | null>(null);
  const [open, setOpen] = useState<PrivateInvoice | null>(null);
  const [sharing, setSharing] = useState(false);
  /** Goes up with each new link to a receipt, so the list of links loads again. */
  const [shared, setShared] = useState(0);
  const [busy, setBusy] = useState(false);
  /** Shown next to what went wrong: the form, or the list. */
  const [error, setError] = useState<{ at: "form" | "list"; says: string } | null>(null);
  const [tried, setTried] = useState(false);
  /** What "Check payments" found, for as long as that list is the one on the screen. */
  const [checked, setChecked] = useState<{ list: PrivateInvoice[]; says: string } | null>(null);

  const run = useCallback(async (fn: () => Promise<unknown>, at: "form" | "list" = "list") => {
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      if (e instanceof ApiError && e.code === "signed_out") return onSignedOut();
      setError({ at, says: asSentence(String(e?.message ?? e)) });
    }
  }, [onSignedOut]);
  /** The list on the screen. It stays the same object while nothing changed. */
  const shown = useRef<PrivateInvoice[] | null>(null);
  const asked = useRef(0);
  const load = useCallback(async () => {
    const mine = ++asked.current;
    const r = await api.privateInvoices(account);
    // A newer request is on its way, and an older answer must not replace what it brings.
    if (mine !== asked.current) return shown.current;
    const before = shown.current;
    setTested(r.tested);
    if (JSON.stringify(before) === JSON.stringify(r.invoices)) return before;
    shown.current = r.invoices;
    setList(r.invoices);
    setOpen((o) => o && (r.invoices.find((i) => i.id === o.id) ?? o));
    if (before?.some((b) => b.state !== "settled" && r.invoices.some((i) => i.id === b.id && i.state === "settled"))) onPaid();
    return r.invoices;
  }, [account, onPaid]);
  useEffect(() => void run(load), [run, load, tests]);
  // While a payment is in progress, look again by itself for ten minutes, like the client's page. Not while nobody sees it.
  const moving = !!list?.some(inProgress);
  useEffect(() => {
    if (!moving) return;
    let left = 40, looking = false;
    const look = async () => {
      looking = true;
      const before = shown.current;
      // An outage isn't worth an error nobody asked for. The next look, or "Check payments", says more.
      const now = await load().catch((e) => {
        if (e instanceof ApiError && e.code === "signed_out") onSignedOut();
        return before;
      });
      looking = false;
      if (now && now !== before) setChecked({ list: now, says: `The list was updated at ${clock()}.` });
    };
    const timer = setInterval(() => {
      if (document.hidden || looking) return;
      if (left-- > 0) void look();
      else clearInterval(timer);
    }, 15_000);
    return () => clearInterval(timer);
  }, [moving, load, onSignedOut]);
  const close = useCallback(() => {
    setOpen(null);
    setSharing(false);
  }, []);
  /** Reading the list makes the server look at payments in progress. */
  const check = async () => {
    setBusy(true);
    setChecked(null);
    await run(async () => {
      const before = shown.current;
      const now = await load();
      // Not "no payment": the server shows what it saved last when NEAR Intents doesn't answer.
      if (now) setChecked({ list: now, says: now === before ? `Checked at ${clock()}: nothing new to show yet. A payment can take a few minutes to appear.` : `Checked at ${clock()}: the list is updated.` });
    });
    setBusy(false);
  };

  const set = (k: keyof typeof BLANK) => (e: { target: EventTarget }) => {
    const { value } = e.target as HTMLInputElement; // read now: React may run the update later
    setForm((f) => ({ ...f, [k]: value }));
  };
  // Only what is empty. What an invoice may say is the server's to decide.
  const wrong = {
    amount: tried && !form.amount.trim() && "Enter an amount.",
    payer: tried && !form.payer.trim() && "Enter the wallet your client pays from.",
    description: tried && !form.description.trim() && "Say what the payment is for. Your client sees this.",
  };
  const create = async (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    const empty = (["amount", "payer", "description"] as const).find((k) => !form[k].trim());
    if (empty) return document.getElementById(`pi-${empty}`)?.focus();
    setBusy(true);
    await run(async () => {
      const entry = { account, payer: form.payer.trim(), amount: form.amount.trim(), description: form.description.trim(), dueDate: form.dueDate || undefined };
      let expires = "";
      const { token } = await signLink(async (signer) => {
        if (signer !== account) throw new Error(`Your wallet is now on ${signer}, not ${account}. Nothing was signed`);
        const terms = await api.privateInvoiceTerms(entry);
        expires = terms.expires;
        return terms.message;
      });
      setMade((await api.createPrivateInvoice({ ...entry, expires, token })).id);
      setForm(BLANK);
      setTried(false);
      await load();
    }, "form");
    setBusy(false);
  };

  return (
    <>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,56fr)_minmax(0,44fr)] lg:grid-rows-[auto_1fr]">
        <div className="flex flex-col gap-6 lg:col-start-2">
          {balance}
          {list && <Setup tested={tested} sent={list.length > 0} />}
        </div>
        <div className="flex min-w-0 flex-col gap-6 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          <Card className="flex flex-col gap-6 !p-6 sm:!p-7">
            {made ? (
              <>
                <div role="status" className="flex items-center gap-4">
                  <DrawnCheck className="shrink-0 text-success" />
                  <div>
                    <h2 className="text-[24px] font-extrabold leading-tight tracking-[-0.03em]">Your private invoice is ready</h2>
                    <p className="mt-1 text-[14.5px] leading-relaxed text-muted">The link shows nothing until your client signs in with the wallet you named.</p>
                  </div>
                </div>
                <div className="break-all rounded-xl border border-border bg-surface-secondary px-4 py-3 font-mono text-[13.5px]">{linkTo(made)}</div>
                <div className="flex flex-wrap gap-2">
                  <CopyChip text={linkTo(made)} label="Copy link" />
                  <a href={linkTo(made)} target="_blank" rel="noopener noreferrer" className={buttonClass({ variant: "ghost", size: "sm" })}>See what a stranger sees</a>
                </div>
                <Button onClick={() => setMade(null)} className="self-start"><Plus size={17} aria-hidden /> Make another</Button>
              </>
            ) : (
              <>
                <div>
                  <h2 className="text-[19px] font-bold tracking-[-0.02em]">New private invoice</h2>
                  <p className="mt-1 text-[14.5px] leading-relaxed text-muted">
                    Only the wallet you name can open it. {list && !tested && "Do the withdrawal test on this page first, or your client can't get a price. "}Their page says whether paying is open.
                  </p>
                </div>
                <form onSubmit={create} noValidate>
                  <fieldset disabled={busy} className="flex flex-col gap-6">
                    <div className="flex flex-col gap-2">
                      <label htmlFor="pi-amount" className="text-[13.5px] font-semibold">Amount in USDC</label>
                      <AmountInput id="pi-amount" value={form.amount} onChange={(amount) => setForm((f) => ({ ...f, amount }))} invalid={!!wrong.amount} describedBy="pi-amount-note" aside={<span className="text-[15px] font-bold">USDC</span>} />
                      <p id="pi-amount-note" className={wrong.amount ? "text-[13px] font-semibold text-danger" : "text-[13px] text-muted"}>{wrong.amount || "200 USDC at most. Real money, so keep amounts small."}</p>
                    </div>
                    <FormField label="Client's BNB Smart Chain wallet" note="The address they pay from. It starts with 0x." error={wrong.payer}>
                      <TextInput id="pi-payer" value={form.payer} onChange={set("payer")} autoComplete="off" spellCheck={false} className="font-mono" />
                    </FormField>
                    <FormField label="What is this for?" note="Your client sees this on the invoice. It's never public." counter={<CharCount value={form.description} max={200} />} error={wrong.description}>
                      <TextInput id="pi-description" value={form.description} onChange={set("description")} maxLength={200} placeholder="Logo design, two rounds of changes" autoComplete="off" />
                    </FormField>
                    <FormField label={<>Due date <span className="font-normal text-muted">(optional)</span></>} note="It can be paid for 30 days after this day, or after today if you leave it empty.">
                      <TextInput type="date" value={form.dueDate} onChange={set("dueDate")} min={todayIso()} max={isoDay(new Date(Date.now() + 365 * 86_400_000))} className="max-w-[220px]" />
                    </FormField>
                    <PrivacyNote />
                    {error?.at === "form" && <Notice tone="danger" title="The invoice wasn't created">{error.says}</Notice>}
                    <div className="flex flex-wrap items-center gap-3">
                      <Button type="submit" size="lg" busy={busy}><Lock size={18} aria-hidden /> {busy ? "Waiting for your wallet…" : "Sign and create"}</Button>
                      <p className="max-w-[34ch] text-[13px] text-muted">Your wallet opens to sign a short message. No fee, and no money moves.</p>
                    </div>
                    <p className="text-[13px] text-muted">Before you send an invoice, read the <TermsAndSupport /></p>
                  </fieldset>
                </form>
              </>
            )}
          </Card>
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[19px] font-bold tracking-[-0.02em]">Your private invoices</h2>
              {!!list?.length && <Button size="sm" variant="secondary" busy={busy} onClick={check}><RefreshCw size={14} aria-hidden /> Check payments</Button>}
            </div>
            <p role="status" className="text-[13px] leading-relaxed text-muted">{checked?.list === list && checked?.says}</p>
            {error?.at === "list" && <div className="mt-3"><Notice tone="danger" action={!list && <Button size="sm" variant="secondary" onClick={() => run(load)}>Try again</Button>}>{error.says}</Notice></div>}
            {!list ? (
              !error && <Shimmer className="mt-3 h-12 w-full rounded-xl" />
            ) : list.length === 0 ? (
              <EmptyState title="No private invoices yet" body="Make your first one above. Only the client you name can open it." />
            ) : (
              <ul className="mt-2">
                {list.map((i) => (
                  <li key={i.id} className="border-b border-border/60 last:border-0">
                    <button type="button" onClick={() => setOpen(i)} className="flex w-full items-center justify-between gap-4 rounded-lg px-1 py-3 text-left text-[14px] transition-colors hover:bg-surface-secondary/60">
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{i.terms.description}</span>
                        <span className="block font-mono text-[12px] text-muted">{shortHash(i.terms.payer)}</span>
                      </span>
                      <span className="flex shrink-0 flex-col items-end gap-1">
                        <span className="tnum font-bold">{usdc(i)}</span>
                        <StateChip invoice={i} />
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {list && list.length >= 100 && <p className="mt-2 text-[13px] text-muted">Showing the newest 100.</p>}
          </Card>
          <ReceiptLinks account={account} made={shared} onSignedOut={onSignedOut} />
        </div>
        {/* Not sticky: with exact terms on it, it's taller than a screen, and "Sign and withdraw" has to stay in reach. */}
        <div className="flex flex-col gap-6 lg:col-start-2">
          <div id="withdraw" className="scroll-mt-24">{withdrawal}</div>
          {note}
        </div>
      </div>
      <Sheet
        open={!!open}
        onClose={close}
        title={sharing ? "Show this receipt to someone" : open?.state === "settled" ? "Receipt" : "Private invoice"}
        footer={open && !sharing && (
          <div className="flex flex-wrap gap-2">
            {open.state === "settled" && <Button size="sm" onClick={() => setSharing(true)}>Show it to someone</Button>}
            <CopyChip text={linkTo(open.id)} label={open.state === "settled" ? "Copy the client's link" : "Copy link"} />
          </div>
        )}
      >
        {open && (sharing ? <ShareReceipt invoice={open} account={account} onMade={() => setShared((n) => n + 1)} onSignedOut={onSignedOut} />
          : open.state === "settled" ? <PrivateReceipt invoice={open} onSignedOut={onSignedOut} />
          : (
            <div className="flex flex-col gap-5">
              <PrivateInvoiceDetails invoice={open} />
              {open.state === "unpaid" && Date.parse(open.terms.expires) > Date.now() && <CancelInvoice key={open.id} invoice={open} account={account} onSignedOut={onSignedOut} onDone={(i) => {
                setOpen(i);
                void run(load);
              }} />}
              {open.needsMerchant && <ResolvePayment key={open.id} invoice={open} account={account} onSignedOut={onSignedOut} onDone={(i) => {
                setOpen(i);
                void run(load);
              }} />}
            </div>
          ))}
      </Sheet>
    </>
  );
}

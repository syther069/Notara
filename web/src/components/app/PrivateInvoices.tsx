// A merchant's private invoices: make one, copy its locked link, look at it again. Nothing here is saved in the browser.
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api, ApiError, type PrivateInvoice } from "@/lib/api";
import { useWallet } from "@/lib/wallet";
import { asSentence, shortHash, unitsToDecimal, USDC_MAINNET } from "@/lib/format";
import { isoDay, todayIso } from "@/lib/invoice";
import { CircleCheck } from "@/components/icons";
import { CancelInvoice } from "@/components/app/CancelInvoice";
import { PrivateReceipt } from "@/components/app/PrivateReceipt";
import { ResolvePayment } from "@/components/app/ResolvePayment";
import { ReceiptLinks, ShareReceipt } from "@/components/app/ShareReceipt";
import { Button, Card, Chip, CopyChip, FloatInput, FormField, Notice, Row, Sheet, Shimmer, TextInput, type Tone } from "@/components/app/ui";

/** The id goes after "#", which browsers keep to themselves, so it reaches no server log and no link preview. */
const linkTo = (id: string) => `${location.origin}/private-invoice#${id}`;
const usdc = (i: PrivateInvoice) => `${unitsToDecimal(i.terms.amount, USDC_MAINNET)} USDC`;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });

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

/** Everything the merchant signed. The same for both sides. */
export function PrivateInvoiceDetails({ invoice: i }: { invoice: PrivateInvoice }) {
  const { terms: t } = i;
  return (
    <div>
      <Row label="Status"><StateChip invoice={i} /></Row>
      <Row label="For">{t.description}</Row>
      <Row label="Amount">{usdc(i)}</Row>
      <Row label="From"><span className="break-all">{t.merchant}</span></Row>
      <Row label="Only for"><span className="break-all font-mono text-[13px]">{t.payer}</span></Row>
      {t.dueDate && <Row label="Due">{day(`${t.dueDate}T12:00:00`)}</Row>}
      <Row label="Payable until">{day(t.expires)}</Row>
    </div>
  );
}

/** Who can see it. Shown to both sides, before anyone relies on it. */
export const PrivacyNote = () => (
  <Notice title="Who can see this">
    You, the other person and Notara's server, which has to check the payment. When it's paid, NEAR Intents sees who pays whom and how much, but not what it's for. It isn't end-to-end encrypted. It's never listed publicly. The business can show a short receipt of a paid invoice to someone it names, such as its accountant. That never includes the client's wallet or the transaction. Notara deletes it 30 days after it expires, or a year after it's paid or the business closes it.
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
    <Card className="mt-5 max-w-[560px]">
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

/** `tests` goes up when the wallet test passes, so the list and the steps load again. */
export function PrivateInvoices({ account, tests, onSignedOut }: { account: string; tests?: number; onSignedOut: () => void }) {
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
  const [error, setError] = useState<string | null>(null);
  /** What "Check payments" found, for as long as that list is the one on the screen. */
  const [checked, setChecked] = useState<{ list: PrivateInvoice[]; says: string } | null>(null);

  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      if (e instanceof ApiError && e.code === "signed_out") return onSignedOut();
      setError(asSentence(String(e?.message ?? e)));
    }
  }, [onSignedOut]);
  const load = useCallback(async () => {
    const r = await api.privateInvoices(account);
    setTested(r.tested);
    setList(r.invoices);
    return r.invoices;
  }, [account]);
  useEffect(() => void run(load), [run, load, tests]);
  const close = useCallback(() => {
    setOpen(null);
    setSharing(false);
  }, []);
  /** Reading the list makes the server look at payments in progress. */
  const check = async () => {
    setBusy(true);
    setChecked(null);
    await run(async () => {
      const now = await load();
      const at = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      // Not "no payment": the server shows what it saved last when NEAR Intents doesn't answer.
      setChecked({ list: now, says: JSON.stringify(now) === JSON.stringify(list) ? `Checked at ${at}: nothing new to show yet. A payment can take a few minutes to appear.` : `Checked at ${at}: the list is updated.` });
    });
    setBusy(false);
  };

  const set = (k: keyof typeof BLANK) => (e: { target: EventTarget }) => {
    const { value } = e.target as HTMLInputElement; // read now: React may run the update later
    setForm((f) => ({ ...f, [k]: value }));
  };
  const create = async (e: FormEvent) => {
    e.preventDefault();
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
      await load();
    });
    setBusy(false);
  };

  return (
    <>
      {list && <Setup tested={tested} sent={list.length > 0} />}
      <Card className="mt-5 flex max-w-[560px] flex-col gap-4">
        <div>
          <h2 className="text-[17px] font-bold tracking-[-0.02em]">New private invoice</h2>
          <p className="mt-1 text-[14px] leading-relaxed text-muted">Only the wallet you name can open it. Do the withdrawal test on this page first, or your client can't get a price. Their page says whether paying is open.</p>
        </div>
        {made ? (
          <>
            <Notice tone="success" title="Your private invoice is ready">The link shows nothing until your client signs in with the wallet you named.</Notice>
            <div className="break-all rounded-xl border border-border bg-surface-secondary px-4 py-3 font-mono text-[13px]">{linkTo(made)}</div>
            <div className="flex flex-wrap gap-2">
              <CopyChip text={linkTo(made)} label="Copy link" />
              <a href={linkTo(made)} target="_blank" rel="noopener noreferrer" className="inline-flex h-9 items-center rounded-full border border-border px-3.5 text-[13px] font-semibold hover:bg-default">See what a stranger sees</a>
              <Button size="sm" variant="secondary" onClick={() => setMade(null)}>Make another</Button>
            </div>
          </>
        ) : (
          <form onSubmit={create} className="flex flex-col gap-3">
            <FloatInput label="Client's BNB Smart Chain wallet (0x…)" value={form.payer} onChange={set("payer")} disabled={busy} autoComplete="off" spellCheck={false} required />
            <FloatInput label="Amount in USDC" note="200 USDC at most." value={form.amount} onChange={set("amount")} disabled={busy} inputMode="decimal" autoComplete="off" required />
            <FloatInput label="What is this for?" value={form.description} onChange={set("description")} disabled={busy} maxLength={200} autoComplete="off" required />
            <FormField label={<>Due date <span className="font-normal text-muted">(optional)</span></>} note="It can be paid for 30 days after this day, or after today if you leave it empty.">
              <TextInput type="date" value={form.dueDate} onChange={set("dueDate")} disabled={busy} min={todayIso()} max={isoDay(new Date(Date.now() + 365 * 86_400_000))} className="max-w-[220px]" />
            </FormField>
            <PrivacyNote />
            <Button type="submit" busy={busy} className="self-start">{busy ? "Waiting for your wallet…" : "Sign and create"}</Button>
          </form>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </Card>

      <Card className="mt-5 max-w-[560px]">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-[17px] font-bold tracking-[-0.02em]">Your private invoices</h2>
          {!!list?.length && <Button size="sm" variant="secondary" busy={busy} onClick={check}>Check payments</Button>}
        </div>
        <p role="status" className="text-[13px] leading-relaxed text-muted">{checked?.list === list && checked?.says}</p>
        {!list ? (
          error ? <Button size="sm" variant="secondary" className="mt-3" onClick={() => run(load)}>Try again</Button> : <Shimmer className="mt-3 h-11 w-full rounded-xl" />
        ) : list.length === 0 ? (
          <p className="mt-1 text-[14px] text-muted">None yet.</p>
        ) : (
          <ul className="mt-2">
            {list.map((i) => (
              <li key={i.id} className="border-b border-border/70 last:border-0">
                <button type="button" onClick={() => setOpen(i)} className="flex w-full items-center justify-between gap-4 rounded-lg px-1 py-3 text-left text-[14px] hover:bg-default">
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

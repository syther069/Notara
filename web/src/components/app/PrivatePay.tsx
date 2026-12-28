// Paying a private invoice, on the client's page. This file only shows things: the server's rules make the payment, and
// lib/privatePay decides whether it may go to the wallet.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type PrivateInvoice, type PrivatePayment, type PrivatePrice } from "@/lib/api";
import { asSentence } from "@/lib/format";
import { fromUnits } from "@/lib/invoice";
import { MaybeSent, payPrivate, walletFunds } from "@/lib/privatePay";
import { PaymentSteps } from "@/components/app/PaymentSteps";
import { Button, Card, Notice, Row, Shimmer } from "@/components/app/ui";

/** Every digit, because this is what the wallet will show too. */
const usdt = (units: string | bigint) => `${fromUnits(BigInt(units), 18)} USDT`;
const usdc = (units: string) => `${fromUnits(BigInt(units), 6)} USDC`;
const link = "font-semibold text-foreground underline underline-offset-4";

const Warnings = ({ list }: { list: string[] }) =>
  list.length > 0 && (
    <Notice tone="warning" title="Before you pay">
      <ul className="flex list-disc flex-col gap-1 pl-4">{list.map((w) => <li key={w}>{w}</li>)}</ul>
    </Notice>
  );

const Notes = ({ list = [] }: { list?: string[] }) => list.map((n) => <p key={n} className="text-[13px] leading-relaxed text-muted">{n}</p>);

/** An unpaid payment ends 20 minutes after the last moment to pay. One minute more, so the answer is ready. */
const ENDS_MS = 21 * 60_000;
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const ENDED = {
  unpaid: ["Your last try wasn't paid", "Its time ran out and no money arrived. You can start again and get a new price."],
  refunded: ["Your last payment was returned", "NEAR Intents says it sent the money back to your wallet. Check that it arrived, then you can pay again."],
  failed: ["Your last payment didn't go through", "NEAR Intents says it failed. Check your wallet first. If your money isn't back, don't pay again and contact the business."],
  cleared: ["The business ended your last payment", "It says the money never arrived or went back. Check your wallet first. If you sent it and it isn't back, don't pay again and contact the business."],
} as const;

export function PrivatePay({ invoice, onChanged, onSignedOut }: { invoice: PrivateInvoice; onChanged: () => Promise<void>; onSignedOut: () => void }) {
  const { id, state, earlier, closed, needsMerchant, terms: { payer, amount } } = invoice;
  /** How many ended payments this client was told about. Another payment starts only after they say so. */
  const [agreed, setAgreed] = useState(0);
  const ended = state === "unpaid" && !!earlier && earlier.count !== agreed;
  const [price, setPrice] = useState<PrivatePrice | null>(null);
  const [pay, setPay] = useState<PrivatePayment | null>(null);
  /** It was opened earlier, so it may be paid already. */
  const [resumed, setResumed] = useState(false);
  const [funds, setFunds] = useState<Awaited<ReturnType<typeof walletFunds>> | null>(null);
  const [sent, setSent] = useState<{ hash?: string } | null>(null);
  const [late, setLate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; code?: string } | null>(null);

  // A ref, because a second click can come before the button is drawn as busy.
  const running = useRef(false);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      if (e instanceof MaybeSent) setSent({});
      else if (e instanceof ApiError && e.code === "signed_out") onSignedOut();
      else {
        setError({ message: asSentence(String(e?.message ?? e)), code: e?.code });
        if (e?.code === "already_open" || e?.code === "ended" || e?.code === "cancelled") await onChanged();
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [onChanged, onSignedOut]);

  const open = useCallback(async () => {
    const { resumed, ...payment } = await api.clientPay(payer, id, agreed);
    return { resumed, payment };
  }, [payer, id, agreed]);
  const start = useCallback(() => run(async () => {
    const { resumed, payment } = await open();
    setResumed(resumed);
    setPay(payment);
    await onChanged();
  }), [run, open, onChanged]);
  const load = useCallback(() => (state === "unpaid" ? run(async () => setPrice(await api.clientPrice(payer, id))) : start()), [run, start, state, payer, id]);

  // Once per opened page. Each request counts towards a limit, so never on a timer.
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || ended || needsMerchant || (state !== "unpaid" && state !== "awaiting")) return;
    asked.current = true;
    void load();
  }, [load, state, ended, needsMerchant]);

  useEffect(() => {
    if (!pay) return;
    const over = Date.parse(pay.payBy) - Date.now();
    const timers = [setTimeout(() => setLate(true), over), setTimeout(() => void onChanged(), over + ENDS_MS)];
    return () => timers.forEach(clearTimeout);
  }, [pay, onChanged]);

  // Once money may be on its way, look again by itself for ten minutes. The server asks NEAR Intents each time.
  const moving = !ended && !needsMerchant && !closed && state !== "settled" && state !== "cancelled" && (!!sent || (state !== "unpaid" && state !== "awaiting"));
  useEffect(() => {
    if (!moving) return;
    let left = 40;
    const timer = setInterval(() => (left-- > 0 ? void onChanged() : clearInterval(timer)), 15_000);
    return () => clearInterval(timer);
  }, [moving, onChanged]);

  if (state === "settled") return <Notice tone="success" title="This invoice is paid">{usdc(amount)} arrived in the business's private balance. There's nothing left to do.</Notice>;
  if (state === "cancelled") return <Notice title="The business cancelled this invoice">There's nothing to pay, so don't send money for it. If you still expect an invoice, ask the business for a new link.</Notice>;
  if (closed) return <Notice title="The business closed this invoice">It says your payment arrived, so don't send another one. Notara couldn't confirm the payment itself, so there's no receipt here. Keep your wallet's record of it.</Notice>;
  if (needsMerchant) return <Notice tone="danger" title="This payment needs a person to look at it">{state === "review" ? "Something about it doesn't match the invoice, so Notara won't call it paid." : "Notara couldn't find out in time what became of it."} Don't send another one. Contact the business and keep your wallet's record of the payment.</Notice>;
  if (ended) {
    const [title, body] = ENDED[earlier.last];
    const doubt = earlier.last === "failed" || earlier.last === "cleared";
    const again = () => {
      asked.current = false;
      setAgreed(earlier.count);
      setPrice(null);
      setPay(null);
      setResumed(false);
      setFunds(null);
      setSent(null);
      setLate(false);
      setError(null);
    };
    return <Notice tone={doubt ? "danger" : "warning"} title={title} action={<Button size="sm" variant="secondary" onClick={again}>{doubt ? "I have my money, pay again" : "Pay again"}</Button>}>{body}</Notice>;
  }
  const seen = state !== "unpaid" && state !== "awaiting";
  if (sent?.hash) {
    return (
      <Card className="flex flex-col gap-5 shadow-none sm:!p-7">
      <PaymentSteps done={seen ? 2 : 1} />
      <Notice tone="success" title="Your wallet sent the payment">
        Don't send it again. This page checks every few seconds and shows "Paid" once the payment is confirmed. That can take a few minutes. You can also close it and come back.{" "}
        <a href={`https://bscscan.com/tx/${sent.hash}`} target="_blank" rel="noopener noreferrer" className={link}>See it on BscScan</a>
      </Notice>
      </Card>
    );
  }
  if (sent) return <Notice tone="danger" title="Check your wallet first">Your wallet didn't say whether it sent the payment. Look at its activity. If the payment is there, don't send it again. If it isn't, reload this page.</Notice>;
  if (seen) return <Card className="flex flex-col gap-5 shadow-none sm:!p-7"><PaymentSteps done={2} /><Notice tone="warning" title="A payment was already started">Don't send another one. This page checks every few seconds and shows "Paid" once the payment is confirmed. If that takes more than an hour, contact the business.</Notice></Card>;

  const problem = error && (error.code === "paused"
    ? <Notice tone="warning" title="Paying isn't available right now">You can read this invoice, but don't send money for it to any address.</Notice>
    : <Notice tone="danger">{error.message}</Notice>);

  if (!pay && !price) {
    if (!error) return <Shimmer className="h-40 w-full rounded-2xl" />;
    return <>{problem}{error.code !== "paused" && <Button variant="secondary" busy={busy} onClick={load} className="self-start">Try again</Button>}</>;
  }

  if (!pay) {
    return (
      <Card className="flex flex-col gap-4 shadow-none sm:!p-7">
        <h2 className="text-[18px] font-bold tracking-[-0.015em]">Pay this invoice</h2>
        <div>
          <Row label="You send about">{usdt(price!.amountIn)}</Row>
          <Row label="They receive exactly">{usdc(price!.amountOut)}</Row>
        </div>
        <Warnings list={price!.warnings} />
        <Notes list={price!.notes} />
        <p className="text-[14px] leading-relaxed text-muted">Next you get a one-time payment address. It works for about 25 minutes. If you don't pay in that time, you can start again about 20 minutes later.</p>
        {problem}
        <Button busy={busy} onClick={start} className="self-start">{busy ? "Getting the address…" : "Get the payment address"}</Button>
      </Card>
    );
  }

  const until = clock(Date.parse(pay.payBy));
  if (late) return <Notice tone="warning" title="The time to pay is over">Don't confirm this payment in your wallet any more. If you didn't pay, you can start again here after {clock(Date.parse(pay.payBy) + ENDS_MS)}. Notara first makes sure that no money is on its way.</Notice>;
  if (resumed) {
    return (
      <Notice tone="warning" title="You already started this payment" action={<Button size="sm" variant="secondary" onClick={() => setResumed(false)}>I haven't sent it</Button>}>
        NEAR Intents hasn't seen it yet, but a new payment can take a few minutes to show. Look at your wallet's activity first. If it already sent this payment, don't send it again.
      </Notice>
    );
  }
  const ready = funds?.enoughUsdt && funds.enoughBnb;
  return (
    <Card className="flex flex-col gap-4 shadow-none sm:!p-7">
      <h2 className="text-[18px] font-bold tracking-[-0.015em]">Check the payment</h2>
      <div>
        <p className="text-[13px] font-semibold text-muted">You send</p>
        <p className="tnum break-all text-[26px] font-extrabold leading-tight tracking-[-0.03em]">{usdt(pay.amountIn)}</p>
        <p className="mt-3 text-[13px] font-semibold text-muted">They receive exactly</p>
        <p className="tnum break-all text-[26px] font-extrabold leading-tight tracking-[-0.03em]">{usdc(pay.amountOut)}</p>
      </div>
      <div>
        <Row label="Network">BNB Smart Chain</Row>
        <Row label="One-time address"><span className="break-all font-mono text-[13px]">{pay.depositAddress}</span></Row>
        <Row label="Pay before">{until}</Row>
      </div>
      <details className="rounded-xl border border-border px-4 py-3 text-[14px]">
        <summary className="cursor-pointer font-semibold">Fees, refund and other details</summary>
        <div className="mt-2">
        <Row label="Smallest amount that works">{usdt(pay.minAmountIn)}</Row>
        {pay.amountIn !== pay.minAmountIn && <Row label="Extra for price changes">{usdt(BigInt(pay.amountIn) - BigInt(pay.minAmountIn))}, and what isn't used may come back</Row>}
        <Row label="If it fails">Refunded to your wallet{pay.refundFee === null ? "" : `, minus ${usdt(pay.refundFee)}`}</Row>
        {funds && <Row label="Network fee">{funds.fee === null ? "Your wallet will show it" : `About ${fromUnits(BigInt(funds.fee), 18)} BNB`}</Row>}
        {funds && <Row label="In your wallet">{usdt(funds.usdt)}</Row>}
        </div>
      </details>
      <Warnings list={pay.warnings} />
      <Notes list={pay.notes} />
      <Notice title="What others can see">
        Your payment is public on BNB Smart Chain: your wallet, the amount, the time and the one-time address. NEAR Intents carries it out and sees you, the business and the amount. This isn't anonymous. Someone who compares amounts and times may still connect you.
      </Notice>
      {funds && !funds.enoughUsdt && <Notice tone="danger">Your wallet doesn't have enough USDT for this payment.</Notice>}
      {funds && !funds.enoughBnb && <Notice tone="danger">Your wallet needs a little more BNB to pay the network fee.</Notice>}
      {problem}
      {ready ? (
        <>
          <p className="text-[14px] leading-relaxed text-muted">Pay only with this button, from this wallet. If your wallet shows another address or amount, reject it. Confirm before {until}.</p>
          <Button busy={busy} onClick={() => run(async () => setSent({ hash: await payPrivate(pay, payer, async () => (await open()).payment) }))} className="self-start">{busy ? "Waiting for your wallet…" : "Pay with my wallet"}</Button>
        </>
      ) : (
        <Button busy={busy} onClick={() => run(async () => setFunds(await walletFunds(pay, payer)))} className="self-start">{busy ? "Checking…" : funds ? "Check again" : "Check my wallet"}</Button>
      )}
    </Card>
  );
}

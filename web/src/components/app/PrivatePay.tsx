// Paying a private invoice, on the client's page. This file only shows things: the server's rules make the payment, and
// lib/privatePay decides whether it may go to the wallet.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, type PrivateInvoice, type PrivatePayment, type PrivatePrice } from "@/lib/api";
import { asSentence } from "@/lib/format";
import { fromUnits } from "@/lib/invoice";
import { MaybeSent, payPrivate, walletFunds } from "@/lib/privatePay";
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

export function PrivatePay({ invoice, onChanged, onSignedOut }: { invoice: PrivateInvoice; onChanged: () => Promise<void>; onSignedOut: () => void }) {
  const { id, state, terms: { payer, amount } } = invoice;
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
        if (e?.code === "already_open") await onChanged();
      }
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [onChanged, onSignedOut]);

  const open = useCallback(async () => {
    const { resumed, ...payment } = await api.clientPay(payer, id);
    return { resumed, payment };
  }, [payer, id]);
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
    if (asked.current || (state !== "unpaid" && state !== "awaiting")) return;
    asked.current = true;
    void load();
  }, [load, state]);

  useEffect(() => {
    if (!pay) return;
    const timer = setTimeout(() => setLate(true), Date.parse(pay.payBy) - Date.now());
    return () => clearTimeout(timer);
  }, [pay]);

  // Once money may be on its way, look again by itself for ten minutes. The server asks NEAR Intents each time.
  const moving = state !== "settled" && state !== "review" && (!!sent || (state !== "unpaid" && state !== "awaiting"));
  useEffect(() => {
    if (!moving) return;
    let left = 40;
    const timer = setInterval(() => (left-- > 0 ? void onChanged() : clearInterval(timer)), 15_000);
    return () => clearInterval(timer);
  }, [moving, onChanged]);

  if (state === "settled") return <Notice tone="success" title="This invoice is paid">{usdc(amount)} arrived in the business's private balance. There's nothing left to do.</Notice>;
  if (state === "review") return <Notice tone="danger" title="This payment needs a person to look at it">Something about it doesn't match the invoice, so Notara won't call it paid. Don't send another one. Contact the business and keep your wallet's record of the payment.</Notice>;
  if (sent?.hash) {
    return (
      <Notice tone="success" title="Your wallet sent the payment">
        Don't send it again. This page checks every few seconds and shows "Paid" once the payment is confirmed. That can take a few minutes. You can also close it and come back.{" "}
        <a href={`https://bscscan.com/tx/${sent.hash}`} target="_blank" rel="noopener noreferrer" className={link}>See it on BscScan</a>
      </Notice>
    );
  }
  if (sent) return <Notice tone="danger" title="Check your wallet first">Your wallet didn't say whether it sent the payment. Look at its activity. If the payment is there, don't send it again. If it isn't, reload this page.</Notice>;
  if (state !== "unpaid" && state !== "awaiting") return <Notice tone="warning" title="A payment was already started">Don't send another one. This page checks every few seconds and shows "Paid" once the payment is confirmed. If that takes more than an hour, contact the business.</Notice>;

  const problem = error && (error.code === "paused"
    ? <Notice tone="warning" title="Paying isn't available right now">You can read this invoice, but don't send money for it to any address.</Notice>
    : <Notice tone="danger">{error.message}</Notice>);

  if (!pay && !price) {
    if (!error) return <Shimmer className="h-40 w-full rounded-2xl" />;
    return <>{problem}{error.code !== "paused" && <Button variant="secondary" busy={busy} onClick={load} className="self-start">Try again</Button>}</>;
  }

  if (!pay) {
    return (
      <Card className="flex flex-col gap-4">
        <h2 className="text-[17px] font-bold tracking-[-0.02em]">Pay this invoice</h2>
        <div>
          <Row label="You send about">{usdt(price!.amountIn)}</Row>
          <Row label="They receive exactly">{usdc(price!.amountOut)}</Row>
        </div>
        <Warnings list={price!.warnings} />
        <p className="text-[14px] leading-relaxed text-muted">Next you get a one-time payment address. It works for about 25 minutes. If you don't pay in that time, you'll need a new invoice, so continue only when you're ready.</p>
        {problem}
        <Button busy={busy} onClick={start} className="self-start">{busy ? "Getting the address…" : "Get the payment address"}</Button>
      </Card>
    );
  }

  const until = new Date(pay.payBy).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (late) return <Notice tone="warning" title="The time to pay is over">Don't confirm this payment in your wallet any more. If you didn't pay, ask for a new invoice.</Notice>;
  if (resumed) {
    return (
      <Notice tone="warning" title="You already started this payment" action={<Button size="sm" variant="secondary" onClick={() => setResumed(false)}>I haven't sent it</Button>}>
        NEAR Intents hasn't seen it yet, but a new payment can take a few minutes to show. Look at your wallet's activity first. If it already sent this payment, don't send it again.
      </Notice>
    );
  }
  const ready = funds?.enoughUsdt && funds.enoughBnb;
  return (
    <Card className="flex flex-col gap-4">
      <h2 className="text-[17px] font-bold tracking-[-0.02em]">Check the payment</h2>
      <div>
        <Row label="You send">{usdt(pay.amountIn)}</Row>
        <Row label="They receive exactly">{usdc(pay.amountOut)}</Row>
        <Row label="Smallest amount that works">{usdt(pay.minAmountIn)}</Row>
        {pay.amountIn !== pay.minAmountIn && <Row label="Extra for price changes">{usdt(BigInt(pay.amountIn) - BigInt(pay.minAmountIn))}, and what isn't used may come back</Row>}
        <Row label="If it fails">Refunded to your wallet{pay.refundFee === null ? "" : `, minus ${usdt(pay.refundFee)}`}</Row>
        <Row label="Network">BNB Smart Chain</Row>
        <Row label="One-time address"><span className="break-all font-mono text-[13px]">{pay.depositAddress}</span></Row>
        <Row label="Pay before">{until}</Row>
        {funds && <Row label="Network fee">{funds.fee === null ? "Your wallet will show it" : `About ${fromUnits(BigInt(funds.fee), 18)} BNB`}</Row>}
        {funds && <Row label="In your wallet">{usdt(funds.usdt)}</Row>}
      </div>
      <Warnings list={pay.warnings} />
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

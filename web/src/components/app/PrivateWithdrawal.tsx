// Withdrawing private USDC to BNB Smart Chain. The rehearsal shows real dry-run terms and an optional signing test with a
// payload that can't pay anyone. Where the server allows real withdrawals, the same form can start one.
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, type WithdrawalPreview } from "@/lib/api";
import { friendlyWalletError, useWallet, WalletTimeoutError } from "@/lib/wallet";
import { asSentence, unitsToDecimal, USDC_MAINNET } from "@/lib/format";
import { MaybeSent, signAndSend, startWithdrawal, withdrawals, type RealWithdrawal } from "@/lib/privateWithdraw";
import { assertHarmless } from "@/lib/signing";
import { WithdrawalStatus, WithdrawalTerms } from "@/components/app/RealWithdrawal";
import { Button, Card, FloatInput, Notice, Row, Shimmer } from "@/components/app/ui";

/** BSC USDT has 18 decimals. Cut (never rounded up) to 6 for reading. */
const usdt = (units: string) => {
  const s = units.padStart(19, "0");
  const frac = s.slice(-18).slice(0, 6).replace(/0+$/, "");
  return `${s.slice(0, -18)}${frac ? `.${frac}` : ""} USDT`;
};

/** `onEnded` is called when a withdrawal on this page is paid out. */
export function PrivateWithdrawal({ account, onTested, onEnded }: { account: string; onTested?: () => void; onEnded?: () => void }) {
  const { signPrivate } = useWallet();
  const [destination, setDestination] = useState("");
  const [amount, setAmount] = useState("");
  const [preview, setPreview] = useState<WithdrawalPreview | null>(null);
  const [signed, setSigned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Whether real withdrawals are on, and the newest one. Unknown until the server has said. */
  const [now, setNow] = useState<{ real: boolean; withdrawal: RealWithdrawal | null } | null>(null);
  const [signing, setSigning] = useState<string | null>(null);

  const load = useCallback(async () => setNow(await withdrawals.current(account)), [account]);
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
      setError(asSentence(String(e?.message ?? e)));
    } finally {
      running.current = false;
      setBusy(false);
      setSigning(null);
    }
  }, []);
  useEffect(() => void run(load), [run, load]);

  const w = now?.withdrawal;
  const isOut = w?.state === "sending" || w?.state === "moving";
  // Looks again by itself for half an hour. By then the server knows whether it can still happen.
  useEffect(() => {
    if (!isOut) return;
    let left = 120;
    const timer = setInterval(() => (left-- > 0 ? void load().catch(() => {}) : clearInterval(timer)), 15_000);
    return () => clearInterval(timer);
  }, [isOut, load]);
  const paidOut = w?.state === "done" && w.id;
  useEffect(() => void (paidOut && onEnded?.()), [paidOut, onEnded]);
  const signBy = w?.state === "ready" ? w.terms?.signBy : undefined;
  useEffect(() => {
    if (!signBy) return;
    const timer = setTimeout(() => void run(load), Math.max(0, signBy - Date.now()) + 1000);
    return () => clearTimeout(timer);
  }, [signBy, run, load]);

  const show = (withdrawal: RealWithdrawal) => setNow((n) => n && { ...n, withdrawal });
  /** After any trouble the server says where the withdrawal stands. Until it has, nothing can be signed. */
  const real = (fn: () => Promise<RealWithdrawal>) =>
    run(async () => {
      try {
        show(await fn());
      } catch (e: any) {
        await load().catch(() => {
          setNow(null);
          throw new Error(e instanceof MaybeSent ? "Notara didn't answer, so your withdrawal may have been sent. Don't start another one anywhere. Check again in a minute" : "Notara couldn't be reached. Check again in a minute");
        });
        if (!(e instanceof MaybeSent)) throw e;
      }
    });
  const start = () =>
    real(async () => {
      setPreview(null);
      const got = await startWithdrawal(account, { destination, amount });
      setDestination("");
      setAmount("");
      return got;
    });
  const sign = (terms: RealWithdrawal) =>
    real(() =>
      signAndSend(account, terms, {
        onText: setSigning,
        sign: (request) => signPrivate(request).catch((e) => {
          if (e instanceof ApiError || e instanceof WalletTimeoutError) throw e;
          throw new Error(friendlyWalletError(String(e?.message ?? e), "mainnet") ?? "You closed the wallet request. Nothing was signed or sent");
        }),
      }));
  const edit = (set: (v: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value.trim());
    setPreview(null); // terms never outlive the details they were quoted for
    setSigned(false);
    setError(null);
  };
  const review = (e: FormEvent) => {
    e.preventDefault();
    void run(async () => {
      setSigned(false);
      setPreview(null);
      setPreview(await api.privateWithdrawal({ account, destination, amount }));
    });
  };
  const test = (p: WithdrawalPreview) =>
    run(async () => {
      const s = await signPrivate(async (signer) => {
        if (signer !== account) throw new Error(`Your wallet is now on ${signer}, not ${account}. Nothing was signed`);
        assertHarmless("withdrawal-test", account, p.request);
        return p.request;
      });
      await api.privateWithdrawalTest({ account, publicKey: s.publicKey, signature: s.signature });
      onTested?.();
      setSigned(true);
    });

  const t = preview?.shown;
  const title = <h2 className="text-[17px] font-bold tracking-[-0.02em]">Withdraw to BNB Smart Chain</h2>;
  const problem = error && <Notice tone="danger">{error}</Notice>;
  // One may be on its way, so nothing else is offered or claimed until the server has said.
  if (!now) {
    return (
      <Card className="mt-5 flex max-w-[560px] flex-col gap-4">
        {title}
        {problem}
        {busy ? <Shimmer className="h-24 w-full rounded-xl" /> : <Button variant="secondary" onClick={() => run(load)} className="self-start">Check again</Button>}
      </Card>
    );
  }
  // One at a time. While one is open, only that one is on screen.
  if (w && (w.state === "ready" || isOut)) {
    return (
      <Card className="mt-5 flex max-w-[560px] flex-col gap-4">
        {title}
        {isOut ? <WithdrawalStatus w={w} /> : <WithdrawalTerms key={w.id} w={w} busy={busy} signing={signing && <SignText text={signing} />} onSign={() => sign(w)} onCancel={() => real(() => withdrawals.cancel(account, w.id))} />}
        {problem}
      </Card>
    );
  }
  return (
    <Card className="mt-5 flex max-w-[560px] flex-col gap-4">
      <div>
        {title}
        <p className="mt-1 text-[14px] leading-relaxed text-muted">{now.real ? "You get exact terms first. No money moves until you agree to them and your wallet signs." : "This is a rehearsal. The terms are real, but no money can move from this page yet."}</p>
      </div>
      {w && <WithdrawalStatus w={w} />}
      <form onSubmit={review} className="flex flex-col gap-3">
        <FloatInput label="Your BSC address (0x…)" value={destination} onChange={edit(setDestination)} disabled={busy} autoComplete="off" spellCheck={false} required />
        <FloatInput label="Amount in USDC" value={amount} onChange={edit(setAmount)} disabled={busy} inputMode="decimal" autoComplete="off" required />
        {!t && !now.real && <Button type="submit" busy={busy} className="self-start">{busy ? "Getting terms…" : "Review withdrawal"}</Button>}
        {now.real && (
          <div className="flex flex-wrap gap-2">
            <Button busy={busy} disabled={!destination || !amount} onClick={start}>{busy ? "Getting terms…" : "Get real terms"}</Button>
            {!t && <Button type="submit" variant="secondary" disabled={busy}>Practise, send nothing</Button>}
          </div>
        )}
      </form>
      {preview && t && (
        <>
          <div>
            <Row label="From">{t.account}, private balance</Row>
            <Row label="To"><span className="break-all font-mono text-[13px]">{t.destination}</span></Row>
            <Row label="You send">{unitsToDecimal(t.amount, USDC_MAINNET)} USDC</Row>
            <Row label="You should receive">{usdt(t.expectedOut)}</Row>
            <Row label="You receive at least">{usdt(t.minOut)}</Row>
            <Row label="Withdrawal fee">{t.withdrawFee === null ? "Not given by the provider" : `${usdt(t.withdrawFee)}, already taken off`}</Row>
            <Row label="If it fails">Refunded to your private balance</Row>
            <Row label="Terms end">{new Date(t.deadline).toLocaleTimeString()}</Row>
          </div>
          <Notice tone="warning" title="The payout is public">Anyone can see this address receive USDT on BNB Smart Chain. Withdrawing soon after a payment, or for the same amount, makes the two easy to match.</Notice>
          {!t.enough && <Notice tone="warning">Your private balance is smaller than this amount, so a real withdrawal would be refused.</Notice>}
          {signed ? (
            <Notice tone="success" title="Your wallet can sign withdrawals">The test signature was checked and thrown away. Nothing was sent.</Notice>
          ) : (
            <>
              <p className="text-[14px] leading-relaxed text-muted">
                You can test your wallet now. It signs a transfer for intents.far back to your own account. A real withdrawal names a one-time deposit address instead of your BSC address, so check the address on this page first.
              </p>
              <SignText text={preview.request.message} />
              <Button busy={busy} onClick={() => test(preview)} className="self-start">{busy ? "Waiting…" : "Test signing, send nothing"}</Button>
            </>
          )}
        </>
      )}
      {problem}
    </Card>
  );
}

/** The exact text a wallet is asked to sign. */
export function SignText({ text }: { text: string }) {
  return (
    <div role="status" className="w-full">
      <p className="text-[13px] font-semibold">Your wallet signs exactly this</p>
      <p className="mt-1 whitespace-pre-wrap rounded-xl border border-border bg-surface-secondary px-4 py-3 font-mono text-[13px] [overflow-wrap:anywhere]">{text}</p>
    </div>
  );
}

/** How to reach the money without Notara. Shown before anyone relies on it. */
export function RecoveryNote() {
  return (
    <Card className="mt-5 max-w-[560px] text-[14px] leading-relaxed">
      <h2 className="text-[17px] font-bold tracking-[-0.02em]">If Notara is unavailable</h2>
      <p className="mt-1 text-muted">
        Your private balance belongs to your NEAR account, not to Notara. Sign in at{" "}
        <a href="https://near.com" target="_blank" rel="noopener noreferrer" className="font-semibold text-foreground underline underline-offset-4">near.com</a>{" "}
        with the same wallet and open Confidential to move it. near.com relies on the same NEAR Intents service, so it can't help while that service is down.
      </p>
    </Card>
  );
}

// Withdrawal rehearsal: real dry-run terms, then an optional signing test with a payload that can't pay anyone.
import { useState, type FormEvent } from "react";
import { api, type WithdrawalPreview } from "@/lib/api";
import { useWallet } from "@/lib/wallet";
import { asSentence, unitsToDecimal, USDC_MAINNET } from "@/lib/format";
import { assertHarmless } from "@/lib/signing";
import { Button, Card, FloatInput, Notice, Row } from "@/components/app/ui";

/** BSC USDT has 18 decimals. Cut (never rounded up) to 6 for reading. */
const usdt = (units: string) => {
  const s = units.padStart(19, "0");
  const frac = s.slice(-18).slice(0, 6).replace(/0+$/, "");
  return `${s.slice(0, -18)}${frac ? `.${frac}` : ""} USDT`;
};

export function PrivateWithdrawal({ account }: { account: string }) {
  const { signPrivate } = useWallet();
  const [destination, setDestination] = useState("");
  const [amount, setAmount] = useState("");
  const [preview, setPreview] = useState<WithdrawalPreview | null>(null);
  const [signed, setSigned] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      setError(asSentence(String(e?.message ?? e)));
    } finally {
      setBusy(false);
    }
  };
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
      setSigned(true);
    });

  const t = preview?.shown;
  return (
    <Card className="mt-5 flex max-w-[560px] flex-col gap-4">
      <div>
        <h2 className="text-[17px] font-bold tracking-[-0.02em]">Withdraw to BNB Smart Chain</h2>
        <p className="mt-1 text-[14px] leading-relaxed text-muted">This is a rehearsal. The terms are real, but no money can move from this page yet.</p>
      </div>
      <form onSubmit={review} className="flex flex-col gap-3">
        <FloatInput label="Your BSC address (0x…)" value={destination} onChange={edit(setDestination)} disabled={busy} autoComplete="off" spellCheck={false} required />
        <FloatInput label="Amount in USDC" value={amount} onChange={edit(setAmount)} disabled={busy} inputMode="decimal" autoComplete="off" required />
        {!t && <Button type="submit" busy={busy} className="self-start">{busy ? "Getting terms…" : "Review withdrawal"}</Button>}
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
      {error && <Notice tone="danger">{error}</Notice>}
    </Card>
  );
}

/** The exact text a wallet is asked to sign. */
export function SignText({ text }: { text: string }) {
  return (
    <div role="status" className="w-full">
      <p className="text-[13px] font-semibold">Your wallet signs exactly this</p>
      <p className="mt-1 break-all rounded-xl border border-border bg-surface-secondary px-4 py-3 font-mono text-[13px]">{text}</p>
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

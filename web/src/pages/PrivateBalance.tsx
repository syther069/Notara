// A merchant signs in to NEAR Intents to read their own private USDC. Separate from connecting the wallet:
// this asks for its own signature, and registering a key (when needed) asks for its own transaction.
import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError } from "@/lib/api";
import { useWallet } from "@/lib/wallet";
import { asSentence, unitsToDecimal, USDC_MAINNET } from "@/lib/format";
import { assertHarmless } from "@/lib/signing";
import { ConnectPanel, PageHead } from "@/components/shell/AppShell";
import { EarningsProof } from "@/components/app/EarningsProof";
import { FinishedWithdrawals } from "@/components/app/FinishedWithdrawals";
import { PrivateInvoices } from "@/components/app/PrivateInvoices";
import { PrivateWithdrawal, RecoveryNote, SignText } from "@/components/app/PrivateWithdrawal";
import { Button, Card, Notice, Shimmer } from "@/components/app/ui";

type View = { is: "loading" } | { is: "off" } | { is: "out" } | { is: "in"; units: string } | { is: "unregistered"; publicKey: string } | { is: "registered" };

export function PrivateBalancePage() {
  const w = useWallet();
  if (!w.accountId) return <ConnectPanel title="Your private balance" body="Connect the NEAR wallet that receives your private payments." />;
  if (w.network !== "mainnet") return <Notice tone="warning" title="Mainnet only">Private balances live on NEAR mainnet. Disconnect this testnet wallet, then connect a mainnet one.</Notice>;
  // A new account gets a new panel, so one merchant's balance never shows under another's name.
  return <Panel key={w.accountId} account={w.accountId} />;
}

function Panel({ account }: { account: string }) {
  const { signPrivate, call } = useWallet();
  const [view, setView] = useState<View>({ is: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** What the wallet is being asked to sign right now. */
  const [signing, setSigning] = useState<string | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const show = (v: View) => alive.current && setView(v);

  const read = useCallback(async () => {
    try {
      const b = await api.privateBalance(account);
      if (b.account === account) show({ is: "in", units: b.available });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return show({ is: "off" });
      if (e instanceof ApiError && e.code === "signed_out") return show({ is: "out" });
      // An outage doesn't end the session, so a balance already on screen stays, with the error under it.
      if (alive.current) setView((v) => (v.is === "in" ? v : { is: "out" }));
      throw e;
    }
  }, [account]);

  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      if (alive.current) setError(asSentence(String(e?.message ?? e)));
    } finally {
      if (alive.current) {
        setBusy(false);
        setSigning(null);
      }
    }
  }, []);
  useEffect(() => void run(read), [run, read]);

  const signIn = () =>
    run(async () => {
      const signed = await signPrivate(async (signer) => {
        if (signer !== account) throw new Error(`Your wallet is now on ${signer}. Reconnect it, then sign in again`);
        const r = await api.privateChallenge(signer);
        assertHarmless("sign-in", account, r);
        if (alive.current) setSigning(r.message);
        return r;
      });
      try {
        await api.privateOpen({ publicKey: signed.publicKey, signature: signed.signature });
      } catch (e) {
        if (e instanceof ApiError && e.code === "key_not_registered") return show({ is: "unregistered", publicKey: signed.publicKey });
        throw e;
      }
      await read();
    });
  const register = (publicKey: string) =>
    run(async () => {
      // `from` matters: this key added to a different account would control that account's private funds.
      await call("intents.near", "add_public_key", { public_key: publicKey }, 100, { network: "mainnet", deposit: "1", from: account });
      show({ is: "registered" });
    });
  const signedOut = useCallback(() => setView({ is: "out" }), []);
  const [tests, setTests] = useState(0);
  const tested = useCallback(() => setTests((n) => n + 1), []);
  const [paidOut, setPaidOut] = useState(0);
  const ended = useCallback(() => setPaidOut((n) => n + 1), []);
  const signOut = () => run(() => api.privateEnd().then(() => show({ is: "out" })));

  return (
    <>
      <PageHead title="Private payments" sub="Your private USDC on NEAR Intents, and the invoices only one client can open. Seeing them needs a signature from your wallet." />
      <Card className="flex max-w-[560px] flex-col items-start gap-4">
        <p className="break-all font-mono text-[13px] font-semibold text-muted">{account}</p>
        {view.is === "loading" && <Shimmer className="h-11 w-48 rounded-xl" />}
        {view.is === "off" && <p className="text-[14px] leading-relaxed text-muted">Private balances aren't available on this site yet.</p>}
        {view.is === "in" && (
          <>
            <p className="break-all text-[32px] font-extrabold tracking-[-0.03em]">{unitsToDecimal(view.units, USDC_MAINNET)} USDC</p>
            <p className="text-[14px] leading-relaxed text-muted">This is only the private USDC you hold on NEAR Intents. NEAR and other tokens in your wallet are separate and aren't counted here.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" busy={busy} onClick={() => run(read)}>Refresh</Button>
              <Button size="sm" variant="secondary" disabled={busy} onClick={signOut}>Sign out</Button>
            </div>
          </>
        )}
        {(view.is === "out" || view.is === "registered") && (
          <>
            {view.is === "registered" && <Notice tone="success" title="Key registered">Now sign in with the same wallet.</Notice>}
            <p className="text-[14px] leading-relaxed text-muted">Your wallet will ask you to sign a message for intents.near with an empty list of intents. It proves the account is yours and can't move money. Some wallets don't show the text, so this page checks it first and shows it here.</p>
            {signing && <SignText text={signing} />}
            <Button busy={busy} onClick={signIn}>{busy ? "Waiting…" : "Sign in with wallet"}</Button>
          </>
        )}
        {view.is === "unregistered" && (
          <>
            <Notice tone="warning" title="One more approval is needed">
              NEAR Intents doesn't know this wallet key yet. Registering it is a NEAR mainnet transaction that you approve in your wallet. It costs a small network fee.
            </Notice>
            <p className="text-[14px] leading-relaxed text-muted">Once registered, this key can sign for everything {account} holds on NEAR Intents. If you later remove the key from your NEAR account, remove it from intents.near too.</p>
            <p className="break-all font-mono text-[12.5px] text-muted">{view.publicKey}</p>
            <div className="flex flex-wrap gap-2">
              <Button busy={busy} onClick={() => register(view.publicKey)}>{busy ? "Waiting…" : "Register this key"}</Button>
              <Button variant="secondary" disabled={busy} onClick={() => setView({ is: "out" })}>Not now</Button>
            </div>
          </>
        )}
        {error && <Notice tone="danger">{error}</Notice>}
      </Card>
      {view.is === "in" && <PrivateInvoices account={account} tests={tests} onSignedOut={signedOut} />}
      {view.is === "in" && <div id="withdraw" className="scroll-mt-24"><PrivateWithdrawal account={account} onTested={tested} onEnded={ended} /></div>}
      {view.is === "in" && <FinishedWithdrawals account={account} ended={paidOut} onSignedOut={signedOut} />}
      {view.is === "in" && <EarningsProof account={account} onSignedOut={signedOut} />}
      {view.is !== "off" && view.is !== "loading" && <RecoveryNote />}
    </>
  );
}

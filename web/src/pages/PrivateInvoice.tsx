// The page behind a private invoice's link. It shows nothing about the invoice until the client's own wallet signs in,
// and it forgets everything when that wallet changes. The invoice's id is after "#" in the address.
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router-dom";
import { api, ApiError, type PrivateInvoice } from "@/lib/api";
import { connectedEvmAccount, evmAccount, evmSignText, hasEvmWallet, isPhone, onEvmAccountChange, onEvmWallet, walletApps } from "@/lib/evm";
import { asSentence } from "@/lib/format";
import { ClientStatement } from "@/components/app/ClientStatement";
import { PrivacyNote, PrivateInvoiceSheet, SHEET_TITLE } from "@/components/app/PrivateInvoices";
import { PrivatePay } from "@/components/app/PrivatePay";
import { PrivateReceipt } from "@/components/app/PrivateReceipt";
import { TermsAndSupport } from "@/components/app/TermsAndSupport";
import { useDeployment } from "@/components/Layout";
import { StepBar } from "@/components/ui";
import { Button, buttonClass, Card, CopyChip, Notice, Shimmer } from "@/components/app/ui";

export function PrivateInvoicePage() {
  const id = useLocation().hash.slice(1);
  const { dep } = useDeployment();
  if (!/^cp_[\w-]{43}$/.test(id)) return <Frame><Notice tone="warning" title="This link isn't complete">If a button brought you into your wallet app, go back, press "Copy link" and paste it into the app's browser. Otherwise ask the person who sent it to copy the whole link again.</Notice></Frame>;
  // Said before a wallet is asked for anything. The same for every link, so it tells nothing about this one.
  if (dep && !dep.privatePayments) return <Frame><Notice tone="warning" title="Private invoices are switched off on this site">Nothing can be opened or paid here right now. If you already paid, don't pay again. Keep your wallet's record and ask the person who sent the link.</Notice></Frame>;
  return <Locked key={id} id={id} />;
}

/** The ordinary payment page's width, steps and closing line. `step` is 0 until a wallet has opened the invoice, and null when there are no steps left to take. */
const Frame = ({ step = 0, sheet, children }: { step?: number | null; sheet?: React.ReactNode; children: React.ReactNode }) => (
  <div className="mx-auto flex max-w-[720px] flex-col gap-5">
    {step !== null && <div className="legacy -mb-5"><StepBar steps={["Open it", "Pay", "Done"]} current={step} /></div>}
    {sheet ?? <h1 className={SHEET_TITLE}>Private invoice</h1>}
    {children}
    <p className="text-[13.5px] leading-relaxed text-muted">Carried out by NEAR Intents. We never hold your money. This is a prototype and has not been audited, so use small amounts. <TermsAndSupport /></p>
  </div>
);

/** A phone's normal browser has no wallet in it. The same link works in the browser inside the wallet's app. */
const InWalletApp = () => (
  <div className="flex w-full flex-col gap-3">
    <h2 className="text-[17px] font-bold tracking-[-0.02em]">Open it in your wallet app</h2>
    <div className="flex flex-wrap gap-2">
      {walletApps(location.href).map(([name, link]) => <a key={name} href={link} rel="noreferrer" className={buttonClass()}>Open in {name}</a>)}
    </div>
    <p className="text-[14px] leading-relaxed text-muted">Another wallet, or nothing opened? Copy the link and paste it into the browser inside your wallet's app.</p>
    <CopyChip text={location.href} label="Copy link" className="self-start" />
  </div>
);

function Locked({ id }: { id: string }) {
  /** A wallet app's browser may add its wallet a moment after the page starts. */
  const wallet = useSyncExternalStore(onEvmWallet, hasEvmWallet);
  const [invoice, setInvoice] = useState<PrivateInvoice | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Goes up whenever the page locks. An answer that started before that is thrown away. */
  const turn = useRef(0);
  /** The wallet this page is signed in with, or signing in with. */
  const who = useRef<string | undefined>(undefined);

  const lock = useCallback(async () => {
    turn.current++;
    who.current = undefined;
    setInvoice(null);
    setBusy(false);
    setError(null);
    await api.clientEnd().catch(() => setError("Notara's server didn't confirm the sign-out. Check your connection, then close this tab."));
  }, []);

  /** Reads the invoice again after something changed its state. If that fails, the page keeps what it has. */
  const changed = useCallback(async () => {
    const mine = turn.current;
    const found = await api.clientInvoice(who.current!, id).catch(() => null);
    if (found && mine === turn.current) setInvoice(found);
  }, [id]);

  useEffect(() => {
    // After a reload the wallet may still be signed in. This never opens a wallet window.
    const mine = turn.current;
    connectedEvmAccount()
      .then((address) => {
        if (mine === turn.current) who.current = address;
        return address ? api.clientInvoice(address, id) : null;
      })
      .catch(() => null)
      .then((found) => {
        if (mine !== turn.current) return;
        setInvoice(found);
        setReady(true);
      });
    const stop = onEvmAccountChange((address) => {
      // Wallets also report the first connect, which is this page's own doing.
      if (!who.current || address?.toLowerCase() === who.current.toLowerCase()) return;
      setReady(true);
      void lock();
    });
    return () => {
      turn.current++;
      stop();
    };
  }, [id, lock, wallet]);

  const unlock = async () => {
    const mine = ++turn.current;
    setBusy(true);
    setError(null);
    try {
      const address = await evmAccount();
      if (mine !== turn.current) return;
      who.current = address;
      const { message } = await api.clientChallenge(address, id);
      const signature = await evmSignText(message, address);
      if (mine !== turn.current) return;
      await api.clientOpen(signature);
      // The wallet changed while this sign-in was finishing, so end it too.
      if (mine !== turn.current) return void (await api.clientEnd());
      const found = await api.clientInvoice(address, id);
      if (mine === turn.current) setInvoice(found);
    } catch (e: any) {
      if (mine !== turn.current) return;
      if (e?.code === 4001) setError("You closed the wallet request. Nothing was signed.");
      else if (e instanceof ApiError && e.status === 404) setError("This wallet can't open this link. Switch to the wallet you gave the sender, or ask them to check the link.");
      else setError(asSentence(String(e?.message ?? e)));
    } finally {
      if (mine === turn.current) setBusy(false);
    }
  };

  if (!ready) return <Frame><Shimmer className="h-40 w-full rounded-2xl" /></Frame>;
  return (
    <Frame step={!invoice ? 0 : invoice.state === "cancelled" ? null : invoice.state === "settled" || invoice.closed ? 3 : 1} sheet={invoice && <PrivateInvoiceSheet invoice={invoice} />}>
      {invoice ? (
        <>
          <PrivatePay invoice={invoice} onChanged={changed} onSignedOut={lock} />
          {invoice.state === "settled" && (
            <Card className="shadow-none sm:!p-7">
              <h2 className="mb-4 text-[18px] font-bold tracking-[-0.015em]">Receipt</h2>
              <PrivateReceipt invoice={invoice} onSignedOut={lock} />
            </Card>
          )}
          {invoice.state !== "cancelled" && <ClientStatement invoice={invoice} onSignedOut={lock} />}
          <PrivacyNote />
          <Button variant="secondary" onClick={lock} className="self-start">Lock this page</Button>
        </>
      ) : (
        <Card className="flex flex-col items-start gap-4 shadow-none sm:!p-7">
          <p className="text-[15px] leading-relaxed text-muted">Only the BNB Smart Chain wallet it was made for can open it. You'll sign a short message, which is free and can't move money.</p>
          {wallet ? (
            <Button busy={busy} onClick={unlock}>{busy ? "Waiting for your wallet…" : "Open with my wallet"}</Button>
          ) : isPhone() ? (
            <InWalletApp />
          ) : (
            <Notice tone="warning" title="No BNB wallet found">Open this link in a browser with MetaMask or Rabby, or in your wallet app's own browser.</Notice>
          )}
          {error && <Notice tone="danger">{error}</Notice>}
          <p className="text-[13px] text-muted">Did you send this invoice? You'll find it on your <a href="/private" className="font-semibold text-foreground underline underline-offset-4">private payments page</a>.</p>
        </Card>
      )}
    </Frame>
  );
}

// One real withdrawal: the exact terms, the merchant's go-ahead, and what became of it. This file only shows things. The
// server's rules decide what may be sent, and lib/privateWithdraw what may go to the wallet.
import { useState, type ReactNode } from "react";
import { fromUnits } from "@/lib/invoice";
import type { RealWithdrawal as Withdrawal } from "@/lib/privateWithdraw";
import { CheckboxGroup, CheckboxGroupItem } from "@/components/smoothui/checkbox-group";
import { Button, Notice, Row } from "@/components/app/ui";

/** Every digit, because these are the terms. */
const usdt = (units: string) => `${fromUnits(BigInt(units), 18)} USDT`;
const usdc = (units: string) => `${fromUnits(BigInt(units), 6)} USDC`;
const clock = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-foreground underline underline-offset-4">{children}</a>;
const nearCom = <Out href="https://near.com">near.com</Out>;

/** The terms a merchant agrees to. Nothing is signed before they tick the box and press the button. `signing` shows the text while the wallet has it. */
export function WithdrawalTerms({ w, busy, signing, onSign, onCancel }: { w: Withdrawal; busy: boolean; signing: ReactNode; onSign: () => void; onCancel: () => void }) {
  const [agreed, setAgreed] = useState<string[]>([]);
  const t = w.terms;
  if (!t) return null;
  return (
    <>
      <div>
        <Row label="From">{t.account}, private balance</Row>
        <Row label="To"><span className="break-all font-mono text-[13px]">{t.destination}</span></Row>
        <Row label="Network">BNB Smart Chain</Row>
        <Row label="You send exactly">{usdc(t.amount)}</Row>
        <Row label="You should receive">{usdt(t.expectedOut)}</Row>
        <Row label="You receive at least">{usdt(t.minOut)}</Row>
        <Row label="Withdrawal fee">{t.withdrawFee === null ? "Not given by NEAR Intents" : `${usdt(t.withdrawFee)}, already taken off`}</Row>
        <Row label="If it fails">Back to your private balance{t.refundFee === null ? "" : `, minus ${usdc(t.refundFee)}`}</Row>
        <Row label="One-time address"><span className="break-all font-mono text-[13px]">{t.depositAddress}</span></Row>
        <Row label="Sign before">{clock(t.signBy)}</Row>
      </div>
      <Notice tone="warning" title="The payout is public">
        Anyone can see this address receive USDT on BNB Smart Chain, with the amount and the time. NEAR Intents sees both sides. This isn't anonymous. Taking out the same amount soon after a payment makes the two easy to match, so wait a while or choose another amount.
      </Notice>
      <CheckboxGroup aria-label="Before you sign" value={agreed} onValueChange={setAgreed} disabled={busy}>
        <CheckboxGroupItem value="address">
          <span className="text-[14.5px] font-semibold">This is my address, and I checked it</span>
          <span className="mt-0.5 block text-[13px] font-normal leading-snug text-muted">Money sent to a wrong address can't be brought back.</span>
        </CheckboxGroupItem>
      </CheckboxGroup>
      <p className="text-[14px] leading-relaxed text-muted">Your wallet signs a transfer to the one-time address, not to yours. NEAR Intents pays your address from there. Notara sends your signature once and never repeats it by itself.</p>
      {signing}
      <div className="flex flex-wrap gap-2">
        <Button busy={busy} disabled={!agreed.length} onClick={onSign}>{busy ? "Waiting…" : "Sign and withdraw"}</Button>
        <Button variant="secondary" disabled={busy} onClick={onCancel}>Cancel, send nothing</Button>
      </div>
    </>
  );
}

/** Where a withdrawal stands once it left the terms, in plain words. */
export function WithdrawalStatus({ w }: { w: Withdrawal }) {
  const what = `${usdc(w.amount)} to ${w.destination}`;
  switch (w.state) {
    case "ready":
      return null;
    case "sending":
      return (
        <Notice tone="warning" title="Sent once, waiting for NEAR Intents">
          <span className="break-all">{what}.</span> {w.accepted ? "NEAR Intents took your signature, but hasn't reported any money moving yet." : "NEAR Intents didn't clearly answer, so this may or may not be on its way."} Notara won't send it again. This page looks every few seconds.
          {w.terms && !w.accepted && ` If NEAR Intents says after ${clock(w.terms.knownBy)} that it still hasn't seen the money, it can't happen any more and you can start again.`}
        </Notice>
      );
    case "moving":
      return <Notice tone="warning" title="On its way"><span className="break-all">{what}.</span> NEAR Intents has the money and is paying it out. That can take a few minutes. This page looks every few seconds, and you can close it and come back.</Notice>;
    case "done":
      return (
        <Notice tone="success" title="Paid out">
          NEAR Intents says it sent <span className="break-all">{w.paid ? `${usdt(w.paid.amountOut)} to ${w.destination}` : what}.</span>{" "}
          {w.paid && <><Out href={`https://bscscan.com/tx/${w.paid.tx}`}>Check it on BscScan</Out>. </>}
          Press Refresh above to see your new balance.
        </Notice>
      );
    case "refunded":
      return <Notice tone="warning" title="It came back">NEAR Intents couldn't pay out <span className="break-all">{what}.</span> {w.refunded ? `It says ${usdc(w.refunded)} went back to your private balance.` : "It says the money went back to your private balance."} Press Refresh above and check that before you try again.</Notice>;
    case "failed":
      return <Notice tone="danger" title="NEAR Intents says this failed"><span className="break-all">{what}.</span> Check your private balance here and at {nearCom}, and your address on BNB Smart Chain, before you start another one.</Notice>;
    case "review":
      return <Notice tone="danger" title="Look at this one yourself">Notara can't say how this withdrawal ended: <span className="break-all">{what}.</span> What NEAR Intents reported doesn't fit together or doesn't match the terms, or no clear answer came within a day. Check your address on BNB Smart Chain and your private balance at {nearCom} before you start another one.</Notice>;
    case "cancelled":
      return <Notice title="Cancelled">Nothing was sent.</Notice>;
    case "expired":
      return <Notice title="The time to sign is over">Nothing was sent. Get new terms if you still want to withdraw.</Notice>;
    case "notSent":
      return <Notice tone="warning" title="This one didn't go through"><span className="break-all">{what}.</span> NEAR Intents never reported the money moving, and your signature has run out, so it can't happen any more. Press Refresh above, check your balance, then start again if you like.</Notice>;
  }
}

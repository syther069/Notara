// Where one withdrawal came from, as the person behind the link sees it. Every part says who vouches for it, because a
// signature, a look at the public chain and a business's own word aren't the same. The business's preview is this same
// component, with the same answer from the server.
import type { ReactNode } from "react";
import { fromUnits } from "@/lib/invoice";
import type { SharedOrigin } from "@/lib/privateOrigin";
import { dayUtc, moment, mono, Part } from "@/components/app/PrivateReceipt";
import { SaveReceipt } from "@/components/app/SaveReceipt";
import { Notice, Row } from "@/components/app/ui";

export const usdc = (units: string) => `${fromUnits(BigInt(units), 6)} USDC`;
export const usdt = (units: string) => `${fromUnits(BigInt(units), 18)} USDT`;
export const Tx = ({ hash }: { hash: string }) => <a href={`https://bscscan.com/tx/${hash}`} target="_blank" rel="noopener noreferrer" className={`${mono} underline underline-offset-4`}>{hash}</a>;

/** `simulated` is for made-up transactions, which no explorer knows. */
const Hash = ({ hash, simulated }: { hash: string; simulated?: boolean }) => (simulated ? <span className={mono}>{hash}</span> : <Tx hash={hash} />);

const Exact = ({ label, children }: { label: string; children: ReactNode }) => (
  <div className="mt-3">
    <p className="text-[13px] font-semibold">{label}</p>
    <p className="mt-1 whitespace-pre-wrap rounded-xl border border-border bg-surface-secondary px-4 py-3 font-mono text-[12.5px] [overflow-wrap:anywhere]">{children}</p>
  </div>
);

function Payout({ payout, simulated }: { payout: SharedOrigin["origin"]["payout"]; simulated?: boolean }) {
  const found = "checkedOnChain" in payout, p = found ? payout.checkedOnChain : payout.onlyReported;
  const rows = (
    <>
      <Row label="Arrived">{usdt(p.received)}</Row>
      <Row label="To"><span className={mono}>{p.destination}</span></Row>
      {found && <Row label="When">{moment(payout.checkedOnChain.at)}</Row>}
      <Row label="Transaction"><Hash hash={p.tx} simulated={simulated} /></Row>
    </>
  );
  if (found) return <Part title="The payout, checked on BNB Smart Chain" note="Notara found this payout on the public chain. You can look at it yourself.">{rows}</Part>;
  const wrong = payout.onlyReported.seen === "wrong";
  return (
    <Part title="The payout, only reported by NEAR Intents" note={wrong ? "Notara looked at this transaction on BNB Smart Chain." : "Notara hasn't found this payout on BNB Smart Chain yet, so it isn't confirmed. Look again later."}>
      {rows}
      {wrong && <div className="mt-3"><Notice tone="danger" title="The chain says something else">This transaction didn't bring this amount to this address.</Notice></div>}
    </Part>
  );
}

/** `saved` is for a copy in a file, `simulated` for the page without money. */
export function OriginView({ shown: { person, name, until, origin: o }, saved, simulated }: { shown: SharedOrigin; saved?: boolean; simulated?: boolean }) {
  const many = o.invoices.length > 1;
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Row label="Shown to">{person}</Row>
        {!saved && <Row label="Can be opened until">{moment(until)}</Row>}
      </div>
      <Payout payout={o.payout} simulated={simulated} />
      <Part title="Said by the business" note="The business typed its name and picked the invoices below. Notara didn't check either. The amounts are from Notara's records. It did check that the invoices were paid before this withdrawal, and that no part of them explains another one.">
        <Row label="Business name">{name}</Row>
        <Row label="Taken out">{usdc(o.withdrawn)} on {dayUtc(o.madeOn)}</Row>
        <Row label={many ? "Explained by these invoices" : "Explained by this invoice"}>{usdc(o.explained)}</Row>
        <Row label="Not explained">{o.unexplained === "0" ? "Nothing" : usdc(o.unexplained)}</Row>
      </Part>
      {o.unexplained !== "0" && <Notice tone="warning" title={`${usdc(o.unexplained)} isn't explained`}>The business gave no invoice for this part of the withdrawal.</Notice>}
      {o.invoices.map(({ used, signedByBusiness: b, checkedByNotara, client }, n) => {
        const which = many ? `Invoice ${n + 1}` : "The invoice";
        return (
          <div key={b.invoice} className="flex flex-col gap-4 border-t border-border pt-4">
            <Part title={`${which}, signed by the business`} note="The business signed these terms with its NEAR wallet. Notara checked the signature, and that the invoice was paid.">
              <Row label="For">{b.description}</Row>
              <Row label="Amount">{usdc(b.amount)}</Row>
              <Row label="Used for this withdrawal">{usdc(used)}</Row>
              <Row label="Confirmed as paid">{dayUtc(checkedByNotara.paidOn)} (UTC)</Row>
              <Row label="Business account"><span className="break-all">{b.account}</span></Row>
              <Row label="Invoice number"><span className={mono}>{b.invoice}</span></Row>
            </Part>
            {client ? (
              <>
                <Part title={`${which}, signed by the client`} note="The client signed this text with the wallet that paid, and agreed that you may see it. Any tool that checks signed Ethereum messages can check it.">
                  <Row label="Client's wallet"><span className={mono}>{client.signedByClient.wallet}</span></Row>
                  <Exact label="The text">{client.signedByClient.text}</Exact>
                  <Exact label="The signature">{client.signedByClient.signature}</Exact>
                </Part>
                <Part title={`${which}, paid on BNB Smart Chain`} note="Notara found the client's payment on the public chain. You can look at it yourself.">
                  <Row label="Transaction"><Hash hash={client.checkedOnChain.depositTx} simulated={simulated} /></Row>
                </Part>
              </>
            ) : (
              <Part title={`${which}, without the client`} note="The client hasn't agreed to be shown. So their wallet and their payment on BNB Smart Chain are left out." />
            )}
          </div>
        );
      })}
      <Notice title="What you can't check here">
        The step in between. That the payout came out of this business's private balance rests on NEAR Intents' report and Notara's record. Which invoices it came from is the business's own statement. Notara checks signatures, amounts and transactions, not who anyone is or whether the work was real. Whether this is enough is up to you.
      </Notice>
    </div>
  );
}

export const SaveOrigin = ({ shown }: { shown: SharedOrigin }) => (
  <SaveReceipt title="Where this money came from" what="report" note="The file has only what you see here."><OriginView shown={shown} saved /></SaveReceipt>
);

// The client says whether the business may show them to someone who has to check its money. Its own step, apart from
// paying: it can be done before or after, and changed at any time. The server writes the text, and their wallet signs it.
import { useCallback, useEffect, useState } from "react";
import type { PrivateInvoice } from "@/lib/api";
import { evmSignText } from "@/lib/evm";
import { statements } from "@/lib/privateOrigin";
import { useRequest } from "@/components/app/LinkParts";
import { SignText } from "@/components/app/PrivateWithdrawal";
import { Button, Card, Notice, Shimmer } from "@/components/app/ui";

export function ClientStatement({ invoice: { id, terms: { payer } }, onSignedOut }: { invoice: PrivateInvoice; onSignedOut: () => void }) {
  /** Undefined until the server has said. Null while they haven't answered. */
  const [agreed, setAgreed] = useState<boolean | null | undefined>(undefined);
  const [text, setText] = useState<{ text: string; asked: string } | null>(null);
  const { busy, error, run } = useRequest(onSignedOut);
  const load = useCallback(async () => setAgreed((await statements.read(payer, id)).agreed), [payer, id]);
  useEffect(() => void run(load), [run, load]);

  const read = () => run(async () => setText(await statements.ask(payer, id)));
  const sign = ({ text, asked }: { text: string; asked: string }) => run(async () => {
    const signature = await evmSignText(text, payer).catch((e) => {
      throw e?.code === 4001 ? new Error("You closed the wallet request. Nothing was signed") : e;
    });
    // Used up either way, so another try starts with a new text.
    setText(null);
    setAgreed((await statements.sign({ address: payer, id, asked, signature })).agreed);
  });
  const no = () => run(async () => {
    setText(null);
    setAgreed((await statements.decline(payer, id)).agreed);
  });

  return (
    <Card className="flex flex-col items-start gap-4 shadow-none sm:!p-7">
      <div>
        <h2 className="text-[18px] font-bold tracking-[-0.015em]">May the business show that you paid?</h2>
        <p className="mt-1 text-[14px] leading-relaxed text-muted">An exchange or a bank may ask the business where its money came from. If you agree, the business can show your wallet, your payment and a statement you sign, each time to one person it names. If you don't, it can still show what the invoice was for, the amount and the day, but not you. Someone who knows those could still look for your payment on BNB Smart Chain, which is public. You don't have to agree to pay.</p>
      </div>
      {agreed === undefined ? (
        !error && <Shimmer className="h-11 w-full rounded-xl" />
      ) : agreed ? (
        <>
          <Notice tone="success" title="You agreed">The business can show your statement. If you take it back, links it already made stop showing you. A copy someone already saved can't be taken back.</Notice>
          <Button size="sm" variant="danger-quiet" busy={busy} onClick={no}>Take it back</Button>
        </>
      ) : text ? (
        <>
          <SignText text={text.text} />
          <div className="flex flex-wrap gap-2">
            <Button busy={busy} onClick={() => sign(text)}>{busy ? "Waiting for your wallet…" : "Sign with my wallet"}</Button>
            <Button variant="secondary" disabled={busy} onClick={() => setText(null)}>Not now</Button>
          </div>
        </>
      ) : (
        <>
          {agreed === false && <Notice title="You said no">You stay hidden. The business only sees that you haven't agreed.</Notice>}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" busy={busy} onClick={read}>Read the statement</Button>
            {agreed === null && <Button variant="secondary" disabled={busy} onClick={no}>No, don't show me</Button>}
          </div>
        </>
      )}
      {error && <Notice tone="danger" action={agreed === undefined && <Button size="sm" variant="secondary" disabled={busy} onClick={() => run(load)}>Try again</Button>}>{error}</Notice>}
    </Card>
  );
}

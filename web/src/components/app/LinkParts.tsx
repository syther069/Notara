// What a business sees of every link it makes for one person, whether it shows a receipt or where a withdrawal came from.
// The link and the code are only ever on the screen. Nothing here is saved in the browser.
import { useCallback, useState, type ReactNode } from "react";
import { ApiError } from "@/lib/api";
import { asSentence } from "@/lib/format";
import { isoDay, todayIso } from "@/lib/invoice";
import type { ReceiptLink } from "@/lib/privateReceipt";
import { moment } from "@/components/app/PrivateReceipt";
import { Button, CopyChip, FormField, Notice, TextInput } from "@/components/app/ui";

export const inDays = (days: number) => isoDay(new Date(Date.now() + days * 86_400_000));
/** The end of that day where the merchant is. */
export const endOf = (date: string) => {
  const end = new Date(`${date}T23:59:59`);
  return Number.isNaN(end.getTime()) ? "" : end.toISOString();
};

/** Runs a request and keeps its error. A sign-in that ended closes everything. */
export function useRequest(onSignedOut: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e: any) {
      if (e instanceof ApiError && e.code === "signed_out") return onSignedOut();
      setError(asSentence(String(e?.message ?? e)));
    } finally {
      setBusy(false);
    }
  }, [onSignedOut]);
  return { busy, error, run };
}

export const LastDay = ({ date, onDate, disabled }: { date: string; onDate: (date: string) => void; disabled: boolean }) => (
  <FormField label="Last day they can open it" note="90 days at most.">
    <TextInput type="date" value={date} onChange={(e) => onDate(e.target.value)} disabled={disabled} min={todayIso()} max={inDays(89)} required className="max-w-[220px]" />
  </FormField>
);

/** A new link and its code. The secret goes after "#", which browsers keep to themselves. */
export function LinkMade({ heading, page, made: { link, code }, person, children }: { heading: ReactNode; page: string; made: { link: string; code: string }; person?: string; children?: ReactNode }) {
  const address = `${location.origin}/${page}#${link}`;
  return (
    <div className="flex flex-col gap-4">
      {heading}
      <Notice tone="success">Copy the link and the code now. Notara can't show them again.</Notice>
      <div className="flex flex-col items-start gap-2">
        <h3 className="text-[15px] font-bold">1. Send the link</h3>
        <div className="w-full break-all rounded-xl border border-border bg-surface-secondary px-4 py-3 font-mono text-[13px]">{address}</div>
        <CopyChip text={address} label="Copy link" />
      </div>
      <div className="flex flex-col items-start gap-2">
        <h3 className="text-[15px] font-bold">2. Give the code another way</h3>
        <p className="text-[14px] leading-relaxed text-muted">Say it on the phone or in person, never next to the link. The code is how Notara knows it's {person}.</p>
        <p className="tnum text-[28px] font-extrabold tracking-[0.08em]">{code.slice(0, 3)} {code.slice(3)}</p>
        <CopyChip text={code} label="Copy code" />
      </div>
      <Notice tone="warning" title="Don't try the code yourself">It works once, and then the link opens only in the browser it was typed into. If they say it doesn't work, end the link and make a new one.</Notice>
      {children}
    </div>
  );
}

/** One link that still works. */
export const LinkRow = ({ link: l, about, busy, onEnd }: { link: Pick<ReceiptLink, "person" | "until" | "openedAt" | "wrongCodes">; about: string; busy: boolean; onEnd: () => void }) => (
  <li className="flex items-center justify-between gap-4 border-b border-border/70 py-3 text-[14px] last:border-0">
    <span className="min-w-0">
      <span className="block break-words font-semibold">{l.person}</span>
      <span className="block truncate text-[13px] text-muted">{about}</span>
      <span className="block text-[13px] text-muted">
        {l.openedAt ? `First opened ${moment(l.openedAt)}` : l.wrongCodes ? `Not opened, ${l.wrongCodes} wrong ${l.wrongCodes === 1 ? "code" : "codes"}` : "Not opened yet"}. Ends {moment(l.until)}.
      </span>
    </span>
    <Button size="sm" variant="danger-quiet" disabled={busy} aria-label={`End the link for ${l.person}`} onClick={onEnd}>End</Button>
  </li>
);

export const EndNote = () => <p className="mt-2 text-[13px] leading-relaxed text-muted">Ending a link closes it at once. It can't take back a copy someone already saved. After five wrong codes a link stops working, and you need to make a new one.</p>;

// Saves a receipt, or where a withdrawal came from, as a PDF with the browser's own print window. It writes every language, needs no library, and the file is
// made on this device. Only what is given here is printed, always in light colours, and never the page around it.
import { useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import { isoDay } from "@/lib/invoice";
import { Button } from "@/components/app/ui";

/** `what` is what the file and its last line call it. */
export function SaveReceipt({ note, children, title: heading = "Payment receipt", what = "receipt" }: { note: ReactNode; children: ReactNode; title?: string; what?: string }) {
  const [printing, setPrinting] = useState(false);
  const finish = useRef<(() => void) | null>(null);
  const day = isoDay(new Date());

  const save = () => {
    finish.current?.();
    const { title } = document, { pathname, hash } = location, events = new AbortController();
    flushSync(() => setPrinting(true));
    // Browsers suggest the title as the file's name, and print the address on the page. The part after "#" is
    // the secret of a private link, so it must not end up in a file that gets passed on.
    document.title = `Notara ${what}, saved ${day}`;
    history.replaceState(history.state, "", pathname);
    finish.current = () => {
      finish.current = null;
      events.abort();
      setPrinting(false);
      // Not when the person has already gone to another page.
      if (location.pathname !== pathname) return;
      document.title = title;
      history.replaceState(history.state, "", pathname + hash);
    };
    // A wallet app's browser may do nothing at all and never say that printing ended. The next touch or key also ends it.
    for (const event of ["afterprint", "pointerdown", "keydown", "pagehide"]) window.addEventListener(event, () => finish.current?.(), { signal: events.signal });
    window.print?.();
  };

  return (
    <div className="flex flex-col items-start gap-2 border-t border-border pt-4">
      <Button size="sm" variant="secondary" onClick={save}>Save as PDF</Button>
      <p className="text-[13px] leading-relaxed text-muted">Choose "Save as PDF" in the window that opens. {note}</p>
      {printing && createPortal(
        <div className="nt receipt-print" data-theme="light">
          <h1 className="mb-6 text-[28px] font-extrabold tracking-[-0.035em]">{heading}</h1>
          {children}
          <p className="mt-6 text-[13px] leading-relaxed text-muted">Saved from Notara on {day}. This is a copy, and a file can be changed. To be sure, ask the business to show you the {what} on Notara.</p>
        </div>,
        document.body,
      )}
    </div>
  );
}

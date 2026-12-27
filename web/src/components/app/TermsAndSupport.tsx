// The line under a payment and in a footer: the terms, and where to ask for help once there is a contact.
import { supportLink } from "@/lib/support";

const link = "font-semibold text-foreground underline underline-offset-4";

/** In a new tab, because leaving a half-finished payment or form would lose it. */
export function TermsAndSupport() {
  const support = supportLink();
  return (
    <>
      <a href="/terms" target="_blank" rel="noopener" className={link}>Terms (draft)<span className="sr-only"> (opens in a new tab)</span></a>
      {support && <> · Need help? <a href={support.href} target="_blank" rel="noopener noreferrer" className={link}>{support.text}</a></>}
    </>
  );
}

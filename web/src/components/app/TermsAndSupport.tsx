// The line under a payment and in a footer: the terms, and where to ask for help while there is a contact.
import { Fragment } from "react";
import { supportLinks } from "@/lib/support";

const link = "font-semibold text-foreground underline underline-offset-4 [overflow-wrap:anywhere]";

/** The words before the contacts, then each of them. Nothing at all without a contact. */
export function Support({ before }: { before: string }) {
  const links = supportLinks();
  if (!links.length) return null;
  return <>{before} {links.map(({ href, text }, i) => <Fragment key={href}>{i > 0 && " or "}<a href={href} target="_blank" rel="noopener noreferrer" className={link}>{text}</a></Fragment>)}</>;
}

/** In a new tab, because leaving a half-finished payment or form would lose it. */
export function TermsAndSupport() {
  return (
    <>
      <a href="/terms" target="_blank" rel="noopener" className={link}>Terms (draft)<span className="sr-only"> (opens in a new tab)</span></a>
      <Support before=" · Need help?" />
    </>
  );
}

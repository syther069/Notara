// The private payment as a simulation: seven views, no money, no wallet, no key and no server. Screens that the real pages
// share are reused. The others call a wallet or the server, so they are drawn here with the real pages' own words.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";
import { ACCOUNTANT, CASH_OUT, PAYMENT, REVIEWER, SCREEN, WHO, demoInvoice, demoReceipt, demoReport, shortAddress } from "@/lib/privateDemo";
import { NotaraMark } from "@/components/Layout";
import { ArrowLeft, ArrowRight, FlaskConical, Lock } from "@/components/icons";
import { SpinThemeToggle } from "@/components/app/SpinThemeToggle";
import { OriginView } from "@/components/app/OriginView";
import { PrivacyNote, PrivateInvoiceDetails, PrivateInvoiceSheet } from "@/components/app/PrivateInvoices";
import { SharedReceiptView } from "@/components/app/PrivateReceipt";
import { RecoveryNote } from "@/components/app/PrivateWithdrawal";
import { Button, Card, LinkButton, Notice, Row } from "@/components/app/ui";
import { Bystander } from "@/components/landing/Bystander";

const TITLE = "text-[17px] font-bold tracking-[-0.02em]";
const Simulated = () => (
  <span className="inline-flex h-6 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-gold/20 px-2.5 text-[12px] font-semibold text-gold-ink">
    <FlaskConical size={13} aria-hidden /> Simulation
  </span>
);

/** One pretend screen, with the address it would have. */
function Screen({ path, children }: { path: string; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-background shadow-lift">
      <div className="flex items-center gap-2 border-b border-border bg-surface-secondary px-4 py-2 text-[12px] text-muted">
        <Lock size={13} aria-hidden className="shrink-0" />
        <span className="min-w-0 flex-1 truncate font-mono">notara · {path}</span>
        <Simulated />
      </div>
      <div className="flex flex-col gap-5 p-4 sm:p-6">{children}</div>
    </div>
  );
}

type View = { tab: string; you: string; title: string; before: ReactNode; after?: ReactNode; screen: (done: boolean, act: () => void) => ReactNode };

const LINK = "/private-invoice#…";
const VIEWS: View[] = [
  {
    tab: "Stranger",
    you: "a stranger with the link",
    title: "A copied link shows nothing",
    before: "A small agency signed an invoice for one client's wallet and sent the link. The link was forwarded to you. Try to open it.",
    after: "That is all you learn: no amount, no names, no reason and no status. A made-up link gets the same answer.",
    screen: (done, act) => (
      <Screen path={LINK}>
        <h3 className="text-[26px] font-extrabold tracking-[-0.035em]">Private invoice</h3>
        <Card className="flex flex-col items-start gap-4">
          <p className="text-[15px] leading-relaxed text-muted">{SCREEN.locked}</p>
          <Button onClick={act}>{SCREEN.open}</Button>
          {done && <Notice tone="danger">{SCREEN.wrongWallet}</Notice>}
        </Card>
      </Screen>
    ),
  },
  {
    tab: "Client",
    you: "the client",
    title: "The right wallet opens it",
    before: "Same link, but now you hold the BNB Smart Chain wallet the invoice was made for. You don't need a NEAR account.",
    after: "You see exactly what the agency signed. The note under it says who else can read it.",
    screen: (done, act) => (
      <Screen path={LINK}>
        {done ? (
          <>
            <PrivateInvoiceSheet invoice={demoInvoice("unpaid")} as="h3" />
            <PrivacyNote />
          </>
        ) : (
          <>
            <h3 className="text-[26px] font-extrabold tracking-[-0.035em]">Private invoice</h3>
            <Card className="flex flex-col items-start gap-4">
              <p className="text-[15px] leading-relaxed text-muted">{SCREEN.locked}</p>
              <Button onClick={act}>{SCREEN.open}</Button>
            </Card>
          </>
        )}
      </Screen>
    ),
  },
  {
    tab: "Payment",
    you: "the client",
    title: "The client pays in USDT",
    before: "You see every number before your wallet opens. The real page also shows a price first and checks your wallet. This is the last step of it, with example amounts.",
    after: "The real page waits here until NEAR Intents and BNB Smart Chain both prove the payment. That can take a few minutes.",
    screen: (done, act) => (
      <Screen path={LINK}>
        <PayScreen done={done} act={act} />
      </Screen>
    ),
  },
  {
    tab: "Credit",
    you: "the agency",
    title: "The agency is credited, in private",
    before: "Sign in with the agency's NEAR wallet to see its private balance on NEAR Intents.",
    after: "The credit is exactly the amount of the invoice. The balance belongs to the agency's own NEAR account, not to Notara.",
    screen: (done, act) => (
      <Screen path="/private">
        <h3 className="text-[26px] font-extrabold tracking-[-0.035em]">Private payments</h3>
        {done ? (
          <div data-theme="dark" className="stage-dark rounded-3xl bg-canopy p-6 text-cream shadow-card">
            <p className="text-[13.5px] font-semibold text-mint">Your private balance</p>
            <p className="tnum mt-3 text-[36px] font-extrabold leading-none tracking-[-0.04em]">{PAYMENT.receive} <span className="text-[16px] font-bold tracking-normal text-mint">USDC</span></p>
            <p className="mt-3 break-all font-mono text-[13.5px] font-semibold">{WHO.agency}</p>
            <p className="mt-3 text-[13.5px] leading-relaxed text-cream/75">{SCREEN.balance}</p>
          </div>
        ) : (
          <Card className="flex flex-col items-start gap-4">
            <p className="break-all font-mono text-[13px] font-semibold text-muted">{WHO.agency}</p>
            <Button onClick={act}>{SCREEN.signIn}</Button>
          </Card>
        )}
        {done && (
          <Card>
            <PrivateInvoiceDetails invoice={demoInvoice("settled")} />
          </Card>
        )}
      </Screen>
    ),
  },
  {
    tab: "Bystander",
    you: "someone watching the public chains",
    title: "What everyone else sees",
    before: "The same payment, made with an ordinary Notara link and with a private invoice. You have no wallet in it and no way to sign in.",
    screen: () => (
      <div className="flex flex-col gap-5">
        <Bystander />
        {/* after-pilot */}
        <Notice tone="warning" title="Not proven with a real payment yet">
          The private side is what we expect. It rests on a check of one unpaid quote and on other people's entries in the public explorer. Someone who compares amounts and times may still connect the client and the business.
        </Notice>
      </div>
    ),
  },
  {
    tab: "Receipt",
    you: "the agency's accountant",
    title: "One payment, shown to one person",
    before: "The accountant asks for proof of this payment. The agency sends them a link, and a code by phone. Open the link as the accountant.",
    after: "The accountant needs no wallet and no account. They see this one payment and nothing else, and the agency can end the link at any time.",
    screen: (done, act) => (
      <CodeScreen path="/private-receipt#…" title="Payment receipt" intro={SCREEN.receiptCode} code={ACCOUNTANT.code} open={SCREEN.receiptOpen} act={act}>
        {done && <SharedReceiptView shown={demoReceipt()} />}
      </CodeScreen>
    ),
  },
  {
    tab: "Cash-out",
    you: "a reviewer at the agency's exchange",
    title: "Where did this money come from?",
    before: `Later the agency took ${CASH_OUT.taken} USDC out of its private balance, to its address at an exchange. That payout is public. The exchange asks where the money came from. The agency picked the paid invoice behind it and sent you a link, and a code by phone. The client had agreed to be shown, by signing a statement on the invoice page.`,
    after: "You see this one withdrawal and the invoice behind it, and nothing else from the agency's books. Every part says who vouches for it, and the last note says what you can't check. If the client hadn't agreed, their wallet and payment would be left out.",
    screen: (done, act) => (
      <div className="grid items-start gap-5 md:grid-cols-2">
        <div className="md:col-span-2">
          <CodeScreen path="/private-origin#…" title="Where this money came from" intro={SCREEN.reportCode} code={REVIEWER.code} open={SCREEN.reportOpen} act={act}>
            {done && <OriginView shown={demoReport()} simulated />}
          </CodeScreen>
        </div>
        <Card>
          <h3 className={TITLE}>Also for one person</h3>
          <p className="mt-1 text-[14px] leading-relaxed text-muted">For a landlord or a visa office, the agency can prove that it was paid at least an amount between two days. They see yes or no, never the clients or single payments.</p>
        </Card>
        <RecoveryNote />
        <Card className="flex flex-col items-start gap-4 md:col-span-2">
          <div>
            <h3 className={TITLE}>That's the whole simulation</h3>
            {/* after-pilot */}
            <p className="mt-1 text-[14px] leading-relaxed text-muted">The real screens are built and tested with stand-ins. They are switched off on this site, and no real payment has been made yet.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <LinkButton to="/docs/private-payments">How it works</LinkButton>
            <LinkButton to="/docs/privacy" variant="secondary">Privacy and its limits</LinkButton>
          </div>
        </Card>
      </div>
    ),
  },
];

/** A link that opens with a code. `children` is what it shows once it is open. */
function CodeScreen({ path, title, intro, code, open, act, children }: { path: string; title: string; intro: string; code: string; open: string; act: () => void; children: ReactNode }) {
  return (
    <Screen path={path}>
      <h3 className="text-[26px] font-extrabold tracking-[-0.035em]">{title}</h3>
      <Card className="flex flex-col items-start gap-4 [&>*]:w-full">
        {children || (
          <>
            <p className="text-[15px] leading-relaxed text-muted">{intro}</p>
            <p className="tnum text-[24px] font-extrabold tracking-[0.08em]" aria-label="The code from the phone call">{code}</p>
            <div><Button onClick={act}>{open}</Button></div>
          </>
        )}
      </Card>
    </Screen>
  );
}

function PayScreen({ done, act }: { done: boolean; act: () => void }) {
  const [paid, setPaid] = useState(false);
  useEffect(() => {
    if (!done) return;
    const timer = setTimeout(() => setPaid(true), 2500);
    return () => clearTimeout(timer);
  }, [done]);
  if (paid) return <Notice tone="success" title={SCREEN.paid}>{PAYMENT.receive} USDC {SCREEN.paidMore}</Notice>;
  if (done) return <Notice tone="success" title={SCREEN.sent}>{SCREEN.sentMore}</Notice>;
  return (
    <Card className="flex flex-col gap-4">
      <h3 className={TITLE}>Check the payment</h3>
      <div>
        <Row label="You send">{PAYMENT.send} USDT</Row>
        <Row label="They receive exactly">{PAYMENT.receive} USDC</Row>
        <Row label="Smallest amount that works">{PAYMENT.least} USDT</Row>
        <Row label="If it fails">Refunded to your wallet, minus {PAYMENT.refundFee} USDT</Row>
        <Row label="Network">BNB Smart Chain</Row>
        <Row label="One-time address"><span className="font-mono text-[13px]">{shortAddress(WHO.oneTime)}</span></Row>
      </div>
      <Notice title="What others can see">{SCREEN.public} {SCREEN.compare}</Notice>
      <Button onClick={act} className="self-start">{SCREEN.pay}</Button>
    </Card>
  );
}

export function PrivateDemoPage() {
  const [step, setStep] = useState(0);
  const [done, setDone] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const view = VIEWS[step];
  const last = step === VIEWS.length - 1;

  useEffect(() => {
    const before = document.title;
    document.title = "A private payment, simulated · Notara";
    window.scrollTo(0, 0);
    return () => void (document.title = before);
  }, []);

  const go = (to: number) => {
    setStep(to);
    setDone(false);
    // After the new view is drawn, so a keyboard or a screen reader starts at its top.
    setTimeout(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "center" });
    });
  };

  return (
    <div className="nt app-shell min-h-dvh bg-background font-sans text-foreground antialiased">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-full focus:bg-accent focus:px-4 focus:py-2 focus:text-accent-foreground">
        Skip to content
      </a>
      <header className="sticky top-0 z-30 border-b border-border/70 bg-background/85 backdrop-blur-xl">
        <div className="mx-auto flex h-[68px] max-w-[1280px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-[72px]">
          <Link to="/" aria-label="Notara home" className="flex items-center gap-2.5 text-[20px] font-extrabold tracking-[-0.04em]">
            <NotaraMark className="size-7 text-accent" /> Notara
          </Link>
          <span className="flex items-center gap-1.5">
            <Simulated />
            <SpinThemeToggle />
          </span>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-[1280px] px-4 py-10 sm:px-6 lg:px-[72px]">
        <h1 className="max-w-none text-[clamp(30px,2.4vw+16px,48px)] font-extrabold leading-[1.06] tracking-[-0.04em]">See one private payment from every side</h1>
        <p className="mt-4 max-w-[62ch] text-[16px] leading-relaxed text-muted">
          This is a simulation. No money moves, no wallet opens and nothing you do here is sent to a server. The people, the amounts and the addresses are made up. It takes about three minutes.
        </p>

        <nav aria-label="Views" className="mt-8">
          <ol className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {VIEWS.map((v, i) => (
              <li key={v.tab}>
                <button
                  type="button"
                  aria-current={i === step ? "step" : undefined}
                  aria-label={`${i + 1}. ${v.tab}`}
                  onClick={() => go(i)}
                  className={cn("flex min-h-11 w-full flex-col justify-end gap-1.5 text-left text-[13px] font-semibold", i === step ? "text-foreground" : "text-muted hover:text-foreground")}
                >
                  <span><span className="font-mono">{i + 1}</span> <span className="max-md:hidden">{v.tab}</span></span>
                  <span aria-hidden className={cn("h-1 rounded-full", i <= step ? "bg-highlight" : "bg-default")} />
                </button>
              </li>
            ))}
          </ol>
        </nav>

        <div className={cn("mt-10 grid gap-8 [&>*]:min-w-0", view.after && "lg:grid-cols-[1fr_1.25fr] lg:gap-14")}>
          <div>
            <p className="text-[13.5px] font-semibold text-highlight">You are {view.you}</p>
            <h2 ref={heading} tabIndex={-1} className="mt-2 text-[clamp(24px,1.4vw+16px,34px)] font-extrabold leading-[1.1] tracking-[-0.035em] !outline-none">{view.title}</h2>
            <p className="mt-3 max-w-[62ch] text-[16px] leading-relaxed text-muted">{view.before}</p>
            <div role="status">{done && view.after && <p className="mt-4 max-w-[62ch] text-[16px] font-medium leading-relaxed">{view.after}</p>}</div>
          </div>
          <div key={step}>{view.screen(done, () => setDone(true))}</div>
        </div>

        <div className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-border/70 pt-6">
          <Button variant="secondary" disabled={step === 0} onClick={() => go(step - 1)}>
            <ArrowLeft size={16} aria-hidden /> Back
          </Button>
          {last ? <Button variant="secondary" onClick={() => go(0)}>Start again</Button> : (
            <Button variant={view.after && !done ? "secondary" : "primary"} onClick={() => go(step + 1)}>
              Next: {VIEWS[step + 1].tab.toLowerCase()} <ArrowRight size={16} aria-hidden />
            </Button>
          )}
        </div>
      </main>
    </div>
  );
}

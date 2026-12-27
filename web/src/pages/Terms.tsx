// The draft terms, in plain words. They say what the product does today and promise nothing new. The owner has to approve
// them, and nothing records that someone accepted them.
import { useEffect, type ReactNode } from "react";
import { supportLink } from "@/lib/support";
import { Card, Notice } from "@/components/app/ui";

const DATE = "27 December 2026";
const link = "font-semibold text-foreground underline underline-offset-4";
const Out = ({ href, children }: { href: string; children: ReactNode }) => <a href={href} target="_blank" rel="noopener noreferrer" className={link}>{children}</a>;

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-border pt-6 first:border-0 first:pt-0">
      <h2 className="text-[19px] font-bold tracking-[-0.02em]">{title}</h2>
      <div className="mt-2 flex flex-col gap-3 text-[15px] leading-relaxed text-muted">{children}</div>
    </section>
  );
}

export function TermsPage() {
  const support = supportLink();
  useEffect(() => {
    const before = document.title;
    document.title = "Terms (draft) · Notara";
    return () => void (document.title = before);
  }, []);
  return (
    <div className="mx-auto flex max-w-[720px] flex-col gap-5">
      <div className="mb-2">
        <h1 className="text-[clamp(28px,2.4vw+14px,40px)] font-extrabold leading-[1.08] tracking-[-0.035em]">Terms of use</h1>
        <p className="mt-2 text-[16px] leading-relaxed text-muted">What Notara does, what it can't do, and what you take on when you use it. Draft of {DATE}.</p>
      </div>
      <Notice tone="warning" title="This is a draft">
        The owner of Notara hasn't approved it yet, and no lawyer has read it. It wasn't compared with the full terms of NEAR Intents either. It describes how Notara works today.
      </Notice>
      <Card className="flex flex-col gap-6 sm:!p-7">
        <Part title="What Notara is">
          <p>Notara is software for payment links, invoices and account checks. It is a prototype and has not been audited. It can change, stop or fail without notice.</p>
          {/* after-pilot */}
          <p>Private payments are built and tested with stand-ins. They haven't been proven with a real payment yet, and they are switched off on the public site.</p>
        </Part>
        <Part title="Your wallet is yours">
          <p>You sign and send everything with your own wallet. Keep its keys and its recovery phrase safe. Notara never asks for them and can't bring them back.</p>
          <p>Before you confirm, check the address, the network and the amount in your wallet. If they differ from the page, reject the request.</p>
        </Part>
        <Part title="Payments can't be undone">
          <p>Nobody can take back a confirmed transfer. Money sent to a wrong address or on a wrong network can be lost.</p>
          <p>Notara doesn't hold your money, so it can't refund you. If you and the other person disagree about the work or the price, you settle that between you.</p>
        </Part>
        <Part title="Who carries the payment out">
          <p>NEAR Intents is a separate service. It carries out private payments, withdrawals, and ordinary payments from other blockchains. Notara asks it for terms and shows you the answer. Using Notara doesn't give you a contract with NEAR Intents, and its own <Out href="https://docs.near-intents.org/security-compliance/terms-of-service">terms</Out> also matter.</p>
          <p>It can screen, refuse or delay a payment, and it can share what it sees with screening services and authorities. While its service is down, a private balance can't be moved.</p>
        </Part>
        <Part title="Prices and fees">
          <p>Notara adds no fee today. Your wallet pays the network's fee, and the costs of NEAR Intents are part of the price you see before you pay.</p>
          <p>Prices move, so what you pay can differ a little from the first price shown. For a private invoice Notara refuses a price of more than the invoice plus 2% plus 0.50 USDT. If a payment fails, a refund can be smaller than what you sent.</p>
        </Part>
        <Part title="No guarantee">
          <p>Nobody promises that a payment goes through, how long it takes, that a price holds, or that this site is available.</p>
          <p>You can lose money through a mistake, a fault in the software, a wallet, a blockchain, a bridge between blockchains, or a stablecoin that loses its value. Use only small amounts that you can afford to lose.</p>
          <p>An account check shows facts from public records. It is not advice, and not a promise about the person behind the account.</p>
        </Part>
        <Part title="Who may not use it">
          <p>Don't use Notara if the law where you are doesn't allow it, if sanctions apply to you or to the person you pay, or if the terms of NEAR Intents exclude you. This draft doesn't settle yet which countries that means.</p>
          <p>Don't use it for anything illegal, to hide where money came from, or to pretend to be someone else.</p>
        </Part>
        <Part title="Private doesn't mean invisible">
          <p>The client's payment and any withdrawal are public on BNB Smart Chain. Notara's server and NEAR Intents can see who pays whom. Someone who compares amounts and times may still connect the two sides. <Out href="/docs/privacy">Privacy and its limits</Out> says who sees what, and how long it's kept.</p>
        </Part>
        <Part title="If something goes wrong">
          <p>Don't pay a second time. Keep your wallet's record of the payment, and ask the person you paid. Never give anyone your recovery phrase, whoever they say they are.</p>
          {support && <p>You can reach us at <Out href={support.href}>{support.text}</Out>.</p>}
        </Part>
        <Part title="Changes to these terms">
          <p>They will change before the owner approves them. The date at the top says which version you are reading. Notara doesn't record who has read or accepted them.</p>
        </Part>
      </Card>
    </div>
  );
}

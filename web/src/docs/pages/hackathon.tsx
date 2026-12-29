import { A, C, H2, Lead, P, Table, UL } from "../kit";

const REPO = "https://github.com/syther069/Notara";

export function Hackathon() {
  return (
    <>
      <Lead>Notara's private payments are built for the NEAR Intents track "Confidential Payments" of the BNB Privacy Hackathon. Here is what the track asks for, what is new since the event began, and what was there before.</Lead>
      <P>
        The brief is on <A href="https://www.hackquest.io/hackathons/BNB-Privacy-Hackathon">HackQuest</A>. Notara is an independent project built on NEAR. It's a prototype and hasn't been audited.
      </P>

      <H2>What the track asks for</H2>
      <Table
        head={["Asked for", "Notara's answer", "Check it"]}
        rows={[
          ["Confidential intents in a core user flow", "Paying an invoice is the flow. The client's USDT is swapped, and the business is credited in its private NEAR Intents balance", <A key="1" href="/docs/private-payments">Private payments</A>],
          // after-pilot
          ["What confidentiality adds", "Outsiders see no invoice, and can't see which business was paid or what for. The deposit and the withdrawal stay public", <A key="2" href="/private-demo">Simulation, view 5</A>],
          ["A clear user in the real world", "A small agency whose clients pay from BNB Smart Chain, and that doesn't want its client list and prices on show", <A key="3" href="/docs/private-payments#who-its-for">Who it's for</A>],
          ["Originality", "NEAR Intents already settles every 1Click swap in private, so that alone isn't new. New here are the invoice locked to one client's wallet, the credit to the merchant's own private balance, and a way to explain one withdrawal to one person without opening the rest of the books", <A key="4" href="/private-demo">Simulation, view 7</A>],
          ["A working flow, and what is ready today", <>The simulation runs today. The real screens are built, tested with stand-ins and switched off here{/* after-pilot */}</>, <A key="5" href="/docs/private-payments#what-is-proven">What is proven</A>],
        ]}
      />

      <H2>New since the event began</H2>
      <P>
        The baseline is <C>e2768b0</C>, the last commit before the event, from 14 November 2026. <A href={`${REPO}/compare/e2768b0...main`}>Compare it with today</A>.
      </P>
      <UL>
        <li>A business signs in to its own private NEAR Intents balance and reads it.</li>
        <li>Private invoices: encrypted, signed by the business and locked to one BNB wallet.</li>
        <li>Client sign-in with that wallet, for that one invoice.</li>
        <li>Prices, the rules for a one-time address, and the payment screen for BNB Smart Chain.</li>
        <li>"Paid" only when NEAR Intents and BNB Smart Chain both prove it.</li>
        <li>A receipt for both sides, and a link that shows one payment to one person who needs no wallet.</li>
        <li>Withdrawals to BNB Smart Chain that are signed and sent once, behind their own switch, and a rehearsal with real terms.</li>
        <li>A report for one reviewer, such as an exchange, on where a withdrawal came from. The client is in it only if they signed a statement, and no part of an invoice explains two withdrawals.</li>
        <li>A proof of earnings for one person: paid at least this much between two days, yes or no.</li>
        <li>The money rules in one Rust module. The same shared cases run in Rust, in WebAssembly and in the packaged server.</li>
        <li>Automatic checks for the app and the contracts on every pull request.</li>
        <li>The <A href="/private-demo">simulation</A> and these pages.</li>
      </UL>

      <H2>What was there before</H2>
      <UL>
        <li>
          <A href="/docs/payment-links">Payment links</A> signed by the merchant's wallet, with public payments.
        </li>
        <li>
          <A href="/docs/any-chain">Paying from another chain</A> through NEAR Intents, with one <A href="/docs/mainnet-proof">real payment</A>. It paid a public NEAR account, so it shows public settlement only.
        </li>
        <li>
          The <A href="/docs/signals">account check</A> and <A href="/docs/send-links">send links</A>.
        </li>
        <li>
          The <A href="/docs/vault">vault for AI agents</A> and the report registry, on NEAR testnet.
        </li>
      </UL>

      <H2>An earlier event</H2>
      <P>
        In November 2026 Notara was built for the NEAR Hackathon, in the tracks AI Security & Defense, Real-World Money and Open Innovation. The first commit is dated 4 November 2026. How it met those briefs is kept on{" "}
        <A href={`${REPO}/blob/e2768b0/web/src/docs/pages/hackathon.tsx`}>the old version of this page</A>, and the vault's proof is on <A href="/docs/attack-tests">Attack tests</A>.
      </P>
    </>
  );
}

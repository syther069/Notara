import { A, C, Callout, Facts, H2, Lead, OL, P, Step, Steps, Table, UL } from "../kit";

export function PrivatePayments() {
  return (
    <>
      {/* after-pilot */}
      <Lead>
        A small agency invoices one client. The client pays USDT from BNB Smart Chain, and the agency is credited USDC in its own private NEAR Intents balance. Outsiders see no invoice, and can't see which business was paid or what for.
      </Lead>
      {/* after-pilot */}
      <Callout kind="warning" title="Switched off on this site">
        <p>
          Private payments are built and tested with stand-ins: a pretend wallet and a pretend provider. No real payment has been made yet, so nobody can use them here. The <A href="/private-demo">simulation</A> shows every step without a wallet or money.
        </p>
      </Callout>

      <H2>Who it's for</H2>
      <P>
        An agency with a handful of clients who already hold USDT on BNB Smart Chain. An ordinary payment link pays into a public account, so anyone who knows the agency's account can read every payment it receives. A private invoice is for the agency that doesn't want its client list and its
        prices on show.
      </P>

      <H2>What happens</H2>
      <Steps>
        <Step title="The agency signs an invoice for one wallet">
          <p>It enters the client's BNB Smart Chain address, the amount in USDC, what it's for and an optional due date. Its NEAR wallet signs those exact words. Nothing moves.</p>
        </Step>
        <Step title="Only that client can open the link">
          <p>
            The link is <C>/private-invoice#…</C>. Browsers don't send the part after <C>#</C>. The page shows nothing until the right wallet signs a short message. A wrong wallet gets the same answer as a made-up link. On a phone, buttons are meant to open the page inside MetaMask or OKX Wallet. For another wallet, or if
            that fails, the client copies the link into the browser of the wallet's app.
          </p>
        </Step>
        <Step title="The client pays in USDT">
          <p>
            They see the exact amounts, the warnings and who can see what, then get a one-time address from NEAR Intents. The page checks the payment again right before the wallet opens. They don't need a NEAR account.
          </p>
        </Step>
        <Step title="The agency is credited in private">
          <p>NEAR Intents delivers exactly the invoice amount, in USDC, to the private balance of the agency's own NEAR account. The agency sees it after signing in with its wallet.</p>
        </Step>
      </Steps>

      <H2>When an invoice counts as paid</H2>
      <P>Two sources have to agree. NEAR Intents must report success for this payment, and the deposit must be on BNB Smart Chain, from the client's wallet, in time.</P>
      <Table
        head={["What Notara finds", "What the invoice shows"]}
        rows={[
          ["Both sources prove the payment", "Paid. A paid invoice stays paid"],
          ["Something is still missing", "In progress. A later look can still settle it"],
          ["The wrong wallet, amount or business, a late deposit or a second one", "Needs a look. The business says whether the money arrived. That closes the invoice or lets the client pay again, but never makes it Paid"],
        ]}
      />

      <H2>Limits</H2>
      <Facts
        rows={[
          ["Paid with", "USDT on BNB Smart Chain, from the one wallet the invoice names"],
          ["Credited in", "USDC on NEAR, exactly the invoice amount"],
          ["Amount", "200 USDC at most for each invoice"],
          ["Price", <>The rate NEAR Intents quotes, shown before paying. Notara refuses a price above the invoice plus 2% plus 0.50 USDT, and adds no fee</>],
          ["Time to pay", "About 25 minutes after the client asks for the address. If that time passes and no money arrived, the client can start again about 20 minutes later"],
          ["Open for", "30 days after the due date, or after the day it was made if it has none"],
          ["Changes", "An invoice can't be edited. The business can cancel it while no payment was started, and the client then sees that"],
        ]}
      />

      <H2>Taking the money out</H2>
      <P>
        The balance belongs to the agency's NEAR account, not to Notara. The agency can sign in at <A href="https://near.com">near.com</A> with the same wallet and move it from there. That relies on NEAR Intents, so it can't help while that service is down.
      </P>
      {/* after-pilot */}
      <P>
        Notara can also withdraw to BNB Smart Chain. The agency sees the exact terms, confirms the address and signs once. Notara sends that signature once and never repeats it. If the answer gets lost, it looks up what happened. This is built and tested with stand-ins, and has its own switch, which is off. A rehearsal
        shows real terms and tests that the wallet can sign, and it sends nothing. A real payout is public.
      </P>

      <H2>Proving one payment</H2>
      {/* after-pilot */}
      <P>
        Both sides get a receipt for a paid invoice. It shows each person only what they may see. The business sees every field, the client sees all but the provider's reference, and an outsider such as an accountant sees only fields the business picks from a short safe list. Never the client's wallet, the account, the
        transaction or a balance.
      </P>
      <P>
        To show one, the business names the person, picks the fields and an end date, and checks a preview. It sends a link, and gives a six-digit code another way. The code works once and ties the link to that browser. Five wrong codes close it, and the business can end it at any time. This shows that the person
        got both from the business. It doesn't check their identity, and a copy they saved can't be taken back.
      </P>
      <P>
        Each of them can save the receipt they see as a PDF, with their browser's print window. The file is made on their own device. The business's balance and the link are never in it. A file can be changed by anyone, so the receipt on Notara is the one to trust.
      </P>

      <H2>Explaining a withdrawal</H2>
      {/* after-pilot */}
      <P>
        An exchange or a bank may ask where a withdrawal came from. The business picks the paid invoices behind it and names one person, who opens a report with a link and a code. The report says who vouches for each part: the business's signature, Notara's check or the public chain. What the invoices don't cover is shown as not
        explained, and no part of an invoice can explain two withdrawals.
      </P>
      <P>
        The client stays hidden unless they agree. On their invoice page they can sign a statement with the wallet that pays, and take it back at any time. The step between the client's payment and the payout can't be checked by the reader. That rests on NEAR Intents' report and Notara's record, and the report says so.
      </P>
      <P>
        A proof of earnings answers one question for one person, such as a landlord: was this business paid at least this much between two days? It shows yes or no, without clients or single payments. Only private invoices paid through Notara count.
      </P>

      <H2>What is proven</H2>
      {/* after-pilot */}
      <Table
        head={["What", "How far the evidence goes"]}
        rows={[
          ["Signing in and reading a private balance", "Done with a real NEAR wallet on 23 December 2026. The balance was 0 USDC, and near.com showed the same"],
          ["Signing a practice withdrawal", "Done with the same real wallet. Nothing was sent"],
          ["Prices", "Practice quotes from the live service on 24 December 2026 for 1, 2, 10 and 200 USDC. Each asked for about 1.13% more than the invoice. A real one can differ"],
          ["The locked invoice, the payment and the change to Paid", "Tests on both databases, and by hand in a browser with a pretend wallet and provider"],
          ["The report about a withdrawal, the client's statement and the proof of earnings", "Tests on both databases and in a browser, with stand-ins. No real payout has been explained yet"],
          ["The buttons that open a wallet app on a phone", "The links are tested, but no real phone has tried them yet"],
          ["A real payment, its credit and a real withdrawal", "Not done yet"],
        ]}
      />
      <P>
        Who can see what, and what could still connect the two sides, is on <A href="/docs/privacy">Privacy and its limits</A>. Where the rules live is on <A href="/docs/architecture">Architecture</A>. The full log is in the{" "}
        <A href="https://github.com/syther069/Notara/blob/main/docs/CONFIDENTIAL_HANDOFF.md">handoff</A>.
      </P>
    </>
  );
}

export function Privacy() {
  return (
    <>
      <Lead>What a private invoice hides, from whom, and what stays public. Read this before you rely on it.</Lead>
      {/* after-pilot */}
      <Callout kind="warning" title="Not proven with a real payment yet">
        <p>The rows about the public chains say what we expect. They will be checked with a small real payment before private payments are switched on.</p>
      </Callout>

      <H2>Who can see what</H2>
      <Table
        head={["Who", "Can see", "Can't see"]}
        rows={[
          ["The client the invoice is for", "The whole invoice, and their own payment", "The business's balance and its other invoices"],
          ["Anyone else who has the link", "That it is a private invoice link", "The amount, the names, what it's for and whether it's paid"],
          ["Anyone watching BNB Smart Chain", "The client's wallet, the amount, the time and a one-time address. For a withdrawal, the address, the amount and the time", "Which business was paid, or what for"],
          ["NEAR Intents", "The client, the business, the amount and the time. It can share them with screening services and authorities", "What the payment is for"],
          ["Notara's server", "The whole invoice and the state of the payment, because it has to check it", "Your wallet's keys"],
          ["Someone who copies Notara's database without its key", "Times, states, and how many invoices each unnamed party has", "Names, addresses, amounts and descriptions"],
          ["The data services Notara asks", "A NEAR account Notara looks up before a price, or a public BNB transaction it looks up after a payment", "The invoice itself"],
        ]}
      />

      <H2>What could still connect the two sides</H2>
      <UL>
        <li>Amounts and times. Someone who knows roughly what a business charges, and when, can compare that with public payments.</li>
        <li>Taking out the same amount soon after a payment. That puts both halves next to each other on a public chain.</li>
        <li>A withdrawal address that people already know belongs to the business.</li>
        <li>The client or the business telling someone, or sharing a screenshot. Nothing in Notara can take that back.</li>
      </UL>

      <H2>What has been checked</H2>
      {/* after-pilot */}
      <Table
        head={["Check", "Result", "What it doesn't cover"]}
        rows={[
          ["A stranger looks up one of our quotes at NEAR Intents, without a key (23 December 2026)", "Not found, while our own key could see it", "The quote was never paid. Someone with another partner key might see more"],
          ["One page of the public NEAR Intents explorer (23 December 2026)", "Deposits into private balances showed the sender, the amount, the one-time address and the time, and no recipient", "Those were other people's payments, not ours"],
          ["A stranger, a wrong wallet and a changed wallet open a private invoice", "Each saw nothing about it", "Done with a pretend wallet"],
        ]}
      />

      <H2>What is stored, and for how long</H2>
      <Facts
        rows={[
          ["Private invoices", "Encrypted, in tables apart from ordinary links. Deleted 30 days after an unpaid invoice expires, or a year after it's paid or closed"],
          ["Details from NEAR Intents", "Encrypted, and deleted within 24 hours"],
          ["Sign-ins", "Encrypted, for eight hours at most"],
          ["Receipt links", "Only keyed hashes of the link, the code and the browser. The person's name is encrypted. Deleted after the end date or once ended"],
          ["Withdrawals", "Encrypted. Terms and texts are deleted within 24 hours. The address, the amount and the outcome go after 30 days. The wallet's signature is never stored"],
          ["In your browser", "Random cookies that scripts can't read, for signing in and for opening a receipt you were shown. No invoice is saved there"],
          ["In addresses", "No name or amount. The invoice's id comes after #, which browsers don't send"],
        ]}
      />
      <P>A job that runs every hour deletes what is due.</P>

      <H2>What Notara doesn't promise</H2>
      <OL>
        <li>It hides which business was paid, and not that a payment was made.</li>
        <li>It hides details from the public, and not from Notara or NEAR Intents.</li>
        <li>It is a prototype and has not been audited.</li>
      </OL>
      <P>
        NEAR Intents has its own <A href="https://docs.near-intents.org/security-compliance/terms-of-service">terms</A> for private transfers. See the difference for yourself in the <A href="/private-demo">simulation</A>.
      </P>
    </>
  );
}

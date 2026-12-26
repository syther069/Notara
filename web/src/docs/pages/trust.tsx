import type { ReactNode } from "react";
import { A, Callout, H2, H3, Lead, P, Table, UL } from "../kit";

export function Security() {
  return (
    <>
      <Lead>What Notara protects against, what it doesn't, and what is still planned.</Lead>
      <Callout kind="warning" title="Not audited">
        <p>Notara is a prototype. Its contracts and services have not been audited. On mainnet, keep amounts small.</p>
      </Callout>

      <H2>What it protects</H2>
      <UL>
        <li>
          <strong>A fooled or compromised agent can't pay outside the rules.</strong> The vault checks the verdict's signature, its binding to this payment, its age, its nonce and the caps on-chain. See the{" "}
          <A href="/docs/attack-tests">attack tests</A>.
        </li>
        <li>
          <strong>A link can't be forged for someone else's account.</strong> Each link carries a NEP-413 signature made by a full-access key of the payee.
        </li>
        <li>
          <strong>One transfer can't pay two links</strong>, and an unrelated transfer to the merchant can't mark a link paid.
        </li>
        <li>
          <strong>No custody.</strong> Payments go to the merchant directly, or through NEAR Intents. Notara never holds them.
        </li>
        <li>
          <strong>A private invoice opens for one wallet.</strong> Everyone else gets the answer a made-up link gets. Who can see what is on <A href="/docs/privacy">Privacy and its limits</A>.
        </li>
        <li>
          <strong>Exports are safe to open</strong> in a spreadsheet: formula-like cells are neutralised.
        </li>
      </UL>

      <H2>What it doesn't</H2>
      <UL>
        <li>A verdict reflects the configured policy and the evidence collected. It is not proof that anyone is malicious or safe, and its accuracy against real scams hasn't been measured.</li>
        <li>The heuristics can be gamed on their own: account age can be bought and reports start empty. The design's value is that the vault enforces the decision and the caps even when the agent is compromised.</li>
        <li>The Notara signer key is a local file when you run Notara yourself, and an environment variable on the public deploy, where the server also holds the shared visitor-vault agent key and signs verdicts for visitor vaults. Whoever holds the key can sign any verdict.</li>
        <li>Whoever holds a vault's full-access key can change it, until that key is deleted with lock-vault. The shared demo vault was locked on 12 November 2026, and visitor vaults never have one.</li>
        <li>Notara's server can read private invoices, because it has to check the payment. They are stored encrypted. Whoever holds the server's storage key can read them, and losing that key loses them.</li>
        <li>A client who pays a private invoice relies on Notara's server for the right one-time address. The page makes sure the wallet pays exactly what is shown, but it can't tell whether the server is honest.</li>
        <li>A send link is like cash: anyone holding it can claim it.</li>
        <li>A website proof shows control of a domain when it was checked, not who the business is.</li>
      </UL>

      <H2>Built and planned</H2>
      <Table
        head={["Area", "Status"]}
        rows={[
          // after-pilot
          ["Private invoices, client sign-in, the payment screen and \"Paid\" on full proof", "Built and tested with stand-ins. Not proven with a real payment, and switched off on this site"],
          // after-pilot
          ["Withdrawing a private balance to BNB Smart Chain", "Built and tested with stand-ins, behind its own switch, which is off. A rehearsal with real terms works without it"],
          // after-pilot
          ["Receipts for private payments, and showing one to someone else", "Built and tested with stand-ins. Switched off on this site with the rest of private payments"],
          ["Vault: verdict checks, caps, WARN parking, pause, NEAR and NEP-141 payouts, failure callback", "Built, testnet"],
          ["Registry: bonded reports, verifier rulings, disputes", "Built, testnet; redeployed 12 November 2026 with the open-report limit fix"],
          ["Agent with a real LLM through NEAR AI Cloud", "Built; ran on testnet on 9 November 2026"],
          ["Payment links with NEP-413 signatures", "Built, testnet and mainnet"],
          ["Pay from another chain through NEAR Intents", "Built; one real mainnet payment on 9 November 2026"],
          ["Pay a link from a NEAR wallet on mainnet", "Built and tested against a recorded transfer; not yet run with real funds"],
          ["Mainnet report registry", "Script written, not run"],
          ["Agent's AI model in a TEE: attestation and reply signatures checked", "Built; NVIDIA GPU evidence and reply signatures verified on 12 November 2026. Intel TDX quote not verified yet"],
          ["Demo vault locked (no full-access key)", "Done, 12 November 2026"],
          ["Notara's verdict-signing key in a TEE", "Planned"],
          ["Contract tests in NEAR Sandbox", "A smoke test of both contracts runs on every pull request. Wider tests are planned"],
          ["Gas-allowance monitoring for the agent key", "Planned"],
          ["Security audit", "Not done"],
        ]}
      />

      <H3>Report a problem</H3>
      <P>
        Open an issue on <A href="https://github.com/syther069/Notara/issues">GitHub</A>. Please don't include private keys or seed phrases.
      </P>
    </>
  );
}

const QA: [string, ReactNode][] = [
  ["Who can see a private invoice?", <>You, the one client it was made for, and Notara's server, which has to check the payment. When it's paid, NEAR Intents sees who pays whom and how much, but not what it's for. See <A key="a" href="/docs/privacy">Privacy and its limits</A>.</>],
  ["Is the whole payment hidden?", "No. The transfer on BNB Smart Chain is public: the client's wallet, the amount, the time and a one-time address. A later withdrawal is public too. Someone who compares amounts and times may still connect them."],
  // after-pilot
  ["Can I use private payments today?", <>Not on this site yet. They are built and tested with stand-ins, and stay switched off here until a real payment has proven them. The <A key="a" href="/private-demo">simulation</A> shows every step.</>],
  ["Is Notara a NEAR product?", "No. Notara is an independent project built on NEAR."],
  ["Does Notara hold my money?", "No. A payment goes straight to the merchant's account, or through NEAR Intents to it. A private payment is credited to the merchant's own NEAR Intents balance. An agent's money sits in its own vault contract, which only its rules can move."],
  ["Does Notara charge a fee?", "Notara adds no fee. NEAR network fees still apply, and a payment from another chain includes the NEAR Intents swap costs in its quote."],
  ["Which currency do merchants receive?", "USDC on NEAR. On mainnet that's native USDC; on testnet it's Circle's test USDC. Private invoices are credited in the same USDC, in a private balance."],
  ["Can customers pay from Ethereum, Solana or Bitcoin?", <>On mainnet, yes, through NEAR Intents. The list of tokens comes live from the 1Click API. See <A key="a" href="/docs/any-chain">Pay from any chain</A>.</>],
  ["Is there a testnet for cross-chain payments?", <>No. NEAR Intents has no testnet, so the <A key="a" href="/docs/mainnet-proof">mainnet proof</A> page links a real, small payment instead.</>],
  ["What does ALLOW guarantee?", "Nothing beyond 'no configured rule was triggered by the evidence collected'. It is not a guarantee that a recipient is safe."],
  ["What happens if Notara's data sources are down?", "The affected signal is marked unavailable and the result is at least WARN. Missing data is never treated as good news."],
  ["Can the agent change its own limits?", "No. Caps, pausing and approvals are owner methods, and the agent's key can only call request_payment."],
  ["Where are my profile details stored?", "Your name, picture, About and links are kept in this browser. A proven website is stored by Notara and shows to every customer."],
];

export function Faq() {
  return (
    <>
      <Lead>Short answers to the questions people ask first.</Lead>
      <div className="mt-8 divide-y divide-border/70 rounded-xl border border-border bg-surface">
        {QA.map(([q, a]) => (
          <details key={q} className="group px-4 py-1 [&_summary::-webkit-details-marker]:hidden">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-3 text-[15.5px] font-bold">
              {q}
              <span aria-hidden className="text-[20px] font-normal text-muted transition-transform group-open:rotate-45">
                +
              </span>
            </summary>
            <div className="pb-4 text-[15px] leading-[1.7] text-foreground/85">{a}</div>
          </details>
        ))}
      </div>
      <P>
        Not answered here? Read <A href="/docs/security">Security and limits</A>, or open an issue on <A href="https://github.com/syther069/Notara/issues">GitHub</A>.
      </P>
    </>
  );
}

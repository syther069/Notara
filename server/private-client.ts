// The client's sign-in: they prove control of the BNB Smart Chain wallet an invoice was made for, and see that invoice.
// The wallet signs a "Sign-In with Ethereum" text (EIP-4361), which moves nothing and names this site, so wallets can
// warn when another site shows it. We write the text, keep it encrypted in the browser and get only the signature
// back, so there is nothing to parse. A test pins the text to viem's own output.
// shortcut: ordinary wallets only. Contract wallets (EIP-1271) need a call to the chain, add it if clients ask.

import { randomBytes } from "node:crypto";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { recoverSigner } from "../agent/src/attest.ts";
import { SessionError } from "./private-session.ts";
import { claimChallenge, endSession, openChallenge, readInvoice, readSession, sealChallenge, startSession } from "./private-store.ts";

const BSC = 56;
const CHALLENGE_MS = 5 * 60_000;
const SESSION_MS = 8 * 3_600_000;

/** The address with its EIP-55 capitals, which the sign-in text requires. */
export function checksumAddress(address: string): string {
  const hex = address.slice(2).toLowerCase();
  const hash = Buffer.from(keccak_256(Buffer.from(hex))).toString("hex");
  return "0x" + [...hex].map((c, i) => (parseInt(hash[i], 16) >= 8 ? c.toUpperCase() : c)).join("");
}

export const clientMessage = (m: { origin: string; address: string; invoice: string; nonce: string; now: number; until: number }) =>
  `${new URL(m.origin).host} wants you to sign in with your Ethereum account:
${checksumAddress(m.address)}

Open your private Notara invoice. This signature can't move money.

URI: ${m.origin}
Version: 1
Chain ID: ${BSC}
Nonce: ${m.nonce}
Issued At: ${new Date(m.now).toISOString()}
Expiration Time: ${new Date(m.until).toISOString()}
Request ID: ${m.invoice}`;

interface Client {
  address: string;
  invoice: string;
}

/** `now` is for tests. */
export function privateClients(now: () => number = Date.now) {
  return {
    /** Starts a sign-in for one invoice. Says nothing about whether that invoice exists. `origin` is the page's own address. */
    async challenge(address: unknown, invoice: string, origin: string, previous?: string): Promise<{ id: string; message: string }> {
      if (previous) await endSession("client", previous);
      if (typeof address !== "string" || !/^0x[\da-f]{40}$/i.test(address)) throw new SessionError("bad_address");
      const until = now() + CHALLENGE_MS;
      const message = clientMessage({ origin, address, invoice, nonce: randomBytes(16).toString("hex"), now: now(), until });
      return { id: sealChallenge("client", { message, address: address.toLowerCase(), invoice }, until), message };
    },

    /** Finishes the sign-in. Undefined if the invoice isn't for this wallet or doesn't exist, which leaves nothing stored. */
    async open(id: string | undefined, signature: unknown): Promise<string | undefined> {
      const c = id ? openChallenge("client", id, now()) : undefined;
      if (!id || !c) throw new SessionError("challenge_expired");
      let signer: string | undefined;
      try {
        if (typeof signature === "string" && /^0x[\da-f]{130}$/i.test(signature)) signer = recoverSigner(c.message, signature);
      } catch {}
      if (signer !== c.address) throw new SessionError("bad_signature");
      if (!(await readInvoice(c.invoice, { payer: c.address }))) return undefined;
      if (!(await claimChallenge("client", id, c.until, now()))) throw new SessionError("challenge_expired");
      const session = await startSession("client", id, { address: c.address, invoice: c.invoice } satisfies Client, now() + SESSION_MS);
      if (!session) throw new SessionError("signed_out");
      return session;
    },

    /** Who is signed in, and for which invoice. `address` is who the browser thinks is connected: another one ends the session. */
    async signedIn(id: string | undefined, address: unknown): Promise<Client> {
      const s = id ? await readSession<Client>("client", id, now()) : undefined;
      if (!id || !s) throw new SessionError("signed_out");
      if (String(address).toLowerCase() === s.address) return s;
      await endSession("client", id);
      throw new SessionError("signed_out");
    },

    async close(id: string | undefined): Promise<void> {
      if (id) await endSession("client", id);
    },
  };
}

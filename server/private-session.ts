// A merchant's private session with NEAR Intents, which is what lets them read their own confidential balance.
// It is separate from connecting a wallet to Notara and from payment-link signatures (recipient "notara").
// The wallet signs an empty intent for intents.near, which proves control and moves nothing. The provider's
// tokens stay on this server, encrypted in the database (server/private-store.ts). The browser only holds a random id.
// The official Intents SDK is not a dependency: 0.99.0 brings about 550 packages with open advisories, and we
// need one nonce layout from it. A test pins our payload to that SDK's own output.

import { randomBytes } from "node:crypto";
import { baseDecode, baseEncode } from "near-api-js";
import { rpcQuery, RpcError, viewFunction } from "../passport/src/near.ts";
import { signatureMatches, signedText } from "./nep413.ts";
import { call, NEAR_USDC, OneClickError } from "./oneclick.ts";
import { changeSession, claimChallenge, endSession, openChallenge, readSession, saveTested, sealChallenge, startSession } from "./private-store.ts";

const VERIFIER = "intents.near";
const CHALLENGE_MS = 5 * 60_000;
const SESSION_MS = 8 * 3_600_000;
/** Refresh this long before the provider's expiry, so a token can't lapse on the way there. */
const EARLY_MS = 30_000;

const PROBLEMS = {
  bad_account: [400, "Use a NEAR mainnet account"],
  bad_address: [400, "Use a BNB Smart Chain wallet address"],
  bad_signature: [400, "The wallet signature doesn't match this request"],
  challenge_expired: [400, "This signing request has expired or was already used. Start again."],
  key_not_registered: [409, "This wallet key isn't registered with NEAR Intents yet"],
  key_not_owned: [403, "This wallet key isn't a full-access key of that NEAR account"],
  signed_out: [401, "Sign in with your wallet first"],
} as const;

export class SessionError extends Error {
  readonly status: number;
  constructor(readonly code: keyof typeof PROBLEMS) {
    super(PROBLEMS[code][1]);
    this.status = PROBLEMS[code][0];
  }
}

/** The three facts we read from NEAR mainnet. */
export interface Chain {
  salt(): Promise<string>;
  /** Whether intents.near accepts this key for the account. Accounts derived from a key need no registration. */
  registered(account: string, publicKey: string): Promise<boolean>;
  ownsKey(account: string, publicKey: string): Promise<boolean>;
}
export const mainnet: Chain = {
  salt: () => viewFunction("mainnet", VERIFIER, "current_salt"),
  registered: (account_id, public_key) => viewFunction("mainnet", VERIFIER, "has_public_key", { account_id, public_key }),
  ownsKey: async (account_id, public_key) => {
    try {
      return (await rpcQuery("mainnet", { request_type: "view_access_key", account_id, public_key })).permission === "FullAccess";
    } catch (e) {
      if (e instanceof RpcError && (/UNKNOWN_ACCESS_KEY|UNKNOWN_ACCOUNT/.test(e.cause_name) || /does not exist/.test(e.message))) return false;
      throw e;
    }
  },
};

/** Chain errors can name the account, so only a fixed error leaves this file. */
export const fromChain = async <T>(p: Promise<T>): Promise<T> => p.catch(() => { throw new OneClickError("unavailable"); });

/** intents.near's versioned nonce: tag, version 0, salt, then the deadline, start time (both ns) and 7 random bytes. */
export function encodeNonce(salt: string, deadline: number, start: number, random: Uint8Array = randomBytes(7)): Buffer {
  if (!/^[0-9a-f]{8}$/.test(salt) || random.length !== 7) throw new OneClickError("unavailable");
  const b = Buffer.alloc(32);
  b.set([0x56, 0x28, 0xf6, 0xc6, 0]);
  b.write(salt, 5, "hex");
  b.writeBigUInt64LE(BigInt(deadline) * 1_000_000n, 9);
  b.writeBigUInt64LE(BigInt(start) * 1_000_000n, 17);
  b.set(random, 25);
  return b;
}

/** The empty intent. No amounts, tokens or recipients: signing it can't move money. */
export const loginMessage = (account: string, deadline: number) =>
  JSON.stringify({ deadline: new Date(deadline).toISOString(), intents: [], signer_id: account });

export interface LoginRequest {
  message: string;
  /** base64 */
  nonce: string;
  recipient: string;
}

/** Checks the wallet's answer to exactly this request, and returns it in the provider's format. */
export function signedData(c: LoginRequest, answer: { publicKey: unknown; signature: unknown }) {
  const { publicKey, signature } = answer;
  try {
    if (typeof publicKey !== "string" || !publicKey.startsWith("ed25519:") || typeof signature !== "string") throw 0;
    // Wallets answer in base64. A few already use the "ed25519:<base58>" form.
    const bytes = signature.startsWith("ed25519:") ? baseDecode(signature.slice(8)) : Buffer.from(signature, "base64");
    if (!signatureMatches(signedText({ ...c, nonce: Buffer.from(c.nonce, "base64") }), publicKey, bytes)) throw 0;
    return { standard: "nep413", payload: { message: c.message, nonce: c.nonce, recipient: c.recipient }, public_key: publicKey, signature: `ed25519:${baseEncode(bytes)}` };
  } catch {
    throw new SessionError("bad_signature");
  }
}

interface Session {
  account: string;
  /** The key that signed in. */
  publicKey: string;
  /** The withdrawal test this merchant was last shown. */
  rehearsal?: LoginRequest;
  access: string;
  accessUntil: number;
  refresh: string;
}

const isAccount = (v: unknown): v is string =>
  typeof v === "string" && v.length >= 2 && v.length <= 64 && !v.endsWith(".testnet") && /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/.test(v);
const isToken = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isSeconds = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;

export function privateSessions(deps: { fetch?: typeof fetch; chain?: Chain; now?: () => number } = {}) {
  const chain = deps.chain ?? mainnet;
  const now = deps.now ?? Date.now;
  /** Concurrent reads in this process share one refresh. Two servers refreshing at once is harmless: the refresh token doesn't change. */
  const refreshing = new Map<string, Promise<Session>>();

  const get = (path: string, userToken?: string) => call(path, {}, { fetch: deps.fetch, userToken });
  const post = (path: string, body: object) => call(path, { method: "POST", body: JSON.stringify(body) }, { fetch: deps.fetch });
  const end = async (id: string): Promise<never> => {
    await endSession("merchant", id);
    throw new SessionError("signed_out");
  };
  const mine = async (id: string | undefined, account: unknown): Promise<Session> => {
    const s = id ? await readSession<Session>("merchant", id, now()) : undefined;
    if (!id || !s) throw new SessionError("signed_out");
    return s.account === account ? s : end(id);
  };
  const change = async (id: string, edit: (s: Session) => Session): Promise<Session> => {
    const s = await changeSession("merchant", id, now(), edit);
    if (!s) throw new SessionError("signed_out");
    return s;
  };

  function refresh(id: string, s: Session): Promise<Session> {
    const running = refreshing.get(id);
    if (running) return running;
    const next = (async () => {
      const r = (await post("/auth/refresh", { refreshToken: s.refresh }).catch((e) => {
        if (e instanceof OneClickError && (e.code === "unauthorized" || e.code === "rejected")) return end(id);
        throw e;
      })) as any;
      if (!isToken(r?.accessToken) || !isSeconds(r.expiresIn)) throw new OneClickError("malformed");
      const accessUntil = now() + r.expiresIn * 1000 - EARLY_MS;
      return change(id, (current) => ({ ...current, access: r.accessToken, accessUntil }));
    })().finally(() => refreshing.delete(id));
    refreshing.set(id, next);
    return next;
  }

  return {
    /** Starts a sign-in for this browser and ends the session it had. Returns the id for its cookie, which is the request itself, encrypted. */
    async challenge(account: unknown, previous?: string): Promise<LoginRequest & { id: string }> {
      if (previous) await endSession("merchant", previous);
      if (!isAccount(account)) throw new SessionError("bad_account");
      const salt = await fromChain(chain.salt());
      const until = now() + CHALLENGE_MS;
      const c = { message: loginMessage(account, until), nonce: encodeNonce(salt, until, now()).toString("base64"), recipient: VERIFIER };
      return { id: sealChallenge("merchant", { ...c, account }, until), ...c };
    },

    /** Finishes the sign-in. One attempt per challenge. Never registers a key: that needs its own wallet approval. */
    async open(id: string | undefined, answer: { publicKey: unknown; signature: unknown }): Promise<{ id: string; account: string }> {
      const c = id ? openChallenge("merchant", id, now()) : undefined;
      if (!id || !c) throw new SessionError("challenge_expired");
      const signed = signedData({ message: c.message, nonce: c.nonce, recipient: c.recipient }, answer);
      if (!(await claimChallenge("merchant", id, c.until, now()))) throw new SessionError("challenge_expired");
      if (!(await fromChain(chain.registered(c.account, signed.public_key))))
        throw new SessionError((await fromChain(chain.ownsKey(c.account, signed.public_key))) ? "key_not_registered" : "key_not_owned");
      const r = (await post("/auth/authenticate", { signedData: signed })) as any;
      if (!isToken(r?.accessToken) || !isToken(r.refreshToken) || !isSeconds(r.expiresIn) || !isSeconds(r.refreshExpiresIn)) throw new OneClickError("malformed");
      const t = now();
      const s: Session = { account: c.account, publicKey: signed.public_key, access: r.accessToken, accessUntil: t + r.expiresIn * 1000 - EARLY_MS, refresh: r.refreshToken };
      const session = await startSession("merchant", id, s, t + Math.min(SESSION_MS, r.refreshExpiresIn * 1000));
      // The merchant signed out or started again while we waited.
      if (!session) throw new SessionError("signed_out");
      return { id: session, account: c.account };
    },

    /** Who is signed in, for other private pages. `account` is who the browser thinks is connected. */
    signedIn: async (id: string | undefined, account: unknown): Promise<string> => (await mine(id, account)).account,

    /** The signed-in merchant's private USDC in base units. `account` is who the browser thinks is connected. */
    async balance(id: string | undefined, account: unknown): Promise<{ account: string; asset: string; available: string }> {
      let s = await mine(id, account);
      if (!id) throw new SessionError("signed_out");
      const read = () => get(`/account/balances?tokenIds=${encodeURIComponent(NEAR_USDC.assetId)}`, s.access);
      if (s.accessUntil <= now()) s = await refresh(id, s);
      const denied = (e: unknown) => e instanceof OneClickError && e.code === "unauthorized";
      const reply = (await read().catch(async (e) => {
        if (!denied(e)) throw e;
        s = await refresh(id, s);
        return read().catch((again) => (denied(again) ? end(id) : Promise.reject(again)));
      })) as any;
      // The merchant may have signed out while we waited.
      await mine(id, account);
      if (!Array.isArray(reply?.balances)) throw new OneClickError("malformed");
      const found = reply.balances.filter((b: any) => b?.tokenId === NEAR_USDC.assetId);
      const available = found.length ? found[0].available : "0";
      if (found.length > 1 || (found.length && found[0].source !== "private") || typeof available !== "string" || !/^(0|[1-9]\d{0,38})$/.test(available)) throw new OneClickError("malformed");
      return { account: s.account, asset: NEAR_USDC.assetId, available };
    },

    /** Remembers the withdrawal test this merchant is being shown. A newer one replaces it. */
    async rehearse(id: string | undefined, account: unknown, request: LoginRequest): Promise<void> {
      await mine(id, account);
      await change(id!, (s) => ({ ...s, rehearsal: request }));
    },

    /** Passes only if the key that signed in also signed the exact test shown here. One attempt. The signature isn't kept, only that this key passed. */
    async checkRehearsal(id: string | undefined, account: unknown, answer: { publicKey: unknown; signature: unknown }): Promise<void> {
      await mine(id, account);
      let shown: LoginRequest | undefined;
      const s = await change(id!, ({ rehearsal, ...rest }) => ((shown = rehearsal), rest));
      if (!shown) throw new SessionError("challenge_expired");
      if (signedData(shown, answer).public_key !== s.publicKey) throw new SessionError("bad_signature");
      await saveTested(s.account, s.publicKey, now());
    },

    /** Forgets the tokens here, and cancels a sign-in still being checked. The provider documents no way to revoke tokens, so they lapse there on their own. */
    async close(id: string | undefined): Promise<void> {
      if (id) await endSession("merchant", id);
    },
  };
}

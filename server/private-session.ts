// A merchant's private session with NEAR Intents, which is what lets them read their own confidential balance.
// It is separate from connecting a wallet to Notara and from payment-link signatures (recipient "notara").
// The wallet signs an empty intent for intents.near, which proves control and moves nothing. The provider's
// tokens stay in this process. The browser only holds a random id.
// The official Intents SDK is not a dependency: 0.99.0 brings about 550 packages with open advisories, and we
// need one nonce layout from it. A test pins our payload to that SDK's own output.
// shortcut: sessions live in one process, move them to encrypted database rows (CP-03) before a hosted launch.

import { randomBytes } from "node:crypto";
import { baseDecode, baseEncode } from "near-api-js";
import { rpcQuery, RpcError, viewFunction } from "../passport/src/near.ts";
import { signatureMatches, signedText } from "./nep413.ts";
import { call, NEAR_USDC, OneClickError } from "./oneclick.ts";

const VERIFIER = "intents.near";
const CHALLENGE_MS = 5 * 60_000;
const SESSION_MS = 8 * 3_600_000;
/** Refresh this long before the provider's expiry, so a token can't lapse on the way there. */
const EARLY_MS = 30_000;
const MAX_CHALLENGES = 5_000;

const PROBLEMS = {
  bad_account: [400, "Use a NEAR mainnet account"],
  bad_signature: [400, "The wallet signature doesn't match this request"],
  challenge_expired: [400, "This signing request has expired or was already used. Start again."],
  key_not_registered: [409, "This wallet key isn't registered with NEAR Intents yet"],
  key_not_owned: [403, "This wallet key isn't a full-access key of that NEAR account"],
  signed_out: [401, "Sign in to see your private balance"],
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
const mainnet: Chain = {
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
const fromChain = async <T>(p: Promise<T>): Promise<T> => p.catch(() => { throw new OneClickError("unavailable"); });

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
  /** The key that signed in, and the challenge it answered. */
  publicKey: string;
  from: string;
  /** The withdrawal test this merchant was last shown. */
  rehearsal?: LoginRequest;
  access: string;
  accessUntil: number;
  refresh: string;
  until: number;
  refreshing?: Promise<void>;
}

const isAccount = (v: unknown): v is string =>
  typeof v === "string" && v.length >= 2 && v.length <= 64 && !v.endsWith(".testnet") && /^(([a-z\d]+[-_])*[a-z\d]+\.)*([a-z\d]+[-_])*[a-z\d]+$/.test(v);
const isToken = (v: unknown): v is string => typeof v === "string" && v.length > 0;
const isSeconds = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v) && v > 0;
const newId = () => randomBytes(32).toString("base64url");

export function privateSessions(deps: { fetch?: typeof fetch; chain?: Chain; now?: () => number } = {}) {
  const chain = deps.chain ?? mainnet;
  const now = deps.now ?? Date.now;
  const challenges = new Map<string, LoginRequest & { account: string; until: number }>();
  const sessions = new Map<string, Session>();
  /** Sign-ins still waiting for the chain or the provider. */
  const opening = new Set<string>();

  const sweep = () => {
    for (const map of [challenges, sessions]) for (const [id, v] of map) if (v.until <= now()) map.delete(id);
    // Oldest first, so a flood of requests can't fill the memory.
    for (const id of challenges.keys()) if (challenges.size < MAX_CHALLENGES) break; else challenges.delete(id);
  };
  const get = (path: string, userToken?: string) => call(path, {}, { fetch: deps.fetch, userToken });
  const post = (path: string, body: object) => call(path, { method: "POST", body: JSON.stringify(body) }, { fetch: deps.fetch });
  const end = (id: string): never => {
    sessions.delete(id);
    throw new SessionError("signed_out");
  };

  /** Ends whatever this browser's cookie stands for, including a sign-in in progress or one whose new cookie hasn't arrived. */
  const drop = (id: string) => {
    challenges.delete(id);
    opening.delete(id);
    sessions.delete(id);
    for (const [k, s] of sessions) if (s.from === id) sessions.delete(k);
  };
  const mine = (id: string | undefined, account: unknown): Session => {
    const s = id ? sessions.get(id) : undefined;
    if (!id || !s) throw new SessionError("signed_out");
    return s.until <= now() || s.account !== account ? end(id) : s;
  };

  /** Concurrent reads share one refresh. The provider doesn't rotate the refresh token. */
  function refresh(id: string, s: Session): Promise<void> {
    return (s.refreshing ??= (async () => {
      const r = (await post("/auth/refresh", { refreshToken: s.refresh }).catch((e) => {
        if (e instanceof OneClickError && (e.code === "unauthorized" || e.code === "rejected")) end(id);
        throw e;
      })) as any;
      if (!isToken(r?.accessToken) || !isSeconds(r.expiresIn)) throw new OneClickError("malformed");
      s.access = r.accessToken;
      s.accessUntil = now() + r.expiresIn * 1000 - EARLY_MS;
    })().finally(() => (s.refreshing = undefined)));
  }

  return {
    /** Starts a sign-in for this browser and ends the session it had. Returns the id for its cookie. */
    async challenge(account: unknown, previous?: string): Promise<LoginRequest & { id: string }> {
      if (previous) drop(previous);
      if (!isAccount(account)) throw new SessionError("bad_account");
      const salt = await fromChain(chain.salt());
      sweep();
      const until = now() + CHALLENGE_MS;
      const c = { message: loginMessage(account, until), nonce: encodeNonce(salt, until, now()).toString("base64"), recipient: VERIFIER };
      const id = newId();
      challenges.set(id, { ...c, account, until });
      return { id, ...c };
    },

    /** Finishes the sign-in. One attempt per challenge. Never registers a key: that needs its own wallet approval. */
    async open(id: string | undefined, answer: { publicKey: unknown; signature: unknown }): Promise<{ id: string; account: string }> {
      const c = id ? challenges.get(id) : undefined;
      if (id) challenges.delete(id);
      if (!id || !c || c.until <= now()) throw new SessionError("challenge_expired");
      const signed = signedData({ message: c.message, nonce: c.nonce, recipient: c.recipient }, answer);
      opening.add(id);
      try {
        if (!(await fromChain(chain.registered(c.account, signed.public_key))))
          throw new SessionError((await fromChain(chain.ownsKey(c.account, signed.public_key))) ? "key_not_registered" : "key_not_owned");
        const r = (await post("/auth/authenticate", { signedData: signed })) as any;
        if (!isToken(r?.accessToken) || !isToken(r.refreshToken) || !isSeconds(r.expiresIn) || !isSeconds(r.refreshExpiresIn)) throw new OneClickError("malformed");
        // The merchant may have signed out or started again while we waited.
        if (!opening.has(id)) throw new SessionError("signed_out");
        const session = newId();
        const t = now();
        sessions.set(session, {
          account: c.account, publicKey: signed.public_key, from: id, access: r.accessToken, accessUntil: t + r.expiresIn * 1000 - EARLY_MS,
          refresh: r.refreshToken, until: t + Math.min(SESSION_MS, r.refreshExpiresIn * 1000),
        });
        return { id: session, account: c.account };
      } finally {
        opening.delete(id);
      }
    },

    /** Who is signed in, for other private pages. `account` is who the browser thinks is connected. */
    signedIn: (id: string | undefined, account: unknown): string => mine(id, account).account,

    /** The signed-in merchant's private USDC in base units. `account` is who the browser thinks is connected. */
    async balance(id: string | undefined, account: unknown): Promise<{ account: string; asset: string; available: string }> {
      const s = mine(id, account);
      if (!id) throw new SessionError("signed_out");
      const read = () => get(`/account/balances?tokenIds=${encodeURIComponent(NEAR_USDC.assetId)}`, s.access);
      if (s.accessUntil <= now()) await refresh(id, s);
      const denied = (e: unknown) => e instanceof OneClickError && e.code === "unauthorized";
      const reply = (await read().catch(async (e) => {
        if (!denied(e)) throw e;
        await refresh(id, s);
        return read().catch((again) => (denied(again) ? end(id) : Promise.reject(again)));
      })) as any;
      // The merchant may have signed out while we waited.
      if (sessions.get(id) !== s) throw new SessionError("signed_out");
      if (!Array.isArray(reply?.balances)) throw new OneClickError("malformed");
      const found = reply.balances.filter((b: any) => b?.tokenId === NEAR_USDC.assetId);
      const available = found.length ? found[0].available : "0";
      if (found.length > 1 || (found.length && found[0].source !== "private") || typeof available !== "string" || !/^(0|[1-9]\d{0,38})$/.test(available)) throw new OneClickError("malformed");
      return { account: s.account, asset: NEAR_USDC.assetId, available };
    },

    /** Remembers the withdrawal test this merchant is being shown. A newer one replaces it. */
    rehearse(id: string | undefined, account: unknown, request: LoginRequest): void {
      mine(id, account).rehearsal = request;
    },

    /** Passes only if the key that signed in also signed the exact test shown here. One attempt. The signature isn't kept. */
    checkRehearsal(id: string | undefined, account: unknown, answer: { publicKey: unknown; signature: unknown }): void {
      const s = mine(id, account);
      const shown = s.rehearsal;
      s.rehearsal = undefined;
      if (!shown) throw new SessionError("challenge_expired");
      if (signedData(shown, answer).public_key !== s.publicKey) throw new SessionError("bad_signature");
    },

    /** Forgets the tokens here. The provider documents no way to revoke them, so they lapse there on their own. */
    close(id: string | undefined): void {
      if (id) drop(id);
    },
  };
}

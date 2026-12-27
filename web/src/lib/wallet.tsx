// NEAR wallet connection via @hot-labs/near-connect (the connector recommended in NEAR's hackathon docs).
// Wallets run in sandboxed iframes; we only ask for testnet-capable wallets.
// The site never sees private keys: the wallet signs and sends the transaction itself.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { NearConnector } from "@hot-labs/near-connect";
import { sign } from "near-sign-verify";
import { api } from "./api";
import { EXPLORER, formatAsset } from "./format";
import { readLocal, removeLocal, writeLocal } from "./local";

const NETWORK = "testnet" as const;
type Net = "mainnet" | "testnet";
/** The network the visitor picked last time (header switch). Testnet by default. */
const savedNetwork = (): Net => {
  try {
    return localStorage.getItem("notara-network") === "mainnet" ? "mainnet" : NETWORK;
  } catch {
    return NETWORK;
  }
};
// NEAR Connect itself hides wallets without testnet support while on testnet. We add no network filter of our
// own: the manifest's "mainnet" flag is set by only a few wallets, so filtering on it hid HOT, MyNearWallet,
// OKX, Nightly and others. Every wallet in the manifest can send transactions.
const FEATURES = { signAndSendTransaction: true };
// WalletConnect needs a project id from cloud.reown.com, which this app doesn't have yet.
const EXCLUDED = ["wallet-connect"];
/** near-connect manifest id of the EVM option: MetaMask / WalletConnect sign NEAR transactions via evm-on-near.dev. */
export const EVM_WALLET_ID = "ethereum-wallets";

/** One wallet the visitor can connect with, as the NEAR Connect manifest describes it. */
export type WalletInfo = { id: string; name: string; icon: string; description: string; website: string };

type WalletState = {
  /** The wallets that can connect on that network, from the live manifest (empty until it has loaded). */
  walletsFor: (network: Net) => WalletInfo[];
  accountId: string | null;
  /** Which network the connected wallet is on. Payment links use mainnet; the vault demo uses testnet. */
  network: "mainnet" | "testnet";
  ready: boolean;
  busy: boolean;
  error: string | null;
  /** Open the wallet picker, or go straight to one wallet (e.g. "ethereum-wallets" for MetaMask & other EVM wallets). */
  /** Opens the wallet picker for that network (testnet by default), or goes straight to one wallet. */
  connect: (walletId?: string, network?: Net) => Promise<void>;
  disconnect: () => Promise<void>;
  /** Hides the last wallet error (after the person has read it). */
  clearError: () => void;
  /**
   * Sign a payment link with a NEAR mainnet wallet (NEP-413). `message` gets the signer's account and
   * returns the exact text to sign. Returns the token for the backend and the signer.
   */
  signLink: (message: (accountId: string) => Promise<string>, network?: "mainnet" | "testnet") => Promise<{ token: string; accountId: string }>;
  /** Sign a NEAR Intents message with the connected mainnet wallet. The caller must have checked what the text does (lib/signing.ts). */
  signPrivate: (request: (accountId: string) => Promise<{ message: string; nonce: string; recipient: string }>) => Promise<{ accountId: string; publicKey: string; signature: string }>;
  /** Sign and send one function call with the connected wallet, refusing if it is no longer on `from`. Returns the tx hash. */
  call: (contractId: string, methodName: string, args: object, gasTgas?: number, opts?: { network?: "mainnet" | "testnet"; deposit?: string; from?: string }) => Promise<string>;
  /** Pay USDC on NEAR (mainnet by default) straight from the user's wallet. Returns the tx hash and payer. */
  /** Send NEAR (yocto) from the connected wallet, e.g. to fund your own vault. Returns the tx hash. */
  sendNear: (receiver: string, yocto: string, network?: "mainnet" | "testnet") => Promise<string>;
  /** `memo` must be the invoice id: the server only counts a transfer whose memo names the link it pays. */
  payUsdc: (token: string, receiver: string, amount: string, memo: string, network?: "mainnet" | "testnet") => Promise<{ txHash: string; signerId: string }>;
};

const Ctx = createContext<WalletState>({
  accountId: null,
  network: NETWORK,
  ready: false,
  busy: false,
  error: null,
  walletsFor: () => [],
  connect: async () => {},
  disconnect: async () => {},
  clearError: () => {},
  signLink: async () => {
    throw new Error("Wallet not ready");
  },
  signPrivate: async () => {
    throw new Error("Wallet not ready");
  },
  call: async () => {
    throw new Error("Wallet not ready");
  },
  payUsdc: async () => {
    throw new Error("Wallet not ready");
  },
  sendNear: async () => {
    throw new Error("Wallet not ready");
  },
});

export const useWallet = () => useContext(Ctx);

export function WalletProvider({ children }: { children: ReactNode }) {
  const connectorRef = useRef<NearConnector | null>(null);
  const [accountId, showAccount] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [network, setNetwork] = useState<Net>(savedNetwork);
  const [manifest, setManifest] = useState<(WalletInfo & { testnet: boolean; sends: boolean })[]>([]);

  /** Signs out of the private balance, if this browser signed in to it. A failure keeps the marker, so the next change retries. */
  const ending = useRef<Promise<void> | null>(null);
  const endPrivate = useCallback(() => {
    if (!ending.current && readLocal(PRIVATE_KEY, false))
      ending.current = api
        .privateEnd()
        .catch((e) => {
          if (e?.status !== 404) throw e; // 404: the feature is off, so there is no session
        })
        .then(() => removeLocal(PRIVATE_KEY))
        .catch(() => setError("Your private balance may still be signed in, because Notara's server didn't confirm the sign-out. Check your connection, then disconnect again."))
        .finally(() => (ending.current = null));
    return ending.current;
  }, []);
  // Every account change goes through here, so no private session or pending signature outlives the wallet it came from.
  const who = useRef<string | null>(null);
  const changes = useRef(0);
  const setAccountId = useCallback((id: string | null) => {
    if (who.current !== id) {
      changes.current++;
      void endPrivate();
    }
    who.current = id;
    showAccount(id);
  }, [endPrivate]);

  const switchTo = useCallback(async (c: NearConnector, n: "mainnet" | "testnet") => {
    const switched = await ensureNetwork(c, n);
    if (switched) {
      setAccountId(null);
      setNetwork(n);
      // Remembered so a reload restores the session on the network the wallet is now connected to.
      try {
        localStorage.setItem("notara-network", n);
      } catch {}
    }
    return switched;
  }, [setAccountId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Loaded lazily so pages that never touch the wallet stay fast.
        const { NearConnector } = await import("@hot-labs/near-connect");
        const connector = new NearConnector({ network: savedNetwork(), features: FEATURES, excludedWallets: EXCLUDED });
        connectorRef.current = connector;
        connector.on("wallet:signIn", (t) => setAccountId(t.accounts[0]?.accountId ?? null));
        connector.on("wallet:signOut", () => setAccountId(null));
        // The wallet list is fetched from a CDN. If it never arrives, say so instead of leaving every
        // Connect button disabled with no reason.
        await Promise.race([
          connector.whenManifestLoaded,
          new Promise((_, reject) => setTimeout(() => reject(new Error("the list of wallets didn't load (network or ad blocker?)")), 15_000)),
        ]);
        if (!cancelled)
          setManifest(
            connector.wallets.map((w) => {
              const m = w.manifest;
              return { id: m.id, name: m.name, icon: m.icon, description: m.description, website: m.website, testnet: !!m.features?.testnet, sends: !!m.features?.signAndSendTransaction };
            }),
          );
        // Restore a previous session, if any.
        const existing = await connector.getConnectedWallet().catch(() => null);
        const restored = existing?.accounts?.[0]?.accountId;
        if (!cancelled && restored) {
          // A named account tells its network; follow it rather than show a .near account as "testnet".
          const own: Net | null = restored.endsWith(".testnet") ? "testnet" : restored.endsWith(".near") ? "mainnet" : null;
          if (own && own !== connector.network) {
            connector.network = own;
            setNetwork(own);
            try {
              localStorage.setItem("notara-network", own);
            } catch {}
          }
          // A reload is not an account change, so the private session survives it.
          who.current = restored;
          showAccount(restored);
        } else if (!cancelled) void endPrivate();
      } catch (e: any) {
        if (!cancelled) setError(`Wallets couldn't load: ${e?.message ?? e}. Reload the page to try again.`);
      } finally {
        if (!cancelled) setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // Each connect attempt gets a number. A newer attempt (the person picked another wallet, or tried again)
  // takes over: an older one that answers late can't overwrite it or leave "Waiting for your wallet…" on.
  const attempt = useRef(0);
  const connect = useCallback(async (walletId?: string, net: Net = network) => {
    const c = connectorRef.current;
    const mine = ++attempt.current;
    // Never a silent no-op: a press with no wallet support loaded says why.
    if (!c) {
      setError("Wallets couldn't load on this page. Reload the page to try again; an ad blocker can also stop the wallet list.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await switchTo(c, net);
      try {
        localStorage.setItem("notara-network", net);
      } catch {}
      // Same 2-minute limit as payments: a wallet that never answers must not keep the button spinning.
      const wallet = await walletAnswer(c.connect(walletId ? { walletId } : undefined), false, net);
      const accounts = await walletAnswer(wallet.getAccounts({ network: net }), false, net);
      if (mine !== attempt.current) return;
      const id = accounts[0]?.accountId ?? null;
      if (!id) setError(`That wallet has no NEAR ${net} account yet. Create one in the wallet, or pick ${net === "testnet" ? "Intear Wallet" : "HOT Wallet"}.`);
      setAccountId(id);
    } catch (e: any) {
      if (mine !== attempt.current) return;
      // Our own text says "reject", which would read as the person closing the wallet.
      const msg = e instanceof WalletTimeoutError ? e.message : friendlyWalletError(String(e?.message ?? e), net);
      if (msg) setError(msg);
    } finally {
      if (mine === attempt.current) setBusy(false);
    }
  }, [network, switchTo]);

  const disconnect = useCallback(async () => {
    setError(null);
    const ended = endPrivate();
    await connectorRef.current?.disconnect().catch(() => {});
    setAccountId(null);
    await ended;
  }, [endPrivate, setAccountId]);

  /** The connected wallet on that network, if it can sign messages, and its account. */
  const messageSigner = useCallback(async (net: Net) => {
    const c = connectorRef.current;
    if (!c) throw new Error("Wallet not ready");
    const switched = await switchTo(c, net);
    const existing = switched ? null : await c.getConnectedWallet().catch(() => null);
    const wallet = existing?.wallet ?? (await walletAnswer(c.connect(), false, net));
    if (!(wallet as any).manifest?.features?.signMessage)
      throw new Error(
        `${(wallet as any).manifest?.name ?? "This wallet"} can't sign messages, which this step needs (signed payment links, your own vault). ${net === "testnet" ? "On testnet, use Intear Wallet." : "Use HOT, Meteor, Intear or another NEAR wallet."}`,
      );
    const account = (existing?.accounts ?? (await wallet.getAccounts({ network: net })))[0]?.accountId;
    if (!account) throw new Error(`No ${net} account in this wallet`);
    setAccountId(account);
    return { wallet, account };
  }, [switchTo]);

  const signLink = useCallback(async (message: (accountId: string) => Promise<string>, net: "mainnet" | "testnet" = "mainnet") => {
    const { wallet, account } = await messageSigner(net);
    const token = await sign(await message(account), {
      signer: { signMessage: (p: any) => walletAnswer(wallet.signMessage({ ...p, network: net, signerId: account }), false, net) },
      recipient: "notara",
    });
    return { token, accountId: account };
  }, [messageSigner]);

  const signPrivate = useCallback<WalletState["signPrivate"]>(async (request) => {
    const { wallet, account } = await messageSigner("mainnet");
    await ending.current; // a sign-out still on its way would end the new session too
    const before = changes.current;
    // Without this marker a later disconnect couldn't tell there is a session to end.
    if (!writeLocal(PRIVATE_KEY, true)) throw new Error("Your browser is blocking storage for this site, which signing out safely needs. Allow it and try again.");
    const r = await request(account);
    const nonce = Uint8Array.from(atob(r.nonce), (c) => c.charCodeAt(0));
    const out = await walletAnswer(wallet.signMessage({ message: r.message, recipient: r.recipient, nonce, network: "mainnet", signerId: account }), false, "mainnet");
    if (out.accountId && out.accountId !== account) throw new Error(`Your wallet signed as ${out.accountId}, not ${account}. Switch the account in your wallet and try again.`);
    if (changes.current !== before) throw new Error("Your wallet was disconnected or changed while signing. Nothing was sent. Try again.");
    return { accountId: account, publicKey: out.publicKey, signature: out.signature };
  }, [messageSigner]);

  const payUsdc = useCallback(
    async (token: string, receiver: string, amount: string, memo: string, net: "mainnet" | "testnet" = "mainnet") => {
      const c = connectorRef.current;
      if (!c) throw new Error("Wallet not ready");
      const switched = await switchTo(c, net);
      const existing = switched ? null : await c.getConnectedWallet().catch(() => null);
      const wallet = existing?.wallet ?? (await c.connect());
      const signerId = (existing?.accounts ?? (await wallet.getAccounts({ network: net })))[0]?.accountId;
      if (!signerId) throw new Error(`No ${net} account in this wallet`);
      setAccountId(signerId);
      // Say it before the wallet opens, instead of letting the chain refuse it.
      const have = await ftBalance(net, token, signerId);
      if (have !== null && have < BigInt(amount))
        throw new Error(
          `${signerId} has ${formatAsset(have.toString(), token)}, and this needs ${formatAsset(amount, token)}.${net === "testnet" ? " Get free test USDC at faucet.circle.com (choose NEAR testnet)." : ""} Nothing was sent.`,
        );
      const fc = (methodName: string, args: object, deposit: string) => ({ type: "FunctionCall" as const, params: { methodName, args, gas: "30000000000000", deposit } });
      const out: any = await walletAnswer(
        wallet.signAndSendTransaction({
          network: net,
          signerId,
          receiverId: token,
          // Registers the merchant for USDC if needed (refunded if already registered), then pays.
          actions: [fc("storage_deposit", { account_id: receiver, registration_only: true }, "1250000000000000000000"), fc("ft_transfer", { receiver_id: receiver, amount, memo }, "1")],
        }),
        true,
        net,
      );
      if (out?.status?.Failure) throw txFailed(out, net, "The payment failed: ", "the network refused it");
      return { txHash: out?.transaction?.hash ?? out?.transaction_outcome?.id ?? "", signerId };
    },
    [switchTo],
  );

  const sendNear = useCallback(
    async (receiver: string, yocto: string, net: "mainnet" | "testnet" = NETWORK) => {
      const c = connectorRef.current;
      if (!c) throw new Error("Wallet not ready");
      const switched = await switchTo(c, net);
      const existing = switched || !accountId ? null : await c.getConnectedWallet().catch(() => null);
      const wallet = existing?.wallet ?? (await c.connect());
      const signerId = existing?.accounts?.[0]?.accountId ?? (await wallet.getAccounts({ network: net }))[0]?.accountId;
      if (!signerId) throw new Error("Connect a wallet first");
      setAccountId(signerId);
      const out: any = await walletAnswer(wallet.signAndSendTransaction({ network: net, signerId, receiverId: receiver, actions: [{ type: "Transfer", params: { deposit: yocto } }] }), true, net);
      if (out?.status?.Failure) throw txFailed(out, net, "The transfer failed: ", "the network refused it");
      return out?.transaction?.hash ?? out?.transaction_outcome?.id ?? "";
    },
    [accountId, switchTo],
  );

  const call = useCallback(
    async (contractId: string, methodName: string, args: object, gasTgas = 100, opts: { network?: "mainnet" | "testnet"; deposit?: string; from?: string } = {}) => {
      const c = connectorRef.current;
      if (!c) throw new Error("Wallet not ready");
      const net = opts.network ?? NETWORK;
      const switched = await switchTo(c, net);
      const existing = switched || !accountId ? null : await c.getConnectedWallet().catch(() => null);
      const wallet = existing?.wallet ?? (await c.connect());
      const signerId = existing?.accounts?.[0]?.accountId ?? (await wallet.getAccounts({ network: net }))[0]?.accountId;
      if (!signerId) throw new Error("Connect a wallet first");
      setAccountId(signerId);
      if (opts.from && signerId !== opts.from) throw new Error(`Your wallet is now on ${signerId}, not ${opts.from}. Nothing was sent.`);
      const out: any = await walletAnswer(
        wallet.signAndSendTransaction({
          network: net,
          signerId,
          receiverId: contractId,
          actions: [{ type: "FunctionCall", params: { methodName, args, gas: String(BigInt(gasTgas) * 10n ** 12n), deposit: opts.deposit ?? "0" } }],
        }),
        true,
        net,
      );
      if (out?.status?.Failure) throw txFailed(out, net, "", "Transaction failed on-chain");
      return out?.transaction?.hash ?? out?.transaction_outcome?.id ?? "";
    },
    [accountId, switchTo],
  );

  const clearError = useCallback(() => setError(null), []);
  const walletsFor = useCallback(
    (net: Net): WalletInfo[] => manifest.filter((w) => !EXCLUDED.includes(w.id) && w.sends && (net === "mainnet" || w.testnet)).map(({ testnet: _t, sends: _s, ...w }) => w),
    [manifest],
  );
  const value = useMemo(
    () => ({ accountId, network, ready, busy, error, walletsFor, connect, disconnect, clearError, signLink, signPrivate, call, payUsdc, sendNear }),
    [accountId, network, ready, busy, error, walletsFor, connect, disconnect, clearError, signLink, signPrivate, call, payUsdc, sendNear],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const RPC = { mainnet: "https://rpc.mainnet.fastnear.com", testnet: "https://rpc.testnet.fastnear.com" } as const;
const WALLET_WAIT_MS = 120_000;
const PRIVATE_KEY = "notara-private-session";

/**
 * Some wallets never answer: Nightly on testnet loses a failed send inside its extension, so the promise
 * never settles and the button would spin forever. Stop waiting after 2 minutes and say what to do.
 */
/** The wallet never answered: the outcome is unknown (it may still have sent the transaction). */
export class WalletTimeoutError extends Error {}

function walletAnswer<T>(p: Promise<T>, sends: boolean, net: Net): Promise<T> {
  const tryOther = net === "testnet" ? " On testnet, Intear Wallet works well." : "";
  let t: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    t = setTimeout(
      () =>
        reject(
          new WalletTimeoutError(
            sends
              ? `Your wallet didn't answer within 2 minutes. Check your wallet's activity before you try again, in case it went through.${tryOther}`
              : `Your wallet didn't answer within 2 minutes. If it shows a request, approve or reject it there, then try again.${tryOther}`,
          ),
        ),
      WALLET_WAIT_MS,
    );
  });
  return Promise.race([p, timeout]).finally(() => clearTimeout(t));
}

/**
 * What to tell the person when connecting fails, in plain words, or null when they simply closed the wallet.
 * MetaMask refuses a new request while an older one is still open in the extension ("Connection declined").
 */
export function friendlyWalletError(msg: string, net: Net): string | null {
  if (/user (rejected|cancel)|reject|cancel|closed|dismiss/i.test(msg) && !/declined|pending|previous request|already/i.test(msg)) return null;
  if (/declined|pending|previous request|already processing|-32002/i.test(msg))
    return "Your wallet still has an earlier request open. Open the wallet (for MetaMask, click its icon in the toolbar), approve or reject that request, then connect again.";
  if (/popup|blocked/i.test(msg)) return "Your browser blocked the wallet's window. Allow pop-ups for this site, then connect again.";
  if (/network|chain/i.test(msg) && /unsupported|mismatch|switch/i.test(msg))
    return `That wallet isn't on NEAR ${net}. Switch it to ${net} in the wallet, or pick ${net === "testnet" ? "Intear Wallet" : "HOT Wallet"}.`;
  return msg;
}

/** A transaction that reached NEAR and failed there: the plain reason, plus the tx and NEAR's raw error for details. */
export class TxFailedError extends Error {
  constructor(message: string, readonly txUrl: string | null, readonly raw: string) {
    super(message);
  }
}
function txFailed(out: any, net: Net, prefix: string, fallback: string): TxFailedError {
  const hash = out?.transaction?.hash ?? out?.transaction_outcome?.id;
  const raw = JSON.stringify(out.status.Failure, null, 1);
  return new TxFailedError(`${prefix}${failureReason(out.status.Failure, net, fallback)}`, hash ? `${EXPLORER[net]}/txns/${hash}` : null, raw);
}

/** Plain-language reason for a failed transaction (the contract's panic text, or NEAR's error kind). */
function failureReason(failure: unknown, net: Net, fallback: string): string {
  const s = JSON.stringify(failure);
  const faucet = net === "testnet" ? " Get free test USDC at faucet.circle.com (choose NEAR testnet)." : "";
  if (/is not registered/.test(s)) return `Your account has no USDC yet.${faucet}`;
  if (/doesn't have enough balance/.test(s)) return `Your account doesn't have enough USDC.${faucet}`;
  if (/NotEnoughBalance|LackBalanceForState/.test(s)) return "Your account doesn't have enough NEAR for this and its gas.";
  return s.match(/Smart contract panicked: ([^"\\]+)/)?.[1] ?? fallback;
}

/** The payer's token balance, or null if it can't be read (then the wallet and chain decide). */
export async function ftBalance(net: Net, token: string, account: string): Promise<bigint | null> {
  try {
    const args = btoa(JSON.stringify({ account_id: account }));
    const r = await fetch(RPC[net], {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "call_function", finality: "optimistic", account_id: token, method_name: "ft_balance_of", args_base64: args } }),
    }).then((x) => x.json());
    if (!r.result) return null;
    return BigInt(JSON.parse(new TextDecoder().decode(new Uint8Array(r.result.result))));
  } catch {
    return null;
  }
}

/** Payment links are signed on mainnet; the vault lives on testnet. Returns true if it had to switch. */
async function ensureNetwork(c: NearConnector, network: "mainnet" | "testnet"): Promise<boolean> {
  if (c.network === network) return false;
  await c.disconnect().catch(() => {});
  c.features = FEATURES;
  c.network = network;
  return true;
}

/** The account's NEAR balance in yoctoNEAR, or null if it can't be read. */
export async function nearBalance(net: Net, account: string): Promise<bigint | null> {
  try {
    const r = await fetch(RPC[net], {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "query", params: { request_type: "view_account", finality: "optimistic", account_id: account } }),
    }).then((x) => x.json());
    return r.result?.amount ? BigInt(r.result.amount) : null;
  } catch {
    return null;
  }
}

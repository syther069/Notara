// Everything the screen tests need: Notara's real server with the built website, a real browser, and stand-ins for the
// outside world. NEAR, NEAR Intents, BNB Smart Chain and both wallets are played by this file, with throwaway keys.
//  - The server runs in this process, so a test can change what the outside says while a page is open.
//  - Real payments and withdrawals are switched on here. So an address this file doesn't know is an error, on the server
//    and in the browser, and nothing ever leaves the computer.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync } from "node:fs";
import { createServer } from "node:http";
import { registerHooks } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { KeyPair } from "near-api-js";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";

if (!existsSync(new URL("../web/dist/index.html", import.meta.url))) throw new Error("Build the website first: npm run web:build");

delete process.env.DATABASE_URL;
Object.assign(process.env, {
  VERCEL: "1", // index.ts must not start its own listener
  NOTARA_DATA_DIR: mkdtempSync(join(tmpdir(), "notara-screens-")),
  NOTARA_DATA_KEY: randomBytes(32).toString("base64"),
  ONECLICK_JWT: "SYNTHETIC-PARTNER-KEY",
});
const SWITCHES = { NOTARA_CONFIDENTIAL: "1", NOTARA_PAUSE_DEPOSITS: "0", NOTARA_REAL_PAYMENTS: "1", NOTARA_REAL_WITHDRAWALS: "1" };
/** Private payments on, as they would be for a pilot, or off, as on the public site. */
export const privatePayments = (on: boolean) => {
  for (const [k, v] of Object.entries(SWITCHES)) on ? (process.env[k] = v) : delete process.env[k];
};

// ---- the outside world, as the server sees it

// The server trusts one key for quotes, which is written into NEAR Intents' library. Here, and only here, the stand-in's
// key takes its place while that library loads. The check itself is the real one.
const REAL_KEY = "ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc";
registerHooks({
  load(url, context, next) {
    const file = next(url, context);
    if (!url.endsWith("/one-click-sdk-typescript/dist/index.mjs")) return file;
    const parts = String(file.source).split(REAL_KEY);
    assert.equal(parts.length, 2, "the library no longer holds its key in one place");
    return { ...file, source: `${parts[0]}" + globalThis.standInKey + "${parts[1]}` };
  },
});
const providerKey = KeyPair.fromRandom("ed25519");
(globalThis as any).standInKey = providerKey.getPublicKey().toString();

const { fakeProvider, TX } = await import("../server/test/fake-provider.ts");
const { BSC_USDT, NEAR_USDC } = await import("../server/oneclick.ts");
const { signedText } = await import("../server/nep413.ts");
/** NEAR Intents. `status` is what it says about withdrawals. */
export const provider = fakeProvider(Date.now, providerKey);

interface Payment { route: any; word: string; tx?: string; sender?: string }
/** Payments by their one-time address. `word` is what NEAR Intents says about each. */
const payments = new Map<string, Payment>();
const chain = new Map<string, unknown>();
/** Keys that intents.near knows, as "account key". */
const registered = new Set<string>();
const balances = new Map<string, string>();

const topic = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}`;
provider.onQuote = (reply) => {
  const { depositMode: _, ...route } = reply.quoteRequest;
  if (route.recipientType !== "CONFIDENTIAL_INTENTS") return;
  // A client's price: exact USDC out, and about one percent more USDT in.
  const amountIn = `${(BigInt(route.amount) * 101n) / 100n}000000000000`;
  const depositAddress = `0x${randomBytes(20).toString("hex")}`;
  reply.quoteRequest = route;
  reply.quote = {
    amountIn, amountInFormatted: "", amountInUsd: "", minAmountIn: amountIn, amountOut: route.amount, amountOutFormatted: "", amountOutUsd: "", minAmountOut: route.amount, timeEstimate: 60,
    ...(!route.dry && { depositAddress, deadline: route.deadline, timeWhenInactive: new Date(Date.now() + 86_400_000).toISOString() }),
  };
  if (!route.dry) payments.set(depositAddress, { route, word: "PENDING_DEPOSIT" });
};

/** What the newest payment of this client looks like from outside. */
export const latest = () => [...payments.entries()].at(-1)!;
/** From now on NEAR Intents reports this about the newest payment. */
export const providerSays = (word: string) => void (latest()[1].word = word);

/** NEAR Intents' payout for a withdrawal is now on BNB Smart Chain: this much USDT, to this address. */
export function payOut(to: string, units: bigint) {
  const block = `0x${randomBytes(32).toString("hex")}`;
  chain.set(TX, { transactionHash: TX, status: "0x1", blockHash: block, logs: [{ address: BSC_USDT.contractAddress, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", topic(BSC_USDT.contractAddress), topic(to)], data: `0x${units.toString(16).padStart(64, "0")}` }] });
  chain.set(block, { hash: block, timestamp: `0x${Math.floor(Date.now() / 1000).toString(16)}` });
}

/** NEAR itself, for the server and for the balance in a page's header. */
function near(p: any) {
  if (p.request_type === "view_access_key") return { result: { permission: "FullAccess" } };
  if (p.request_type === "view_account") return { result: { amount: "1", locked: "0", code_hash: "11111111111111111111111111111111", storage_usage: 1, block_height: 1 } };
  const args = p.args_base64 ? JSON.parse(Buffer.from(p.args_base64, "base64").toString()) : {};
  const value = p.method_name === "current_salt" ? "252812b3" : p.method_name === "has_public_key" ? registered.has(`${args.account_id} ${args.public_key}`) : null;
  return { result: { result: [...Buffer.from(JSON.stringify(value))] } };
}

globalThis.fetch = (async (input: any, init: any = {}) => {
  const url = new URL(String(input));
  const body = init.body ? JSON.parse(init.body) : {};
  if (url.hostname === "bsc-dataseed.bnbchain.org") return Response.json({ result: body.method === "eth_call" ? topic("0x0") : (chain.get(body.params[0]) ?? null) });
  if (url.hostname === "rpc.mainnet.fastnear.com") return Response.json(near(body.params));
  if (url.hostname === "tx.main.fastnear.com") return Response.json({ account_txs: [{ transaction_hash: "h", tx_block_timestamp: "1700000000000000000" }], txs_count: 50 });
  if (url.hostname === "1click.chaindefuser.com") {
    if (url.pathname.endsWith("/auth/authenticate")) {
      const account = JSON.parse(body.signedData.payload.message).signer_id;
      return Response.json({ accessToken: account, refreshToken: account, expiresIn: 3600, refreshExpiresIn: 2_592_000 });
    }
    if (url.pathname.endsWith("/account/balances")) {
      const account = new Headers(init.headers).get("authorization")!.replace("Bearer ", "");
      return Response.json({ balances: [{ tokenId: NEAR_USDC.assetId, available: balances.get(account) ?? "0", source: "private" }] });
    }
    const depositAddress = url.searchParams.get("depositAddress")!;
    const payment = payments.get(depositAddress);
    if (url.pathname.endsWith("/status") && payment) {
      const { dry: _, ...quoteRequest } = payment.route;
      return Response.json({
        status: payment.word, quoteResponse: { quoteRequest, quote: { depositAddress } },
        swapDetails: payment.word === "SUCCESS" ? { amountOut: quoteRequest.amount, originChainTxHashes: [{ hash: payment.tx, explorerUrl: "" }] } : {},
      });
    }
    return provider.fetch(input, init);
  }
  throw new Error(`The server asked for ${url.host}, which these tests don't know`);
}) as typeof fetch;

// ---- the server and the browser

const { app } = await import("../server/index.ts");
const { rows } = await import("../server/db.ts");
export { rows };
const server = createServer(app).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
export const SITE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
/** Installed on Windows and on GitHub's machines, so nothing is downloaded. It starts with an empty profile. */
const browser: Browser = await chromium.launch({ channel: "msedge" });
export const stop = async () => {
  await browser.close();
  server.close();
};

// ---- people

const ANDROID = "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const PHONE = { width: 375, height: 812 }, DESK = { width: 1280, height: 800 };
/** Hosts a page may ask for and doesn't get: a font, and the public list of NEAR wallets, which is answered below. */
const KNOWN = ["fonts.googleapis.com"];

export interface Person {
  page: Page;
  context: BrowserContext;
  /** Every address this browser asked for. */
  asked: string[];
  /** What went wrong in the page, or was asked of a host nobody expected. */
  trouble: string[];
}
const people: Person[] = [];

/** A new browser profile with nothing in it. */
export async function person(size: "phone" | "desk" = "phone", prepare?: (c: BrowserContext) => Promise<void>): Promise<Person> {
  const context = await browser.newContext({ viewport: size === "phone" ? PHONE : DESK, hasTouch: size === "phone", isMobile: size === "phone", ...(size === "phone" && { userAgent: ANDROID }), reducedMotion: "reduce", locale: "en-US" });
  context.setDefaultTimeout(process.env.CI ? 30_000 : 10_000);
  const asked: string[] = [], trouble: string[] = [];
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === SITE) return route.continue();
    const answer = (json: unknown) => route.fulfill({ json, headers: { "access-control-allow-origin": "*" } });
    if (url.pathname.endsWith("/repository/manifest.json")) return answer({ wallets: [], version: "1.0.0" });
    if (url.host === "rpc.mainnet.fastnear.com") return answer(near(route.request().postDataJSON().params));
    if (!KNOWN.includes(url.host)) trouble.push(`asked for ${url.host}`);
    return route.abort();
  });
  // tsx wraps functions in this helper, and the ones sent to the page need it there too.
  await context.addInitScript("globalThis.__name = (f) => f");
  // Nobody can click in the browser's print window. This only notes that the page asked for it.
  await context.addInitScript(() => void (window.print = () => document.documentElement.setAttribute("data-asked-to-print", "")));
  await prepare?.(context);
  const page = await context.newPage();
  await page.clock.install();
  page.on("request", (r) => asked.push(r.url()));
  page.on("pageerror", (e) => trouble.push(e.message));
  const who = { page, context, asked, trouble };
  people.push(who);
  return who;
}

let made = 0;
/** A business with its own NEAR wallet. The wallet signs for real, with a key made for this test. */
export async function business(size: "phone" | "desk" = "desk", balance = "250000000") {
  const account = `studio${++made}.example.near`;
  const key = KeyPair.fromRandom("ed25519"), publicKey = key.getPublicKey().toString();
  balances.set(account, balance);
  /** The texts and transactions this wallet approved. */
  const approved: any[] = [];
  /** With `silent`, the wallet is asked to connect and never answers. */
  const wallet = { silent: false, asked: 0 };
  const who = await person(size, async (c) => {
    await c.exposeFunction("nearWallet", (what: "connect" | "sign" | "send", p: any) => {
      if (what === "connect") return ++wallet.asked && wallet.silent ? new Promise(() => {}) : undefined;
      approved.push(p);
      if (what === "send") {
        const [{ params: { methodName, args } }] = p.actions;
        assert.deepEqual([p.receiverId, methodName], ["intents.near", "add_public_key"], "the only transaction this app may ask for here");
        registered.add(`${account} ${args.public_key}`);
        return { transaction: { hash: "stand-in" }, status: { SuccessValue: "" } };
      }
      const text = signedText({ message: p.message, recipient: p.recipient, nonce: Buffer.from(p.nonce) });
      return { accountId: account, publicKey, signature: Buffer.from(key.sign(text).signature).toString("base64") };
    });
    await c.addInitScript(({ accountId, publicKey }) => {
      const ask = (window as any).nearWallet;
      const yes = { signMessage: true, signTransaction: true, signAndSendTransaction: true, signAndSendTransactions: true, signInWithoutAddKey: true, mainnet: true, testnet: true };
      const detail = {
        manifest: { id: "stand-in", name: "Stand-in Wallet", icon: "data:image/gif;base64,R0lGODlhAQABAAAAACw=", description: "", website: "", version: "1.0.0", type: "injected", permissions: {}, features: yes },
        signIn: async () => (await ask("connect"), [{ accountId, publicKey }]), getAccounts: async () => [{ accountId, publicKey }], signOut: async () => {},
        // The nonce is a typed array, which can't leave the page as it is.
        signMessage: (p: any) => ask("sign", { ...p, nonce: Array.from(p.nonce) }),
        signAndSendTransaction: (p: any) => ask("send", p),
      };
      window.addEventListener("near-selector-ready", () => window.dispatchEvent(new CustomEvent("near-wallet-injected", { detail })));
    }, { accountId: account, publicKey });
  });
  return { ...who, account, approved, wallet };
}

/** A client with a BNB Smart Chain wallet that holds enough USDT and BNB. */
export async function client(size: "phone" | "desk" = "phone") {
  const key = secp256k1.utils.randomSecretKey();
  const address = `0x${Buffer.from(keccak_256(secp256k1.getPublicKey(key, false).slice(1)).slice(-20)).toString("hex")}`;
  const wallet = {
    connected: false, chain: "0x1", usdt: 500n * 10n ** 18n,
    /** What this person does when the wallet asks for the payment. */
    onPay: "confirm" as "confirm" | "reject" | "break",
    /** Whose money really moves. Another address when someone pays from elsewhere. */
    paysFrom: address,
    sent: [] as any[],
  };
  const answer = (method: string, params: any[]): unknown => {
    switch (method) {
      case "eth_requestAccounts": wallet.connected = true; return [address];
      case "eth_accounts": return wallet.connected ? [address] : [];
      case "eth_chainId": return wallet.chain;
      case "wallet_switchEthereumChain": wallet.chain = params[0].chainId; return null;
      case "personal_sign": {
        const text = Buffer.from(params[0].slice(2), "hex");
        const hash = keccak_256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${text.length}`), text]));
        const s = secp256k1.sign(hash, key, { prehash: false, format: "recovered" });
        return `0x${Buffer.from(s.slice(1)).toString("hex")}${(27 + s[0]).toString(16)}`;
      }
      case "eth_call": return `0x${(params[0].data.endsWith(address.slice(2)) ? wallet.usdt : 0n).toString(16)}`;
      case "eth_estimateGas": return "0xea60";
      case "eth_gasPrice": return "0x5f5e100";
      case "eth_getBalance": return `0x${(10n ** 16n).toString(16)}`;
      case "eth_sendTransaction": {
        if (wallet.onPay === "reject") throw Object.assign(new Error("User rejected"), { code: 4001 });
        if (wallet.onPay === "break") throw new Error("Internal error");
        const [sent] = params, to = `0x${sent.data.slice(34, 74)}`;
        const payment = payments.get(to);
        assert.ok(payment, "money must only go to an address NEAR Intents gave");
        wallet.sent.push(sent);
        const [tx, block] = [`0x${randomBytes(32).toString("hex")}`, `0x${randomBytes(32).toString("hex")}`];
        chain.set(tx, { transactionHash: tx, status: "0x1", blockHash: block, logs: [{ address: BSC_USDT.contractAddress, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", topic(wallet.paysFrom), topic(to)], data: `0x${sent.data.slice(74)}` }] });
        chain.set(block, { hash: block, timestamp: `0x${Math.floor(Date.now() / 1000).toString(16)}` });
        Object.assign(payment, { tx, word: "PROCESSING" });
        return tx;
      }
    }
    throw new Error(`The page asked the wallet for ${method}`);
  };
  const who = await person(size, async (c) => {
    await c.exposeFunction("evmWallet", (method: string, params: any[] = []) => {
      try {
        return { ok: answer(method, params) };
      } catch (e: any) {
        return { message: e.message, code: e.code };
      }
    });
    await c.addInitScript(() => {
      (window as any).ethereum = {
        on() {}, removeListener() {},
        request: async ({ method, params }: any) => {
          const r = await (window as any).evmWallet(method, params);
          if (!("ok" in r)) throw Object.assign(new Error(r.message), { code: r.code });
          return r.ok;
        },
      };
    });
  });
  return { ...who, address, wallet };
}

/** Starts a test with no requests counted, because everyone here shares one address. */
export async function fresh() {
  privatePayments(true);
  provider.status = "PENDING_DEPOSIT";
  chain.delete(TX);
  await rows("delete from private_counts").catch(() => {}); // no tables yet
}

/** Closes everyone's browser. Fails if a page had an error, or asked for a host nobody expected. */
export async function leave() {
  const all = people.splice(0);
  await Promise.all(all.map((p) => p.context.close()));
  assert.deepEqual(all.flatMap((p) => p.trouble), []);
}

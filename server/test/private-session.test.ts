import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { KeyPair, baseEncode } from "near-api-js";
import { signedText } from "../nep413.ts";
import { NEAR_USDC } from "../oneclick.ts";
import { encodeNonce, loginMessage, privateSessions, signedData, type Chain } from "../private-session.ts";
import { testedKey } from "../private-store.ts";

// Everything here is synthetic: throwaway keys, a fake provider, a fake chain and an empty database. No network.
delete process.env.DATABASE_URL;
process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-session-"));
const T0 = Date.parse("2026-12-22T12:00:00.000Z");
const HOUR = 3_600_000;

function world(o: { registered?: boolean; owned?: boolean; available?: Record<string, unknown> } = {}) {
  const w = {
    now: T0,
    calls: [] as { path: string; auth: string | null; key: string | null; body: any }[],
    /** Access tokens the provider currently accepts, by account. */
    live: new Map<string, string>(),
    refreshable: true,
    available: { "alice.near": "10000000", "bob.near": "7", ...o.available } as Record<string, unknown>,
    /** Runs before the provider answers, to interleave a logout. */
    before: async (_path: string) => {},
    override: undefined as ((path: string) => Response | undefined) | undefined,
  };
  let n = 0;
  const issue = (account: string) => {
    const t = `access-${account}-${++n}`;
    w.live.set(t, account);
    return t;
  };
  const provider = (async (url: string, init: RequestInit) => {
    const u = new URL(url);
    const headers = new Headers(init.headers);
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const path = u.pathname.replace("/v0", "");
    w.calls.push({ path, auth: headers.get("authorization"), key: headers.get("x-api-key"), body });
    await w.before(path);
    const forced = w.override?.(path);
    if (forced) return forced;
    if (path === "/auth/authenticate") {
      const account = JSON.parse(body.signedData.payload.message).signer_id;
      return Response.json({ accessToken: issue(account), refreshToken: `refresh-${account}`, expiresIn: 3600, refreshExpiresIn: 2_592_000 });
    }
    if (path === "/auth/refresh") return w.refreshable ? Response.json({ accessToken: issue(body.refreshToken.replace("refresh-", "")), expiresIn: 3600 }) : new Response("{}", { status: 401 });
    assert.equal(u.searchParams.get("tokenIds"), NEAR_USDC.assetId);
    const account = w.live.get(String(headers.get("authorization")).replace("Bearer ", ""));
    if (!account) return new Response("{}", { status: 401 });
    const available = w.available[account];
    return Response.json({ balances: available === undefined ? [] : [{ tokenId: NEAR_USDC.assetId, available, source: "private" }] });
  }) as unknown as typeof fetch;
  const chain: Chain = { salt: async () => "e110f317", registered: async () => o.registered ?? true, ownsKey: async () => o.owned ?? true };
  return Object.assign(w, { sessions: privateSessions({ fetch: provider, chain, now: () => w.now }) });
}
type World = ReturnType<typeof world>;

/** What a wallet returns for the sign-in request. */
function walletSigns(c: { message: string; nonce: string; recipient: string }, key = KeyPair.fromRandom("ed25519")) {
  const hash = signedText({ message: c.message, nonce: Buffer.from(c.nonce, "base64"), recipient: c.recipient });
  return { publicKey: key.getPublicKey().toString(), signature: Buffer.from(key.sign(hash).signature).toString("base64") };
}
async function signIn(w: World, account: string) {
  const c = await w.sessions.challenge(account);
  return (await w.sessions.open(c.id, walletSigns(c))).id;
}

test("one merchant's session never returns or refreshes another merchant's balance", async () => {
  const w = world();
  const [alice, bob] = await Promise.all([signIn(w, "alice.near"), signIn(w, "bob.near")]);
  assert.notEqual(alice, bob);
  const read = () => Promise.all([w.sessions.balance(alice, "alice.near"), w.sessions.balance(bob, "bob.near")]);
  assert.deepEqual((await read()).map((b) => b.available), ["10000000", "7"]);
  // Both access tokens expire together, so both refresh at the same time.
  w.now += HOUR + 1;
  w.live.clear();
  assert.deepEqual((await read()).map((b) => b.available), ["10000000", "7"]);
  for (const c of w.calls.filter((c) => c.path === "/account/balances")) assert.match(c.auth!, /^Bearer access-(alice|bob)\.near-\d+$/);
  assert.ok(w.calls.every((c) => c.key === null), "the partner key is never sent with a merchant's session");
});

test("asking for a different account ends the session", async () => {
  const w = world();
  const alice = await signIn(w, "alice.near");
  await assert.rejects(w.sessions.balance(alice, "bob.near"), { code: "signed_out" });
  await assert.rejects(w.sessions.balance(alice, "alice.near"), { code: "signed_out" });
  assert.equal(w.calls.filter((c) => c.path === "/account/balances").length, 0);
});

test("after logout nothing is readable, even for a request already in flight, and a new login works", async () => {
  const w = world();
  const first = await signIn(w, "alice.near");
  w.before = async (path) => { if (path === "/account/balances") await w.sessions.close(first); };
  await assert.rejects(w.sessions.balance(first, "alice.near"), { code: "signed_out" });
  w.before = async () => {};
  await assert.rejects(w.sessions.balance(first, "alice.near"), { code: "signed_out" });
  const second = await signIn(w, "alice.near");
  assert.notEqual(second, first);
  assert.equal((await w.sessions.balance(second, "alice.near")).available, "10000000");
});

test("signing out or starting again cancels a sign-in that is still being checked", async () => {
  const w = world();
  for (const interrupt of [(id: string) => w.sessions.close(id), (id: string) => w.sessions.challenge("bob.near", id)]) {
    const c = await w.sessions.challenge("alice.near");
    w.before = async (path) => { if (path === "/auth/authenticate") await interrupt(c.id); };
    await assert.rejects(w.sessions.open(c.id, walletSigns(c)), { code: "signed_out" });
    w.before = async () => {};
  }
  // The sign-in finished, but the browser signed out before it received the new cookie.
  const c = await w.sessions.challenge("alice.near");
  const { id } = await w.sessions.open(c.id, walletSigns(c));
  await w.sessions.close(c.id);
  await assert.rejects(w.sessions.balance(id, "alice.near"), { code: "signed_out" });
});

test("a withdrawal rehearsal counts only for the merchant, key and text it was issued to, once", async () => {
  const w = world();
  const key = KeyPair.fromRandom("ed25519");
  const c = await w.sessions.challenge("alice.near");
  const { id } = await w.sessions.open(c.id, walletSigns(c, key));
  const shown = { message: "{}", nonce: Buffer.alloc(32, 1).toString("base64"), recipient: "intents.far" };
  const good = walletSigns(shown, key);
  await assert.rejects(w.sessions.checkRehearsal(id, "alice.near", good), { code: "challenge_expired" });
  for (const bad of [walletSigns(shown), walletSigns({ ...shown, message: "{ }" }, key), walletSigns({ ...shown, recipient: "intents.near" }, key)]) {
    await w.sessions.rehearse(id, "alice.near", shown);
    await assert.rejects(w.sessions.checkRehearsal(id, "alice.near", bad), { code: "bad_signature" });
  }
  await w.sessions.rehearse(id, "alice.near", shown);
  assert.equal(await testedKey("alice.near", w.now), undefined, "a failed test isn't remembered");
  await w.sessions.checkRehearsal(id, "alice.near", good);
  assert.equal(await testedKey("alice.near", w.now), key.getPublicKey().toString(), "a passed one is");
  await assert.rejects(w.sessions.checkRehearsal(id, "alice.near", good), { code: "challenge_expired" });
  await assert.rejects(w.sessions.checkRehearsal(id, "bob.near", good), { code: "signed_out" });
});

test("starting a new sign-in ends the session it replaces", async () => {
  const w = world();
  const alice = await signIn(w, "alice.near");
  await w.sessions.challenge("bob.near", alice);
  await assert.rejects(w.sessions.balance(alice, "alice.near"), { code: "signed_out" });
});

test("an expired or revoked access token is refreshed once, concurrent reads share it, and a refused refresh signs out", async () => {
  const w = world();
  const alice = await signIn(w, "alice.near");
  const count = (path: string) => w.calls.filter((c) => c.path === path).length;
  w.now += HOUR + 1;
  await Promise.all([1, 2, 3].map(() => w.sessions.balance(alice, "alice.near")));
  assert.equal(count("/auth/refresh"), 1);
  w.live.clear(); // revoked early by the provider
  assert.equal((await w.sessions.balance(alice, "alice.near")).available, "10000000");
  assert.equal(count("/auth/refresh"), 2);
  w.live.clear();
  w.refreshable = false;
  await assert.rejects(w.sessions.balance(alice, "alice.near"), { code: "signed_out" });
  await assert.rejects(w.sessions.balance(alice, "alice.near"), { code: "signed_out" });
  assert.equal(count("/auth/refresh"), 3, "no retry loop");
});

test("a provider outage keeps the session, and a token that stays refused ends it", async () => {
  const w = world();
  const alice = await signIn(w, "alice.near");
  w.override = () => new Response("down", { status: 503 });
  await assert.rejects(w.sessions.balance(alice, "alice.near"), { code: "unavailable" });
  w.override = undefined;
  assert.equal((await w.sessions.balance(alice, "alice.near")).available, "10000000");
  w.override = (path) => (path === "/account/balances" ? new Response("{}", { status: 401 }) : undefined);
  await assert.rejects(w.sessions.balance(alice, "alice.near"), { code: "signed_out" });
  w.override = undefined;
  await assert.rejects(w.sessions.balance(alice, "alice.near"), { code: "signed_out" });
});

test("a session ends after eight hours or with the refresh token, however often it is used", async () => {
  const w = world();
  const alice = await signIn(w, "alice.near");
  for (let h = 1; h < 8; h++) {
    w.now = T0 + h * HOUR;
    await w.sessions.balance(alice, "alice.near");
  }
  w.now = T0 + 8 * HOUR;
  await assert.rejects(w.sessions.balance(alice, "alice.near"), { code: "signed_out" });
  // Or sooner, when the provider's refresh token ends sooner.
  const short = world();
  short.override = () => Response.json({ accessToken: "a", refreshToken: "r", expiresIn: 3600, refreshExpiresIn: 60 });
  const id = await signIn(short, "alice.near");
  short.now += 60_000;
  await assert.rejects(short.sessions.balance(id, "alice.near"), { code: "signed_out" });
  assert.equal(short.calls.length, 1);
});

test("the sign-in request moves nothing and works once, in the browser that asked, for five minutes", async () => {
  const w = world();
  const c = await w.sessions.challenge("alice.near");
  assert.deepEqual(JSON.parse(c.message), { deadline: "2026-12-22T12:05:00.000Z", intents: [], signer_id: "alice.near" });
  assert.equal(c.recipient, "intents.near");
  const signed = walletSigns(c);
  await assert.rejects(w.sessions.open(undefined, signed), { code: "challenge_expired" });
  await assert.rejects(w.sessions.open("another-browser", signed), { code: "challenge_expired" });
  const { id } = await w.sessions.open(c.id, signed);
  assert.notEqual(id, c.id, "the browser gets a new id once it is signed in");
  await assert.rejects(w.sessions.open(c.id, signed), { code: "challenge_expired" }, "replay");
  const late = await w.sessions.challenge("alice.near");
  w.now += 300_000;
  await assert.rejects(w.sessions.open(late.id, walletSigns(late)), { code: "challenge_expired" });
});

test("a signature over anything else is refused before the provider sees it", async () => {
  const w = world();
  const attempts: ((c: any) => { publicKey: string; signature: string })[] = [
    (c) => walletSigns({ ...c, message: c.message.replace("alice", "bob") }),
    (c) => walletSigns({ ...c, recipient: "notara" }),
    (c) => walletSigns({ ...c, nonce: Buffer.alloc(32, 1).toString("base64") }),
    (c) => ({ ...walletSigns(c), publicKey: KeyPair.fromRandom("ed25519").getPublicKey().toString() }),
    (c) => ({ ...walletSigns(c), signature: "AAAA" }),
    () => ({ publicKey: "secp256k1:abc", signature: "x" }),
    () => ({ publicKey: 1, signature: null }) as any,
  ];
  for (const attempt of attempts) {
    const c = await w.sessions.challenge("alice.near");
    await assert.rejects(w.sessions.open(c.id, attempt(c)), { code: "bad_signature" });
  }
  assert.equal(w.calls.length, 0);
});

test("a key that intents.near doesn't know is reported, not registered, and never sent to the provider", async () => {
  for (const [owned, code] of [[true, "key_not_registered"], [false, "key_not_owned"]] as const) {
    const w = world({ registered: false, owned });
    const c = await w.sessions.challenge("alice.near");
    await assert.rejects(w.sessions.open(c.id, walletSigns(c)), { code });
    assert.equal(w.calls.length, 0);
  }
});

test("balances stay exact strings, a missing entry is zero and anything unclear is refused", async () => {
  const exact = "340282366920938463463374607431768211455";
  for (const [available, expected] of [[exact, exact], ["0", "0"], [undefined, "0"]] as const) {
    const w = world({ available: { "alice.near": available } });
    assert.equal((await w.sessions.balance(await signIn(w, "alice.near"), "alice.near")).available, expected);
  }
  for (const bad of [10, "1.5", "-1", "", "01", exact + "0", null]) {
    const w = world({ available: { "alice.near": bad } });
    await assert.rejects(w.sessions.balance(await signIn(w, "alice.near"), "alice.near"), { code: "malformed" });
  }
  const entry = { tokenId: NEAR_USDC.assetId, available: "5", source: "private" };
  for (const balances of [[entry, entry], [{ ...entry, source: "public" }], {}, undefined]) {
    const w = world();
    const alice = await signIn(w, "alice.near");
    w.override = () => Response.json({ balances });
    await assert.rejects(w.sessions.balance(alice, "alice.near"), { code: "malformed" });
  }
});

test("an unusable provider login creates no session", async () => {
  const good = { accessToken: "a", refreshToken: "r", expiresIn: 3600, refreshExpiresIn: 3600 };
  for (const [body, code] of [[{ ...good, accessToken: "" }, "malformed"], [{ ...good, refreshToken: 1 }, "malformed"], [{ ...good, expiresIn: -1 }, "malformed"], [{ ...good, refreshExpiresIn: "1" }, "malformed"], [null, "malformed"]] as const) {
    const w = world();
    w.override = () => Response.json(body);
    const c = await w.sessions.challenge("alice.near");
    await assert.rejects(w.sessions.open(c.id, walletSigns(c)), { code });
  }
});

test("only NEAR mainnet accounts can ask to sign in, and a chain failure says nothing about the account", async () => {
  const w = world();
  for (const bad of ["", "a", "Alice.near", "alice.testnet", "alice near", "x".repeat(65), '{"a":1}', undefined, 5]) await assert.rejects(w.sessions.challenge(bad), { code: "bad_account" });
  const broken = privateSessions({ chain: { salt: async () => { throw new Error("rpc alice.near"); }, registered: async () => true, ownsKey: async () => true } });
  const e = await broken.challenge("alice.near").catch((e) => e);
  assert.equal(e.code, "unavailable");
  assert.doesNotMatch(String(e.stack), /alice\.near/);
  const odd = privateSessions({ chain: { salt: async () => "xyz", registered: async () => true, ownsKey: async () => true } });
  await assert.rejects(odd.challenge("alice.near"), { code: "unavailable" });
});

// Produced by @defuse-protocol/intents-sdk 0.99.0 for a fixed key (32 bytes of 7), clock, salt and random bytes.
test("our sign-in payload is byte for byte what the official Intents SDK builds and signs", () => {
  const official = {
    standard: "nep413",
    payload: {
      message: '{"deadline":"2026-12-22T12:05:00.000Z","intents":[],"signer_id":"merchant.example.near"}',
      nonce: "Vij2xgDhEPMXADiTkOeR8xgAgC63oZHzGAECAwQFBgc=",
      recipient: "intents.near",
    },
    public_key: "ed25519:GmaDrppBC7P5ARKV8g3djiwP89vz1jLK23V2GBjuAEGB",
    signature: "ed25519:54bqvoFPiNouxL5emAeAU7JbMaTk3hx7vdyytGrnCDwQ4kx1VQM3NuSxqeHJBEC9nRSwLdQrzB2xwNWhhUYFaBVc",
  };
  const nonce = encodeNonce("e110f317", T0 + 300_000, T0, Uint8Array.of(1, 2, 3, 4, 5, 6, 7)).toString("base64");
  const c = { message: loginMessage("merchant.example.near", T0 + 300_000), nonce, recipient: "intents.near" };
  // An ed25519 secret key is the 32-byte seed followed by the public key.
  const pub = Buffer.from("ea4a6c63e29c520abef5507b132ec5f9954776aebebe7b92421eea691446d22c", "hex");
  const key = KeyPair.fromString(`ed25519:${baseEncode(Buffer.concat([Buffer.alloc(32, 7), pub]))}`);
  assert.deepEqual(signedData(c, walletSigns(c, key)), official);
});

import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import type { PrivatePayment } from "./api.ts";
import { MaybeSent, NotSent, payPrivate, walletFunds } from "./privatePay.ts";

const payer = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed", other = "0x1111111111111111111111111111111111111111";
const USDT = "0x55d398326f99059ff775485246999027b3197955", hash = "0x" + "ab".repeat(32);
let n = 0;
/** What the server sends. The transfer data is written out by hand. Each payment has its own address, as in real life. */
const payment = (over: Partial<PrivatePayment> = {}): PrivatePayment => {
  const id = (++n).toString(16).padStart(40, "c");
  return {
    transaction: { from: payer, to: USDT, value: "0x0", data: `0xa9059cbb${"0".repeat(24)}${id}${"0".repeat(48)}8c4caabecd03b000`, chainId: "0x38" },
    depositAddress: `0x${id}`, amountIn: "10109643000000000000", minAmountIn: "10009547524752475247", amountOut: "10000000", refundFee: null,
    payBy: "2026-12-24T12:25:00.000Z", warnings: ["careful"], ...over,
  };
};
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const refuse = (code: number) => Object.assign(new Error("wallet says no"), { code });

/** A stand-in wallet that is already on BNB Smart Chain and has money. */
let w: { accounts: string[]; chain: string; knowsBsc: boolean; adds: any[] | number; asked: string[]; sent: any[]; answer: () => Promise<unknown>; reads: Record<string, unknown>; held: unknown };
beforeEach(() => {
  w = { accounts: [payer.toLowerCase()], chain: "0x38", knowsBsc: true, adds: -32601, asked: [], sent: [], answer: async () => hash, reads: { eth_call: "0x8c4caabecd03b000", eth_estimateGas: "0xea60", eth_gasPrice: "0x5f5e100", eth_getBalance: "0x574fbde6000" }, held: "0x" + "0".repeat(64) };
  (globalThis as any).window = { ethereum: { request: async ({ method, params }: { method: string; params?: any[] }) => {
    w.asked.push(method);
    if (method === "eth_accounts") return w.accounts;
    if (method === "eth_chainId") return w.chain;
    if (method === "wallet_switchEthereumChain") {
      if (!w.knowsBsc) throw refuse(4902);
      w.chain = params![0].chainId;
      return null;
    }
    if (method === "wallet_addEthereumChain") {
      if (typeof w.adds === "number") throw refuse(w.adds);
      w.adds.push(params![0]);
      w.knowsBsc = true;
      return null;
    }
    if (method === "eth_sendTransaction") return w.sent.push(params![0]), w.answer();
    // How much USDT the one-time address holds. The address in the question is the last 40 letters.
    if (method === "eth_call" && params![0].to === USDT && !same(params![0].data.slice(-40), payer.slice(2))) {
      assert.match(params![0].data, /^0x70a082310{24}c{30,}/);
      if (w.held instanceof Error) throw w.held;
      return w.held;
    }
    if (method in w.reads) { if (w.reads[method] instanceof Error) throw w.reads[method]; return w.reads[method]; }
    throw new Error(`unexpected ${method}`);
  } } };
});

test("a payment sends exactly the transfer the server built, once", async () => {
  const p = payment();
  assert.equal(await payPrivate(p, payer, async () => ({ ...p })), hash);
  assert.deepEqual(w.sent, [p.transaction]);
  assert.ok(!w.asked.includes("wallet_switchEthereumChain"), "already on the right network");
  await assert.rejects(payPrivate(p, payer, async () => p), NotSent, "a second click after it was sent");
  assert.equal(w.sent.length, 1);
});

test("two clicks at once ask the wallet once", async () => {
  const p = payment();
  const both = await Promise.allSettled([payPrivate(p, payer, async () => p), payPrivate(p, payer, async () => p)]);
  assert.deepEqual([both.map((r) => r.status), w.sent.length], [["fulfilled", "rejected"], 1]);
});

test("a transfer that isn't what the screen shows never reaches the wallet", async () => {
  const cases: Record<string, (p: any) => unknown> = {
    "from another wallet": (p) => (p.transaction.from = other),
    "another token": (p) => (p.transaction.to = other),
    "with BNB in it": (p) => (p.transaction.value = "0x1"),
    "another network": (p) => (p.transaction.chainId = "0x1"),
    "to another address": (p) => (p.transaction.data = p.transaction.data.replace(p.depositAddress.slice(2), other.slice(2))),
    "another amount": (p) => (p.transaction.data = p.transaction.data.replace("8c4caabecd03b000", "8c4caabecd03b001")),
    "an approval": (p) => (p.transaction.data = p.transaction.data.replace("0xa9059cbb", "0x095ea7b3")),
    "something extra": (p) => (p.transaction.authorizationList = [{}]),
    "no transaction": (p) => delete p.transaction,
    "another address on screen": (p) => (p.depositAddress = other),
    "another amount on screen": (p) => (p.amountIn = "10109643000000000001"),
    // The same number written another way, so only the format check can stop it.
    "an amount in hex": (p) => (p.amountIn = "0x8c4caabecd03b000"),
    "an amount with a space": (p) => (p.amountIn = " 10109643000000000000"),
    "no amount": (p) => ((p.amountIn = ""), (p.transaction.data = p.transaction.data.replace("8c4caabecd03b000", "0".repeat(16)))),
    "a short address": (p) => ((p.depositAddress = "0x12"), (p.transaction.data = `0xa9059cbb${"12".padStart(64, "0")}${"0".repeat(48)}8c4caabecd03b000`)),
  };
  for (const [name, change] of Object.entries(cases)) {
    const p = payment();
    change(p);
    await assert.rejects(payPrivate(p, payer, async () => p), NotSent, name);
  }
  assert.equal(w.sent.length, 0);
});

test("the server is asked again right before the wallet, and any change stops the payment", async () => {
  for (const change of [{ depositAddress: other }, { amountIn: "1" }, { payBy: "2026-12-24T12:26:00.000Z" }, { amountOut: "9000000" }]) {
    const p = payment();
    await assert.rejects(payPrivate(p, payer, async () => ({ ...p, ...change })), NotSent);
  }
  const p = payment();
  await assert.rejects(payPrivate(p, payer, async () => { throw new Error("Paying isn't available right now"); }), /isn't available/);
  assert.equal(w.sent.length, 0);
  assert.equal(await payPrivate(p, payer, async () => p), hash, "nothing was sent, so it can be tried again");
});

test("the wrong account or network stops the payment, even when it changes at the last moment", async () => {
  const stopped = async (message: RegExp, set: () => void, late = () => {}) => {
    const p = payment();
    set();
    await assert.rejects(payPrivate(p, payer, async () => (late(), p)), (e: Error) => e instanceof NotSent && message.test(e.message));
    assert.equal(w.sent.length, 0);
    Object.assign(w, { accounts: [payer], chain: "0x38", knowsBsc: true });
  };
  await stopped(/another account/, () => (w.accounts = [other]));
  await stopped(/another account/, () => (w.accounts = []));
  await stopped(/another account/, () => {}, () => (w.accounts = [other, payer]));
  await stopped(/BNB Smart Chain/, () => Object.assign(w, { chain: "0x1", knowsBsc: false }));
  await stopped(/BNB Smart Chain/, () => {}, () => (w.chain = "0x1"));
  const p = payment();
  w.chain = "0x1";
  assert.equal(await payPrivate(p, payer, async () => p), hash, "a wallet on another network is asked to switch first");
  assert.ok(w.asked.indexOf("wallet_switchEthereumChain") < w.asked.indexOf("eth_sendTransaction"));
});

test("a wallet that doesn't know BNB Smart Chain is offered it once, and still has to be on it", async () => {
  Object.assign(w, { chain: "0x1", knowsBsc: false, adds: 4001 });
  const p = payment();
  await assert.rejects(payPrivate(p, payer, async () => p), (e: Error) => e instanceof NotSent && /closed the wallet request/.test(e.message));
  assert.equal(w.sent.length, 0);
  w.adds = [];
  assert.equal(await payPrivate(p, payer, async () => p), hash);
  assert.deepEqual([w.chain, w.adds.length, w.adds[0].chainId, w.adds[0].nativeCurrency.decimals], ["0x38", 1, "0x38", 18]);
  assert.ok(w.adds[0].rpcUrls.every((u: string) => u.startsWith("https://")));
});

test("an address that already holds USDT is never paid again, nor one nobody could check", async () => {
  for (const [held, message] of [["0x1", /already holds USDT/], ["0x8c4caabecd03b000", /already holds USDT/], ["0x", /couldn't check/], [null, /couldn't check/], [new Error("node is busy"), /couldn't check/]] as const) {
    const p = payment();
    w.held = held;
    await assert.rejects(payPrivate(p, payer, async () => p), (e: Error) => e instanceof NotSent && message.test(e.message));
    assert.equal(w.sent.length, 0);
  }
  const p = payment();
  w.held = "0x0";
  assert.equal(await payPrivate(p, payer, async () => p), hash);
});

test("a rejected request can be tried again, but an unclear answer never is", async () => {
  const p = payment();
  w.answer = async () => { throw refuse(4001); };
  await assert.rejects(payPrivate(p, payer, async () => p), NotSent);
  w.answer = async () => hash;
  assert.equal(await payPrivate(p, payer, async () => p), hash);
  assert.equal(w.sent.length, 2);
  for (const answer of [async () => { throw refuse(-32603); }, async () => { throw new Error("closed"); }, async () => null, async () => "0x12"]) {
    const q = payment();
    w.answer = answer;
    w.sent.length = 0;
    await assert.rejects(payPrivate(q, payer, async () => q), MaybeSent);
    w.answer = async () => hash;
    await assert.rejects(payPrivate(q, payer, async () => q), NotSent, "not again in this tab");
    assert.equal(w.sent.length, 1);
  }
});

test("the wallet check reads the balance and the network fee, and asks for no payment", async () => {
  const p = payment();
  // 60,000 gas at 0.1 gwei, with exactly enough of both coins.
  assert.deepEqual(await walletFunds(p, payer), { usdt: "10109643000000000000", fee: "6000000000000", enoughUsdt: true, enoughBnb: true });
  w.reads.eth_call = "0x8c4caabecd03afff";
  w.reads.eth_getBalance = "0x574fbde5fff";
  assert.deepEqual(await walletFunds(p, payer), { usdt: "10109642999999999999", fee: "6000000000000", enoughUsdt: false, enoughBnb: false });
  w.reads.eth_estimateGas = new Error("node is busy");
  assert.deepEqual(await walletFunds(p, payer), { usdt: "10109642999999999999", fee: null, enoughUsdt: false, enoughBnb: true }, "an unknown fee doesn't stop anyone");
  w.reads.eth_call = "0x";
  await assert.rejects(walletFunds(p, payer), /couldn't read your USDT/);
  w.accounts = [other];
  await assert.rejects(walletFunds(p, payer), NotSent);
  assert.equal(w.sent.length, 0);
});

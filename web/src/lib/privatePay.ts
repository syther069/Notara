// Sends a private invoice's payment from the client's own wallet. Everything that must be true before money can move is
// checked here and not in the page, so it can be tested. The transfer itself is built in Rust. This file builds it a
// second time from what the page shows, and stops if the two differ.
import type { PrivatePayment } from "./api";
import { erc20TransferData, eth } from "./evm";

const BSC = "0x38";
const USDT = "0x55d398326f99059ff775485246999027b3197955";

/** Nothing was sent. */
export class NotSent extends Error {}
/** The wallet's answer doesn't say. Never send again because of this one. */
export class MaybeSent extends Error {}

/** Addresses this tab may have paid. One leaves the list only when the wallet certainly sent nothing. */
const used = new Set<string>();

const need = (ok: unknown, message: string) => {
  if (!ok) throw new NotSent(message);
};
const same = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();
const request = (method: string, ...params: unknown[]) => eth()!.request({ method, params });

function transfer(p: PrivatePayment, payer: string) {
  // BigInt also reads "", spaces and hex, so the format is checked first.
  const readable = /^[1-9]\d*$/.test(p.amountIn) && /^0x[\da-f]{40}$/i.test(p.depositAddress);
  const ours = readable && { from: payer, to: USDT, value: "0x0", data: erc20TransferData(p.depositAddress, p.amountIn), chainId: BSC };
  const theirs = Object.entries(p.transaction ?? {});
  need(ours && theirs.length === Object.keys(ours).length && theirs.every(([k, v]) => same(v, ours[k as keyof typeof ours])), "The payment doesn't match what this page shows. Nothing was sent. Tell the person who sent you the invoice");
  return ours as Exclude<typeof ours, false>;
}

const balanceOf = (address: string) => request("eth_call", { to: USDT, data: `0x70a08231${address.slice(2).toLowerCase().padStart(64, "0")}` }, "latest").then(BigInt);

/** The signed-in wallet, on BNB Smart Chain. Only reads, so nothing opens. */
async function check(payer: string) {
  const [accounts, chain] = [await request("eth_accounts"), await request("eth_chainId")];
  need(same(accounts?.[0], payer), "Your wallet is locked or on another account. Open it and pick the one you opened this invoice with. Nothing was sent");
  need(Number(chain) === Number(BSC), "Your wallet isn't on BNB Smart Chain. Switch it, then try again. Nothing was sent");
}

/** What a wallet needs to add BNB Smart Chain. It shows this and asks first. */
const NETWORK = { chainId: BSC, chainName: "BNB Smart Chain", nativeCurrency: { name: "BNB", symbol: "BNB", decimals: 18 }, rpcUrls: ["https://bsc-dataseed.bnbchain.org"], blockExplorerUrls: ["https://bscscan.com"] };

async function toBsc(payer: string) {
  if (Number(await request("eth_chainId")) !== Number(BSC)) {
    const change = () => request("wallet_switchEthereumChain", { chainId: BSC });
    // Phone wallets often start without this network. MetaMask's app puts the code for that one level deeper.
    await change().catch((e) => {
      if (e?.code !== 4902 && e?.data?.originalError?.code !== 4902) throw e;
      return request("wallet_addEthereumChain", NETWORK).then(change);
    }).catch((e) => {
      throw new NotSent(e?.code === 4001 ? "You closed the wallet request. Nothing was sent" : "Your wallet couldn't switch to BNB Smart Chain. Add that network in your wallet, then try again");
    });
  }
  await check(payer);
}

/** Whether this wallet can make the payment, and the network fee in BNB units. It moves no money. */
export async function walletFunds(p: PrivatePayment, payer: string) {
  const { chainId: _, ...tx } = transfer(p, payer);
  await toBsc(payer);
  const read = (method: string, ...params: unknown[]) => request(method, ...params).then(BigInt);
  const usdt = await balanceOf(payer).catch(() => {
    throw new NotSent("Your wallet couldn't read your USDT balance. Try again");
  });
  // The wallet shows its own fee before anyone confirms, so not knowing it here stops nothing.
  const [gas, price, bnb] = await Promise.all([read("eth_estimateGas", tx), read("eth_gasPrice"), read("eth_getBalance", payer, "latest")]).catch(() => []);
  const fee = gas !== undefined && price !== undefined ? gas * price : null;
  return { usdt: usdt.toString(), fee: fee?.toString() ?? null, enoughUsdt: usdt >= BigInt(p.amountIn), enoughBnb: fee === null || bnb! >= fee };
}

/**
 * Asks the wallet for this one payment and returns its transaction hash. `again` asks the server for the payment once
 * more, so its clock, its switches and what the provider knows get the last word. Nothing here ever retries.
 */
export async function payPrivate(p: PrivatePayment, payer: string, again: () => Promise<PrivatePayment>): Promise<string> {
  const id = String(p.depositAddress).toLowerCase();
  need(!used.has(id), "This payment was already sent to your wallet. Check your wallet's activity before anything else");
  used.add(id);
  try {
    const tx = transfer(p, payer);
    await toBsc(payer);
    need(JSON.stringify(await again()) === JSON.stringify(p), "The payment details changed. Nothing was sent. Reload this page");
    // The address is for this one payment, so money on it means it was paid, even if the provider hasn't noticed yet.
    const held = await balanceOf(p.depositAddress).catch(() => {
      throw new NotSent("Your wallet couldn't check the payment address. Nothing was sent. Try again");
    });
    need(held === 0n, "The payment address already holds USDT, so this may be paid. Nothing was sent. Check your wallet's activity");
    await check(payer);
    const hash = await request("eth_sendTransaction", tx).catch((e) => {
      throw e?.code === 4001 ? new NotSent("You closed the wallet request. Nothing was sent") : new MaybeSent();
    });
    if (typeof hash !== "string" || !/^0x[\da-f]{64}$/i.test(hash)) throw new MaybeSent();
    return hash;
  } catch (e) {
    if (!(e instanceof MaybeSent)) used.delete(id);
    throw e;
  }
}

// One-click pay from a browser EVM wallet (MetaMask, Rabby, Coinbase...) via window.ethereum (EIP-1193).
// No library: we only switch network and send one transfer to the 1Click deposit address.

export const eth = () =>
  (window as any).ethereum as
    | { request(a: { method: string; params?: unknown[] }): Promise<any>; on?(event: string, f: (x: any) => void): void; removeListener?(event: string, f: (x: any) => void): void }
    | undefined;

export const hasEvmWallet = () => !!eth();

/** Calls `f` when a wallet app's browser adds its wallet after the page has already started. Returns how to stop. */
export function onEvmWallet(f: () => void): () => void {
  window.addEventListener("ethereum#initialized", f);
  return () => window.removeEventListener("ethereum#initialized", f);
}

/** A phone or tablet, where a wallet is an app with its own browser. An iPad says it's a Mac. */
export const isPhone = () => /android|iphone|ipad|ipod/i.test(navigator.userAgent) || (/mac/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/**
 * Links that open `page` in a wallet app's own browser. What comes after "#" in a private page's address isn't sent
 * with a web request on the way: MetaMask's link keeps it after "#", and OKX's scheme goes straight to the app. The app
 * itself sees it, as with any page opened in it.
 */
export const walletApps = (page: string): [name: string, link: string][] => [
  ["MetaMask", `https://link.metamask.io/dapp/${page.replace(/^https?:\/\//, "")}`],
  ["OKX Wallet", `okx://wallet/dapp/url?dappUrl=${encodeURIComponent(page)}`],
];

/** Asks the wallet for its address (also used to fill the refund address). */
export async function evmAccount(): Promise<string> {
  const w = eth();
  if (!w) throw new Error("No browser wallet found. Install MetaMask or Rabby, or send from any wallet using the address below.");
  const [addr] = await w.request({ method: "eth_requestAccounts" });
  return addr;
}

/** The address already shared with this site, without asking for one. */
export const connectedEvmAccount = async (): Promise<string | undefined> => (await eth()?.request({ method: "eth_accounts" }))?.[0];

/** Signs plain text (EIP-191). The wallet shows it, and it can't move money. */
export function evmSignText(text: string, address: string): Promise<string> {
  const hex = [...new TextEncoder().encode(text)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return eth()!.request({ method: "personal_sign", params: [`0x${hex}`, address] });
}

/** Calls `f` with the wallet's account when it changes, or undefined when it disconnects. Also fires on the first connect. Returns how to stop. */
export function onEvmAccountChange(f: (address: string | undefined) => void): () => void {
  const w = eth();
  const changed = (accounts?: string[]) => f(accounts?.[0]);
  w?.on?.("accountsChanged", changed);
  return () => w?.removeListener?.("accountsChanged", changed);
}

const pad = (hex: string) => hex.replace(/^0x/, "").toLowerCase().padStart(64, "0");

/** ERC-20 transfer(to, amount) call data. */
export const erc20TransferData = (to: string, units: string) => `0xa9059cbb${pad(to)}${pad(BigInt(units).toString(16))}`;

/** Sends `units` of the token (or the native coin when `contract` is missing) to `to`. Returns the tx hash. */
export async function evmPay(p: { chainId: number; contract?: string; to: string; units: string }): Promise<string> {
  const w = eth()!;
  const from = await evmAccount();
  await w.request({ method: "wallet_switchEthereumChain", params: [{ chainId: `0x${p.chainId.toString(16)}` }] });
  const tx = p.contract
    ? { from, to: p.contract, data: erc20TransferData(p.to, p.units), value: "0x0" }
    : { from, to: p.to, value: `0x${BigInt(p.units).toString(16)}` };
  return w.request({ method: "eth_sendTransaction", params: [tx] });
}

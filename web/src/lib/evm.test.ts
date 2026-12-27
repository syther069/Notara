import { test } from "node:test";
import assert from "node:assert/strict";
import { erc20TransferData, walletApps } from "./evm.ts";

test("ERC-20 transfer data matches the ABI encoding", () => {
  // transfer(0x00000000000000000000000000000000000000aa, 510000) — 0.51 USDC
  assert.equal(
    erc20TransferData("0x00000000000000000000000000000000000000AA", "510000"),
    "0xa9059cbb" + "aa".padStart(64, "0") + "7c830".padStart(64, "0"),
  );
});

test("a link into a wallet app opens the same private page, and its secret part isn't in a web request", () => {
  const page = `https://notara.example/private-invoice#cp_${"a".repeat(43)}`;
  const { MetaMask, "OKX Wallet": okx } = Object.fromEntries(walletApps(page));
  // MetaMask's app opens whatever comes after "/dapp/", with https.
  const link = new URL(MetaMask);
  assert.equal(`https://${link.href.split("/dapp/")[1]}`, page);
  assert.ok(!(link.host + link.pathname + link.search).includes("cp_"), "only after the #, which browsers keep to themselves");
  // OKX's own scheme goes straight to the app.
  assert.equal(new URL(okx).protocol, "okx:");
  assert.equal(new URL(okx).searchParams.get("dappUrl"), page);
});

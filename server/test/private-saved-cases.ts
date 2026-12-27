// Invoices that were saved before cancelling and the move of the rules to Rust, exactly as that code wrote them
// (fixture-saved-invoices.json, made with throwaway keys). They have to open, check out and be payable for good.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { BSC_USDT } from "../oneclick.ts";
import { fakeProvider } from "./fake-provider.ts";
import old from "./fixture-saved-invoices.json" with { type: "json" };

export async function savedInvoiceCases(t: TestContext, raw: (sql: string) => Promise<any[]>) {
  Object.assign(process.env, { NOTARA_DATA_KEY: Buffer.alloc(32, 7).toString("base64"), NOTARA_CONFIDENTIAL: "1", NOTARA_PAUSE_DEPOSITS: "0", NOTARA_REAL_PAYMENTS: "1" });
  t.mock.timers.enable({ apis: ["Date"], now: old.madeAt + 24 * 3_600_000 });
  for (const s of old.schema) await raw(s);
  for (const [table, all] of Object.entries(old.rows))
    for (const row of all) await raw(`insert into ${table} (${Object.keys(row)}) values (${Object.values(row).map((v) => (v === null ? "null" : typeof v === "number" ? v : `'${v}'`))})`);

  const { privateInvoiceView, signedTermsKey } = await import("../private-invoice.ts");
  const { payPrivateInvoice } = await import("../private-quote.ts");
  const { reconcile } = await import("../private-settle.ts");
  const { listInvoices, readInvoice } = await import("../private-store.ts");
  const { merchant, payer, ids } = old;

  const shown = Object.fromEntries((await listInvoices({ merchant })).map((i) => [i.id, JSON.parse(JSON.stringify(privateInvoiceView(i)))]));
  const createdAt = new Date(old.madeAt).toISOString(), common = { role: "merchant", createdAt };
  const expires = "2027-01-26T12:00:00.000Z";
  assert.deepEqual(shown, {
    [ids.unpaid]: { id: ids.unpaid, ...common, state: "unpaid", terms: { merchant, payer, amount: "10000000", description: "Déjà vu 🎨 logo", dueDate: "2027-01-10", expires: "2027-02-10T00:00:00.000Z" } },
    [ids.returned]: { id: ids.returned, ...common, state: "unpaid", earlier: { count: 1, last: "refunded" }, terms: { merchant, payer, amount: "12500000", description: "Returned once", expires } },
    [ids.closed]: { id: ids.closed, ...common, state: "review", closed: true, terms: { merchant, payer, amount: "3000000", description: "Closed by the business", expires } },
  });
  for (const id of Object.values(ids)) {
    const { token, ...terms } = (await readInvoice(id, { payer }))!.terms as any;
    assert.match(signedTermsKey(terms, token) ?? "", /^ed25519:/, "the signature still fits the terms");
  }

  // Paid from the price to "Paid", with the outside world played by this file.
  const provider = fakeProvider();
  const address = "0x" + "ab".repeat(20), tx = "0x" + "cd".repeat(32), word = (a: string) => `0x${a.slice(2).toLowerCase().padStart(64, "0")}`;
  let route: any, paid = false;
  provider.onQuote = (reply) => {
    const { depositMode: _, ...asked } = reply.quoteRequest;
    route = reply.quoteRequest = asked;
    const amountIn = `${asked.amount}000000000000`;
    reply.quote = { amountIn, amountInFormatted: "", amountInUsd: "", minAmountIn: amountIn, amountOut: asked.amount, amountOutFormatted: "", amountOutUsd: "", minAmountOut: asked.amount, timeEstimate: 60, depositAddress: address, deadline: asked.deadline, timeWhenInactive: new Date(Date.now() + 86_400_000).toISOString() };
  };
  const chain: Record<string, unknown> = {
    [tx]: { transactionHash: tx, status: "0x1", blockHash: "0xb10c", logs: [{ address: BSC_USDT.contractAddress, topics: ["0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef", word(payer), word(address)], data: word("0x1") }] },
    "0xb10c": { hash: "0xb10c", timestamp: `0x${Math.floor(Date.now() / 1000).toString(16)}` },
  };
  const neon = globalThis.fetch;
  t.mock.method(globalThis, "fetch", async (url: any, init: any = {}) => {
    const u = new URL(String(url));
    if (u.pathname.endsWith("/v0/status")) return Response.json({ status: paid ? "SUCCESS" : "PENDING_DEPOSIT", quoteResponse: { quoteRequest: route, quote: { depositAddress: address } }, swapDetails: paid ? { amountOut: route.amount, originChainTxHashes: [{ hash: tx }] } : {} });
    if (u.hostname === "1click.chaindefuser.com") return provider.fetch(url, init);
    const { params } = JSON.parse(init.body);
    if (u.hostname.startsWith("bsc-dataseed")) return Response.json({ result: chain[params[0]] ?? null });
    if (u.hostname.startsWith("tx.")) return Response.json({ account_txs: [{ transaction_hash: "h", tx_block_timestamp: "1700000000000000000" }], txs_count: 50 });
    if (params?.request_type === "view_access_key") return Response.json({ result: { permission: "FullAccess" } });
    if (params?.request_type === "view_account") return Response.json({ result: { amount: "1", locked: "0", code_hash: "1".repeat(32), storage_usage: 1, block_height: 1 } });
    if (params?.method_name === "has_public_key") return Response.json({ result: { result: [...Buffer.from("true")] } });
    return neon(url, init);
  });
  const opts = { partnerKey: "SYNTHETIC-PARTNER-KEY", managerKey: provider.managerKey };
  const open = async () => (await readInvoice(ids.unpaid, { payer }))!;
  assert.equal((await payPrivateInvoice(await open(), payer, opts)).depositAddress, address);
  paid = true;
  await reconcile({ invoice: ids.unpaid }, opts);
  assert.equal((await open()).state, "settled");
  await assert.rejects(payPrivateInvoice((await readInvoice(ids.closed, { payer }))!, payer, opts), { code: "already_open" });
}

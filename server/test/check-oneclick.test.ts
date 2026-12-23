import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { BSC_USDT, NEAR_USDC } from "../oneclick.ts";

// Runs the owner's visibility check against a fake provider. A failed lookup must never read as "private".
const fake = `
const live = {};
const status = { status: "PENDING_DEPOSIT" };
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (url.endsWith("/tokens")) return Response.json(${JSON.stringify([BSC_USDT, NEAR_USDC])});
  if (url.endsWith("/quote")) {
    const quoteRequest = JSON.parse(init.body);
    if (process.env.CASE === "public") quoteRequest.confidentiality = "public";
    Object.assign(live, { quoteRequest, quote: { depositAddress: "HIDDEN-ADDRESS", amountIn: quoteRequest.amount, amountInFormatted: "1.5" } });
    return Response.json(live);
  }
  if (init.headers["x-api-key"]) return Response.json({ ...status, quoteResponse: live });
  return {
    redacted: () => Response.json(status), leak: () => Response.json({ ...status, quoteResponse: live }), formatted: () => Response.json({ ...status, swapDetails: { shown: 1.5 } }),
    refused: () => new Response("{}", { status: 401 }), missing: () => new Response("{}", { status: 404 }), down: () => new Response("", { status: 503 }), odd: () => Response.json({}),
  }[process.env.CASE]();
};`;
const run = (name: string) =>
  new Promise<{ failed: boolean; out: string }>((resolve) =>
    execFile(
      process.execPath,
      ["--import", "tsx", "--import", `data:text/javascript,${encodeURIComponent(fake)}`, "scripts/check-oneclick.ts", "--visibility"],
      { env: { ...process.env, CI: "", CASE: name, ONECLICK_JWT: "HIDDEN-KEY", MERCHANT: "hidden-merchant.near", PAYER: "0x00000000000000000000000000000000000000aa" } },
      (e, stdout, stderr) => resolve({ failed: !!e, out: stdout + stderr }),
    ),
  );

test("the visibility check tells exposed, hidden, refused and unknown apart, and prints no private value", async () => {
  const cases: [string, boolean, RegExp][] = [
    ["redacted", false, /stranger with no key, merchant account: not found/],
    ["leak", false, /stranger with no key, merchant account: YES in quoteResponse\.quoteRequest\.recipient/],
    ["formatted", false, /stranger with no key, exact amount: YES in swapDetails\.shown/],
    ["refused", false, /stranger with no key: access refused/],
    ["missing", true, /stranger with no key: INCONCLUSIVE \(rejected\)/],
    ["down", true, /stranger with no key: INCONCLUSIVE \(unavailable\)/],
    ["odd", true, /stranger with no key: INCONCLUSIVE \(malformed\)/],
    ["public", true, /INCONCLUSIVE: the provider didn't quote/],
  ];
  await Promise.all(
    cases.map(async ([name, failed, line]) => {
      const r = await run(name);
      assert.match(r.out, line, name);
      assert.equal(r.failed, failed, name);
      assert.doesNotMatch(r.out, /hidden-|0x0{38}aa/i, name);
    }),
  );
});

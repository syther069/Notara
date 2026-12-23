import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { BSC_USDT, NEAR_USDC } from "../oneclick.ts";

// Runs the owner's visibility check against a fake provider. A failed lookup must never read as "private".
const fake = `
const live = {};
const { CASE } = process.env;
let lookups = 0;
const status = { status: "PENDING_DEPOSIT" };
globalThis.fetch = async (url, init) => {
  url = String(url);
  if (url.endsWith("/tokens")) return Response.json(${JSON.stringify([BSC_USDT, NEAR_USDC])});
  if (url.endsWith("/quote")) {
    const quoteRequest = JSON.parse(init.body);
    if (CASE === "public") quoteRequest.confidentiality = "public";
    Object.assign(live, { quoteRequest, quote: { depositAddress: "HIDDEN-ADDRESS", amountIn: quoteRequest.amount, amountInFormatted: "1.5" } });
    return Response.json(live);
  }
  lookups++;
  const missing = () => new Response("{}", { status: 404 });
  const full = () => Response.json({ ...status, quoteResponse: live });
  if (CASE.startsWith("late") && lookups < 3) return missing();
  if (init.headers["x-api-key"]) return CASE === "never" || (CASE === "vanished" && lookups > 1) ? missing() : full();
  return {
    redacted: () => Response.json(status), leak: full, "late leak": full, formatted: () => Response.json({ ...status, swapDetails: { shown: 1.5 } }),
    refused: () => new Response("{}", { status: 401 }), missing, "late missing": missing, never: missing, vanished: missing, invalid: () => new Response("{}", { status: 400 }), down: () => new Response("", { status: 503 }), odd: () => Response.json({}),
  }[CASE]();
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
    ["redacted", true, /RESULT: REVIEW/],
    ["leak", true, /stranger with no key, merchant account: YES in quoteResponse\.quoteRequest\.recipient[^]*RESULT: FAIL.*merchant account, exact amount/],
    ["formatted", true, /stranger with no key, exact amount: YES in swapDetails\.shown[^]*RESULT: FAIL.*exact amount/],
    ["refused", false, /stranger with no key: access refused \(HTTP 401\)[^]*RESULT: PASS/],
    ["missing", false, /stranger with no key: not found \(HTTP 404\)[^]*RESULT: PASS/],
    // The provider needs a moment before anyone can look a new quote up. Asking a stranger too early proves nothing.
    ["late missing", false, /RESULT: PASS/],
    ["late leak", true, /RESULT: FAIL/],
    ["never", true, /RESULT: INCONCLUSIVE/],
    ["vanished", true, /RESULT: INCONCLUSIVE/],
    ["invalid", true, /stranger with no key: no answer \(rejected, HTTP 400\)[^]*RESULT: INCONCLUSIVE/],
    ["down", true, /stranger with no key: no answer \(unavailable, HTTP 503\)[^]*RESULT: INCONCLUSIVE/],
    ["odd", true, /stranger with no key: no answer \(malformed, HTTP 200\)[^]*RESULT: INCONCLUSIVE/],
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

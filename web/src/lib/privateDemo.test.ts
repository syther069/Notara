import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { BYSTANDER, PAYMENT, SCREEN, WHO, demoInvoice, demoReceipt, inUnits } from "./privateDemo.ts";

const src = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8").replace(/\s+/g, " ");

test("the demo invoice is never expired, whatever day it is opened", () => {
  for (const now of [Date.parse("2026-12-26T00:00:00Z"), Date.parse("2028-02-29T12:00:00Z")]) {
    const i = demoInvoice("unpaid", now);
    assert.ok(Date.parse(i.terms.expires) > now + 86_400_000);
    assert.ok(Date.parse(i.createdAt) < now);
    assert.ok(Date.parse(`${i.terms.dueDate}T12:00:00Z`) > now);
  }
  assert.equal(demoInvoice("settled").state, "settled");
});

test("the agency is credited exactly the invoice, and the price fits the real limits", () => {
  assert.equal(demoInvoice("unpaid").terms.amount, "120000000");
  assert.equal(inUnits(PAYMENT.receive, 6), 120_000_000n);
  const send = inUnits(PAYMENT.send, 18);
  assert.ok(inUnits(PAYMENT.least, 18) < send);
  // The product's cap: the invoice plus 2% plus 0.50 USDT.
  assert.ok(send > inUnits("120", 18) && send <= inUnits("122.9", 18));
});

test("a bystander sees the same payment in both columns, and never the business or the reason in the private one", () => {
  const seen = (side: "ordinary" | "private") => BYSTANDER.filter((r) => r[side].seen).map((r) => r.question);
  assert.deepEqual(seen("ordinary"), ["Which wallet paid?", "How much, and when?", "Which business was paid?", "What was it for?", "Where does it go next?"]);
  assert.deepEqual(seen("private"), ["Which wallet paid?", "How much, and when?", "Where does it go next?"]);
  const priv = JSON.stringify(BYSTANDER.map((r) => r.private));
  for (const secret of [WHO.agency, demoInvoice("unpaid").terms.description]) {
    assert.equal(priv.includes(secret), false);
    assert.ok(JSON.stringify(BYSTANDER.map((r) => r.ordinary)).includes(secret));
  }
  for (const row of BYSTANDER.slice(0, 2)) assert.equal(row.ordinary.text, row.private.text);
});

test("the accountant sees one payment, and never the people or the time", () => {
  const seen = demoReceipt(Date.parse("2026-12-26T09:41:07Z"));
  assert.deepEqual(seen.receipt, { amount: "120", asset: "USDC", description: "Website redesign, second half", paidAt: "2026-12-26" });
  assert.doesNotMatch(JSON.stringify(seen.receipt), new RegExp(`${WHO.agency}|${WHO.client}|${WHO.oneTime}|09:41`));
});

test("the demo says what the real screens say", () => {
  const real = ["pages/PrivateInvoice.tsx", "components/app/PrivatePay.tsx", "pages/PrivateBalance.tsx", "pages/PrivateReceipt.tsx", "pages/PrivateOrigin.tsx"].map(src).join(" ");
  for (const [name, words] of Object.entries(SCREEN)) assert.ok(real.includes(words), `SCREEN.${name} is no longer on the real screen: ${words}`);
});

test("the demo can't reach a wallet, a server or browser storage", () => {
  for (const file of ["lib/privateDemo.ts", "pages/PrivateDemo.tsx", "components/landing/Bystander.tsx"]) {
    assert.ok(existsSync(new URL(`../${file}`, import.meta.url)), file);
    const code = src(file);
    for (const no of [/\bfetch\b/, /XMLHttpRequest|WebSocket|sendBeacon/, /ethereum/, /useWallet|lib\/evm|lib\/wallet|lib\/privatePay/, /localStorage|sessionStorage|cookie/, /import (?!type)[^;]*lib\/api/])
      assert.doesNotMatch(code, no, file);
  }
});

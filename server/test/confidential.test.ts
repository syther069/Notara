import { test } from "node:test";
import assert from "node:assert/strict";
import { confidentialAccess } from "../confidential.ts";

test("confidential actions are off by default and require explicit opt-in", () => {
  for (const value of [undefined, "", "0", "false", "true", "1 "]) {
    const env = { NOTARA_CONFIDENTIAL: value, NOTARA_PAUSE_DEPOSITS: "0" };
    for (const action of ["read", "reconcile", "withdraw", "deposit"] as const) {
      assert.equal(confidentialAccess(action, env), false);
    }
  }
});

test("a deposit pause never blocks recovery or access to existing funds", () => {
  for (const value of [undefined, "", "1", "false", "00", "0 "]) {
    const env = { NOTARA_CONFIDENTIAL: "1", NOTARA_PAUSE_DEPOSITS: value };
    assert.equal(confidentialAccess("deposit", env), false);
    assert.equal(confidentialAccess("read", env), true);
    assert.equal(confidentialAccess("reconcile", env), true);
    assert.equal(confidentialAccess("withdraw", env), true);
  }
});

test("only an explicit unpause permits deposits and changes take effect on the next check", () => {
  const env = { NOTARA_CONFIDENTIAL: "1", NOTARA_PAUSE_DEPOSITS: "0" };
  // @ts-expect-error Invalid runtime input must remain disabled even when both switches allow deposits.
  assert.equal(confidentialAccess("unknown", env), false);
  assert.equal(confidentialAccess("deposit", env), true);
  env.NOTARA_PAUSE_DEPOSITS = "1";
  assert.equal(confidentialAccess("deposit", env), false);
});

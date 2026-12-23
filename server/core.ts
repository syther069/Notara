// The confidential payment rules, written once in Rust (crates/payment-core) and run here as WASM.
// There is no TypeScript copy to fall back to: without a working build, confidential payments are off.

import { createRequire } from "node:module";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ROOT } from "../passport/src/config.ts";

export type Answer = { ok: true; result?: unknown } | { ok: false; code: string };
type Core = (request: string) => string;

const VERSION = 1;
const FILE = join(ROOT, "crates/payment-core/pkg/notara_payment_core.js");
const require = createRequire(import.meta.url);
let core: Core | null | undefined;

function ask(run: Core, request: object): Answer {
  const { v, ...answer } = JSON.parse(run(JSON.stringify({ ...request, v: VERSION })));
  if (v !== VERSION || typeof answer.ok !== "boolean") throw new Error("unexpected answer");
  return answer;
}

function load(): Core | null {
  try {
    const { decide: run } = require(FILE) as { decide: Core };
    // An old or wrong build must never decide, so it has to accept one known input and refuse another.
    const destination = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    const good = isDeepStrictEqual(ask(run, { op: "withdrawalInput", destination, amount: "1.5" }), { ok: true, result: "1500000" });
    const bad = isDeepStrictEqual(ask(run, { op: "withdrawalInput", destination, amount: "0" }), { ok: false, code: "bad_amount" });
    if (!good || !bad) throw new Error("incompatible build");
    return run;
  } catch (e) {
    console.error("Confidential payments are off: the payment core did not load.", (e as { code?: string }).code ?? "incompatible build");
    return null;
  }
}

/** Whether the rules are available. Checked on first use, so standard payments never pay for it. */
export const coreReady = () => (core === undefined ? (core = load()) : core) !== null;

/** Asks the Rust rules. A refusal comes back as a code. Throws if there is no trustworthy answer. */
export function decide(request: { op: string } & Record<string, unknown>): Answer {
  try {
    if (coreReady()) return ask(core!, request);
  } catch {
    // A crash can leave WASM memory in a bad state, so the next request starts a fresh copy.
    delete require.cache[require.resolve(FILE)];
    core = undefined;
  }
  throw new Error("Payment checks are unavailable");
}

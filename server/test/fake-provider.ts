// A stand-in for NEAR Intents' withdrawal calls, with a throwaway signing key. Nothing leaves the machine.
import { quoteHash } from "@defuse-protocol/one-click-sdk-typescript";
import { baseEncode, KeyPair } from "near-api-js";
import { NEAR_USDC } from "../oneclick.ts";

export const PRIVATE_USDC = `imt:51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe:${NEAR_USDC.assetId}`;
export const TX = "0x" + "e".repeat(64);

/** NEAR Intents' versioned number for a text: tag, version, salt, end in nanoseconds, 15 bytes more. */
export function versionedNonce(end: number, fill: number): string {
  const b = Buffer.alloc(32, fill);
  b.set([0x56, 0x28, 0xf6, 0xc6, 0, 0x25, 0x28, 0x12, 0xb3]);
  b.writeBigUInt64LE(BigInt(end) * 1_000_000n, 9);
  return b.toString("base64");
}

/** Counts on across providers, because a real one never repeats an address. */
let made = 0;
export function fakeProvider(now: () => number = Date.now) {
  const key = KeyPair.fromRandom("ed25519");
  const p = {
    managerKey: key.getPublicKey().toString(),
    /** Every request, in order. */
    calls: [] as { path: string; body: any; headers: any }[],
    count: (path: string) => p.calls.filter((c) => c.path === path).length,
    quotes: new Map<string, any>(),
    status: "PENDING_DEPOSIT",
    /** Changes a reply before it is sent, or throws instead of answering. */
    onQuote: (_reply: any): void => {},
    onText: (_intent: any): void => {},
    onSubmit: async (_body: any): Promise<Response | void> => {},
    onStatus: (_reply: any): void => {},
    fetch: (async (url: any, init: any = {}) => {
      const u = new URL(String(url));
      const path = u.pathname.replace("/v0", "");
      const body = init.body ? JSON.parse(init.body) : undefined;
      p.calls.push({ path, body, headers: init.headers });
      if (path === "/quote") {
        const { dry, ...route } = body;
        const depositAddress = (++made).toString(16).padStart(64, "a");
        const reply: any = {
          correlationId: "synthetic", timestamp: new Date(now()).toISOString(), signature: "", quoteRequest: { ...route, dry, depositMode: "SIMPLE" },
          quote: {
            amountIn: body.amount, amountInFormatted: "", amountInUsd: "", minAmountIn: body.amount, amountOut: `${(BigInt(body.amount) * 99n) / 100n}000000000000`, amountOutFormatted: "", amountOutUsd: "",
            minAmountOut: `${(BigInt(body.amount) * 98n) / 100n}000000000000`, timeEstimate: 60, withdrawFee: "20000000000000000", refundFee: "1000",
            ...(!dry && { depositAddress, deadline: new Date(now() + 3_600_000).toISOString(), timeWhenInactive: new Date(now() + 1_800_000).toISOString() }),
          },
        };
        p.onQuote(reply);
        reply.signature ||= "ed25519:" + baseEncode(key.sign(new TextEncoder().encode(quoteHash(reply))).signature);
        p.quotes.set(depositAddress, reply);
        return Response.json(reply);
      }
      if (path === "/generate-intent") {
        const end = now() + 10 * 60_000;
        const message = { deadline: new Date(end).toISOString(), intents: [{ intent: "transfer", receiver_id: body.depositAddress, tokens: { [PRIVATE_USDC]: p.quotes.get(body.depositAddress).quote.amountIn } }], signer_id: body.signerId };
        const intent = { standard: "nep413", payload: { message: JSON.stringify(message), nonce: versionedNonce(end, ++made % 256), recipient: "intents.far" } };
        p.onText(intent);
        return Response.json({ intent, correlationId: "synthetic" });
      }
      if (path === "/submit-intent") return (await p.onSubmit(body)) ?? Response.json({ intentHash: "synthetic-hash", correlationId: "synthetic" });
      if (path === "/status") {
        const saved = p.quotes.get(u.searchParams.get("depositAddress")!);
        const reply: any = { status: p.status, quoteResponse: { quoteRequest: saved.quoteRequest, quote: { ...saved.quote } }, swapDetails: {} };
        if (p.status === "SUCCESS") reply.swapDetails = { amountOut: saved.quote.amountOut, destinationChainTxHashes: [{ hash: TX, explorerUrl: "" }] };
        if (p.status === "REFUNDED") reply.swapDetails = { refundedAmount: "4999000" };
        p.onStatus(reply);
        return Response.json(reply);
      }
      throw new Error(`The fake provider doesn't know ${path}`);
    }) as unknown as typeof fetch,
  };
  return p;
}

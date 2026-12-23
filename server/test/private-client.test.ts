import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { recoverSigner } from "../../agent/src/attest.ts";
import { checksumAddress, clientMessage, privateClients } from "../private-client.ts";
import { rows } from "../db.ts";
import { createInvoice } from "../private-store.ts";

// Throwaway keys and an empty database. No network.
delete process.env.DATABASE_URL;
process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
const dir = (process.env.NOTARA_DATA_DIR = mkdtempSync(join(tmpdir(), "notara-client-")));
after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));

const T0 = Date.parse("2026-12-24T12:00:00.000Z");
const HOUR = 3_600_000;
const origin = "https://notara.example";

function wallet(key = secp256k1.utils.randomSecretKey()) {
  const hash = (text: string) => keccak_256(Buffer.from(`\x19Ethereum Signed Message:\n${Buffer.byteLength(text)}${text}`));
  return {
    address: "0x" + Buffer.from(keccak_256(secp256k1.getPublicKey(key, false).subarray(1)).subarray(12)).toString("hex"),
    sign(text: string) {
      const s = secp256k1.sign(hash(text), key, { prehash: false, format: "recovered" });
      return "0x" + Buffer.concat([s.subarray(1), Buffer.from([s[0] + 27])]).toString("hex");
    },
  };
}
const clock = { now: T0 };
const clients = privateClients(() => clock.now);
const payer = wallet();
const invoiceFor = (address: string) => createInvoice({ merchant: "merchant.example.near", payer: address, terms: {}, nonce: randomBytes(32), deleteAt: T0 + 1000 * HOUR, now: T0 });
const stored = async () => (await rows("select * from private_sessions")).length;

test("the client named on the invoice signs in once, for that invoice", async () => {
  clock.now = T0;
  const id = await invoiceFor(payer.address);
  const c = await clients.challenge(checksumAddress(payer.address), id, origin);
  assert.equal(await stored(), 0, "asking stores nothing");
  const answer = payer.sign(c.message);
  const session = (await clients.open(c.id, answer))!;
  assert.deepEqual(await clients.signedIn(session, checksumAddress(payer.address)), { address: payer.address, invoice: id });
  await assert.rejects(clients.open(c.id, answer), { code: "challenge_expired" }, "replay");
  await assert.rejects(clients.signedIn(c.id, payer.address), { code: "signed_out" }, "the challenge is not a session");
  clock.now = T0 + 8 * HOUR;
  await assert.rejects(clients.signedIn(session, payer.address), { code: "signed_out" });
});

test("another wallet gets the same answer as for an invoice that doesn't exist, and leaves nothing stored", async () => {
  clock.now = T0;
  await rows("delete from private_sessions");
  const stranger = wallet();
  for (const id of [await invoiceFor(payer.address), "cp_" + "A".repeat(43)]) {
    const c = await clients.challenge(stranger.address, id, origin);
    assert.equal(await clients.open(c.id, stranger.sign(c.message)), undefined);
  }
  assert.equal(await stored(), 0);
});

test("only this wallet's signature over this exact text counts, for five minutes, in the browser that asked", async () => {
  clock.now = T0;
  const id = await invoiceFor(payer.address);
  const c = await clients.challenge(payer.address, id, origin);
  const good = payer.sign(c.message);
  const other = await clients.challenge(payer.address, id, origin);
  for (const bad of [wallet().sign(c.message), payer.sign(c.message + " "), payer.sign(other.message), good.slice(0, -2) + "1d", good + "00", good.slice(2), "0x", "", null, 5, { length: 132 }])
    await assert.rejects(clients.open(c.id, bad), { code: "bad_signature" }, JSON.stringify(bad));
  for (const cookie of [undefined, "", "A".repeat(43), c.id.slice(0, -4) + "AAAA"]) await assert.rejects(clients.open(cookie, good), { code: "challenge_expired" });
  clock.now = T0 + 300_000;
  await assert.rejects(clients.open(c.id, good), { code: "challenge_expired" });
});

test("switching accounts, signing out or starting again ends the session", async () => {
  clock.now = T0;
  const id = await invoiceFor(payer.address);
  const signIn = async (previous?: string) => {
    const c = await clients.challenge(payer.address, id, origin, previous);
    return { c, session: (await clients.open(c.id, payer.sign(c.message)))! };
  };
  const enders: ((x: Awaited<ReturnType<typeof signIn>>) => Promise<unknown>)[] = [
    (x) => assert.rejects(clients.signedIn(x.session, wallet().address), { code: "signed_out" }),
    (x) => assert.rejects(clients.signedIn(x.session, undefined), { code: "signed_out" }),
    (x) => clients.close(x.session),
    (x) => clients.close(x.c.id), // signed out before the new cookie arrived
    (x) => clients.challenge(payer.address, id, origin, x.session),
  ];
  for (const end of enders) {
    const x = await signIn();
    await clients.signedIn(x.session, payer.address);
    await end(x);
    await assert.rejects(clients.signedIn(x.session, payer.address), { code: "signed_out" }, String(end));
  }
  for (const bad of ["", "0x123", payer.address.slice(2), payer.address + "\nURI: https://evil.example", "client.near", undefined, 5]) await assert.rejects(clients.challenge(bad, id, origin), { code: "bad_address" });
});

// Made with viem 2.58.15 (createSiweMessage, and signMessage with a key of 32 bytes of 7).
test("the sign-in text is byte for byte what viem writes, and its signature checks out", () => {
  const address = "0x4a62316623ad457F02cDC5D997deD67a383EC569";
  const text = clientMessage({ origin: "https://notara.example:4000", address: address.toLowerCase(), invoice: "cp_" + "A".repeat(43), nonce: "00112233445566778899aabbccddeeff", now: T0, until: T0 + 300_000 });
  assert.equal(text, "notara.example:4000 wants you to sign in with your Ethereum account:\n0x4a62316623ad457F02cDC5D997deD67a383EC569\n\nOpen your private Notara invoice. This signature can't move money.\n\nURI: https://notara.example:4000\nVersion: 1\nChain ID: 56\nNonce: 00112233445566778899aabbccddeeff\nIssued At: 2026-12-24T12:00:00.000Z\nExpiration Time: 2026-12-24T12:05:00.000Z\nRequest ID: cp_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
  const signature = "0x0ba541accc3441110fa637cbd8357aefe0603cb68b76620b3c7b9d43c21195b139b79bdf176b8d17f2cdb6b1f9ea14a2c9cd9638bc391f8446c5b216b8262c001b";
  assert.equal(recoverSigner(text, signature), address.toLowerCase());
  assert.equal(wallet(Buffer.alloc(32, 7)).sign(text), signature);
});

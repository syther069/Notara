// The rules for real withdrawals, run against SQLite and Postgres by the two test files next to this one.
import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { KeyPair } from "near-api-js";
import { signedText } from "../nep413.ts";
import { BSC_USDT, NEAR_USDC } from "../oneclick.ts";
import { fakeProvider, PRIVATE_USDC, TX } from "./fake-provider.ts";

const T = Date.parse("2026-12-26T12:00:00.000Z");
const MIN = 60_000, HOUR = 60 * MIN;
const TO = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed"; // the EIP-55 example address
const wallet = KeyPair.fromRandom("ed25519");
type Text = { message: string; nonce: string; recipient: string };
const signature = (t: Text, by = wallet) => ({ publicKey: by.getPublicKey().toString(), signature: Buffer.from(by.sign(signedText({ ...t, nonce: Buffer.from(t.nonce, "base64") })).signature).toString("base64") });

/** `raw` runs SQL straight on the database, to look at and tamper with what is really stored. */
export async function privateWithdrawalCases(t: TestContext, raw: (sql: string) => Promise<any[]>) {
  const { PrivateError } = await import("../confidential.ts");
  const { countUse, PROVIDER_DATA_MS, saveTested } = await import("../private-store.ts");
  const { privateWithdrawals, expireWithdrawals } = await import("../private-withdrawal.ts");
  process.env.NOTARA_DATA_KEY = Buffer.alloc(32, 7).toString("base64");
  const switches = (o: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries({ NOTARA_CONFIDENTIAL: "1", NOTARA_REAL_WITHDRAWALS: "1", NOTARA_PAUSE_DEPOSITS: undefined, NOTARA_REAL_PAYMENTS: undefined, ...o })) v === undefined ? delete process.env[k] : (process.env[k] = v);
  };
  t.after(() => switches({ NOTARA_CONFIDENTIAL: undefined, NOTARA_REAL_WITHDRAWALS: undefined }));

  let n = 0;
  /** A new merchant with a tested wallet and 7 USDC, and their own provider and clock. */
  async function merchant({ tested = true } = {}) {
    switches({});
    const account = `merchant-${n++}.near`;
    if (tested) await saveTested(account, wallet.getPublicKey().toString(), T);
    const clock = { now: T };
    const provider = fakeProvider(() => clock.now);
    const m = { account, clock, provider, available: "7000000", limits: [] as string[] };
    const run = (step: string, body: object = {}, over: object = {}) =>
      privateWithdrawals(step, body, {
        merchant: async () => account,
        client: async () => assert.fail("a withdrawal never needs a client"),
        balance: async () => ({ account, available: m.available }),
        limit: async (action: string) => void m.limits.push(action),
        cookie: () => undefined, setCookie: () => {}, origin: "http://localhost", partnerKey: "SYNTHETIC-PARTNER-KEY", ...over,
      } as any, { fetch: provider.fetch, managerKey: provider.managerKey, now: () => clock.now }) as Promise<any>;
    const current = async () => (await run("/current")).withdrawal;
    const terms = (amount = "5", destination = TO) => run("/terms", { amount, destination });
    const text = async (id: string): Promise<Text> => (await run("/text", { id })).request;
    const send = (id: string, answer: object) => run("/send", { id, ...answer });
    const state = async () => (await raw("select id, state from private_withdrawals order by created_at")).at(-1)?.state;
    return Object.assign(m, { run, current, terms, text, send, state });
  }
  const refused = (code: string) => (e: any) => {
    assert.equal(e.code, code, `${e.code}: ${e.message}`);
    assert.doesNotMatch(e.message, /merchant-|0x5aAe|aaaa|SYNTHETIC/i, "no private data in an error");
    return true;
  };
  /** Up to the moment the wallet has signed. */
  const signed = async (m: Awaited<ReturnType<typeof merchant>>) => {
    const w = await m.terms();
    return { id: w.id as string, answer: signature(await m.text(w.id)) };
  };

  await t.test("off by default: no terms, text or submit without the switch, whatever the deposit switches say", async () => {
    const m = await merchant();
    const w = await signed(m);
    const asked = m.provider.calls.length;
    for (const off of [{ NOTARA_REAL_WITHDRAWALS: undefined }, { NOTARA_REAL_WITHDRAWALS: "true" }, { NOTARA_CONFIDENTIAL: undefined }, { NOTARA_REAL_WITHDRAWALS: undefined, NOTARA_PAUSE_DEPOSITS: "0", NOTARA_REAL_PAYMENTS: "1" }]) {
      switches(off);
      for (const step of ["/terms", "/text", "/send"]) await assert.rejects(m.run(step, { id: w.id, amount: "1", destination: TO, ...w.answer }), (e) => e instanceof PrivateError && e.status === 503 && refused("paused")(e));
      assert.equal((await m.run("/current")).real, false);
    }
    assert.equal(m.provider.calls.length, asked, "the provider was never asked");
    for (const pause of ["0", "1", undefined]) {
      switches({ NOTARA_PAUSE_DEPOSITS: pause });
      assert.equal((await m.run("/current")).real, true, "pausing deposits doesn't stop withdrawals");
    }
    await m.send(w.id, w.answer);
    assert.equal(m.provider.count("/submit-intent"), 1);
  });

  await t.test("a switch turned off halfway stops the text and the submit", async () => {
    const m = await merchant();
    const off = () => switches({ NOTARA_REAL_WITHDRAWALS: undefined });
    const quote = m.provider.onQuote;
    m.provider.onText = off;
    const w = await m.terms();
    await assert.rejects(m.text(w.id), refused("paused"));
    switches({});
    m.provider.onText = () => {};
    m.provider.onQuote = quote;
    const answer = signature(await m.text(w.id));
    // The body is read after the first look at the switch.
    await assert.rejects(m.run("/send", { id: w.id, publicKey: answer.publicKey, get signature() { off(); return answer.signature; } }), refused("paused"));
    assert.equal(m.provider.count("/submit-intent"), 0);
    switches({});
    assert.equal((await m.current()).state, "ready", "and nothing was used up");
    const fresh = await merchant();
    await assert.rejects(fresh.run("/terms", { amount: "1", destination: TO }, { balance: async () => (off(), { available: "7000000" }) }), refused("paused"));
    assert.equal(fresh.provider.calls.length, 0);
  });

  await t.test("the whole way: exact terms, one text, one submit, and paid out", async () => {
    const m = await merchant();
    assert.deepEqual(await m.run("/current"), { real: true, withdrawal: null });
    const w = await m.terms();
    const [{ body: route, headers }] = m.provider.calls;
    assert.deepEqual(route, {
      dry: false, swapType: "EXACT_INPUT", slippageTolerance: 100, originAsset: NEAR_USDC.assetId, depositType: "CONFIDENTIAL_INTENTS", destinationAsset: BSC_USDT.assetId, amount: "5000000",
      refundTo: m.account, refundType: "CONFIDENTIAL_INTENTS", recipient: TO, recipientType: "DESTINATION_CHAIN", confidentiality: "basic", deadline: new Date(T + 15 * MIN).toISOString(),
    });
    assert.equal(headers["x-api-key"], "SYNTHETIC-PARTNER-KEY");
    assert.deepEqual([w.state, w.destination, w.amount, w.createdAt], ["ready", TO, "5000000", new Date(T).toISOString()]);
    assert.deepEqual(w.terms, {
      account: m.account, destination: TO, depositAddress: w.terms.depositAddress, amount: "5000000", expectedOut: "4950000000000000000", minOut: "4900000000000000000",
      withdrawFee: "20000000000000000", refundFee: "1000", closes: T + 15 * MIN, signBy: T + 13 * MIN, knownBy: T + 25 * MIN,
    });
    assert.deepEqual(await m.current(), w, "a reload shows the same terms");
    assert.doesNotMatch(JSON.stringify(w), /signature|quoteRequest|SYNTHETIC/);

    const r = await m.run("/text", { id: w.id });
    assert.deepEqual(m.provider.calls.at(-1)!.body, { type: "swap_transfer", standard: "nep413", signerId: m.account, depositAddress: w.terms.depositAddress });
    assert.deepEqual(JSON.parse(r.request.message).intents, [{ intent: "transfer", receiver_id: w.terms.depositAddress, tokens: { [PRIVATE_USDC]: "5000000" } }]);
    assert.equal(r.withdrawal.terms.signBy, T + 8 * MIN, "the text ends sooner than the address, so it has to be signed sooner");

    const answer = signature(r.request);
    let during: string | undefined;
    m.provider.onSubmit = async () => void (during = await m.state());
    const sent = await m.send(w.id, answer);
    assert.equal(during, "sending", "saved before the provider is asked");
    const { body } = m.provider.calls.find((c) => c.path === "/submit-intent")!;
    assert.deepEqual(body.signedData.payload, r.request, "the signed text goes out unchanged");
    assert.deepEqual([body.type, body.signedData.standard, body.signedData.public_key], ["swap_transfer", "nep413", answer.publicKey]);
    assert.match(body.signedData.signature, /^ed25519:/);
    assert.deepEqual([sent.state, sent.accepted], ["sending", true]);

    m.provider.status = "PROCESSING";
    assert.equal((await m.current()).state, "moving");
    m.provider.status = "SUCCESS";
    const end = await m.current();
    assert.deepEqual([end.state, end.paid], ["done", { amountOut: "4950000000000000000", tx: TX }]);
    const looks = m.provider.count("/status");
    assert.deepEqual(await m.current(), end);
    assert.equal(m.provider.count("/status"), looks, "nobody asks about a withdrawal that ended");
    assert.deepEqual([m.provider.count("/quote"), m.provider.count("/generate-intent"), m.provider.count("/submit-intent")], [1, 1, 1]);
    assert.deepEqual(m.limits, ["withdrawalPreview", "withdrawalPreview"], "terms and texts are counted");
  });

  await t.test("a double click or two tabs get one withdrawal, one text and one submit", async () => {
    const m = await merchant();
    const both = await Promise.allSettled([m.terms("5"), m.terms("2")]);
    assert.deepEqual(both.map((r) => r.status).sort(), ["fulfilled", "rejected"]);
    refused("already_open")(both.find((r) => r.status === "rejected")!.reason);
    await assert.rejects(m.terms(), refused("already_open"));
    const { id } = await m.current();
    const texts = await Promise.all([m.text(id), m.text(id), m.text(id)]);
    assert.deepEqual(texts[1], texts[0], "two texts could both be signed, and both would pay");
    assert.deepEqual(texts[2], texts[0]);
    assert.deepEqual(await m.text(id), texts[0]);
    const sends = await Promise.allSettled([1, 2, 3].map(() => m.send(id, signature(texts[0]))));
    assert.equal(sends.filter((r) => r.status === "fulfilled").length, 1);
    for (const r of sends) if (r.status === "rejected") refused("already_open")(r.reason);
    await assert.rejects(m.send(id, signature(texts[0])), refused("already_open"));
    await assert.rejects(m.text(id), refused("already_open"), "a sent text is never handed out again");
    await assert.rejects(m.terms(), refused("already_open"), "and no second withdrawal starts before this one ends");
    assert.equal(m.provider.count("/submit-intent"), 1);
  });

  await t.test("cancelling works until it is sent, and a cancelled one can't be sent", async () => {
    const m = await merchant();
    const w = await signed(m);
    assert.equal((await m.run("/cancel", { id: w.id })).state, "cancelled");
    await assert.rejects(m.send(w.id, w.answer), refused("already_open"));
    const asked = m.provider.calls.length;
    const early = await merchant();
    const { id } = await early.terms();
    await early.run("/cancel", { id });
    for (const [x, closed] of [[m, w.id], [early, id]] as const) await assert.rejects(x.text(closed), refused("already_open"));
    assert.deepEqual([m.provider.calls.length, early.provider.calls.length], [asked, 1], "nobody asks for a text that can't be used");
    m.clock.now += 1;
    const next = await signed(m);
    assert.notEqual(next.id, w.id);
    await m.send(next.id, next.answer);
    await assert.rejects(m.run("/cancel", { id: next.id }), refused("already_open"), "too late to cancel");
    assert.equal(m.provider.count("/submit-intent"), 1);
    // At the same moment, one of the two wins and the other changes nothing.
    for (let i = 0; i < 5; i++) {
      const r = await merchant();
      const x = await signed(r);
      const [sent, cancelled] = await Promise.allSettled([r.send(x.id, x.answer), r.run("/cancel", { id: x.id })]);
      assert.notEqual(sent.status, cancelled.status);
      assert.equal(r.provider.count("/submit-intent"), sent.status === "fulfilled" ? 1 : 0);
    }
  });

  await t.test("too little balance: no terms, and no text if it dropped since", async () => {
    const m = await merchant();
    await assert.rejects(m.terms("7.000001"), refused("low_balance"));
    assert.equal(m.provider.calls.length, 0);
    const w = await m.terms("7");
    m.available = "6999999";
    await assert.rejects(m.text(w.id), refused("low_balance"));
    m.available = "7000000";
    assert.ok(await m.text(w.id));
  });

  await t.test("bad input, a wallet that wasn't tested and bad terms save nothing", async () => {
    const m = await merchant();
    for (const [body, code] of [[{ destination: "0x1", amount: "1" }, "bad_destination"], [{ amount: "1" }, "bad_destination"], [{ destination: TO, amount: "1e3" }, "bad_amount"], [{ destination: TO }, "bad_amount"]] as const) await assert.rejects(m.run("/terms", body), refused(code));
    const fresh = await merchant({ tested: false });
    await assert.rejects(fresh.terms(), refused("not_ready"));
    assert.equal(m.provider.calls.length + fresh.provider.calls.length, 0);
    const before = (await raw("select id from private_withdrawals")).length;
    const bad: [string, (r: any) => void][] = [
      ["route_mismatch", (r) => (r.quoteRequest.recipient = "0x1111111111111111111111111111111111111111")],
      ["bad_signature", (r) => (r.signature = "ed25519:" + "1".repeat(88))],
      ["bad_deposit", (r) => (r.quote.depositAddress = m.account)],
      ["not_live", (r) => (r.quoteRequest.dry = true)],
      ["too_expensive", (r) => (r.quote.minAmountOut = "1000000000000000000")],
    ];
    for (const [code, change] of bad) {
      m.provider.onQuote = change;
      await assert.rejects(m.terms(), refused(code));
    }
    m.provider.onQuote = () => { throw new Error("CANARY"); };
    await assert.rejects(m.terms(), refused("unavailable"));
    assert.equal((await raw("select id from private_withdrawals")).length, before);
    await assert.rejects(m.run("/terms", { destination: TO, amount: "1" }, { partnerKey: undefined }), refused("unauthorized"));
  });

  await t.test("only the tested key's signature over this exact text counts, and a wrong one uses nothing up", async () => {
    const m = await merchant();
    const w = await m.terms();
    await assert.rejects(m.send(w.id, signature({ message: "x", nonce: Buffer.alloc(32).toString("base64"), recipient: "intents.far" })), refused("not_ready"), "there is no text yet");
    const text = await m.text(w.id);
    const good = signature(text);
    const stranger = signature(text, KeyPair.fromRandom("ed25519"));
    await assert.rejects(m.send(w.id, stranger), refused("not_allowed"));
    for (const bad of [{ ...good, publicKey: stranger.publicKey }, signature({ ...text, message: text.message.replace("5000000", "6000000") }), { ...good, signature: "x" }, { publicKey: good.publicKey }, {}]) await assert.rejects(m.send(w.id, bad), refused("bad_signature"));
    // Whatever else the browser sends, the saved text is what goes out.
    await m.send(w.id, { ...good, message: "CANARY", request: { message: "CANARY" }, terms: {}, state: "ready" });
    assert.deepEqual(m.provider.calls.at(-1)!.body.signedData.payload, text);
    assert.equal(m.provider.count("/submit-intent"), 1);
  });

  await t.test("a text that does anything else is never handed out or saved", async () => {
    const m = await merchant();
    const w = await m.terms();
    const edit = (change: (body: any) => void) => (i: any) => { const b = JSON.parse(i.payload.message); change(b); i.payload.message = JSON.stringify(b); };
    const changes: ((i: any) => void)[] = [
      edit((b) => (b.signer_id = "thief.near")), edit((b) => (b.intents[0].receiver_id = "thief.near")), edit((b) => (b.intents[0].tokens[PRIVATE_USDC] = "7000000")), edit((b) => b.intents.push(b.intents[0])),
      edit((b) => (b.intents[0].memo = "x")), edit((b) => (b.deadline = new Date(T + 96 * HOUR).toISOString())), (i) => (i.payload.recipient = "intents.near"), (i) => (i.payload.nonce = Buffer.alloc(32, 1).toString("base64")), (i) => delete i.payload,
    ];
    for (const change of changes) {
      m.provider.onText = change;
      await assert.rejects(m.text(w.id), refused("intent_mismatch"));
    }
    m.provider.onText = () => {};
    assert.ok(await m.text(w.id), "the withdrawal itself is still good");
  });

  await t.test("a text that ended can't be sent, and then a new withdrawal can start", async () => {
    const m = await merchant();
    const w = await signed(m);
    m.clock.now = T + 8 * MIN;
    await assert.rejects(m.send(w.id, w.answer), refused("too_late"));
    await assert.rejects(m.text(w.id), refused("too_late"));
    assert.equal((await m.current()).state, "expired");
    await assert.rejects(m.send(w.id, w.answer), refused("already_open"));
    assert.equal(m.provider.count("/submit-intent"), 0);
    assert.equal((await m.terms()).state, "ready");
    // Without looking first, asking for new terms ends the old ones too.
    m.clock.now += 13 * MIN;
    assert.equal((await m.terms("3")).amount, "3000000");
  });

  await t.test("a lost answer is looked up and never sent again", async () => {
    const answers: (() => Promise<Response>)[] = [
      async () => { throw new Error("CANARY-lost"); },
      async () => new Response("CANARY", { status: 500 }),
      async () => Response.json({ message: "CANARY" }, { status: 400 }),
      async () => new Response("not json"),
      async () => Response.json({ intentHash: 5 }),
    ];
    const log = console.error;
    const logged: unknown[][] = [];
    console.error = (...a) => logged.push(a);
    try {
      for (const lost of answers) {
        const m = await merchant();
        const w = await signed(m);
        m.provider.onSubmit = lost;
        const sent = await m.send(w.id, w.answer);
        assert.deepEqual([sent.state, sent.accepted], ["sending", false]);
        await assert.rejects(m.send(w.id, w.answer), refused("already_open"));
        await assert.rejects(m.terms(), refused("already_open"));
        for (const minutes of [1, 13, 24]) {
          m.clock.now = T + minutes * MIN;
          assert.equal((await m.current()).state, "sending", "not seen yet is not proof");
          await assert.rejects(m.terms(), refused("already_open"));
        }
        m.clock.now = T + 25 * MIN;
        assert.equal((await m.current()).state, "notSent");
        assert.equal((await m.terms()).state, "ready", "now it can't happen any more, so a new one may start");
        assert.equal(m.provider.count("/submit-intent"), 1);
      }
      // Taken by the provider, but the money was never seen. That contradicts itself, so it is never called "not sent".
      const m = await merchant();
      const w = await signed(m);
      assert.equal((await m.send(w.id, w.answer)).accepted, true);
      m.clock.now = T + 25 * MIN;
      assert.equal((await m.current()).state, "review");
      assert.doesNotMatch(JSON.stringify(logged), /CANARY|merchant-|0x5a/);
    } finally {
      console.error = log;
    }
    for (const [status, state, field] of [["SUCCESS", "done", { paid: { amountOut: "4950000000000000000", tx: TX } }], ["REFUNDED", "refunded", { refunded: "4999000" }], ["FAILED", "failed", {}], ["KNOWN_DEPOSIT_TX", "moving", {}]] as const) {
      const m = await merchant();
      const w = await signed(m);
      m.provider.onSubmit = async () => { m.provider.status = status; throw new Error("lost"); };
      console.error = () => {};
      await m.send(w.id, w.answer).finally(() => (console.error = log));
      const now = await m.current();
      assert.equal(now.state, state);
      for (const [k, v] of Object.entries(field)) assert.deepEqual(now[k], v);
    }
  });

  await t.test("no clear word from the provider changes nothing, and looking has a limit", async () => {
    const m = await merchant();
    const w = await signed(m);
    await m.send(w.id, w.answer);
    m.clock.now = T + 30 * MIN;
    for (const unclear of [(r: any) => (r.quoteResponse.quote.depositAddress = "b".repeat(64)), (r: any) => (r.status = "DONE"), () => { throw new Error("CANARY-down"); }]) {
      m.provider.onStatus = unclear;
      assert.equal((await m.current()).state, "sending");
    }
    for (let i = 0; i < 70; i++) await m.current();
    assert.equal(m.provider.count("/status"), 60);
    assert.equal(await countUse("check", "everyone", m.clock.now), 61, "someone over their own limit doesn't use up everyone's");
    switches({ NOTARA_REAL_WITHDRAWALS: undefined });
    m.clock.now += 10 * MIN;
    m.provider.onStatus = () => {};
    m.provider.status = "SUCCESS";
    assert.equal((await m.current()).state, "done", "money on its way is followed with the switch off too");
  });

  await t.test("a payout that doesn't fit the terms is for a person", async () => {
    const m = await merchant();
    const w = await signed(m);
    await m.send(w.id, w.answer);
    m.provider.status = "SUCCESS";
    m.provider.onStatus = (r) => (r.swapDetails.amountOut = "1");
    const now = await m.current();
    assert.deepEqual([now.state, now.paid], ["review", undefined]);
  });

  await t.test("a one-time address belongs to one withdrawal, for good", async () => {
    const [m, other] = [await merchant(), await merchant()];
    const w = await m.terms();
    await m.run("/cancel", { id: w.id });
    const rows = (await raw("select id from private_withdrawals")).length;
    other.provider.onQuote = (r) => (r.quote.depositAddress = w.terms.depositAddress);
    await assert.rejects(other.terms(), refused("already_open"));
    assert.equal((await raw("select id from private_withdrawals")).length, rows);
    assert.equal(await other.current(), null);
  });

  await t.test("another merchant can't see, sign, send or cancel it", async () => {
    const [m, other] = [await merchant(), await merchant()];
    const w = await signed(m);
    assert.equal((await other.run("/current")).withdrawal, null);
    for (const step of ["/text", "/send", "/cancel"]) for (const id of [w.id, "wd_" + "A".repeat(43), "", undefined, null, 5, {}, ["x"]]) assert.equal(await other.run(step, { id, ...w.answer }), undefined, `${step} ${JSON.stringify(id)}`);
    for (const step of ["", "/", "/resend", "/list"]) assert.equal(await m.run(step, { id: w.id }), undefined);
    const stranger = { merchant: async () => { throw new Error("signed out"); } };
    for (const step of ["/current", "/terms", "/text", "/send", "/cancel"]) await assert.rejects(m.run(step, { id: w.id }, stranger), { message: "signed out" });
    assert.equal(other.provider.calls.length, 0);
    assert.equal((await m.current()).state, "ready");
  });

  await t.test("the database shows nothing private, and a changed row can't be used", async () => {
    const m = await merchant();
    const w = await signed(m);
    const [row] = await raw(`select * from private_withdrawals where id = '${w.id}'`);
    assert.doesNotMatch(JSON.stringify(row), /merchant-|5aAeb6|aaaaaaaa|5000000|intents/i);
    await m.send(w.id, w.answer);
    await raw(`update private_withdrawals set state = 'ready' where id = '${w.id}'`);
    await assert.rejects(m.send(w.id, w.answer), { message: "Private data can't be read" }, "sending again by editing the database");
    await raw(`update private_withdrawals set state = 'ready', version = ${Number(row.version)}, details = '${row.details}' where id = '${w.id}'`);
    const spare = await merchant();
    const s = await spare.terms();
    await raw(`update private_withdrawals set details = '${row.details}' where id = '${s.id}'`);
    await assert.rejects(spare.run("/current"), { message: "Private data can't be read" }, "another withdrawal's details");
  });

  await t.test("the job follows what is on its way, forgets details after a day and the rest after 30", async () => {
    await raw("delete from private_withdrawals");
    const quiet = fakeProvider();
    await expireWithdrawals({ partnerKey: "k", fetch: quiet.fetch }, T);
    const [m, lost, idle] = [await merchant(), await merchant(), await merchant()];
    await idle.terms();
    await expireWithdrawals({ partnerKey: "k", fetch: quiet.fetch }, T);
    assert.equal(quiet.calls.length, 0, "nothing on its way, nothing to ask");
    for (const x of [m, lost]) { const w = await signed(x); await x.send(w.id, w.answer); }
    switches({ NOTARA_CONFIDENTIAL: undefined });
    await expireWithdrawals({ partnerKey: "k", fetch: quiet.fetch }, T + MIN);
    assert.equal(quiet.calls.length, 0, "private payments are off, so nobody is asked");
    switches({});
    m.provider.status = "SUCCESS";
    const route = ((url: any, init: any) => (m.provider.quotes.has(new URL(String(url)).searchParams.get("depositAddress")!) ? m : lost).provider.fetch(url, init)) as typeof fetch;
    await expireWithdrawals({ partnerKey: "k", fetch: route }, T + MIN);
    assert.equal((await raw("select state from private_withdrawals where state = 'done'")).length, 1);
    lost.provider.onStatus = () => { throw new Error("down"); };
    await expireWithdrawals({ partnerKey: "k", fetch: route }, T + PROVIDER_DATA_MS - 1);
    assert.equal((await raw("select id from private_withdrawals where details is null")).length, 0);
    await expireWithdrawals({ partnerKey: "k", fetch: route }, T + PROVIDER_DATA_MS);
    assert.equal((await raw("select id from private_withdrawals where details is not null")).length, 0, "even when the provider is down");
    for (const [x, state] of [[m, "done"], [lost, "review"], [idle, "expired"]] as const) {
      x.clock.now = T + PROVIDER_DATA_MS;
      const { id: _, createdAt: __, ...left } = JSON.parse(JSON.stringify(await x.current())); // as the browser gets it
      assert.deepEqual(left, { state, destination: TO, amount: "5000000" });
    }
    switches({ NOTARA_CONFIDENTIAL: undefined });
    await expireWithdrawals({ partnerKey: "k", fetch: route }, T + 30 * 24 * HOUR - 1);
    assert.equal((await raw("select id from private_withdrawals")).length, 3);
    await expireWithdrawals({ partnerKey: "k", fetch: route }, T + 30 * 24 * HOUR);
    assert.equal((await raw("select id from private_withdrawals")).length, 0, "with everything switched off too");
  });

  await t.test("details are not used after a day, even if the job is late", async () => {
    const m = await merchant();
    const w = await signed(m);
    await m.send(w.id, w.answer);
    m.clock.now = T + PROVIDER_DATA_MS;
    const looks = m.provider.count("/status");
    const now = await m.current();
    assert.deepEqual([now.state, now.terms], ["review", undefined]);
    assert.equal(m.provider.count("/status"), looks);
  });
}

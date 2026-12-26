//! A merchant's real withdrawal, from the terms to its end.
//!
//! What matters most: one withdrawal has one text to sign, that text is submitted at most once, and the next
//! withdrawal can't start while this one could still move money.

use crate::quote::{QuoteCheck, RouteCheck};
use crate::units::{base_units, utc_ms, Asset};
use crate::withdrawal::{Input, IntentCheck, Payment, Text, MINTER, VERIFIER};
use crate::{need, Refusal};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

/// Nothing is signed or sent in the last minutes. Money that arrives after the address closes can be lost.
const LAST_MINUTES_MS: u64 = 2 * 60_000;
/// How long after the end the provider gets to notice a transfer, before "not seen" means it never happened.
const NOTICE_MS: u64 = 10 * 60_000;
const SLIPPAGE_BPS: u32 = 100;
/// The least a merchant may be promised: the amount less 2% and 0.50 USDT. The same margin a client's price gets.
const MARGIN_BPS: u128 = 200;
const MARGIN_FLAT: u128 = 500_000_000_000_000_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    /// The merchant has terms. Nothing was sent.
    Ready,
    /// Submitted once. Until the provider sees the money, nobody knows whether it moved.
    Sending,
    /// The provider has seen the money.
    Moving,
    Done,
    Refunded,
    Failed,
    /// The provider contradicts the terms, or its details are gone. A person must look.
    Review,
    Cancelled,
    Expired,
    /// Submitted, never seen, and too late to still happen.
    NotSent,
}

impl State {
    /// Money may be on its way.
    fn is_out(self) -> bool {
        matches!(self, State::Sending | State::Moving)
    }
}

/// What a merchant asks for, and what the server knows about them.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ask {
    now: u64,
    account: String,
    destination: Value,
    amount: Value,
    /// The merchant's private USDC, read just now.
    available: String,
    /// Whether this merchant's wallet passed the signing test.
    tested: bool,
    /// Where their newest withdrawal stands, if they have one.
    last: Option<State>,
    deadline: String,
}

/// Zero is a balance too.
fn covers(available: &str, amount: u128) -> Result<(), Refusal> {
    let available = match available {
        "0" => 0,
        a => base_units(a).ok_or(Refusal::BadRequest)?,
    };
    need(available >= amount, Refusal::LowBalance)
}

fn bound(account: &str, destination: &Value) -> Value {
    json!({ "kind": "withdrawal", "merchant": account, "destination": destination })
}

impl Ask {
    /// The only route a merchant can withdraw by.
    pub fn route(self) -> Result<Value, Refusal> {
        let next = self.last.is_none_or(|s| s != State::Ready && !s.is_out());
        need(next, Refusal::AlreadyOpen)?;
        let amount = Input {
            destination: self.destination.clone(),
            amount: self.amount,
        }
        .check()?;
        need(self.tested, Refusal::NotReady)?;
        covers(&self.available, amount)?;
        let route = json!({
            "swapType": "EXACT_INPUT",
            "slippageTolerance": SLIPPAGE_BPS,
            "originAsset": Asset::NearUsdc.id(),
            "depositType": "CONFIDENTIAL_INTENTS",
            "destinationAsset": Asset::BscUsdt.id(),
            "amount": amount.to_string(),
            "refundTo": self.account,
            "refundType": "CONFIDENTIAL_INTENTS",
            "recipient": self.destination,
            "recipientType": "DESTINATION_CHAIN",
            "deadline": self.deadline,
            "confidentiality": "basic",
        });
        let check = json!({ "purpose": "pay", "bound": bound(&self.account, &self.destination), "now": self.now, "route": route });
        serde_json::from_value::<RouteCheck>(check)
            .map_err(|_| Refusal::BadRequest)?
            .check()?;
        Ok(route)
    }
}

/// The provider's reply to a request for a real withdrawal by this route.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Offer {
    now: u64,
    /// The server's result of checking the provider's signature. For a real quote it covers the destination, the
    /// amounts and the one-time address, which is the only link between that address and the merchant's own.
    signature_verified: bool,
    account: String,
    route: Value,
    reply: Value,
}

/// Everything a merchant agrees to. Times are in milliseconds.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Terms {
    account: String,
    destination: String,
    /// An account inside private NEAR Intents, made for this withdrawal only.
    deposit_address: String,
    amount: String,
    expected_out: String,
    min_out: String,
    withdraw_fee: Option<String>,
    refund_fee: Option<String>,
    /// The one-time address stops working.
    closes: u64,
    sign_by: u64,
    /// From here on, a transfer nobody has seen didn't happen.
    known_by: u64,
}

fn is_near_account(s: &str) -> bool {
    (2..=64).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
}

const DEPOSIT_FIELDS: [&str; 5] = [
    "depositAddress",
    "depositMemo",
    "chainDepositAddresses",
    "deadline",
    "timeWhenInactive",
];

impl Offer {
    pub fn terms(self) -> Result<Terms, Refusal> {
        let mut reply = self.reply;
        let dry = reply
            .get_mut("quoteRequest")
            .and_then(Value::as_object_mut)
            .ok_or(Refusal::Malformed)?
            .insert("dry".into(), true.into());
        need(dry == Some(Value::Bool(false)), Refusal::NotLive)?;
        let quote = reply
            .get_mut("quote")
            .and_then(Value::as_object_mut)
            .ok_or(Refusal::Malformed)?;
        let [address, memo, chains, end, cold] = DEPOSIT_FIELDS.map(|k| quote.remove(k));
        // What is left is an ordinary price, so the rules for a price apply to it.
        let to = self.route.get("recipient").ok_or(Refusal::BadRequest)?;
        let check = json!({
            "purpose": "pay", "bound": bound(&self.account, to), "now": self.now,
            "signatureVerified": self.signature_verified, "route": self.route, "reply": reply,
        });
        serde_json::from_value::<QuoteCheck>(check)
            .map_err(|_| Refusal::BadRequest)?
            .check()?;

        let empty = |v: &Option<Value>| match v {
            None | Some(Value::Null) => true,
            Some(Value::String(s)) => s.is_empty(),
            Some(Value::Array(a)) => a.is_empty(),
            _ => false,
        };
        need(empty(&memo), Refusal::UnexpectedMemo)?;
        need(empty(&chains), Refusal::UnexpectedDeposit)?;
        let deposit_address = address
            .as_ref()
            .and_then(Value::as_str)
            .filter(|a| {
                is_near_account(a) && ![&self.account, VERIFIER, "intents.near", MINTER].contains(a)
            })
            .ok_or(Refusal::BadDeposit)?;

        let quote = &reply["quote"];
        let text = |v: &Value| v.as_str().map(String::from);
        let amount = |k: &str| {
            let units = quote[k].as_str().and_then(base_units);
            units.ok_or(Refusal::UnsafeAmount)
        };
        let scale = 10u128.pow(Asset::BscUsdt.decimals() - Asset::NearUsdc.decimals());
        let least = amount("amountIn")?
            .checked_mul(scale * (10_000 - MARGIN_BPS))
            .ok_or(Refusal::UnsafeAmount)?
            / 10_000;
        need(
            amount("minAmountOut")? >= least.saturating_sub(MARGIN_FLAT),
            Refusal::TooExpensive,
        )?;

        // The provider sets its own times, so the earliest one counts.
        let time = |v: &Value| {
            let t = v.as_str().and_then(|t| utc_ms(t, false));
            t.ok_or(Refusal::TooShort)
        };
        let mut closes = time(&self.route["deadline"])?.min(time(&end.unwrap_or_default())?);
        if !empty(&cold) {
            closes = closes.min(time(&cold.unwrap_or_default())?);
        }
        let sign_by = closes.saturating_sub(LAST_MINUTES_MS);
        need(self.now < sign_by, Refusal::TooShort)?;
        Ok(Terms {
            destination: text(to).ok_or(Refusal::BadRequest)?,
            account: self.account,
            deposit_address: deposit_address.into(),
            amount: text(&quote["amountIn"]).ok_or(Refusal::UnsafeAmount)?,
            expected_out: text(&quote["amountOut"]).ok_or(Refusal::UnsafeAmount)?,
            min_out: text(&quote["minAmountOut"]).ok_or(Refusal::UnsafeAmount)?,
            withdraw_fee: text(&quote["withdrawFee"]),
            refund_fee: text(&quote["refundFee"]),
            closes,
            sign_by,
            known_by: closes + NOTICE_MS,
        })
    }
}

/// One thing that happened to a withdrawal. The server saves the answer only if nothing else was saved since it read
/// the state, and it submits only after "send" was saved.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    now: u64,
    state: State,
    /// Empty once the provider's details were deleted.
    terms: Option<Terms>,
    /// The text this withdrawal is signed with. There is never a second one.
    text: Option<Text>,
    event: Event,
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Event {
    /// The merchant agreed and wants to sign. `intent` is the provider's text, or nothing if one was saved.
    Confirm {
        available: String,
        intent: Option<Value>,
    },
    /// The wallet signed the saved text. `same_key` says whether that key passed the signing test.
    Send {
        signature_verified: bool,
        same_key: bool,
    },
    Cancel,
    Clock,
    /// The provider's whole status reply, asked for at this time.
    Report {
        at: u64,
        reply: Value,
        /// The provider answered that it took the signed text.
        accepted: bool,
    },
}

impl Terms {
    /// Reads a text that does exactly this withdrawal. Returns it with the last moment to use it.
    fn read(&self, now: u64, intent: Value) -> Result<(Text, u64), Refusal> {
        let payment = Payment {
            account: self.account.clone(),
            deposit_address: self.deposit_address.clone(),
            amount: self.amount.clone(),
            deadline: self.closes,
        };
        let (text, until) = IntentCheck {
            now,
            payment,
            intent,
        }
        .read()?;
        // The contract refuses a text that outlives its number.
        let number_ends = nonce_end(&text.nonce).ok_or(Refusal::IntentMismatch)?;
        need(number_ends >= until, Refusal::IntentMismatch)?;
        Ok((
            text,
            self.sign_by.min(until.saturating_sub(LAST_MINUTES_MS)),
        ))
    }

    /// Whether the provider's word that it paid out fits the terms. Missing means wait, wrong means a person.
    fn paid(&self, reply: &Value) -> Value {
        let asked = &reply["quoteResponse"]["quoteRequest"];
        let facts = [
            (&asked["originAsset"], Asset::NearUsdc.id()),
            (&asked["destinationAsset"], Asset::BscUsdt.id()),
            (&asked["recipient"], self.destination.as_str()),
            (&asked["recipientType"], "DESTINATION_CHAIN"),
            (&asked["confidentiality"], "basic"),
        ];
        let out = reply["swapDetails"]["amountOut"].as_str();
        let units = out.and_then(base_units);
        let short = units
            .zip(base_units(&self.min_out))
            .is_some_and(|(got, least)| got < least);
        let wrong = |(got, want): &(&Value, &str)| {
            got.as_str()
                .is_some_and(|got| !got.eq_ignore_ascii_case(want))
        };
        if short || facts.iter().any(wrong) {
            return json!({ "state": State::Review });
        }
        let tx = reply["swapDetails"]["destinationChainTxHashes"][0]["hash"]
            .as_str()
            .filter(|h| {
                h.strip_prefix("0x")
                    .is_some_and(|d| d.len() == 64 && d.bytes().all(|b| b.is_ascii_hexdigit()))
            });
        match (units, tx) {
            (Some(_), Some(tx)) if facts.iter().all(|(got, _)| got.is_string()) => {
                json!({ "state": State::Done, "paid": { "amountOut": out, "tx": tx } })
            }
            _ => json!({ "state": State::Moving }),
        }
    }
}

impl Step {
    pub fn next(self) -> Result<Value, Refusal> {
        let Step {
            now,
            state,
            terms,
            text,
            event,
        } = self;
        let ready = need(state == State::Ready, Refusal::AlreadyOpen);
        let saved = |t: &Text| json!({ "standard": "nep413", "payload": t });
        let is = |state: State| Ok(json!({ "state": state }));
        match event {
            Event::Confirm { available, intent } => {
                ready?;
                let mut terms = terms.ok_or(Refusal::TooLate)?;
                need(now < terms.sign_by, Refusal::TooLate)?;
                let intent = match (&text, intent) {
                    (Some(t), None) => saved(t),
                    (None, Some(new)) => new,
                    _ => return Err(Refusal::BadRequest),
                };
                covers(
                    &available,
                    base_units(&terms.amount).ok_or(Refusal::BadRequest)?,
                )?;
                let (text, sign_by) = terms.read(now, intent)?;
                need(now < sign_by, Refusal::TooShort)?;
                terms.sign_by = sign_by;
                Ok(json!({ "state": state, "terms": terms, "text": text }))
            }
            Event::Send {
                signature_verified,
                same_key,
            } => {
                ready?;
                let text = text.ok_or(Refusal::NotReady)?;
                let terms = terms.ok_or(Refusal::TooLate)?;
                need(now < terms.sign_by, Refusal::TooLate)?;
                terms.read(now, saved(&text))?;
                need(signature_verified, Refusal::BadSignature)?;
                need(same_key, Refusal::NotAllowed)?;
                is(State::Sending)
            }
            Event::Cancel => {
                ready?;
                is(State::Cancelled)
            }
            Event::Clock => is(match (state, &terms) {
                (State::Ready, t) if t.as_ref().is_none_or(|t| now >= t.sign_by) => State::Expired,
                (s, None) if s.is_out() => State::Review,
                (s, _) => s,
            }),
            Event::Report {
                at,
                reply,
                accepted,
            } => {
                need(at <= now, Refusal::BadRequest)?;
                let Some(terms) = terms.filter(|_| state.is_out()) else {
                    return is(state);
                };
                // A reply about another address is no answer.
                if reply["quoteResponse"]["quote"]["depositAddress"] != *terms.deposit_address {
                    return is(state);
                }
                match reply["status"].as_str().unwrap_or_default() {
                    "SUCCESS" => Ok(terms.paid(&reply)),
                    "REFUNDED" => {
                        let back = &reply["swapDetails"]["refundedAmount"];
                        let back = back.as_str().filter(|a| base_units(a).is_some());
                        Ok(json!({ "state": State::Refunded, "refunded": back }))
                    }
                    "FAILED" => is(State::Failed),
                    "KNOWN_DEPOSIT_TX" | "PROCESSING" | "INCOMPLETE_DEPOSIT" => is(State::Moving),
                    "PENDING_DEPOSIT" if state == State::Sending && at >= terms.known_by => {
                        // It took the text but never saw the money. One of the two is wrong, so a person looks.
                        is(if accepted {
                            State::Review
                        } else {
                            State::NotSent
                        })
                    }
                    _ => is(state),
                }
            }
        }
    }
}

/// When the one-time number of a text ends. The layout is NEAR Intents' versioned nonce: a tag, version 0, four bytes
/// of the contract's salt, the end in nanoseconds, and 15 bytes more. The caller has checked that it is 32 bytes.
fn nonce_end(base64: &str) -> Option<u64> {
    const LETTERS: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let six = |c: u8| LETTERS.iter().position(|l| *l == c).map(|n| n as u32);
    let mut bytes = vec![];
    for four in base64.as_bytes().chunks_exact(4).take(6) {
        let n = four.iter().try_fold(0, |n, c| Some(n << 6 | six(*c)?))?;
        bytes.extend_from_slice(&n.to_be_bytes()[1..]);
    }
    let end = bytes
        .strip_prefix(&[0x56, 0x28, 0xf6, 0xc6, 0])?
        .get(4..12)?;
    Some(u64::from_le_bytes(end.try_into().ok()?).div_ceil(1_000_000))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    const ALL: [State; 10] = [
        State::Ready,
        State::Sending,
        State::Moving,
        State::Done,
        State::Refunded,
        State::Failed,
        State::Review,
        State::Cancelled,
        State::Expired,
        State::NotSent,
    ];

    /// The shared vectors that ask what one event does, with their time, terms and text.
    fn events() -> Vec<Value> {
        let all: Vec<Value> = serde_json::from_str(include_str!("../vectors.json")).unwrap();
        let steps = all.into_iter().map(|v| v["request"].clone());
        steps
            .filter(|r| r["op"] == "withdrawalStep" && r["state"] != "paid")
            .map(|mut r| {
                r.as_object_mut()
                    .unwrap()
                    .retain(|k, _| k != "op" && k != "v");
                r
            })
            .collect()
    }

    /// Every event in the vectors, in every state. Together they cover any order and repetition.
    #[test]
    fn no_sequence_of_events_can_send_twice() {
        let events = events();
        assert!(events.len() > 100);
        let mut moves = HashSet::new();
        for from in ALL {
            for event in &events {
                let mut request = event.clone();
                request["state"] = json!(from);
                let Ok(step) = serde_json::from_value::<Step>(request) else {
                    continue;
                };
                let Ok(next) = step.next() else { continue };
                let to: State = serde_json::from_value(next["state"].clone()).unwrap();
                let kind = event["event"]["kind"].as_str().unwrap().to_owned();
                if from != to {
                    moves.insert((format!("{from:?}"), kind, format!("{to:?}")));
                }
            }
        }
        let is = |s: &str, states: &[&str]| states.contains(&s);
        for (from, kind, to) in &moves {
            assert!(to != "Ready", "{from} {kind}: terms can't come back");
            assert!(
                to != "Sending" || (from == "Ready" && kind == "send"),
                "{from} {kind}: only the first signature sends"
            );
            assert!(
                is(from, &["Ready", "Sending", "Moving"]),
                "{from} {kind} {to}: an end is an end"
            );
            assert!(
                from != "Ready" || is(to, &["Sending", "Cancelled", "Expired"]),
                "{from} {kind} {to}"
            );
            assert!(from != "Moving" || to != "NotSent", "money was seen");
        }
        let reached: HashSet<&String> = moves.iter().map(|m| &m.2).collect();
        assert_eq!(reached.len(), 9, "every other state is reachable");
    }
}

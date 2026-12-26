//! What a merchant types for a withdrawal, and whether the text their wallet will sign is exactly that payment.

use crate::units::{is_evm_address, typed_units, utc_ms, Asset};
use crate::{need, Refusal};
use serde::de::{MapAccess, Visitor};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

/// Where private balances live.
pub(crate) const VERIFIER: &str = "intents.far";
/// The bridge that mints private tokens. NEAR Intents publishes it as part of every private token id.
pub(crate) const MINTER: &str = "51e8f94d77b5e90dc9852ca6113771e11e8382ce69473a75e313e41665de7cbe";

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Input {
    // Both come straight from a person, so any JSON value must get the right error.
    pub(crate) destination: Value,
    pub(crate) amount: Value,
}

impl Input {
    pub fn check(&self) -> Result<u128, Refusal> {
        need(
            self.destination.as_str().is_some_and(is_evm_address),
            Refusal::BadDestination,
        )?;
        self.amount
            .as_str()
            .and_then(|a| typed_units(a, Asset::NearUsdc.decimals()))
            .ok_or(Refusal::BadAmount)
    }
}

/// The one payment the merchant agreed to, taken from a checked quote.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Payment {
    pub account: String,
    pub deposit_address: String,
    pub amount: String,
    pub deadline: u64,
}

/// The parts of a text that a wallet signs.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Text {
    pub message: String,
    pub nonce: String,
    pub recipient: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct IntentCheck {
    pub(crate) now: u64,
    pub(crate) payment: Payment,
    /// The provider's reply, which can be anything.
    pub(crate) intent: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Intent {
    standard: String,
    payload: Payload,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Payload {
    message: String,
    nonce: String,
    recipient: String,
    #[serde(default, rename = "callbackUrl")]
    callback_url: Option<Value>,
}

/// JSON readers disagree on repeated keys. These types refuse a repeat at every level, so the contract can't read
/// something we didn't.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Message {
    deadline: String,
    intents: Vec<Transfer>,
    signer_id: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Transfer {
    intent: String,
    receiver_id: String,
    #[serde(deserialize_with = "pairs")]
    tokens: Vec<(String, String)>,
}

/// Every entry of a JSON object, repeats included.
fn pairs<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<(String, String)>, D::Error> {
    struct Pairs;
    impl<'de> Visitor<'de> for Pairs {
        type Value = Vec<(String, String)>;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("an object of token amounts")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
            let mut out = Vec::new();
            while let Some(entry) = map.next_entry()? {
                out.push(entry);
            }
            Ok(out)
        }
    }
    d.deserialize_map(Pairs)
}

/// 32 bytes in canonical base64: 43 characters and one "=", with the two unused bits zero.
fn is_nonce(s: &str) -> bool {
    let Some(body) = s.strip_suffix('=') else {
        return false;
    };
    body.len() == 43
        && body
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
        && body.ends_with([
            'A', 'E', 'I', 'M', 'Q', 'U', 'Y', 'c', 'g', 'k', 'o', 's', 'w', '0', '4', '8',
        ])
}

impl IntentCheck {
    /// Accepts one transfer of the agreed amount to the agreed deposit address, and nothing else.
    pub fn check(self) -> Result<(), Refusal> {
        self.read().map(|_| ())
    }

    /// The same check. Returns the text and when it ends.
    pub(crate) fn read(self) -> Result<(Text, u64), Refusal> {
        let IntentCheck {
            now,
            payment,
            intent,
        } = self;
        let no = Refusal::IntentMismatch;
        // serde can also read a struct from an array, so ask for objects.
        need(
            intent.is_object() && intent.get("payload").is_some_and(Value::is_object),
            no,
        )?;
        let intent: Intent = serde_json::from_value(intent).map_err(|_| no)?;
        let Payload {
            message,
            nonce,
            recipient,
            callback_url,
        } = intent.payload;
        need(
            intent.standard == "nep413"
                && recipient == VERIFIER
                && callback_url.is_none_or(|u| u.is_null())
                && is_nonce(&nonce),
            no,
        )?;

        let shape: Value = serde_json::from_str(&message).map_err(|_| no)?;
        let objects = shape
            .get("intents")
            .and_then(Value::as_array)
            .is_some_and(|a| a.iter().all(Value::is_object));
        need(objects, no)?;
        let m: Message = serde_json::from_str(&message).map_err(|_| no)?;
        let until = utc_ms(&m.deadline, true).ok_or(no)?;
        need(
            m.signer_id == payment.account && until > now && until <= payment.deadline,
            no,
        )?;
        let [t] = m.intents.as_slice() else {
            return Err(no);
        };
        let private_usdc = format!("imt:{MINTER}:{}", Asset::NearUsdc.id());
        need(
            t.intent == "transfer"
                && t.receiver_id == payment.deposit_address
                && t.tokens == [(private_usdc, payment.amount)],
            no,
        )?;
        let text = Text {
            message,
            nonce,
            recipient,
        };
        Ok((text, until))
    }
}

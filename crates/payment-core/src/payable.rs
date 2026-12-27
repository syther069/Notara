//! Whether an invoice may be quoted now, and the exact route to ask the provider for.
//! The route is built here from the signed terms, so nothing a browser sends can change it.

use crate::quote::{deposit, MAX_PAYMENT};
use crate::units::{base_units, is_evm_address, utc_ms, Asset};
use crate::{need, Refusal};
use serde::Deserialize;
use serde_json::{json, Value};

/// Less than this is too short to pay in, and more gives the price too long to move.
const SHORTEST_MS: u64 = 10 * 60_000;
const LONGEST_MS: u64 = 60 * 60_000;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Ask {
    now: u64,
    /// The wallet that signed in.
    payer: String,
    /// "unpaid", "cancelled", or the state of the attempt that is open or paid.
    state: String,
    terms: Terms,
    /// The merchant's signature still matches these terms, and the key is still theirs.
    signed: bool,
    /// The merchant passed the withdrawal test with a key that NEAR Intents still accepts.
    ready: bool,
    risk: Risk,
    /// When the quote should end.
    deadline: String,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Terms {
    merchant: String,
    payer: String,
    amount: String,
    expires: String,
}

/// The risk check's decision and what it was about.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Risk {
    network: String,
    recipient: String,
    asset: String,
    amount: String,
    decision: Decision,
    first_payment_warn_above: Option<String>,
}

#[derive(Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
enum Decision {
    Allow,
    Warn,
    Block,
}

impl Ask {
    pub fn route(&self) -> Result<Value, Refusal> {
        let Terms {
            merchant,
            payer,
            amount,
            expires,
        } = &self.terms;
        need(
            is_evm_address(payer) && self.payer.eq_ignore_ascii_case(payer),
            Refusal::NotAllowed,
        )?;
        need(self.state != "cancelled", Refusal::Cancelled)?;
        need(self.state == "unpaid", Refusal::AlreadyOpen)?;
        let units = base_units(amount).ok_or(Refusal::UnsafeAmount)?;
        need(units <= MAX_PAYMENT, Refusal::OverLimit)?;

        let time = |t: &str| utc_ms(t, false).ok_or(Refusal::BadExpiry);
        let (until, expires) = (time(&self.deadline)?, time(expires)?);
        need(
            until <= expires
                && (SHORTEST_MS..=LONGEST_MS).contains(&until.saturating_sub(self.now)),
            Refusal::BadExpiry,
        )?;

        need(self.signed, Refusal::BadSignature)?;
        need(self.ready, Refusal::NotReady)?;

        let risk = &self.risk;
        need(
            risk.network == "mainnet"
                && risk.recipient == *merchant
                && risk.asset == Asset::NearUsdc.contract()
                && risk.amount == *amount,
            Refusal::BadRequest,
        )?;
        need(risk.decision != Decision::Block, Refusal::Blocked)?;

        // A BSC wallet has no NEAR history, so nobody can say whether this is a first payment.
        let limit = risk.first_payment_warn_above.as_deref();
        let unchecked = limit.and_then(base_units).is_none_or(|most| units > most);
        let (route, bound) = deposit(merchant, payer, units, &self.deadline)?;
        Ok(json!({ "route": route, "bound": bound, "firstPaymentUnchecked": unchecked }))
    }
}

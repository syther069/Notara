//! What a merchant enters for a private invoice, before their wallet signs it.

use crate::quote::MAX_PAYMENT;
use crate::units::{is_evm_address, typed_units, utc_ms, Asset};
use crate::{need, Refusal};
use serde::Deserialize;
use serde_json::Value;

/// A due date can be a year away, and an invoice stays payable for 30 days after it.
const LONGEST_MS: u64 = 400 * 24 * 3_600_000;

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Terms {
    now: u64,
    // These come straight from a person, so any JSON value must get the right error.
    payer: Value,
    amount: Value,
    expires: Value,
}

impl Terms {
    /// The USDC amount in base units.
    pub fn check(&self) -> Result<u128, Refusal> {
        need(
            self.payer.as_str().is_some_and(is_evm_address),
            Refusal::BadPayer,
        )?;
        let units = self
            .amount
            .as_str()
            .and_then(|a| typed_units(a, Asset::NearUsdc.decimals()))
            .ok_or(Refusal::BadAmount)?;
        need(units <= MAX_PAYMENT, Refusal::OverLimit)?;
        let until = self
            .expires
            .as_str()
            .and_then(|e| utc_ms(e, false))
            .ok_or(Refusal::BadExpiry)?;
        need(
            until > self.now && until - self.now <= LONGEST_MS,
            Refusal::BadExpiry,
        )?;
        Ok(units)
    }
}

//! Which receipt fields each viewer may see. The server passes the record, and only the answer may be sent on.

use crate::units::utc_ms;
use crate::{need, Refusal};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};

/// Every field a receipt can have. An unknown one is refused, so a new column can't leak before it gets a rule.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Field {
    InvoiceId,
    MerchantName,
    Description,
    Amount,
    Asset,
    PaidAt,
    MerchantAccount,
    PayerAddress,
    DepositTx,
    ProviderReference,
    /// Everything in the merchant's private balance when they look. It can't prove this one payment.
    MerchantBalance,
}

impl Field {
    /// Safe to show a third party. The others would let them find the payment or the people on a public chain.
    fn shareable(self) -> bool {
        use Field::*;
        matches!(
            self,
            InvoiceId | MerchantName | Description | Amount | Asset | PaidAt
        )
    }
}

/// The longest a link to a receipt can last.
const LONGEST_MS: u64 = 90 * 24 * 3_600_000;
/// With six digits, someone who has only the link gets in 5 times in a million.
const MOST_TRIES: u32 = 5;

/// The browser that asks, seen from the link. A code works once and ties the link to the browser it was typed into.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum Browser {
    /// The one the link belongs to.
    Same,
    /// The link belongs to no browser yet.
    New,
    Other,
}

/// Someone who opens a link that a merchant sent them, whatever it shows.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Access {
    pub expires_at: u64,
    pub revoked: bool,
    pub browser: Browser,
    /// This request brought the right code.
    pub code: bool,
    /// Codes tried on this link so far, this one included.
    pub tries: u32,
}

impl Access {
    pub fn opens(&self, now: u64) -> bool {
        let proven = match self.browser {
            Browser::Same => true,
            Browser::New => self.code && self.tries <= MOST_TRIES,
            Browser::Other => false,
        };
        proven && !self.revoked && now < self.expires_at
    }
}

/// When a link ends, in milliseconds. `until` comes straight from the merchant.
pub(crate) fn link_end(now: u64, until: &Value) -> Result<u64, Refusal> {
    let until = until
        .as_str()
        .and_then(|u| utc_ms(u, true))
        .ok_or(Refusal::BadExpiry)?;
    need(until > now && until - now <= LONGEST_MS, Refusal::BadExpiry)?;
    Ok(until)
}

#[derive(Debug, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Viewer {
    Merchant,
    Payer,
    /// Someone the merchant shared this receipt with.
    Shared {
        fields: Vec<Field>,
        expires_at: u64,
        revoked: bool,
        browser: Browser,
        /// This request brought the right code.
        code: bool,
        /// Codes tried on this link so far, this one included.
        tries: u32,
    },
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct View {
    now: u64,
    viewer: Viewer,
    settled: bool,
    /// The merchant's signature still matches the terms in the record.
    signed: bool,
    record: BTreeMap<Field, String>,
}

impl View {
    pub fn fields(self) -> Result<BTreeMap<Field, String>, Refusal> {
        need(self.settled, Refusal::NotAllowed)?;
        need(self.signed, Refusal::BadSignature)?;
        if let Viewer::Shared {
            fields,
            expires_at,
            revoked,
            browser,
            code,
            tries,
        } = &self.viewer
        {
            let access = Access {
                expires_at: *expires_at,
                revoked: *revoked,
                browser: *browser,
                code: *code,
                tries: *tries,
            };
            need(
                access.opens(self.now)
                    && !fields.is_empty()
                    && fields.iter().all(|f| f.shareable()),
                Refusal::NotAllowed,
            )?;
        }
        let visible = |f: &Field| match &self.viewer {
            Viewer::Merchant => true,
            Viewer::Payer => !matches!(f, Field::ProviderReference | Field::MerchantBalance),
            Viewer::Shared { fields, .. } => fields.contains(f),
        };
        let mut seen: BTreeMap<_, _> = self
            .record
            .into_iter()
            .filter(|(f, _)| visible(f))
            .collect();
        // The minute, next to the amount, would make the client's payment easy to find on a public chain.
        if let (Viewer::Shared { .. }, Some(at)) = (&self.viewer, seen.get_mut(&Field::PaidAt)) {
            utc_ms(at, false).ok_or(Refusal::BadRequest)?;
            at.truncate("2026-12-24".len());
        }
        Ok(seen)
    }
}

/// A link to one receipt that a merchant wants to make for one person.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Link {
    now: u64,
    fields: BTreeSet<Field>,
    // Straight from the merchant, so any JSON value must get the right error.
    until: Value,
}

#[derive(Debug, Serialize)]
pub struct Allowed {
    fields: BTreeSet<Field>,
    /// When the link ends, in milliseconds.
    until: u64,
}

impl Link {
    pub fn check(self) -> Result<Allowed, Refusal> {
        need(
            !self.fields.is_empty() && self.fields.iter().all(|f| f.shareable()),
            Refusal::NotAllowed,
        )?;
        Ok(Allowed {
            until: link_end(self.now, &self.until)?,
            fields: self.fields,
        })
    }
}

//! The terms of a private invoice: what a merchant may enter, the exact text their wallet signs, how long the invoice can
//! be paid and is kept, and what is shown of it.

use crate::quote::MAX_PAYMENT;
use crate::units::{base_units, checksummed, is_evm_address, typed_units, utc_ms, utc_text, Asset};
use crate::{need, Refusal};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

const DAY_MS: u64 = 24 * 3_600_000;
/// How long after its due date, or after it was made, an invoice can still be paid.
const PAYABLE_MS: u64 = 30 * DAY_MS;
/// How long an unpaid invoice is kept after that.
const KEEP_UNPAID_MS: u64 = 30 * DAY_MS;
/// How long a paid invoice is kept, counted from the payment.
const KEEP_PAID_MS: u64 = 365 * DAY_MS;
/// A due date can be a year away, and an invoice stays payable for 30 days after it.
const LONGEST_MS: u64 = 400 * DAY_MS;
/// In UTF-16 units, the way a browser counts the letters in a field. An emoji is two or more.
const LONGEST_TEXT: usize = 200;

/// What a merchant enters, before their wallet signs it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Entry {
    now: u64,
    /// The account that is signed in.
    merchant: String,
    description: String,
    due_date: Option<String>,
    // These come straight from a person, so any JSON value must get the right error.
    payer: Value,
    amount: Value,
    /// Null the first time. The answer's value comes back with the signature.
    expires: Value,
}

/// Everything the merchant agrees to.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Terms {
    /// The merchant's NEAR account. The money goes to its private NEAR Intents balance.
    merchant: String,
    /// The only wallet that may see and pay it.
    payer: String,
    /// USDC on NEAR, in base units.
    amount: String,
    description: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    due_date: Option<String>,
    expires: String,
}

impl Entry {
    pub fn terms(self) -> Result<Terms, Refusal> {
        let description = self.description.trim_matches(is_space);
        let long = description.encode_utf16().count() > LONGEST_TEXT;
        need(!description.is_empty() && !long, Refusal::BadDescription)?;
        need(!description.contains(could_mislead), Refusal::HiddenText)?;
        let due = self.due_date.as_deref().map(|d| due_day(d, self.now));
        let due = due.transpose()?;

        let payer = self.payer.as_str().filter(|p| is_evm_address(p));
        let payer = payer.ok_or(Refusal::BadPayer)?;
        let units = self
            .amount
            .as_str()
            .and_then(|a| typed_units(a, Asset::NearUsdc.decimals()))
            .ok_or(Refusal::BadAmount)?;
        need(units <= MAX_PAYMENT, Refusal::OverLimit)?;
        let until = match &self.expires {
            // The whole due date counts, so this starts when it is over.
            Value::Null => Some(
                self.now
                    .max(due.map_or(0, |d| d + DAY_MS))
                    .saturating_add(PAYABLE_MS),
            ),
            sent => sent.as_str().and_then(|e| utc_ms(e, false)),
        };
        let until = until.ok_or(Refusal::BadExpiry)?;
        need(
            until > self.now && until - self.now <= LONGEST_MS,
            Refusal::BadExpiry,
        )?;
        Ok(Terms {
            merchant: self.merchant,
            payer: checksummed(payer),
            amount: units.to_string(),
            description: description.into(),
            due_date: self.due_date,
            expires: utc_text(until).ok_or(Refusal::BadExpiry)?,
        })
    }
}

/// What JavaScript's `trim` takes away, which is what the first invoices were signed with. Unicode's own list has the
/// "next line" control character too, and doesn't have the byte order mark.
fn is_space(c: char) -> bool {
    c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}')
}

/// A line break or a hidden direction mark could make the signed text read as something else.
fn could_mislead(c: char) -> bool {
    c.is_control()
        || matches!(c, '\u{2028}' | '\u{2029}' | '\u{200e}' | '\u{200f}')
        || matches!(c, '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
}

/// The start of a due date such as "2026-12-31". Two days ago still counts, because somewhere it may be that day.
fn due_day(date: &str, now: u64) -> Result<u64, Refusal> {
    let start = |date: &str| utc_ms(&format!("{date}T00:00:00Z"), false);
    need(date.is_ascii() && date.len() == 10, Refusal::BadDueDate)?;
    let Some(day) = start(date) else {
        // A real day before 1970 is in the past, and not a typo. The calendar repeats every 400 years.
        let year = date[..4].parse::<u64>().ok().filter(|y| *y < 1970);
        let later = year.and_then(|y| start(&format!("{}{}", y + 2000, &date[4..])));
        return Err(later.map_or(Refusal::BadDueDate, |_| Refusal::DuePast));
    };
    need(day + 2 * DAY_MS >= now, Refusal::DuePast)?;
    need(day <= now.saturating_add(366 * DAY_MS), Refusal::DueTooFar)?;
    Ok(day)
}

/// The text for terms that are about to be signed, or that were. Saved signatures are checked against it again, so it
/// must never change. A new meaning needs a new version number, so an old signature can't be read as it.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Signed {
    terms: Terms,
}

impl Signed {
    pub fn text(self) -> Result<Value, Refusal> {
        let Terms {
            merchant,
            payer,
            amount,
            description,
            due_date,
            expires,
        } = &self.terms;
        let amount = usdc(base_units(amount).ok_or(Refusal::UnsafeAmount)?);
        let until = utc_ms(expires, false).ok_or(Refusal::BadExpiry)?;
        let due = due_date
            .as_ref()
            .map_or(String::new(), |d| format!("\nDue: {d}"));
        let text = format!(
            "Notara private invoice, version 1
Pay to: {merchant}, private NEAR Intents balance
Only for: {payer} on BNB Smart Chain
Amount: {amount} USDC
For: {description}{due}
Payable until: {expires}
Network: mainnet
Route: basic confidential, exact amount received
Client pays with: {}
You receive: {}",
            Asset::BscUsdt.id(),
            Asset::NearUsdc.id()
        );
        // Unless it is paid. Then `KeepPaid` counts from the payment.
        Ok(json!({ "text": text, "deleteAt": until + KEEP_UNPAID_MS }))
    }
}

/// Base units as "99.5", without zeros at the end.
fn usdc(units: u128) -> String {
    let one = 10u128.pow(Asset::NearUsdc.decimals());
    let text = format!("{}.{:06}", units / one, units % one);
    text.trim_end_matches('0').trim_end_matches('.').into()
}

/// Which paid invoices are still kept.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct KeepPaid {
    now: u64,
}

impl KeepPaid {
    /// An invoice paid after this moment stays.
    pub fn since(&self) -> Result<String, Refusal> {
        utc_text(self.now.saturating_sub(KEEP_PAID_MS)).ok_or(Refusal::BadRequest)
    }
}

/// Everything known about an invoice, for the two people it is between. Both see the same.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct View {
    invoice: Map<String, Value>,
}

impl View {
    /// Named field by field, so a new stored field stays private until it is added here. The signature is one of those.
    pub fn shown(mut self) -> Value {
        let mut terms = match self.invoice.remove("terms") {
            Some(Value::Object(terms)) => terms,
            _ => Map::new(),
        };
        terms.retain(|name, _| {
            matches!(
                name.as_str(),
                "merchant" | "payer" | "amount" | "description" | "dueDate" | "expires"
            )
        });
        self.invoice.retain(|name, _| {
            matches!(
                name.as_str(),
                "id" | "role" | "createdAt" | "state" | "earlier" | "closed" | "needsMerchant"
            )
        });
        self.invoice.insert("terms".into(), terms.into());
        self.invoice.into()
    }
}

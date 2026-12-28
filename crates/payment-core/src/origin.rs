//! Where a withdrawal's money came from: which paid invoices explain it, what the client signed about them, whether the
//! payout is really on BNB Smart Chain, and what one reviewer may see of all that.
//!
//! What matters most: no part of a paid invoice explains two withdrawals, what isn't explained is always said, and
//! nothing about a client is shown unless they agreed.
//! Everything is counted in the USDC that left the private balance. The USDT that arrived is only compared with the chain.

use crate::evidence::{address_in, word, Mined, TRANSFER};
use crate::payout::State;
use crate::receipt::{link_end, Access};
use crate::units::{base_units, decimal, is_evm_address, typed_units, utc_ms, Asset};
use crate::units::{BSC_USDT_CONTRACT as USDT, DAY_MS};
use crate::{need, Refusal};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::BTreeSet;

/// The most invoices behind one withdrawal, so that a person can still read it.
const MOST_INVOICES: usize = 20;
/// How long a client has to sign the text they asked for.
const ANSWER_MS: u64 = 10 * 60_000;
/// Paid invoices are deleted a year after the payment. Before that, a period can't miss one.
const KEPT_MS: u64 = 365 * DAY_MS;

// ---- paid invoices

/// One private invoice, as Notara's own records have it.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Payment {
    merchant: String,
    settled: bool,
    /// The merchant's signature still matches the invoice's terms.
    signed: bool,
    amount: String,
    /// When Notara confirmed the payment.
    paid_at: String,
}

/// A withdrawal that `merchant` made from their private balance.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Withdrawal {
    merchant: String,
    state: State,
    /// USDC that left the balance.
    amount: String,
    made: String,
}

fn units(s: &str) -> Result<u128, Refusal> {
    base_units(s).ok_or(Refusal::BadRequest)
}

fn sum(amounts: &[String]) -> Result<u128, Refusal> {
    amounts.iter().try_fold(0u128, |all, a| {
        all.checked_add(units(a)?).ok_or(Refusal::BadRequest)
    })
}

impl Payment {
    /// When this payment was made, if it can explain that withdrawal.
    fn before(&self, w: &Withdrawal) -> Result<u64, Refusal> {
        need(
            self.settled && self.merchant == w.merchant,
            Refusal::NotAllowed,
        )?;
        need(self.signed, Refusal::BadSignature)?;
        let paid = utc_ms(&self.paid_at, true).ok_or(Refusal::BadRequest)?;
        let made = utc_ms(&w.made, false).ok_or(Refusal::BadRequest)?;
        need(paid < made, Refusal::TooLate)?;
        Ok(paid)
    }
}

/// An invoice with every part of it that already explains some withdrawal.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Paid {
    id: String,
    used: Vec<String>,
    payment: Payment,
}

impl Paid {
    fn left(&self) -> Result<u128, Refusal> {
        units(&self.payment.amount)?
            .checked_sub(sum(&self.used)?)
            .ok_or(Refusal::BadRequest)
    }
}

// ---- which invoices explain a withdrawal

/// The invoices a merchant picked for one finished withdrawal.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Choice {
    withdrawal: Withdrawal,
    /// The parts of other invoices that already explain it. They stay.
    before: Vec<String>,
    invoices: Vec<Paid>,
}

#[derive(Debug, Serialize)]
pub struct Explained {
    /// The new parts, oldest payment first.
    parts: Vec<Value>,
    explained: String,
    unexplained: String,
}

impl Choice {
    pub fn explain(self) -> Result<Explained, Refusal> {
        let w = &self.withdrawal;
        need(w.state == State::Done, Refusal::NotReady)?;
        let count = self.before.len() + self.invoices.len();
        let ids: BTreeSet<&str> = self.invoices.iter().map(|i| i.id.as_str()).collect();
        need(
            count > 0 && ids.len() == self.invoices.len(),
            Refusal::BadRequest,
        )?;
        need(count <= MOST_INVOICES, Refusal::TooMany)?;
        let total = units(&w.amount)?;
        let mut rest = total
            .checked_sub(sum(&self.before)?)
            .ok_or(Refusal::BadRequest)?;
        let mut paid = vec![];
        for i in &self.invoices {
            paid.push((i.payment.before(w)?, i.id.as_str(), i.left()?));
        }
        paid.sort();
        let mut parts = vec![];
        for (_, invoice, left) in paid {
            need(left > 0, Refusal::AlreadyUsed)?;
            // An invoice that isn't needed would show the reviewer a client for nothing.
            need(rest > 0, Refusal::NotNeeded)?;
            let part = left.min(rest);
            rest -= part;
            parts.push(json!({ "invoice": invoice, "amount": part.to_string() }));
        }
        Ok(Explained {
            parts,
            explained: (total - rest).to_string(),
            unexplained: rest.to_string(),
        })
    }
}

/// Which of these invoices could still explain the withdrawal, and with how much.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Choices {
    withdrawal: Withdrawal,
    invoices: Vec<Paid>,
}

impl Choices {
    pub fn list(self) -> Result<Value, Refusal> {
        need(self.withdrawal.state == State::Done, Refusal::NotReady)?;
        let left = |i: &Paid| {
            i.payment.before(&self.withdrawal).ok()?;
            i.left().ok().filter(|left| *left > 0)
        };
        Ok(self
            .invoices
            .iter()
            .filter_map(|i| Some(json!({ "invoice": i.id, "left": left(i)?.to_string() })))
            .collect())
    }
}

// ---- what the client signs

/// The client's statement about their own invoice. The server fills it in from the invoice, never from the request.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Statement {
    /// The address of the page that asks, such as "https://notara.example".
    site: String,
    invoice: String,
    merchant: String,
    payer: String,
    amount: String,
    description: String,
    due_date: Option<String>,
    nonce: String,
    /// When the client asked for the text.
    asked: String,
}

/// One line that reads the way it is written. A line break or a hidden direction mark could add words to the text.
fn is_line(s: &str) -> bool {
    let hidden = |c: char| {
        c.is_control()
            || matches!(c, '\u{2028}' | '\u{2029}' | '\u{200e}' | '\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}')
    };
    !s.is_empty() && !s.contains(hidden)
}

fn is_site(s: &str) -> bool {
    let host = s
        .strip_prefix("https://")
        .or_else(|| s.strip_prefix("http://"));
    host.is_some_and(|h| {
        !h.is_empty()
            && h.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b".-:[]".contains(&b))
    })
}

/// The start of a day such as "2026-12-24", in milliseconds.
fn day(s: &str) -> Option<u64> {
    utc_ms(&format!("{s}T00:00:00Z"), false)
}

impl Statement {
    /// Exactly what the client's wallet signs. A new meaning needs a new version number.
    pub fn text(&self) -> Result<String, Refusal> {
        let lines = [&self.invoice, &self.merchant, &self.description];
        let number = self.nonce.len() == 32 && self.nonce.bytes().all(|b| b.is_ascii_hexdigit());
        let due = match &self.due_date {
            None => String::new(),
            Some(d) => {
                day(d).ok_or(Refusal::BadRequest)?;
                format!("Due: {d}\n")
            }
        };
        need(
            is_site(&self.site)
                && lines.iter().all(|l| is_line(l))
                && is_evm_address(&self.payer)
                && number
                && utc_ms(&self.asked, false).is_some(),
            Refusal::BadRequest,
        )?;
        let Statement {
            site,
            invoice,
            merchant,
            payer,
            description,
            nonce,
            asked,
            ..
        } = self;
        let amount = decimal(units(&self.amount)?, Asset::NearUsdc.decimals());
        Ok(format!(
            "Statement about a private Notara invoice

This is my wallet, and I pay or have paid this invoice with it:
{payer}

Business: {merchant}
Amount: {amount} USDC
For: {description}
{due}Invoice: {invoice}

The business may show this statement, my wallet and my payment to someone who has to check where its money came from.

This signature can't move money.

Site: {site}
Chain ID: 56
Version: 1
Number: {nonce}
Time: {asked}"
        ))
    }
}

/// A signed statement that came back.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Answer {
    now: u64,
    /// When the client asked for this text.
    asked: String,
    /// When they last answered, yes or no.
    last: Option<String>,
    payer: String,
    /// Whose signature it is, if it can be read.
    signer: Option<String>,
}

fn signed_by(payer: &str, signer: &Option<String>) -> bool {
    signer
        .as_ref()
        .is_some_and(|s| s.eq_ignore_ascii_case(payer))
}

impl Answer {
    pub fn check(&self) -> Result<(), Refusal> {
        let time = |t: &str| utc_ms(t, false).ok_or(Refusal::BadRequest);
        let asked = time(&self.asked)?;
        need(asked <= self.now, Refusal::BadRequest)?;
        need(self.now - asked < ANSWER_MS, Refusal::TooLate)?;
        // An answer counts only for a text asked for after the last one. So an old yes can't undo a no.
        if let Some(last) = &self.last {
            need(asked > time(last)?, Refusal::AlreadyUsed)?;
        }
        need(signed_by(&self.payer, &self.signer), Refusal::BadSignature)
    }
}

// ---- the payout on the chain

/// What the provider said it paid out, next to what BNB Smart Chain says about that transaction.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct PayoutCheck {
    made: String,
    destination: String,
    /// USDT that arrived, as the provider reported it.
    amount: String,
    tx: String,
    /// Empty if the chain doesn't have it, or didn't answer.
    mined: Option<Mined>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Seen {
    /// Not there, or not readable. Look again later.
    NotYet,
    Confirmed,
    /// The transaction is there, and it isn't this payout.
    Wrong,
}

#[derive(Debug, Serialize)]
pub struct Found {
    seen: Seen,
    /// When the payout's block was made, in milliseconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    at: Option<u64>,
}

impl PayoutCheck {
    pub fn check(&self) -> Result<Found, Refusal> {
        let made = utc_ms(&self.made, false).ok_or(Refusal::BadRequest)?;
        let amount = units(&self.amount)?;
        let found = self.mined.as_ref().and_then(|m| self.read(m, made, amount));
        let (seen, at) = found.unwrap_or((Seen::NotYet, None));
        Ok(Found { seen, at })
    }

    /// Nothing if a fact is missing or can't be read.
    fn read(&self, m: &Mined, made: u64, amount: u128) -> Option<(Seen, Option<u64>)> {
        let is = |v: &Value, want: &str| v.as_str().is_some_and(|v| v.eq_ignore_ascii_case(want));
        if !is(&m.receipt["transactionHash"], &self.tx) {
            return None;
        }
        let wrong = Some((Seen::Wrong, None));
        match m.receipt["status"].as_str()? {
            "0x1" => {}
            "0x0" => return wrong,
            _ => return None,
        }
        let at = m.at()?;
        let want = format!("{amount:064x}");
        let mut paid = false;
        for log in m.receipt["logs"].as_array()? {
            let topics = &log["topics"];
            if is(&log["address"], USDT)
                && is(&topics[0], TRANSFER)
                && is(&json!(address_in(&topics[2])), &self.destination)
            {
                paid |= word(&log["data"])?.eq_ignore_ascii_case(&want);
            }
        }
        // Blocks have whole seconds. An older transaction paid for something else.
        if !paid || at.saturating_add(999) < made {
            return wrong;
        }
        Some((Seen::Confirmed, Some(at)))
    }
}

// ---- links

/// How long a link to any of this may last.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LinkEnd {
    now: u64,
    until: Value,
}

impl LinkEnd {
    pub fn check(&self) -> Result<u64, Refusal> {
        link_end(self.now, &self.until)
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct LinkOpen {
    now: u64,
    link: Access,
}

impl LinkOpen {
    pub fn check(&self) -> Result<(), Refusal> {
        need(self.link.opens(self.now), Refusal::NotAllowed)
    }
}

// ---- what one reviewer sees

/// Everything known about an explained withdrawal. Only the answer may be sent on. It groups each fact by who vouches
/// for it, and a field without a rule here is refused.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Pack {
    now: u64,
    link: Access,
    payout: Payout,
    parts: Vec<Part>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Payout {
    withdrawal: Withdrawal,
    destination: String,
    /// USDT, as the provider reported it.
    received: String,
    tx: String,
    seen: Seen,
    at: Option<String>,
}

/// One invoice, and how much of it explains this withdrawal.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Part {
    used: String,
    payment: Payment,
    invoice: String,
    description: String,
    due_date: Option<String>,
    payer: String,
    deposit_tx: String,
    /// The client was in the preview that the business looked at. Agreeing later adds nothing to an old link.
    show_client: bool,
    /// What the client signed, if their last answer was yes.
    client: Option<Signed>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Signed {
    site: String,
    nonce: String,
    asked: String,
    signature: String,
    /// Whose signature that is over exactly this statement, if it can be read.
    signer: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    withdrawn: String,
    made_on: String,
    payout: Value,
    invoices: Vec<Value>,
    explained: String,
    unexplained: String,
}

/// Only the day of a time.
fn on(time: &str) -> String {
    time.chars().take("2026-12-24".len()).collect()
}

impl Part {
    fn view(self) -> Result<Value, Refusal> {
        let client = match self.client {
            Some(c) if self.show_client && signed_by(&self.payer, &c.signer) => {
                let text = Statement {
                    site: c.site,
                    invoice: self.invoice.clone(),
                    merchant: self.payment.merchant.clone(),
                    payer: self.payer.clone(),
                    amount: self.payment.amount.clone(),
                    description: self.description.clone(),
                    due_date: self.due_date,
                    nonce: c.nonce,
                    asked: c.asked,
                }
                .text()?;
                json!({
                    "signedByClient": { "wallet": self.payer, "text": text, "signature": c.signature },
                    "checkedOnChain": { "depositTx": self.deposit_tx },
                })
            }
            _ => Value::Null,
        };
        Ok(json!({
            "used": self.used,
            "signedByBusiness": {
                "account": self.payment.merchant, "invoice": self.invoice,
                "description": self.description, "amount": self.payment.amount,
            },
            // The minute, next to the amount, would make a hidden client's payment easy to find.
            "checkedByNotara": { "paidOn": on(&self.payment.paid_at) },
            "client": client,
        }))
    }
}

impl Pack {
    pub fn view(self) -> Result<Shown, Refusal> {
        let no = Refusal::NotAllowed;
        let Payout {
            withdrawal: w,
            destination,
            received,
            tx,
            seen,
            at,
        } = self.payout;
        need(
            self.link.opens(self.now) && w.state == State::Done && !self.parts.is_empty(),
            no,
        )?;
        for p in &self.parts {
            p.payment.before(&w).map_err(|_| no)?;
            need(units(&p.used)? <= units(&p.payment.amount)?, no)?;
        }
        let used: Vec<String> = self.parts.iter().map(|p| p.used.clone()).collect();
        let explained = sum(&used)?;
        let unexplained = units(&w.amount)?.checked_sub(explained).ok_or(no)?;
        let payout = if seen == Seen::Confirmed {
            let at = at.ok_or(Refusal::BadRequest)?;
            json!({ "checkedOnChain": { "destination": destination, "received": received, "tx": tx, "at": at } })
        } else {
            json!({ "onlyReported": { "destination": destination, "received": received, "tx": tx, "seen": seen } })
        };
        Ok(Shown {
            withdrawn: w.amount,
            made_on: on(&w.made),
            payout,
            invoices: self
                .parts
                .into_iter()
                .map(Part::view)
                .collect::<Result<_, _>>()?,
            explained: explained.to_string(),
            unexplained: unexplained.to_string(),
        })
    }
}

// ---- proof of earnings

/// "I was paid at least this much between these two days", without clients or single amounts.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Earnings {
    now: u64,
    merchant: String,
    // Straight from the merchant, so any JSON value must get the right error.
    from: Value,
    to: Value,
    at_least: Value,
    payments: Vec<Payment>,
}

impl Earnings {
    pub fn proof(self) -> Result<Value, Refusal> {
        let read = |v: &Value| v.as_str().and_then(day).ok_or(Refusal::BadDates);
        let (from, to) = (read(&self.from)?, read(&self.to)?);
        need(
            from <= to && to <= self.now && from.saturating_add(KEPT_MS) > self.now,
            Refusal::BadDates,
        )?;
        let at_least = self
            .at_least
            .as_str()
            .and_then(|a| typed_units(a, Asset::NearUsdc.decimals()))
            .ok_or(Refusal::BadAmount)?;
        let mut all = 0u128;
        for p in &self.payments {
            let paid = utc_ms(&p.paid_at, false).ok_or(Refusal::BadRequest)?;
            let counts = p.settled && p.signed && p.merchant == self.merchant;
            if counts && paid >= from && paid < to + DAY_MS {
                all = all
                    .checked_add(units(&p.amount)?)
                    .ok_or(Refusal::BadRequest)?;
            }
        }
        Ok(json!({
            "from": self.from, "to": self.to, "atLeast": at_least.to_string(), "enough": all >= at_least,
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Any split of any invoices over any withdrawals, asked one after the other.
    #[test]
    fn no_unit_is_ever_used_twice_and_nothing_is_overcovered() {
        let mut seed = 7u64;
        let mut next = |most: u64| {
            seed = seed
                .wrapping_mul(6_364_136_223_846_793_005)
                .wrapping_add(1_442_695_040_888_963_407);
            (seed >> 33) % most
        };
        for _ in 0..300 {
            let invoices: Vec<u64> = (0..5).map(|_| 1 + next(9)).collect();
            let mut used: Vec<Vec<String>> = vec![vec![]; 5];
            for _ in 0..6 {
                let amount = 1 + next(12);
                let picks: Vec<usize> = (0..5).filter(|_| next(2) == 1).collect();
                let ask = json!({
                    "withdrawal": { "merchant": "m.near", "state": "done", "amount": amount.to_string(), "made": "2026-12-24T12:00:00Z" },
                    "before": [],
                    "invoices": picks.iter().map(|i| json!({
                        "id": i.to_string(), "used": used[*i],
                        "payment": { "merchant": "m.near", "settled": true, "signed": true, "amount": invoices[*i].to_string(), "paidAt": "2026-12-01T00:00:00Z" },
                    })).collect::<Vec<_>>(),
                });
                let Ok(e) = serde_json::from_value::<Choice>(ask).unwrap().explain() else {
                    continue;
                };
                let mut all = 0;
                for p in &e.parts {
                    let n: u64 = p["amount"].as_str().unwrap().parse().unwrap();
                    assert!(n > 0);
                    all += n;
                    used[p["invoice"].as_str().unwrap().parse::<usize>().unwrap()]
                        .push(n.to_string());
                }
                assert_eq!(
                    (e.explained, e.unexplained),
                    (all.to_string(), (amount - all).to_string())
                );
            }
            for (amount, parts) in invoices.iter().zip(&used) {
                assert!(parts.iter().map(|p| p.parse::<u64>().unwrap()).sum::<u64>() <= *amount);
            }
        }
    }
}

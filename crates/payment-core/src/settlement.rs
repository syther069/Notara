//! What one more piece of evidence does to a payment attempt.
//!
//! The rules that matter most: an invoice is paid at most once, never without complete matching evidence, and a paid
//! invoice stays paid. Anything contradictory goes to a person. The server must save the answer in one transaction.

use crate::units::{base_units, is_evm_address, Asset};
use crate::{need, Refusal};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum State {
    /// No deposit seen.
    Awaiting,
    /// Less than the required amount arrived.
    Incomplete,
    Processing,
    /// The last answer proves nothing. A later clear answer can still resolve it.
    Unclear,
    /// Evidence contradicts itself. Only a person can resolve it.
    Review,
    Settled,
    Refunded,
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Reason {
    Updated,
    /// Old or repeated news.
    Unchanged,
    NoAnswer,
    MissingEvidence,
    EvidenceMismatch,
    LateDeposit,
    DuplicateDeposit,
    Conflict,
    /// The answer would end the payment, and the owner holds that back.
    Held,
}

/// A payment sent in the last minutes could arrive after the deadline, so nobody is asked to pay in them.
const LAST_MINUTES_MS: u64 = 5 * 60_000;

/// The attempt as quoted. Its route is always BSC USDT to private NEAR USDC, basic mode.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Attempt {
    pub deposit_address: String,
    #[serde(default)]
    pub deposit_memo: Option<String>,
    pub merchant: String,
    pub payer: String,
    pub amount_out: String,
    pub deadline: u64,
}

/// What the merchant said about a payment that nothing else could decide, or that there won't be one.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Said {
    /// They have the money.
    Received,
    /// It never came, or it went back.
    Returned,
    /// They took the invoice back before anyone paid. Only `Cancel` sets it.
    Cancelled,
}

/// Where the attempt stands, as last saved.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Standing {
    pub state: State,
    /// When the newest evidence was read.
    pub last_at: u64,
    pub deposit_seen: bool,
    /// The deposit transaction that paid this invoice.
    pub settled_by: Option<String>,
    /// Set once the merchant ended it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub said: Option<Said>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Deposit {
    pub tx: String,
    pub sender: String,
    pub at: u64,
}

/// What the provider and the chain say. A field nobody could read stays empty, and empty never counts as a match.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub(crate) struct Details {
    pub deposit_address: Option<String>,
    pub deposit_memo: Option<String>,
    pub origin_asset: Option<String>,
    pub destination_asset: Option<String>,
    pub recipient: Option<String>,
    pub recipient_type: Option<String>,
    pub confidentiality: Option<String>,
    pub amount_out: Option<String>,
    pub deposits: Option<Vec<Deposit>>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Evidence {
    pub at: u64,
    /// The provider's own word. An unknown one, or "UNAVAILABLE" for no answer, proves nothing.
    pub status: String,
    #[serde(default)]
    pub details: Details,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Step {
    pub(crate) now: u64,
    pub(crate) attempt: Attempt,
    pub(crate) standing: Standing,
    pub(crate) evidence: Evidence,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Decision {
    pub standing: Standing,
    /// True exactly once: on the step that pays the invoice.
    pub settle: bool,
    /// Whether deposit instructions may be shown now.
    pub can_pay: bool,
    /// A person must look at this.
    pub escalate: bool,
    pub reason: Reason,
}

impl Decision {
    /// Takes back an answer that ends the payment. Money that was seen still locks it, so nobody pays twice, and the
    /// next look without the hold decides as usual. `before` is where this step started.
    pub(crate) fn hold(&mut self, before: Standing) {
        let ends = |s: State| {
            matches!(
                s,
                State::Settled | State::Review | State::Refunded | State::Failed
            )
        };
        if !ends(self.standing.state) || self.standing.state == before.state {
            return;
        }
        if ends(before.state) {
            self.standing = before;
        } else {
            self.standing.settled_by = None;
            self.standing.state = if self.standing.deposit_seen {
                State::Unclear
            } else {
                before.state
            };
        }
        self.settle = false;
        self.escalate = false;
        self.reason = Reason::Held;
    }
}

impl Standing {
    /// A new attempt.
    pub fn start() -> Self {
        Standing {
            state: State::Awaiting,
            last_at: 0,
            deposit_seen: false,
            settled_by: None,
            said: None,
        }
    }

    fn is_waiting(&self) -> bool {
        self.state == State::Awaiting && !self.deposit_seen
    }
}

impl Attempt {
    /// Deposit instructions are shown until just before this moment.
    pub fn pay_by(&self) -> u64 {
        self.deadline.saturating_sub(LAST_MINUTES_MS)
    }

    /// Compares every field that is present. Returns whether all of them were.
    fn matches(&self, d: &Details) -> Result<bool, Reason> {
        let mut complete = match &d.deposit_address {
            Some(got) if !got.eq_ignore_ascii_case(&self.deposit_address) => {
                return Err(Reason::EvidenceMismatch)
            }
            got => got.is_some(),
        };
        for (got, want) in [
            (&d.origin_asset, Asset::BscUsdt.id()),
            (&d.destination_asset, Asset::NearUsdc.id()),
            (&d.recipient, self.merchant.as_str()),
            (&d.recipient_type, "CONFIDENTIAL_INTENTS"),
            (&d.confidentiality, "basic"),
            (&d.amount_out, self.amount_out.as_str()),
        ] {
            match got {
                Some(got) if got != want => return Err(Reason::EvidenceMismatch),
                Some(_) => {}
                None => complete = false,
            }
        }
        match (&d.deposit_memo, &self.deposit_memo) {
            (Some(got), want) if Some(got) != want.as_ref() => {
                return Err(Reason::EvidenceMismatch)
            }
            (None, Some(_)) => complete = false,
            _ => {}
        }
        let deposits = d.deposits.as_deref().unwrap_or_default();
        for deposit in deposits {
            if !deposit.sender.eq_ignore_ascii_case(&self.payer) {
                return Err(Reason::EvidenceMismatch);
            }
            if deposit.at > self.deadline {
                return Err(Reason::LateDeposit);
            }
        }
        match deposits {
            [] => Ok(false),
            [one] => Ok(complete && !one.tx.is_empty()),
            _ => Err(Reason::DuplicateDeposit),
        }
    }
}

impl Step {
    pub fn next(self) -> Result<Decision, Refusal> {
        let Step {
            now,
            attempt,
            standing,
            evidence,
        } = self;
        need(
            evidence.at <= now
                && standing.last_at <= now
                && base_units(&attempt.amount_out).is_some()
                && is_evm_address(&attempt.payer)
                && !attempt.merchant.is_empty()
                && !attempt.deposit_address.is_empty()
                && (standing.state == State::Settled) == standing.settled_by.is_some(),
            Refusal::BadRequest,
        )?;
        let newer = evidence.at > standing.last_at;
        let (state, reason) = judge(&attempt, &standing, &evidence, newer);
        let settle = state == State::Settled && standing.state != State::Settled;
        let settled_by = if settle {
            evidence
                .details
                .deposits
                .and_then(|d| d.into_iter().next())
                .map(|d| d.tx)
        } else {
            standing.settled_by
        };
        let moved = !matches!(evidence.status.as_str(), "PENDING_DEPOSIT" | "UNAVAILABLE")
            && is_known(&evidence.status);
        let next = Standing {
            state,
            last_at: standing.last_at.max(evidence.at),
            deposit_seen: standing.deposit_seen || moved,
            settled_by,
            // News that changes the state replaces what the merchant said.
            said: standing.said.filter(|_| state == standing.state),
        };
        Ok(Decision {
            settle,
            can_pay: next.is_waiting() && now < attempt.pay_by(),
            escalate: state == State::Review
                || matches!(
                    reason,
                    Reason::EvidenceMismatch
                        | Reason::LateDeposit
                        | Reason::DuplicateDeposit
                        | Reason::Conflict
                ),
            reason,
            standing: next,
        })
    }
}

/// Whether a saved attempt's deposit instructions may be shown to this client again.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Resume {
    now: u64,
    /// The wallet that signed in.
    payer: String,
    /// Empty once the provider's details were deleted.
    attempt: Option<Attempt>,
    standing: Standing,
}

impl Resume {
    pub fn check(&self) -> Result<(), Refusal> {
        let attempt = self.attempt.as_ref();
        need(
            attempt.is_none_or(|a| a.payer.eq_ignore_ascii_case(&self.payer)),
            Refusal::NotAllowed,
        )?;
        need(
            self.standing.said != Some(Said::Cancelled),
            Refusal::Cancelled,
        )?;
        need(self.standing.is_waiting(), Refusal::AlreadyOpen)?;
        need(
            attempt.is_some_and(|a| self.now < a.pay_by()),
            Refusal::TooLate,
        )
    }
}

/// Whether a client may start another attempt on an invoice whose earlier ones ended. They must say how many ended, so
/// a press in an old tab, or the press that finds out, never opens a new address.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Retry {
    ended: u32,
    confirmed: u32,
}

impl Retry {
    pub fn check(&self) -> Result<(), Refusal> {
        need(self.ended == self.confirmed, Refusal::Ended)
    }
}

/// Ends a payment on the merchant's word, when nothing else can. It is never called paid, because their word is not
/// evidence. "Received" also keeps the client from paying again. "Returned" lets them, so the provider has to agree for
/// as long as it can still be asked.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Resolve {
    standing: Standing,
    said: Said,
    /// Whether the provider can still be asked. Its details are deleted within a day.
    tracked: bool,
    /// The provider's word right now. Empty if it wasn't asked.
    status: Option<String>,
    /// The owner holds back everything that rests on the provider's word.
    #[serde(default)]
    hold: bool,
}

impl Resolve {
    pub fn next(self) -> Result<Standing, Refusal> {
        use State::*;
        need(self.said != Said::Cancelled, Refusal::BadRequest)?;
        let Standing { state, said, .. } = self.standing;
        need(
            said.is_none() && !matches!(state, Settled | Refunded | Failed),
            Refusal::Ended,
        )?;
        need(state == Review || !self.tracked, Refusal::NotReady)?;
        let status = self
            .status
            .as_deref()
            .filter(|_| self.tracked && !self.hold);
        let state = match (self.said, status) {
            (Said::Received, _) => Review,
            (Said::Returned, Some("REFUNDED")) => Refunded,
            (Said::Returned, Some("FAILED")) => Failed,
            (Said::Returned, _) if !self.tracked => Failed,
            _ => return Err(Refusal::NotReturned),
        };
        Ok(Standing {
            state,
            said: Some(self.said),
            ..self.standing
        })
    }
}

/// An invoice's attempts, as last saved.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Attempts {
    /// The one that has the place of an open payment. Null if there is none, and it has to say so.
    #[serde(deserialize_with = "Option::deserialize")]
    open: Option<Open>,
    /// The ones that ended, the newest last.
    ended: Vec<Ended>,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
struct Open {
    state: State,
    /// Only read for one in review.
    said: Option<Said>,
    /// Whether the provider can still be asked.
    tracked: bool,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Ended {
    state: State,
    said: Option<Said>,
    deposit_seen: bool,
}

/// Where an invoice stands, for both sides.
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Stands {
    /// "unpaid", "cancelled", or the state of the attempt that is open or paid.
    state: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    earlier: Option<Earlier>,
    /// The merchant said the money arrived. Nothing proved it, so it isn't paid, but it can't be paid again either.
    #[serde(skip_serializing_if = "Option::is_none")]
    closed: Option<bool>,
    /// Only the merchant can say what became of the payment. Nothing will find out by itself any more.
    #[serde(skip_serializing_if = "Option::is_none")]
    needs_merchant: Option<bool>,
}

/// Attempts that ended without paying it, and how the newest one ended.
#[derive(Debug, Serialize)]
struct Earlier {
    count: usize,
    last: &'static str,
}

impl Attempts {
    pub fn stands(self) -> Result<Stands, Refusal> {
        use State::*;
        let over = |s: State| matches!(s, Refunded | Failed);
        need(
            self.ended.iter().all(|e| over(e.state))
                && !self.open.as_ref().is_some_and(|o| over(o.state)),
            Refusal::BadRequest,
        )?;
        let earlier = self.ended.last().map(|e| Earlier {
            count: self.ended.len(),
            last: match e {
                Ended {
                    state: Refunded, ..
                } => "refunded",
                Ended { said: Some(_), .. } => "cleared",
                Ended {
                    deposit_seen: true, ..
                } => "failed",
                _ => "unpaid",
            },
        });
        let Some(open) = self.open else {
            return Ok(Stands {
                state: json!("unpaid"),
                earlier,
                ..Stands::default()
            });
        };
        let said = open.said.filter(|_| open.state == Review);
        let waits = said.is_none() && open.state != Settled;
        Ok(Stands {
            state: if said == Some(Said::Cancelled) {
                json!("cancelled")
            } else {
                json!(open.state)
            },
            earlier,
            closed: (said.is_some() && said != Some(Said::Cancelled)).then_some(true),
            needs_merchant: (waits && (open.state == Review || !open.tracked)).then_some(true),
        })
    }
}

/// Cancels an invoice that nobody is paying. The answer takes the one place an invoice has for an open payment. The
/// server saves it under the same database rule as a payment, so of a cancel and a payment at the same moment only one
/// gets the place.
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Cancel {
    /// The attempt that is open, paid or in review. Null if there is none, and it has to say so. Ended ones don't count.
    #[serde(deserialize_with = "Option::deserialize")]
    standing: Option<Standing>,
}

impl Cancel {
    pub fn next(self) -> Result<Standing, Refusal> {
        match self.standing {
            None => Ok(Standing {
                state: State::Review,
                said: Some(Said::Cancelled),
                ..Standing::start()
            }),
            Some(s) if s.said == Some(Said::Cancelled) => Err(Refusal::Cancelled),
            Some(_) => Err(Refusal::AlreadyOpen),
        }
    }
}

fn is_known(status: &str) -> bool {
    [
        "PENDING_DEPOSIT",
        "KNOWN_DEPOSIT_TX",
        "PROCESSING",
        "INCOMPLETE_DEPOSIT",
        "SUCCESS",
        "REFUNDED",
        "FAILED",
    ]
    .contains(&status)
}

fn judge(a: &Attempt, s: &Standing, e: &Evidence, newer: bool) -> (State, Reason) {
    use State::*;
    let status = e.status.as_str();
    let matched = a.matches(&e.details);

    match s.state {
        // Paid stays paid. A second deposit or a contradiction is for a person, never a second credit.
        Settled => {
            let other_tx = e
                .details
                .deposits
                .iter()
                .flatten()
                .any(|d| Some(&d.tx) != s.settled_by.as_ref());
            return match matched {
                _ if other_tx => (Settled, Reason::DuplicateDeposit),
                Err(why) => (Settled, why),
                Ok(_) if status == "REFUNDED" || status == "FAILED" => (Settled, Reason::Conflict),
                Ok(_) => (Settled, Reason::Unchanged),
            };
        }
        Review => return (Review, Reason::Unchanged),
        Refunded | Failed => {
            let same = (s.state == Refunded) == (status == "REFUNDED")
                && (s.state == Failed) == (status == "FAILED");
            return match status {
                _ if !is_known(status) => (s.state, Reason::NoAnswer),
                _ if same => (s.state, Reason::Unchanged),
                // Final answers count whenever they arrive. Progress reports only if they are news.
                "SUCCESS" | "REFUNDED" | "FAILED" => (Review, Reason::Conflict),
                _ if newer => (Review, Reason::Conflict),
                _ => (s.state, Reason::Unchanged),
            };
        }
        Awaiting | Incomplete | Processing | Unclear => {}
    }

    let complete = match matched {
        Ok(complete) => complete,
        Err(why) => return (Review, why),
    };
    match status {
        "SUCCESS" if complete => return (Settled, Reason::Updated),
        "SUCCESS" => return (Unclear, Reason::MissingEvidence),
        // These allow a new attempt, so they must at least name this one.
        "REFUNDED" | "FAILED" if e.details.deposit_address.is_none() => {
            return (Unclear, Reason::MissingEvidence)
        }
        "REFUNDED" => return (Refunded, Reason::Updated),
        "FAILED" => return (Failed, Reason::Updated),
        _ => {}
    }
    if !newer {
        return (s.state, Reason::Unchanged);
    }
    match status {
        "PENDING_DEPOSIT" if s.deposit_seen => (Unclear, Reason::Conflict),
        "PENDING_DEPOSIT" => (Awaiting, Reason::Updated),
        "KNOWN_DEPOSIT_TX" | "PROCESSING" => (Processing, Reason::Updated),
        "INCOMPLETE_DEPOSIT" => (Incomplete, Reason::Updated),
        _ => (Unclear, Reason::NoAnswer),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::{HashMap, HashSet};

    const T: u64 = 1_798_113_600_000;

    fn attempt() -> Attempt {
        Attempt {
            deposit_address: "0xdeposit".into(),
            deposit_memo: None,
            merchant: "merchant.example.near".into(),
            payer: "0x1111111111111111111111111111111111111111".into(),
            amount_out: "10000000".into(),
            deadline: T + 1_000,
        }
    }
    fn full(tx: &str) -> Details {
        let a = attempt();
        Details {
            deposit_address: Some(a.deposit_address),
            deposit_memo: None,
            origin_asset: Some(Asset::BscUsdt.id().into()),
            destination_asset: Some(Asset::NearUsdc.id().into()),
            recipient: Some(a.merchant),
            recipient_type: Some("CONFIDENTIAL_INTENTS".into()),
            confidentiality: Some("basic".into()),
            amount_out: Some(a.amount_out),
            deposits: Some(vec![Deposit {
                tx: tx.into(),
                sender: a.payer,
                at: T + 10,
            }]),
        }
    }
    fn start() -> Standing {
        Standing::start()
    }
    fn evidence(at: u64, status: &str, details: Details) -> Evidence {
        Evidence {
            at: T + at,
            status: status.into(),
            details,
        }
    }
    fn step(standing: &Standing, evidence: &Evidence) -> Decision {
        Step {
            now: T + 500,
            attempt: attempt(),
            standing: standing.clone(),
            evidence: evidence.clone(),
        }
        .next()
        .unwrap()
    }
    fn change(edit: impl Fn(&mut Details)) -> Details {
        let mut d = full("tx1");
        edit(&mut d);
        d
    }

    #[test]
    fn pays_once_on_complete_evidence() {
        let ok = evidence(5, "SUCCESS", full("tx1"));
        let paid = step(&start(), &ok);
        assert!(paid.settle && !paid.escalate && !paid.can_pay);
        assert_eq!(paid.standing.settled_by.as_deref(), Some("tx1"));
        let again = step(&paid.standing, &ok);
        assert!(!again.settle && !again.escalate);
        let second = step(&paid.standing, &evidence(6, "SUCCESS", full("tx2")));
        assert!(!second.settle && second.escalate);
        assert_eq!(second.standing.settled_by.as_deref(), Some("tx1"));
    }

    #[test]
    fn every_missing_field_holds_and_every_wrong_field_goes_to_a_person() {
        type Edit = fn(&mut Details);
        let missing: [Edit; 9] = [
            |d| d.deposit_address = None,
            |d| d.origin_asset = None,
            |d| d.destination_asset = None,
            |d| d.recipient = None,
            |d| d.recipient_type = None,
            |d| d.confidentiality = None,
            |d| d.amount_out = None,
            |d| d.deposits = None,
            |d| d.deposits = Some(vec![]),
        ];
        for (i, edit) in missing.into_iter().enumerate() {
            let r = step(&start(), &evidence(5, "SUCCESS", change(edit)));
            assert_eq!(
                (r.standing.state, r.settle, r.reason),
                (State::Unclear, false, Reason::MissingEvidence),
                "{i}"
            );
        }
        let wrong: [(Edit, Reason); 12] = [
            (
                |d| d.deposit_address = Some("0xother".into()),
                Reason::EvidenceMismatch,
            ),
            (
                |d| d.deposit_memo = Some("x".into()),
                Reason::EvidenceMismatch,
            ),
            (
                |d| d.origin_asset = Some(Asset::NearUsdc.id().into()),
                Reason::EvidenceMismatch,
            ),
            (
                |d| d.destination_asset = Some("nep141:x".into()),
                Reason::EvidenceMismatch,
            ),
            (
                |d| d.recipient = Some("other.near".into()),
                Reason::EvidenceMismatch,
            ),
            (
                |d| d.recipient_type = Some("DESTINATION_CHAIN".into()),
                Reason::EvidenceMismatch,
            ),
            (
                |d| d.confidentiality = Some("public".into()),
                Reason::EvidenceMismatch,
            ),
            (
                |d| d.amount_out = Some("9999999".into()),
                Reason::EvidenceMismatch,
            ),
            (
                |d| d.amount_out = Some("10000001".into()),
                Reason::EvidenceMismatch,
            ),
            (
                |d| {
                    d.deposits.as_mut().unwrap()[0].sender =
                        "0x2222222222222222222222222222222222222222".into()
                },
                Reason::EvidenceMismatch,
            ),
            (
                |d| d.deposits.as_mut().unwrap()[0].at = T + 1_001,
                Reason::LateDeposit,
            ),
            (
                |d| {
                    let one = d.deposits.as_ref().unwrap()[0].clone();
                    d.deposits.as_mut().unwrap().push(one)
                },
                Reason::DuplicateDeposit,
            ),
        ];
        for (i, (edit, why)) in wrong.into_iter().enumerate() {
            let r = step(&start(), &evidence(5, "SUCCESS", change(edit)));
            assert_eq!(
                (r.standing.state, r.settle, r.escalate, r.reason),
                (State::Review, false, true, why),
                "{i}"
            );
        }
    }

    #[test]
    fn an_expired_attempt_shows_no_instructions_but_still_accepts_an_earlier_deposit() {
        let mut s = Step {
            now: T + 999,
            attempt: attempt(),
            standing: start(),
            evidence: evidence(1, "PENDING_DEPOSIT", Details::default()),
        };
        s.attempt.deadline = T + 1_000 + LAST_MINUTES_MS;
        assert!(s.clone().next().unwrap().can_pay);
        s.now = T + 1_000;
        assert!(!s.clone().next().unwrap().can_pay);
        s.now = s.attempt.deadline + 1;
        s.evidence = evidence(8_000, "SUCCESS", full("tx1"));
        assert!(s.next().unwrap().settle);
    }

    #[test]
    fn normal_news_ends_paid_in_any_order() {
        let news = [
            evidence(1, "PENDING_DEPOSIT", Details::default()),
            evidence(2, "KNOWN_DEPOSIT_TX", Details::default()),
            evidence(3, "UNAVAILABLE", Details::default()),
            evidence(4, "PROCESSING", Details::default()),
            evidence(5, "SUCCESS", full("tx1")),
            evidence(6, "UNAVAILABLE", Details::default()),
        ];
        fn orders(rest: Vec<usize>, done: Vec<usize>, out: &mut Vec<Vec<usize>>) {
            if rest.is_empty() {
                out.push(done);
                return;
            }
            for i in 0..rest.len() {
                let (mut rest, mut done) = (rest.clone(), done.clone());
                done.push(rest.remove(i));
                orders(rest, done, out);
            }
        }
        let mut all = Vec::new();
        orders((0..news.len()).collect(), vec![], &mut all);
        assert_eq!(all.len(), 720);
        for order in all {
            let (mut s, mut paid) = (start(), 0);
            for &i in &order {
                let d = step(&s, &news[i]);
                assert!(!d.escalate, "{order:?}");
                paid += d.settle as u32;
                s = d.standing;
            }
            assert_eq!((s.state, paid), (State::Settled, 1), "{order:?}");
        }
    }

    #[test]
    fn a_merchant_can_only_end_what_nothing_else_can() {
        use State::*;
        let at = |state| Standing {
            state,
            settled_by: (state == Settled).then(|| "tx1".into()),
            ..start()
        };
        let ask = |standing: Standing, said, tracked, status: Option<&str>| {
            Resolve {
                standing,
                said,
                tracked,
                status: status.map(String::from),
                hold: false,
            }
            .next()
            .map(|s| s.state)
        };
        for tracked in [true, false] {
            for said in [Said::Received, Said::Returned] {
                for state in [Settled, Refunded, Failed] {
                    let answer = ask(at(state), said, tracked, Some("REFUNDED"));
                    assert_eq!(answer, Err(Refusal::Ended), "{state:?}");
                }
                for state in [Awaiting, Incomplete, Processing, Unclear] {
                    let answer = ask(at(state), said, tracked, Some("REFUNDED"));
                    assert_eq!(answer.is_ok(), !tracked, "{state:?}");
                }
            }
            // The merchant's word never makes an invoice paid.
            assert_eq!(ask(at(Review), Said::Received, tracked, None), Ok(Review));
        }
        // While the provider can still be asked, it has to agree that the money went back.
        for status in [None, Some("SUCCESS"), Some("PROCESSING"), Some("refunded")] {
            assert_eq!(
                ask(at(Review), Said::Returned, true, status),
                Err(Refusal::NotReturned)
            );
            assert_eq!(ask(at(Review), Said::Returned, false, status), Ok(Failed));
        }
        for (status, state) in [("REFUNDED", Refunded), ("FAILED", Failed)] {
            assert_eq!(
                ask(at(Review), Said::Returned, true, Some(status)),
                Ok(state)
            );
        }
    }

    #[test]
    fn a_merchants_word_is_final_and_later_news_keeps_or_replaces_it() {
        let end = |said| {
            Resolve {
                standing: Standing {
                    state: State::Review,
                    ..start()
                },
                said,
                tracked: false,
                status: None,
                hold: false,
            }
            .next()
            .unwrap()
        };
        let (kept, back) = (end(Said::Received), end(Said::Returned));
        for standing in [&kept, &back] {
            let again = Resolve {
                standing: standing.clone(),
                said: Said::Returned,
                tracked: false,
                status: None,
                hold: false,
            };
            assert_eq!(again.next(), Err(Refusal::Ended));
        }
        let news = evidence(5, "SUCCESS", full("tx1"));
        let after = step(&kept, &news);
        assert_eq!(
            (after.standing.state, after.standing.said, after.settle),
            (State::Review, Some(Said::Received), false)
        );
        let after = step(&back, &news);
        assert_eq!(
            (after.standing.state, after.standing.said, after.settle),
            (State::Review, None, false),
            "money that arrives after all needs a new look"
        );
    }

    /// Walks every state the rules can reach from any mix, order and repetition of these events.
    #[test]
    fn no_sequence_of_events_can_pay_twice_or_undo_a_payment() {
        let partial = || Details {
            deposit_address: Some(attempt().deposit_address),
            ..Details::default()
        };
        let mut events = Vec::new();
        for at in [1, 2, 3] {
            for status in [
                "PENDING_DEPOSIT",
                "KNOWN_DEPOSIT_TX",
                "PROCESSING",
                "INCOMPLETE_DEPOSIT",
                "SUCCESS",
                "REFUNDED",
                "FAILED",
                "UNAVAILABLE",
                "success",
            ] {
                events.push(evidence(at, status, Details::default()));
                events.push(evidence(at, status, partial()));
            }
            events.push(evidence(at, "SUCCESS", full("tx1")));
            events.push(evidence(at, "SUCCESS", full("tx2")));
            events.push(evidence(
                at,
                "SUCCESS",
                change(|d| d.amount_out = Some("1".into())),
            ));
            events.push(evidence(at, "REFUNDED", full("tx1")));
        }
        let (mut seen, mut todo) = (HashSet::from([start()]), vec![start()]);
        let mut reached: HashMap<State, u32> = HashMap::new();
        while let Some(s) = todo.pop() {
            *reached.entry(s.state).or_default() += 1;
            for e in &events {
                let d = step(&s, e);
                let n = &d.standing;
                assert!(n.last_at >= s.last_at && n.deposit_seen >= s.deposit_seen);
                // With the hold, no news ends an open payment, and one that was seen stays locked.
                let mut held = d.clone();
                held.hold(s.clone());
                let open = |s: State| {
                    !matches!(
                        s,
                        State::Settled | State::Review | State::Refunded | State::Failed
                    )
                };
                assert!(!held.settle || !open(s.state), "{s:?} {e:?}");
                assert_eq!(open(held.standing.state), open(s.state), "{s:?} {e:?}");
                assert_eq!(held.standing.settled_by, s.settled_by);
                assert!(!held.can_pay || !n.deposit_seen);
                if held.reason == Reason::Held && open(s.state) && n.deposit_seen {
                    assert_eq!(held.standing.state, State::Unclear);
                }
                if seen.insert(held.standing.clone()) {
                    todo.push(held.standing);
                }
                assert!(!d.can_pay || !n.deposit_seen, "{s:?} {e:?}");
                if d.settle {
                    assert!(e.status == "SUCCESS" && s.settled_by.is_none());
                    assert_eq!(attempt().matches(&e.details), Ok(true));
                    assert!(![State::Refunded, State::Failed, State::Review].contains(&s.state));
                }
                if s.state == State::Settled {
                    assert_eq!(
                        (n.state, &n.settled_by, d.settle),
                        (s.state, &s.settled_by, false)
                    );
                }
                if s.state == State::Review {
                    assert!(n.state == State::Review && d.escalate);
                }
                assert_eq!(n.state == State::Settled, n.settled_by.is_some());
                // The same news twice changes nothing more.
                let twice = step(n, e);
                assert_eq!(
                    (&twice.standing.state, twice.settle),
                    (&n.state, false),
                    "{s:?} {e:?}"
                );
                if seen.insert(n.clone()) {
                    todo.push(n.clone());
                }
            }
        }
        assert_eq!(reached.len(), 8, "every state is reachable: {reached:?}");
    }
}

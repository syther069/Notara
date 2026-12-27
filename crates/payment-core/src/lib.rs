//! Notara's rules for confidential payments, as one deterministic function: JSON in, JSON out.
//!
//! The server does everything else: network calls, the provider's signature check, sessions, storage and wallets.
//! Nothing here reads a clock, so the caller passes the time. Amounts are decimal strings and `u128`, never floats.
//! An answer carries a fixed code, never a value from the request, so it is safe to log. The exceptions carry
//! data on purpose: a receipt view, an invoice's terms, text and view, the units of an amount the merchant typed, the
//! route to pay an invoice by, the deposit instructions of a real quote, and a withdrawal's route, terms and text to sign.

mod evidence;
mod invoice;
mod limit;
mod payable;
mod payout;
mod quote;
mod receipt;
mod settlement;
mod units;
mod withdrawal;

use serde::Deserialize;
use serde_json::{json, Value};

/// Version of the request and answer format. Any other version is refused.
pub const VERSION: u64 = 1;

/// Why a request was refused.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refusal {
    BadRequest,
    UnsupportedVersion,
    Malformed,
    BadSignature,
    RouteMismatch,
    RouteNotAllowed,
    ModeMismatch,
    UnexpectedField,
    UnexpectedDeposit,
    Stale,
    UnsafeAmount,
    TooExpensive,
    IntentMismatch,
    BadDestination,
    BadAmount,
    BadPayer,
    BadExpiry,
    BadDescription,
    HiddenText,
    BadDueDate,
    DuePast,
    DueTooFar,
    OverLimit,
    LowBalance,
    NotAllowed,
    AlreadyOpen,
    Cancelled,
    Ended,
    NotReturned,
    NotReady,
    Blocked,
    TooMany,
    NotLive,
    BadDeposit,
    UnexpectedMemo,
    TooShort,
    TooLate,
}

impl Refusal {
    pub fn code(self) -> &'static str {
        match self {
            Self::BadRequest => "bad_request",
            Self::UnsupportedVersion => "unsupported_version",
            Self::Malformed => "malformed",
            Self::BadSignature => "bad_signature",
            Self::RouteMismatch => "route_mismatch",
            Self::RouteNotAllowed => "route_not_allowed",
            Self::ModeMismatch => "mode_mismatch",
            Self::UnexpectedField => "unexpected_field",
            Self::UnexpectedDeposit => "unexpected_deposit",
            Self::Stale => "stale",
            Self::UnsafeAmount => "unsafe_amount",
            Self::TooExpensive => "too_expensive",
            Self::IntentMismatch => "intent_mismatch",
            Self::BadDestination => "bad_destination",
            Self::BadAmount => "bad_amount",
            Self::BadPayer => "bad_payer",
            Self::BadExpiry => "bad_expiry",
            Self::BadDescription => "bad_description",
            Self::HiddenText => "hidden_text",
            Self::BadDueDate => "bad_due_date",
            Self::DuePast => "due_past",
            Self::DueTooFar => "due_too_far",
            Self::OverLimit => "over_limit",
            Self::LowBalance => "low_balance",
            Self::NotAllowed => "not_allowed",
            Self::AlreadyOpen => "already_open",
            Self::Cancelled => "cancelled",
            Self::Ended => "ended",
            Self::NotReturned => "not_returned",
            Self::NotReady => "not_ready",
            Self::Blocked => "blocked",
            Self::TooMany => "too_many",
            Self::NotLive => "not_live",
            Self::BadDeposit => "bad_deposit",
            Self::UnexpectedMemo => "unexpected_memo",
            Self::TooShort => "too_short",
            Self::TooLate => "too_late",
        }
    }
}

/// Fails with `why` unless `ok`.
pub(crate) fn need(ok: bool, why: Refusal) -> Result<(), Refusal> {
    if ok {
        Ok(())
    } else {
        Err(why)
    }
}

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "camelCase")]
enum Request {
    Invoice(invoice::Entry),
    InvoiceText(invoice::Signed),
    InvoiceView(invoice::View),
    InvoiceState(settlement::Attempts),
    KeepPaid(invoice::KeepPaid),
    Limit(limit::Used),
    Payable(payable::Ask),
    Route(quote::RouteCheck),
    Quote(quote::QuoteCheck),
    Live(quote::QuoteCheck),
    Resume(settlement::Resume),
    Retry(settlement::Retry),
    Resolve(settlement::Resolve),
    Cancel(settlement::Cancel),
    WithdrawalInput(withdrawal::Input),
    WithdrawalIntent(withdrawal::IntentCheck),
    WithdrawalRoute(payout::Ask),
    WithdrawalTerms(payout::Offer),
    WithdrawalStep(payout::Step),
    Settle(settlement::Step),
    Reconcile(evidence::Report),
    Receipt(receipt::View),
    ReceiptLink(receipt::Link),
}

fn answer(request: &str) -> Result<Value, Refusal> {
    let mut body: Value = serde_json::from_str(request).map_err(|_| Refusal::BadRequest)?;
    let version = body.as_object_mut().and_then(|o| o.remove("v"));
    need(
        version.and_then(|v| v.as_u64()) == Some(VERSION),
        Refusal::UnsupportedVersion,
    )?;
    match serde_json::from_value(body).map_err(|_| Refusal::BadRequest)? {
        Request::Invoice(r) => r.terms().map(|t| json!(t)),
        Request::InvoiceText(r) => r.text(),
        Request::InvoiceView(r) => Ok(r.shown()),
        Request::InvoiceState(r) => r.stands().map(|s| json!(s)),
        Request::KeepPaid(r) => r.since().map(|t| json!(t)),
        Request::Limit(r) => r.check().map(|()| Value::Null),
        Request::Payable(r) => r.route(),
        Request::Route(r) => r.check().map(|()| Value::Null),
        Request::Quote(r) => r.check().map(|()| Value::Null),
        Request::Live(r) => r.live(),
        Request::Resume(r) => r.check().map(|()| Value::Null),
        Request::Retry(r) => r.check().map(|()| Value::Null),
        Request::Resolve(r) => r.next().map(|s| json!(s)),
        Request::Cancel(r) => r.next().map(|s| json!(s)),
        Request::WithdrawalInput(r) => r.check().map(|units| json!(units.to_string())),
        Request::WithdrawalIntent(r) => r.check().map(|()| Value::Null),
        Request::WithdrawalRoute(r) => r.route(),
        Request::WithdrawalTerms(r) => r.terms().map(|t| json!(t)),
        Request::WithdrawalStep(r) => r.next(),
        Request::Settle(r) => r.next().map(|d| json!(d)),
        Request::Reconcile(r) => r.next().map(|d| json!(d)),
        Request::Receipt(r) => r.fields().map(|f| json!(f)),
        Request::ReceiptLink(r) => r.check().map(|l| json!(l)),
    }
}

/// Answers one request. Always returns valid JSON: `{"v":1,"ok":true,"result":…}` or `{"v":1,"ok":false,"code":"…"}`.
#[cfg_attr(target_arch = "wasm32", wasm_bindgen::prelude::wasm_bindgen)]
pub fn decide(request: &str) -> String {
    match answer(request) {
        Ok(Value::Null) => json!({ "v": VERSION, "ok": true }),
        Ok(result) => json!({ "v": VERSION, "ok": true, "result": result }),
        Err(why) => json!({ "v": VERSION, "ok": false, "code": why.code() }),
    }
    .to_string()
}

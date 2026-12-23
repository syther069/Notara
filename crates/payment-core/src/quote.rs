//! Whether a provider quote is exactly the one we asked for, on a route we allow.

use crate::settlement::{Attempt, Standing};
use crate::units::{base_units, is_evm_address, utc_ms, Asset, BSC_USDT_CONTRACT};
use crate::{need, Refusal};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

const MAX_AGE_MS: u64 = 120_000;
const MAX_SKEW_MS: u64 = 30_000;
/// The product's hard ceiling for one payment, 200 USDC. The risk policy can only be stricter.
pub const MAX_PAYMENT: u128 = 200_000_000;
const MAX_SLIPPAGE_BPS: u32 = 100;
/// The most a client can be asked for above the invoice amount: 2%, plus 0.50 USDT for flat network costs.
/// A dry quote for 10 USDC asked for about 1.1% more, most of it the slippage allowance.
const MARGIN_BPS: u128 = 200;
const MARGIN_FLAT: u128 = 500_000_000_000_000_000;

macro_rules! names {
    ($name:ident { $($variant:ident),+ }) => {
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
        #[serde(rename_all = "SCREAMING_SNAKE_CASE")]
        enum $name { $($variant),+ }
    };
}
names!(SwapType {
    ExactInput,
    ExactOutput
});
names!(From {
    OriginChain,
    Intents,
    ConfidentialIntents
});
names!(To {
    DestinationChain,
    Intents,
    ConfidentialIntents
});

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Mode {
    Public,
    Basic,
    Advanced,
}

/// Everything that decides where the money goes, under the provider's own field names.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Route {
    swap_type: SwapType,
    slippage_tolerance: u32,
    origin_asset: String,
    deposit_type: From,
    destination_asset: String,
    amount: String,
    refund_to: String,
    refund_type: From,
    recipient: String,
    recipient_type: To,
    deadline: String,
    confidentiality: Mode,
}

/// What the quote is for. Each purpose allows one route only.
#[derive(Debug, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum Bound {
    /// The client pays USDT on BSC, and the merchant is credited an exact amount of private USDC.
    Deposit {
        merchant: String,
        payer: String,
        max_input: String,
    },
    /// The merchant moves private USDC to their own BSC address.
    Withdrawal {
        merchant: String,
        destination: String,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Purpose {
    /// Match the reply only. For dry price comparisons, never for a payment.
    Compare,
    Pay,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuoteCheck {
    purpose: Purpose,
    #[serde(default)]
    bound: Option<Bound>,
    now: u64,
    /// The adapter's result of checking the provider's signature. That check needs the provider's SDK.
    signature_verified: bool,
    route: Route,
    reply: Value,
}

/// The only route a client can pay an invoice by, and what the quote for it is bound to.
pub fn deposit(
    merchant: &str,
    payer: &str,
    amount: u128,
    deadline: &str,
) -> Result<(Value, Value), Refusal> {
    let scale = 10u128.pow(Asset::BscUsdt.decimals() - Asset::NearUsdc.decimals());
    let max_input = amount
        .checked_mul(scale * (10_000 + MARGIN_BPS))
        .and_then(|n| (n / 10_000).checked_add(MARGIN_FLAT))
        .ok_or(Refusal::UnsafeAmount)?;
    let route = Route {
        swap_type: SwapType::ExactOutput,
        slippage_tolerance: MAX_SLIPPAGE_BPS,
        origin_asset: Asset::BscUsdt.id().into(),
        deposit_type: From::OriginChain,
        destination_asset: Asset::NearUsdc.id().into(),
        amount: amount.to_string(),
        refund_to: payer.into(),
        refund_type: From::OriginChain,
        recipient: merchant.into(),
        recipient_type: To::ConfidentialIntents,
        deadline: deadline.into(),
        confidentiality: Mode::Basic,
    };
    let bound = Some(Bound::Deposit {
        merchant: merchant.into(),
        payer: payer.into(),
        max_input: max_input.to_string(),
    });
    route.check(Purpose::Pay, &bound)?;
    let value = |v: serde_json::Result<Value>| v.map_err(|_| Refusal::BadRequest);
    Ok((
        value(serde_json::to_value(&route))?,
        value(serde_json::to_value(&bound))?,
    ))
}

/// The same route rules, before anything is sent to the provider.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RouteCheck {
    purpose: Purpose,
    #[serde(default)]
    bound: Option<Bound>,
    now: u64,
    route: Route,
}

impl RouteCheck {
    pub fn check(&self) -> Result<(), Refusal> {
        let (deadline, _) = self.route.check(self.purpose, &self.bound)?;
        need(deadline > self.now, Refusal::Stale)
    }
}

/// Echoed fields that identify the caller and never change the payment.
const ECHO_INFO: [&str; 6] = [
    "correlationId",
    "partnerId",
    "userAccountId",
    "sessionId",
    "connectedWallets",
    "quoteWaitingTimeMs",
];
const QUOTE_FIELDS: [&str; 11] = [
    "amountIn",
    "amountInFormatted",
    "amountInUsd",
    "minAmountIn",
    "amountOut",
    "amountOutFormatted",
    "amountOutUsd",
    "minAmountOut",
    "timeEstimate",
    "refundFee",
    "withdrawFee",
];
const DEPOSIT_FIELDS: [&str; 5] = [
    "depositAddress",
    "depositMemo",
    "chainDepositAddresses",
    "deadline",
    "timeWhenInactive",
];

/// False for the ways the provider can say "not set", including the documented default.
fn is_set(key: &str, v: &Value) -> bool {
    match v {
        Value::Null | Value::Bool(false) => false,
        Value::String(s) => !(s.is_empty() || (key == "depositMode" && s == "SIMPLE")),
        Value::Array(a) => !a.is_empty(),
        _ => true,
    }
}

fn set(o: &Map<String, Value>, k: &str) -> bool {
    o.get(k).is_some_and(|v| is_set(k, v))
}

impl QuoteCheck {
    /// A dry quote: a price, and nothing to pay to.
    pub fn check(&self) -> Result<(), Refusal> {
        self.matches(true).map(|_| ())
    }

    /// A real quote. Returns the only deposit instructions a client may be shown, and the attempt to save first.
    pub fn live(&self) -> Result<Value, Refusal> {
        let (quote, until) = self.matches(false)?;
        // A live withdrawal needs its own rules.
        let Some(Bound::Deposit {
            merchant, payer, ..
        }) = &self.bound
        else {
            return Err(Refusal::RouteNotAllowed);
        };
        // Nobody can add a memo to a token transfer, so money sent without it could be lost.
        need(!set(quote, "depositMemo"), Refusal::UnexpectedMemo)?;
        need(
            !set(quote, "chainDepositAddresses"),
            Refusal::UnexpectedDeposit,
        )?;
        let deposit_address = quote
            .get("depositAddress")
            .and_then(Value::as_str)
            .filter(|a| is_evm_address(a) && !a.eq_ignore_ascii_case(payer))
            .ok_or(Refusal::BadDeposit)?;

        // The provider sets its own times, so the earliest one counts.
        let time = |k: &str| {
            quote
                .get(k)
                .and_then(Value::as_str)
                .and_then(|t| utc_ms(t, false))
                .ok_or(Refusal::TooShort)
        };
        let mut deadline = until.min(time("deadline")?);
        if set(quote, "timeWhenInactive") {
            deadline = deadline.min(time("timeWhenInactive")?);
        }
        let attempt = Attempt {
            deposit_address: deposit_address.into(),
            deposit_memo: None,
            merchant: merchant.clone(),
            payer: payer.clone(),
            amount_out: self.route.amount.clone(),
            deadline,
        };
        need(self.now < attempt.pay_by(), Refusal::TooShort)?;
        let amount_in = quote.get("amountIn").and_then(Value::as_str);
        let units = amount_in
            .and_then(base_units)
            .ok_or(Refusal::UnsafeAmount)?;
        // The exact call the client's wallet is asked to make: USDT.transfer(address, amount) on chain 56.
        let to = deposit_address[2..].to_ascii_lowercase();
        Ok(json!({
            "transaction": {
                "from": payer,
                "to": BSC_USDT_CONTRACT,
                "value": "0x0",
                "data": format!("0xa9059cbb{to:0>64}{units:064x}"),
                "chainId": "0x38",
            },
            "amountIn": amount_in,
            "minAmountIn": quote.get("minAmountIn"),
            "refundFee": quote.get("refundFee"),
            "payBy": attempt.pay_by(),
            "attempt": attempt,
            "standing": Standing::start(),
        }))
    }

    /// Everything both kinds of quote must pass. Returns the provider's quote and when our request ends.
    fn matches(&self, dry: bool) -> Result<(&Map<String, Value>, u64), Refusal> {
        let (deadline, wanted) = self.route.check(self.purpose, &self.bound)?;

        let part = |k: &str| {
            self.reply
                .get(k)
                .and_then(Value::as_object)
                .ok_or(Refusal::Malformed)
        };
        let (echo, quote) = (part("quoteRequest")?, part("quote")?);
        let timestamp = self
            .reply
            .get("timestamp")
            .and_then(Value::as_str)
            .ok_or(Refusal::Malformed)?;

        if dry {
            need(
                echo.get("dry") == Some(&Value::Bool(true))
                    && !DEPOSIT_FIELDS.iter().any(|k| set(quote, k)),
                Refusal::UnexpectedDeposit,
            )?;
        } else {
            need(
                echo.get("dry") == Some(&Value::Bool(false)),
                Refusal::NotLive,
            )?;
        }
        need(self.signature_verified, Refusal::BadSignature)?;

        // The signature leaves out the mode and fees, so everything is compared here, whatever was signed.
        let route = serde_json::to_value(&self.route).map_err(|_| Refusal::BadRequest)?;
        let route = route.as_object().ok_or(Refusal::BadRequest)?;
        let same = |k: &str| echo.get(k) == route.get(k);
        need(
            route
                .keys()
                .filter(|k| !["deadline", "confidentiality"].contains(&k.as_str()))
                .all(|k| same(k)),
            Refusal::RouteMismatch,
        )?;
        need(same("confidentiality"), Refusal::ModeMismatch)?;
        need(
            echo.keys().all(|k| {
                k == "dry"
                    || route.contains_key(k)
                    || ECHO_INFO.contains(&k.as_str())
                    || !set(echo, k)
            }),
            Refusal::UnexpectedField,
        )?;
        need(
            quote.keys().all(|k| {
                QUOTE_FIELDS.contains(&k.as_str())
                    || DEPOSIT_FIELDS.contains(&k.as_str())
                    || !set(quote, k)
            }),
            Refusal::UnexpectedField,
        )?;

        let echoed = echo
            .get("deadline")
            .and_then(Value::as_str)
            .and_then(|d| utc_ms(d, false));
        need(echoed == Some(deadline), Refusal::RouteMismatch)?;
        let quoted_at = utc_ms(timestamp, false).ok_or(Refusal::Stale)?;
        need(
            deadline > self.now
                && self.now.saturating_sub(quoted_at) <= MAX_AGE_MS
                && quoted_at.saturating_sub(self.now) <= MAX_SKEW_MS,
            Refusal::Stale,
        )?;

        let amount = |k: &str| {
            quote
                .get(k)
                .and_then(Value::as_str)
                .and_then(base_units)
                .ok_or(Refusal::UnsafeAmount)
        };
        let (amount_in, min_in) = (amount("amountIn")?, amount("minAmountIn")?);
        let (amount_out, min_out) = (amount("amountOut")?, amount("minAmountOut")?);
        let exact = match self.route.swap_type {
            SwapType::ExactOutput => amount_out == wanted && min_out == wanted,
            SwapType::ExactInput => amount_in == wanted,
        };
        // A dry quote's signature doesn't cover the fees, so at least each must be an amount.
        let fee_ok = |k: &str| match quote.get(k) {
            None | Some(Value::Null) => true,
            Some(Value::String(s)) => s == "0" || base_units(s).is_some(),
            _ => false,
        };
        need(
            min_in <= amount_in
                && min_out <= amount_out
                && exact
                && fee_ok("refundFee")
                && fee_ok("withdrawFee"),
            Refusal::UnsafeAmount,
        )?;
        if let Some(Bound::Deposit { max_input, .. }) = &self.bound {
            let max = base_units(max_input).ok_or(Refusal::BadRequest)?;
            need(amount_in <= max, Refusal::TooExpensive)?;
        }
        Ok((quote, deadline))
    }
}

impl Route {
    /// Returns the deadline and the amount of a route that may be used for this purpose.
    fn check(&self, purpose: Purpose, bound: &Option<Bound>) -> Result<(u64, u128), Refusal> {
        let deadline = utc_ms(&self.deadline, false).ok_or(Refusal::BadRequest)?;
        let amount = base_units(&self.amount).ok_or(Refusal::UnsafeAmount)?;
        for id in [&self.origin_asset, &self.destination_asset] {
            Asset::by_id(id).ok_or(Refusal::BadRequest)?;
        }
        match (purpose, bound) {
            (Purpose::Compare, None) => {}
            (Purpose::Pay, Some(bound)) => self.allowed_for(bound, amount)?,
            _ => return Err(Refusal::BadRequest),
        }
        Ok((deadline, amount))
    }

    fn allowed_for(&self, bound: &Bound, amount: u128) -> Result<(), Refusal> {
        let assets = (
            Asset::by_id(&self.origin_asset),
            Asset::by_id(&self.destination_asset),
        );
        let ok = match bound {
            Bound::Deposit {
                merchant, payer, ..
            } => {
                self.swap_type == SwapType::ExactOutput
                    && assets == (Some(Asset::BscUsdt), Some(Asset::NearUsdc))
                    && self.deposit_type == From::OriginChain
                    && self.refund_type == From::OriginChain
                    && self.refund_to == *payer
                    && is_evm_address(payer)
                    && self.recipient_type == To::ConfidentialIntents
                    && self.recipient == *merchant
                    && amount <= MAX_PAYMENT
            }
            Bound::Withdrawal {
                merchant,
                destination,
            } => {
                self.swap_type == SwapType::ExactInput
                    && assets == (Some(Asset::NearUsdc), Some(Asset::BscUsdt))
                    && self.deposit_type == From::ConfidentialIntents
                    && self.refund_type == From::ConfidentialIntents
                    && self.refund_to == *merchant
                    && self.recipient_type == To::DestinationChain
                    && self.recipient == *destination
                    && is_evm_address(destination)
            }
        };
        need(
            ok && self.confidentiality == Mode::Basic
                && self.slippage_tolerance <= MAX_SLIPPAGE_BPS,
            Refusal::RouteNotAllowed,
        )
    }
}

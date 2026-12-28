//! Reads the provider's status reply and the chain's own records, and hands them to `settlement` as evidence.
//!
//! Every value comes from the reply or the chain, never from the saved attempt, or a match would prove nothing.

use crate::settlement::{
    Attempt, Decision, Deposit, Details, Evidence, Reason, Standing, State, Step,
};
use crate::units::BSC_USDT_CONTRACT;
use crate::Refusal;
use serde::Deserialize;
use serde_json::Value;
use std::collections::BTreeSet;

/// The first topic of a token's Transfer log. Sender and receiver follow, and the amount is the data.
pub(crate) const TRANSFER: &str =
    "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

/// How long after its deadline an attempt nobody paid stays open. A payment sent at the last moment has shown up by then.
const WAIT_MS: u64 = 15 * 60_000;

#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Report {
    now: u64,
    /// When we asked the provider.
    at: u64,
    attempt: Attempt,
    standing: Standing,
    /// The provider's whole status reply.
    reply: Value,
    /// What the chain says about the deposit transactions the reply lists.
    #[serde(default)]
    chain: Vec<Mined>,
    /// The USDT on the one-time address, as the chain's RPC gave it. Empty if it wasn't asked or didn't answer.
    #[serde(default)]
    held: Value,
    /// The owner wants to see the real reply before anything final is made of it.
    #[serde(default)]
    hold: bool,
}

/// One transaction's receipt and the block it is in, as the chain's RPC gave them.
#[derive(Debug, Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Mined {
    pub receipt: Value,
    pub block: Value,
}

impl Report {
    pub fn next(self) -> Result<Decision, Refusal> {
        let status = self.reply["status"].as_str().unwrap_or("UNAVAILABLE");
        let details = match status {
            "SUCCESS" => self.details(),
            // These end the attempt, so they must name it. Nothing else in them is used.
            "REFUNDED" | "FAILED" => Details {
                deposit_address: self.details().deposit_address,
                ..Details::default()
            },
            _ => Details::default(),
        };
        let over = status == "PENDING_DEPOSIT"
            && self.at >= self.attempt.deadline.saturating_add(WAIT_MS)
            && is_zero(&self.held);
        let evidence = Evidence {
            at: self.at,
            status: status.into(),
            details,
        };
        let before = self.standing.clone();
        let mut decision = Step {
            now: self.now,
            attempt: self.attempt,
            standing: self.standing,
            evidence,
        }
        .next()?;
        // Nobody paid: the provider has seen nothing, the address is empty, and the time was over long enough.
        let standing = &mut decision.standing;
        if over && decision.reason == Reason::Updated && standing.state == State::Awaiting {
            standing.state = State::Failed;
        }
        if self.hold {
            decision.hold(before);
        }
        Ok(decision)
    }

    fn details(&self) -> Details {
        let text = |v: &Value| v.as_str().map(String::from);
        let (asked, quote) = (
            &self.reply["quoteResponse"]["quoteRequest"],
            &self.reply["quoteResponse"]["quote"],
        );
        Details {
            deposit_address: text(&quote["depositAddress"]),
            deposit_memo: text(&quote["depositMemo"]),
            origin_asset: text(&asked["originAsset"]),
            destination_asset: text(&asked["destinationAsset"]),
            recipient: text(&asked["recipient"]),
            recipient_type: text(&asked["recipientType"]),
            confidentiality: text(&asked["confidentiality"]),
            // What was delivered. The amount in the quote is only what was promised.
            amount_out: text(&self.reply["swapDetails"]["amountOut"]),
            deposits: self.deposits(),
        }
    }

    /// The deposits among the transactions the reply lists. Nothing if one of those can't be read.
    /// The list can also hold what the provider did later, such as returning money that was left over.
    fn deposits(&self) -> Option<Vec<Deposit>> {
        let listed = self.reply["swapDetails"]["originChainTxHashes"].as_array()?;
        let hashes: BTreeSet<String> = listed
            .iter()
            .map(|t| t["hash"].as_str().map(str::to_ascii_lowercase))
            .collect::<Option<_>>()?;
        let mut found = vec![];
        for tx in hashes {
            let mined = self.chain.iter().find(|m| {
                m.receipt["transactionHash"]
                    .as_str()
                    .is_some_and(|h| h.eq_ignore_ascii_case(&tx))
            })?;
            found.extend(mined.deposits(&tx, &self.attempt.deposit_address)?);
        }
        Some(found)
    }
}

impl Mined {
    /// When its block was made, in milliseconds. Nothing if the block isn't the one the receipt names.
    pub fn at(&self) -> Option<u64> {
        let block = self.block["hash"].as_str()?;
        if self.receipt["blockHash"].as_str()? != block {
            return None;
        }
        let seconds = self.block["timestamp"].as_str()?.strip_prefix("0x")?;
        u64::from_str_radix(seconds, 16).ok()?.checked_mul(1000)
    }

    /// USDT that this transaction moved to `address`.
    fn deposits(&self, tx: &str, address: &str) -> Option<Vec<Deposit>> {
        match self.receipt["status"].as_str()? {
            "0x1" => {}
            "0x0" => return Some(vec![]),
            _ => return None,
        }
        let at = self.at()?;
        let is = |v: &Value, want: &str| v.as_str().is_some_and(|v| v.eq_ignore_ascii_case(want));
        let mut found = vec![];
        for log in self.receipt["logs"].as_array()? {
            let topics = &log["topics"];
            let ours = is(&log["address"], BSC_USDT_CONTRACT)
                && is(&topics[0], TRANSFER)
                && address_in(&topics[2]).is_some_and(|to| to.eq_ignore_ascii_case(address));
            if !ours {
                continue;
            }
            let sender = address_in(&topics[1])?;
            // Anyone can log a transfer of nothing in someone else's name.
            if word(&log["data"])?.bytes().any(|b| b != b'0') {
                found.push(Deposit {
                    tx: tx.into(),
                    sender,
                    at,
                });
            }
        }
        Some(found)
    }
}

fn is_zero(v: &Value) -> bool {
    v.as_str()
        .and_then(|v| v.strip_prefix("0x"))
        .is_some_and(|d| !d.is_empty() && d.bytes().all(|b| b == b'0'))
}

/// The 64 hex digits of one 32-byte value.
pub(crate) fn word(v: &Value) -> Option<&str> {
    let digits = v.as_str()?.strip_prefix("0x")?;
    (digits.len() == 64 && digits.bytes().all(|b| b.is_ascii_hexdigit())).then_some(digits)
}

/// An address, which fills only the last 20 of the 32 bytes.
pub(crate) fn address_in(v: &Value) -> Option<String> {
    let (zeros, address) = word(v)?.split_at(24);
    zeros
        .bytes()
        .all(|b| b == b'0')
        .then(|| format!("0x{address}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settlement::{Reason, State};
    use crate::units::{Asset, BSC_USDT_CONTRACT};
    use serde_json::json;

    const T: u64 = 1_798_113_600_000;
    const TO: &str = "0xaAaAaAaaAaAaAaaAaAAAAAAAAaaaAaAaAaaAaaAa";
    const PAYER: &str = "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed";
    const OTHER: &str = "0x2222222222222222222222222222222222222222";
    const TRANSFER: &str = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

    fn hash(n: u8) -> String {
        format!("0x{}", format!("{n:02x}").repeat(32))
    }
    fn word(address: &str) -> String {
        format!("0x{}{}", "0".repeat(24), &address[2..].to_lowercase())
    }
    fn log(token: &str, from: &str, to: &str, units: u64) -> Value {
        json!({ "address": token, "topics": [TRANSFER, word(from), word(to)], "data": format!("0x{units:064x}") })
    }
    fn mined(n: u8, logs: Value) -> Value {
        json!({
            "receipt": { "transactionHash": hash(n), "status": "0x1", "blockHash": hash(200 + n), "from": OTHER, "logs": logs },
            "block": { "hash": hash(200 + n), "timestamp": format!("0x{:x}", T / 1000 + 60) },
        })
    }
    /// The client's one payment: provider and chain agree on everything.
    fn paid() -> Value {
        json!({
            "now": T + 120_000, "at": T + 119_000,
            "attempt": { "depositAddress": TO, "merchant": "merchant.example.near", "payer": PAYER, "amountOut": "10000000", "deadline": T + 1_800_000 },
            "standing": { "state": "processing", "lastAt": T + 70_000, "depositSeen": true, "settledBy": null },
            "reply": {
                "status": "SUCCESS",
                "quoteResponse": {
                    "quoteRequest": {
                        "originAsset": Asset::BscUsdt.id(), "destinationAsset": Asset::NearUsdc.id(), "recipient": "merchant.example.near",
                        "recipientType": "CONFIDENTIAL_INTENTS", "confidentiality": "basic", "amount": "10000000",
                    },
                    "quote": { "depositAddress": TO, "amountOut": "10000000" },
                },
                "swapDetails": { "amountOut": "10000000", "originChainTxHashes": [{ "hash": hash(1), "explorerUrl": "" }] },
            },
            "chain": [mined(1, json!([log(BSC_USDT_CONTRACT, PAYER, TO, 5)]))],
        })
    }
    fn next(report: Value) -> Decision {
        serde_json::from_value::<Report>(report)
            .unwrap()
            .next()
            .unwrap()
    }
    /// The same payment with one value replaced.
    fn with(path: &str, value: Value) -> Decision {
        let mut r = paid();
        *r.pointer_mut(path).expect(path) = value;
        next(r)
    }
    /// The same payment with these transactions listed, and this said about them.
    fn listed(hashes: &[u8], chain: Value) -> Decision {
        let mut r = paid();
        r["reply"]["swapDetails"]["originChainTxHashes"] =
            hashes.iter().map(|n| json!({ "hash": hash(*n) })).collect();
        r["chain"] = chain;
        next(r)
    }
    fn is_paid(d: &Decision) -> bool {
        d.settle && d.standing.state == State::Settled && !d.escalate
    }
    fn is_held(d: &Decision) -> bool {
        !d.settle && d.standing.state == State::Unclear && d.reason == Reason::MissingEvidence
    }
    fn goes_to_a_person(d: &Decision, why: Reason) -> bool {
        !d.settle && d.escalate && d.standing.state == State::Review && d.reason == why
    }

    #[test]
    fn pays_when_provider_and_chain_agree() {
        let d = next(paid());
        assert!(is_paid(&d), "{d:?}");
        assert_eq!(d.standing.settled_by.as_deref(), Some(hash(1).as_str()));
        // Letters of an address or a hash can be written either way.
        for (path, value) in [
            (
                "/reply/quoteResponse/quote/depositAddress",
                json!(TO.to_lowercase()),
            ),
            ("/attempt/payer", json!(PAYER.to_lowercase())),
            (
                "/reply/swapDetails/originChainTxHashes/0/hash",
                json!(hash(1).to_uppercase().replace("0X", "0x")),
            ),
            (
                "/chain/0/receipt/logs/0/address",
                json!("0x55D398326F99059FF775485246999027B3197955"),
            ),
        ] {
            assert!(is_paid(&with(path, value)), "{path}");
        }
    }

    #[test]
    fn a_missing_or_unreadable_fact_holds_the_payment() {
        for path in [
            "/reply/quoteResponse",
            "/reply/quoteResponse/quoteRequest/originAsset",
            "/reply/quoteResponse/quoteRequest/destinationAsset",
            "/reply/quoteResponse/quoteRequest/recipient",
            "/reply/quoteResponse/quoteRequest/recipientType",
            "/reply/quoteResponse/quoteRequest/confidentiality",
            "/reply/quoteResponse/quote/depositAddress",
            // The amount that was really delivered. The quoted one is only a promise.
            "/reply/swapDetails/amountOut",
            "/reply/swapDetails",
            "/reply/swapDetails/originChainTxHashes",
            "/reply/swapDetails/originChainTxHashes/0/hash",
            "/chain/0/receipt",
            "/chain/0/receipt/status",
            "/chain/0/receipt/logs",
            "/chain/0/receipt/blockHash",
            "/chain/0/receipt/transactionHash",
            "/chain/0/block",
            "/chain/0/block/hash",
            "/chain/0/block/timestamp",
        ] {
            for nothing in [json!(null), json!(""), json!(7), json!({})] {
                // An empty amount or name is a different value, not a missing one.
                let empty_text = nothing == json!("") && path.starts_with("/reply/");
                if !empty_text {
                    let d = with(path, nothing.clone());
                    assert!(is_held(&d), "{path} {nothing}: {d:?}");
                }
                assert!(!with(path, nothing).settle, "{path}");
            }
        }
        for time in [
            "0x",
            "60",
            "0xzz",
            "0xffffffffffffffffff",
            "0xffffffffffffffff",
        ] {
            assert!(
                is_held(&with("/chain/0/block/timestamp", json!(time))),
                "{time}"
            );
        }
        assert!(is_held(&listed(&[], json!([]))), "no transaction listed");
        assert!(is_held(&listed(&[1], json!([]))), "not looked up");
        assert!(
            is_held(&listed(&[1, 2], paid()["chain"].clone())),
            "only some looked up"
        );
        assert!(
            is_held(&with("/chain/0/block/hash", json!(hash(9)))),
            "another block"
        );
    }

    #[test]
    fn a_wrong_fact_goes_to_a_person() {
        for (path, value) in [
            (
                "/reply/quoteResponse/quoteRequest/originAsset",
                json!(Asset::NearUsdc.id()),
            ),
            (
                "/reply/quoteResponse/quoteRequest/destinationAsset",
                json!(Asset::BscUsdt.id()),
            ),
            (
                "/reply/quoteResponse/quoteRequest/recipient",
                json!("thief.near"),
            ),
            (
                "/reply/quoteResponse/quoteRequest/recipientType",
                json!("INTENTS"),
            ),
            (
                "/reply/quoteResponse/quoteRequest/confidentiality",
                json!("public"),
            ),
            ("/reply/quoteResponse/quote/depositAddress", json!(OTHER)),
            ("/reply/swapDetails/amountOut", json!("9999999")),
        ] {
            let d = with(path, value);
            assert!(
                goes_to_a_person(&d, Reason::EvidenceMismatch),
                "{path}: {d:?}"
            );
        }
        let sent_by_other = json!([mined(1, json!([log(BSC_USDT_CONTRACT, OTHER, TO, 5)]))]);
        assert!(goes_to_a_person(
            &listed(&[1], sent_by_other),
            Reason::EvidenceMismatch
        ));
        let late = with(
            "/chain/0/block/timestamp",
            json!(format!("0x{:x}", T / 1000 + 1_801)),
        );
        assert!(goes_to_a_person(&late, Reason::LateDeposit));
        let ours = |n| mined(n, json!([log(BSC_USDT_CONTRACT, PAYER, TO, 5)]));
        assert!(goes_to_a_person(
            &listed(&[1, 2], json!([ours(1), ours(2)])),
            Reason::DuplicateDeposit
        ));
    }

    #[test]
    fn only_usdt_into_this_address_is_a_deposit() {
        let ours = mined(1, json!([log(BSC_USDT_CONTRACT, PAYER, TO, 5)]));
        // What the provider does afterwards, such as collecting the money or returning what was left over.
        let after = mined(
            2,
            json!([
                log(BSC_USDT_CONTRACT, TO, OTHER, 5),
                log(BSC_USDT_CONTRACT, OTHER, PAYER, 1)
            ]),
        );
        let d = listed(&[1, 2, 1], json!([ours, after]));
        assert!(is_paid(&d), "{d:?}");
        assert_eq!(d.standing.settled_by.as_deref(), Some(hash(1).as_str()));
        // Inside one transaction, other transfers don't matter either.
        let busy = mined(
            1,
            json!([
                log(OTHER, OTHER, TO, 5),
                log(BSC_USDT_CONTRACT, OTHER, TO, 0),
                { "address": BSC_USDT_CONTRACT, "topics": [], "data": "0x" },
                { "address": BSC_USDT_CONTRACT, "topics": [hash(3), word(OTHER), word(TO)], "data": "0x05" },
                log(BSC_USDT_CONTRACT, PAYER, TO, 5),
            ]),
        );
        assert!(is_paid(&listed(&[1], json!([busy]))));

        for (what, logs) in [
            ("another token", json!([log(OTHER, PAYER, TO, 5)])),
            (
                "another address",
                json!([log(BSC_USDT_CONTRACT, PAYER, OTHER, 5)]),
            ),
            (
                "nothing sent",
                json!([log(BSC_USDT_CONTRACT, PAYER, TO, 0)]),
            ),
            ("no transfer", json!([])),
        ] {
            assert!(is_held(&listed(&[1], json!([mined(1, logs)]))), "{what}");
        }
        assert!(
            is_held(&with("/chain/0/receipt/status", json!("0x0"))),
            "a failed transaction moved nothing"
        );
    }

    #[test]
    fn a_log_that_cant_be_read_holds_the_payment() {
        for (path, value) in [
            ("/chain/0/receipt/logs/0/topics/1", json!("0x12")),
            (
                "/chain/0/receipt/logs/0/topics/1",
                json!(format!("0x{}", "f".repeat(64))),
            ),
            ("/chain/0/receipt/logs/0/data", json!("0x")),
            ("/chain/0/receipt/logs/0/data", json!(null)),
            (
                "/chain/0/receipt/logs/0/topics/1",
                json!(format!("0x{}é{}", "0".repeat(23), "1".repeat(39))),
            ),
        ] {
            let d = with(path, value.clone());
            assert!(is_held(&d), "{path} {value}: {d:?}");
        }
        // One digit short or long is not an address or an amount.
        for path in [
            "/chain/0/receipt/logs/0/topics/1",
            "/chain/0/receipt/logs/0/data",
        ] {
            let good = paid().pointer(path).unwrap().as_str().unwrap().to_owned();
            for bad in [good.replacen("0x0", "0x", 1), good.replacen("0x", "0x0", 1)] {
                assert!(is_held(&with(path, json!(bad))), "{path} {bad}");
            }
        }
        // A second transfer that can't be read could be a second payment.
        let ours = log(BSC_USDT_CONTRACT, PAYER, TO, 5);
        let mut unreadable = ours.clone();
        unreadable["topics"][1] = json!("0x12");
        let both = json!([mined(1, json!([ours, unreadable]))]);
        assert!(is_held(&listed(&[1], both)));
    }

    #[test]
    fn only_final_words_are_checked_further() {
        for (status, state) in [
            ("REFUNDED", State::Refunded),
            ("FAILED", State::Failed),
            ("PROCESSING", State::Processing),
            ("INCOMPLETE_DEPOSIT", State::Incomplete),
            ("KNOWN_DEPOSIT_TX", State::Processing),
        ] {
            let d = with("/reply/status", json!(status));
            assert!(
                !d.settle && !d.can_pay && d.standing.state == state,
                "{status}: {d:?}"
            );
        }
        for word in [json!(null), json!("success"), json!("DONE"), json!(1)] {
            let d = with("/reply/status", word);
            assert!(!d.settle && d.reason == Reason::NoAnswer, "{d:?}");
        }
        for reply in [json!(null), json!([]), json!("SUCCESS")] {
            assert_eq!(with("/reply", reply).reason, Reason::NoAnswer);
        }
    }

    #[test]
    fn held_payments_settle_once_the_missing_fact_is_there() {
        let held = listed(&[1], json!([]));
        let mut later = paid();
        later["standing"] = json!(held.standing);
        let d = next(later.clone());
        assert!(is_paid(&d));
        later["standing"] = json!(d.standing);
        let again = next(later);
        assert!(!again.settle && again.standing.state == State::Settled);
    }
}

//! Which receipt fields each viewer may see. The server passes the record, and only the answer may be sent on.

use crate::{need, Refusal};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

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
    },
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct View {
    now: u64,
    viewer: Viewer,
    settled: bool,
    record: BTreeMap<Field, String>,
}

impl View {
    pub fn fields(self) -> Result<BTreeMap<Field, String>, Refusal> {
        need(self.settled, Refusal::NotAllowed)?;
        if let Viewer::Shared {
            fields,
            expires_at,
            revoked,
        } = &self.viewer
        {
            need(
                !revoked
                    && self.now < *expires_at
                    && !fields.is_empty()
                    && fields.iter().all(|f| f.shareable()),
                Refusal::NotAllowed,
            )?;
        }
        let visible = |f: &Field| match &self.viewer {
            Viewer::Merchant => true,
            Viewer::Payer => *f != Field::ProviderReference,
            Viewer::Shared { fields, .. } => fields.contains(f),
        };
        Ok(self
            .record
            .into_iter()
            .filter(|(f, _)| visible(f))
            .collect())
    }
}

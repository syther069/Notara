//! How often people may ask for things that cost us or the provider work.

use crate::{need, Refusal};
use serde::Deserialize;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase")]
enum Action {
    SignIn,
    Quote,
    WithdrawalPreview,
    /// Asking what became of one payment. The caller is the payment, whoever looks at it.
    Check,
}

impl Action {
    /// The most requests in ten minutes, from one caller and from everyone together.
    /// The second protects our quota at the provider. Sign-ins don't use it, and a shared limit there would let
    /// one person lock everyone out.
    fn most(self) -> (u32, u32) {
        match self {
            Action::SignIn => (60, u32::MAX),
            Action::Quote | Action::WithdrawalPreview => (20, 300),
            Action::Check => (60, 600),
        }
    }
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Used {
    action: Action,
    /// This request included. One count per way we know the caller, such as address and wallet.
    callers: Vec<u32>,
    total: u32,
}

impl Used {
    pub fn check(&self) -> Result<(), Refusal> {
        let (each, all) = self.action.most();
        need(!self.callers.is_empty(), Refusal::BadRequest)?;
        need(
            self.callers.iter().all(|n| *n <= each) && self.total <= all,
            Refusal::TooMany,
        )
    }
}

//! Exact amounts, times and the two assets of the confidential route.

/// A route asset. The source network and decimals follow from the asset id, so they can't disagree with it.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Asset {
    /// Tether on BNB Smart Chain.
    BscUsdt,
    /// Native USDC on NEAR.
    NearUsdc,
}

pub const DAY_MS: u64 = 24 * 3_600_000;
pub const BSC_USDT_CONTRACT: &str = "0x55d398326f99059ff775485246999027b3197955";

impl Asset {
    pub const ALL: [Asset; 2] = [Asset::BscUsdt, Asset::NearUsdc];

    pub fn id(self) -> &'static str {
        match self {
            Asset::BscUsdt => "nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near",
            Asset::NearUsdc => {
                "nep141:17208628f84f5d6ad33f0da3bbbeb27ffcb398eac501a31bd6ad2011e36133a1"
            }
        }
    }

    /// The token contract: the asset id without its standard, for a token that lives on NEAR.
    pub fn contract(self) -> &'static str {
        self.id().trim_start_matches("nep141:")
    }

    pub fn decimals(self) -> u32 {
        match self {
            Asset::BscUsdt => 18,
            Asset::NearUsdc => 6,
        }
    }

    pub fn by_id(id: &str) -> Option<Asset> {
        Self::ALL.into_iter().find(|a| a.id() == id)
    }
}

fn digits(s: &str) -> bool {
    !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
}

/// A base-unit amount above zero, written the one canonical way.
pub fn base_units(s: &str) -> Option<u128> {
    (digits(s) && !s.starts_with('0'))
        .then(|| s.parse().ok())
        .flatten()
}

/// What a person typed, e.g. "1.5", in base units. Refuses zero, signs, exponents, spaces and extra decimals.
/// More than 12 whole digits is a typo, not a payment.
pub fn typed_units(s: &str, decimals: u32) -> Option<u128> {
    let (whole, part) = s.split_once('.').unwrap_or((s, "0"));
    if !digits(whole) || whole.len() > 12 || !digits(part) || part.len() > decimals as usize {
        return None;
    }
    let scale = 10u128.checked_pow(decimals)?;
    let part_scale = 10u128.checked_pow(decimals.checked_sub(part.len() as u32)?)?;
    let units = whole
        .parse::<u128>()
        .ok()?
        .checked_mul(scale)?
        .checked_add(part.parse::<u128>().ok()?.checked_mul(part_scale)?)?;
    (units > 0).then_some(units)
}

/// Base units as a person writes them, e.g. "1.5". Every digit, never rounded.
pub fn decimal(units: u128, decimals: u32) -> String {
    let digits = format!("{units:0>width$}", width = decimals as usize + 1);
    let (whole, part) = digits.split_at(digits.len() - decimals as usize);
    match part.trim_end_matches('0') {
        "" => whole.into(),
        part => format!("{whole}.{part}"),
    }
}

/// Milliseconds since 1970 for a UTC time such as "2026-12-24T12:00:00.000Z". Anything else, including offsets, is refused.
/// Digits past milliseconds round up when `round_up` is set, so an expiry check can never be a fraction too generous.
pub fn utc_ms(s: &str, round_up: bool) -> Option<u64> {
    let (date, time) = s.strip_suffix('Z')?.split_once('T')?;
    let (clock, fraction) = time.split_once('.').unwrap_or((time, "0"));
    let field = |text: &str, width: usize| {
        (text.len() == width && digits(text))
            .then(|| text.parse::<u64>().ok())
            .flatten()
    };
    let three = |text: &str, sep: char, widths: [usize; 3]| -> Option<[u64; 3]> {
        let mut parts = text.split(sep);
        let out = [
            field(parts.next()?, widths[0])?,
            field(parts.next()?, widths[1])?,
            field(parts.next()?, widths[2])?,
        ];
        parts.next().is_none().then_some(out)
    };
    let [y, m, d] = three(date, '-', [4, 2, 2])?;
    let [h, min, sec] = three(clock, ':', [2, 2, 2])?;
    let leap = y % 4 == 0 && (y % 100 != 0 || y % 400 == 0);
    let month_days = [31, 28 + leap as u64, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if y < 1970 || !(1..=12).contains(&m) || d < 1 || d > month_days[m as usize - 1] {
        return None;
    }
    if h > 23 || min > 59 || sec > 59 || !digits(fraction) || fraction.len() > 9 {
        return None;
    }
    let before = y - 1;
    let days = y * 365 + before / 4 - before / 100 + before / 400 // leap days up to last year
        + month_days[..m as usize - 1].iter().sum::<u64>() + d
        - 1;
    const EPOCH_DAYS: u64 = 1970 * 365 + 1969 / 4 - 1969 / 100 + 1969 / 400;
    let nanos = format!("{fraction:0<9}").parse::<u64>().ok()?;
    let ms = if round_up {
        nanos.div_ceil(1_000_000)
    } else {
        nanos / 1_000_000
    };
    Some((((days - EPOCH_DAYS) * 24 + h) * 60 + min) * 60_000 + sec * 1000 + ms)
}

/// The reverse of `utc_ms`: "2026-12-24T12:00:00.000Z". Nothing after the year 9999, which would need more digits.
pub fn utc_text(ms: u64) -> Option<String> {
    let (days, ms) = (ms / 86_400_000, ms % 86_400_000);
    // Counted from 1 March of the year 0, so that a leap day is the last day of its year.
    let days = days + 719_468;
    let (era, day) = (days / 146_097, days % 146_097); // 400 years
    let year = (day - day / 1460 + day / 36_524 - day / 146_096) / 365;
    let day = day - (365 * year + year / 4 - year / 100);
    let month = (5 * day + 2) / 153;
    let d = day - (153 * month + 2) / 5 + 1;
    let (m, y) = if month < 10 {
        (month + 3, 400 * era + year)
    } else {
        (month - 9, 400 * era + year + 1)
    };
    let (s, ms) = (ms / 1000, ms % 1000);
    (y <= 9999).then(|| {
        let (h, min, sec) = (s / 3600, s / 60 % 60, s % 60);
        format!("{y:04}-{m:02}-{d:02}T{h:02}:{min:02}:{sec:02}.{ms:03}Z")
    })
}

/// The address with its EIP-55 capitals. Only for one that `is_evm_address` accepted.
pub fn checksummed(address: &str) -> String {
    use sha3::{Digest, Keccak256};
    let plain = address.to_ascii_lowercase();
    let hash = Keccak256::digest(&plain.as_bytes()[2..]);
    let capital = |i: usize| (hash[i / 2] >> (4 * (1 - i % 2))) & 0xf >= 8;
    let hex = plain[2..].char_indices().map(|(i, c)| {
        if capital(i) {
            c.to_ascii_uppercase()
        } else {
            c
        }
    });
    format!("0x{}", hex.collect::<String>())
}

/// A usable EVM address. Mixed case must carry a valid EIP-55 checksum, which catches typos.
/// The zero address and the USDT contract itself would lose the money, so they are refused.
pub fn is_evm_address(s: &str) -> bool {
    let Some(hex) = s.strip_prefix("0x") else {
        return false;
    };
    if hex.len() != 40 || !hex.bytes().all(|b| b.is_ascii_hexdigit()) {
        return false;
    }
    let plain = hex.to_ascii_lowercase();
    if plain.bytes().all(|b| b == b'0') || format!("0x{plain}") == BSC_USDT_CONTRACT {
        return false;
    }
    hex == plain || s == checksummed(s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn typed_amounts_are_exact_or_refused() {
        for (s, d, units) in [
            ("1", 6, 1_000_000),
            ("1.5", 6, 1_500_000),
            ("0.000001", 6, 1),
            ("007", 6, 7_000_000),
            ("999999999999.999999", 6, 999_999_999_999_999_999),
            ("0.000000000000000001", 18, 1),
            // Not exact in a 64-bit float.
            ("9007199254.740993", 6, 9_007_199_254_740_993),
        ] {
            assert_eq!(typed_units(s, d), Some(units), "{s}");
        }
        for s in [
            "",
            "0",
            "0.0",
            "-1",
            "+1",
            "1e3",
            "1.0000001",
            "1,5",
            " 1",
            "1 ",
            ".5",
            "1.",
            "1.2.3",
            "9999999999999",
            "0x10",
            "١",
            "NaN",
        ] {
            assert_eq!(typed_units(s, 6), None, "{s}");
        }
    }

    #[test]
    fn base_units_stop_at_u128() {
        assert_eq!(
            base_units("340282366920938463463374607431768211455"),
            Some(u128::MAX)
        );
        for s in [
            "340282366920938463463374607431768211456",
            "0",
            "01",
            "",
            "-1",
            "+1",
            "1.0",
        ] {
            assert_eq!(base_units(s), None, "{s}");
        }
    }

    #[test]
    fn times_match_known_values() {
        for (s, ms) in [
            ("1970-01-01T00:00:00Z", 0),
            ("2000-02-29T23:59:59.999Z", 951_868_799_999),
            ("2026-12-24T12:00:00.000Z", 1_798_113_600_000),
            ("2100-03-01T00:00:00Z", 4_107_542_400_000),
        ] {
            assert_eq!(utc_ms(s, false), Some(ms), "{s}");
        }
        // Every day for 200 years, and the ends of what can be written.
        for day in 0..73_000 {
            let ms = day * 86_400_000 + day % 86_400_000;
            let text = utc_text(ms).unwrap();
            assert_eq!((text.len(), utc_ms(&text, false)), (24, Some(ms)), "{text}");
        }
        assert_eq!(
            utc_text(951_868_799_999).as_deref(),
            Some("2000-02-29T23:59:59.999Z")
        );
        assert_eq!(
            utc_text(253_402_300_799_999).as_deref(),
            Some("9999-12-31T23:59:59.999Z")
        );
        assert_eq!(utc_text(253_402_300_800_000), None);
        assert_eq!(utc_ms("1970-01-01T00:00:00.0000001Z", false), Some(0));
        assert_eq!(utc_ms("1970-01-01T00:00:00.0000001Z", true), Some(1));
        for s in [
            "",
            "soon",
            "2026-02-29T00:00:00Z",
            "2100-02-29T00:00:00Z",
            "2026-13-01T00:00:00Z",
            "2026-00-01T00:00:00Z",
            "2026-01-00T00:00:00Z",
            "2026-01-01T24:00:00Z",
            "2026-01-01T00:00:60Z",
            "2026-01-01T00:00:00",
            "2026-01-01T00:00:00+00:00",
            "2026-01-01 00:00:00Z",
            "2026-1-1T00:00:00Z",
            "2026-01-01T00:00:00.Z",
            "+026-01-01T00:00:00Z",
            "1969-12-31T23:59:59Z",
        ] {
            assert_eq!(utc_ms(s, false), None, "{s}");
        }
    }

    #[test]
    fn addresses_follow_eip55() {
        for good in [
            "0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
            "0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359",
            "0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB",
            "0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb",
            "0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed",
        ] {
            assert!(is_evm_address(good), "{good}");
        }
        for bad in [
            "",
            "0x123",
            "5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
            "0x5AAeb6053F3E94C9b9A09f33669435E7Ef1BeAed",
            "0x0000000000000000000000000000000000000000",
            BSC_USDT_CONTRACT,
            "0x55d398326f99059fF775485246999027B3197955",
            "merchant.near",
        ] {
            assert!(!is_evm_address(bad), "{bad}");
        }
    }
}

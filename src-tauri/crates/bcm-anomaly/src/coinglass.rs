use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
#[cfg(feature = "ts-export")]
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct LiquidationOrderTick {
    pub symbol: String,
    pub side: String,
    pub price: f64,
    pub qty: f64,
    pub notional_usdt: f64,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub timestamp_ms: i64,
}

pub const DEFAULT_FUNDING_INTERVAL_HOURS: u32 = 8;

pub fn default_funding_interval_hours() -> u32 {
    DEFAULT_FUNDING_INTERVAL_HOURS
}

pub fn sanitize_funding_interval_hours(hours: u32) -> u32 {
    if hours == 0 || hours > 24 {
        DEFAULT_FUNDING_INTERVAL_HOURS
    } else {
        hours
    }
}

pub fn compute_annualized_funding_pct(funding_rate_pct: f64, funding_interval_hours: u32) -> f64 {
    if !funding_rate_pct.is_finite() {
        return 0.0;
    }
    let hours = sanitize_funding_interval_hours(funding_interval_hours) as f64;
    bcm_core::finite_or_zero(funding_rate_pct * (24.0 / hours) * 365.0)
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct FundingRateRankItem {
    pub symbol: String,
    pub mark_price: f64,
    pub index_price: f64,
    pub funding_rate_pct: f64,
    pub annualized_pct: f64,
    #[serde(default = "default_funding_interval_hours")]
    pub funding_interval_hours: u32,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub next_funding_time_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct OiSeriesPoint {
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub timestamp_ms: i64,
    pub open_interest_qty: f64,
    pub open_interest_usdt: f64,
    pub change_pct: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct LongShortRatioPoint {
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub timestamp_ms: i64,
    pub long_account_pct: f64,
    pub short_account_pct: f64,
    pub long_short_ratio: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct TakerVolumePoint {
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub timestamp_ms: i64,
    pub buy_vol: f64,
    pub sell_vol: f64,
    pub buy_sell_ratio: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct LiquidationClusterBand {
    pub leverage_tier: u32,
    pub is_short_liquidation: bool,
    pub band_low: f64,
    pub band_high: f64,
    pub center_price: f64,
    pub intensity_usdt: f64,
    pub intensity_pct: f64,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct DerivativesOverview {
    pub symbol: String,
    pub period: String,
    pub mark_price: f64,
    pub index_price: f64,
    pub funding_rate_pct: f64,
    #[serde(default = "default_funding_interval_hours")]
    pub funding_interval_hours: u32,
    #[serde(default)]
    pub annualized_pct: f64,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub next_funding_time_ms: i64,
    pub current_oi_usdt: f64,
    pub oi_change_5m_pct: f64,
    pub oi_change_1h_pct: f64,
    pub top_trader_long_pct: f64,
    pub top_trader_short_pct: f64,
    pub top_trader_ls_ratio: f64,
    pub taker_buy_pct: f64,
    pub taker_sell_pct: f64,
    pub taker_bs_ratio: f64,
    pub liq_long_1h_usdt: f64,
    pub liq_short_1h_usdt: f64,
    pub oi_series: Vec<OiSeriesPoint>,
    pub top_ls_series: Vec<LongShortRatioPoint>,
    pub taker_vol_series: Vec<TakerVolumePoint>,
    pub liquidation_bands: Vec<LiquidationClusterBand>,
    pub funding_top_positive: Vec<FundingRateRankItem>,
    pub funding_top_negative: Vec<FundingRateRankItem>,
    pub recent_liquidations: Vec<LiquidationOrderTick>,
    pub coinglass_api_enhanced: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub coinglass_error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub funding_info_warning: Option<String>,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub fetched_at_ms: i64,
}

pub fn estimate_liquidation_bands(
    mark_price: f64,
    current_oi_usdt: f64,
    long_ratio_pct: f64,
    taker_bs_ratio: f64,
) -> Vec<LiquidationClusterBand> {
    if !mark_price.is_finite() || mark_price <= 0.0 {
        return Vec::new();
    }

    let oi = if current_oi_usdt.is_finite() && current_oi_usdt > 0.0 {
        current_oi_usdt
    } else {
        50_000_000.0
    };
    let long_frac = if long_ratio_pct.is_finite() && long_ratio_pct > 0.0 {
        (long_ratio_pct / 100.0).clamp(0.15, 0.85)
    } else {
        0.50
    };
    let short_frac = 1.0 - long_frac;
    let tilt = if taker_bs_ratio.is_finite() && taker_bs_ratio > 0.0 {
        taker_bs_ratio.clamp(0.6, 1.6)
    } else {
        1.0
    };

    let tiers: [(u32, f64); 4] = [(100, 0.16), (50, 0.32), (25, 0.32), (10, 0.20)];
    let mmr = 0.004;
    let mut raw_bands: Vec<LiquidationClusterBand> = Vec::with_capacity(8);

    for (lev, weight) in tiers {
        let lev_f = lev as f64;
        let short_factor = if 1.0 / lev_f > mmr {
            ((1.0 + 1.0 / lev_f) / (1.0 + mmr)).max(1.005)
        } else {
            1.005
        };
        let long_factor = if 1.0 / lev_f > mmr {
            ((1.0 - 1.0 / lev_f) / (1.0 - mmr)).clamp(0.05, 0.995)
        } else {
            0.995
        };
        let short_dist_pct = (short_factor - 1.0).max(0.005);
        let long_dist_pct = (1.0 - long_factor).max(0.005);
        let short_half_w = mark_price * (short_dist_pct * 0.12).max(0.0012);
        let long_half_w = mark_price * (long_dist_pct * 0.12).max(0.0012);

        // Short liquidation band above mark price
        let short_center = bcm_core::finite_or_zero(mark_price * short_factor);
        let short_intensity = bcm_core::finite_or_zero(oi * short_frac * weight * 0.26 * (1.0 / tilt.sqrt()));
        raw_bands.push(LiquidationClusterBand {
            leverage_tier: lev,
            is_short_liquidation: true,
            band_low: bcm_core::finite_or_zero(short_center - short_half_w),
            band_high: bcm_core::finite_or_zero(short_center + short_half_w),
            center_price: short_center,
            intensity_usdt: short_intensity,
            intensity_pct: 0.0,
            label: format!("{lev}x 空单强平磁吸带"),
        });

        // Long liquidation band below mark price
        let long_center = bcm_core::finite_or_zero(mark_price * long_factor);
        let long_intensity = bcm_core::finite_or_zero(oi * long_frac * weight * 0.26 * tilt.sqrt());
        raw_bands.push(LiquidationClusterBand {
            leverage_tier: lev,
            is_short_liquidation: false,
            band_low: bcm_core::finite_or_zero((long_center - long_half_w).max(0.0)),
            band_high: bcm_core::finite_or_zero(long_center + long_half_w),
            center_price: long_center,
            intensity_usdt: long_intensity,
            intensity_pct: 0.0,
            label: format!("{lev}x 多单强平磁吸带"),
        });
    }

    let max_int = raw_bands
        .iter()
        .map(|b| b.intensity_usdt)
        .filter(|v| v.is_finite())
        .fold(0.0_f64, f64::max);

    for b in &mut raw_bands {
        b.intensity_pct = if max_int.is_finite() && max_int > 1e-8 {
            bcm_core::finite_or_zero(((b.intensity_usdt / max_int) * 100.0).clamp(0.0, 100.0))
        } else {
            0.0
        };
    }

    raw_bands.sort_by(|a, b| {
        b.center_price
            .partial_cmp(&a.center_price)
            .unwrap_or(Ordering::Equal)
    });
    raw_bands
}

pub fn rank_funding_extremes(
    items: &[FundingRateRankItem],
    top_n: usize,
) -> (Vec<FundingRateRankItem>, Vec<FundingRateRankItem>) {
    let effective_annualized = |item: &FundingRateRankItem| -> f64 {
        compute_annualized_funding_pct(item.funding_rate_pct, item.funding_interval_hours)
    };

    let mut positives: Vec<FundingRateRankItem> = items
        .iter()
        .filter(|i| {
            i.funding_rate_pct.is_finite() && i.mark_price > 0.0 && i.funding_rate_pct > 0.0
        })
        .cloned()
        .collect();
    positives.sort_by(|a, b| {
        effective_annualized(b)
            .partial_cmp(&effective_annualized(a))
            .unwrap_or(Ordering::Equal)
            .then_with(|| {
                b.funding_rate_pct
                    .partial_cmp(&a.funding_rate_pct)
                    .unwrap_or(Ordering::Equal)
            })
            .then_with(|| a.symbol.cmp(&b.symbol))
    });
    positives.truncate(top_n);

    let mut negatives: Vec<FundingRateRankItem> = items
        .iter()
        .filter(|i| {
            i.funding_rate_pct.is_finite() && i.mark_price > 0.0 && i.funding_rate_pct < 0.0
        })
        .cloned()
        .collect();
    negatives.sort_by(|a, b| {
        effective_annualized(a)
            .partial_cmp(&effective_annualized(b))
            .unwrap_or(Ordering::Equal)
            .then_with(|| {
                a.funding_rate_pct
                    .partial_cmp(&b.funding_rate_pct)
                    .unwrap_or(Ordering::Equal)
            })
            .then_with(|| a.symbol.cmp(&b.symbol))
    });
    negatives.truncate(top_n);

    (positives, negatives)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Deserialize)]
    struct FixtureData {
        mark_price: f64,
        current_oi_usdt: f64,
        long_account_pct: f64,
        taker_bs_ratio: f64,
        funding_items: Vec<FundingRateRankItem>,
    }

    #[test]
    fn test_liquidation_bands_and_funding_extremes_from_fixture() {
        let raw = include_str!("../../../../contracts/fixtures/derivatives_btc_sample.json");
        let fx: FixtureData = serde_json::from_str(raw).expect("valid fixture");

        let bands = estimate_liquidation_bands(
            fx.mark_price,
            fx.current_oi_usdt,
            fx.long_account_pct,
            fx.taker_bs_ratio,
        );
        assert_eq!(
            bands.len(),
            8,
            "Expected 4 short bands above mark and 4 long bands below mark"
        );
        assert!(bands
            .iter()
            .any(|b| b.is_short_liquidation && b.center_price > fx.mark_price));
        assert!(bands
            .iter()
            .any(|b| !b.is_short_liquidation && b.center_price < fx.mark_price));
        assert!(bands
            .iter()
            .all(|b| (0.0..=100.0).contains(&b.intensity_pct) && b.band_high > b.band_low));

        let (top_pos, top_neg) = rank_funding_extremes(&fx.funding_items, 2);
        assert!(
            fx.funding_items.iter().all(|i| i.funding_interval_hours == 8),
            "Legacy fixtures omitting funding_interval_hours must default to 8h"
        );
        assert_eq!(top_pos.len(), 2);
        assert_eq!(top_pos[0].symbol, "AGTUSDT");
        assert_eq!(top_neg.len(), 2);
        assert_eq!(top_neg[0].symbol, "COMPUSDT");
    }

    #[test]
    fn test_compute_annualized_funding_pct_respects_1h_4h_8h_intervals() {
        // 1h = 24 settlements/day -> 8x of 8h
        assert!((compute_annualized_funding_pct(-0.0455, 1) - (-398.58)).abs() < 0.05);
        // 4h = 6 settlements/day -> 2x of 8h
        assert!((compute_annualized_funding_pct(-1.4638, 4) - (-3205.722)).abs() < 0.05);
        // 8h = 3 settlements/day
        assert!((compute_annualized_funding_pct(0.05, 8) - 54.75).abs() < 0.05);
        // Invalid 0 or >24 sanitizes to 8h default
        assert!((compute_annualized_funding_pct(0.05, 0) - 54.75).abs() < 0.05);
        assert!((compute_annualized_funding_pct(0.05, 48) - 54.75).abs() < 0.05);
    }

    #[test]
    fn test_rank_funding_extremes_sorts_by_annualized_across_mixed_intervals() {
        let items = vec![
            FundingRateRankItem {
                symbol: "POS8H".into(),
                mark_price: 10.0,
                index_price: 10.0,
                funding_rate_pct: 0.12, // 0.12 * 3 * 365 = 131.4%
                annualized_pct: compute_annualized_funding_pct(0.12, 8),
                funding_interval_hours: 8,
                next_funding_time_ms: 1_796_457_600_000,
            },
            FundingRateRankItem {
                symbol: "POS4H".into(),
                mark_price: 10.0,
                index_price: 10.0,
                funding_rate_pct: 0.10, // 0.10 * 6 * 365 = 219.0%
                annualized_pct: compute_annualized_funding_pct(0.10, 4),
                funding_interval_hours: 4,
                next_funding_time_ms: 1_796_457_600_000,
            },
            FundingRateRankItem {
                symbol: "POS1H".into(),
                mark_price: 10.0,
                index_price: 10.0,
                funding_rate_pct: 0.04, // 0.04 * 24 * 365 = 350.4%
                annualized_pct: compute_annualized_funding_pct(0.04, 1),
                funding_interval_hours: 1,
                next_funding_time_ms: 1_796_457_600_000,
            },
            FundingRateRankItem {
                symbol: "NEG8H".into(),
                mark_price: 10.0,
                index_price: 10.0,
                funding_rate_pct: -0.142, // -155.49%
                annualized_pct: compute_annualized_funding_pct(-0.142, 8),
                funding_interval_hours: 8,
                next_funding_time_ms: 1_796_457_600_000,
            },
            FundingRateRankItem {
                symbol: "NEG1H".into(),
                mark_price: 10.0,
                index_price: 10.0,
                funding_rate_pct: -0.0455, // -398.58%
                annualized_pct: compute_annualized_funding_pct(-0.0455, 1),
                funding_interval_hours: 1,
                next_funding_time_ms: 1_796_457_600_000,
            },
            FundingRateRankItem {
                symbol: "NEG4H".into(),
                mark_price: 10.0,
                index_price: 10.0,
                funding_rate_pct: -1.4638, // -3205.72%
                annualized_pct: compute_annualized_funding_pct(-1.4638, 4),
                funding_interval_hours: 4,
                next_funding_time_ms: 1_796_457_600_000,
            },
        ];

        let (top_pos, top_neg) = rank_funding_extremes(&items, 3);
        assert_eq!(
            top_pos.iter().map(|i| i.symbol.as_str()).collect::<Vec<_>>(),
            vec!["POS1H", "POS4H", "POS8H"],
            "1h/4h items with higher annualized yield must rank above 8h items with higher single-period rate"
        );
        assert_eq!(
            top_neg.iter().map(|i| i.symbol.as_str()).collect::<Vec<_>>(),
            vec!["NEG4H", "NEG1H", "NEG8H"],
            "Negative ranking must sort by annualized yield ascending (most negative annualized first)"
        );
    }

    #[test]
    fn derivatives_overview_omits_none_coinglass_error_on_serialize() {
        let ov = DerivativesOverview {
            symbol: "BTCUSDT".into(),
            period: "5m".into(),
            mark_price: 90_000.0,
            index_price: 90_000.0,
            funding_rate_pct: 0.01,
            funding_interval_hours: 8,
            annualized_pct: 10.95,
            next_funding_time_ms: 0,
            current_oi_usdt: 0.0,
            oi_change_5m_pct: 0.0,
            oi_change_1h_pct: 0.0,
            top_trader_long_pct: 50.0,
            top_trader_short_pct: 50.0,
            top_trader_ls_ratio: 1.0,
            taker_buy_pct: 50.0,
            taker_sell_pct: 50.0,
            taker_bs_ratio: 1.0,
            liq_long_1h_usdt: 0.0,
            liq_short_1h_usdt: 0.0,
            oi_series: vec![],
            top_ls_series: vec![],
            taker_vol_series: vec![],
            liquidation_bands: vec![],
            funding_top_positive: vec![],
            funding_top_negative: vec![],
            recent_liquidations: vec![],
            coinglass_api_enhanced: false,
            coinglass_error: None,
            funding_info_warning: None,
            fetched_at_ms: 0,
        };
        let v = serde_json::to_value(&ov).expect("serialize DerivativesOverview");
        let obj = v.as_object().expect("json object");
        assert!(!obj.contains_key("coinglass_error"));
        assert!(!obj.contains_key("funding_info_warning"));
    }

    #[test]
    fn test_issue_554_liquidation_bands_exact_mmr_denominator() {
        let mark = 100_000.0;
        let mmr = 0.004;
        let bands = estimate_liquidation_bands(mark, 100_000_000.0, 50.0, 1.0);
        let short_10x = bands
            .iter()
            .find(|b| b.is_short_liquidation && b.leverage_tier == 10)
            .expect("10x short band");
        let long_10x = bands
            .iter()
            .find(|b| !b.is_short_liquidation && b.leverage_tier == 10)
            .expect("10x long band");

        let expected_short_10x = mark * ((1.0 + 1.0 / 10.0) / (1.0 + mmr));
        let expected_long_10x = mark * ((1.0 - 1.0 / 10.0) / (1.0 - mmr));
        assert!(
            (short_10x.center_price - expected_short_10x).abs() < 1e-4,
            "10x short band center must use exact (1 + 1/lev)/(1 + mmr) = {expected_short_10x}, got {}",
            short_10x.center_price
        );
        assert!(
            (long_10x.center_price - expected_long_10x).abs() < 1e-4,
            "10x long band center must use exact (1 - 1/lev)/(1 - mmr) = {expected_long_10x}, got {}",
            long_10x.center_price
        );
    }
}

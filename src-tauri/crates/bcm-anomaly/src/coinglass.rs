use serde::{Deserialize, Serialize};
use std::cmp::Ordering;
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LiquidationOrderTick {
    pub symbol: String,
    pub side: String,
    pub price: f64,
    pub qty: f64,
    pub notional_usdt: f64,
    #[ts(type = "number")]
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FundingRateRankItem {
    pub symbol: String,
    pub mark_price: f64,
    pub index_price: f64,
    pub funding_rate_pct: f64,
    pub annualized_pct: f64,
    #[ts(type = "number")]
    pub next_funding_time_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OiSeriesPoint {
    #[ts(type = "number")]
    pub timestamp_ms: i64,
    pub open_interest_qty: f64,
    pub open_interest_usdt: f64,
    pub change_pct: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct LongShortRatioPoint {
    #[ts(type = "number")]
    pub timestamp_ms: i64,
    pub long_account_pct: f64,
    pub short_account_pct: f64,
    pub long_short_ratio: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TakerVolumePoint {
    #[ts(type = "number")]
    pub timestamp_ms: i64,
    pub buy_vol: f64,
    pub sell_vol: f64,
    pub buy_sell_ratio: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct DerivativesOverview {
    pub symbol: String,
    pub period: String,
    pub mark_price: f64,
    pub index_price: f64,
    pub funding_rate_pct: f64,
    #[ts(type = "number")]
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
    #[ts(type = "number")]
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
        let dist_pct = (1.0 / (lev as f64) - mmr).max(0.005);
        let half_w = mark_price * (dist_pct * 0.12).max(0.0012);

        // Short liquidation band above mark price
        let short_center = mark_price * (1.0 + dist_pct);
        let short_intensity = oi * short_frac * weight * 0.26 * (1.0 / tilt.sqrt());
        raw_bands.push(LiquidationClusterBand {
            leverage_tier: lev,
            is_short_liquidation: true,
            band_low: short_center - half_w,
            band_high: short_center + half_w,
            center_price: short_center,
            intensity_usdt: short_intensity,
            intensity_pct: 0.0,
            label: format!("{lev}x 空单强平磁吸带"),
        });

        // Long liquidation band below mark price
        let long_center = (mark_price * (1.0 - dist_pct)).max(mark_price * 0.05);
        let long_intensity = oi * long_frac * weight * 0.26 * tilt.sqrt();
        raw_bands.push(LiquidationClusterBand {
            leverage_tier: lev,
            is_short_liquidation: false,
            band_low: (long_center - half_w).max(0.0),
            band_high: long_center + half_w,
            center_price: long_center,
            intensity_usdt: long_intensity,
            intensity_pct: 0.0,
            label: format!("{lev}x 多单强平磁吸带"),
        });
    }

    let max_int = raw_bands
        .iter()
        .map(|b| b.intensity_usdt)
        .fold(0.0_f64, f64::max);

    for b in &mut raw_bands {
        b.intensity_pct = if max_int > 1e-8 {
            ((b.intensity_usdt / max_int) * 100.0).clamp(0.0, 100.0)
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
    let mut positives: Vec<FundingRateRankItem> = items
        .iter()
        .filter(|i| i.funding_rate_pct.is_finite() && i.mark_price > 0.0 && i.funding_rate_pct > 0.0)
        .cloned()
        .collect();
    positives.sort_by(|a, b| {
        b.funding_rate_pct
            .partial_cmp(&a.funding_rate_pct)
            .unwrap_or(Ordering::Equal)
    });
    positives.truncate(top_n);

    let mut negatives: Vec<FundingRateRankItem> = items
        .iter()
        .filter(|i| i.funding_rate_pct.is_finite() && i.mark_price > 0.0 && i.funding_rate_pct < 0.0)
        .cloned()
        .collect();
    negatives.sort_by(|a, b| {
        a.funding_rate_pct
            .partial_cmp(&b.funding_rate_pct)
            .unwrap_or(Ordering::Equal)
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
        assert_eq!(top_pos.len(), 2);
        assert_eq!(top_pos[0].symbol, "AGTUSDT");
        assert_eq!(top_neg.len(), 2);
        assert_eq!(top_neg[0].symbol, "COMPUSDT");
    }
}

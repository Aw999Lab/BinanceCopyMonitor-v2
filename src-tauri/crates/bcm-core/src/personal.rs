use crate::{PositionSideLabel, TraderPosition};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
#[cfg(feature = "ts-export")]
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct PersonalPosition {
    pub symbol: String,
    pub side: PositionSideLabel,
    pub qty: f64,
    pub entry_price: f64,
    pub mark_price: f64,
    pub notional_usdt: f64,
    pub unrealized_pnl: f64,
    pub leverage: u32,
    pub liquidation_price: Option<f64>,
    pub isolated: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct PersonalAccountSnapshot {
    pub wallet_balance_usdt: f64,
    pub margin_balance_usdt: f64,
    pub available_balance_usdt: f64,
    pub unrealized_pnl_usdt: f64,
    pub total_notional_usdt: f64,
    pub effective_leverage: Option<f64>,
    pub positions: Vec<PersonalPosition>,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub fetched_at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub data_warning: Option<String>,
}

pub const MIN_EFFECTIVE_MARGIN_USDT: f64 = 0.01;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub enum DeviationStatus {
    Matched,
    UnderAllocated,
    OverAllocated,
    MissingCopy,
    ExtraPersonal,
    DirectionConflict,
    MarginUnavailable,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct PositionDeviationRow {
    pub symbol: String,
    pub side: PositionSideLabel,
    pub status: DeviationStatus,
    pub trader_qty: f64,
    pub trader_notional_usdt: f64,
    pub trader_weight_pct: f64,
    pub trader_entry_price: Option<f64>,
    pub personal_qty: f64,
    pub personal_notional_usdt: f64,
    pub personal_weight_pct: f64,
    pub personal_entry_price: Option<f64>,
    pub weight_diff_pct: f64,
    pub entry_slippage_pct: Option<f64>,
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub personal_isolated: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub personal_liquidation_price: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct PositionComparisonReport {
    pub trader_portfolio_id: String,
    pub trader_nickname: String,
    pub copy_ratio: f64,
    pub personal_margin_balance_usdt: f64,
    pub trader_margin_balance_usdt: f64,
    pub personal_effective_leverage: Option<f64>,
    pub trader_effective_leverage: Option<f64>,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub matched_count: usize,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub warning_count: usize,
    pub rows: Vec<PositionDeviationRow>,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub computed_at_ms: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub data_warning: Option<String>,
}

pub struct TraderComparisonInput<'a> {
    pub portfolio_id: &'a str,
    pub nickname: &'a str,
    pub margin_balance_usdt: f64,
    pub effective_leverage: Option<f64>,
    pub positions: &'a [TraderPosition],
}

#[derive(Default, Clone, Copy)]
struct AggLeg {
    qty: f64,
    notional_usdt: f64,
    entry_weighted_sum: f64,
    entry_qty: f64,
    isolated: bool,
    liquidation_price: Option<f64>,
}

impl AggLeg {
    fn add(&mut self, qty: f64, entry_price: f64, notional: f64) {
        if !qty.is_finite() || qty <= 0.0 {
            return;
        }
        let next_qty = self.qty + qty;
        if next_qty.is_finite() {
            self.qty = next_qty;
        }
        if notional.is_finite() && notional > 0.0 {
            let next_notional = self.notional_usdt + notional;
            if next_notional.is_finite() {
                self.notional_usdt = next_notional;
            }
        }
        if entry_price.is_finite() && entry_price > 0.0 {
            let weighted = qty * entry_price;
            if weighted.is_finite() {
                let next_sum = self.entry_weighted_sum + weighted;
                let next_eqty = self.entry_qty + qty;
                if next_sum.is_finite() && next_eqty.is_finite() {
                    self.entry_weighted_sum = next_sum;
                    self.entry_qty = next_eqty;
                }
            }
        }
    }

    fn record_risk(&mut self, isolated: bool, liquidation_price: Option<f64>) {
        self.isolated |= isolated;
        if let Some(liq) = liquidation_price.filter(|v| v.is_finite() && *v > 0.0) {
            if self.liquidation_price.is_none() {
                self.liquidation_price = Some(liq);
            }
        }
    }

    fn avg_entry(&self) -> Option<f64> {
        if self.entry_qty > 1e-12 && self.entry_weighted_sum > 0.0 {
            let avg = self.entry_weighted_sum / self.entry_qty;
            avg.is_finite().then_some(avg)
        } else {
            None
        }
    }
}

fn opposite(side: PositionSideLabel) -> PositionSideLabel {
    match side {
        PositionSideLabel::Long => PositionSideLabel::Short,
        PositionSideLabel::Short => PositionSideLabel::Long,
    }
}

fn status_rank(status: DeviationStatus) -> u8 {
    match status {
        DeviationStatus::DirectionConflict => 0,
        DeviationStatus::MissingCopy => 1,
        DeviationStatus::ExtraPersonal => 2,
        DeviationStatus::MarginUnavailable => 3,
        DeviationStatus::OverAllocated => 4,
        DeviationStatus::UnderAllocated => 5,
        DeviationStatus::Matched => 6,
    }
}

pub fn compare_personal_vs_trader(
    personal: &PersonalAccountSnapshot,
    trader: &TraderComparisonInput<'_>,
    copy_ratio: f64,
    computed_at_ms: i64,
) -> Result<PositionComparisonReport, String> {
    let ratio = crate::validate_copy_ratio(copy_ratio).map_err(|e| e.to_string())?;

    let mut trader_map: BTreeMap<(String, PositionSideLabel), AggLeg> = BTreeMap::new();
    let mut trader_symbols_sides: BTreeSet<(String, PositionSideLabel)> = BTreeSet::new();
    for pos in trader.positions {
        let sym = pos.symbol.trim().to_ascii_uppercase();
        if sym.is_empty() || !pos.qty.is_finite() || pos.qty.abs() <= 1e-12 {
            continue;
        }
        let ref_px = if pos.mark_price.is_finite() && pos.mark_price > 0.0 {
            pos.mark_price
        } else if pos.entry_price.is_finite() && pos.entry_price > 0.0 {
            pos.entry_price
        } else {
            0.0
        };
        let qty = pos.qty.abs();
        let notional = if ref_px > 0.0 {
            crate::compute_futures_notional_usdt(&sym, ref_px, qty)
        } else {
            0.0
        };
        trader_map
            .entry((sym.clone(), pos.side))
            .or_default()
            .add(qty, pos.entry_price, notional);
        trader_symbols_sides.insert((sym, pos.side));
    }

    let mut personal_map: BTreeMap<(String, PositionSideLabel), AggLeg> = BTreeMap::new();
    let mut personal_symbols_sides: BTreeSet<(String, PositionSideLabel)> = BTreeSet::new();
    for pos in &personal.positions {
        let sym = pos.symbol.trim().to_ascii_uppercase();
        if sym.is_empty() || !pos.qty.is_finite() || pos.qty.abs() <= 1e-12 {
            continue;
        }
        let qty = pos.qty.abs();
        let ref_px = if pos.mark_price.is_finite() && pos.mark_price > 0.0 {
            pos.mark_price
        } else if pos.entry_price.is_finite() && pos.entry_price > 0.0 {
            pos.entry_price
        } else {
            0.0
        };
        let notional = if pos.notional_usdt.is_finite() && pos.notional_usdt > 0.0 {
            pos.notional_usdt
        } else if ref_px > 0.0 {
            crate::compute_futures_notional_usdt(&sym, ref_px, qty)
        } else {
            0.0
        };
        let leg = personal_map.entry((sym.clone(), pos.side)).or_default();
        leg.add(qty, pos.entry_price, notional);
        leg.record_risk(pos.isolated, pos.liquidation_price);
        personal_symbols_sides.insert((sym, pos.side));
    }

    let mut all_keys: BTreeSet<(String, PositionSideLabel)> = BTreeSet::new();
    all_keys.extend(trader_map.keys().cloned());
    all_keys.extend(personal_map.keys().cloned());

    let trader_margin = if trader.margin_balance_usdt.is_finite() && trader.margin_balance_usdt > 0.0 {
        trader.margin_balance_usdt
    } else {
        0.0
    };
    let personal_margin =
        if personal.margin_balance_usdt.is_finite() && personal.margin_balance_usdt > 0.0 {
            personal.margin_balance_usdt
        } else {
            0.0
        };

    let mut rows = Vec::with_capacity(all_keys.len());
    for (sym, side) in all_keys {
        let t_leg = trader_map.get(&(sym.clone(), side)).copied().unwrap_or_default();
        let p_leg = personal_map.get(&(sym.clone(), side)).copied().unwrap_or_default();

        let has_trader = t_leg.qty > 1e-12;
        let has_personal = p_leg.qty > 1e-12;

        let trader_weight_pct = if trader_margin > 0.0 {
            let w = (t_leg.notional_usdt / trader_margin) * 100.0;
            if w.is_finite() { w } else { 0.0 }
        } else {
            0.0
        };
        let personal_weight_pct = if personal_margin > 0.0 {
            let w = (p_leg.notional_usdt / personal_margin) * 100.0;
            if w.is_finite() { w } else { 0.0 }
        } else {
            0.0
        };
        let target_weight_raw = trader_weight_pct * ratio;
        let target_weight_pct = if target_weight_raw.is_finite() {
            target_weight_raw
        } else {
            0.0
        };
        let weight_diff_raw = personal_weight_pct - target_weight_pct;
        let weight_diff_pct = if weight_diff_raw.is_finite() {
            weight_diff_raw
        } else {
            0.0
        };

        let trader_entry = t_leg.avg_entry();
        let personal_entry = p_leg.avg_entry();
        // Positive slippage means worse fill than trader (higher price on Long, lower price on Short).
        let entry_slippage_pct = match (personal_entry, trader_entry) {
            (Some(pe), Some(te)) if te > 0.0 => {
                let raw = match side {
                    PositionSideLabel::Long => ((pe - te) / te) * 100.0,
                    PositionSideLabel::Short => ((te - pe) / te) * 100.0,
                };
                raw.is_finite().then_some(raw)
            }
            _ => None,
        };

        let opp = opposite(side);
        let has_personal_opp = personal_symbols_sides.contains(&(sym.clone(), opp));
        let has_trader_opp = trader_symbols_sides.contains(&(sym.clone(), opp));

        let (status, summary) = match (has_trader, has_personal) {
            (true, true) => {
                if trader_margin <= MIN_EFFECTIVE_MARGIN_USDT
                    || personal_margin <= MIN_EFFECTIVE_MARGIN_USDT
                    || t_leg.notional_usdt <= 1e-8
                    || p_leg.notional_usdt <= 1e-8
                {
                    (
                        DeviationStatus::MarginUnavailable,
                        if trader_margin <= MIN_EFFECTIVE_MARGIN_USDT {
                            "带单员保证金余额不足或已穿仓，无法核对等比目标占比".to_string()
                        } else if personal_margin <= MIN_EFFECTIVE_MARGIN_USDT {
                            "我方保证金余额不足或已穿仓，无法核对等比目标占比".to_string()
                        } else if t_leg.notional_usdt <= 1e-8 {
                            "带单员持仓缺少有效标记/开仓价，无法核对等比目标占比".to_string()
                        } else {
                            "我方持仓缺少有效标记/开仓价，无法核对等比目标占比".to_string()
                        },
                    )
                } else {
                    let rel_diff = if target_weight_pct > 1e-6 {
                        weight_diff_pct.abs() / target_weight_pct
                    } else {
                        1.0
                    };
                    if weight_diff_pct.abs() <= 0.5 || (rel_diff.is_finite() && rel_diff <= 0.15) {
                        (
                            DeviationStatus::Matched,
                            "仓位占比与带单员等比目标基本对齐".to_string(),
                        )
                    } else if weight_diff_pct < 0.0 {
                        (
                            DeviationStatus::UnderAllocated,
                            format!(
                                "当前占比偏低 ({:.1}% vs 目标 {:.1}%)，存在少跟或提前减仓偏差",
                                personal_weight_pct, target_weight_pct
                            ),
                        )
                    } else {
                        (
                            DeviationStatus::OverAllocated,
                            format!(
                                "当前占比偏高 ({:.1}% vs 目标 {:.1}%)，注意超配放大回撤风险",
                                personal_weight_pct, target_weight_pct
                            ),
                        )
                    }
                }
            }
            (true, false) => {
                if has_personal_opp {
                    (
                        DeviationStatus::MissingCopy,
                        "带单员持有该方向但我方未跟，且我方持有反向仓位".to_string(),
                    )
                } else {
                    (
                        DeviationStatus::MissingCopy,
                        "带单员持有该仓位，我方当前未持有（漏跟缺口）".to_string(),
                    )
                }
            }
            (false, true) => {
                if has_trader_opp {
                    (
                        DeviationStatus::DirectionConflict,
                        "与带单员当前方向相反，请立即核对是否漏平或手动逆向开单".to_string(),
                    )
                } else {
                    (
                        DeviationStatus::ExtraPersonal,
                        "带单员未持有或已清仓，我方仍保留仓位（防漏平提醒）".to_string(),
                    )
                }
            }
            (false, false) => continue,
        };

        rows.push(PositionDeviationRow {
            symbol: sym,
            side,
            status,
            trader_qty: t_leg.qty,
            trader_notional_usdt: t_leg.notional_usdt,
            trader_weight_pct,
            trader_entry_price: trader_entry,
            personal_qty: p_leg.qty,
            personal_notional_usdt: p_leg.notional_usdt,
            personal_weight_pct,
            personal_entry_price: personal_entry,
            weight_diff_pct,
            entry_slippage_pct,
            summary,
            personal_isolated: has_personal.then_some(p_leg.isolated),
            personal_liquidation_price: if has_personal {
                p_leg.liquidation_price
            } else {
                None
            },
        });
    }

    rows.sort_by(|a, b| {
        status_rank(a.status)
            .cmp(&status_rank(b.status))
            .then_with(|| {
                let na = a.trader_notional_usdt.max(a.personal_notional_usdt);
                let nb = b.trader_notional_usdt.max(b.personal_notional_usdt);
                nb.partial_cmp(&na).unwrap_or(std::cmp::Ordering::Equal)
            })
            .then_with(|| a.symbol.cmp(&b.symbol))
    });

    let matched_count = rows
        .iter()
        .filter(|r| r.status == DeviationStatus::Matched)
        .count();
    let warning_count = rows
        .iter()
        .filter(|r| !matches!(r.status, DeviationStatus::Matched | DeviationStatus::MarginUnavailable))
        .count();

    Ok(PositionComparisonReport {
        trader_portfolio_id: trader.portfolio_id.to_string(),
        trader_nickname: trader.nickname.to_string(),
        copy_ratio: ratio,
        personal_margin_balance_usdt: personal.margin_balance_usdt,
        trader_margin_balance_usdt: trader.margin_balance_usdt,
        personal_effective_leverage: personal.effective_leverage,
        trader_effective_leverage: trader.effective_leverage,
        matched_count,
        warning_count,
        rows,
        computed_at_ms,
        data_warning: personal.data_warning.clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_compare_personal_vs_trader_detects_matched_under_missing_and_conflict() {
        let personal = PersonalAccountSnapshot {
            wallet_balance_usdt: 10_000.0,
            margin_balance_usdt: 10_000.0,
            available_balance_usdt: 7_500.0,
            unrealized_pnl_usdt: 120.0,
            total_notional_usdt: 37_000.0,
            effective_leverage: Some(3.7),
            positions: vec![
                // BTCUSDT Long: 10,000 / 10,000 = 100% weight -> matches trader 100% * 1.0
                PersonalPosition {
                    symbol: "BTCUSDT".into(),
                    side: PositionSideLabel::Long,
                    qty: 0.1,
                    entry_price: 96_500.0,
                    mark_price: 100_000.0,
                    notional_usdt: 10_000.0,
                    unrealized_pnl: 350.0,
                    leverage: 20,
                    liquidation_price: Some(91_000.0),
                    isolated: false,
                },
                // ETHUSDT Long: 10,000 / 10,000 = 100% vs trader 200% * 1.0 -> UnderAllocated
                PersonalPosition {
                    symbol: "ETHUSDT".into(),
                    side: PositionSideLabel::Long,
                    qty: 2.5,
                    entry_price: 4_000.0,
                    mark_price: 4_000.0,
                    notional_usdt: 10_000.0,
                    unrealized_pnl: 0.0,
                    leverage: 20,
                    liquidation_price: None,
                    isolated: false,
                },
                // DOGEUSDT Long: trader is Short -> DirectionConflict
                PersonalPosition {
                    symbol: "DOGEUSDT".into(),
                    side: PositionSideLabel::Long,
                    qty: 50_000.0,
                    entry_price: 0.34,
                    mark_price: 0.34,
                    notional_usdt: 17_000.0,
                    unrealized_pnl: 0.0,
                    leverage: 10,
                    liquidation_price: None,
                    isolated: false,
                },
            ],
            fetched_at_ms: 1_796_500_000_000,
            data_warning: None,
        };

        let trader_positions = vec![
            TraderPosition {
                symbol: "BTCUSDT".into(),
                side: PositionSideLabel::Long,
                qty: 1.0,
                entry_price: 95_000.0,
                mark_price: 100_000.0,
                unrealized_pnl: 5_000.0,
                roe_pct: 50.0,
                leverage: Some(20),
                leverage_inferred: false,
                is_hidden_penetrated: false,
            },
            TraderPosition {
                symbol: "ETHUSDT".into(),
                side: PositionSideLabel::Long,
                qty: 50.0,
                entry_price: 3_900.0,
                mark_price: 4_000.0,
                unrealized_pnl: 5_000.0,
                roe_pct: 25.0,
                leverage: Some(20),
                leverage_inferred: false,
                is_hidden_penetrated: true,
            },
            TraderPosition {
                symbol: "SOLUSDT".into(),
                side: PositionSideLabel::Long,
                qty: 250.0,
                entry_price: 200.0,
                mark_price: 200.0,
                unrealized_pnl: 0.0,
                roe_pct: 0.0,
                leverage: Some(10),
                leverage_inferred: true,
                is_hidden_penetrated: true,
            },
            TraderPosition {
                symbol: "DOGEUSDT".into(),
                side: PositionSideLabel::Short,
                qty: 200_000.0,
                entry_price: 0.35,
                mark_price: 0.34,
                unrealized_pnl: 2_000.0,
                roe_pct: 20.0,
                leverage: Some(10),
                leverage_inferred: false,
                is_hidden_penetrated: false,
            },
        ];

        let report = compare_personal_vs_trader(
            &personal,
            &TraderComparisonInput {
                portfolio_id: "5108371059752839168",
                nickname: "鎏渊",
                margin_balance_usdt: 100_000.0,
                effective_leverage: Some(4.18),
                positions: &trader_positions,
            },
            1.0,
            1_796_500_001_000,
        )
        .expect("valid comparison");

        assert_eq!(report.matched_count, 1);
        assert_eq!(report.warning_count, 4);
        assert_eq!(report.rows.len(), 5);

        // First row must be DirectionConflict (highest priority)
        assert_eq!(report.rows[0].symbol, "DOGEUSDT");
        assert_eq!(report.rows[0].side, PositionSideLabel::Long);
        assert_eq!(report.rows[0].status, DeviationStatus::DirectionConflict);

        let btc = report
            .rows
            .iter()
            .find(|r| r.symbol == "BTCUSDT")
            .expect("BTC row");
        assert_eq!(btc.status, DeviationStatus::Matched);
        assert_eq!(btc.personal_isolated, Some(false));
        assert_eq!(btc.personal_liquidation_price, Some(91_000.0));
        assert!((btc.weight_diff_pct - 0.0).abs() < 1e-6);
        let slip = btc.entry_slippage_pct.expect("slippage");
        assert!((slip - ((96_500.0 - 95_000.0) / 95_000.0 * 100.0)).abs() < 1e-4);

        let eth = report
            .rows
            .iter()
            .find(|r| r.symbol == "ETHUSDT")
            .expect("ETH row");
        assert_eq!(eth.status, DeviationStatus::UnderAllocated);
        assert!((eth.weight_diff_pct - (-100.0)).abs() < 1e-6);

        let sol = report
            .rows
            .iter()
            .find(|r| r.symbol == "SOLUSDT")
            .expect("SOL row");
        assert_eq!(sol.status, DeviationStatus::MissingCopy);
        assert_eq!(sol.personal_isolated, None);
        assert_eq!(sol.personal_liquidation_price, None);
    }

    #[test]
    fn test_comparison_precision_short_slippage_sign_and_zero_trader_margin_guards() {
        // #290: AggLeg::add with 0 / NaN entry price must not dilute avg_entry denominator
        let mut leg = AggLeg::default();
        leg.add(2.0, 100.0, 200.0);
        leg.add(2.0, 0.0, 0.0);
        leg.add(1.0, f64::NAN, 100.0);
        assert!((leg.avg_entry().expect("avg") - 100.0).abs() < 1e-9);

        // #290: Short slippage is negative when personal sells higher (better) and positive when selling lower (worse);
        // zero trader_margin_balance_usdt must never classify as Matched.
        let personal = PersonalAccountSnapshot {
            wallet_balance_usdt: 1_000.0,
            margin_balance_usdt: 1_000.0,
            available_balance_usdt: 800.0,
            unrealized_pnl_usdt: 0.0,
            total_notional_usdt: 200.0,
            effective_leverage: Some(0.2),
            positions: vec![PersonalPosition {
                symbol: "ETHUSDT".into(),
                side: PositionSideLabel::Short,
                qty: 2.0,
                entry_price: 98.0,
                mark_price: 98.0,
                notional_usdt: 196.0,
                unrealized_pnl: 0.0,
                leverage: 10,
                liquidation_price: None,
                isolated: false,
            }],
            fetched_at_ms: 1_000,
            data_warning: None,
        };
        let trader_pos = vec![TraderPosition {
            symbol: "ETHUSDT".into(),
            side: PositionSideLabel::Short,
            qty: 20.0,
            entry_price: 100.0,
            mark_price: 102.0,
            unrealized_pnl: -40.0,
            roe_pct: -20.0,
            leverage: Some(10),
            leverage_inferred: false,
            is_hidden_penetrated: false,
        }];

        let report_short = compare_personal_vs_trader(
            &personal,
            &TraderComparisonInput {
                portfolio_id: "p1",
                nickname: "n1",
                margin_balance_usdt: 10_000.0,
                effective_leverage: Some(0.2),
                positions: &trader_pos,
            },
            1.0,
            2_000,
        )
        .expect("valid short comparison");
        assert!(report_short.copy_ratio.is_finite());
        let short_row = &report_short.rows[0];
        let slip = short_row.entry_slippage_pct.expect("short slippage");
        assert!(
            (slip - 2.0).abs() < 1e-6,
            "Short selling at 98 vs trader 100 is worse fill (+2.0% slippage), got {slip}"
        );

        // Zero trader margin balance must NOT report Matched or OverAllocated
        let report_zero_margin = compare_personal_vs_trader(
            &personal,
            &TraderComparisonInput {
                portfolio_id: "p1",
                nickname: "n1",
                margin_balance_usdt: 0.0,
                effective_leverage: None,
                positions: &trader_pos,
            },
            1.0,
            3_000,
        )
        .expect("zero trader margin yields MarginUnavailable");
        assert_ne!(report_zero_margin.rows[0].status, DeviationStatus::Matched);
        assert_ne!(
            report_zero_margin.rows[0].status,
            DeviationStatus::OverAllocated,
            "zero trader margin must not be misclassified as OverAllocated"
        );
        assert_eq!(
            report_zero_margin.warning_count, 0,
            "zero trader margin unverifiable row must not inflate warning_count"
        );

        // #478: ultra-micro margin (0 < margin <= MIN_EFFECTIVE_MARGIN_USDT = 0.01) must align with personal_api.rs
        let micro_personal = PersonalAccountSnapshot {
            margin_balance_usdt: 0.005,
            effective_leverage: None,
            ..personal
        };
        let report_micro_margin = compare_personal_vs_trader(
            &micro_personal,
            &TraderComparisonInput {
                portfolio_id: "p1",
                nickname: "n1",
                margin_balance_usdt: 10_000.0,
                effective_leverage: Some(0.2),
                positions: &trader_pos,
            },
            1.0,
            3_001,
        )
        .expect("micro personal margin yields MarginUnavailable");
        assert_eq!(
            report_micro_margin.rows[0].status,
            DeviationStatus::MarginUnavailable,
            "0.005 USDT personal margin must yield MarginUnavailable, not OverAllocated"
        );
    }

    #[test]
    fn test_issue_427_compare_personal_zero_price_and_small_weight_tolerance() {
        let personal = PersonalAccountSnapshot {
            wallet_balance_usdt: 10_000.0,
            margin_balance_usdt: 10_000.0,
            available_balance_usdt: 9_000.0,
            unrealized_pnl_usdt: 0.0,
            total_notional_usdt: 750.0,
            effective_leverage: Some(0.075),
            positions: vec![
                // 5.0% weight vs trader 2.0% (+150% over-allocation!)
                PersonalPosition {
                    symbol: "BTCUSDT".into(),
                    side: PositionSideLabel::Long,
                    qty: 0.005,
                    entry_price: 100_000.0,
                    mark_price: 100_000.0,
                    notional_usdt: 500.0,
                    unrealized_pnl: 0.0,
                    leverage: 10,
                    liquidation_price: None,
                    isolated: false,
                },
                // 0.5% weight vs trader 3.5% (-85.7% under-allocation!)
                PersonalPosition {
                    symbol: "ETHUSDT".into(),
                    side: PositionSideLabel::Long,
                    qty: 0.025,
                    entry_price: 2_000.0,
                    mark_price: 2_000.0,
                    notional_usdt: 50.0,
                    unrealized_pnl: 0.0,
                    leverage: 10,
                    liquidation_price: None,
                    isolated: false,
                },
                // 2.0% weight vs zero-price trader position
                PersonalPosition {
                    symbol: "SOLUSDT".into(),
                    side: PositionSideLabel::Long,
                    qty: 1.0,
                    entry_price: 200.0,
                    mark_price: 200.0,
                    notional_usdt: 200.0,
                    unrealized_pnl: 0.0,
                    leverage: 10,
                    liquidation_price: None,
                    isolated: false,
                },
            ],
            fetched_at_ms: 1_000,
            data_warning: None,
        };

        let trader_pos = vec![
            TraderPosition {
                symbol: "BTCUSDT".into(),
                side: PositionSideLabel::Long,
                qty: 0.02,
                entry_price: 100_000.0,
                mark_price: 100_000.0,
                unrealized_pnl: 0.0,
                roe_pct: 0.0,
                leverage: Some(10),
                leverage_inferred: false,
                is_hidden_penetrated: false,
            },
            TraderPosition {
                symbol: "ETHUSDT".into(),
                side: PositionSideLabel::Long,
                qty: 1.75,
                entry_price: 2_000.0,
                mark_price: 2_000.0,
                unrealized_pnl: 0.0,
                roe_pct: 0.0,
                leverage: Some(10),
                leverage_inferred: false,
                is_hidden_penetrated: false,
            },
            // Anomalous zero-price position (mark_price == 0, entry_price == 0)
            TraderPosition {
                symbol: "SOLUSDT".into(),
                side: PositionSideLabel::Long,
                qty: 50.0,
                entry_price: 0.0,
                mark_price: 0.0,
                unrealized_pnl: 0.0,
                roe_pct: 0.0,
                leverage: Some(10),
                leverage_inferred: false,
                is_hidden_penetrated: false,
            },
        ];

        let report = compare_personal_vs_trader(
            &personal,
            &TraderComparisonInput {
                portfolio_id: "p1",
                nickname: "n1",
                margin_balance_usdt: 100_000.0,
                effective_leverage: Some(0.055),
                positions: &trader_pos,
            },
            1.0,
            2_000,
        )
        .expect("zero-price comparison");

        let btc = report.rows.iter().find(|r| r.symbol == "BTCUSDT").unwrap();
        assert_eq!(btc.status, DeviationStatus::OverAllocated, "2% vs 5% (+150%) must not be Matched");

        let eth = report.rows.iter().find(|r| r.symbol == "ETHUSDT").unwrap();
        assert_eq!(eth.status, DeviationStatus::UnderAllocated, "3.5% vs 0.5% (-85.7%) must not be Matched");

        let sol = report.rows.iter().find(|r| r.symbol == "SOLUSDT").unwrap();
        assert_ne!(sol.status, DeviationStatus::Matched, "zero-price trader position must not be Matched");
        assert!(sol.summary.contains("有效") || sol.summary.contains("缺"));
    }

    #[test]
    fn position_deviation_row_ts_optional_fields_omit_none_on_serialize() {
        let row = PositionDeviationRow {
            symbol: "BTCUSDT".into(),
            side: PositionSideLabel::Long,
            status: DeviationStatus::Matched,
            trader_qty: 1.0,
            trader_notional_usdt: 90_000.0,
            trader_weight_pct: 50.0,
            trader_entry_price: Some(90_000.0),
            personal_qty: 1.0,
            personal_notional_usdt: 90_000.0,
            personal_weight_pct: 50.0,
            personal_entry_price: Some(90_000.0),
            weight_diff_pct: 0.0,
            entry_slippage_pct: Some(0.0),
            summary: "ok".into(),
            personal_isolated: None,
            personal_liquidation_price: None,
        };
        let v = serde_json::to_value(&row).expect("serialize PositionDeviationRow");
        let obj = v.as_object().expect("json object");
        assert!(!obj.contains_key("personal_isolated"));
        assert!(!obj.contains_key("personal_liquidation_price"));
    }

    #[test]
    fn test_issue_532_agg_leg_overflow_stays_finite() {
        let mut leg = AggLeg::default();
        leg.add(1e308, 1.0, 1e308);
        leg.add(1e308, 1.0, 1e308);
        assert!(leg.qty.is_finite());
        assert!(leg.notional_usdt.is_finite());
    }

    #[test]
    fn test_issue_575_data_warning_propagates_and_omits_none() {
        let snap_clean = PersonalAccountSnapshot {
            wallet_balance_usdt: 1_000.0,
            margin_balance_usdt: 1_000.0,
            available_balance_usdt: 900.0,
            unrealized_pnl_usdt: 0.0,
            total_notional_usdt: 0.0,
            effective_leverage: Some(0.0),
            positions: vec![],
            fetched_at_ms: 1_000,
            data_warning: None,
        };
        let v_clean = serde_json::to_value(&snap_clean).expect("serialize clean snap");
        assert!(!v_clean.as_object().unwrap().contains_key("data_warning"));

        let snap_degraded = PersonalAccountSnapshot {
            data_warning: Some("positionRisk degraded".into()),
            ..snap_clean
        };
        let report = compare_personal_vs_trader(
            &snap_degraded,
            &TraderComparisonInput {
                portfolio_id: "p1",
                nickname: "n1",
                margin_balance_usdt: 1_000.0,
                effective_leverage: Some(0.0),
                positions: &[],
            },
            1.0,
            2_000,
        )
        .expect("degraded snap comparison");
        assert_eq!(report.data_warning.as_deref(), Some("positionRisk degraded"));
    }

    #[test]
    fn test_issue_555_coin_m_notional_and_copy_ratio_contract() {
        let personal = PersonalAccountSnapshot {
            wallet_balance_usdt: 1_000.0,
            margin_balance_usdt: 1_000.0,
            available_balance_usdt: 900.0,
            unrealized_pnl_usdt: 0.0,
            total_notional_usdt: 1_000.0,
            effective_leverage: Some(1.0),
            positions: vec![PersonalPosition {
                symbol: "BTCUSD_PERP".into(),
                side: PositionSideLabel::Long,
                qty: 10.0,
                entry_price: 96_000.0,
                mark_price: 96_000.0,
                notional_usdt: 0.0,
                unrealized_pnl: 0.0,
                leverage: 10,
                liquidation_price: None,
                isolated: false,
            }],
            fetched_at_ms: 1_000,
            data_warning: None,
        };
        let trader_pos = vec![TraderPosition {
            symbol: "BTCUSD_PERP".into(),
            side: PositionSideLabel::Long,
            qty: 10.0,
            entry_price: 96_000.0,
            mark_price: 96_000.0,
            unrealized_pnl: 0.0,
            roe_pct: 0.0,
            leverage: Some(10),
            leverage_inferred: false,
            is_hidden_penetrated: false,
        }];
        let trader_input = TraderComparisonInput {
            portfolio_id: "p1",
            nickname: "n1",
            margin_balance_usdt: 1_000.0,
            effective_leverage: Some(1.0),
            positions: &trader_pos,
        };
        let report = compare_personal_vs_trader(&personal, &trader_input, 1.0, 2_000)
            .expect("COIN-M comparison");
        assert!(
            (report.rows[0].trader_notional_usdt - 1_000.0).abs() < 1e-6,
            "COIN-M trader notional must be 1000.0, got {}",
            report.rows[0].trader_notional_usdt
        );
        assert!(
            (report.rows[0].personal_notional_usdt - 1_000.0).abs() < 1e-6,
            "COIN-M personal notional fallback must be 1000.0, got {}",
            report.rows[0].personal_notional_usdt
        );

        for bad_ratio in [0.0, -0.5, f64::NAN, f64::INFINITY, f64::NEG_INFINITY, 100.1] {
            let err = compare_personal_vs_trader(&personal, &trader_input, bad_ratio, 2_000)
                .expect_err("invalid copy_ratio must be rejected explicitly");
            assert!(err.contains("跟单比例"), "unexpected error: {err}");
        }
    }
}

use crate::{AlertCategory, AlertEvent, AlertSeverity};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum WatchTier {
    #[default]
    VipSubSecond,
    StandardSilent,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PortfolioStatus {
    #[default]
    Active,
    Closed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum PositionSideLabel {
    Long,
    Short,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RawOrderFill {
    pub symbol: String,
    pub side: String,
    pub position_side: String,
    pub executed_qty: f64,
    pub avg_price: f64,
    pub total_pnl: f64,
    #[ts(type = "number")]
    pub order_time_ms: i64,
    #[ts(type = "number")]
    pub order_update_time_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct RawPositionHistory {
    pub symbol: String,
    pub side: String,
    pub status: String,
    #[ts(type = "number")]
    pub opened_ms: i64,
    #[ts(type = "number | null")]
    pub closed_ms: Option<i64>,
    pub avg_cost: f64,
    pub avg_close_price: f64,
    pub closing_pnl: f64,
    pub max_open_interest: f64,
    pub closed_volume: f64,
    pub leverage: Option<u32>,
    #[ts(type = "number")]
    pub update_time_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TraderPosition {
    pub symbol: String,
    pub side: PositionSideLabel,
    pub qty: f64,
    pub entry_price: f64,
    pub mark_price: f64,
    pub unrealized_pnl: f64,
    pub roe_pct: f64,
    pub leverage: Option<u32>,
    pub leverage_inferred: bool,
    pub is_hidden_penetrated: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct ThreeTierLeverage {
    pub static_wallet_usdt: f64,
    pub dynamic_equity_usdt: f64,
    pub total_notional_usdt: f64,
    pub total_unrealized_pnl_usdt: f64,
    pub nominal_leverage: Option<f64>,
    pub effective_leverage: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum TimelineActionKind {
    OpenEntry,
    AddPosition,
    ReduceTakeProfit,
    ReduceStopLoss,
    FullClose,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TimelineNode {
    pub id: String,
    pub symbol: String,
    pub side: PositionSideLabel,
    pub action: TimelineActionKind,
    #[ts(type = "number")]
    pub start_time_ms: i64,
    #[ts(type = "number")]
    pub end_time_ms: i64,
    #[ts(type = "number")]
    pub fill_count: usize,
    pub total_qty: f64,
    pub avg_price: f64,
    pub realized_pnl: f64,
    pub qty_before: f64,
    pub qty_after: f64,
    pub avg_cost_after: f64,
}

fn parse_history_side(raw: &str) -> Option<PositionSideLabel> {
    if raw.eq_ignore_ascii_case("long") {
        Some(PositionSideLabel::Long)
    } else if raw.eq_ignore_ascii_case("short") {
        Some(PositionSideLabel::Short)
    } else {
        None
    }
}

#[derive(Debug, Clone, Copy)]
struct RunningLeg {
    qty: f64,
    avg_cost: f64,
}

fn resolve_fill_leg_and_is_open(
    fill: &RawOrderFill,
    long_qty: f64,
    short_qty: f64,
) -> Option<(PositionSideLabel, bool)> {
    let side_up = fill.side.trim().to_ascii_uppercase();
    let pside_up = fill.position_side.trim().to_ascii_uppercase();

    match (pside_up.as_str(), side_up.as_str()) {
        ("LONG", "BUY") => Some((PositionSideLabel::Long, true)),
        ("LONG", "SELL") => Some((PositionSideLabel::Long, false)),
        ("SHORT", "SELL") => Some((PositionSideLabel::Short, true)),
        ("SHORT", "BUY") => Some((PositionSideLabel::Short, false)),
        (_, "BUY") => {
            if short_qty > 1e-8 || fill.total_pnl.abs() > 1e-8 {
                Some((PositionSideLabel::Short, false))
            } else {
                Some((PositionSideLabel::Long, true))
            }
        }
        (_, "SELL") => {
            if long_qty > 1e-8 || fill.total_pnl.abs() > 1e-8 {
                Some((PositionSideLabel::Long, false))
            } else {
                Some((PositionSideLabel::Short, true))
            }
        }
        _ => None,
    }
}

pub fn reconstruct_hidden_positions(
    orders: &[RawOrderFill],
    pos_history: &[RawPositionHistory],
    mark_prices: &HashMap<String, f64>,
) -> Vec<TraderPosition> {
    let mut last_all_closed: HashMap<(String, PositionSideLabel), i64> = HashMap::new();
    let mut active_partial: HashMap<(String, PositionSideLabel), &RawPositionHistory> =
        HashMap::new();
    let mut inferred_lev_by_leg: HashMap<(String, PositionSideLabel), (i64, u32)> = HashMap::new();
    let mut inferred_lev_by_sym: HashMap<String, (i64, u32)> = HashMap::new();

    for ph in pos_history {
        let Some(side) = parse_history_side(&ph.side) else {
            continue;
        };
        let sym = ph.symbol.trim().to_string();
        let ts = ph.closed_ms.unwrap_or(ph.update_time_ms);

        if let Some(lev) = ph.leverage.filter(|&l| l > 0) {
            let entry = inferred_lev_by_leg
                .entry((sym.clone(), side))
                .or_insert((i64::MIN, lev));
            if ts >= entry.0 {
                *entry = (ts, lev);
            }
            let sym_entry = inferred_lev_by_sym
                .entry(sym.clone())
                .or_insert((i64::MIN, lev));
            if ts >= sym_entry.0 {
                *sym_entry = (ts, lev);
            }
        }

        if ph.status.eq_ignore_ascii_case("All Closed") {
            let anchor = last_all_closed.entry((sym, side)).or_insert(i64::MIN);
            if ts > *anchor {
                *anchor = ts;
            }
        } else if ph.closed_ms.is_none() {
            let slot = active_partial.entry((sym, side));
            match slot {
                std::collections::hash_map::Entry::Vacant(v) => {
                    v.insert(ph);
                }
                std::collections::hash_map::Entry::Occupied(mut o) => {
                    if ph.update_time_ms >= o.get().update_time_ms {
                        o.insert(ph);
                    }
                }
            }
        }
    }

    let mut sorted: Vec<&RawOrderFill> = orders
        .iter()
        .filter(|o| o.executed_qty > 0.0 && o.avg_price > 0.0)
        .collect();
    sorted.sort_by_key(|o| (o.order_update_time_ms, o.order_time_ms));

    let mut legs: HashMap<(String, PositionSideLabel), RunningLeg> = HashMap::new();

    for fill in sorted {
        let sym = fill.symbol.trim().to_string();
        let l_qty = legs
            .get(&(sym.clone(), PositionSideLabel::Long))
            .map(|l| l.qty)
            .unwrap_or(0.0);
        let s_qty = legs
            .get(&(sym.clone(), PositionSideLabel::Short))
            .map(|l| l.qty)
            .unwrap_or(0.0);

        let Some((leg_side, is_open)) = resolve_fill_leg_and_is_open(fill, l_qty, s_qty) else {
            continue;
        };

        if let Some(&closed_ts) = last_all_closed.get(&(sym.clone(), leg_side)) {
            if fill.order_update_time_ms <= closed_ts {
                continue;
            }
        }

        let leg = legs.entry((sym, leg_side)).or_insert(RunningLeg {
            qty: 0.0,
            avg_cost: 0.0,
        });

        if is_open {
            let new_qty = leg.qty + fill.executed_qty;
            leg.avg_cost = if new_qty > 1e-12 {
                (leg.qty * leg.avg_cost + fill.executed_qty * fill.avg_price) / new_qty
            } else {
                fill.avg_price
            };
            leg.qty = new_qty;
        } else {
            leg.qty = (leg.qty - fill.executed_qty).max(0.0);
            if leg.qty <= 1e-8 {
                leg.qty = 0.0;
                leg.avg_cost = 0.0;
            }
        }
    }

    let mut out: Vec<TraderPosition> = legs
        .into_iter()
        .filter(|(_, leg)| leg.qty > 1e-8 && leg.avg_cost > 0.0)
        .map(|((symbol, side), leg)| {
            let entry_price = active_partial
                .get(&(symbol.clone(), side))
                .map(|ph| ph.avg_cost)
                .filter(|&c| c > 0.0)
                .unwrap_or(leg.avg_cost);

            let mark_price = mark_prices
                .get(&symbol)
                .copied()
                .filter(|&m| m > 0.0)
                .unwrap_or(entry_price);

            let unrealized_pnl = match side {
                PositionSideLabel::Long => leg.qty * (mark_price - entry_price),
                PositionSideLabel::Short => leg.qty * (entry_price - mark_price),
            };

            let leverage = inferred_lev_by_leg
                .get(&(symbol.clone(), side))
                .map(|x| x.1)
                .or_else(|| inferred_lev_by_sym.get(&symbol).map(|x| x.1));

            let eff_lev = leverage.unwrap_or(10).max(1) as f64;
            let init_margin = (leg.qty * entry_price) / eff_lev;
            let roe_pct = if init_margin > 1e-8 {
                unrealized_pnl / init_margin * 100.0
            } else {
                0.0
            };

            TraderPosition {
                symbol,
                side,
                qty: leg.qty,
                entry_price,
                mark_price,
                unrealized_pnl,
                roe_pct,
                leverage,
                leverage_inferred: true,
                is_hidden_penetrated: true,
            }
        })
        .collect();

    out.sort_by(|a, b| {
        let na = (a.qty * a.mark_price).abs();
        let nb = (b.qty * b.mark_price).abs();
        nb.partial_cmp(&na).unwrap_or(std::cmp::Ordering::Equal)
    });
    out
}

pub fn compute_three_tier_leverage(
    margin_balance_usdt: f64,
    positions: &[TraderPosition],
) -> ThreeTierLeverage {
    let total_notional_usdt: f64 = positions
        .iter()
        .map(|p| (p.qty * p.mark_price).abs())
        .sum();
    let total_unrealized_pnl_usdt: f64 = positions.iter().map(|p| p.unrealized_pnl).sum();

    // Empirically verified on Binance Copy-Trading: `detail.marginBalance` ALREADY includes `unrealizedProfit`.
    let dynamic_equity_usdt = margin_balance_usdt.max(0.0);
    let static_wallet_raw = margin_balance_usdt - total_unrealized_pnl_usdt;

    let effective_leverage = if dynamic_equity_usdt > 1.0 {
        Some(total_notional_usdt / dynamic_equity_usdt)
    } else {
        None
    };

    let nominal_leverage = if static_wallet_raw > 1.0 {
        Some(total_notional_usdt / static_wallet_raw)
    } else {
        None
    };

    ThreeTierLeverage {
        static_wallet_usdt: static_wallet_raw.max(0.0),
        dynamic_equity_usdt,
        total_notional_usdt,
        total_unrealized_pnl_usdt,
        nominal_leverage,
        effective_leverage,
    }
}

fn is_entry_kind(kind: TimelineActionKind) -> bool {
    matches!(
        kind,
        TimelineActionKind::OpenEntry | TimelineActionKind::AddPosition
    )
}

pub fn build_operation_timeline(orders: &[RawOrderFill], merge_window_ms: i64) -> Vec<TimelineNode> {
    let mut sorted: Vec<&RawOrderFill> = orders
        .iter()
        .filter(|o| o.executed_qty > 0.0 && o.avg_price > 0.0)
        .collect();
    sorted.sort_by_key(|o| (o.order_update_time_ms, o.order_time_ms));

    let mut legs: HashMap<(String, PositionSideLabel), RunningLeg> = HashMap::new();
    let mut nodes: Vec<TimelineNode> = Vec::new();

    for (idx, fill) in sorted.into_iter().enumerate() {
        let sym = fill.symbol.trim().to_string();
        let l_qty = legs
            .get(&(sym.clone(), PositionSideLabel::Long))
            .map(|l| l.qty)
            .unwrap_or(0.0);
        let s_qty = legs
            .get(&(sym.clone(), PositionSideLabel::Short))
            .map(|l| l.qty)
            .unwrap_or(0.0);

        let Some((side, is_open)) = resolve_fill_leg_and_is_open(fill, l_qty, s_qty) else {
            continue;
        };

        let leg = legs.entry((sym.clone(), side)).or_insert(RunningLeg {
            qty: 0.0,
            avg_cost: 0.0,
        });

        let qty_before = leg.qty;
        let step_action = if is_open {
            let new_qty = leg.qty + fill.executed_qty;
            leg.avg_cost = if new_qty > 1e-12 {
                (leg.qty * leg.avg_cost + fill.executed_qty * fill.avg_price) / new_qty
            } else {
                fill.avg_price
            };
            leg.qty = new_qty;
            if qty_before <= 1e-8 {
                TimelineActionKind::OpenEntry
            } else {
                TimelineActionKind::AddPosition
            }
        } else {
            leg.qty = (leg.qty - fill.executed_qty).max(0.0);
            if leg.qty <= 1e-8 {
                leg.qty = 0.0;
                leg.avg_cost = 0.0;
                TimelineActionKind::FullClose
            } else if fill.total_pnl >= 0.0 {
                TimelineActionKind::ReduceTakeProfit
            } else {
                TimelineActionKind::ReduceStopLoss
            }
        };

        let qty_after = leg.qty;
        let avg_cost_after = leg.avg_cost;
        let ts = fill.order_update_time_ms;

        let can_merge = nodes.last().is_some_and(|prev| {
            prev.symbol == sym
                && prev.side == side
                && is_entry_kind(prev.action) == is_entry_kind(step_action)
                && (ts - prev.end_time_ms) <= merge_window_ms
        });

        if can_merge {
            let prev = nodes.last_mut().expect("checked last");
            let combined_qty = prev.total_qty + fill.executed_qty;
            prev.avg_price = if combined_qty > 1e-12 {
                (prev.total_qty * prev.avg_price + fill.executed_qty * fill.avg_price)
                    / combined_qty
            } else {
                fill.avg_price
            };
            prev.total_qty = combined_qty;
            prev.realized_pnl += fill.total_pnl;
            prev.fill_count += 1;
            prev.end_time_ms = ts;
            prev.qty_after = qty_after;
            prev.avg_cost_after = avg_cost_after;
            if !is_entry_kind(prev.action) {
                if qty_after <= 1e-8 {
                    prev.action = TimelineActionKind::FullClose;
                } else if prev.realized_pnl >= 0.0 {
                    prev.action = TimelineActionKind::ReduceTakeProfit;
                } else {
                    prev.action = TimelineActionKind::ReduceStopLoss;
                }
            }
        } else {
            nodes.push(TimelineNode {
                id: format!("tl-{sym}-{ts}-{idx}"),
                symbol: sym,
                side,
                action: step_action,
                start_time_ms: ts,
                end_time_ms: ts,
                fill_count: 1,
                total_qty: fill.executed_qty,
                avg_price: fill.avg_price,
                realized_pnl: fill.total_pnl,
                qty_before,
                qty_after,
                avg_cost_after,
            });
        }
    }

    nodes.reverse();
    nodes
}

pub fn diff_positions_for_alerts(
    portfolio_id: &str,
    nickname: &str,
    prev: &[TraderPosition],
    curr: &[TraderPosition],
    phone_urgent: bool,
    now_ms: i64,
) -> Vec<AlertEvent> {
    let mut prev_map: HashMap<(String, PositionSideLabel), &TraderPosition> = HashMap::new();
    for p in prev {
        prev_map.insert((p.symbol.clone(), p.side), p);
    }

    let mut curr_map: HashMap<(String, PositionSideLabel), &TraderPosition> = HashMap::new();
    for c in curr {
        curr_map.insert((c.symbol.clone(), c.side), c);
    }

    let severity = if phone_urgent {
        AlertSeverity::CriticalPhone
    } else {
        AlertSeverity::Important
    };

    let mut events = Vec::new();

    for (&(ref symbol, side), c_pos) in &curr_map {
        let side_cn = match side {
            PositionSideLabel::Long => "多",
            PositionSideLabel::Short => "空",
        };
        match prev_map.get(&(symbol.clone(), side)) {
            None => {
                events.push(AlertEvent {
                    id: format!("copy-{portfolio_id}-{symbol}-{side:?}-open-{now_ms}"),
                    category: AlertCategory::TraderAction,
                    severity,
                    cooldown_key: format!("trader:{portfolio_id}:{symbol}:{side:?}:entry"),
                    title: format!("[{nickname}] {symbol} 新开{side_cn} {:.4}", c_pos.qty),
                    summary: format!(
                        "开仓均价 {:.4} · 标记价 {:.4}",
                        c_pos.entry_price, c_pos.mark_price
                    ),
                    symbol: Some(symbol.clone()),
                    timestamp_ms: now_ms,
                });
            }
            Some(p_pos) => {
                let delta = c_pos.qty - p_pos.qty;
                if delta > p_pos.qty * 0.005 {
                    events.push(AlertEvent {
                        id: format!("copy-{portfolio_id}-{symbol}-{side:?}-add-{now_ms}"),
                        category: AlertCategory::TraderAction,
                        severity,
                        cooldown_key: format!("trader:{portfolio_id}:{symbol}:{side:?}:entry"),
                        title: format!("[{nickname}] {symbol} 加仓做{side_cn} +{delta:.4}"),
                        summary: format!(
                            "总持仓 {:.4} -> {:.4} · 最新均价 {:.4}",
                            p_pos.qty, c_pos.qty, c_pos.entry_price
                        ),
                        symbol: Some(symbol.clone()),
                        timestamp_ms: now_ms,
                    });
                } else if -delta > p_pos.qty * 0.005 {
                    let reduced = -delta;
                    events.push(AlertEvent {
                        id: format!("copy-{portfolio_id}-{symbol}-{side:?}-reduce-{now_ms}"),
                        category: AlertCategory::TraderAction,
                        severity,
                        cooldown_key: format!("trader:{portfolio_id}:{symbol}:{side:?}:exit"),
                        title: format!("[{nickname}] {symbol} 减仓{side_cn}单 -{reduced:.4}"),
                        summary: format!(
                            "剩余持仓 {:.4} · 当前浮盈亏 {:+.2} USDT",
                            c_pos.qty, c_pos.unrealized_pnl
                        ),
                        symbol: Some(symbol.clone()),
                        timestamp_ms: now_ms,
                    });
                }
            }
        }
    }

    for (&(ref symbol, side), p_pos) in &prev_map {
        if !curr_map.contains_key(&(symbol.clone(), side)) {
            let side_cn = match side {
                PositionSideLabel::Long => "多",
                PositionSideLabel::Short => "空",
            };
            events.push(AlertEvent {
                id: format!("copy-{portfolio_id}-{symbol}-{side:?}-close-{now_ms}"),
                category: AlertCategory::TraderAction,
                severity,
                cooldown_key: format!("trader:{portfolio_id}:{symbol}:{side:?}:exit"),
                title: format!("[{nickname}] {symbol} 清仓平{side_cn} {:.4}", p_pos.qty),
                summary: format!("原开仓均价 {:.4} 已全部平出", p_pos.entry_price),
                symbol: Some(symbol.clone()),
                timestamp_ms: now_ms,
            });
        }
    }

    events
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    #[test]
    fn test_three_tier_leverage_matches_live_verified_margin_balance_semantics() {
        let raw = include_str!("../../../../contracts/fixtures/copy_public_pos_sample.json");
        let parsed: serde_json::Value = serde_json::from_str(raw).expect("fixture json");
        let margin_balance = parsed["margin_balance_usdt"].as_f64().unwrap();
        let positions: Vec<TraderPosition> =
            serde_json::from_value(parsed["positions"].clone()).expect("positions");

        let lev = compute_three_tier_leverage(margin_balance, &positions);
        // margin_balance (533,120.38) IS dynamic equity; static_wallet = 533,120.38 - 471,429.99 = 61,690.39
        assert!((lev.dynamic_equity_usdt - 533_120.382376).abs() < 1e-3);
        assert!((lev.static_wallet_usdt - 61_690.390730).abs() < 1e-3);
        assert!((lev.total_notional_usdt - 1_527_355.976).abs() < 1.0);
        assert!((lev.effective_leverage.unwrap() - 2.8649).abs() < 1e-3);
        assert!((lev.nominal_leverage.unwrap() - 24.7584).abs() < 1e-2);

        // Edge case: when unrealized profit exceeds margin_balance (static_wallet <= 1.0), nominal_leverage is None (not negative!)
        let extreme_pos = vec![TraderPosition {
            unrealized_pnl: 600_000.0,
            ..positions[0].clone()
        }];
        let extreme_lev = compute_three_tier_leverage(margin_balance, &extreme_pos);
        assert!(extreme_lev.nominal_leverage.is_none());
        assert!(extreme_lev.effective_leverage.is_some());
    }

    #[test]
    fn test_hidden_replay_respects_all_closed_anchor_and_partially_closed_leverage() {
        let raw = include_str!("../../../../contracts/fixtures/copy_hidden_replay_sample.json");
        let parsed: serde_json::Value = serde_json::from_str(raw).expect("fixture json");
        let orders: Vec<RawOrderFill> =
            serde_json::from_value(parsed["orders"].clone()).expect("orders");
        let pos_history: Vec<RawPositionHistory> =
            serde_json::from_value(parsed["pos_history"].clone()).expect("pos_history");

        let mut marks = HashMap::new();
        marks.insert("ETHUSDT".to_string(), 1500.0);
        marks.insert("SKHYNIXUSDT".to_string(), 770.0);

        let open_positions = reconstruct_hidden_positions(&orders, &pos_history, &marks);
        // SKHYNIXUSDT had an "All Closed" anchor at 1795591572867 >= order fill, so it MUST NOT appear!
        assert_eq!(open_positions.len(), 1);
        let eth = &open_positions[0];
        assert_eq!(eth.symbol, "ETHUSDT");
        assert_eq!(eth.side, PositionSideLabel::Short);
        assert!((eth.qty - 650.0).abs() < 1e-6);
        assert!((eth.entry_price - 1875.148148).abs() < 1e-3);
        assert_eq!(eth.leverage, Some(44));
        assert!(eth.leverage_inferred);
        assert!(eth.is_hidden_penetrated);
        // Short uPnL at mark 1500: 650 * (1875.148148 - 1500) = +243,846.296
        assert!((eth.unrealized_pnl - 243_846.296).abs() < 1.0);
    }

    #[test]
    fn test_timeline_merges_same_action_fragments_and_splits_on_reverse_action() {
        let orders = vec![
            RawOrderFill {
                symbol: "BTCUSDT".into(),
                side: "BUY".into(),
                position_side: "LONG".into(),
                executed_qty: 2.0,
                avg_price: 94000.0,
                total_pnl: 0.0,
                order_time_ms: 1_000,
                order_update_time_ms: 1_000,
            },
            RawOrderFill {
                symbol: "BTCUSDT".into(),
                side: "BUY".into(),
                position_side: "LONG".into(),
                executed_qty: 3.0,
                avg_price: 94200.0,
                total_pnl: 0.0,
                order_time_ms: 21_000,
                order_update_time_ms: 21_000,
            },
            RawOrderFill {
                symbol: "BTCUSDT".into(),
                side: "SELL".into(),
                position_side: "LONG".into(),
                executed_qty: 2.0,
                avg_price: 96000.0,
                total_pnl: 3760.0,
                order_time_ms: 61_000,
                order_update_time_ms: 61_000,
            },
            RawOrderFill {
                symbol: "BTCUSDT".into(),
                side: "BUY".into(),
                position_side: "LONG".into(),
                executed_qty: 1.0,
                avg_price: 95000.0,
                total_pnl: 0.0,
                order_time_ms: 700_000,
                order_update_time_ms: 700_000,
            },
        ];

        let nodes = build_operation_timeline(&orders, 300_000);
        assert_eq!(nodes.len(), 3);
        assert_eq!(nodes[2].action, TimelineActionKind::OpenEntry);
        assert_eq!(nodes[2].fill_count, 2);
        assert!((nodes[2].total_qty - 5.0).abs() < 1e-6);
        assert_eq!(nodes[1].action, TimelineActionKind::ReduceTakeProfit);
        assert!((nodes[1].qty_after - 3.0).abs() < 1e-6);
        assert_eq!(nodes[0].action, TimelineActionKind::AddPosition);
        assert!((nodes[0].qty_after - 4.0).abs() < 1e-6);
    }

    #[test]
    fn test_diff_positions_emits_open_add_reduce_and_close_alerts() {
        let prev = vec![TraderPosition {
            symbol: "BTCUSDT".into(),
            side: PositionSideLabel::Long,
            qty: 10.0,
            entry_price: 93000.0,
            mark_price: 95000.0,
            unrealized_pnl: 20000.0,
            roe_pct: 50.0,
            leverage: Some(20),
            leverage_inferred: true,
            is_hidden_penetrated: true,
        }];
        let curr = vec![
            TraderPosition {
                qty: 6.0,
                ..prev[0].clone()
            },
            TraderPosition {
                symbol: "ETHUSDT".into(),
                side: PositionSideLabel::Short,
                qty: 100.0,
                entry_price: 3600.0,
                mark_price: 3580.0,
                unrealized_pnl: 2000.0,
                roe_pct: 25.0,
                leverage: Some(25),
                leverage_inferred: true,
                is_hidden_penetrated: true,
            },
        ];

        let alerts =
            diff_positions_for_alerts("p1", "鎏渊", &prev, &curr, true, 1_796_430_000_000);
        assert_eq!(alerts.len(), 2);
        assert!(alerts
            .iter()
            .any(|a| a.symbol.as_deref() == Some("BTCUSDT") && a.title.contains("减仓")));
        assert!(alerts
            .iter()
            .any(|a| a.symbol.as_deref() == Some("ETHUSDT") && a.title.contains("新开")));
    }
}

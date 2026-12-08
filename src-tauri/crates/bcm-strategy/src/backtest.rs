use crate::risk::{RiskGuard, StrategyPreset, StrategyRiskConfig};
use crate::strategies::{evaluate_signal_at, SignalAction};
use bcm_core::{default_symbol_trade_spec, KlineBar, PositionSideLabel};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

const TAKER_FEE_RATE: f64 = 0.0005;
const SLIPPAGE_RATE: f64 = 0.0003;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EquityPoint {
    #[ts(type = "number")]
    pub timestamp_ms: i64,
    pub equity_usdt: f64,
    pub drawdown_pct: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SimulatedTrade {
    pub id: String,
    pub symbol: String,
    pub side: PositionSideLabel,
    pub entry_price: f64,
    pub exit_price: f64,
    pub qty: f64,
    pub leverage: u32,
    pub pnl_usdt: f64,
    pub pnl_pct: f64,
    pub fee_usdt: f64,
    pub close_reason: String,
    #[ts(type = "number")]
    pub opened_at_ms: i64,
    #[ts(type = "number")]
    pub closed_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct BacktestReport {
    pub symbol: String,
    pub interval: String,
    pub preset: StrategyPreset,
    pub preset_label: String,
    pub high_risk: bool,
    #[ts(type = "number")]
    pub bar_count: usize,
    pub initial_capital_usdt: f64,
    pub final_equity_usdt: f64,
    pub total_return_pct: f64,
    pub max_drawdown_pct: f64,
    pub win_rate_pct: f64,
    pub profit_factor: f64,
    pub sharpe_ratio: f64,
    #[ts(type = "number")]
    pub total_trades: usize,
    #[ts(type = "number")]
    pub liquidation_count: usize,
    pub equity_curve: Vec<EquityPoint>,
    pub trades: Vec<SimulatedTrade>,
}

#[derive(Debug, Clone)]
struct OpenBacktestPos {
    side: PositionSideLabel,
    entry_price: f64,
    initial_stop: f64,
    stop_price: f64,
    take_profit: Option<f64>,
    qty: f64,
    margin_used: f64,
    liq_price: f64,
    partial_taken: bool,
    pyramid_count: u32,
    opened_at_ms: i64,
}

pub fn apply_fill_slippage(raw_price: f64, is_buy: bool) -> f64 {
    if is_buy {
        raw_price * (1.0 + SLIPPAGE_RATE)
    } else {
        raw_price * (1.0 - SLIPPAGE_RATE)
    }
}

pub fn compute_trade_pnl_and_fee(
    side: PositionSideLabel,
    entry_price: f64,
    exit_price: f64,
    qty: f64,
) -> (f64, f64) {
    let raw_pnl = match side {
        PositionSideLabel::Long => (exit_price - entry_price) * qty,
        PositionSideLabel::Short => (entry_price - exit_price) * qty,
    };
    let close_fee = exit_price * qty * TAKER_FEE_RATE;
    (raw_pnl - close_fee, close_fee)
}

pub fn run_backtest(
    symbol: &str,
    interval: &str,
    preset: StrategyPreset,
    bars: &[KlineBar],
    raw_risk: &StrategyRiskConfig,
) -> BacktestReport {
    let clean_cfg = RiskGuard::sanitize_config(crate::risk::StrategyConfig {
        preset,
        symbols: vec![symbol.to_string()],
        interval: interval.to_string(),
        risk: raw_risk.clone(),
        ..Default::default()
    });
    let risk = clean_cfg.risk;
    let sym = clean_cfg.symbols[0].clone();
    let spec = default_symbol_trade_spec(&sym);

    let initial = risk.initial_capital_usdt;
    let mut cash = initial;
    let mut peak_equity = initial;
    let mut max_dd_pct = 0.0_f64;
    let mut daily_anchor = initial;
    let mut last_day_bucket: Option<i64> = None;
    let mut circuit_locked_day: Option<i64> = None;

    let mut open_pos: Option<OpenBacktestPos> = None;
    let mut trades: Vec<SimulatedTrade> = Vec::new();
    let mut equity_curve: Vec<EquityPoint> = Vec::with_capacity(bars.len());
    let mut liquidations = 0_usize;
    let mut trade_seq = 0_usize;
    let mut bar_returns: Vec<f64> = Vec::with_capacity(bars.len());
    let mut prev_equity = initial;

    for i in 0..bars.len() {
        let bar = &bars[i];
        let day_bucket = bar.open_time_ms / 86_400_000;
        if last_day_bucket != Some(day_bucket) {
            last_day_bucket = Some(day_bucket);
            daily_anchor = cash + open_pos.as_ref().map(|p| p.margin_used).unwrap_or(0.0);
            circuit_locked_day = None;
        }

        // 1. Check exits conservatively on current bar (Liquidation -> Stop-Loss -> Partial 2R TP / Full TP)
        if let Some(mut pos) = open_pos.take() {
            let mut closed_reason: Option<(f64, &str, bool)> = None;
            let hit_liq = match pos.side {
                PositionSideLabel::Long => bar.low <= pos.liq_price,
                PositionSideLabel::Short => bar.high >= pos.liq_price,
            };
            if hit_liq {
                liquidations += 1;
                closed_reason = Some((pos.liq_price, "强平", true));
            } else {
                let hit_sl = match pos.side {
                    PositionSideLabel::Long => bar.low <= pos.stop_price,
                    PositionSideLabel::Short => bar.high >= pos.stop_price,
                };
                if hit_sl {
                    let exit_px = apply_fill_slippage(
                        pos.stop_price,
                        pos.side == PositionSideLabel::Short,
                    );
                    closed_reason = Some((exit_px, "止损离场", false));
                } else {
                    // Check partial 2R take profit & breakeven ratchet before full TP
                    let r_dist = (pos.entry_price - pos.initial_stop).abs().max(1e-8);
                    let target_2r = match pos.side {
                        PositionSideLabel::Long => pos.entry_price + 2.0 * r_dist,
                        PositionSideLabel::Short => pos.entry_price - 2.0 * r_dist,
                    };
                    let hit_2r = !pos.partial_taken
                        && match pos.side {
                            PositionSideLabel::Long => bar.high >= target_2r,
                            PositionSideLabel::Short => bar.low <= target_2r,
                        };
                    if hit_2r && pos.qty * 0.5 >= spec.min_qty {
                        let half_qty = pos.qty * 0.5;
                        let half_margin = pos.margin_used * 0.5;
                        let exit_px = apply_fill_slippage(
                            target_2r,
                            pos.side == PositionSideLabel::Short,
                        );
                        let (net_pnl, fee) =
                            compute_trade_pnl_and_fee(pos.side, pos.entry_price, exit_px, half_qty);
                        cash += half_margin + net_pnl;
                        pos.qty -= half_qty;
                        pos.margin_used -= half_margin;
                        pos.partial_taken = true;
                        pos.stop_price = pos.entry_price;
                        trade_seq += 1;
                        trades.push(SimulatedTrade {
                            id: format!("bt-{trade_seq}"),
                            symbol: sym.clone(),
                            side: pos.side,
                            entry_price: pos.entry_price,
                            exit_price: exit_px,
                            qty: half_qty,
                            leverage: risk.max_leverage,
                            pnl_usdt: net_pnl,
                            pnl_pct: (net_pnl / half_margin.max(1e-6)) * 100.0,
                            fee_usdt: fee,
                            close_reason: "2R 减半保本".into(),
                            opened_at_ms: pos.opened_at_ms,
                            closed_at_ms: bar.close_time_ms,
                        });
                    }
                    if let Some(tp) = pos.take_profit {
                        let hit_tp = match pos.side {
                            PositionSideLabel::Long => bar.high >= tp,
                            PositionSideLabel::Short => bar.low <= tp,
                        };
                        if hit_tp {
                            let exit_px = apply_fill_slippage(tp, pos.side == PositionSideLabel::Short);
                            closed_reason = Some((exit_px, "止盈目标", false));
                        }
                    }
                }
            }

            if let Some((exit_px, reason, is_liq)) = closed_reason {
                let (net_pnl, fee) = if is_liq {
                    (-pos.margin_used, 0.0)
                } else {
                    compute_trade_pnl_and_fee(pos.side, pos.entry_price, exit_px, pos.qty)
                };
                cash = (cash + pos.margin_used + net_pnl).max(0.0);
                trade_seq += 1;
                trades.push(SimulatedTrade {
                    id: format!("bt-{trade_seq}"),
                    symbol: sym.clone(),
                    side: pos.side,
                    entry_price: pos.entry_price,
                    exit_price: exit_px,
                    qty: pos.qty,
                    leverage: risk.max_leverage,
                    pnl_usdt: net_pnl,
                    pnl_pct: (net_pnl / pos.margin_used.max(1e-6)) * 100.0,
                    fee_usdt: fee,
                    close_reason: reason.into(),
                    opened_at_ms: pos.opened_at_ms,
                    closed_at_ms: bar.close_time_ms,
                });
            } else {
                open_pos = Some(pos);
            }
        }

        // 2. Compute mark-to-market equity & check daily breaker
        let unrealized = open_pos
            .as_ref()
            .map(|p| match p.side {
                PositionSideLabel::Long => (bar.close - p.entry_price) * p.qty,
                PositionSideLabel::Short => (p.entry_price - bar.close) * p.qty,
            })
            .unwrap_or(0.0);
        let locked_margin = open_pos.as_ref().map(|p| p.margin_used).unwrap_or(0.0);
        let equity = (cash + locked_margin + unrealized).max(0.0);

        if RiskGuard::check_daily_breaker(equity, daily_anchor, &risk).is_some() {
            circuit_locked_day = Some(day_bucket);
            if let Some(pos) = open_pos.take() {
                let exit_px = apply_fill_slippage(bar.close, pos.side == PositionSideLabel::Short);
                let (net_pnl, fee) =
                    compute_trade_pnl_and_fee(pos.side, pos.entry_price, exit_px, pos.qty);
                cash = (cash + pos.margin_used + net_pnl).max(0.0);
                trade_seq += 1;
                trades.push(SimulatedTrade {
                    id: format!("bt-{trade_seq}"),
                    symbol: sym.clone(),
                    side: pos.side,
                    entry_price: pos.entry_price,
                    exit_price: exit_px,
                    qty: pos.qty,
                    leverage: risk.max_leverage,
                    pnl_usdt: net_pnl,
                    pnl_pct: (net_pnl / pos.margin_used.max(1e-6)) * 100.0,
                    fee_usdt: fee,
                    close_reason: "日内回撤熔断平仓".into(),
                    opened_at_ms: pos.opened_at_ms,
                    closed_at_ms: bar.close_time_ms,
                });
            }
        }

        // 3. Evaluate strategy signal on current bar
        if circuit_locked_day != Some(day_bucket) && cash > 0.0 {
            let unrealized_r = open_pos
                .as_ref()
                .map(|p| {
                    let r_dist = (p.entry_price - p.initial_stop).abs().max(1e-8);
                    match p.side {
                        PositionSideLabel::Long => (bar.close - p.entry_price) / r_dist,
                        PositionSideLabel::Short => (p.entry_price - bar.close) / r_dist,
                    }
                })
                .unwrap_or(0.0);

            let sig = evaluate_signal_at(
                preset,
                bars,
                i,
                open_pos.as_ref().map(|p| p.side),
                unrealized_r,
                open_pos.as_ref().map(|p| p.pyramid_count).unwrap_or(0),
            );

            match sig.action {
                SignalAction::CloseAll => {
                    if let Some(pos) = open_pos.take() {
                        let exit_px =
                            apply_fill_slippage(bar.close, pos.side == PositionSideLabel::Short);
                        let (net_pnl, fee) =
                            compute_trade_pnl_and_fee(pos.side, pos.entry_price, exit_px, pos.qty);
                        cash = (cash + pos.margin_used + net_pnl).max(0.0);
                        trade_seq += 1;
                        trades.push(SimulatedTrade {
                            id: format!("bt-{trade_seq}"),
                            symbol: sym.clone(),
                            side: pos.side,
                            entry_price: pos.entry_price,
                            exit_price: exit_px,
                            qty: pos.qty,
                            leverage: risk.max_leverage,
                            pnl_usdt: net_pnl,
                            pnl_pct: (net_pnl / pos.margin_used.max(1e-6)) * 100.0,
                            fee_usdt: fee,
                            close_reason: sig.reason,
                            opened_at_ms: pos.opened_at_ms,
                            closed_at_ms: bar.close_time_ms,
                        });
                    }
                }
                SignalAction::AddPyramid => {
                    if let Some(ref mut pos) = open_pos {
                        if let Some(new_stop) = sig.stop_price {
                            let entry_px = apply_fill_slippage(
                                bar.close,
                                pos.side == PositionSideLabel::Long,
                            );
                            if let Ok((add_qty, add_margin)) = RiskGuard::compute_order_qty(&crate::risk::OrderSizingInput {
                                equity_usdt: equity,
                                available_margin_usdt: cash,
                                entry_price: entry_px,
                                stop_price: new_stop,
                                side: pos.side,
                                risk: &risk,
                                spec: &spec,
                                risk_multiplier: 0.5,
                            }) {
                                let open_fee = entry_px * add_qty * TAKER_FEE_RATE;
                                if cash >= add_margin + open_fee {
                                    let total_qty = pos.qty + add_qty;
                                    pos.entry_price =
                                        (pos.entry_price * pos.qty + entry_px * add_qty) / total_qty;
                                    pos.qty = total_qty;
                                    pos.margin_used += add_margin;
                                    pos.stop_price = match pos.side {
                                        PositionSideLabel::Long => pos.stop_price.max(new_stop),
                                        PositionSideLabel::Short => pos.stop_price.min(new_stop),
                                    };
                                    pos.liq_price = RiskGuard::estimate_liq_price(
                                        &sym,
                                        pos.side,
                                        pos.qty,
                                        pos.entry_price,
                                        risk.max_leverage,
                                    )
                                    .unwrap_or(pos.liq_price);
                                    pos.pyramid_count += 1;
                                    cash -= add_margin + open_fee;
                                }
                            }
                        }
                    }
                }
                SignalAction::OpenLong | SignalAction::OpenShort => {
                    if open_pos.is_none() {
                        let side = if sig.action == SignalAction::OpenLong {
                            PositionSideLabel::Long
                        } else {
                            PositionSideLabel::Short
                        };
                        if let Some(stop_px) = sig.stop_price {
                            let entry_px =
                                apply_fill_slippage(bar.close, side == PositionSideLabel::Long);
                            if let Ok((qty, margin_used)) = RiskGuard::compute_order_qty(&crate::risk::OrderSizingInput {
                                equity_usdt: equity,
                                available_margin_usdt: cash,
                                entry_price: entry_px,
                                stop_price: stop_px,
                                side,
                                risk: &risk,
                                spec: &spec,
                                risk_multiplier: 1.0,
                            }) {
                                let open_fee = entry_px * qty * TAKER_FEE_RATE;
                                if cash >= margin_used + open_fee {
                                    cash -= margin_used + open_fee;
                                    let liq_price = RiskGuard::estimate_liq_price(
                                        &sym,
                                        side,
                                        qty,
                                        entry_px,
                                        risk.max_leverage,
                                    )
                                    .unwrap_or(0.0);
                                    open_pos = Some(OpenBacktestPos {
                                        side,
                                        entry_price: entry_px,
                                        initial_stop: stop_px,
                                        stop_price: stop_px,
                                        take_profit: sig.take_profit_price,
                                        qty,
                                        margin_used,
                                        liq_price,
                                        partial_taken: false,
                                        pyramid_count: 0,
                                        opened_at_ms: bar.close_time_ms,
                                    });
                                }
                            }
                        }
                    }
                }
                SignalAction::Hold => {}
            }
        }

        // 4. Record end-of-bar equity point
        let end_unr = open_pos
            .as_ref()
            .map(|p| match p.side {
                PositionSideLabel::Long => (bar.close - p.entry_price) * p.qty,
                PositionSideLabel::Short => (p.entry_price - bar.close) * p.qty,
            })
            .unwrap_or(0.0);
        let end_locked = open_pos.as_ref().map(|p| p.margin_used).unwrap_or(0.0);
        let end_equity = (cash + end_locked + end_unr).max(0.0);
        if end_equity > peak_equity {
            peak_equity = end_equity;
        }
        let dd_pct = if peak_equity > 0.0 {
            ((peak_equity - end_equity) / peak_equity) * 100.0
        } else {
            0.0
        };
        if dd_pct > max_dd_pct {
            max_dd_pct = dd_pct;
        }
        if prev_equity > 0.0 {
            bar_returns.push((end_equity - prev_equity) / prev_equity);
        }
        prev_equity = end_equity;

        equity_curve.push(EquityPoint {
            timestamp_ms: bar.close_time_ms,
            equity_usdt: (end_equity * 100.0).round() / 100.0,
            drawdown_pct: (dd_pct * 100.0).round() / 100.0,
        });
    }

    // Close leftover position cleanly at last close for report summary
    if let (Some(pos), Some(last_bar)) = (open_pos.take(), bars.last()) {
        let exit_px = apply_fill_slippage(last_bar.close, pos.side == PositionSideLabel::Short);
        let (net_pnl, fee) = compute_trade_pnl_and_fee(pos.side, pos.entry_price, exit_px, pos.qty);
        cash = (cash + pos.margin_used + net_pnl).max(0.0);
        trade_seq += 1;
        trades.push(SimulatedTrade {
            id: format!("bt-{trade_seq}"),
            symbol: sym.clone(),
            side: pos.side,
            entry_price: pos.entry_price,
            exit_price: exit_px,
            qty: pos.qty,
            leverage: risk.max_leverage,
            pnl_usdt: net_pnl,
            pnl_pct: (net_pnl / pos.margin_used.max(1e-6)) * 100.0,
            fee_usdt: fee,
            close_reason: "回测期末结算".into(),
            opened_at_ms: pos.opened_at_ms,
            closed_at_ms: last_bar.close_time_ms,
        });
    }

    let final_equity = equity_curve
        .last()
        .map(|p| p.equity_usdt)
        .unwrap_or(cash)
        .max(0.0);
    let total_return_pct = ((final_equity - initial) / initial.max(1e-9)) * 100.0;
    let total_trades = trades.len();
    let wins = trades.iter().filter(|t| t.pnl_usdt > 0.0).count();
    let win_rate_pct = if total_trades > 0 {
        (wins as f64 / total_trades as f64) * 100.0
    } else {
        0.0
    };
    let gross_profit: f64 = trades.iter().filter(|t| t.pnl_usdt > 0.0).map(|t| t.pnl_usdt).sum();
    let gross_loss: f64 = trades
        .iter()
        .filter(|t| t.pnl_usdt < 0.0)
        .map(|t| -t.pnl_usdt)
        .sum();
    let profit_factor = if gross_loss > 1e-6 {
        gross_profit / gross_loss
    } else if gross_profit > 0.0 {
        99.0
    } else {
        0.0
    };
    let sharpe_ratio = compute_sharpe(&bar_returns);

    BacktestReport {
        symbol: sym,
        interval: clean_cfg.interval,
        preset,
        preset_label: preset.label_zh().to_string(),
        high_risk: preset.is_high_risk(),
        bar_count: bars.len(),
        initial_capital_usdt: initial,
        final_equity_usdt: (final_equity * 100.0).round() / 100.0,
        total_return_pct: (total_return_pct * 100.0).round() / 100.0,
        max_drawdown_pct: (max_dd_pct * 100.0).round() / 100.0,
        win_rate_pct: (win_rate_pct * 100.0).round() / 100.0,
        profit_factor: (profit_factor * 100.0).round() / 100.0,
        sharpe_ratio: (sharpe_ratio * 100.0).round() / 100.0,
        total_trades,
        liquidation_count: liquidations,
        equity_curve,
        trades,
    }
}

fn compute_sharpe(returns: &[f64]) -> f64 {
    if returns.len() < 4 {
        return 0.0;
    }
    let n = returns.len() as f64;
    let mean = returns.iter().sum::<f64>() / n;
    let var = returns.iter().map(|r| (r - mean) * (r - mean)).sum::<f64>() / n;
    let std = var.sqrt();
    if std <= 1e-9 {
        0.0
    } else {
        (mean / std) * (365.0_f64).sqrt()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::indicators::tests::make_bar;

    #[test]
    fn test_backtest_produces_trades_metrics_and_enforces_drawdown_limit() {
        let mut bars = Vec::new();
        for i in 0..60 {
            let wave = if i % 3 == 0 { -0.7 } else { 0.35 };
            let p = 100.0 + (i as f64) * 0.25 + wave;
            bars.push(make_bar(i * 900_000, p - 0.3, p + 0.6, p - 0.6, p));
        }
        // Extended rally then reversal with realistic waves
        for i in 60..110 {
            let wave = if i % 4 == 0 { -1.2 } else { 0.6 };
            let p = 115.0 + ((i - 60) as f64) * 0.9 + wave;
            bars.push(make_bar(i * 900_000, p - 0.5, p + 1.2, p - 0.8, p));
        }
        for i in 110..150 {
            let wave = if i % 4 == 0 { 1.0 } else { -0.5 };
            let p = 160.0 - ((i - 110) as f64) * 0.9 + wave;
            bars.push(make_bar(i * 900_000, p + 0.6, p + 1.0, p - 1.1, p));
        }

        let report = run_backtest(
            "BTCUSDT",
            "15m",
            StrategyPreset::TrendBreakout,
            &bars,
            &StrategyRiskConfig::default(),
        );
        assert_eq!(report.bar_count, 150);
        assert_eq!(report.equity_curve.len(), 150);
        assert!(report.total_trades >= 1, "Expected at least one simulated trade");
        assert!(report.max_drawdown_pct < 20.0);
        assert_eq!(report.liquidation_count, 0);
    }
}

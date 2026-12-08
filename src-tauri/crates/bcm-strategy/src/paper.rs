use crate::backtest::{apply_fill_slippage, compute_trade_pnl_and_fee, SimulatedTrade};
use crate::risk::{RiskGuard, StrategyConfig, StrategyRiskConfig};
use crate::strategies::{evaluate_signal_at, MarketRegime, SignalAction};
use bcm_core::{default_symbol_trade_spec, KlineBar, PositionSideLabel};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

const TAKER_FEE_RATE: f64 = 0.0005;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct AutoPosition {
    pub symbol: String,
    pub side: PositionSideLabel,
    pub qty: f64,
    pub entry_price: f64,
    pub mark_price: f64,
    pub stop_price: f64,
    pub take_profit_price: Option<f64>,
    pub liquidation_price: f64,
    pub leverage: u32,
    pub margin_used_usdt: f64,
    pub unrealized_pnl_usdt: f64,
    pub pyramid_count: u32,
    #[ts(type = "number")]
    pub opened_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PaperPortfolio {
    pub initial_capital_usdt: f64,
    pub available_margin_usdt: f64,
    pub equity_usdt: f64,
    pub daily_anchor_equity_usdt: f64,
    #[ts(type = "number")]
    pub last_day_bucket: i64,
    pub circuit_breaker_reason: Option<String>,
    pub kill_switch_triggered: bool,
    pub open_positions: Vec<AutoPosition>,
    pub closed_trades: Vec<SimulatedTrade>,
    pub last_regime: MarketRegime,
}

impl Default for PaperPortfolio {
    fn default() -> Self {
        Self::new(1_000.0, 0)
    }
}

impl PaperPortfolio {
    pub fn new(initial_capital_usdt: f64, now_ms: i64) -> Self {
        let cap = crate::risk::sanitize_initial_capital(initial_capital_usdt);
        Self {
            initial_capital_usdt: cap,
            available_margin_usdt: cap,
            equity_usdt: cap,
            daily_anchor_equity_usdt: cap,
            last_day_bucket: now_ms / 86_400_000,
            circuit_breaker_reason: None,
            kill_switch_triggered: false,
            open_positions: Vec::new(),
            closed_trades: Vec::new(),
            last_regime: MarketRegime::Warmup,
        }
    }

    /// Returns false if persisted portfolio state contains corrupted/out-of-bounds floats.
    pub fn is_sane(&self) -> bool {
        let cap_limit = crate::risk::MAX_INITIAL_CAPITAL_USDT * 100.0;
        let scalars_ok = self.initial_capital_usdt.is_finite()
            && self.initial_capital_usdt >= crate::risk::MIN_INITIAL_CAPITAL_USDT
            && self.initial_capital_usdt <= crate::risk::MAX_INITIAL_CAPITAL_USDT
            && self.available_margin_usdt.is_finite()
            && self.available_margin_usdt >= 0.0
            && self.available_margin_usdt <= cap_limit
            && self.equity_usdt.is_finite()
            && self.equity_usdt >= 0.0
            && self.equity_usdt <= cap_limit
            && self.daily_anchor_equity_usdt.is_finite()
            && self.daily_anchor_equity_usdt >= 0.0
            && self.daily_anchor_equity_usdt <= cap_limit;
        let positions_ok = self.open_positions.iter().all(|p| {
            p.qty.is_finite()
                && p.qty > 0.0
                && p.entry_price.is_finite()
                && p.entry_price > 0.0
                && p.mark_price.is_finite()
                && p.mark_price > 0.0
                && p.stop_price.is_finite()
                && p.stop_price > 0.0
                && p.margin_used_usdt.is_finite()
                && p.margin_used_usdt >= 0.0
                && p.unrealized_pnl_usdt.is_finite()
        });
        scalars_ok && positions_ok
    }

    pub fn refresh_equity(&mut self) {
        let locked: f64 = self.open_positions.iter().map(|p| p.margin_used_usdt).sum();
        let unr: f64 = self
            .open_positions
            .iter()
            .map(|p| p.unrealized_pnl_usdt)
            .sum();
        let raw_equity = self.available_margin_usdt + locked + unr;
        if raw_equity.is_finite() {
            self.equity_usdt = raw_equity.max(0.0);
        }
    }

    pub fn update_mark_price(&mut self, symbol: &str, mark_price: f64) {
        if !mark_price.is_finite() || mark_price <= 0.0 {
            return;
        }
        for pos in &mut self.open_positions {
            if pos.symbol == symbol {
                pos.mark_price = mark_price;
                pos.unrealized_pnl_usdt = match pos.side {
                    PositionSideLabel::Long => (mark_price - pos.entry_price) * pos.qty,
                    PositionSideLabel::Short => (pos.entry_price - mark_price) * pos.qty,
                };
            }
        }
        self.refresh_equity();
    }

    /// Evaluates the latest closed bar for `symbol` and updates open positions/trades deterministically.
    pub fn step_bar(
        &mut self,
        symbol: &str,
        bars: &[KlineBar],
        cfg: &StrategyConfig,
        risk_multiplier: f64,
        now_ms: i64,
    ) -> Option<String> {
        if self.kill_switch_triggered {
            return Some("全局 Kill Switch 已激活，跳过开仓与加仓".into());
        }
        let last_bar = bars.last()?;
        let day_bucket = now_ms.max(last_bar.close_time_ms) / 86_400_000;
        if day_bucket != self.last_day_bucket {
            self.last_day_bucket = day_bucket;
            self.refresh_equity();
            self.daily_anchor_equity_usdt = self.equity_usdt;
            self.circuit_breaker_reason = None;
        }

        self.update_mark_price(symbol, last_bar.close);
        if let Some(reason) = RiskGuard::check_daily_breaker(
            self.equity_usdt,
            self.daily_anchor_equity_usdt,
            &cfg.risk,
        ) {
            self.circuit_breaker_reason = Some(reason.clone());
            self.close_symbol_position(symbol, last_bar.close, &reason, now_ms);
            return Some(reason);
        }
        if self.circuit_breaker_reason.is_some() {
            return self.circuit_breaker_reason.clone();
        }

        // Check SL / TP triggers on existing position for this symbol
        if let Some(idx) = self.open_positions.iter().position(|p| p.symbol == symbol) {
            let pos = self.open_positions[idx].clone();
            let hit_sl = match pos.side {
                PositionSideLabel::Long => last_bar.low <= pos.stop_price,
                PositionSideLabel::Short => last_bar.high >= pos.stop_price,
            };
            if hit_sl {
                self.close_symbol_position(symbol, pos.stop_price, "触发硬止损", now_ms);
                return Some(format!("{symbol} 触发止损 @ {:.2}", pos.stop_price));
            }
            if let Some(tp) = pos.take_profit_price {
                let hit_tp = match pos.side {
                    PositionSideLabel::Long => last_bar.high >= tp,
                    PositionSideLabel::Short => last_bar.low <= tp,
                };
                if hit_tp {
                    self.close_symbol_position(symbol, tp, "触发止盈目标", now_ms);
                    return Some(format!("{symbol} 触发止盈 @ {tp:.2}"));
                }
            }
        }

        let existing = self.open_positions.iter().find(|p| p.symbol == symbol).cloned();
        let unrealized_r = existing
            .as_ref()
            .map(|p| {
                let r_dist = (p.entry_price - p.stop_price).abs().max(1e-8);
                match p.side {
                    PositionSideLabel::Long => (last_bar.close - p.entry_price) / r_dist,
                    PositionSideLabel::Short => (p.entry_price - last_bar.close) / r_dist,
                }
            })
            .unwrap_or(0.0);

        let sig = evaluate_signal_at(
            cfg.preset,
            bars,
            bars.len().saturating_sub(1),
            existing.as_ref().map(|p| p.side),
            unrealized_r,
            existing.as_ref().map(|p| p.pyramid_count).unwrap_or(0),
        );
        self.last_regime = sig.regime;

        match sig.action {
            SignalAction::CloseAll if existing.is_some() => {
                self.close_symbol_position(symbol, last_bar.close, &sig.reason, now_ms);
                Some(format!("{symbol} 平仓: {}", sig.reason))
            }
            SignalAction::OpenLong | SignalAction::OpenShort if existing.is_none() => {
                if self.open_positions.len() >= cfg.risk.max_open_positions as usize {
                    return None;
                }
                let side = if sig.action == SignalAction::OpenLong {
                    PositionSideLabel::Long
                } else {
                    PositionSideLabel::Short
                };
                let stop_px = sig.stop_price?;
                let spec = default_symbol_trade_spec(symbol);
                let entry_px = apply_fill_slippage(last_bar.close, side == PositionSideLabel::Long);
                let (qty, margin_used) = RiskGuard::compute_order_qty(&crate::risk::OrderSizingInput {
                    equity_usdt: self.equity_usdt,
                    available_margin_usdt: self.available_margin_usdt,
                    entry_price: entry_px,
                    stop_price: stop_px,
                    side,
                    risk: &cfg.risk,
                    spec: &spec,
                    risk_multiplier,
                })
                .ok()?;
                let open_fee = entry_px * qty * TAKER_FEE_RATE;
                if self.available_margin_usdt < margin_used + open_fee {
                    return None;
                }
                self.available_margin_usdt -= margin_used + open_fee;
                let liq_price = RiskGuard::estimate_liq_price(
                    symbol,
                    side,
                    qty,
                    entry_px,
                    cfg.risk.max_leverage,
                )
                .unwrap_or(0.0);
                self.open_positions.push(AutoPosition {
                    symbol: symbol.into(),
                    side,
                    qty,
                    entry_price: entry_px,
                    mark_price: last_bar.close,
                    stop_price: stop_px,
                    take_profit_price: sig.take_profit_price,
                    liquidation_price: liq_price,
                    leverage: cfg.risk.max_leverage,
                    margin_used_usdt: margin_used,
                    unrealized_pnl_usdt: 0.0,
                    pyramid_count: 0,
                    opened_at_ms: now_ms,
                });
                self.refresh_equity();
                Some(format!(
                    "{symbol} 模拟开{}: qty={qty} @ {entry_px:.2}, 止损 {stop_px:.2}",
                    if side == PositionSideLabel::Long { "多" } else { "空" }
                ))
            }
            SignalAction::AddPyramid if existing.is_some() => {
                let stop_px = sig.stop_price?;
                let pos = existing.unwrap();
                let spec = default_symbol_trade_spec(symbol);
                let entry_px =
                    apply_fill_slippage(last_bar.close, pos.side == PositionSideLabel::Long);
                let (add_qty, add_margin) = RiskGuard::compute_order_qty(&crate::risk::OrderSizingInput {
                    equity_usdt: self.equity_usdt,
                    available_margin_usdt: self.available_margin_usdt,
                    entry_price: entry_px,
                    stop_price: stop_px,
                    side: pos.side,
                    risk: &cfg.risk,
                    spec: &spec,
                    risk_multiplier: risk_multiplier * 0.5,
                })
                .ok()?;
                let open_fee = entry_px * add_qty * TAKER_FEE_RATE;
                if self.available_margin_usdt < add_margin + open_fee {
                    return None;
                }
                self.available_margin_usdt -= add_margin + open_fee;
                if let Some(p) = self.open_positions.iter_mut().find(|p| p.symbol == symbol) {
                    let tot = p.qty + add_qty;
                    p.entry_price = (p.entry_price * p.qty + entry_px * add_qty) / tot;
                    p.qty = tot;
                    p.margin_used_usdt += add_margin;
                    p.stop_price = match p.side {
                        PositionSideLabel::Long => p.stop_price.max(stop_px),
                        PositionSideLabel::Short => p.stop_price.min(stop_px),
                    };
                    p.pyramid_count += 1;
                }
                self.refresh_equity();
                Some(format!("{symbol} 浮盈滚仓加码 +{add_qty} @ {entry_px:.2}"))
            }
            _ => None,
        }
    }

    pub fn close_symbol_position(
        &mut self,
        symbol: &str,
        raw_exit_price: f64,
        reason: &str,
        now_ms: i64,
    ) {
        let Some(idx) = self.open_positions.iter().position(|p| p.symbol == symbol) else {
            return;
        };
        let pos = self.open_positions.remove(idx);
        let safe_raw_exit = if raw_exit_price.is_finite() && raw_exit_price > 0.0 {
            raw_exit_price
        } else if pos.mark_price.is_finite() && pos.mark_price > 0.0 {
            pos.mark_price
        } else {
            pos.entry_price
        };
        let exit_px = apply_fill_slippage(safe_raw_exit, pos.side == PositionSideLabel::Short);
        let (net_pnl, fee) = compute_trade_pnl_and_fee(pos.side, pos.entry_price, exit_px, pos.qty);
        let safe_pnl = if net_pnl.is_finite() { net_pnl } else { 0.0 };
        let safe_fee = if fee.is_finite() { fee } else { 0.0 };
        if pos.margin_used_usdt.is_finite() {
            self.available_margin_usdt =
                (self.available_margin_usdt + pos.margin_used_usdt + safe_pnl).max(0.0);
        }
        let trade = SimulatedTrade {
            id: format!("paper-{}", self.closed_trades.len() + 1),
            symbol: pos.symbol,
            side: pos.side,
            entry_price: pos.entry_price,
            exit_price: exit_px,
            qty: pos.qty,
            leverage: pos.leverage,
            pnl_usdt: safe_pnl,
            pnl_pct: (safe_pnl / pos.margin_used_usdt.max(1e-6)) * 100.0,
            fee_usdt: safe_fee,
            close_reason: reason.into(),
            opened_at_ms: pos.opened_at_ms,
            closed_at_ms: now_ms,
        };
        self.closed_trades.insert(0, trade);
        if self.closed_trades.len() > 200 {
            self.closed_trades.truncate(200);
        }
        self.refresh_equity();
    }

    /// Rolls back a newly opened paper position (and its entry fee) when the paired Testnet order was never filled.
    pub fn rollback_unfilled_open(&mut self, symbol: &str) -> bool {
        let Some(idx) = self.open_positions.iter().position(|p| p.symbol == symbol) else {
            return false;
        };
        let pos = self.open_positions.remove(idx);
        let open_fee = pos.entry_price * pos.qty * TAKER_FEE_RATE;
        let refund = pos.margin_used_usdt + if open_fee.is_finite() { open_fee } else { 0.0 };
        if refund.is_finite() && refund >= 0.0 {
            self.available_margin_usdt += refund;
        }
        self.refresh_equity();
        true
    }

    /// Restores a prior position snapshot and available margin when a Testnet pyramid add-on was rejected before execution.
    pub fn restore_position_snapshot(&mut self, prev: &AutoPosition, prev_available_margin: f64) {
        if let Some(pos) = self.open_positions.iter_mut().find(|p| p.symbol == prev.symbol) {
            *pos = prev.clone();
        } else {
            self.open_positions.push(prev.clone());
        }
        if prev_available_margin.is_finite() && prev_available_margin >= 0.0 {
            self.available_margin_usdt = prev_available_margin;
        }
        self.refresh_equity();
    }

    pub fn emergency_close_all(&mut self, reason: &str, now_ms: i64) -> usize {
        self.kill_switch_triggered = true;
        let symbols: Vec<(String, f64)> = self
            .open_positions
            .iter()
            .map(|p| (p.symbol.clone(), p.mark_price))
            .collect();
        let closed_count = symbols.len();
        for (sym, px) in symbols {
            self.close_symbol_position(&sym, px, reason, now_ms);
        }
        self.refresh_equity();
        closed_count
    }

    pub fn validate_risk_config(risk: &StrategyRiskConfig) -> StrategyRiskConfig {
        RiskGuard::sanitize_config(StrategyConfig {
            risk: risk.clone(),
            ..Default::default()
        })
        .risk
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::indicators::tests::make_bar;
    use crate::risk::StrategyPreset;

    #[test]
    fn test_paper_portfolio_steps_and_emergency_kill_switch_flattens_all() {
        let mut bars = Vec::new();
        for i in 0..55 {
            let wave = if i % 3 == 0 { -0.7 } else { 0.35 };
            let p = 100.0 + (i as f64) * 0.25 + wave;
            bars.push(make_bar(i * 900_000, p - 0.3, p + 0.6, p - 0.6, p));
        }
        bars.push(make_bar(55 * 900_000, 114.5, 121.5, 114.2, 121.0));

        let mut cfg = StrategyConfig {
            auto_enabled: true,
            preset: StrategyPreset::TrendBreakout,
            ..Default::default()
        };
        cfg.symbols = vec!["SOLUSDT".into()];
        let mut paper = PaperPortfolio::new(1_000.0, 55 * 900_000);
        let msg = paper.step_bar("SOLUSDT", &bars, &cfg, 1.0, 55 * 900_000);
        assert!(msg.is_some());
        assert_eq!(paper.open_positions.len(), 1);

        let closed = paper.emergency_close_all("用户点击紧急全平", 56 * 900_000);
        assert_eq!(closed, 1);
        assert!(paper.open_positions.is_empty());
        assert!(paper.kill_switch_triggered);
        assert_eq!(paper.closed_trades.len(), 1);
    }

    #[test]
    fn test_paper_portfolio_new_clamps_extreme_and_nonfinite_capital() {
        let huge = PaperPortfolio::new(1e308, 0);
        assert!(
            (huge.initial_capital_usdt - 10_000_000.0).abs() < 1e-6,
            "1e308 should clamp to 10_000_000.0, got {}",
            huge.initial_capital_usdt
        );
        assert!((huge.equity_usdt - 10_000_000.0).abs() < 1e-6);

        let inf_p = PaperPortfolio::new(f64::INFINITY, 0);
        assert!((inf_p.initial_capital_usdt - 1_000.0).abs() < 1e-6);

        let nan_p = PaperPortfolio::new(f64::NAN, 0);
        assert!((nan_p.initial_capital_usdt - 1_000.0).abs() < 1e-6);

        let neg_p = PaperPortfolio::new(-500.0, 0);
        assert!((neg_p.initial_capital_usdt - 10.0).abs() < 1e-6);
        assert!(neg_p.is_sane());

        // is_sane rejects corrupted persisted margin / open position values
        let mut bad_margin = PaperPortfolio::new(1_000.0, 0);
        bad_margin.available_margin_usdt = 1e308;
        assert!(!bad_margin.is_sane());

        let mut bad_cap = PaperPortfolio::new(1_000.0, 0);
        bad_cap.initial_capital_usdt = 0.0;
        assert!(!bad_cap.is_sane());

        // close_symbol_position with NaN exit price never zeroes available_margin_usdt
        let mut p = PaperPortfolio::new(1_000.0, 0);
        p.available_margin_usdt = 800.0;
        p.open_positions.push(AutoPosition {
            symbol: "BTCUSDT".into(),
            side: PositionSideLabel::Long,
            qty: 0.01,
            entry_price: 50_000.0,
            mark_price: 50_500.0,
            stop_price: 49_000.0,
            take_profit_price: None,
            liquidation_price: 40_000.0,
            leverage: 5,
            margin_used_usdt: 200.0,
            unrealized_pnl_usdt: 5.0,
            pyramid_count: 0,
            opened_at_ms: 0,
        });
        p.close_symbol_position("BTCUSDT", f64::NAN, "异常K线", 1);
        assert!(p.available_margin_usdt.is_finite() && p.available_margin_usdt > 900.0);
    }
}

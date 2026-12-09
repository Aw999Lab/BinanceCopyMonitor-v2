use crate::backtest::{apply_fill_slippage, compute_trade_settlement, SimulatedTrade};
use crate::risk::{RiskGuard, StrategyConfig, StrategyRiskConfig};
use crate::strategies::{evaluate_signal_at, MarketRegime, SignalAction};
use bcm_core::{default_symbol_trade_spec, quantize_to_step, KlineBar, PositionSideLabel, SymbolTradeSpec};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use ts_rs::TS;

const TAKER_FEE_RATE: f64 = 0.0005;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(default)]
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
    #[serde(default)]
    #[ts(skip)]
    pub entry_fee_usdt: f64,
    #[serde(default)]
    #[ts(skip)]
    pub opened_bar_open_time_ms: Option<i64>,
}

impl Default for AutoPosition {
    fn default() -> Self {
        Self {
            symbol: String::new(),
            side: PositionSideLabel::Long,
            qty: 0.0,
            entry_price: 0.0,
            mark_price: 0.0,
            stop_price: 0.0,
            take_profit_price: None,
            liquidation_price: 0.0,
            leverage: 1,
            margin_used_usdt: 0.0,
            unrealized_pnl_usdt: 0.0,
            pyramid_count: 0,
            opened_at_ms: 0,
            entry_fee_usdt: 0.0,
            opened_bar_open_time_ms: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[serde(default)]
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
    #[serde(default)]
    #[ts(skip)]
    pub last_bar_open_time_ms: HashMap<String, i64>,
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
            last_bar_open_time_ms: HashMap::new(),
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
                && p.entry_fee_usdt.is_finite()
                && p.entry_fee_usdt >= 0.0
        });
        scalars_ok && positions_ok
    }

    pub fn has_processed_bar(&self, symbol: &str, bar_open_time_ms: i64) -> bool {
        let sym_key = symbol.to_ascii_uppercase();
        self.last_bar_open_time_ms
            .get(&sym_key)
            .is_some_and(|&prev_ts| bar_open_time_ms <= prev_ts)
    }

    pub fn mark_bar_processed(&mut self, symbol: &str, bar_open_time_ms: i64) {
        self.last_bar_open_time_ms
            .insert(symbol.to_ascii_uppercase(), bar_open_time_ms);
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
            if pos.symbol.eq_ignore_ascii_case(symbol) {
                pos.mark_price = mark_price;
                pos.unrealized_pnl_usdt = match pos.side {
                    PositionSideLabel::Long => (mark_price - pos.entry_price) * pos.qty,
                    PositionSideLabel::Short => (pos.entry_price - mark_price) * pos.qty,
                };
            }
        }
        self.refresh_equity();
    }

    #[allow(clippy::too_many_arguments)]
    fn check_position_price_triggers(
        &mut self,
        symbol: &str,
        low_price: f64,
        high_price: f64,
        fill_at_trigger: bool,
        liq_reason: &str,
        sl_reason: &str,
        tp_reason: &str,
        now_ms: i64,
    ) -> Option<String> {
        let pos = self
            .open_positions
            .iter()
            .find(|p| p.symbol.eq_ignore_ascii_case(symbol))?
            .clone();
        let hit_liq = pos.liquidation_price.is_finite()
            && pos.liquidation_price > 0.0
            && match pos.side {
                PositionSideLabel::Long => low_price <= pos.liquidation_price,
                PositionSideLabel::Short => high_price >= pos.liquidation_price,
            };
        if hit_liq {
            self.liquidate_symbol_position(symbol, pos.liquidation_price, liq_reason, now_ms);
            return Some(format!("{symbol} {liq_reason} @ {:.2}", pos.liquidation_price));
        }

        let hit_sl = match pos.side {
            PositionSideLabel::Long => low_price <= pos.stop_price,
            PositionSideLabel::Short => high_price >= pos.stop_price,
        };
        if hit_sl {
            let sl_fill = if fill_at_trigger {
                pos.stop_price
            } else {
                match pos.side {
                    PositionSideLabel::Long => low_price,
                    PositionSideLabel::Short => high_price,
                }
            };
            self.close_symbol_position(symbol, sl_fill, sl_reason, now_ms);
            return Some(format!("{symbol} {sl_reason} @ {sl_fill:.2}"));
        }

        if let Some(tp) = pos.take_profit_price {
            let hit_tp = match pos.side {
                PositionSideLabel::Long => high_price >= tp,
                PositionSideLabel::Short => low_price <= tp,
            };
            if hit_tp {
                let tp_fill = if fill_at_trigger {
                    tp
                } else {
                    match pos.side {
                        PositionSideLabel::Long => high_price,
                        PositionSideLabel::Short => low_price,
                    }
                };
                self.close_symbol_position(symbol, tp_fill, tp_reason, now_ms);
                return Some(format!("{symbol} {tp_reason} @ {tp_fill:.2}"));
            }
        }
        None
    }

    fn rollover_day_if_needed(&mut self, day_bucket: i64) {
        if day_bucket > self.last_day_bucket {
            self.last_day_bucket = day_bucket;
            self.refresh_equity();
            self.daily_anchor_equity_usdt = self.equity_usdt;
            self.circuit_breaker_reason = None;
        }
    }

    /// Evaluates real-time mark-to-market risk (daily drawdown breaker, liquidation, SL/TP)
    /// on the unclosed forming candle price without re-evaluating closed-bar entry signals.
    pub fn check_realtime_risk(
        &mut self,
        symbol: &str,
        live_price: f64,
        cfg: &StrategyConfig,
        now_ms: i64,
    ) -> Option<String> {
        if self.kill_switch_triggered {
            return None;
        }
        if now_ms > 0 {
            self.rollover_day_if_needed(now_ms / 86_400_000);
        }
        self.update_mark_price(symbol, live_price);
        if !live_price.is_finite() || live_price <= 0.0 {
            return None;
        }

        if let Some(msg) = self.check_position_price_triggers(
            symbol,
            live_price,
            live_price,
            false,
            "触发实时强平",
            "实时触发硬止损",
            "实时触发止盈目标",
            now_ms,
        ) {
            return Some(msg);
        }

        if let Some(reason) = RiskGuard::check_daily_breaker(
            self.equity_usdt,
            self.daily_anchor_equity_usdt,
            &cfg.risk,
        ) {
            self.circuit_breaker_reason = Some(reason.clone());
            if self
                .open_positions
                .iter()
                .any(|p| p.symbol.eq_ignore_ascii_case(symbol))
            {
                self.close_symbol_position(symbol, live_price, &reason, now_ms);
                return Some(reason);
            }
            return None;
        }
        if let Some(reason) = self.circuit_breaker_reason.clone() {
            if self
                .open_positions
                .iter()
                .any(|p| p.symbol.eq_ignore_ascii_case(symbol))
            {
                self.close_symbol_position(symbol, live_price, &reason, now_ms);
                return Some(reason);
            }
            return None;
        }

        None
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
        self.step_bar_with_spec(symbol, bars, cfg, None, risk_multiplier, now_ms)
    }

    pub fn step_bar_with_spec(
        &mut self,
        symbol: &str,
        bars: &[KlineBar],
        cfg: &StrategyConfig,
        authoritative_spec: Option<&SymbolTradeSpec>,
        risk_multiplier: f64,
        now_ms: i64,
    ) -> Option<String> {
        if self.kill_switch_triggered {
            return Some("全局 Kill Switch 已激活，跳过开仓与加仓".into());
        }
        let last_bar = bars.last()?;
        if self.has_processed_bar(symbol, last_bar.open_time_ms) {
            return None;
        }
        self.mark_bar_processed(symbol, last_bar.open_time_ms);

        let bar_day = last_bar.open_time_ms / 86_400_000;
        let effective_day = now_ms.max(last_bar.close_time_ms) / 86_400_000;
        // If the closed candle itself already belongs to the new day, anchor before applying its close;
        // if the candle is the final bar of the previous day (crossing midnight at close), mark it first.
        if bar_day > self.last_day_bucket {
            self.rollover_day_if_needed(bar_day);
        }

        // Check liquidation / SL / TP triggers before daily breaker (consistent with backtest.rs)
        // and only for positions opened prior to this closed bar.
        let pos_existed_before_bar = self
            .open_positions
            .iter()
            .find(|p| p.symbol.eq_ignore_ascii_case(symbol))
            .is_some_and(|p| {
                p.opened_bar_open_time_ms
                    .map_or_else(|| p.opened_at_ms <= last_bar.close_time_ms, |t| t < last_bar.open_time_ms)
            });
        if pos_existed_before_bar {
            if let Some(msg) = self.check_position_price_triggers(
                symbol,
                last_bar.low,
                last_bar.high,
                true,
                "触发强平",
                "触发硬止损",
                "触发止盈目标",
                now_ms,
            ) {
                self.rollover_day_if_needed(effective_day);
                return Some(msg);
            }
        }

        self.update_mark_price(symbol, last_bar.close);
        self.rollover_day_if_needed(effective_day);

        if let Some(reason) = RiskGuard::check_daily_breaker(
            self.equity_usdt,
            self.daily_anchor_equity_usdt,
            &cfg.risk,
        ) {
            self.circuit_breaker_reason = Some(reason.clone());
            if self
                .open_positions
                .iter()
                .any(|p| p.symbol.eq_ignore_ascii_case(symbol))
            {
                self.close_symbol_position(symbol, last_bar.close, &reason, now_ms);
                return Some(reason);
            }
            return None;
        }
        if let Some(reason) = self.circuit_breaker_reason.clone() {
            if self
                .open_positions
                .iter()
                .any(|p| p.symbol.eq_ignore_ascii_case(symbol))
            {
                self.close_symbol_position(symbol, last_bar.close, &reason, now_ms);
                return Some(reason);
            }
            return None;
        }

        let existing = self
            .open_positions
            .iter()
            .find(|p| p.symbol.eq_ignore_ascii_case(symbol))
            .cloned();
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
                let spec = authoritative_spec
                    .cloned()
                    .unwrap_or_else(|| default_symbol_trade_spec(symbol));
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
                    entry_fee_usdt: open_fee,
                    opened_bar_open_time_ms: Some(last_bar.open_time_ms),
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
                let spec = authoritative_spec
                    .cloned()
                    .unwrap_or_else(|| default_symbol_trade_spec(symbol));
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
                if let Some(p) = self
                    .open_positions
                    .iter_mut()
                    .find(|p| p.symbol.eq_ignore_ascii_case(symbol))
                {
                    let tot =
                        quantize_to_step(p.qty + add_qty, spec.step_size, spec.quantity_precision);
                    if tot > 0.0 {
                        p.entry_price = (p.entry_price * p.qty + entry_px * add_qty) / tot;
                        p.qty = tot;
                    }
                    p.margin_used_usdt += add_margin;
                    p.entry_fee_usdt += open_fee;
                    p.stop_price = match p.side {
                        PositionSideLabel::Long => p.stop_price.max(stop_px),
                        PositionSideLabel::Short => p.stop_price.min(stop_px),
                    };
                    p.liquidation_price = RiskGuard::estimate_liq_price(
                        symbol,
                        p.side,
                        p.qty,
                        p.entry_price,
                        p.leverage,
                    )
                    .unwrap_or(p.liquidation_price);
                    p.pyramid_count += 1;
                }
                self.refresh_equity();
                Some(format!("{symbol} 浮盈滚仓加码 +{add_qty} @ {entry_px:.2}"))
            }
            _ => None,
        }
    }

    fn record_closed_trade(&mut self, trade: SimulatedTrade) {
        self.closed_trades.insert(0, trade);
        if self.closed_trades.len() > 200 {
            self.closed_trades.truncate(200);
        }
        self.refresh_equity();
    }

    pub fn liquidate_symbol_position(
        &mut self,
        symbol: &str,
        liq_price: f64,
        reason: &str,
        now_ms: i64,
    ) {
        let Some(idx) = self
            .open_positions
            .iter()
            .position(|p| p.symbol.eq_ignore_ascii_case(symbol))
        else {
            return;
        };
        let pos = self.open_positions.remove(idx);
        let safe_exit = if liq_price.is_finite() && liq_price > 0.0 {
            liq_price
        } else if pos.mark_price.is_finite() && pos.mark_price > 0.0 {
            pos.mark_price
        } else {
            pos.entry_price
        };
        let safe_entry_fee = if pos.entry_fee_usdt.is_finite() && pos.entry_fee_usdt >= 0.0 {
            pos.entry_fee_usdt
        } else {
            0.0
        };
        let safe_margin = if pos.margin_used_usdt.is_finite() && pos.margin_used_usdt >= 0.0 {
            pos.margin_used_usdt
        } else {
            0.0
        };
        let net_pnl = -(safe_margin + safe_entry_fee);
        let trade = SimulatedTrade {
            id: format!("paper-{}", self.closed_trades.len() + 1),
            symbol: pos.symbol,
            side: pos.side,
            entry_price: pos.entry_price,
            exit_price: safe_exit,
            qty: pos.qty,
            leverage: pos.leverage,
            pnl_usdt: net_pnl,
            pnl_pct: (net_pnl / safe_margin.max(1e-6)) * 100.0,
            fee_usdt: safe_entry_fee,
            close_reason: reason.into(),
            opened_at_ms: pos.opened_at_ms,
            closed_at_ms: now_ms,
        };
        self.record_closed_trade(trade);
    }

    pub fn close_symbol_position(
        &mut self,
        symbol: &str,
        raw_exit_price: f64,
        reason: &str,
        now_ms: i64,
    ) {
        let Some(idx) = self
            .open_positions
            .iter()
            .position(|p| p.symbol.eq_ignore_ascii_case(symbol))
        else {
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
        let settlement = compute_trade_settlement(
            pos.side,
            pos.entry_price,
            exit_px,
            pos.qty,
            pos.entry_fee_usdt,
        );
        let safe_net_pnl = if settlement.net_pnl_usdt.is_finite() {
            settlement.net_pnl_usdt
        } else {
            0.0
        };
        let safe_cash_delta = if settlement.cash_delta_pnl_usdt.is_finite() {
            settlement.cash_delta_pnl_usdt
        } else {
            0.0
        };
        let safe_fee = if settlement.total_fee_usdt.is_finite() {
            settlement.total_fee_usdt
        } else {
            0.0
        };
        if pos.margin_used_usdt.is_finite() {
            self.available_margin_usdt =
                (self.available_margin_usdt + pos.margin_used_usdt + safe_cash_delta).max(0.0);
        }
        let trade = SimulatedTrade {
            id: format!("paper-{}", self.closed_trades.len() + 1),
            symbol: pos.symbol,
            side: pos.side,
            entry_price: pos.entry_price,
            exit_price: exit_px,
            qty: pos.qty,
            leverage: pos.leverage,
            pnl_usdt: safe_net_pnl,
            pnl_pct: (safe_net_pnl / pos.margin_used_usdt.max(1e-6)) * 100.0,
            fee_usdt: safe_fee,
            close_reason: reason.into(),
            opened_at_ms: pos.opened_at_ms,
            closed_at_ms: now_ms,
        };
        self.record_closed_trade(trade);
    }

    /// Rolls back a newly opened paper position (and its entry fee) when the paired Testnet order was never filled.
    pub fn rollback_unfilled_open(&mut self, symbol: &str) -> bool {
        let Some(idx) = self
            .open_positions
            .iter()
            .position(|p| p.symbol.eq_ignore_ascii_case(symbol))
        else {
            return false;
        };
        let pos = self.open_positions.remove(idx);
        let open_fee = if pos.entry_fee_usdt.is_finite() && pos.entry_fee_usdt > 0.0 {
            pos.entry_fee_usdt
        } else {
            pos.entry_price * pos.qty * TAKER_FEE_RATE
        };
        let refund = pos.margin_used_usdt + if open_fee.is_finite() { open_fee } else { 0.0 };
        if refund.is_finite() && refund >= 0.0 {
            self.available_margin_usdt += refund;
        }
        self.refresh_equity();
        true
    }

    /// Restores a prior position snapshot and available margin when a Testnet pyramid add-on was rejected before execution.
    pub fn restore_position_snapshot(&mut self, prev: &AutoPosition, prev_available_margin: f64) {
        if let Some(pos) = self
            .open_positions
            .iter_mut()
            .find(|p| p.symbol.eq_ignore_ascii_case(&prev.symbol))
        {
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
            entry_fee_usdt: 0.0,
            opened_bar_open_time_ms: None,
        });
        p.close_symbol_position("BTCUSDT", f64::NAN, "异常K线", 1);
        assert!(p.available_margin_usdt.is_finite() && p.available_margin_usdt > 900.0);
    }

    #[test]
    fn test_step_bar_does_not_re_evaluate_or_wick_stop_on_same_closed_bar() {
        let mut bars = Vec::new();
        for i in 0..55 {
            let wave = if i % 3 == 0 { -0.7 } else { 0.35 };
            let p = 100.0 + (i as f64) * 0.25 + wave;
            bars.push(make_bar(i * 900_000, p - 0.3, p + 0.6, p - 0.6, p));
        }
        // Breakout bar with long lower wick (low = 105.0, close = 121.0)
        bars.push(make_bar(55 * 900_000, 114.5, 121.5, 105.0, 121.0));

        let mut cfg = StrategyConfig {
            auto_enabled: true,
            preset: StrategyPreset::TrendBreakout,
            ..Default::default()
        };
        cfg.symbols = vec!["SOLUSDT".into()];
        let mut paper = PaperPortfolio::new(1_000.0, 55 * 900_000);

        let first = paper.step_bar("SOLUSDT", &bars, &cfg, 1.0, 55 * 900_000 + 5_000);
        assert!(first.is_some(), "should open position on closed breakout bar");
        assert_eq!(paper.open_positions.len(), 1);
        assert!(paper.open_positions[0].stop_price > 105.0);

        // Live forming candle updates mark_price to 122.0
        paper.update_mark_price("SOLUSDT", 122.0);

        // 30s later: same closed bar is passed again; must NOT overwrite mark_price or stop out on old wick
        let second = paper.step_bar("SOLUSDT", &bars, &cfg, 1.0, 55 * 900_000 + 35_000);
        assert!(second.is_none(), "same closed bar must not re-evaluate: {second:?}");
        assert_eq!(paper.open_positions.len(), 1, "position must remain open");
        assert!(paper.closed_trades.is_empty(), "must not trigger historical wick stop-loss");
        assert!(
            (paper.open_positions[0].mark_price - 122.0).abs() < 1e-6,
            "old closed bar must not overwrite live mark_price"
        );
    }

    #[test]
    fn test_step_bar_enforces_liquidation_and_pyramid_recalculates_liq_price() {
        let mut bars = Vec::new();
        for i in 0..55 {
            let wave = if i % 3 == 0 { -0.7 } else { 0.35 };
            let p = 100.0 + (i as f64) * 0.25 + wave;
            bars.push(make_bar(i * 900_000, p - 0.3, p + 0.6, p - 0.6, p));
        }
        bars.push(make_bar(55 * 900_000, 114.5, 121.5, 114.2, 121.0));

        let mut cfg = StrategyConfig {
            auto_enabled: true,
            preset: StrategyPreset::CompoundRollingExp,
            risk: StrategyRiskConfig {
                max_leverage: 10,
                daily_max_drawdown_pct: 25.0,
                ..Default::default()
            },
            ..Default::default()
        };
        cfg.symbols = vec!["SOLUSDT".into()];
        let mut paper = PaperPortfolio::new(1_000.0, 55 * 900_000);
        let open_msg = paper.step_bar("SOLUSDT", &bars, &cfg, 1.0, 55 * 900_000 + 1_000);
        assert!(open_msg.is_some());
        let liq_initial = paper.open_positions[0].liquidation_price;

        // Next bar moves to 127.6 (reaches >= +1.5R for AddPyramid while staying below 4*ATR take-profit ~129.0)
        bars.push(make_bar(56 * 900_000, 121.0, 127.8, 120.8, 127.6));
        let pyr_msg = paper.step_bar("SOLUSDT", &bars, &cfg, 1.0, 56 * 900_000 + 1_000);
        assert!(
            pyr_msg.as_deref().is_some_and(|m| m.contains("加码")),
            "expected pyramid add, got {pyr_msg:?}"
        );
        assert_eq!(paper.open_positions[0].pyramid_count, 1);
        let liq_after_pyramid = paper.open_positions[0].liquidation_price;
        assert!(
            liq_after_pyramid > liq_initial,
            "liquidation_price must be recalculated upward after Long pyramid add: before={liq_initial}, after={liq_after_pyramid}"
        );

        // Same bar again must NOT pyramid a second time
        let dup_pyr = paper.step_bar("SOLUSDT", &bars, &cfg, 1.0, 56 * 900_000 + 31_000);
        assert!(dup_pyr.is_none());
        assert_eq!(paper.open_positions[0].pyramid_count, 1);

        // Crash bar breaches recalculated liquidation_price (raise stop? keep stop below liq or verify liq checked before stop)
        // Here liquidation_price (~112.4) is above stop? Even if stop is higher, force stop below liq to isolate liq check:
        paper.open_positions[0].stop_price = liq_after_pyramid * 0.9;
        bars.push(make_bar(
            57 * 900_000,
            131.0,
            131.2,
            liq_after_pyramid - 1.0,
            liq_after_pyramid - 0.5,
        ));
        let liq_msg = paper.step_bar("SOLUSDT", &bars, &cfg, 1.0, 57 * 900_000 + 1_000);
        assert!(
            liq_msg.as_deref().is_some_and(|m| m.contains("强平")),
            "expected liquidation trigger, got {liq_msg:?}"
        );
        assert!(paper.open_positions.is_empty());
        assert!(paper.closed_trades[0].close_reason.contains("强平"));
    }

    #[test]
    fn test_paper_round_trip_fee_reconciles_equity_and_trade_pnl() {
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
        paper
            .step_bar("SOLUSDT", &bars, &cfg, 1.0, 55 * 900_000 + 1_000)
            .expect("open");
        let pos = paper.open_positions[0].clone();

        // Exit with micro gross gain (~0.075% after exit slippage): beats 1x close fee (0.05%)
        // but loses after round-trip open+close fees (0.10%)!
        let raw_exit = pos.entry_price * 1.00105;
        paper.close_symbol_position("SOLUSDT", raw_exit, "微利测试平仓", 55 * 900_000 + 2_000);

        assert_eq!(paper.closed_trades.len(), 1);
        let trade = &paper.closed_trades[0];
        let close_only_fee = trade.exit_price * trade.qty * TAKER_FEE_RATE;
        assert!(
            trade.fee_usdt > close_only_fee * 1.5,
            "fee_usdt must include entry + exit fees, got {} vs close_only {}",
            trade.fee_usdt,
            close_only_fee
        );
        assert!(
            trade.pnl_usdt < 0.0,
            "micro-profit not covering round-trip fee must be net negative, got {}",
            trade.pnl_usdt
        );
        assert!(
            (paper.equity_usdt - paper.initial_capital_usdt - trade.pnl_usdt).abs() < 1e-6,
            "equity delta ({}) must equal recorded pnl_usdt ({})",
            paper.equity_usdt - paper.initial_capital_usdt,
            trade.pnl_usdt
        );
    }

    #[test]
    fn test_legacy_paper_portfolio_json_deserializes_and_skips_preopen_wick() {
        let legacy_json = r#"{
            "initial_capital_usdt": 1000.0,
            "available_margin_usdt": 799.5,
            "equity_usdt": 1000.0,
            "daily_anchor_equity_usdt": 1000.0,
            "last_day_bucket": 572,
            "circuit_breaker_reason": null,
            "kill_switch_triggered": false,
            "open_positions": [{
                "symbol": "SOLUSDT",
                "side": "Long",
                "qty": 5.0,
                "entry_price": 121.0,
                "mark_price": 121.0,
                "stop_price": 116.0,
                "take_profit_price": 130.0,
                "liquidation_price": 109.0,
                "leverage": 5,
                "margin_used_usdt": 200.0,
                "unrealized_pnl_usdt": 0.0,
                "pyramid_count": 0,
                "opened_at_ms": 49505000
            }],
            "closed_trades": [],
            "last_regime": "Trending"
        }"#;
        let mut paper: PaperPortfolio =
            serde_json::from_str(legacy_json).expect("legacy json must deserialize");
        assert!(paper.is_sane());

        // Feed the bar that closed at 49_500_000 (opened_at_ms = 49_505_000 > close_time_ms)
        let mut bars = Vec::new();
        for i in 0..55 {
            let p = 100.0 + (i as f64) * 0.25;
            bars.push(make_bar(i * 900_000, p - 0.3, p + 0.6, p - 0.6, p));
        }
        let mut last = make_bar(55 * 900_000 - 60_000, 114.5, 121.5, 105.0, 121.0);
        last.close_time_ms = 49_500_000;
        bars.push(last);

        let mut cfg = StrategyConfig {
            auto_enabled: true,
            preset: StrategyPreset::TrendBreakout,
            ..Default::default()
        };
        cfg.symbols = vec!["SOLUSDT".into()];
        let _ = paper.step_bar("SOLUSDT", &bars, &cfg, 1.0, 49_535_000);
        assert_eq!(paper.open_positions.len(), 1, "legacy position opened after bar close must not be stopped out by pre-open wick");
    }

    #[test]
    fn test_paper_portfolio_step_bar_with_spec_uses_authoritative_exchange_spec() {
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
        cfg.symbols = vec!["CUSTOMUSDT".into()];
        let custom_spec = SymbolTradeSpec {
            symbol: "CUSTOMUSDT".into(),
            base_asset: "CUSTOM".into(),
            quote_asset: "USDT".into(),
            tick_size: 0.01,
            step_size: 2.0,
            min_qty: 2.0,
            min_notional: 5.0,
            price_precision: 2,
            quantity_precision: 0,
        };

        let mut paper = PaperPortfolio::new(1_000.0, 55 * 900_000);
        let msg = paper.step_bar_with_spec(
            "CUSTOMUSDT",
            &bars,
            &cfg,
            Some(&custom_spec),
            1.0,
            55 * 900_000,
        );
        assert!(msg.is_some());
        assert_eq!(paper.open_positions.len(), 1);
        let qty = paper.open_positions[0].qty;
        assert!(
            qty >= 2.0 && ((qty / 2.0) - (qty / 2.0).round()).abs() < 1e-9,
            "paper qty {qty} must quantize to authoritative step_size=2.0"
        );
    }
}

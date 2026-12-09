use crate::indicators::{adx_at, atr_series, bollinger_at, donchian_prev, ema_series, rsi_series};
use crate::risk::{EventCatalystBias, EventCatalystConfig, StrategyPreset};
use bcm_core::{KlineBar, PositionSideLabel};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum MarketRegime {
    Trending,
    Ranging,
    ExtremeVolatility,
    Warmup,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum SignalAction {
    Hold,
    OpenLong,
    OpenShort,
    AddPyramid,
    CloseAll,
}

#[derive(Debug, Clone, PartialEq)]
pub struct StrategySignal {
    pub action: SignalAction,
    pub stop_price: Option<f64>,
    pub take_profit_price: Option<f64>,
    pub regime: MarketRegime,
    pub reason: String,
}

fn hold(regime: MarketRegime, reason: impl Into<String>) -> StrategySignal {
    StrategySignal {
        action: SignalAction::Hold,
        stop_price: None,
        take_profit_price: None,
        regime,
        reason: reason.into(),
    }
}

/// Evaluates the strategy on closed history ending at `end_idx` (inclusive).
pub fn evaluate_signal_at(
    preset: StrategyPreset,
    bars: &[KlineBar],
    end_idx: usize,
    open_side: Option<PositionSideLabel>,
    unrealized_r: f64,
    pyramid_count: u32,
) -> StrategySignal {
    evaluate_signal_at_with_event(
        preset,
        bars,
        end_idx,
        open_side,
        unrealized_r,
        pyramid_count,
        None,
    )
}

/// Evaluates the strategy with optional event-driven catalyst & macro pause context.
pub fn evaluate_signal_at_with_event(
    preset: StrategyPreset,
    bars: &[KlineBar],
    end_idx: usize,
    open_side: Option<PositionSideLabel>,
    unrealized_r: f64,
    pyramid_count: u32,
    event_cfg: Option<&EventCatalystConfig>,
) -> StrategySignal {
    if bars.is_empty() || end_idx >= bars.len() || end_idx < 52 {
        return hold(MarketRegime::Warmup, "K线样本不足，等待预热");
    }

    let closes: Vec<f64> = bars[..=end_idx].iter().map(|b| b.close).collect();
    let ema20_vec = ema_series(&closes, 20);
    let ema50_vec = ema_series(&closes, 50);
    let atr_vec = atr_series(&bars[..=end_idx], 14);
    let rsi_vec = rsi_series(&bars[..=end_idx], 14);

    let (Some(ema20), Some(ema50), Some(atr), Some(rsi)) = (
        ema20_vec[end_idx],
        ema50_vec[end_idx],
        atr_vec[end_idx],
        rsi_vec[end_idx],
    ) else {
        return hold(MarketRegime::Warmup, "指标计算预热中");
    };

    let bar = &bars[end_idx];
    let prev_bar = &bars[end_idx - 1];
    let atr_pct = (atr / bar.close.max(1e-9)) * 100.0;
    let adx = adx_at(&bars[..=end_idx], end_idx, 14).unwrap_or(20.0);

    let regime = if atr_pct > 4.0 {
        MarketRegime::ExtremeVolatility
    } else if adx >= 22.0 {
        MarketRegime::Trending
    } else {
        MarketRegime::Ranging
    };

    // Guardrail: avoid opening fresh positions during chaotic volatility spikes except experimental rolling
    if open_side.is_none()
        && matches!(preset, StrategyPreset::RegimeAdaptive)
        && regime == MarketRegime::ExtremeVolatility
    {
        return hold(regime, format!("波动率过高 (ATR {atr_pct:.2}% > 4%)，回避插针"));
    }

    let active_mode = match preset {
        StrategyPreset::RegimeAdaptive => {
            if regime == MarketRegime::Trending {
                StrategyPreset::TrendBreakout
            } else {
                StrategyPreset::MeanReversion
            }
        }
        other => other,
    };

    match active_mode {
        StrategyPreset::TrendBreakout | StrategyPreset::CompoundRollingExp => {
            let is_rolling = active_mode == StrategyPreset::CompoundRollingExp;
            if let Some(side) = open_side {
                if is_rolling && unrealized_r >= 1.5 && pyramid_count < 2 {
                    let trend_ok = match side {
                        PositionSideLabel::Long => bar.close > ema20 && ema20 > ema50,
                        PositionSideLabel::Short => bar.close < ema20 && ema20 < ema50,
                    };
                    if trend_ok {
                        let new_stop = match side {
                            PositionSideLabel::Long => (bar.close - 1.5 * atr).max(ema20 * 0.995),
                            PositionSideLabel::Short => (bar.close + 1.5 * atr).min(ema20 * 1.005),
                        };
                        return StrategySignal {
                            action: SignalAction::AddPyramid,
                            stop_price: Some(new_stop),
                            take_profit_price: None,
                            regime,
                            reason: format!("浮盈 +{unrealized_r:.2}R 顺势滚仓加码并上移保护"),
                        };
                    }
                }
                let trend_broken = match side {
                    PositionSideLabel::Long => bar.close < ema20 && ema20 < ema50,
                    PositionSideLabel::Short => bar.close > ema20 && ema20 > ema50,
                };
                if trend_broken {
                    return StrategySignal {
                        action: SignalAction::CloseAll,
                        stop_price: None,
                        take_profit_price: None,
                        regime,
                        reason: "趋势均线拐头破坏，主动离场".into(),
                    };
                }
                return hold(regime, "顺势持仓跟踪中");
            }

            let Some((_, prev_high)) = donchian_prev(&bars[..=end_idx], end_idx, 20) else {
                return hold(regime, "唐奇安通道样本不足");
            };
            let (prev_low, _) = donchian_prev(&bars[..=end_idx], end_idx, 20).unwrap();

            if ema20 > ema50 && bar.close > prev_high && rsi < 82.0 {
                let stop = bar.close - 2.0 * atr;
                // Keep fixed take-profit (~3R) strictly beyond 2R partial-breakeven (even after 0.03% entry slippage in ultra-low ATR)
                let tp_dist = (6.0 * atr).max(4.0 * atr + bar.close * 0.0015);
                let tp = bar.close + tp_dist;
                return StrategySignal {
                    action: SignalAction::OpenLong,
                    stop_price: Some(stop),
                    take_profit_price: Some(tp),
                    regime,
                    reason: format!("突破20周期高点 ({prev_high:.2}) 且 EMA20>EMA50，ATR止损"),
                };
            }
            if ema20 < ema50 && bar.close < prev_low && rsi > 18.0 {
                let stop = bar.close + 2.0 * atr;
                let tp_dist = (6.0 * atr).max(4.0 * atr + bar.close * 0.0015);
                let tp = (bar.close - tp_dist).max(1e-8);
                return StrategySignal {
                    action: SignalAction::OpenShort,
                    stop_price: Some(stop),
                    take_profit_price: Some(tp),
                    regime,
                    reason: format!("跌破20周期低点 ({prev_low:.2}) 且 EMA20<EMA50，ATR止损"),
                };
            }
            hold(regime, "等待结构突破")
        }
        StrategyPreset::MeanReversion | StrategyPreset::RegimeAdaptive => {
            let Some((bb_lo, bb_mid, bb_hi)) = bollinger_at(&bars[..=end_idx], end_idx, 20, 2.0)
            else {
                return hold(regime, "布林带样本不足");
            };

            if let Some(side) = open_side {
                let exit_hit = match side {
                    PositionSideLabel::Long => bar.close >= bb_mid && prev_bar.close >= bb_mid,
                    PositionSideLabel::Short => bar.close <= bb_mid && prev_bar.close <= bb_mid,
                };
                if exit_hit {
                    return StrategySignal {
                        action: SignalAction::CloseAll,
                        stop_price: None,
                        take_profit_price: None,
                        regime,
                        reason: "回归布林中轨止盈平仓".into(),
                    };
                }
                return hold(regime, "均值回归持仓等待中轨");
            }

            let touched_lower = prev_bar.low <= bb_lo || bar.low <= bb_lo;
            let touched_upper = prev_bar.high >= bb_hi || bar.high >= bb_hi;

            if touched_lower && rsi <= 34.0 && bar.close > bar.open && bar.close < bb_mid {
                let stop = (bar.low.min(prev_bar.low)) - 0.8 * atr;
                let risk_dist = (bar.close - stop).max(1e-8);
                let min_tp_dist = (2.2 * risk_dist).max(2.0 * risk_dist + bar.close * 0.0015);
                let tp = bb_mid.max(bar.close + min_tp_dist);
                return StrategySignal {
                    action: SignalAction::OpenLong,
                    stop_price: Some(stop),
                    take_profit_price: Some(tp),
                    regime,
                    reason: format!("RSI超卖 ({rsi:.1}) 触及布林下轨 ({bb_lo:.2}) 收阳拐头"),
                };
            }
            if touched_upper && rsi >= 66.0 && bar.close < bar.open && bar.close > bb_mid {
                let stop = (bar.high.max(prev_bar.high)) + 0.8 * atr;
                let risk_dist = (stop - bar.close).max(1e-8);
                let min_tp_dist = (2.2 * risk_dist).max(2.0 * risk_dist + bar.close * 0.0015);
                let tp = bb_mid.min(bar.close - min_tp_dist).max(1e-8);
                return StrategySignal {
                    action: SignalAction::OpenShort,
                    stop_price: Some(stop),
                    take_profit_price: Some(tp),
                    regime,
                    reason: format!("RSI超买 ({rsi:.1}) 触及布林上轨 ({bb_hi:.2}) 收阴拐头"),
                };
            }
            hold(regime, "等待极端偏离拐点")
        }
        StrategyPreset::EventDrivenAoying => {
            if open_side.is_none()
                && event_cfg.is_some_and(|e| e.pause_before_macro_event)
            {
                return hold(regime, "宏观事件夜避险开关生效，等待事件落地");
            }

            let win_start = end_idx.saturating_sub(48);
            let short_idx = end_idx.saturating_sub(12);
            let mut range_low = f64::INFINITY;
            let mut range_high = f64::NEG_INFINITY;
            for b in &bars[win_start..=end_idx] {
                if b.low.is_finite() && b.low < range_low {
                    range_low = b.low;
                }
                if b.high.is_finite() && b.high > range_high {
                    range_high = b.high;
                }
            }
            let span = (range_high - range_low).max(1e-9);
            let pos_pct = (((bar.close - range_low) / span) * 100.0).clamp(0.0, 100.0);
            let short_chg_pct = (bar.close / bars[short_idx].close.max(1e-9) - 1.0) * 100.0;
            let macro_chg_pct = (bar.close / bars[win_start].close.max(1e-9) - 1.0) * 100.0;

            if let Some(side) = open_side {
                let take_profit_exit = match side {
                    PositionSideLabel::Long => {
                        pos_pct >= 78.0 && unrealized_r >= 1.5 && bar.close < bar.open
                    }
                    PositionSideLabel::Short => {
                        pos_pct <= 22.0 && unrealized_r >= 1.5 && bar.close > bar.open
                    }
                };
                if take_profit_exit {
                    let reason = match side {
                        PositionSideLabel::Long => "事件催化兑现冲高回落，落袋离场",
                        PositionSideLabel::Short => "恐慌释放到位止跌反抽，落袋离场",
                    };
                    return StrategySignal {
                        action: SignalAction::CloseAll,
                        stop_price: None,
                        take_profit_price: None,
                        regime,
                        reason: reason.into(),
                    };
                }
                return hold(regime, "事件驱动持仓跟踪中");
            }

            let bias = event_cfg.map(|e| e.bias).unwrap_or(EventCatalystBias::Neutral);
            if macro_chg_pct < -20.0 && bias != EventCatalystBias::Bearish {
                return hold(
                    regime,
                    format!("区间跌幅超20% ({macro_chg_pct:.1}%) 疑似基本面破坏，拒绝盲目接针"),
                );
            }

            let setup_a_panic = bias != EventCatalystBias::Bearish
                && short_chg_pct <= -3.5
                && pos_pct <= 30.0
                && rsi <= 38.0;
            let setup_a_pre = bias == EventCatalystBias::Bullish
                && pos_pct <= 40.0
                && bar.close > bar.open
                && bar.close > prev_bar.close
                && rsi <= 52.0;

            if setup_a_panic || setup_a_pre {
                let raw_stop = bar.low.min(prev_bar.low) - 0.6 * atr;
                let risk_dist = (bar.close - raw_stop).clamp(0.8 * atr, 3.0 * atr);
                let stop = (bar.close - risk_dist).max(1e-8);
                let tp_dist = (2.5 * risk_dist).max(2.0 * risk_dist + bar.close * 0.0015);
                let tp = bar.close + tp_dist;
                let tag = if setup_a_panic {
                    format!("熬鹰接恐慌 (短线 {short_chg_pct:.1}%, 区间分位 {pos_pct:.0}%)")
                } else {
                    format!("事件偏多预期差提前卡位 (分位 {pos_pct:.0}%, RSI {rsi:.1})")
                };
                return StrategySignal {
                    action: SignalAction::OpenLong,
                    stop_price: Some(stop),
                    take_profit_price: Some(tp),
                    regime,
                    reason: tag,
                };
            }

            let setup_b_euphoria = bias != EventCatalystBias::Bullish
                && short_chg_pct >= 5.5
                && pos_pct >= 85.0
                && rsi >= 64.0;
            let setup_b_pre = bias == EventCatalystBias::Bearish
                && pos_pct >= 65.0
                && bar.close < bar.open
                && bar.close < prev_bar.close
                && rsi >= 48.0;

            if setup_b_euphoria || setup_b_pre {
                let raw_stop = bar.high.max(prev_bar.high) + 0.6 * atr;
                let risk_dist = (raw_stop - bar.close).clamp(0.8 * atr, 3.0 * atr);
                let stop = bar.close + risk_dist;
                let tp_dist = (2.5 * risk_dist).max(2.0 * risk_dist + bar.close * 0.0015);
                let tp = (bar.close - tp_dist).max(1e-8);
                let tag = if setup_b_euphoria {
                    format!("熬鹰反亢奋 (短线 +{short_chg_pct:.1}%, 区间分位 {pos_pct:.0}%)")
                } else {
                    format!("事件偏空预期差/利好兑现转空 (分位 {pos_pct:.0}%, RSI {rsi:.1})")
                };
                return StrategySignal {
                    action: SignalAction::OpenShort,
                    stop_price: Some(stop),
                    take_profit_price: Some(tp),
                    regime,
                    reason: tag,
                };
            }

            hold(regime, "等待事件预期差或极端情绪分位触发")
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::indicators::tests::make_bar;

    #[test]
    fn test_trend_breakout_emits_long_signal_on_upside_donchian_break() {
        let mut bars = Vec::new();
        for i in 0..55 {
            let trend = (i as f64) * 0.25;
            let wave = if i % 3 == 0 { -0.7 } else { 0.35 };
            let p = 100.0 + trend + wave;
            bars.push(make_bar(i * 60_000, p - 0.3, p + 0.6, p - 0.6, p));
        }
        // Strong breakout candle above prior 20-bar high
        let last_close = 121.0;
        bars.push(make_bar(55 * 60_000, 114.5, 121.5, 114.2, last_close));

        let sig = evaluate_signal_at(
            StrategyPreset::TrendBreakout,
            &bars,
            bars.len() - 1,
            None,
            0.0,
            0,
        );
        assert_eq!(sig.action, SignalAction::OpenLong);
        assert!(sig.stop_price.unwrap() < last_close);
        assert!(sig.take_profit_price.unwrap() > last_close);
    }

    #[test]
    fn test_compound_rolling_adds_pyramid_only_after_profitable_r() {
        let mut bars = Vec::new();
        for i in 0..56 {
            let p = 100.0 + (i as f64) * 0.5;
            bars.push(make_bar(i * 60_000, p - 0.2, p + 0.5, p - 0.4, p + 0.3));
        }
        let sig = evaluate_signal_at(
            StrategyPreset::CompoundRollingExp,
            &bars,
            bars.len() - 1,
            Some(PositionSideLabel::Long),
            1.8,
            0,
        );
        assert_eq!(sig.action, SignalAction::AddPyramid);
        assert!(sig.stop_price.is_some());
        assert!(sig.take_profit_price.is_none());
    }

    #[test]
    fn test_trend_breakout_take_profit_stays_beyond_2r_after_slippage() {
        let mut bars = Vec::new();
        for i in 0..55 {
            let trend = (i as f64) * 0.25;
            let wave = if i % 3 == 0 { -0.7 } else { 0.35 };
            let p = 100.0 + trend + wave;
            bars.push(make_bar(i * 60_000, p - 0.3, p + 0.6, p - 0.6, p));
        }
        let last_close = 121.0;
        bars.push(make_bar(55 * 60_000, 114.5, 121.5, 114.2, last_close));

        let sig = evaluate_signal_at(
            StrategyPreset::TrendBreakout,
            &bars,
            bars.len() - 1,
            None,
            0.0,
            0,
        );
        assert_eq!(sig.action, SignalAction::OpenLong);
        let stop = sig.stop_price.unwrap();
        let tp = sig.take_profit_price.unwrap();
        let entry_with_slip = last_close * 1.0003;
        let target_2r = entry_with_slip + 2.0 * (entry_with_slip - stop);
        assert!(
            tp > target_2r,
            "TrendBreakout take_profit ({tp}) must sit strictly beyond 2R target ({target_2r})"
        );
    }

    #[test]
    fn test_mean_reversion_take_profit_stays_beyond_2r_in_low_atr() {
        let mut bars = Vec::new();
        for i in 0..55 {
            let p = 100.0 + (i % 4) as f64 * 0.01;
            bars.push(make_bar(i * 60_000, p, p + 0.015, p - 0.015, p));
        }
        // Oversold sharp dip in ultra-low ATR regime
        bars.push(make_bar(55 * 60_000, 100.0, 100.0, 99.88, 99.89));
        bars.push(make_bar(56 * 60_000, 99.88, 99.90, 99.875, 99.895));

        let sig = evaluate_signal_at(
            StrategyPreset::MeanReversion,
            &bars,
            bars.len() - 1,
            None,
            0.0,
            0,
        );
        assert_eq!(sig.action, SignalAction::OpenLong);
        let stop = sig.stop_price.unwrap();
        let tp = sig.take_profit_price.unwrap();
        let last_close = bars.last().unwrap().close;
        let entry_with_slip = last_close * 1.0003;
        let target_2r = entry_with_slip + 2.0 * (entry_with_slip - stop);
        assert!(
            tp > target_2r,
            "MeanReversion take_profit ({tp}) must sit strictly beyond 2R target ({target_2r})"
        );
    }

    #[test]
    fn test_event_driven_aoying_panic_catch_logic_break_and_macro_pause() {
        // 1. Setup A panic-catch long after >=3.5% drop into bottom <=30% range
        let mut bars = Vec::new();
        for i in 0..48 {
            let p = 100.0 + ((i % 6) as f64) * 0.4;
            bars.push(make_bar(i * 60_000, p - 0.1, p + 0.3, p - 0.3, p));
        }
        // Sharp 6% panic flush over last 8 bars (<= 20% total drop)
        for j in 0..8 {
            let p = 100.5 - (j as f64) * 0.78;
            bars.push(make_bar((48 + j) * 60_000, p + 0.3, p + 0.4, p - 0.3, p));
        }

        let sig_long = evaluate_signal_at_with_event(
            StrategyPreset::EventDrivenAoying,
            &bars,
            bars.len() - 1,
            None,
            0.0,
            0,
            Some(&EventCatalystConfig::default()),
        );
        assert_eq!(sig_long.action, SignalAction::OpenLong);
        assert!(sig_long.stop_price.unwrap() < bars.last().unwrap().close);

        // 2. Macro event night pause blocks opening new positions
        let paused = EventCatalystConfig {
            catalyst_note: "FOMC".into(),
            bias: EventCatalystBias::Neutral,
            pause_before_macro_event: true,
        };
        let sig_paused = evaluate_signal_at_with_event(
            StrategyPreset::EventDrivenAoying,
            &bars,
            bars.len() - 1,
            None,
            0.0,
            0,
            Some(&paused),
        );
        assert_eq!(sig_paused.action, SignalAction::Hold);

        // 3. >20% collapse across lookback window triggers logic-break filter (rejects knife catch)
        let mut crash_bars = Vec::new();
        for i in 0..55 {
            let p = if i < 20 { 130.0 } else { 100.0 - ((i - 20) as f64) * 0.65 };
            crash_bars.push(make_bar(i * 60_000, p + 0.2, p + 0.4, p - 0.4, p));
        }
        let sig_crash = evaluate_signal_at_with_event(
            StrategyPreset::EventDrivenAoying,
            &crash_bars,
            crash_bars.len() - 1,
            None,
            0.0,
            0,
            None,
        );
        assert_eq!(sig_crash.action, SignalAction::Hold);
        assert!(sig_crash.reason.contains("基本面破坏"));
    }

    #[test]
    fn test_event_driven_aoying_euphoria_short_and_bullish_pre_fermentation() {
        // 1. Setup B euphoria fade short after >=5.5% spike into top >=85% range
        let mut up_bars = Vec::new();
        for i in 0..48 {
            let p = 100.0 + ((i % 4) as f64) * 0.2;
            up_bars.push(make_bar(i * 60_000, p - 0.1, p + 0.2, p - 0.2, p));
        }
        for j in 0..8 {
            let p = 100.5 + (j as f64) * 0.95;
            up_bars.push(make_bar((48 + j) * 60_000, p - 0.3, p + 0.4, p - 0.4, p));
        }
        let sig_short = evaluate_signal_at_with_event(
            StrategyPreset::EventDrivenAoying,
            &up_bars,
            up_bars.len() - 1,
            None,
            0.0,
            0,
            None,
        );
        assert_eq!(sig_short.action, SignalAction::OpenShort);
        assert!(sig_short.stop_price.unwrap() > up_bars.last().unwrap().close);

        // 2. Bullish bias pre-fermentation reversal candle near bottom <=40% triggers OpenLong
        let mut bull_bars = Vec::new();
        for i in 0..53 {
            let p = if i < 25 { 104.0 } else { 101.0 + ((i % 3) as f64) * 0.15 };
            bull_bars.push(make_bar(i * 60_000, p, p + 0.2, p - 0.2, p));
        }
        bull_bars.push(make_bar(53 * 60_000, 101.0, 101.1, 100.1, 100.2));
        bull_bars.push(make_bar(54 * 60_000, 100.2, 101.4, 100.1, 101.3));
        let bull_cfg = EventCatalystConfig {
            catalyst_note: "MU buyback restriction lifted".into(),
            bias: EventCatalystBias::Bullish,
            pause_before_macro_event: false,
        };
        let sig_bull = evaluate_signal_at_with_event(
            StrategyPreset::EventDrivenAoying,
            &bull_bars,
            bull_bars.len() - 1,
            None,
            0.0,
            0,
            Some(&bull_cfg),
        );
        assert_eq!(sig_bull.action, SignalAction::OpenLong);
    }
}

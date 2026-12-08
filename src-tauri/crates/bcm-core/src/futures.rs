use crate::{PositionSideLabel, TraderPosition};
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct KlineBar {
    #[ts(type = "number")]
    pub open_time_ms: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
    #[ts(type = "number")]
    pub close_time_ms: i64,
    pub quote_volume: f64,
    pub is_closed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderBookLevel {
    pub price: f64,
    pub qty: f64,
    pub total: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct OrderBookSnapshot {
    pub symbol: String,
    pub asks: Vec<OrderBookLevel>,
    pub bids: Vec<OrderBookLevel>,
    #[ts(type = "number")]
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct PublicTradeTick {
    #[ts(type = "number")]
    pub id: i64,
    pub symbol: String,
    pub price: f64,
    pub qty: f64,
    pub is_buyer_maker: bool,
    #[ts(type = "number")]
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct FuturesMarkPriceUpdate {
    pub symbol: String,
    pub mark_price: f64,
    pub index_price: f64,
    pub funding_rate_pct: Option<f64>,
    #[ts(type = "number")]
    pub next_funding_time_ms: i64,
    #[ts(type = "number")]
    pub event_time_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct SymbolTradeSpec {
    pub symbol: String,
    pub base_asset: String,
    pub quote_asset: String,
    pub tick_size: f64,
    pub step_size: f64,
    pub min_qty: f64,
    pub min_notional: f64,
    pub price_precision: u32,
    pub quantity_precision: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CopySizingInput {
    pub user_capital_usdt: f64,
    pub trader_margin_balance_usdt: f64,
    pub trader_position_notional_usdt: Option<f64>,
    pub trader_effective_leverage: f64,
    pub copy_ratio: f64,
    pub ref_price: f64,
    pub stop_loss_pct: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct CopySizingResult {
    pub suggested_qty: f64,
    pub suggested_notional_usdt: f64,
    pub stop_loss_risk_usdt: f64,
    pub stop_loss_capital_pct: f64,
    pub effective_ratio_leverage: f64,
    pub below_min_notional: bool,
    pub warning: Option<String>,
}

pub fn default_symbol_trade_spec(symbol: &str) -> SymbolTradeSpec {
    let sym = symbol.trim().to_ascii_uppercase();
    let quote_asset = if sym.ends_with("USDC") {
        "USDC".to_string()
    } else {
        "USDT".to_string()
    };
    let base_asset = sym
        .strip_suffix(&quote_asset)
        .unwrap_or(&sym)
        .to_string();

    match sym.as_str() {
        "BTCUSDT" | "BTCUSDC" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.1,
            step_size: 0.001,
            min_qty: 0.001,
            min_notional: 50.0,
            price_precision: 1,
            quantity_precision: 3,
        },
        "ETHUSDT" | "ETHUSDC" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.01,
            step_size: 0.001,
            min_qty: 0.001,
            min_notional: 20.0,
            price_precision: 2,
            quantity_precision: 3,
        },
        "SOLUSDT" | "BNBUSDT" | "CLUSDT" | "MUUSDT" | "SNDKUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.01,
            step_size: 0.01,
            min_qty: 0.01,
            min_notional: 5.0,
            price_precision: 2,
            quantity_precision: 2,
        },
        "DOGEUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.00001,
            step_size: 1.0,
            min_qty: 1.0,
            min_notional: 5.0,
            price_precision: 5,
            quantity_precision: 0,
        },
        "XRPUSDT" | "SUIUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.0001,
            step_size: 0.1,
            min_qty: 0.1,
            min_notional: 5.0,
            price_precision: 4,
            quantity_precision: 1,
        },
        "1000PEPEUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.0000001,
            step_size: 1.0,
            min_qty: 1.0,
            min_notional: 5.0,
            price_precision: 7,
            quantity_precision: 0,
        },
        _ => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.001,
            step_size: 0.1,
            min_qty: 0.1,
            min_notional: 5.0,
            price_precision: 3,
            quantity_precision: 1,
        },
    }
}

pub fn quantize_to_step(value: f64, step: f64, precision: u32) -> f64 {
    if !value.is_finite() || value <= 0.0 {
        return 0.0;
    }
    let factor = 10_f64.powi(precision.min(10) as i32);
    if !step.is_finite() || step <= 0.0 {
        return ((value * factor).floor()) / factor;
    }
    let steps = ((value / step) + 1e-12).floor();
    let quantized = steps * step;
    (quantized * factor).round() / factor
}

pub fn calculate_copy_sizing(
    input: &CopySizingInput,
    spec: &SymbolTradeSpec,
) -> CopySizingResult {
    if !input.user_capital_usdt.is_finite()
        || input.user_capital_usdt <= 0.0
        || !input.ref_price.is_finite()
        || input.ref_price <= 0.0
        || !input.copy_ratio.is_finite()
        || input.copy_ratio <= 0.0
    {
        return CopySizingResult {
            suggested_qty: 0.0,
            suggested_notional_usdt: 0.0,
            stop_loss_risk_usdt: 0.0,
            stop_loss_capital_pct: 0.0,
            effective_ratio_leverage: 0.0,
            below_min_notional: true,
            warning: Some("请输入大于 0 的参考本金与有效行情价格".into()),
        };
    }

    let target_leverage = match input.trader_position_notional_usdt {
        Some(pos_notional)
            if pos_notional.is_finite()
                && pos_notional > 0.0
                && input.trader_margin_balance_usdt.is_finite()
                && input.trader_margin_balance_usdt > 0.0 =>
        {
            pos_notional / input.trader_margin_balance_usdt
        }
        _ => {
            if input.trader_effective_leverage.is_finite() && input.trader_effective_leverage > 0.0
            {
                input.trader_effective_leverage
            } else {
                1.0
            }
        }
    };

    let raw_notional = input.user_capital_usdt * input.copy_ratio * target_leverage;
    let raw_qty = raw_notional / input.ref_price;
    let suggested_qty = quantize_to_step(raw_qty, spec.step_size, spec.quantity_precision);
    let suggested_notional_usdt = suggested_qty * input.ref_price;

    let sl_pct = if input.stop_loss_pct.is_finite() && input.stop_loss_pct > 0.0 {
        input.stop_loss_pct
    } else {
        0.0
    };
    let stop_loss_risk_usdt = suggested_notional_usdt * (sl_pct / 100.0);
    let stop_loss_capital_pct = (stop_loss_risk_usdt / input.user_capital_usdt) * 100.0;
    let effective_ratio_leverage = suggested_notional_usdt / input.user_capital_usdt;

    let below_min_notional =
        suggested_qty < spec.min_qty || suggested_notional_usdt < spec.min_notional;
    let warning = if below_min_notional {
        Some(format!(
            "低于 {} 最小下单要求 (最小数量 {} {} / 最小名义价值 {} USDT)，请调高本金或跟单比例",
            spec.symbol, spec.min_qty, spec.base_asset, spec.min_notional
        ))
    } else {
        None
    };

    CopySizingResult {
        suggested_qty,
        suggested_notional_usdt,
        stop_loss_risk_usdt,
        stop_loss_capital_pct,
        effective_ratio_leverage,
        below_min_notional,
        warning,
    }
}

pub fn estimate_position_liquidation_price(
    pos: &TraderPosition,
    effective_leverage: Option<f64>,
) -> Option<f64> {
    if !pos.entry_price.is_finite() || pos.entry_price <= 0.0 {
        return None;
    }
    let lev = pos
        .leverage
        .map(|l| l as f64)
        .filter(|&l| l.is_finite() && l > 0.0)
        .or_else(|| effective_leverage.filter(|l| l.is_finite() && *l > 0.0))?;
    let mmr = 0.004_f64;
    let dist = (1.0 / lev - mmr).max(0.002);
    match pos.side {
        PositionSideLabel::Long => Some((pos.entry_price * (1.0 - dist)).max(0.0)),
        PositionSideLabel::Short => Some(pos.entry_price * (1.0 + dist)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_copy_sizing_respects_step_size_min_notional_and_stop_loss_risk() {
        let btc_spec = default_symbol_trade_spec("BTCUSDT");
        // Trader margin = 100,000 USDT, position notional = 500,000 USDT (5x on BTC)
        // User capital = 10,000 USDT, copy_ratio = 0.5 -> target notional = 10,000 * 0.5 * 5 = 25,000 USDT
        // At ref_price = 96,420.5 -> raw_qty = 0.259281... -> quantized to 0.001 step = 0.259 BTC
        // actual notional = 0.259 * 96,420.5 = 24,972.9095 USDT
        // 2% stop-loss -> risk = 499.45819 USDT (4.99458% of user capital)
        let res = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 10_000.0,
                trader_margin_balance_usdt: 100_000.0,
                trader_position_notional_usdt: Some(500_000.0),
                trader_effective_leverage: 4.74,
                copy_ratio: 0.5,
                ref_price: 96_420.5,
                stop_loss_pct: 2.0,
            },
            &btc_spec,
        );
        assert!((res.suggested_qty - 0.259).abs() < 1e-9);
        assert!((res.suggested_notional_usdt - 0.259 * 96_420.5).abs() < 1e-4);
        assert!((res.stop_loss_risk_usdt - (0.259 * 96_420.5 * 0.02)).abs() < 1e-4);
        assert!((res.stop_loss_capital_pct - 4.99458).abs() < 1e-2);
        assert!(!res.below_min_notional);
        assert!(res.warning.is_none());

        // Tiny capital -> below BTCUSDT min_notional (50 USDT) must warn without bumping leverage
        let tiny = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 20.0,
                trader_margin_balance_usdt: 100_000.0,
                trader_position_notional_usdt: Some(200_000.0),
                trader_effective_leverage: 2.0,
                copy_ratio: 0.5,
                ref_price: 96_420.5,
                stop_loss_pct: 2.0,
            },
            &btc_spec,
        );
        assert!(tiny.below_min_notional);
        assert!(tiny.warning.as_deref().unwrap_or("").contains("最小下单"));
    }

    #[test]
    fn test_default_symbol_trade_spec_matches_live_exchange_info() {
        let btc = default_symbol_trade_spec("BTCUSDT");
        assert_eq!(btc.min_notional, 50.0);
        assert_eq!(btc.tick_size, 0.1);
        assert_eq!(btc.step_size, 0.001);

        let doge = default_symbol_trade_spec("DOGEUSDT");
        assert!((doge.tick_size - 0.00001).abs() < 1e-12);
        assert_eq!(doge.price_precision, 5);
        assert_eq!(doge.step_size, 1.0);
        assert_eq!(doge.quantity_precision, 0);

        for sym in ["XRPUSDT", "SUIUSDT"] {
            let s = default_symbol_trade_spec(sym);
            assert!((s.tick_size - 0.0001).abs() < 1e-12);
            assert_eq!(s.price_precision, 4);
            assert!((s.step_size - 0.1).abs() < 1e-12);
            assert!((s.min_qty - 0.1).abs() < 1e-12);
            assert_eq!(s.quantity_precision, 1);
        }

        for sym in ["CLUSDT", "MUUSDT", "SNDKUSDT"] {
            let s = default_symbol_trade_spec(sym);
            assert!((s.tick_size - 0.01).abs() < 1e-12);
            assert_eq!(s.price_precision, 2);
            assert!((s.step_size - 0.01).abs() < 1e-12);
            assert!((s.min_qty - 0.01).abs() < 1e-12);
            assert_eq!(s.quantity_precision, 2);
        }

        let pepe = default_symbol_trade_spec("1000PEPEUSDT");
        assert!((pepe.tick_size - 0.0000001).abs() < 1e-12);
        assert_eq!(pepe.price_precision, 7);
        assert_eq!(pepe.step_size, 1.0);
        assert_eq!(pepe.quantity_precision, 0);
    }

    #[test]
    fn test_estimate_position_liquidation_price_for_long_and_short() {
        let long_pos = TraderPosition {
            symbol: "BTCUSDT".into(),
            side: PositionSideLabel::Long,
            qty: 14.0,
            entry_price: 93_800.0,
            mark_price: 96_420.5,
            unrealized_pnl: 36_687.0,
            roe_pct: 139.6,
            leverage: Some(50),
            leverage_inferred: true,
            is_hidden_penetrated: true,
        };
        let liq_long =
            estimate_position_liquidation_price(&long_pos, Some(4.74)).expect("long liq");
        // 50x -> 1/50 - 0.004 = 1.6% below entry -> 93800 * (1 - 0.016) = 92,299.2
        assert!((liq_long - 92_299.2).abs() < 1.0);

        let short_pos = TraderPosition {
            symbol: "ETHUSDT".into(),
            side: PositionSideLabel::Short,
            qty: 100.0,
            entry_price: 3_500.0,
            mark_price: 3_450.0,
            unrealized_pnl: 5_000.0,
            roe_pct: 28.5,
            leverage: None,
            leverage_inferred: false,
            is_hidden_penetrated: false,
        };
        // Falls back to effective_leverage = 10x -> 1/10 - 0.004 = 9.6% above entry -> 3836.0
        let liq_short =
            estimate_position_liquidation_price(&short_pos, Some(10.0)).expect("short liq");
        assert!((liq_short - 3_836.0).abs() < 1.0);
    }
}

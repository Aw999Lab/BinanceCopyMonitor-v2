use crate::{PositionSideLabel, TraderPosition};
use serde::{Deserialize, Serialize};
#[cfg(feature = "ts-export")]
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct KlineBar {
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub open_time_ms: i64,
    pub open: f64,
    pub high: f64,
    pub low: f64,
    pub close: f64,
    pub volume: f64,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub close_time_ms: i64,
    pub quote_volume: f64,
    pub is_closed: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct OrderBookLevel {
    pub price: f64,
    pub qty: f64,
    pub total: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct OrderBookSnapshot {
    pub symbol: String,
    pub asks: Vec<OrderBookLevel>,
    pub bids: Vec<OrderBookLevel>,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct PublicTradeTick {
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub id: i64,
    pub symbol: String,
    pub price: f64,
    pub qty: f64,
    pub is_buyer_maker: bool,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub timestamp_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct FuturesMarkPriceUpdate {
    pub symbol: String,
    pub mark_price: f64,
    pub index_price: f64,
    pub funding_rate_pct: Option<f64>,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub next_funding_time_ms: i64,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub event_time_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct SymbolTradeSpec {
    pub symbol: String,
    pub base_asset: String,
    pub quote_asset: String,
    pub tick_size: f64,
    pub step_size: f64,
    pub min_qty: f64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub max_qty: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub market_step_size: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub market_min_qty: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub market_max_qty: Option<f64>,
    pub min_notional: f64,
    pub price_precision: u32,
    pub quantity_precision: u32,
}

impl Default for SymbolTradeSpec {
    fn default() -> Self {
        Self {
            symbol: String::new(),
            base_asset: String::new(),
            quote_asset: "USDT".to_string(),
            tick_size: 0.01,
            step_size: 0.001,
            min_qty: 0.001,
            max_qty: None,
            market_step_size: None,
            market_min_qty: None,
            market_max_qty: None,
            min_notional: 5.0,
            price_precision: 2,
            quantity_precision: 3,
        }
    }
}

impl SymbolTradeSpec {
    /// Effective step size for `MARKET` orders (`max(LOT_SIZE.stepSize, MARKET_LOT_SIZE.stepSize)`).
    pub fn effective_market_step_size(&self) -> f64 {
        let lot_step = if self.step_size.is_finite() && self.step_size > 0.0 {
            self.step_size
        } else {
            0.0
        };
        match self.market_step_size.filter(|v| v.is_finite() && *v > 0.0) {
            Some(mkt_step) if lot_step > 0.0 => mkt_step.max(lot_step),
            Some(mkt_step) => mkt_step,
            None => self.step_size,
        }
    }

    /// Effective minimum quantity for `MARKET` orders (`max(LOT_SIZE.minQty, MARKET_LOT_SIZE.minQty)`).
    pub fn effective_market_min_qty(&self) -> f64 {
        let lot_min = if self.min_qty.is_finite() && self.min_qty > 0.0 {
            self.min_qty
        } else {
            0.0
        };
        match self.market_min_qty.filter(|v| v.is_finite() && *v > 0.0) {
            Some(mkt_min) => mkt_min.max(lot_min),
            None => lot_min,
        }
    }

    /// Effective maximum quantity for `MARKET` orders (`min(LOT_SIZE.maxQty, MARKET_LOT_SIZE.maxQty)`).
    pub fn effective_market_max_qty(&self) -> Option<f64> {
        match (
            self.max_qty.filter(|v| v.is_finite() && *v > 0.0),
            self.market_max_qty.filter(|v| v.is_finite() && *v > 0.0),
        ) {
            (Some(lot_max), Some(mkt_max)) => Some(lot_max.min(mkt_max)),
            (Some(lot_max), None) => Some(lot_max),
            (None, Some(mkt_max)) => Some(mkt_max),
            (None, None) => None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct CopySizingInput {
    pub user_capital_usdt: f64,
    pub trader_margin_balance_usdt: f64,
    pub trader_position_notional_usdt: Option<f64>,
    pub trader_effective_leverage: f64,
    pub copy_ratio: f64,
    pub ref_price: f64,
    pub stop_loss_pct: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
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
            max_qty: Some(1000.0),
            market_step_size: Some(0.001),
            market_min_qty: Some(0.001),
            market_max_qty: Some(120.0),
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
            max_qty: Some(10000.0),
            market_step_size: Some(0.001),
            market_min_qty: Some(0.001),
            market_max_qty: Some(2000.0),
            min_notional: 20.0,
            price_precision: 2,
            quantity_precision: 3,
        },
        "BCHUSDT" | "LTCUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.01,
            step_size: 0.001,
            min_qty: 0.001,
            min_notional: 20.0,
            price_precision: 2,
            quantity_precision: 3,
            ..Default::default()
        },
        "ETCUSDT" | "LINKUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.001,
            step_size: 0.01,
            min_qty: 0.01,
            min_notional: 20.0,
            price_precision: 3,
            quantity_precision: 2,
            ..Default::default()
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
            ..Default::default()
        },
        "DOGEUSDT" | "1000FLOKIUSDT" | "1000LUNCUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.00001,
            step_size: 1.0,
            min_qty: 1.0,
            min_notional: 5.0,
            price_precision: 5,
            quantity_precision: 0,
            ..Default::default()
        },
        "XRPUSDT" | "SUIUSDT" | "WIFUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.0001,
            step_size: 0.1,
            min_qty: 0.1,
            min_notional: 5.0,
            price_precision: 4,
            quantity_precision: 1,
            ..Default::default()
        },
        "1000SHIBUSDT" | "1000BONKUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.000001,
            step_size: 1.0,
            min_qty: 1.0,
            min_notional: 5.0,
            price_precision: 6,
            quantity_precision: 0,
            ..Default::default()
        },
        "1000PEPEUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.0000001,
            step_size: 1.0,
            min_qty: 1.0,
            max_qty: Some(800_000_000.0),
            market_step_size: Some(1.0),
            market_min_qty: Some(1.0),
            market_max_qty: Some(100_000_000.0),
            min_notional: 5.0,
            price_precision: 7,
            quantity_precision: 0,
        },
        "NEIROUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.0000001,
            step_size: 1.0,
            min_qty: 1.0,
            min_notional: 5.0,
            price_precision: 7,
            quantity_precision: 0,
            ..Default::default()
        },
        "PEPEUSDT" | "BONKUSDT" | "SHIBUSDT" => SymbolTradeSpec {
            symbol: sym,
            base_asset,
            quote_asset,
            tick_size: 0.00000001,
            step_size: 1.0,
            min_qty: 1.0,
            min_notional: 5.0,
            price_precision: 8,
            quantity_precision: 0,
            ..Default::default()
        },
        _ => {
            if let Some(contract_size) = coin_m_contract_size_usd(&sym) {
                let coin_base = sym
                    .split_once('_')
                    .map(|(pair, _)| pair.strip_suffix("USD").unwrap_or(pair))
                    .filter(|b| !b.is_empty())
                    .unwrap_or(base_asset.as_str())
                    .to_string();
                let tick_size = if coin_base == "BTC" { 0.1 } else { 0.01 };
                let price_precision = if coin_base == "BTC" { 1 } else { 2 };
                SymbolTradeSpec {
                    symbol: sym,
                    base_asset: coin_base,
                    quote_asset: "USD".to_string(),
                    tick_size,
                    step_size: 1.0,
                    min_qty: 1.0,
                    min_notional: contract_size,
                    price_precision,
                    quantity_precision: 0,
                    ..Default::default()
                }
            } else {
                SymbolTradeSpec {
                    symbol: sym,
                    base_asset,
                    quote_asset,
                    tick_size: 0.001,
                    step_size: 0.1,
                    min_qty: 0.1,
                    min_notional: 5.0,
                    price_precision: 3,
                    quantity_precision: 1,
                    ..Default::default()
                }
            }
        }
    }
}

/// Returns the fixed USD face value per contract if `symbol` is a Binance COIN-M
/// inverse contract (`*USD_PERP` or `*USD_YYMMDD`), where `qty` is in contracts.
pub fn coin_m_contract_size_usd(symbol: &str) -> Option<f64> {
    let upper = symbol.trim().to_ascii_uppercase();
    let (pair, suffix) = upper.split_once('_')?;
    let valid_suffix =
        suffix == "PERP" || (suffix.len() == 6 && suffix.bytes().all(|b| b.is_ascii_digit()));
    if !valid_suffix {
        return None;
    }
    if !pair.ends_with("USD")
        || pair.len() <= 3
        || matches!(pair, "BUSD" | "TUSD" | "FDUSD" | "USDT" | "USDC" | "USDS")
    {
        return None;
    }
    if pair == "BTCUSD" {
        Some(100.0)
    } else {
        Some(10.0)
    }
}

/// Computes notional USD value for a futures fill/liquidation tick:
/// COIN-M inverse contracts multiply contract count by fixed USD face value (`100` for BTC, `10` otherwise),
/// while linear USD-M contracts multiply `price * qty`.
pub fn compute_futures_notional_usdt(symbol: &str, price: f64, qty: f64) -> f64 {
    if let Some(contract_size) = coin_m_contract_size_usd(symbol) {
        qty * contract_size
    } else {
        price * qty
    }
}

/// Format a numeric price to an exact fixed decimal precision with thousands separators.
pub fn format_by_precision(val: f64, precision: u32) -> String {
    if !val.is_finite() {
        return "--".to_string();
    }
    let digits = precision.min(10) as usize;
    let abs = val.abs();
    let raw = format!("{abs:.digits$}");
    let is_neg = val.is_sign_negative() && raw.bytes().any(|b| matches!(b, b'1'..=b'9'));
    let (int_part, frac_part) = match raw.split_once('.') {
        Some((i, f)) => (i, Some(f)),
        None => (raw.as_str(), None),
    };
    let mut rev_grouped = String::with_capacity(int_part.len() + int_part.len() / 3);
    for (idx, ch) in int_part.chars().rev().enumerate() {
        if idx > 0 && idx % 3 == 0 {
            rev_grouped.push(',');
        }
        rev_grouped.push(ch);
    }
    let int_grouped: String = rev_grouped.chars().rev().collect();
    let mut out = String::with_capacity(
        usize::from(is_neg) + int_grouped.len() + frac_part.map_or(0, |f| 1 + f.len()),
    );
    if is_neg {
        out.push('-');
    }
    out.push_str(&int_grouped);
    if let Some(frac) = frac_part {
        out.push('.');
        out.push_str(frac);
    }
    out
}

/// Derive consistent fixed decimal digits by price magnitude (and optional symbol spec floor)
/// so trailing zeros are preserved and low-price coins (e.g. KATUSDT, CKBUSDT) keep full precision.
pub fn smart_price_decimals(val: f64, symbol: Option<&str>) -> u32 {
    let abs = if val.is_finite() { val.abs() } else { 1000.0 };
    let mag_decimals = if abs >= 100.0 {
        2
    } else if abs >= 1.0 {
        4
    } else if abs >= 0.01 {
        5
    } else if abs >= 0.001 {
        6
    } else if abs >= 0.0001 {
        7
    } else {
        8
    };
    if let Some(clean_sym) = symbol.map(str::trim).filter(|s| !s.is_empty()) {
        mag_decimals.max(default_symbol_trade_spec(clean_sym).price_precision)
    } else {
        mag_decimals
    }
}

/// Format a price with fixed magnitude-based (or explicitly shared) decimal precision.
pub fn format_smart_price(
    val: f64,
    decimals_override: Option<u32>,
    symbol: Option<&str>,
) -> String {
    if !val.is_finite() {
        return "--".to_string();
    }
    let digits = decimals_override.unwrap_or_else(|| smart_price_decimals(val, symbol));
    format_by_precision(val, digits)
}

pub const MAX_COPY_CAPITAL_USDT: f64 = 1_000_000_000.0;
pub const MAX_COPY_RATIO: f64 = 100.0;
pub const MAX_COPY_TARGET_LEVERAGE: f64 = 200.0;
pub const MAX_STOP_LOSS_PCT: f64 = 100.0;
pub const MAX_STEP_PRECISION: u32 = 24;

/// Validates that a copy ratio is finite and within `(0.0, MAX_COPY_RATIO]`.
pub fn validate_copy_ratio(copy_ratio: f64) -> Result<f64, &'static str> {
    if !copy_ratio.is_finite() || copy_ratio <= 0.0 || copy_ratio > MAX_COPY_RATIO {
        Err("跟单比例须在 0 到 100 之间")
    } else {
        Ok(copy_ratio)
    }
}

pub fn decimals_from_step(step: f64) -> u32 {
    if !step.is_finite() || step <= 0.0 {
        return 0;
    }
    if step < 1e-12 {
        let exp_str = format!("{step:e}");
        if let Some((mant, exp)) = exp_str.split_once('e') {
            if let Ok(e) = exp.parse::<i32>() {
                let frac_len = mant
                    .split_once('.')
                    .map_or(0, |(_, f)| f.trim_end_matches('0').len() as i32);
                return (frac_len - e).max(0) as u32;
            }
        }
    }
    let s = format!("{step:.12}");
    let Some((_, frac)) = s.split_once('.') else {
        return 0;
    };
    frac.trim_end_matches('0').len() as u32
}

/// Computes the effective decimal precision from both step/tick size and exchange-declared precision.
pub fn effective_precision(step: f64, declared_precision: u32) -> u32 {
    declared_precision
        .max(decimals_from_step(step))
        .min(MAX_STEP_PRECISION)
}

pub fn quantize_to_step(value: f64, step: f64, precision: u32) -> f64 {
    if !value.is_finite() || value <= 0.0 {
        return 0.0;
    }
    let eff_prec = effective_precision(step, precision);
    let factor = 10_f64.powi(eff_prec as i32);
    if !step.is_finite() || step <= 0.0 {
        let scaled = value * factor;
        return if scaled.is_finite() {
            scaled.floor() / factor
        } else {
            value.floor()
        };
    }
    let ratio = value / step;
    if !ratio.is_finite() {
        return 0.0;
    }
    let tol = (ratio * 1e-13).clamp(1e-12, 0.25);
    let mut steps = (ratio + tol).floor();
    let round_steps = |s: f64| -> f64 {
        let q = s * step;
        if !q.is_finite() {
            return 0.0;
        }
        let scaled = q * factor;
        if scaled.is_finite() {
            scaled.round() / factor
        } else {
            q
        }
    };
    let mut res = round_steps(steps);
    // Allow tiny IEEE-754 representation/addition dust (e.g. 0.1 + 0.7 = 0.7999999999999999 vs 0.8)
    // without letting macro floor tolerance (e.g. 99_999_999.999_9 -> 100_000_000.0) round upward.
    let float_eps = (value * 1e-13).max(step * 1e-12).min(step * 1e-6);
    if res > value + float_eps && steps > 0.0 {
        steps -= 1.0;
        res = round_steps(steps);
    }
    res
}

pub fn calculate_copy_sizing(
    input: &CopySizingInput,
    spec: &SymbolTradeSpec,
) -> CopySizingResult {
    let invalid_result = |msg: &str| CopySizingResult {
        suggested_qty: 0.0,
        suggested_notional_usdt: 0.0,
        stop_loss_risk_usdt: 0.0,
        stop_loss_capital_pct: 0.0,
        effective_ratio_leverage: 0.0,
        below_min_notional: false,
        warning: Some(msg.to_string()),
    };

    if !spec.min_qty.is_finite()
        || spec.min_qty < 0.0
        || !spec.min_notional.is_finite()
        || spec.min_notional < 0.0
    {
        return invalid_result("合约最小下单规格无效（非有限或负值），请刷新交易规则后重试");
    }

    if !input.user_capital_usdt.is_finite()
        || input.user_capital_usdt <= 0.0
        || !input.ref_price.is_finite()
        || input.ref_price <= 0.0
        || !input.copy_ratio.is_finite()
        || input.copy_ratio <= 0.0
    {
        return invalid_result("请输入大于 0 的参考本金与有效行情价格");
    }
    if input.user_capital_usdt > MAX_COPY_CAPITAL_USDT || input.copy_ratio > MAX_COPY_RATIO {
        return invalid_result("参考本金或跟单比例超出合理上限，请调小后再试");
    }
    if !input.stop_loss_pct.is_finite() || input.stop_loss_pct < 0.0 {
        return invalid_result("止损幅度假设无效，请输入 0% 至 100% 之间的有限数值");
    }

    let has_valid_trader_margin =
        input.trader_margin_balance_usdt.is_finite() && input.trader_margin_balance_usdt > 0.0;
    let has_ultra_low_equity_margin =
        has_valid_trader_margin && input.trader_margin_balance_usdt <= 0.01;
    let target_leverage = match input.trader_position_notional_usdt {
        Some(pos_notional) => {
            if !pos_notional.is_finite() || pos_notional < 0.0 {
                return invalid_result("对标带单员本币持仓名义价值无效，请刷新带单员快照后重试");
            }
            if pos_notional == 0.0 {
                return invalid_result("对标带单员当前该合约空仓（名义敞口 0.00），暂不建议跟随开仓");
            }
            if !has_valid_trader_margin {
                return invalid_result("对标带单员保证金余额无效，无法计算本币等效杠杆");
            }
            if has_ultra_low_equity_margin {
                // House-money / ultra-low equity (0 < margin <= 0.01): conservative 1.00x cap.
                1.0
            } else {
                pos_notional / input.trader_margin_balance_usdt
            }
        }
        None => {
            if !input.trader_effective_leverage.is_finite() || input.trader_effective_leverage < 0.0 {
                return invalid_result("对标带单员有效杠杆无效，请刷新带单员快照后重试");
            }
            if input.trader_effective_leverage > 0.0 {
                input.trader_effective_leverage
            } else if has_valid_trader_margin {
                // Selected benchmark trader is flat (0.00x exposure); do not fabricate a 1.0x position.
                return invalid_result("对标带单员当前空仓（有效杠杆 0.00x），暂不建议跟随开仓");
            } else {
                // No benchmark trader selected: 1.0x proportional baseline.
                1.0
            }
        }
    };

    if !target_leverage.is_finite() || target_leverage <= 0.0 || target_leverage > MAX_COPY_TARGET_LEVERAGE {
        return invalid_result(
            "有效杠杆超出计算上限（>200x），对标带单员净值过低或接近强平，已拦截防算仓爆炸",
        );
    }

    let coin_m_face_value = coin_m_contract_size_usd(&spec.symbol);
    let raw_notional = input.user_capital_usdt * input.copy_ratio * target_leverage;
    let raw_qty = if let Some(contract_size) = coin_m_face_value {
        raw_notional / contract_size
    } else {
        raw_notional / input.ref_price
    };
    if !raw_notional.is_finite() || !raw_qty.is_finite() {
        return invalid_result("有效杠杆或建议开仓数量超出计算上限，请检查对标带单员净值或输入参数");
    }

    let suggested_qty = quantize_to_step(raw_qty, spec.step_size, spec.quantity_precision);
    let suggested_notional_usdt =
        compute_futures_notional_usdt(&spec.symbol, input.ref_price, suggested_qty);

    let sl_pct = input.stop_loss_pct.min(MAX_STOP_LOSS_PCT);
    let stop_loss_risk_usdt = suggested_notional_usdt * (sl_pct / 100.0);
    let stop_loss_capital_pct = (stop_loss_risk_usdt / input.user_capital_usdt) * 100.0;
    let effective_ratio_leverage = suggested_notional_usdt / input.user_capital_usdt;

    if !suggested_qty.is_finite()
        || !suggested_notional_usdt.is_finite()
        || !stop_loss_risk_usdt.is_finite()
        || !stop_loss_capital_pct.is_finite()
        || !effective_ratio_leverage.is_finite()
    {
        return invalid_result("算仓结果超出有限数值范围，请调小本金或止损假设");
    }

    let below_min_notional =
        suggested_qty < spec.min_qty || suggested_notional_usdt < spec.min_notional;
    let qty_unit = if coin_m_face_value.is_some() {
        "张"
    } else {
        spec.base_asset.as_str()
    };
    let notional_unit = if coin_m_face_value.is_some() {
        "USD"
    } else {
        let q = spec.quote_asset.trim();
        if q.is_empty() { "USDT" } else { q }
    };
    let warning = if below_min_notional {
        Some(format!(
            "低于 {} 最小下单要求 (最小数量 {} {} / 最小名义价值 {} {})，请调高本金或跟单比例",
            spec.symbol, spec.min_qty, qty_unit, spec.min_notional, notional_unit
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
    // Binance Copy-Trade lead portfolios are cross-margin accounts: prefer the account's
    // real effective leverage when available so a high panel slider (e.g. 50x) on a lightly
    // utilized wallet does not fabricate a phantom near-entry liquidation line.
    // Because `effective_leverage = total_notional / dynamic_equity` is evaluated at `mark_price`,
    // the cross-margin balance equation anchors on `mark_price` and is not clamped to `entry_price`.
    // Fall back to `pos.leverage` anchored on `entry_price` only when `effective_leverage` is `None`.
    let eff_lev = effective_leverage.filter(|l| l.is_finite() && *l > 0.0);
    let (lev, base_price, clamp_to_entry) = if let Some(l) = eff_lev {
        let mark_anchor = if pos.mark_price.is_finite() && pos.mark_price > 0.0 {
            pos.mark_price
        } else if pos.entry_price.is_finite() && pos.entry_price > 0.0 {
            pos.entry_price
        } else {
            return None;
        };
        (l, mark_anchor, false)
    } else {
        if !pos.entry_price.is_finite() || pos.entry_price <= 0.0 {
            return None;
        }
        let iso_lev = pos
            .leverage
            .map(|l| l as f64)
            .filter(|&l| l.is_finite() && l > 0.0)?;
        (iso_lev, pos.entry_price, true)
    };
    let mmr = 0.004_f64;
    if 1.0 / lev <= mmr {
        // High leverage (>= 250x) or near-depleted equity: initial margin <= mmr,
        // clamp to `base_price` so liquidation never inverts onto the profitable side.
        return Some(base_price);
    }
    match pos.side {
        PositionSideLabel::Long => {
            let raw = (base_price * ((1.0 - 1.0 / lev) / (1.0 - mmr))).max(0.0);
            Some(if clamp_to_entry {
                raw.min(pos.entry_price)
            } else {
                raw
            })
        }
        PositionSideLabel::Short => {
            let raw = base_price * ((1.0 + 1.0 / lev) / (1.0 + mmr));
            let guarded = crate::finite_or(raw, base_price).max(base_price);
            Some(if clamp_to_entry {
                guarded.max(pos.entry_price)
            } else {
                guarded
            })
        }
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
        // Cross-margin prioritizes account effective_leverage (4.74x) anchored on mark_price (96,420.5)
        assert!((liq_long - 96_420.5 * (1.0 - 1.0 / 4.74) / (1.0 - 0.004)).abs() < 1e-4);
        let liq_long_iso =
            estimate_position_liquidation_price(&long_pos, None).expect("long iso liq");
        assert!((liq_long_iso - 93_800.0 * (1.0 - 1.0 / 50.0) / (1.0 - 0.004)).abs() < 1e-4);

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
        // Cross-margin effective_leverage = 10x anchored on mark_price (3,450) -> 3450 * 1.1 / 1.004 = 3779.88
        let liq_short =
            estimate_position_liquidation_price(&short_pos, Some(10.0)).expect("short liq");
        assert!((liq_short - 3_450.0 * (1.0 + 1.0 / 10.0) / (1.0 + 0.004)).abs() < 1e-4);
    }

    #[test]
    fn test_format_smart_price_matches_magnitude_and_symbol_spec() {
        assert_eq!(format_smart_price(89123.3, None, Some("BTCUSDT")), "89,123.30");
        assert_eq!(format_smart_price(51398.34, None, None), "51,398.34");
        assert_eq!(format_smart_price(1425.3, None, Some("ETHUSDT")), "1,425.30");
        assert_eq!(format_smart_price(2.35, None, Some("XRPUSDT")), "2.3500");
        assert_eq!(format_smart_price(0.152, None, Some("DOGEUSDT")), "0.15200");
        assert_eq!(format_smart_price(0.01124, None, Some("CKBUSDT")), "0.01124");
        assert_eq!(format_smart_price(0.00825, None, Some("KATUSDT")), "0.008250");
        assert_eq!(
            format_smart_price(0.0085123, None, Some("1000PEPEUSDT")),
            "0.0085123"
        );
        assert_eq!(format_smart_price(0.0000123, None, None), "0.00001230");
        assert_eq!(format_smart_price(f64::INFINITY, None, None), "--");
        assert_eq!(format_smart_price(-0.0001, Some(2), None), "0.00");

        // Shared decimals for paired endpoints (e.g. StageExtreme 99.98 -> 100.05)
        let shared = smart_price_decimals(99.98, Some("LTCUSDT"));
        assert_eq!(format_smart_price(99.98, Some(shared), Some("LTCUSDT")), "99.9800");
        assert_eq!(
            format_smart_price(100.05, Some(shared), Some("LTCUSDT")),
            "100.0500"
        );
    }

    #[test]
    fn test_copy_sizing_extreme_inputs_flat_trader_and_infinity_guards() {
        let btc_spec = default_symbol_trade_spec("BTCUSDT");
        // #264: Extreme 1e308 capital & 1e20 copy ratio must clamp cleanly with finite outputs
        let extreme = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 1e308,
                trader_margin_balance_usdt: 100_000.0,
                trader_position_notional_usdt: Some(500_000.0),
                trader_effective_leverage: 5.0,
                copy_ratio: 1e20,
                ref_price: 90_000.0,
                stop_loss_pct: 1e20,
            },
            &btc_spec,
        );
        assert!(extreme.suggested_qty.is_finite());
        assert!(extreme.suggested_notional_usdt.is_finite());
        assert!(extreme.stop_loss_risk_usdt.is_finite());
        assert!(extreme.stop_loss_capital_pct.is_finite());
        assert!(extreme.effective_ratio_leverage.is_finite());
        assert_eq!(extreme.suggested_qty, 0.0);
        assert!(extreme.warning.as_deref().is_some_and(|w| w.contains("上限")));

        // #290: Flat selected benchmark trader (margin > 0, leverage == 0, None notional) must return 0 qty / 0x, NOT 1.0x fallback
        let flat = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 10_000.0,
                trader_margin_balance_usdt: 100_000.0,
                trader_position_notional_usdt: None,
                trader_effective_leverage: 0.0,
                copy_ratio: 1.0,
                ref_price: 90_000.0,
                stop_loss_pct: 2.0,
            },
            &btc_spec,
        );
        assert_eq!(flat.suggested_qty, 0.0);
        assert_eq!(flat.suggested_notional_usdt, 0.0);
        assert_eq!(flat.effective_ratio_leverage, 0.0);
        assert!(flat.warning.as_deref().is_some_and(|w| w.contains("空仓")));
    }

    #[test]
    fn test_coin_m_contract_size_and_notional_computation() {
        assert_eq!(coin_m_contract_size_usd("BTCUSD_PERP"), Some(100.0));
        assert_eq!(coin_m_contract_size_usd("btcusd_260327"), Some(100.0));
        assert_eq!(coin_m_contract_size_usd("ETHUSD_PERP"), Some(10.0));
        assert_eq!(coin_m_contract_size_usd("BNBUSD_PERP"), Some(10.0));
        assert_eq!(coin_m_contract_size_usd("DOTUSD_PERP"), Some(10.0));
        assert_eq!(coin_m_contract_size_usd("SOLUSD_260626"), Some(10.0));
        assert_eq!(coin_m_contract_size_usd("1000SHIBUSD_PERP"), Some(10.0));
        assert_eq!(coin_m_contract_size_usd("1000PEPEUSD_PERP"), Some(10.0));
        assert_eq!(coin_m_contract_size_usd("BTCUSDT"), None);
        assert_eq!(coin_m_contract_size_usd("ETHUSDC"), None);
        assert_eq!(coin_m_contract_size_usd("BTCUSDT_260327"), None);
        assert_eq!(coin_m_contract_size_usd("BUSD_PERP"), None);
        assert_eq!(coin_m_contract_size_usd("TUSD_PERP"), None);
        assert_eq!(coin_m_contract_size_usd("FDUSD_PERP"), None);

        assert!((compute_futures_notional_usdt("BTCUSD_PERP", 49_767.4, 235.0) - 23_500.0).abs() < 1e-9);
        assert!((compute_futures_notional_usdt("ETHUSD_PERP", 1_484.84, 319.0) - 3_190.0).abs() < 1e-9);
        assert!((compute_futures_notional_usdt("BTCUSDT", 90_000.0, 2.5) - 225_000.0).abs() < 1e-9);
    }

    #[test]
    fn test_quantize_to_step_and_liquidation_precision_invariants_288() {
        assert!((quantize_to_step(100_000_000.0, 0.001, 3) - 100_000_000.0).abs() < 1e-9);
        assert!((quantize_to_step(1_000_000_000.0, 0.001, 3) - 1_000_000_000.0).abs() < 1e-9);
        assert!((quantize_to_step(99_999_999.999_9, 0.001, 3) - 99_999_999.999).abs() < 1e-9);
        assert!((quantize_to_step(49_999_999_999.6, 1.0, 0) - 49_999_999_999.0).abs() < 1e-9);
        assert!((quantize_to_step(2999.999, 0.001, 3) - 2999.999).abs() < 1e-9);
        assert!((quantize_to_step(0.15, 0.05, 1) - 0.15).abs() < 1e-9);
        assert!((quantize_to_step(0.5, 1e-5, 0) - 0.5).abs() < 1e-9);
        assert!(
            (quantize_to_step(0.1_f64 + 0.7_f64, 0.1, 1) - 0.8).abs() < 1e-9,
            "0.1 + 0.7 = 0.7999999999999999 must quantize to 0.8, got {}",
            quantize_to_step(0.1_f64 + 0.7_f64, 0.1, 1)
        );
        assert_eq!(decimals_from_step(1e-9), 9);

        let long_1x = TraderPosition {
            symbol: "BTCUSDT".into(),
            side: PositionSideLabel::Long,
            qty: 1.0,
            entry_price: 90_000.0,
            mark_price: 90_000.0,
            unrealized_pnl: 0.0,
            roe_pct: 0.0,
            leverage: Some(1),
            leverage_inferred: false,
            is_hidden_penetrated: false,
        };
        assert_eq!(estimate_position_liquidation_price(&long_1x, Some(1.0)), Some(0.0));

        let mut short_10x = long_1x.clone();
        short_10x.side = PositionSideLabel::Short;
        short_10x.entry_price = 3_500.0;
        short_10x.mark_price = 3_500.0;
        short_10x.leverage = None;
        let liq_short_10x =
            estimate_position_liquidation_price(&short_10x, Some(10.0)).expect("short 10x");
        assert!((liq_short_10x - 3_500.0 * 1.1 / 1.004).abs() < 1e-4);

        let mut long_200x = long_1x;
        long_200x.entry_price = 100_000.0;
        long_200x.mark_price = 100_000.0;
        long_200x.leverage = None;
        let liq_long_200x =
            estimate_position_liquidation_price(&long_200x, Some(200.0)).expect("long 200x");
        assert!(
            (liq_long_200x - 100_000.0 * (1.0 - 1.0 / 200.0) / (1.0 - 0.004)).abs() < 1e-4,
            "200x long liq must not clamp to 0.2% floor, got {liq_long_200x}"
        );
    }

    #[test]
    fn test_calculate_copy_sizing_coin_m_inverse_contracts() {
        // #356: COIN-M *USD_PERP uses fixed USD face value ($100 BTC, $10 altcoins), not ref_price
        let btc_spec = default_symbol_trade_spec("BTCUSD_PERP");
        let btc_res = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 1_000.0,
                copy_ratio: 1.0,
                trader_effective_leverage: 2.0,
                trader_margin_balance_usdt: 0.0,
                trader_position_notional_usdt: None,
                ref_price: 100_000.0,
                stop_loss_pct: 10.0,
            },
            &btc_spec,
        );
        // 1000 * 1.0 * 2.0 = $2000 notional -> 20 contracts ($100/contract), NOT 0.02!
        assert!(
            (btc_res.suggested_qty - 20.0).abs() < 1e-9,
            "BTCUSD_PERP $2000 notional must suggest 20 contracts, got {}",
            btc_res.suggested_qty
        );
        assert!((btc_res.suggested_notional_usdt - 2_000.0).abs() < 1e-6);
        assert!(!btc_res.below_min_notional);

        let eth_spec = default_symbol_trade_spec("ETHUSD_PERP");
        let eth_res = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 500.0,
                copy_ratio: 0.5,
                trader_effective_leverage: 4.0,
                trader_margin_balance_usdt: 0.0,
                trader_position_notional_usdt: None,
                ref_price: 2_500.0,
                stop_loss_pct: 5.0,
            },
            &eth_spec,
        );
        // 500 * 0.5 * 4.0 = $1000 notional -> 100 contracts ($10/contract)
        assert!(
            (eth_res.suggested_qty - 100.0).abs() < 1e-9,
            "ETHUSD_PERP $1000 notional must suggest 100 contracts, got {}",
            eth_res.suggested_qty
        );
        assert!((eth_res.suggested_notional_usdt - 1_000.0).abs() < 1e-6);
    }

    #[test]
    fn test_issue_428_exchange_info_spec_sync() {
        let shib = default_symbol_trade_spec("1000SHIBUSDT");
        assert!((shib.tick_size - 0.000001).abs() < 1e-12);
        assert_eq!(shib.price_precision, 6);
        assert!((shib.step_size - 1.0).abs() < 1e-12);
        assert_eq!(shib.quantity_precision, 0);

        let bonk = default_symbol_trade_spec("1000BONKUSDT");
        assert!((bonk.tick_size - 0.000001).abs() < 1e-12);
        assert_eq!(bonk.price_precision, 6);
        assert!((bonk.step_size - 1.0).abs() < 1e-12);
        assert_eq!(bonk.quantity_precision, 0);

        for sym in ["BCHUSDT", "LTCUSDT"] {
            let s = default_symbol_trade_spec(sym);
            assert!((s.min_notional - 20.0).abs() < 1e-9, "{sym} min_notional");
            assert!((s.tick_size - 0.01).abs() < 1e-9, "{sym} tick_size");
            assert_eq!(s.price_precision, 2, "{sym} price_precision");
            assert!((s.step_size - 0.001).abs() < 1e-9, "{sym} step_size");
            assert_eq!(s.quantity_precision, 3, "{sym} quantity_precision");
        }

        for sym in ["ETCUSDT", "LINKUSDT"] {
            let s = default_symbol_trade_spec(sym);
            assert!((s.min_notional - 20.0).abs() < 1e-9, "{sym} min_notional");
            assert!((s.tick_size - 0.001).abs() < 1e-9, "{sym} tick_size");
            assert_eq!(s.price_precision, 3, "{sym} price_precision");
            assert!((s.step_size - 0.01).abs() < 1e-9, "{sym} step_size");
            assert_eq!(s.quantity_precision, 2, "{sym} quantity_precision");
        }

        // Ultra-low <= 0.01 USDT equity uses conservative 1.0x cap instead of 100,000x
        let btc = default_symbol_trade_spec("BTCUSDT");
        let house = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 1_000.0,
                trader_margin_balance_usdt: 0.01,
                trader_position_notional_usdt: Some(1_000.0),
                trader_effective_leverage: 1.0,
                copy_ratio: 0.5,
                ref_price: 100_000.0,
                stop_loss_pct: 5.0,
            },
            &btc,
        );
        assert!(
            house.suggested_notional_usdt <= 500.0 + 1e-6 && house.effective_ratio_leverage <= 0.5 + 1e-6,
            "<=0.01 equity must conservatively cap at 1x, got {:?}",
            house
        );
    }

    #[test]
    fn test_issue_427_high_lev_non_inversion_cross_priority_and_tiny_equity_sizing_cap() {
        // 1) High leverage >= 250x must never invert liq_price past entry_price into the profitable side
        let long_500 = TraderPosition {
            symbol: "BTCUSDT".into(),
            side: PositionSideLabel::Long,
            qty: 1.0,
            entry_price: 100.0,
            mark_price: 100.0,
            unrealized_pnl: 0.0,
            roe_pct: 0.0,
            leverage: None,
            leverage_inferred: false,
            is_hidden_penetrated: false,
        };
        let liq_long_500 = estimate_position_liquidation_price(&long_500, Some(500.0)).expect("500x long");
        assert!(
            liq_long_500 <= 100.0 + 1e-9,
            "500x Long liq must not invert above entry (100.0), got {liq_long_500}"
        );

        let mut short_500 = long_500.clone();
        short_500.side = PositionSideLabel::Short;
        let liq_short_500 = estimate_position_liquidation_price(&short_500, Some(500.0)).expect("500x short");
        assert!(
            liq_short_500 >= 100.0 - 1e-9,
            "500x Short liq must not invert below entry (100.0), got {liq_short_500}"
        );

        // 2) Cross-margin account effective_leverage (2.0x) must take precedence over 50x panel leverage
        let mut cross_pos = long_500;
        cross_pos.entry_price = 93_800.0;
        cross_pos.mark_price = 93_800.0;
        cross_pos.leverage = Some(50);
        let liq_cross = estimate_position_liquidation_price(&cross_pos, Some(2.0)).expect("cross 2x");
        assert!(
            (liq_cross - 93_800.0 * (1.0 - 1.0 / 2.0) / (1.0 - 0.004)).abs() < 1e-4,
            "Cross-margin liq must prefer account effective_leverage (2.0x) over 50x panel leverage, got {liq_cross}"
        );
        // When effective_leverage is None, falls back to pos.leverage (50x)
        let liq_iso_fallback = estimate_position_liquidation_price(&cross_pos, None).expect("fallback 50x");
        assert!((liq_iso_fallback - 93_800.0 * (1.0 - 1.0 / 50.0) / (1.0 - 0.004)).abs() < 1e-4);

        // 3) Near-depleted equity (0.02 USDT with 50,000 notional -> 2,500,000x) must be blocked with warning
        let btc = default_symbol_trade_spec("BTCUSDT");
        let exploded = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 10_000.0,
                trader_margin_balance_usdt: 0.02,
                trader_position_notional_usdt: Some(50_000.0),
                trader_effective_leverage: 2.0,
                copy_ratio: 0.5,
                ref_price: 100.0,
                stop_loss_pct: 2.0,
            },
            &btc,
        );
        assert_eq!(exploded.suggested_qty, 0.0);
        assert!(
            exploded.warning.as_deref().is_some_and(|w| w.contains("上限")),
            "astronomical leverage sizing must be blocked with cap warning, got {exploded:?}"
        );

        let extreme_short = TraderPosition {
            symbol: "BTCUSDT".into(),
            side: PositionSideLabel::Short,
            qty: 1.0,
            entry_price: f64::MAX / 1.1,
            mark_price: f64::MAX / 1.1,
            unrealized_pnl: 0.0,
            roe_pct: 0.0,
            leverage: Some(2),
            leverage_inferred: false,
            is_hidden_penetrated: false,
        };
        let liq_short = estimate_position_liquidation_price(&extreme_short, Some(2.0)).expect("liq");
        assert!(liq_short.is_finite(), "short liq must stay finite, got {liq_short}");
    }

    #[test]
    fn test_issue_554_cross_margin_liquidation_anchors_on_mark_price_unclamped() {
        // 1) Long opened at 50,000, mark rallies to 100,000, wallet=10,000 -> equity=60,000 -> eff_lev = 100k/60k = 5/3
        // Exact cross liq = 100,000 * (1 - 3/5) / (1 - 0.004) = 40,160.64257
        let long_rally = TraderPosition {
            symbol: "BTCUSDT".into(),
            side: PositionSideLabel::Long,
            qty: 1.0,
            entry_price: 50_000.0,
            mark_price: 100_000.0,
            unrealized_pnl: 50_000.0,
            roe_pct: 500.0,
            leverage: Some(20),
            leverage_inferred: false,
            is_hidden_penetrated: false,
        };
        let liq_long_rally =
            estimate_position_liquidation_price(&long_rally, Some(100_000.0 / 60_000.0))
                .expect("long rally liq");
        assert!(
            (liq_long_rally - 100_000.0 * (1.0 - 0.6) / (1.0 - 0.004)).abs() < 1e-2,
            "cross liq must anchor on mark_price (40160.64), got {liq_long_rally}"
        );

        // 2) Long entry 93,800, mark 150,000, after withdrawal/other loss eff_lev = 10x:
        // Real cross liq = 150,000 * 0.9 / 0.996 = 135,542.17 (> entry_price 93,800, must NOT clamp to entry!)
        let mut long_above_entry_liq = long_rally.clone();
        long_above_entry_liq.entry_price = 93_800.0;
        long_above_entry_liq.mark_price = 150_000.0;
        let liq_above = estimate_position_liquidation_price(&long_above_entry_liq, Some(10.0))
            .expect("long above entry liq");
        assert!(
            (liq_above - 150_000.0 * 0.9 / 0.996).abs() < 1e-2 && liq_above > 93_800.0,
            "cross long liq must not clamp to entry_price when mark moved far up, got {liq_above}"
        );

        // 3) Short entry 100,000, mark drops to 50,000, eff_lev = 10x:
        // Real cross liq = 50,000 * 1.1 / 1.004 = 54,780.88 (< entry_price 100,000, must NOT clamp to entry!)
        let mut short_below_entry_liq = long_rally;
        short_below_entry_liq.side = PositionSideLabel::Short;
        short_below_entry_liq.entry_price = 100_000.0;
        short_below_entry_liq.mark_price = 50_000.0;
        let liq_short_below = estimate_position_liquidation_price(&short_below_entry_liq, Some(10.0))
            .expect("short below entry liq");
        assert!(
            (liq_short_below - 50_000.0 * 1.1 / 1.004).abs() < 1e-2 && liq_short_below < 100_000.0,
            "cross short liq must not clamp to entry_price when mark moved far down, got {liq_short_below}"
        );

        // 4) >= 250x cross effective leverage clamps to mark_price (100,000), not entry_price (50,000)
        let mut long_500_cross = short_below_entry_liq;
        long_500_cross.side = PositionSideLabel::Long;
        long_500_cross.entry_price = 50_000.0;
        long_500_cross.mark_price = 100_000.0;
        let liq_500_cross =
            estimate_position_liquidation_price(&long_500_cross, Some(500.0)).expect("500x cross");
        assert!(
            (liq_500_cross - 100_000.0).abs() < 1e-6,
            "500x cross liq must clamp to mark_price (100,000), got {liq_500_cross}"
        );
    }

    #[test]
    fn test_issue_555_copy_sizing_and_step_precision_boundaries() {
        let btc = default_symbol_trade_spec("BTCUSDT");

        // 1) Some(0.0) / Some(NaN) / Some(-10.0) must NOT leak account-level trader_effective_leverage
        for bad_pos_notional in [Some(0.0), Some(f64::NAN), Some(-10.0)] {
            let res = calculate_copy_sizing(
                &CopySizingInput {
                    user_capital_usdt: 10_000.0,
                    trader_margin_balance_usdt: 100_000.0,
                    trader_position_notional_usdt: bad_pos_notional,
                    trader_effective_leverage: 10.0,
                    copy_ratio: 1.0,
                    ref_price: 100_000.0,
                    stop_loss_pct: 2.0,
                },
                &btc,
            );
            assert_eq!(
                res.suggested_qty, 0.0,
                "explicit {bad_pos_notional:?} must not leak account leverage, got {res:?}"
            );
            assert!(res.warning.is_some());
        }

        // 2) stop_loss_pct = Infinity / NaN / negative must NOT silently reset risk to 0.0
        for bad_sl in [f64::INFINITY, f64::NAN, -5.0] {
            let res = calculate_copy_sizing(
                &CopySizingInput {
                    user_capital_usdt: 10_000.0,
                    trader_margin_balance_usdt: 100_000.0,
                    trader_position_notional_usdt: Some(200_000.0),
                    trader_effective_leverage: 2.0,
                    copy_ratio: 0.5,
                    ref_price: 100_000.0,
                    stop_loss_pct: bad_sl,
                },
                &btc,
            );
            assert_eq!(res.suggested_qty, 0.0, "bad stop_loss_pct={bad_sl} must be rejected");
            assert!(res.warning.is_some());
        }

        // 3) spec.min_qty / spec.min_notional = NaN or negative must NOT bypass min order check
        let mut nan_min_qty_spec = btc.clone();
        nan_min_qty_spec.min_qty = f64::NAN;
        let nan_qty_res = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 10_000.0,
                trader_margin_balance_usdt: 100_000.0,
                trader_position_notional_usdt: Some(200_000.0),
                trader_effective_leverage: 2.0,
                copy_ratio: 0.5,
                ref_price: 100_000.0,
                stop_loss_pct: 2.0,
            },
            &nan_min_qty_spec,
        );
        assert_eq!(nan_qty_res.suggested_qty, 0.0);
        assert!(nan_qty_res.warning.is_some());

        let mut nan_min_notional_spec = btc.clone();
        nan_min_notional_spec.min_notional = f64::NAN;
        let nan_notional_res = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 10_000.0,
                trader_margin_balance_usdt: 100_000.0,
                trader_position_notional_usdt: Some(200_000.0),
                trader_effective_leverage: 2.0,
                copy_ratio: 0.5,
                ref_price: 100_000.0,
                stop_loss_pct: 2.0,
            },
            &nan_min_notional_spec,
        );
        assert_eq!(nan_notional_res.suggested_qty, 0.0);
        assert!(nan_notional_res.warning.is_some());

        // 4) Invalid capital/price/ratio returns consistent below_min_notional: false
        let invalid_cap = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 0.0,
                trader_margin_balance_usdt: 100_000.0,
                trader_position_notional_usdt: Some(200_000.0),
                trader_effective_leverage: 2.0,
                copy_ratio: 1.0,
                ref_price: 100_000.0,
                stop_loss_pct: 2.0,
            },
            &btc,
        );
        assert!(!invalid_cap.below_min_notional);

        // 5) COIN-M below min_notional warning must display USD instead of USDT
        let btc_coin_m = default_symbol_trade_spec("BTCUSD_PERP");
        let tiny_coin_m = calculate_copy_sizing(
            &CopySizingInput {
                user_capital_usdt: 50.0,
                trader_margin_balance_usdt: 0.0,
                trader_position_notional_usdt: None,
                trader_effective_leverage: 1.0,
                copy_ratio: 1.0,
                ref_price: 100_000.0,
                stop_loss_pct: 2.0,
            },
            &btc_coin_m,
        );
        assert!(tiny_coin_m.below_min_notional);
        let warn = tiny_coin_m.warning.as_deref().unwrap_or("");
        assert!(
            warn.contains("100 USD") && !warn.contains("USDT"),
            "COIN-M warning must say USD, got: {warn}"
        );

        // 6) Tiny step_size < 1e-10 (e.g. 1e-11, 1e-13) must not truncate to 0.0
        assert_eq!(effective_precision(1e-11, 0), 11);
        assert_eq!(effective_precision(1e-13, 0), 13);
        let q11 = quantize_to_step(3.5e-11, 1e-11, 0);
        assert!((q11 - 3.0e-11).abs() < 1e-22, "expected 3e-11, got {q11}");
        let q13 = quantize_to_step(2.5e-13, 1e-13, 0);
        assert!((q13 - 2.0e-13).abs() < 1e-24, "expected 2e-13, got {q13}");
    }
}

use bcm_binance::personal_api::sign_hmac_sha256_hex;
use bcm_binance::{ProxyHttpClients, SharedProxyHttpClient};
use bcm_core::{
    default_symbol_trade_spec, quantize_to_step, PositionSideLabel, ProxyMode, SymbolTradeSpec,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fmt;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
#[cfg(feature = "ts-export")]
use ts_rs::TS;

pub const BINANCE_FUTURES_TESTNET_URL: &str = "https://testnet.binancefuture.com";

static TESTNET_HTTP_POOL: SharedProxyHttpClient = SharedProxyHttpClient::new();

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct TestnetPosition {
    pub symbol: String,
    pub side: PositionSideLabel,
    pub qty: f64,
    pub entry_price: f64,
    pub mark_price: f64,
    pub unrealized_pnl_usdt: f64,
    pub leverage: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct TestnetOrderReceipt {
    pub symbol: String,
    pub client_order_id: String,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub entry_order_id: i64,
    #[cfg_attr(feature = "ts-export", ts(type = "number | null"))]
    pub stop_order_id: Option<i64>,
    pub executed_qty: f64,
    pub avg_price: f64,
}

/// Structured failure variants for Testnet order/stop workflows so callers know whether
/// Testnet remains flat, holds its prior protected position, or has an unprotected exposure.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum TestnetOrderError {
    InvalidInput(String),
    EntryRejected(String),
    StopRejectedCompensated {
        entry_order_id: i64,
        stop_error: String,
        close_order_id: Option<i64>,
    },
    StopRejectedCompensationFailed {
        entry_order_id: i64,
        stop_error: String,
        close_error: String,
    },
}

impl fmt::Display for TestnetOrderError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::InvalidInput(msg) => write!(f, "{msg}"),
            Self::EntryRejected(err) => write!(f, "Testnet 市价开仓失败: {err}"),
            Self::StopRejectedCompensated {
                entry_order_id,
                stop_error,
                close_order_id,
            } => write!(
                f,
                "Testnet 保护止损单(STOP_MARKET)失败 ({stop_error})，已立即对该标的补偿平仓 (entryId={entry_order_id}, closeId={close_order_id:?})"
            ),
            Self::StopRejectedCompensationFailed {
                entry_order_id,
                stop_error,
                close_error,
            } => write!(
                f,
                "Testnet 保护止损单(STOP_MARKET)失败 ({stop_error}) 且补偿平仓失败 ({close_error})，请立即人工检查裸奔持仓 (entryId={entry_order_id})"
            ),
        }
    }
}

impl std::error::Error for TestnetOrderError {}

/// Signed Testnet market order + STOP_MARKET protective order payload.
pub struct TestnetOrderRequest<'a> {
    pub symbol: &'a str,
    pub side: PositionSideLabel,
    pub qty: f64,
    pub stop_price: f64,
    pub client_order_id: &'a str,
    pub spec: Option<&'a SymbolTradeSpec>,
}

struct PreparedOrderParams<'a> {
    sym_upper: String,
    spec: SymbolTradeSpec,
    qty_str: String,
    quantized_qty: f64,
    stop_price_str: String,
    order_side: &'static str,
    stop_side: &'static str,
    authoritative_spec: Option<&'a SymbolTradeSpec>,
}

#[derive(Clone, Copy)]
enum MarketOrderKind {
    Entry,
    PyramidAdd,
    ReduceOnly,
}

impl MarketOrderKind {
    fn order_side(self, prep: &PreparedOrderParams<'_>) -> &'static str {
        match self {
            Self::Entry | Self::PyramidAdd => prep.order_side,
            Self::ReduceOnly => prep.stop_side,
        }
    }

    fn is_reduce_only(self) -> bool {
        matches!(self, Self::ReduceOnly)
    }

    fn label_zh(self) -> &'static str {
        match self {
            Self::Entry => "市价开仓",
            Self::PyramidAdd => "市价加码",
            Self::ReduceOnly => "减半平仓",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct TestnetBalanceInfo {
    pub wallet_balance: f64,
    pub available_balance: f64,
    pub cross_un_pnl: Option<f64>,
}

/// Strictly isolated executor targeting ONLY `testnet.binancefuture.com` (or localhost test mocks).
pub struct TestnetExecutor {
    base_url: String,
    clients: ProxyHttpClients,
}

impl TestnetExecutor {
    pub fn new(custom_base_url: Option<&str>) -> Result<Self, String> {
        Self::new_with_proxy(custom_base_url, &ProxyMode::DirectFirstAuto)
    }

    pub fn new_with_proxy(
        custom_base_url: Option<&str>,
        proxy_mode: &ProxyMode,
    ) -> Result<Self, String> {
        let base = custom_base_url
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(BINANCE_FUTURES_TESTNET_URL)
            .trim_end_matches('/')
            .to_string();

        let parsed = reqwest::Url::parse(&base)
            .map_err(|e| format!("Testnet URL 格式错误: {e}"))?;
        let host = parsed.host_str().unwrap_or("").to_ascii_lowercase();
        let allowed = host == "testnet.binancefuture.com"
            || host == "127.0.0.1"
            || host == "localhost";
        if !allowed {
            return Err(format!(
                "安全拦截：TestnetExecutor 拒绝连接非测试网域名 ({host})，实盘资金已被硬隔离"
            ));
        }
        bcm_core::validate_https_or_loopback_parts(
            parsed.scheme(),
            parsed.host_str(),
            !parsed.username().is_empty() || parsed.password().is_some(),
            "Testnet URL",
        )?;

        let clients = TESTNET_HTTP_POOL
            .get_or_build(proxy_mode, Duration::from_secs(10), None)
            .map_err(|e| format!("HTTP client 初始化失败: {e}"))?;
        Ok(Self {
            base_url: base,
            clients,
        })
    }

    pub fn proxy_mode(&self) -> &ProxyMode {
        self.clients.proxy_mode()
    }

    async fn signed_request(
        &self,
        method: reqwest::Method,
        path: &str,
        params: &[(&str, String)],
        api_key: &str,
        api_secret: &str,
    ) -> Result<Value, String> {
        let key = api_key.trim();
        let secret = api_secret.trim();
        if key.is_empty() || secret.is_empty() {
            return Err("请先配置 Binance Futures Testnet API Key 与 Secret".into());
        }
        let build_signed_url = || {
            let now_ms = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);

            let mut query_parts: Vec<String> = params
                .iter()
                .map(|(k, v)| format!("{k}={v}"))
                .collect();
            query_parts.push("recvWindow=5000".into());
            query_parts.push(format!("timestamp={now_ms}"));
            let query = query_parts.join("&");
            let sig = sign_hmac_sha256_hex(secret, &query);
            format!("{}{path}?{query}&signature={sig}", self.base_url)
        };
        let url = build_signed_url();

        let resp = self
            .clients
            .send_request_with_fallback(&url, |c| {
                let fresh_url = build_signed_url();
                c.request(method.clone(), &fresh_url).header("X-MBX-APIKEY", key)
            })
            .await
            .map_err(|e| format!("Testnet 请求失败: {}", e.without_url()))?;

        let status = resp.status();
        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("Testnet 返回体解析失败 ({status}): {}", e.without_url()))?;
        if !status.is_success() {
            let msg = body
                .get("msg")
                .and_then(|v| v.as_str())
                .unwrap_or("unknown error");
            return Err(format!("Testnet HTTP {status}: {msg}"));
        }
        Ok(body)
    }

    pub async fn set_leverage(
        &self,
        api_key: &str,
        api_secret: &str,
        symbol: &str,
        leverage: u32,
    ) -> Result<u32, String> {
        let sym_upper = symbol.trim().to_ascii_uppercase();
        if sym_upper.is_empty() {
            return Err("交易对不能为空".into());
        }
        let lev = leverage.clamp(1, 20);
        let resp = self
            .signed_request(
                reqwest::Method::POST,
                "/fapi/v1/leverage",
                &[("symbol", sym_upper), ("leverage", lev.to_string())],
                api_key,
                api_secret,
            )
            .await?;
        let confirmed = resp
            .get("leverage")
            .and_then(parse_num)
            .map(|v| v.round() as u32)
            .filter(|&v| v >= 1)
            .unwrap_or(lev);
        Ok(confirmed)
    }

    pub async fn fetch_usdt_balance_info(
        &self,
        api_key: &str,
        api_secret: &str,
    ) -> Result<TestnetBalanceInfo, String> {
        let rows = self
            .signed_request(reqwest::Method::GET, "/fapi/v2/balance", &[], api_key, api_secret)
            .await?;
        let arr = rows
            .as_array()
            .ok_or_else(|| "Testnet /fapi/v2/balance 返回非数组".to_string())?;
        for item in arr {
            if item.get("asset").and_then(|v| v.as_str()) == Some("USDT") {
                let wallet = item
                    .get("balance")
                    .or_else(|| item.get("crossWalletBalance"))
                    .or_else(|| item.get("availableBalance"))
                    .and_then(parse_num)
                    .unwrap_or(0.0);
                let avail = item
                    .get("availableBalance")
                    .or_else(|| item.get("balance"))
                    .and_then(parse_num)
                    .unwrap_or(0.0);
                let cross_un_pnl = item.get("crossUnPnl").and_then(parse_num);
                return Ok(TestnetBalanceInfo {
                    wallet_balance: wallet,
                    available_balance: avail,
                    cross_un_pnl,
                });
            }
        }
        Ok(TestnetBalanceInfo {
            wallet_balance: 0.0,
            available_balance: 0.0,
            cross_un_pnl: None,
        })
    }

    pub async fn fetch_usdt_balance(&self, api_key: &str, api_secret: &str) -> Result<f64, String> {
        Ok(self.fetch_usdt_balance_info(api_key, api_secret).await?.available_balance)
    }

    pub async fn fetch_open_positions(
        &self,
        api_key: &str,
        api_secret: &str,
    ) -> Result<Vec<TestnetPosition>, String> {
        let rows = self
            .signed_request(
                reqwest::Method::GET,
                "/fapi/v2/positionRisk",
                &[],
                api_key,
                api_secret,
            )
            .await?;
        let arr = rows
            .as_array()
            .ok_or_else(|| "Testnet /fapi/v2/positionRisk 返回非数组".to_string())?;
        let mut out = Vec::new();
        for row in arr {
            let amt = row.get("positionAmt").and_then(parse_num).unwrap_or(0.0);
            if !amt.is_finite() || amt.abs() <= 1e-9 {
                continue;
            }
            let sym = row
                .get("symbol")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_ascii_uppercase();
            if sym.is_empty() {
                continue;
            }
            let side = if amt >= 0.0 {
                PositionSideLabel::Long
            } else {
                PositionSideLabel::Short
            };
            let leverage = row
                .get("leverage")
                .and_then(parse_num)
                .filter(|v| v.is_finite() && *v >= 1.0)
                .map(|v| v.round().clamp(1.0, 125.0) as u32)
                .unwrap_or(1);
            out.push(TestnetPosition {
                symbol: sym,
                side,
                qty: amt.abs(),
                entry_price: row.get("entryPrice").and_then(parse_num).unwrap_or(0.0),
                mark_price: row.get("markPrice").and_then(parse_num).unwrap_or(0.0),
                unrealized_pnl_usdt: row.get("unRealizedProfit").and_then(parse_num).unwrap_or(0.0),
                leverage,
            });
        }
        Ok(out)
    }

    fn prepare_order_params<'a>(
        req: &'a TestnetOrderRequest<'a>,
    ) -> Result<PreparedOrderParams<'a>, TestnetOrderError> {
        let sym_upper = req.symbol.trim().to_ascii_uppercase();
        if sym_upper.is_empty() {
            return Err(TestnetOrderError::InvalidInput("交易对不能为空".into()));
        }
        if !req.qty.is_finite()
            || req.qty <= 0.0
            || !req.stop_price.is_finite()
            || req.stop_price <= 0.0
        {
            return Err(TestnetOrderError::InvalidInput(
                "Testnet 下单数量与止损价必须为正数".into(),
            ));
        }

        let spec = req
            .spec
            .cloned()
            .unwrap_or_else(|| default_symbol_trade_spec(&sym_upper));

        let qty_prec = effective_precision(spec.step_size, spec.quantity_precision);
        let quantized_qty = quantize_to_step(req.qty, spec.step_size, qty_prec);
        if !quantized_qty.is_finite() || quantized_qty <= 0.0 || quantized_qty < spec.min_qty {
            return Err(TestnetOrderError::InvalidInput(format!(
                "{sym_upper} 规整后下单量 ({quantized_qty}) 低于最小限制 ({})",
                spec.min_qty
            )));
        }
        let qty_str = format_with_precision(quantized_qty, qty_prec);

        let quantized_stop = quantize_stop_price(req.stop_price, req.side, &spec);
        if !quantized_stop.is_finite() || quantized_stop <= 0.0 {
            return Err(TestnetOrderError::InvalidInput(format!(
                "{sym_upper} 规整后止损价无效 ({quantized_stop})"
            )));
        }
        let price_prec = effective_precision(spec.tick_size, spec.price_precision);
        let stop_price_str = format_with_precision(quantized_stop, price_prec);

        let order_side = match req.side {
            PositionSideLabel::Long => "BUY",
            PositionSideLabel::Short => "SELL",
        };
        let stop_side = match req.side {
            PositionSideLabel::Long => "SELL",
            PositionSideLabel::Short => "BUY",
        };

        Ok(PreparedOrderParams {
            sym_upper,
            spec,
            qty_str,
            quantized_qty,
            stop_price_str,
            order_side,
            stop_side,
            authoritative_spec: req.spec,
        })
    }

    async fn submit_market_order(
        &self,
        api_key: &str,
        api_secret: &str,
        prep: &PreparedOrderParams<'_>,
        kind: MarketOrderKind,
        client_order_id: &str,
    ) -> Result<(i64, f64, f64), TestnetOrderError> {
        let mut params = vec![
            ("symbol", prep.sym_upper.clone()),
            ("side", kind.order_side(prep).into()),
            ("type", "MARKET".into()),
            ("quantity", prep.qty_str.clone()),
            ("newOrderRespType", "RESULT".into()),
            ("newClientOrderId", client_order_id.into()),
        ];
        if kind.is_reduce_only() {
            params.push(("reduceOnly", "true".into()));
        }
        let entry = self
            .signed_request(
                reqwest::Method::POST,
                "/fapi/v1/order",
                &params,
                api_key,
                api_secret,
            )
            .await
            .map_err(TestnetOrderError::EntryRejected)?;

        let status_str = entry
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_ascii_uppercase();
        if matches!(status_str.as_str(), "EXPIRED" | "CANCELED" | "REJECTED") {
            return Err(TestnetOrderError::EntryRejected(format!(
                "{} {}未成交 (status={status_str})",
                prep.sym_upper,
                kind.label_zh()
            )));
        }

        let entry_order_id = entry.get("orderId").and_then(|v| v.as_i64()).unwrap_or(0);
        // Only treat missing/zero executedQty as rejected when status explicitly indicates unfilled;
        // otherwise fall back to requested quantized_qty so ACK-like responses never trigger phantom rollback.
        let executed_qty = entry
            .get("executedQty")
            .and_then(parse_num)
            .filter(|&q| q.is_finite() && q > 0.0)
            .unwrap_or(prep.quantized_qty);
        let avg_price = entry.get("avgPrice").and_then(parse_num).unwrap_or(0.0);
        Ok((entry_order_id, executed_qty, avg_price))
    }

    async fn replace_symbol_stop_or_compensate(
        &self,
        api_key: &str,
        api_secret: &str,
        prep: &PreparedOrderParams<'_>,
        entry_order_id: i64,
        fallback_close_qty: f64,
    ) -> Result<i64, TestnetOrderError> {
        let cancel_res = self
            .signed_request(
                reqwest::Method::DELETE,
                "/fapi/v1/allOpenOrders",
                &[("symbol", prep.sym_upper.clone())],
                api_key,
                api_secret,
            )
            .await;

        let stop_res = match cancel_res {
            Ok(_) => self.submit_protective_stop(api_key, api_secret, prep).await,
            Err(cancel_err) => Err(format!("撤销旧止损挂单失败: {cancel_err}")),
        };

        match stop_res {
            Ok(id) => Ok(id),
            Err(stop_error) => {
                let mut specs = HashMap::new();
                if let Some(s) = prep.authoritative_spec {
                    specs.insert(prep.sym_upper.clone(), s.clone());
                } else {
                    specs.insert(prep.sym_upper.clone(), prep.spec.clone());
                }
                match self
                    .close_symbols(
                        api_key,
                        api_secret,
                        std::slice::from_ref(&prep.sym_upper),
                        &specs,
                    )
                    .await
                {
                    Ok(_) => Err(TestnetOrderError::StopRejectedCompensated {
                        entry_order_id,
                        stop_error,
                        close_order_id: None,
                    }),
                    Err(close_err) => Err(self
                        .compensate_single_symbol_close(
                            api_key,
                            api_secret,
                            prep,
                            entry_order_id,
                            fallback_close_qty,
                            format!("{stop_error}; close_symbols: {close_err}"),
                        )
                        .await),
                }
            }
        }
    }

    async fn submit_protective_stop(
        &self,
        api_key: &str,
        api_secret: &str,
        prep: &PreparedOrderParams<'_>,
    ) -> Result<i64, String> {
        let stop_resp = self
            .signed_request(
                reqwest::Method::POST,
                "/fapi/v1/order",
                &[
                    ("symbol", prep.sym_upper.clone()),
                    ("side", prep.stop_side.into()),
                    ("type", "STOP_MARKET".into()),
                    ("stopPrice", prep.stop_price_str.clone()),
                    ("closePosition", "true".into()),
                    ("workingType", "MARK_PRICE".into()),
                ],
                api_key,
                api_secret,
            )
            .await?;

        stop_resp
            .get("orderId")
            .and_then(|o| o.as_i64())
            .filter(|&id| id > 0)
            .ok_or_else(|| format!("STOP_MARKET 响应缺少有效 orderId: {stop_resp}"))
    }

    async fn compensate_single_symbol_close(
        &self,
        api_key: &str,
        api_secret: &str,
        prep: &PreparedOrderParams<'_>,
        entry_order_id: i64,
        close_qty: f64,
        stop_error: String,
    ) -> TestnetOrderError {
        let close_qty_str = format_close_qty(close_qty, prep.authoritative_spec);
        match self
            .signed_request(
                reqwest::Method::POST,
                "/fapi/v1/order",
                &[
                    ("symbol", prep.sym_upper.clone()),
                    ("side", prep.stop_side.into()),
                    ("type", "MARKET".into()),
                    ("quantity", close_qty_str),
                    ("reduceOnly", "true".into()),
                ],
                api_key,
                api_secret,
            )
            .await
        {
            Ok(close_val) => {
                let close_order_id = close_val
                    .get("orderId")
                    .and_then(|o| o.as_i64())
                    .filter(|&id| id > 0);
                TestnetOrderError::StopRejectedCompensated {
                    entry_order_id,
                    stop_error,
                    close_order_id,
                }
            }
            Err(close_error) => TestnetOrderError::StopRejectedCompensationFailed {
                entry_order_id,
                stop_error,
                close_error,
            },
        }
    }

    pub async fn place_market_order_with_stop(
        &self,
        api_key: &str,
        api_secret: &str,
        req: &TestnetOrderRequest<'_>,
    ) -> Result<TestnetOrderReceipt, TestnetOrderError> {
        let prep = Self::prepare_order_params(req)?;
        let (entry_order_id, executed_qty, avg_price) = self
            .submit_market_order(
                api_key,
                api_secret,
                &prep,
                MarketOrderKind::Entry,
                req.client_order_id,
            )
            .await?;

        let stop_order_id = match self.submit_protective_stop(api_key, api_secret, &prep).await {
            Ok(id) => id,
            Err(stop_error) => {
                return Err(self
                    .compensate_single_symbol_close(
                        api_key,
                        api_secret,
                        &prep,
                        entry_order_id,
                        executed_qty,
                        stop_error,
                    )
                    .await);
            }
        };

        Ok(TestnetOrderReceipt {
            symbol: prep.sym_upper,
            client_order_id: req.client_order_id.to_string(),
            entry_order_id,
            stop_order_id: Some(stop_order_id),
            executed_qty,
            avg_price,
        })
    }

    /// Executes a pyramid add-on (`req.qty` = delta quantity) and ratchets the symbol's `STOP_MARKET`
    /// to `req.stop_price`. If stop replacement fails, flattens the symbol's full Testnet exposure.
    pub async fn place_pyramid_add_with_stop(
        &self,
        api_key: &str,
        api_secret: &str,
        req: &TestnetOrderRequest<'_>,
        prior_qty: f64,
    ) -> Result<TestnetOrderReceipt, TestnetOrderError> {
        let prep = Self::prepare_order_params(req)?;
        let (entry_order_id, executed_add_qty, avg_price) = self
            .submit_market_order(
                api_key,
                api_secret,
                &prep,
                MarketOrderKind::PyramidAdd,
                req.client_order_id,
            )
            .await?;

        let total_qty = (prior_qty.max(0.0) + executed_add_qty).max(executed_add_qty);
        let stop_order_id = self
            .replace_symbol_stop_or_compensate(api_key, api_secret, &prep, entry_order_id, total_qty)
            .await?;

        Ok(TestnetOrderReceipt {
            symbol: prep.sym_upper,
            client_order_id: req.client_order_id.to_string(),
            entry_order_id,
            stop_order_id: Some(stop_order_id),
            executed_qty: executed_add_qty,
            avg_price,
        })
    }

    /// Reduces an open position (`req.qty` = delta quantity to close) via `reduceOnly=true` market order
    /// and replaces the symbol's `STOP_MARKET` at `req.stop_price` (e.g. 2R partial TP & breakeven ratchet).
    pub async fn reduce_position_with_stop(
        &self,
        api_key: &str,
        api_secret: &str,
        req: &TestnetOrderRequest<'_>,
        remaining_qty: f64,
    ) -> Result<TestnetOrderReceipt, TestnetOrderError> {
        let prep = Self::prepare_order_params(req)?;
        let (reduce_order_id, executed_reduce_qty, avg_price) = self
            .submit_market_order(
                api_key,
                api_secret,
                &prep,
                MarketOrderKind::ReduceOnly,
                req.client_order_id,
            )
            .await?;

        let stop_order_id = self
            .replace_symbol_stop_or_compensate(
                api_key,
                api_secret,
                &prep,
                reduce_order_id,
                remaining_qty.max(0.0),
            )
            .await?;

        Ok(TestnetOrderReceipt {
            symbol: prep.sym_upper,
            client_order_id: req.client_order_id.to_string(),
            entry_order_id: reduce_order_id,
            stop_order_id: Some(stop_order_id),
            executed_qty: executed_reduce_qty,
            avg_price,
        })
    }

    /// Cancels and re-places the protective `STOP_MARKET` at `req.stop_price` when position size is unchanged.
    pub async fn replace_protective_stop(
        &self,
        api_key: &str,
        api_secret: &str,
        req: &TestnetOrderRequest<'_>,
    ) -> Result<i64, TestnetOrderError> {
        let prep = Self::prepare_order_params(req)?;
        self.replace_symbol_stop_or_compensate(api_key, api_secret, &prep, 0, prep.quantized_qty)
            .await
    }

    /// Cancels open orders and closes active Testnet positions strictly for `symbols`.
    /// Never touches positions or open orders belonging to other symbols.
    pub async fn close_symbols(
        &self,
        api_key: &str,
        api_secret: &str,
        symbols: &[String],
        specs: &HashMap<String, SymbolTradeSpec>,
    ) -> Result<Vec<String>, String> {
        if symbols.is_empty() {
            return Ok(Vec::new());
        }
        self.close_positions_internal(api_key, api_secret, Some(symbols), &[], specs, "平仓")
            .await
    }

    /// Emergency Kill Switch: cancels open orders and market-closes ALL active Testnet positions.
    pub async fn emergency_close_all(
        &self,
        api_key: &str,
        api_secret: &str,
        symbols: &[String],
        specs: &HashMap<String, SymbolTradeSpec>,
    ) -> Result<Vec<String>, String> {
        self.close_positions_internal(api_key, api_secret, None, symbols, specs, "强平")
            .await
    }

    async fn close_positions_internal(
        &self,
        api_key: &str,
        api_secret: &str,
        target_symbols: Option<&[String]>,
        extra_cancel_symbols: &[String],
        specs: &HashMap<String, SymbolTradeSpec>,
        action_verb: &str,
    ) -> Result<Vec<String>, String> {
        let positions = self.fetch_open_positions(api_key, api_secret).await?;

        let target_set: Option<HashSet<String>> = target_symbols.map(|syms| {
            syms.iter()
                .map(|s| s.trim().to_ascii_uppercase())
                .filter(|s| !s.is_empty())
                .collect()
        });
        if let Some(ref set) = target_set {
            if set.is_empty() {
                return Ok(Vec::new());
            }
        }

        let positions_to_close: Vec<TestnetPosition> = match target_set {
            Some(ref set) => positions
                .into_iter()
                .filter(|p| set.contains(&p.symbol))
                .collect(),
            None => positions,
        };

        let mut seen_cancel = HashSet::new();
        let mut cancel_set = Vec::new();
        let cancel_source: Vec<String> = match target_symbols {
            Some(syms) => syms.to_vec(),
            None => extra_cancel_symbols
                .iter()
                .cloned()
                .chain(positions_to_close.iter().map(|p| p.symbol.clone()))
                .collect(),
        };
        for raw in cancel_source {
            let sym = raw.trim().to_ascii_uppercase();
            if !sym.is_empty() && seen_cancel.insert(sym.clone()) {
                cancel_set.push(sym);
            }
        }

        let mut actions = Vec::new();
        let mut errors = Vec::new();

        for sym in cancel_set {
            if let Err(err) = self
                .signed_request(
                    reqwest::Method::DELETE,
                    "/fapi/v1/allOpenOrders",
                    &[("symbol", sym.clone())],
                    api_key,
                    api_secret,
                )
                .await
            {
                errors.push(format!("撤销 {sym} 挂单失败: {err}"));
            }
        }

        for pos in positions_to_close {
            let close_side = match pos.side {
                PositionSideLabel::Long => "SELL",
                PositionSideLabel::Short => "BUY",
            };
            let qty_str = format_close_qty(pos.qty, specs.get(&pos.symbol));

            match self
                .signed_request(
                    reqwest::Method::POST,
                    "/fapi/v1/order",
                    &[
                        ("symbol", pos.symbol.clone()),
                        ("side", close_side.into()),
                        ("type", "MARKET".into()),
                        ("quantity", qty_str.clone()),
                        ("reduceOnly", "true".into()),
                    ],
                    api_key,
                    api_secret,
                )
                .await
            {
                Ok(_) => actions.push(format!(
                    "Testnet 已市价{action_verb} {} qty={qty_str}",
                    pos.symbol
                )),
                Err(err) => errors.push(format!(
                    "{action_verb} {} (qty={qty_str}) 失败: {err}",
                    pos.symbol
                )),
            }
        }

        if errors.is_empty() {
            Ok(actions)
        } else {
            let done_summary = if actions.is_empty() {
                "无".to_string()
            } else {
                actions.join("; ")
            };
            Err(format!("{} (已执行: {done_summary})", errors.join("; ")))
        }
    }
}

fn decimals_from_step(step: f64) -> u32 {
    if !step.is_finite() || step <= 0.0 {
        return 0;
    }
    let s = format!("{step:.8}");
    let Some((_, frac)) = s.split_once('.') else {
        return 0;
    };
    frac.trim_end_matches('0').len() as u32
}

fn effective_precision(step: f64, declared_precision: u32) -> u32 {
    declared_precision.max(decimals_from_step(step)).min(8)
}

fn format_with_precision(val: f64, precision: u32) -> String {
    if !val.is_finite() {
        return "0".to_string();
    }
    format!("{val:.prec$}", prec = precision.min(8) as usize)
}

fn format_raw_trimmed(val: f64) -> String {
    if !val.is_finite() {
        return "0".to_string();
    }
    let s = format!("{val:.8}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn format_close_qty(raw_qty: f64, known_spec: Option<&SymbolTradeSpec>) -> String {
    match known_spec {
        Some(spec) => {
            let prec = effective_precision(spec.step_size, spec.quantity_precision);
            let q = quantize_to_step(raw_qty, spec.step_size, prec);
            if q > 0.0 {
                format_with_precision(q, prec)
            } else {
                format_raw_trimmed(raw_qty)
            }
        }
        // Without an authoritative SymbolTradeSpec, never floor against a coarser fallback step_size
        // (e.g. 1.25 would become 1.2 and leave dust open). Position amounts from Testnet already match exchange precision.
        None => format_raw_trimmed(raw_qty),
    }
}

fn quantize_stop_price(stop_price: f64, side: PositionSideLabel, spec: &SymbolTradeSpec) -> f64 {
    if !stop_price.is_finite() || stop_price <= 0.0 {
        return 0.0;
    }
    let prec = effective_precision(spec.tick_size, spec.price_precision);
    let factor = 10_f64.powi(prec as i32);
    if !spec.tick_size.is_finite() || spec.tick_size <= 0.0 {
        return match side {
            PositionSideLabel::Long => (stop_price * factor).floor() / factor,
            PositionSideLabel::Short => (stop_price * factor).ceil() / factor,
        };
    }
    let steps = match side {
        PositionSideLabel::Long => ((stop_price / spec.tick_size) + 1e-12).floor(),
        PositionSideLabel::Short => ((stop_price / spec.tick_size) - 1e-12).ceil(),
    };
    let quantized = steps * spec.tick_size;
    (quantized * factor).round() / factor
}

fn parse_num(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64().filter(|x| x.is_finite()),
        Value::String(s) => s.trim().parse::<f64>().ok().filter(|x| x.is_finite()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn test_executor_rejects_production_mainnet_host() {
        let err = TestnetExecutor::new(Some("https://fapi.binance.com"))
            .err()
            .expect("must refuse fapi.binance.com");
        assert!(err.contains("非测试网域名"));
        assert!(TestnetExecutor::new(None).is_ok());
    }

    #[tokio::test]
    async fn test_testnet_executor_signs_orders_with_stop_loss_and_emergency_close_all() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let body = if line.contains("/fapi/v2/balance") {
                        r#"[{"asset":"USDT","balance":"5000.0","availableBalance":"4800.0"}]"#.to_string()
                    } else if line.contains("/fapi/v2/positionRisk") {
                        r#"[{"symbol":"BTCUSDT","positionAmt":"0.05","entryPrice":"47000","markPrice":"47200","unRealizedProfit":"10.0","leverage":"5"}]"#.to_string()
                    } else if line.contains("DELETE /fapi/v1/allOpenOrders") {
                        r#"{"code":200,"msg":"success"}"#.to_string()
                    } else {
                        r#"{"orderId":1001,"status":"FILLED","executedQty":"0.05","avgPrice":"47000"}"#.to_string()
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("mock exec");
        let bal = exec.fetch_usdt_balance("tn_key", "tn_sec").await.expect("bal");
        assert!((bal - 4800.0).abs() < 1e-6);

        let receipt = exec
            .place_market_order_with_stop(
                "tn_key",
                "tn_sec",
                &TestnetOrderRequest {
                    symbol: "BTCUSDT",
                    side: PositionSideLabel::Long,
                    qty: 0.05,
                    stop_price: 46_000.0,
                    client_order_id: "bcm_auto_1",
                    spec: None,
                },
            )
            .await
            .expect("order");
        assert_eq!(receipt.entry_order_id, 1001);
        assert_eq!(receipt.stop_order_id, Some(1001));

        let closed = exec
            .emergency_close_all("tn_key", "tn_sec", &["BTCUSDT".into()], &HashMap::new())
            .await
            .expect("emergency close");
        assert_eq!(closed.len(), 1);

        let recorded = requests.lock().unwrap();
        assert!(recorded.iter().any(|l| {
            l.contains("quantity=0.050")
                && l.contains("type=MARKET")
                && l.contains("newOrderRespType=RESULT")
        }));
        assert!(recorded.iter().any(|l| {
            l.contains("type=STOP_MARKET")
                && l.contains("closePosition=true")
                && l.contains("stopPrice=46000.0")
        }));
        assert!(recorded.iter().any(|l| l.contains("signature=")));
        assert!(recorded.iter().any(|l| l.contains("DELETE /fapi/v1/allOpenOrders")));
        assert!(recorded.iter().any(|l| l.contains("reduceOnly=true")));
    }

    #[tokio::test]
    async fn test_place_market_order_quantizes_by_symbol_trade_spec_and_rejects_below_min_qty() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line);
                    let body = r#"{"orderId":1501,"status":"FILLED","executedQty":"12","avgPrice":"0.25"}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let doge_spec = SymbolTradeSpec {
            symbol: "DOGEUSDT".into(),
            base_asset: "DOGE".into(),
            quote_asset: "USDT".into(),
            tick_size: 0.0001,
            step_size: 1.0,
            min_qty: 5.0,
            min_notional: 5.0,
            price_precision: 4,
            quantity_precision: 0,
        };

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("mock exec");

        // Rejects below min_qty BEFORE hitting network
        let err = exec
            .place_market_order_with_stop(
                "tn_key",
                "tn_sec",
                &TestnetOrderRequest {
                    symbol: "DOGEUSDT",
                    side: PositionSideLabel::Short,
                    qty: 4.9,
                    stop_price: 0.27123,
                    client_order_id: "bcm_min_reject",
                    spec: Some(&doge_spec),
                },
            )
            .await
            .expect_err("must reject below min_qty");
        assert!(matches!(err, TestnetOrderError::InvalidInput(_)));
        assert!(requests.lock().unwrap().is_empty());

        // Short stop_price rounds UP to tick_size, qty floors to integer step_size
        let receipt = exec
            .place_market_order_with_stop(
                "tn_key",
                "tn_sec",
                &TestnetOrderRequest {
                    symbol: "DOGEUSDT",
                    side: PositionSideLabel::Short,
                    qty: 12.78,
                    stop_price: 0.27123,
                    client_order_id: "bcm_doge_1",
                    spec: Some(&doge_spec),
                },
            )
            .await
            .expect("quantized order");
        assert_eq!(receipt.stop_order_id, Some(1501));

        let recorded = requests.lock().unwrap();
        assert!(recorded.iter().any(|l| l.contains("quantity=12&")));
        assert!(recorded.iter().any(|l| l.contains("stopPrice=0.2713&")));
    }

    #[tokio::test]
    async fn test_stop_market_failure_must_compensate_and_return_err() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let (status, body) = if line.contains("type=STOP_MARKET") {
                        ("400 Bad Request", r#"{"code":-1111,"msg":"Precision is over the maximum defined for this asset."}"#.to_string())
                    } else if line.contains("reduceOnly=true") {
                        ("200 OK", r#"{"orderId":2002,"executedQty":"10","avgPrice":"0.25"}"#.to_string())
                    } else {
                        ("200 OK", r#"{"orderId":2001,"status":"FILLED","executedQty":"10","avgPrice":"0.25"}"#.to_string())
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("mock exec");
        let res = exec
            .place_market_order_with_stop(
                "tn_key",
                "tn_sec",
                &TestnetOrderRequest {
                    symbol: "DOGEUSDT",
                    side: PositionSideLabel::Long,
                    qty: 10.0,
                    stop_price: 0.23,
                    client_order_id: "bcm_red_1",
                    spec: None,
                },
            )
            .await;
        assert!(
            matches!(
                res,
                Err(TestnetOrderError::StopRejectedCompensated {
                    entry_order_id: 2001,
                    close_order_id: Some(2002),
                    ..
                })
            ),
            "STOP_MARKET failure must compensate and return StopRejectedCompensated: {res:?}"
        );
        let recorded = requests.lock().unwrap();
        assert!(
            recorded.iter().any(|l| l.contains("symbol=DOGEUSDT") && l.contains("side=SELL") && l.contains("reduceOnly=true") && l.contains("quantity=10&")),
            "must send compensating reduceOnly close for DOGEUSDT with quantized qty: {recorded:?}"
        );
    }

    #[tokio::test]
    async fn test_stop_market_and_compensation_close_both_fail_returns_critical_err() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();

                    let (status, body) = if line.contains("type=STOP_MARKET") {
                        ("400 Bad Request", r#"{"code":-2021,"msg":"Order would immediately trigger."}"#.to_string())
                    } else if line.contains("reduceOnly=true") {
                        ("503 Service Unavailable", r#"{"code":-1001,"msg":"close failed"}"#.to_string())
                    } else {
                        ("200 OK", r#"{"orderId":2101,"status":"FILLED","executedQty":"0.05","avgPrice":"47000"}"#.to_string())
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("mock exec");
        let res = exec
            .place_market_order_with_stop(
                "tn_key",
                "tn_sec",
                &TestnetOrderRequest {
                    symbol: "BTCUSDT",
                    side: PositionSideLabel::Long,
                    qty: 0.05,
                    stop_price: 46_000.0,
                    client_order_id: "bcm_naked_1",
                    spec: None,
                },
            )
            .await;
        assert!(
            matches!(res, Err(TestnetOrderError::StopRejectedCompensationFailed { entry_order_id: 2101, .. })),
            "must report StopRejectedCompensationFailed when both stop and close fail: {res:?}"
        );
    }

    #[tokio::test]
    async fn test_close_symbols_only_touches_target_symbols_and_preserves_other_positions_and_precision() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let body = if line.contains("/fapi/v2/positionRisk") {
                        // MUUSDT is not in default_symbol_trade_spec (fallback step_size=0.1); positionAmt=1.25 must NOT truncate to 1.2
                        r#"[
                            {"symbol":"MUUSDT","positionAmt":"1.25","entryPrice":"100","markPrice":"101","unRealizedProfit":"1.25","leverage":"5"},
                            {"symbol":"ETHUSDT","positionAmt":"1.25","entryPrice":"2500","markPrice":"2520","unRealizedProfit":"25.0","leverage":"5"},
                            {"symbol":"SOLUSDT","positionAmt":"-5.0","entryPrice":"150","markPrice":"148","unRealizedProfit":"10.0","leverage":"5"}
                        ]"#.to_string()
                    } else if line.contains("DELETE /fapi/v1/allOpenOrders") {
                        r#"{"code":200,"msg":"success"}"#.to_string()
                    } else {
                        r#"{"orderId":3101,"executedQty":"1.25","avgPrice":"101"}"#.to_string()
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("mock exec");
        let closed = exec
            .close_symbols("tn_key", "tn_sec", &["MUUSDT".into()], &HashMap::new())
            .await
            .expect("close single symbol");
        assert_eq!(closed.len(), 1);
        assert!(closed[0].contains("MUUSDT") && closed[0].contains("1.25"));

        let recorded = requests.lock().unwrap();
        assert!(recorded.iter().any(|l| l.contains("DELETE /fapi/v1/allOpenOrders") && l.contains("symbol=MUUSDT")));
        assert!(recorded.iter().any(|l| {
            l.contains("POST /fapi/v1/order")
                && l.contains("symbol=MUUSDT")
                && l.contains("quantity=1.25&")
                && l.contains("reduceOnly=true")
        }));
        assert!(
            !recorded.iter().any(|l| l.contains("ETHUSDT") || l.contains("SOLUSDT")),
            "close_symbols must NEVER cancel or close unrelated positions: {recorded:?}"
        );
    }

    #[tokio::test]
    async fn test_emergency_close_all_surfaces_cancel_order_errors_and_attempts_all_positions() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let (status, body) = if line.contains("/fapi/v2/positionRisk") {
                        ("200 OK", r#"[
                            {"symbol":"BTCUSDT","positionAmt":"0.05","entryPrice":"47000","markPrice":"47200","unRealizedProfit":"10.0","leverage":"5"},
                            {"symbol":"ETHUSDT","positionAmt":"1.0","entryPrice":"2500","markPrice":"2520","unRealizedProfit":"20.0","leverage":"5"}
                        ]"#.to_string())
                    } else if line.contains("DELETE /fapi/v1/allOpenOrders") && line.contains("symbol=BTCUSDT") {
                        ("500 Internal Server Error", r#"{"code":-1000,"msg":"cancel failed"}"#.to_string())
                    } else if line.contains("DELETE /fapi/v1/allOpenOrders") {
                        ("200 OK", r#"{"code":200,"msg":"success"}"#.to_string())
                    } else {
                        ("200 OK", r#"{"orderId":3001,"executedQty":"0.05","avgPrice":"47200"}"#.to_string())
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("mock exec");
        let res = exec
            .emergency_close_all("tn_key", "tn_sec", &["BTCUSDT".into()], &HashMap::new())
            .await;
        let err = res.expect_err("cancel open orders failure must be surfaced");
        assert!(err.contains("撤销 BTCUSDT 挂单失败"), "unexpected err: {err}");

        let recorded = requests.lock().unwrap();
        assert!(recorded.iter().any(|l| l.contains("POST /fapi/v1/order") && l.contains("symbol=BTCUSDT")));
        assert!(recorded.iter().any(|l| l.contains("POST /fapi/v1/order") && l.contains("symbol=ETHUSDT")));
    }

    #[tokio::test]
    async fn test_pyramid_add_updates_stop_and_compensates_full_exposure_if_new_stop_fails() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let (status, body) = if line.contains("type=STOP_MARKET") {
                        ("400 Bad Request", r#"{"code":-2021,"msg":"stop immediately trigger"}"#.to_string())
                    } else if line.contains("/fapi/v2/positionRisk") {
                        ("200 OK", r#"[{"symbol":"BTCUSDT","positionAmt":"0.08","entryPrice":"50500","markPrice":"51000","unRealizedProfit":"40.0","leverage":"5"}]"#.to_string())
                    } else if line.contains("DELETE /fapi/v1/allOpenOrders") {
                        ("200 OK", r#"{"code":200,"msg":"success"}"#.to_string())
                    } else {
                        ("200 OK", r#"{"orderId":4001,"status":"FILLED","executedQty":"0.03","avgPrice":"51000"}"#.to_string())
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("mock exec");
        let err = exec
            .place_pyramid_add_with_stop(
                "tn_key",
                "tn_sec",
                &TestnetOrderRequest {
                    symbol: "BTCUSDT",
                    side: PositionSideLabel::Long,
                    qty: 0.03,
                    stop_price: 50_000.0,
                    client_order_id: "bcm_pyr_1",
                    spec: None,
                },
                0.05,
            )
            .await
            .expect_err("failed new stop after add must flatten full position");
        assert!(matches!(err, TestnetOrderError::StopRejectedCompensated { .. }));

        let recorded = requests.lock().unwrap();
        assert!(recorded.iter().any(|l| l.contains("POST /fapi/v1/order") && l.contains("quantity=0.080") && l.contains("reduceOnly=true")));
    }

    #[tokio::test]
    async fn test_testnet_http_error_strips_signed_query_and_requires_https_remote() {
        assert!(
            TestnetExecutor::new(Some("http://testnet.binancefuture.com")).is_err(),
            "remote testnet URL must enforce https://"
        );

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            while let Ok((socket, _)) = listener.accept().await {
                drop(socket);
            }
        });

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("mock exec");
        let err = exec
            .fetch_usdt_balance("tn_key_abc", "tn_secret_xyz")
            .await
            .expect_err("dropped socket must return transport error");
        assert!(
            !err.contains("signature=") && !err.contains("timestamp=") && !err.contains(&addr.to_string()),
            "Testnet error must strip signed URL and signature query, got: {err}"
        );
    }

    #[tokio::test]
    async fn test_reduce_position_with_stop_sends_reduce_only_and_updates_stop() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let body = if line.contains("DELETE /fapi/v1/allOpenOrders") {
                        r#"{"code":200,"msg":"success"}"#
                    } else if line.contains("type=STOP_MARKET") {
                        r#"{"orderId":8002}"#
                    } else {
                        r#"{"orderId":8001,"status":"FILLED","executedQty":"0.025","avgPrice":"52000"}"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("mock exec");
        let receipt = exec
            .reduce_position_with_stop(
                "tn_key",
                "tn_sec",
                &TestnetOrderRequest {
                    symbol: "BTCUSDT",
                    side: PositionSideLabel::Long,
                    qty: 0.025,
                    stop_price: 50_000.0,
                    client_order_id: "bcm_2r_btcusdt_1",
                    spec: None,
                },
                0.025,
            )
            .await
            .expect("2R partial reduce + breakeven stop must succeed");
        assert_eq!(receipt.entry_order_id, 8001);
        assert_eq!(receipt.stop_order_id, Some(8002));

        let recorded = requests.lock().unwrap();
        assert!(recorded.iter().any(|l| {
            l.contains("POST /fapi/v1/order")
                && l.contains("side=SELL")
                && l.contains("reduceOnly=true")
                && l.contains("quantity=0.025")
        }));
        assert!(recorded.iter().any(|l| l.contains("DELETE /fapi/v1/allOpenOrders")));
        assert!(recorded.iter().any(|l| {
            l.contains("type=STOP_MARKET")
                && l.contains("side=SELL")
                && l.contains("stopPrice=50000.0")
        }));
    }

    #[tokio::test]
    async fn test_set_leverage_signs_and_posts_to_fapi_v1_leverage() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let (status, body) = if line.contains("symbol=BADUSDT") {
                        ("400 Bad Request", r#"{"code":-4028,"msg":"Leverage 7 is not valid"}"#)
                    } else {
                        ("200 OK", r#"{"leverage":7,"maxNotionalValue":"1000000","symbol":"BTCUSDT"}"#)
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("exec");
        let confirmed = exec
            .set_leverage("tn_key", "tn_sec", "btcusdt", 7)
            .await
            .expect("set_leverage");
        assert_eq!(confirmed, 7);

        let err = exec
            .set_leverage("tn_key", "tn_sec", "BADUSDT", 7)
            .await
            .expect_err("HTTP 400 must fail");
        assert!(err.contains("Leverage 7 is not valid"));

        let recorded = requests.lock().unwrap();
        assert!(recorded.iter().any(|l| {
            l.starts_with("POST /fapi/v1/leverage?")
                && l.contains("symbol=BTCUSDT")
                && l.contains("leverage=7")
                && l.contains("signature=")
        }));
    }

    #[tokio::test]
    async fn test_parse_num_and_fetch_open_positions_reject_nan_and_infinity() {
        assert_eq!(parse_num(&serde_json::json!("NaN")), None);
        assert_eq!(parse_num(&serde_json::json!("Infinity")), None);
        assert_eq!(parse_num(&serde_json::json!("-Infinity")), None);
        assert_eq!(parse_num(&serde_json::json!("0.25")), Some(0.25));

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let body = if line.contains("/fapi/v2/positionRisk") {
                        r#"[{"symbol":"BTCUSDT","positionAmt":"NaN","entryPrice":"50000","markPrice":"50000","unRealizedProfit":"NaN","leverage":"5"},{"symbol":"ETHUSDT","positionAmt":"-Infinity","entryPrice":"2500","markPrice":"2500","unRealizedProfit":"0","leverage":"5"}]"#
                    } else if line.contains("DELETE /fapi/v1/allOpenOrders") {
                        r#"{"code":200,"msg":"success"}"#
                    } else {
                        r#"{"orderId":1}"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("exec");
        let positions = exec
            .fetch_open_positions("tn_key", "tn_sec")
            .await
            .expect("fetch_open_positions");
        assert!(
            positions.is_empty(),
            "NaN/Infinity positionAmt must be rejected instead of emitted: {positions:?}"
        );
    }

    #[tokio::test]
    async fn test_testnet_executor_respects_custom_proxy_mode() {
        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        let proxy_reqs = Arc::new(Mutex::new(Vec::<String>::new()));
        let reqs_bg = proxy_reqs.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                let log = reqs_bg.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    log.lock().unwrap().push(raw.lines().next().unwrap_or("").to_string());
                    let body = r#"[{"asset":"USDT","balance":"2500.0","availableBalance":"2400.0"}]"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let dead_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind dead");
        let dead_addr = dead_listener.local_addr().expect("dead addr");
        drop(dead_listener);

        let exec = TestnetExecutor::new_with_proxy(
            Some(&format!("http://{dead_addr}")),
            &ProxyMode::CustomProxy {
                url: format!("http://{proxy_addr}"),
            },
        )
        .expect("exec with custom proxy");
        let bal = exec
            .fetch_usdt_balance("tn_key", "tn_sec")
            .await
            .expect("balance via custom proxy");
        assert!((bal - 2400.0).abs() < 1e-6);
        assert_eq!(proxy_reqs.lock().unwrap().len(), 1);
    }
}

use crate::{ensure_rustls_provider, BinanceNetError, EndpointPool};
use bcm_anomaly::{
    estimate_liquidation_bands, rank_funding_extremes, DerivativesOverview, FundingRateRankItem,
    LiquidationOrderTick, LongShortRatioPoint, OiSeriesPoint, TakerVolumePoint,
};
use serde_json::Value;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

fn parse_f64(v: Option<&Value>) -> f64 {
    match v {
        Some(Value::Number(n)) => n.as_f64().filter(|x| x.is_finite()).unwrap_or(0.0),
        Some(Value::String(s)) => s
            .trim()
            .parse::<f64>()
            .ok()
            .filter(|x| x.is_finite())
            .unwrap_or(0.0),
        _ => 0.0,
    }
}

fn parse_i64(v: Option<&Value>) -> i64 {
    match v {
        Some(Value::Number(n)) => n.as_i64().unwrap_or(0),
        Some(Value::String(s)) => s.trim().parse::<i64>().unwrap_or(0),
        _ => 0,
    }
}

fn validate_symbol(raw: &str) -> Result<String, BinanceNetError> {
    let s = raw.trim().to_ascii_uppercase();
    if s.is_empty() || s.len() > 24 || !s.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(BinanceNetError::InvalidPayload(format!(
            "invalid contract symbol: {raw}"
        )));
    }
    Ok(s)
}

fn normalize_period(raw: &str) -> &'static str {
    match raw.trim() {
        "15m" => "15m",
        "1h" => "1h",
        "4h" => "4h",
        _ => "5m",
    }
}

#[derive(Debug, Clone)]
pub struct DerivativesClient {
    pool: Arc<EndpointPool>,
}

impl DerivativesClient {
    pub fn new(pool: Arc<EndpointPool>) -> Self {
        Self { pool }
    }

    pub fn pool(&self) -> Arc<EndpointPool> {
        self.pool.clone()
    }

    pub async fn fetch_perpetual_funding_rates(
        &self,
    ) -> Result<Vec<FundingRateRankItem>, BinanceNetError> {
        let root = self.pool.get_json("/fapi/v1/premiumIndex").await?;
        let Some(arr) = root.as_array() else {
            return Err(BinanceNetError::InvalidPayload(
                "expected array from /fapi/v1/premiumIndex".into(),
            ));
        };

        let mut items = Vec::with_capacity(arr.len());
        for row in arr {
            let Some(sym) = row.get("symbol").and_then(|v| v.as_str()).map(str::trim) else {
                continue;
            };
            let next_funding_time_ms = parse_i64(row.get("nextFundingTime"));
            // Review Focus #4: exclude quarterly delivery/tradfi contracts (`_270326` or `nextFundingTime == 0`)
            if next_funding_time_ms <= 0
                || sym.contains('_')
                || (!sym.ends_with("USDT") && !sym.ends_with("USDC"))
            {
                continue;
            }
            let mark_price = parse_f64(row.get("markPrice"));
            let index_price = parse_f64(row.get("indexPrice"));
            if mark_price <= 0.0 {
                continue;
            }
            let rate_raw = parse_f64(row.get("lastFundingRate"));
            let funding_rate_pct = rate_raw * 100.0;
            let annualized_pct = funding_rate_pct * 3.0 * 365.0;

            items.push(FundingRateRankItem {
                symbol: sym.to_string(),
                mark_price,
                index_price,
                funding_rate_pct,
                annualized_pct,
                next_funding_time_ms,
            });
        }
        Ok(items)
    }

    async fn try_fetch_coinglass_1h_liq(
        symbol: &str,
        api_key: &str,
    ) -> Option<(f64, f64)> {
        ensure_rustls_provider();
        let base_coin = symbol
            .strip_suffix("USDT")
            .or_else(|| symbol.strip_suffix("USDC"))
            .unwrap_or(symbol);
        let client = reqwest::Client::builder()
            .timeout(Duration::from_millis(2_500))
            .build()
            .ok()?;
        let resp = client
            .get("https://open-api-v3.coinglass.com/api/futures/liquidation/v2/coin-list")
            .header("CG-API-KEY", api_key.trim())
            .send()
            .await
            .ok()?;
        if !resp.status().is_success() {
            return None;
        }
        let json: Value = resp.json().await.ok()?;
        if json.get("code").and_then(|v| v.as_str()) != Some("0") {
            return None;
        }
        let list = json.get("data")?.as_array()?;
        let row = list
            .iter()
            .find(|r| r.get("symbol").and_then(|s| s.as_str()) == Some(base_coin))?;
        let long_1h = parse_f64(row.get("longVolUsd1h"));
        let short_1h = parse_f64(row.get("shortVolUsd1h"));
        Some((long_1h, short_1h))
    }

    pub async fn fetch_derivatives_overview(
        &self,
        symbol: &str,
        period: &str,
        funding_snapshot: &[FundingRateRankItem],
        recent_liqs: &[LiquidationOrderTick],
        coinglass_api_key: Option<&str>,
    ) -> Result<DerivativesOverview, BinanceNetError> {
        let sym = validate_symbol(symbol)?;
        let per = normalize_period(period);
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);

        let prem_path = format!("/fapi/v1/premiumIndex?symbol={sym}");
        let oi_path = format!("/futures/data/openInterestHist?symbol={sym}&period={per}&limit=24");
        let ls_path =
            format!("/futures/data/topLongShortPositionRatio?symbol={sym}&period={per}&limit=24");
        let tk_path =
            format!("/futures/data/takerlongshortRatio?symbol={sym}&period={per}&limit=24");

        let (prem_res, oi_res, ls_res, tk_res) = tokio::join!(
            self.pool.get_json(&prem_path),
            self.pool.get_json(&oi_path),
            self.pool.get_json(&ls_path),
            self.pool.get_json(&tk_path),
        );

        let prem = prem_res?;
        let oi_root = oi_res?;
        let mark_price = parse_f64(prem.get("markPrice"));
        let index_price = parse_f64(prem.get("indexPrice"));
        let funding_rate_pct = parse_f64(prem.get("lastFundingRate")) * 100.0;
        let next_funding_time_ms = parse_i64(prem.get("nextFundingTime"));

        let mut oi_series: Vec<OiSeriesPoint> = Vec::new();
        if let Some(arr) = oi_root.as_array() {
            let mut prev_val: Option<f64> = None;
            for row in arr {
                let qty = parse_f64(row.get("sumOpenInterest"));
                let val = parse_f64(row.get("sumOpenInterestValue"));
                let ts = parse_i64(row.get("timestamp"));
                let chg = match prev_val {
                    Some(p) if p > 1e-6 => (val - p) / p * 100.0,
                    _ => 0.0,
                };
                if val > 0.0 {
                    prev_val = Some(val);
                    oi_series.push(OiSeriesPoint {
                        timestamp_ms: ts,
                        open_interest_qty: qty,
                        open_interest_usdt: val,
                        change_pct: chg,
                    });
                }
            }
        }

        let current_oi_usdt = oi_series.last().map(|p| p.open_interest_usdt).unwrap_or(0.0);
        let oi_change_5m_pct = oi_series.last().map(|p| p.change_pct).unwrap_or(0.0);
        let oi_change_1h_pct = if oi_series.len() >= 2 {
            let lookback_idx = oi_series.len().saturating_sub(13);
            let base = oi_series[lookback_idx].open_interest_usdt;
            if base > 1e-6 {
                (current_oi_usdt - base) / base * 100.0
            } else {
                0.0
            }
        } else {
            0.0
        };

        let top_ls_series: Vec<LongShortRatioPoint> = ls_res
            .ok()
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default()
            .iter()
            .map(|r| LongShortRatioPoint {
                timestamp_ms: parse_i64(r.get("timestamp")),
                long_account_pct: parse_f64(r.get("longAccount")) * 100.0,
                short_account_pct: parse_f64(r.get("shortAccount")) * 100.0,
                long_short_ratio: parse_f64(r.get("longShortRatio")),
            })
            .collect();

        let (top_trader_long_pct, top_trader_short_pct, top_trader_ls_ratio) = top_ls_series
            .last()
            .map(|p| (p.long_account_pct, p.short_account_pct, p.long_short_ratio))
            .unwrap_or((50.0, 50.0, 1.0));

        let taker_vol_series: Vec<TakerVolumePoint> = tk_res
            .ok()
            .and_then(|v| v.as_array().cloned())
            .unwrap_or_default()
            .iter()
            .map(|r| TakerVolumePoint {
                timestamp_ms: parse_i64(r.get("timestamp")),
                buy_vol: parse_f64(r.get("buyVol")),
                sell_vol: parse_f64(r.get("sellVol")),
                buy_sell_ratio: parse_f64(r.get("buySellRatio")),
            })
            .collect();

        let (taker_buy_pct, taker_sell_pct, taker_bs_ratio) = taker_vol_series
            .last()
            .map(|t| {
                let sum = t.buy_vol + t.sell_vol;
                if sum > 1e-8 {
                    (
                        t.buy_vol / sum * 100.0,
                        t.sell_vol / sum * 100.0,
                        t.buy_sell_ratio,
                    )
                } else {
                    (50.0, 50.0, 1.0)
                }
            })
            .unwrap_or((50.0, 50.0, 1.0));

        let mut liq_long_1h_usdt: f64 = recent_liqs
            .iter()
            .filter(|l| {
                l.symbol.eq_ignore_ascii_case(&sym)
                    && now_ms.saturating_sub(l.timestamp_ms) <= 3_600_000
                    && l.side.eq_ignore_ascii_case("SELL")
            })
            .map(|l| l.notional_usdt)
            .sum();
        let mut liq_short_1h_usdt: f64 = recent_liqs
            .iter()
            .filter(|l| {
                l.symbol.eq_ignore_ascii_case(&sym)
                    && now_ms.saturating_sub(l.timestamp_ms) <= 3_600_000
                    && l.side.eq_ignore_ascii_case("BUY")
            })
            .map(|l| l.notional_usdt)
            .sum();

        let mut coinglass_api_enhanced = false;
        if let Some(key) = coinglass_api_key.filter(|k| !k.trim().is_empty()) {
            if let Some((cg_long, cg_short)) = Self::try_fetch_coinglass_1h_liq(&sym, key).await {
                liq_long_1h_usdt = liq_long_1h_usdt.max(cg_long);
                liq_short_1h_usdt = liq_short_1h_usdt.max(cg_short);
                coinglass_api_enhanced = true;
            }
        }

        let liquidation_bands = estimate_liquidation_bands(
            mark_price,
            current_oi_usdt,
            top_trader_long_pct,
            taker_bs_ratio,
        );
        let (funding_top_positive, funding_top_negative) =
            rank_funding_extremes(funding_snapshot, 8);

        let mut sym_recent: Vec<LiquidationOrderTick> = recent_liqs
            .iter()
            .rev()
            .take(30)
            .cloned()
            .collect();
        sym_recent.sort_by(|a, b| b.timestamp_ms.cmp(&a.timestamp_ms));

        Ok(DerivativesOverview {
            symbol: sym,
            period: per.to_string(),
            mark_price,
            index_price,
            funding_rate_pct,
            next_funding_time_ms,
            current_oi_usdt,
            oi_change_5m_pct,
            oi_change_1h_pct,
            top_trader_long_pct,
            top_trader_short_pct,
            top_trader_ls_ratio,
            taker_buy_pct,
            taker_sell_pct,
            taker_bs_ratio,
            liq_long_1h_usdt,
            liq_short_1h_usdt,
            oi_series,
            top_ls_series,
            taker_vol_series,
            liquidation_bands,
            funding_top_positive,
            funding_top_negative,
            recent_liquidations: sym_recent,
            coinglass_api_enhanced,
            fetched_at_ms: now_ms,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bcm_core::ProxyMode;
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    async fn spawn_derivatives_router() -> (String, String) {
        let l451 = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr451 = l451.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = l451.accept().await {
                tokio::spawn(async move {
                    let mut b = [0u8; 1024];
                    let _ = s.read(&mut b).await;
                    let _ = s
                        .write_all(b"HTTP/1.1 451 Restricted\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
                        .await;
                });
            }
        });

        let lok = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addrok = lok.local_addr().unwrap();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = lok.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let first = req.lines().next().unwrap_or("");
                    let body = if first.contains("/fapi/v1/premiumIndex?symbol=BTCUSDT") {
                        r#"{"symbol":"BTCUSDT","markPrice":"45100.0","indexPrice":"45110.0","lastFundingRate":"-0.0001805","nextFundingTime":1796457600000}"#
                    } else if first.contains("/fapi/v1/premiumIndex") {
                        r#"[{"symbol":"BTCUSDT","markPrice":"45100.0","indexPrice":"45110.0","lastFundingRate":"-0.0001805","nextFundingTime":1796457600000},{"symbol":"ETHUSDT_270326","markPrice":"2600.0","indexPrice":"2500.0","lastFundingRate":"0.0","nextFundingTime":0},{"symbol":"AGTUSDT","markPrice":"0.023","indexPrice":"0.0229","lastFundingRate":"0.0015","nextFundingTime":1796457600000}]"#
                    } else if first.contains("/futures/data/openInterestHist") {
                        r#"[{"symbol":"BTCUSDT","sumOpenInterest":"110000.0","sumOpenInterestValue":"4950000000.0","timestamp":1796453100000},{"symbol":"BTCUSDT","sumOpenInterest":"113700.0","sumOpenInterestValue":"5127870000.0","timestamp":1796453400000}]"#
                    } else if first.contains("/futures/data/topLongShortPositionRatio") {
                        r#"[{"symbol":"BTCUSDT","longAccount":"0.6817","shortAccount":"0.3183","longShortRatio":"2.1419","timestamp":1796453400000}]"#
                    } else if first.contains("/futures/data/takerlongshortRatio") {
                        r#"[{"buySellRatio":"1.2725","buyVol":"495.7","sellVol":"389.5","timestamp":1796453400000}]"#
                    } else {
                        r#"[]"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        (format!("http://{addr451}"), format!("http://{addrok}"))
    }

    #[tokio::test]
    async fn test_derivatives_client_fails_over_451_and_filters_delivery_contracts() {
        let (u451, uok) = spawn_derivatives_router().await;
        let pool = Arc::new(
            EndpointPool::new(vec![u451, uok], ProxyMode::DirectFirstAuto, Duration::from_secs(2))
                .unwrap(),
        );
        let client = DerivativesClient::new(pool);

        let rates = client
            .fetch_perpetual_funding_rates()
            .await
            .expect("failover 451 and parse funding");
        assert_eq!(
            rates.len(),
            2,
            "Delivery contract ETHUSDT_270326 with nextFundingTime=0 must be excluded"
        );
        assert!(rates.iter().all(|r| !r.symbol.contains('_')));

        let overview = client
            .fetch_derivatives_overview("BTCUSDT", "5m", &rates, &[], None)
            .await
            .expect("derivatives overview");
        assert_eq!(overview.symbol, "BTCUSDT");
        assert!(
            (overview.oi_change_5m_pct
                - ((5_127_870_000.0 - 4_950_000_000.0) / 4_950_000_000.0 * 100.0))
                .abs()
                < 0.05
        );
        assert!((overview.top_trader_long_pct - 68.17).abs() < 0.05);
        assert_eq!(overview.liquidation_bands.len(), 8);
        assert_eq!(overview.funding_top_positive[0].symbol, "AGTUSDT");
    }
}

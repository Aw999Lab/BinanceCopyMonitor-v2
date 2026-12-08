use crate::endpoints::SystemProxyDetector;
use crate::{ensure_rustls_provider, BinanceNetError, EndpointPool};
use bcm_anomaly::{
    estimate_liquidation_bands, rank_funding_extremes, DerivativesOverview, FundingRateRankItem,
    LiquidationOrderTick, LongShortRatioPoint, OiSeriesPoint, TakerVolumePoint,
};
use bcm_core::ProxyMode;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::sync::RwLock;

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

pub type CoinGlassCache = Arc<RwLock<Option<(i64, HashMap<String, (f64, f64)>)>>>;

pub fn new_cg_cache() -> CoinGlassCache {
    Arc::new(RwLock::new(None))
}

fn build_cg_http_client_with_sig(
    proxy_mode: &ProxyMode,
    sys_sig: Option<&str>,
    detector: &SystemProxyDetector,
) -> reqwest::Client {
    ensure_rustls_provider();
    let mut b = reqwest::Client::builder().timeout(Duration::from_millis(2_500));
    match proxy_mode {
        ProxyMode::DirectFirstAuto | ProxyMode::SystemProxy => {
            if detector.uses_explicit_proxy_url() {
                match sys_sig {
                    Some(url) => {
                        if let Ok(px) = reqwest::Proxy::all(url.trim()) {
                            b = b.proxy(px);
                        }
                    }
                    None => {
                        b = b.no_proxy();
                    }
                }
            } else if sys_sig.is_none() {
                b = b.no_proxy();
            }
        }
        ProxyMode::CustomProxy { url } => {
            if let Ok(px) = reqwest::Proxy::all(url.trim()) {
                b = b.proxy(px);
            }
        }
    }
    b.build().unwrap_or_default()
}

pub fn build_cg_http_client(proxy_mode: &ProxyMode) -> reqwest::Client {
    let detector = SystemProxyDetector::Os;
    let sys_sig = detector.current_signature();
    build_cg_http_client_with_sig(proxy_mode, sys_sig.as_deref(), &detector)
}

#[derive(Debug, Clone)]
pub struct DerivativesHttpPool {
    proxy_mode: ProxyMode,
    system_proxy_sig: Option<String>,
    detector: SystemProxyDetector,
    cg_client: reqwest::Client,
    cg_cache: CoinGlassCache,
}

impl DerivativesHttpPool {
    pub fn new(proxy_mode: &ProxyMode) -> Self {
        Self::new_with_detector(proxy_mode, SystemProxyDetector::Os)
    }

    fn new_with_detector(proxy_mode: &ProxyMode, detector: SystemProxyDetector) -> Self {
        let sys_sig = if matches!(proxy_mode, ProxyMode::CustomProxy { .. }) {
            None
        } else {
            detector.current_signature()
        };
        let cg_client = build_cg_http_client_with_sig(proxy_mode, sys_sig.as_deref(), &detector);
        Self {
            proxy_mode: proxy_mode.clone(),
            system_proxy_sig: sys_sig,
            detector,
            cg_client,
            cg_cache: new_cg_cache(),
        }
    }

    #[cfg(test)]
    pub(crate) fn new_with_proxy_detector_for_test(
        proxy_mode: &ProxyMode,
        detector_fn: Arc<dyn Fn() -> Option<String> + Send + Sync>,
    ) -> Self {
        Self::new_with_detector(proxy_mode, SystemProxyDetector::Mock(detector_fn))
    }

    pub fn update_proxy(&mut self, proxy_mode: &ProxyMode) -> bool {
        let next_sig = if matches!(proxy_mode, ProxyMode::CustomProxy { .. }) {
            None
        } else {
            self.detector.current_signature()
        };
        if &self.proxy_mode != proxy_mode || self.system_proxy_sig != next_sig {
            self.proxy_mode = proxy_mode.clone();
            self.system_proxy_sig = next_sig.clone();
            self.cg_client =
                build_cg_http_client_with_sig(proxy_mode, next_sig.as_deref(), &self.detector);
            true
        } else {
            false
        }
    }

    pub fn client_for(
        &mut self,
        pool: Arc<EndpointPool>,
        proxy_mode: &ProxyMode,
    ) -> DerivativesClient {
        self.update_proxy(proxy_mode);
        DerivativesClient::with_shared(pool, self.cg_client.clone(), self.cg_cache.clone())
    }

    pub fn matches_proxy(&self, proxy_mode: &ProxyMode) -> bool {
        if &self.proxy_mode != proxy_mode {
            return false;
        }
        if matches!(proxy_mode, ProxyMode::CustomProxy { .. }) {
            return true;
        }
        self.system_proxy_sig == self.detector.current_signature()
    }

    #[cfg(test)]
    pub(crate) fn system_proxy_signature(&self) -> Option<&str> {
        self.system_proxy_sig.as_deref()
    }

    pub fn build_client(&self, pool: Arc<EndpointPool>) -> DerivativesClient {
        DerivativesClient::with_shared(pool, self.cg_client.clone(), self.cg_cache.clone())
    }

    pub fn cg_cache(&self) -> &CoinGlassCache {
        &self.cg_cache
    }
}

fn parse_oi_series_json(oi_root: &Value) -> Vec<OiSeriesPoint> {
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
    oi_series
}

#[derive(Debug, Clone)]
pub struct DerivativesClient {
    pool: Arc<EndpointPool>,
    cg_client: reqwest::Client,
    cg_cache: CoinGlassCache,
}

impl DerivativesClient {
    pub fn new(pool: Arc<EndpointPool>) -> Self {
        Self::with_proxy(pool, &ProxyMode::DirectFirstAuto)
    }

    pub fn with_proxy(pool: Arc<EndpointPool>, proxy_mode: &ProxyMode) -> Self {
        Self::with_shared(pool, build_cg_http_client(proxy_mode), new_cg_cache())
    }

    pub fn with_shared(
        pool: Arc<EndpointPool>,
        cg_client: reqwest::Client,
        cg_cache: CoinGlassCache,
    ) -> Self {
        Self {
            pool,
            cg_client,
            cg_cache,
        }
    }

    pub fn pool(&self) -> Arc<EndpointPool> {
        self.pool.clone()
    }

    pub fn cg_cache(&self) -> &CoinGlassCache {
        &self.cg_cache
    }

    pub async fn fetch_perpetual_funding_rates(
        &self,
    ) -> Result<Vec<FundingRateRankItem>, BinanceNetError> {
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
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
            // Exclude quarterly delivery contracts (`_270326`, `nextFundingTime == 0`) AND delisted/settled contracts in the past
            if next_funding_time_ms <= now_ms.saturating_sub(300_000)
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
        &self,
        symbol: &str,
        api_key: &str,
        now_ms: i64,
    ) -> Option<(f64, f64)> {
        let base_coin = symbol
            .strip_suffix("USDT")
            .or_else(|| symbol.strip_suffix("USDC"))
            .unwrap_or(symbol);

        {
            let guard = self.cg_cache.read().await;
            if let Some((cached_at, map)) = guard.as_ref() {
                if now_ms.saturating_sub(*cached_at) <= 25_000 {
                    return map.get(base_coin).copied();
                }
            }
        }

        let resp = self
            .cg_client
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
        let mut fresh_map = HashMap::with_capacity(list.len());
        for r in list {
            if let Some(coin) = r.get("symbol").and_then(|s| s.as_str()) {
                let l1 = parse_f64(r.get("longVolUsd1h"));
                let s1 = parse_f64(r.get("shortVolUsd1h"));
                fresh_map.insert(coin.to_string(), (l1, s1));
            }
        }
        let found = fresh_map.get(base_coin).copied();
        {
            let mut w = self.cg_cache.write().await;
            *w = Some((now_ms, fresh_map));
        }
        found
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
        let oi_5m_path = format!("/futures/data/openInterestHist?symbol={sym}&period=5m&limit=13");
        let ls_path =
            format!("/futures/data/topLongShortPositionRatio?symbol={sym}&period={per}&limit=24");
        let tk_path =
            format!("/futures/data/takerlongshortRatio?symbol={sym}&period={per}&limit=24");

        let cg_fut = async {
            match coinglass_api_key.filter(|k| !k.trim().is_empty()) {
                Some(k) => self.try_fetch_coinglass_1h_liq(&sym, k, now_ms).await,
                None => None,
            }
        };
        let oi_5m_fut = async {
            if per == "5m" {
                None
            } else {
                self.pool.get_json(&oi_5m_path).await.ok()
            }
        };

        let (prem_res, oi_res, oi_5m_opt, ls_res, tk_res, cg_liq_opt) = tokio::join!(
            self.pool.get_json(&prem_path),
            self.pool.get_json(&oi_path),
            oi_5m_fut,
            self.pool.get_json(&ls_path),
            self.pool.get_json(&tk_path),
            cg_fut,
        );

        let prem = prem_res?;
        let oi_root = oi_res?;
        let mark_price = parse_f64(prem.get("markPrice"));
        let index_price = parse_f64(prem.get("indexPrice"));
        let funding_rate_pct = parse_f64(prem.get("lastFundingRate")) * 100.0;
        let next_funding_time_ms = parse_i64(prem.get("nextFundingTime"));

        let oi_series = parse_oi_series_json(&oi_root);
        let kpi_5m_series = if per == "5m" {
            oi_series.clone()
        } else {
            oi_5m_opt
                .as_ref()
                .map(parse_oi_series_json)
                .unwrap_or_default()
        };

        let current_oi_usdt = oi_series
            .last()
            .or_else(|| kpi_5m_series.last())
            .map(|p| p.open_interest_usdt)
            .unwrap_or(0.0);
        let oi_change_5m_pct = kpi_5m_series.last().map(|p| p.change_pct).unwrap_or(0.0);
        let oi_change_1h_pct = if kpi_5m_series.len() >= 13 {
            let lookback_idx = kpi_5m_series.len() - 13;
            let base = kpi_5m_series[lookback_idx].open_interest_usdt;
            if base > 1e-6 {
                (kpi_5m_series.last().unwrap().open_interest_usdt - base) / base * 100.0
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
        if let Some((cg_long, cg_short)) = cg_liq_opt {
            liq_long_1h_usdt = liq_long_1h_usdt.max(cg_long);
            liq_short_1h_usdt = liq_short_1h_usdt.max(cg_short);
            coinglass_api_enhanced = true;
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
        sym_recent.sort_by_key(|b| std::cmp::Reverse(b.timestamp_ms));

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
                    let now_ms = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    let fut_next = now_ms + 3_600_000;
                    let body = if first.contains("/fapi/v1/premiumIndex?symbol=BTCUSDT") {
                        format!(
                            r#"{{"symbol":"BTCUSDT","markPrice":"45100.0","indexPrice":"45110.0","lastFundingRate":"-0.0001805","nextFundingTime":{fut_next}}}"#
                        )
                    } else if first.contains("/fapi/v1/premiumIndex") {
                        format!(
                            r#"[{{"symbol":"BTCUSDT","markPrice":"45100.0","indexPrice":"45110.0","lastFundingRate":"-0.0001805","nextFundingTime":{fut_next}}},{{"symbol":"ETHUSDT_270326","markPrice":"2600.0","indexPrice":"2500.0","lastFundingRate":"0.0","nextFundingTime":0}},{{"symbol":"DEADUSDT","markPrice":"1.0","indexPrice":"1.0","lastFundingRate":"0.025","nextFundingTime":1700000000000}},{{"symbol":"AGTUSDT","markPrice":"0.023","indexPrice":"0.0229","lastFundingRate":"0.0015","nextFundingTime":{fut_next}}}]"#
                        )
                    } else if first.contains("/futures/data/openInterestHist?symbol=BTCUSDT&period=4h") {
                        r#"[{"symbol":"BTCUSDT","sumOpenInterest":"90000.0","sumOpenInterestValue":"4000000000.0","timestamp":1796400000000},{"symbol":"BTCUSDT","sumOpenInterest":"113700.0","sumOpenInterestValue":"5127870000.0","timestamp":1796414400000}]"#.to_string()
                    } else if first.contains("/futures/data/openInterestHist") {
                        r#"[{"symbol":"BTCUSDT","sumOpenInterest":"110000.0","sumOpenInterestValue":"4950000000.0","timestamp":1796453100000},{"symbol":"BTCUSDT","sumOpenInterest":"113700.0","sumOpenInterestValue":"5127870000.0","timestamp":1796453400000}]"#.to_string()
                    } else if first.contains("/futures/data/topLongShortPositionRatio") {
                        r#"[{"symbol":"BTCUSDT","longAccount":"0.6817","shortAccount":"0.3183","longShortRatio":"2.1419","timestamp":1796453400000}]"#.to_string()
                    } else if first.contains("/futures/data/takerlongshortRatio") {
                        r#"[{"buySellRatio":"1.2725","buyVol":"495.7","sellVol":"389.5","timestamp":1796453400000}]"#.to_string()
                    } else {
                        r#"[]"#.to_string()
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
            "Delivery ETHUSDT_270326 and delisted past-funding DEADUSDT must both be excluded"
        );
        assert!(rates.iter().all(|r| !r.symbol.contains('_') && r.symbol != "DEADUSDT"));

        // Requesting period="4h" MUST still report true 5m OI delta (~3.59%), NOT 4h delta (+28.2%)!
        let ov_4h = client
            .fetch_derivatives_overview("BTCUSDT", "4h", &rates, &[], None)
            .await
            .expect("4h overview");
        assert!(
            (ov_4h.oi_change_5m_pct - 3.59).abs() < 0.1,
            "4h period view must still report genuine 5m OI delta, got {}",
            ov_4h.oi_change_5m_pct
        );
        assert_eq!(
            ov_4h.oi_change_1h_pct, 0.0,
            "With only 2 x 5m bars (< 13 bars), 1h OI delta must not misreport 5m delta as 1h"
        );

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

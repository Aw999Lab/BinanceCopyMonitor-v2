use crate::futures_api::{
    parse_f64_val, parse_i64_val, sync_futures_server_clock, FuturesServerClock,
};
use crate::{BinanceNetError, EndpointPool};
use bcm_core::{PersonalAccountSnapshot, PersonalPosition, PositionSideLabel};
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};
use tokio::sync::Mutex as AsyncMutex;

/// Computes lowercase hex HMAC-SHA256 signature for Binance signed REST queries.
pub fn sign_hmac_sha256_hex(secret: &str, payload: &str) -> String {
    let key = ring::hmac::Key::new(ring::hmac::HMAC_SHA256, secret.as_bytes());
    let tag = ring::hmac::sign(&key, payload.as_bytes());
    let mut hex = String::with_capacity(tag.as_ref().len() * 2);
    for b in tag.as_ref() {
        use std::fmt::Write as _;
        let _ = write!(&mut hex, "{b:02x}");
    }
    hex
}

/// Strictly read-only client for optional user-supplied Binance Futures API keys.
/// Only `GET /fapi/v2/account` and `GET /fapi/v2/positionRisk` are ever invoked.
#[derive(Debug, Clone)]
pub struct PersonalAccountClient {
    pool: Arc<EndpointPool>,
    clock: Arc<FuturesServerClock>,
    sync_lock: Arc<AsyncMutex<()>>,
}

impl PersonalAccountClient {
    pub fn new(pool: Arc<EndpointPool>) -> Self {
        Self::with_shared_clock(pool, Arc::new(FuturesServerClock::new()))
    }

    pub fn with_shared_clock(pool: Arc<EndpointPool>, clock: Arc<FuturesServerClock>) -> Self {
        Self {
            pool,
            clock,
            sync_lock: Arc::new(AsyncMutex::new(())),
        }
    }

    async fn resync_clock_coalesced(&self) -> Result<i64, BinanceNetError> {
        let _guard = self.sync_lock.lock().await;
        // If another concurrent call just succeeded syncing the clock within 2s, reuse it.
        if self.clock.synced_within(2_000) {
            return Ok(self.clock.offset_ms());
        }
        sync_futures_server_clock(&self.pool, &self.clock).await
    }

    async fn get_signed(&self, path: &str, api_key: &str, api_secret: &str) -> Result<Value, BinanceNetError> {
        let key = api_key.trim();
        let secret = api_secret.trim();
        if key.is_empty() || secret.is_empty() {
            return Err(BinanceNetError::MissingCredentials(
                "请先配置只读 Binance API Key 与 Secret".into(),
            ));
        }

        let headers = [("X-MBX-APIKEY", key)];
        let sign_path = || {
            let now_ms = self.clock.server_now_ms();
            let query = format!("recvWindow=10000&timestamp={now_ms}");
            let sig = sign_hmac_sha256_hex(secret, &query);
            format!("{path}?{query}&signature={sig}")
        };
        match self.pool.get_json_with_signer(&headers, sign_path).await {
            Err(BinanceNetError::TimestampSkew(skew_msg)) => {
                if let Err(sync_err) = self.resync_clock_coalesced().await {
                    eprintln!(
                        "[bcm-binance] personal API -1021 clock resync failed: {sync_err}"
                    );
                    return Err(BinanceNetError::TimestampSkew(skew_msg));
                }
                self.pool.get_json_with_signer(&headers, sign_path).await
            }
            other => other,
        }
    }

    pub async fn fetch_personal_account(
        &self,
        api_key: &str,
        api_secret: &str,
    ) -> Result<PersonalAccountSnapshot, BinanceNetError> {
        let (acc_res, risk_res) = tokio::join!(
            self.get_signed("/fapi/v2/account", api_key, api_secret),
            self.get_signed("/fapi/v2/positionRisk", api_key, api_secret),
        );
        let acc = acc_res?;

        let mut risk_map: HashMap<(String, PositionSideLabel), (Option<f64>, Option<f64>)> =
            HashMap::new();
        let mut data_warning: Option<String> = None;
        match risk_res {
            Ok(risk_json) => {
                if let Some(items) = risk_json.as_array() {
                    for row in items {
                        let Some(sym) = row
                            .get("symbol")
                            .and_then(|v| v.as_str())
                            .map(|s| s.trim().to_ascii_uppercase())
                            .filter(|s| !s.is_empty())
                        else {
                            continue;
                        };
                        let amt = parse_f64_val(row.get("positionAmt")).unwrap_or(0.0);
                        if amt.abs() <= 1e-12 {
                            continue;
                        }
                        let pside = row
                            .get("positionSide")
                            .and_then(|v| v.as_str())
                            .unwrap_or("BOTH")
                            .trim()
                            .to_ascii_uppercase();
                        let side = match pside.as_str() {
                            "LONG" => PositionSideLabel::Long,
                            "SHORT" => PositionSideLabel::Short,
                            _ => {
                                if amt >= 0.0 {
                                    PositionSideLabel::Long
                                } else {
                                    PositionSideLabel::Short
                                }
                            }
                        };
                        let mark = parse_f64_val(row.get("markPrice")).filter(|&v| v > 0.0);
                        let liq = parse_f64_val(row.get("liquidationPrice")).filter(|&v| v > 0.0);
                        risk_map.insert((sym, side), (mark, liq));
                    }
                } else {
                    eprintln!("[bcm-binance] personal /fapi/v2/positionRisk returned non-array payload");
                    data_warning = Some(
                        "持仓风险明细 (/fapi/v2/positionRisk) 返回格式异常，强平价暂不可用，标记价已降级按未实现盈亏推算".into(),
                    );
                }
            }
            Err(err) => {
                let clean = bcm_core::sanitize_error_for_ui(&err.to_string());
                eprintln!("[bcm-binance] personal /fapi/v2/positionRisk degraded: {clean}");
                data_warning = Some(format!(
                    "持仓风险明细 (/fapi/v2/positionRisk) 拉取失败（{clean}），强平价暂不可用，标记价已降级按未实现盈亏推算"
                ));
            }
        }

        let wallet_balance_usdt = parse_f64_val(acc.get("totalWalletBalance")).unwrap_or(0.0);
        let margin_balance_usdt = parse_f64_val(acc.get("totalMarginBalance"))
            .filter(|v| v.is_finite())
            .unwrap_or(wallet_balance_usdt);
        let available_balance_usdt = parse_f64_val(acc.get("availableBalance")).unwrap_or(0.0);
        let unrealized_pnl_usdt = parse_f64_val(acc.get("totalUnrealizedProfit"))
            .or_else(|| parse_f64_val(acc.get("totalUnrealizedPnl")))
            .unwrap_or(0.0);

        let mut positions = Vec::new();
        if let Some(raw_positions) = acc.get("positions").and_then(|v| v.as_array()) {
            for row in raw_positions {
                let Some(sym) = row
                    .get("symbol")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim().to_ascii_uppercase())
                    .filter(|s| !s.is_empty())
                else {
                    continue;
                };
                let amt = parse_f64_val(row.get("positionAmt")).unwrap_or(0.0);
                if amt.abs() <= 1e-12 {
                    continue;
                }
                let pside = row
                    .get("positionSide")
                    .and_then(|v| v.as_str())
                    .unwrap_or("BOTH")
                    .trim()
                    .to_ascii_uppercase();
                let side = match pside.as_str() {
                    "LONG" => PositionSideLabel::Long,
                    "SHORT" => PositionSideLabel::Short,
                    _ => {
                        if amt >= 0.0 {
                            PositionSideLabel::Long
                        } else {
                            PositionSideLabel::Short
                        }
                    }
                };
                let qty = amt.abs();
                let entry_price = parse_f64_val(row.get("entryPrice")).unwrap_or(0.0);
                let unrealized_pnl = parse_f64_val(row.get("unrealizedProfit"))
                    .or_else(|| parse_f64_val(row.get("unRealizedProfit")))
                    .unwrap_or(0.0);
                let leverage = parse_i64_val(row.get("leverage"))
                    .or_else(|| {
                        parse_f64_val(row.get("leverage"))
                            .filter(|v| v.is_finite() && *v >= 1.0)
                            .map(|v| v.round() as i64)
                    })
                    .unwrap_or(1)
                    .clamp(1, 200) as u32;
                let isolated = row
                    .get("isolated")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);

                let (risk_mark, liq_price) = risk_map
                    .get(&(sym.clone(), side))
                    .copied()
                    .unwrap_or((None, None));
                let mark_price = risk_mark.unwrap_or_else(|| {
                    if qty > 1e-12 && entry_price > 0.0 {
                        let derived = match side {
                            PositionSideLabel::Long => entry_price + unrealized_pnl / qty,
                            PositionSideLabel::Short => entry_price - unrealized_pnl / qty,
                        };
                        if derived.is_finite() && derived > 0.0 {
                            derived
                        } else {
                            entry_price
                        }
                    } else {
                        entry_price
                    }
                });
                let notional_usdt = bcm_core::finite_or_zero(
                    bcm_core::compute_futures_notional_usdt(&sym, mark_price, qty),
                );

                positions.push(PersonalPosition {
                    symbol: sym,
                    side,
                    qty,
                    entry_price,
                    mark_price,
                    notional_usdt,
                    unrealized_pnl,
                    leverage,
                    liquidation_price: liq_price,
                    isolated,
                });
            }
        }

        let total_notional_usdt: f64 =
            bcm_core::finite_or_zero(positions.iter().map(|p| p.notional_usdt).sum());
        let effective_leverage = if total_notional_usdt <= 1e-8 {
            Some(0.0)
        } else if margin_balance_usdt.is_finite()
            && margin_balance_usdt > bcm_core::MIN_EFFECTIVE_MARGIN_USDT
        {
            let lev = total_notional_usdt / margin_balance_usdt;
            lev.is_finite().then_some(lev)
        } else {
            None
        };
        let fetched_at_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);

        Ok(PersonalAccountSnapshot {
            wallet_balance_usdt,
            margin_balance_usdt,
            available_balance_usdt,
            unrealized_pnl_usdt,
            total_notional_usdt,
            effective_leverage,
            positions,
            fetched_at_ms,
            data_warning,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bcm_core::ProxyMode;
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[test]
    fn test_sign_hmac_sha256_matches_binance_official_vector() {
        let secret = "NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j";
        let payload = "symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559";
        let sig = sign_hmac_sha256_hex(secret, payload);
        assert_eq!(
            sig,
            "c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71"
        );
    }

    #[tokio::test]
    async fn test_fetch_personal_account_signs_get_only_and_parses_positions() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let seen_requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let seen_clone = seen_requests.clone();

        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let seen = seen_clone.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    seen.lock().unwrap().push(req.clone());

                    let (status, body) = if req.contains("GET /fapi/v2/account?") {
                        (
                            "200 OK",
                            r#"{
                                "totalWalletBalance": "10000.00",
                                "totalUnrealizedProfit": "350.00",
                                "totalMarginBalance": "10350.00",
                                "availableBalance": "8200.00",
                                "positions": [
                                    {"symbol":"BTCUSDT","positionSide":"BOTH","positionAmt":"0.25","entryPrice":"95000.0","unrealizedProfit":"350.0","leverage":"20","isolated":false},
                                    {"symbol":"ETHUSDT","positionSide":"SHORT","positionAmt":"-2.0","entryPrice":"3600.0","unrealizedProfit":"0.0","leverage":"10","isolated":true},
                                    {"symbol":"SOLUSDT","positionSide":"BOTH","positionAmt":"0","entryPrice":"0.0","unrealizedProfit":"0.0","leverage":"5","isolated":false}
                                ]
                            }"#,
                        )
                    } else if req.contains("GET /fapi/v2/positionRisk?") {
                        (
                            "200 OK",
                            r#"[
                                {"symbol":"BTCUSDT","positionSide":"BOTH","positionAmt":"0.25","markPrice":"96400.0","liquidationPrice":"88500.0"},
                                {"symbol":"ETHUSDT","positionSide":"SHORT","positionAmt":"-2.0","markPrice":"3600.0","liquidationPrice":"3950.0"}
                            ]"#,
                        )
                    } else {
                        ("404 Not Found", r#"{"code":-1,"msg":"unexpected route"}"#)
                    };

                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new(
                vec![format!("http://{addr}")],
                ProxyMode::DirectFirstAuto,
                Duration::from_secs(2),
            )
            .expect("pool"),
        );
        let client = PersonalAccountClient::new(pool);
        let snap = client
            .fetch_personal_account("my_readonly_key", "my_readonly_secret")
            .await
            .expect("fetch personal account");

        assert!((snap.wallet_balance_usdt - 10_000.0).abs() < 1e-6);
        assert!((snap.margin_balance_usdt - 10_350.0).abs() < 1e-6);
        assert_eq!(snap.positions.len(), 2);

        let btc = snap
            .positions
            .iter()
            .find(|p| p.symbol == "BTCUSDT")
            .expect("BTC pos");
        assert_eq!(btc.side, PositionSideLabel::Long);
        assert!((btc.qty - 0.25).abs() < 1e-6);
        assert!((btc.mark_price - 96_400.0).abs() < 1e-6);
        assert_eq!(btc.liquidation_price, Some(88_500.0));

        let eth = snap
            .positions
            .iter()
            .find(|p| p.symbol == "ETHUSDT")
            .expect("ETH pos");
        assert_eq!(eth.side, PositionSideLabel::Short);
        assert!((eth.qty - 2.0).abs() < 1e-6);
        assert!(eth.isolated);

        let reqs = seen_requests.lock().unwrap();
        assert!(reqs.iter().all(|r| r.starts_with("GET /fapi/v2/")));
        assert!(reqs
            .iter()
            .all(|r| r.to_ascii_lowercase().contains("x-mbx-apikey: my_readonly_key")));
        assert!(reqs.iter().all(|r| r.contains("&signature=")));
    }

    #[tokio::test]
    async fn test_fetch_personal_account_returns_auth_error_without_demoting_endpoint() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = socket.read(&mut buf).await;
                    let body = r#"{"code":-2015,"msg":"Invalid API-key, IP, or permissions for action."}"#;
                    let resp = format!(
                        "HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new(
                vec![format!("http://{addr}")],
                ProxyMode::DirectFirstAuto,
                Duration::from_secs(2),
            )
            .expect("pool"),
        );
        let client = PersonalAccountClient::new(pool.clone());
        let err = client
            .fetch_personal_account("bad_key", "bad_secret")
            .await
            .expect_err("must reject -2015");
        assert!(matches!(err, BinanceNetError::AuthOrPermission(_)));
        assert!(err.to_string().contains("-2015"));
        // Endpoint health must NOT be marked unhealthy due to user's bad API key
        assert!(pool.snapshot_health().await[0].healthy);
    }

    #[tokio::test]
    async fn test_missing_credentials_and_float_leverage_and_negative_margin_handling() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let body = if req.contains("/fapi/v2/positionRisk") {
                        r#"[{"symbol":"BTCUSDT","positionAmt":"0.1","positionSide":"LONG","markPrice":"90000.0","liquidationPrice":"0"}]"#
                    } else {
                        r#"{"totalWalletBalance":"50.0","totalMarginBalance":"-5.0","availableBalance":"0.0","totalUnrealizedProfit":"-55.0","positions":[{"symbol":"BTCUSDT","positionAmt":"0.1","positionSide":"LONG","entryPrice":"90500.0","unrealizedProfit":"-50.0","leverage":"20.0","isolated":false}]}"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new(
                vec![format!("http://{addr}")],
                ProxyMode::DirectFirstAuto,
                Duration::from_secs(2),
            )
            .expect("pool"),
        );
        let client = PersonalAccountClient::new(pool);

        // #300: Empty credentials must yield MissingCredentials without network call
        let missing = client
            .fetch_personal_account("   ", "sec")
            .await
            .expect_err("empty key must return MissingCredentials");
        assert!(matches!(missing, BinanceNetError::MissingCredentials(_)));

        // #290: Negative totalMarginBalance must NOT reset to walletBalance, and "20.0" parses as 20x
        let snap = client
            .fetch_personal_account("k", "s")
            .await
            .expect("account snapshot");
        assert!((snap.margin_balance_usdt - (-5.0)).abs() < 1e-6);
        assert!(snap.effective_leverage.is_none());
        assert_eq!(snap.positions.len(), 1);
        assert_eq!(snap.positions[0].leverage, 20);
    }

    #[tokio::test]
    async fn test_issue_428_personal_micro_account_effective_leverage() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            for _ in 0..2 {
                if let Ok((mut socket, _)) = listener.accept().await {
                    let mut buf = vec![0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let body = if req.contains("/fapi/v2/positionRisk") {
                        r#"[{"symbol":"DOGEUSDT","positionAmt":"25.0","positionSide":"LONG","markPrice":"0.20","liquidationPrice":"0"}]"#
                    } else {
                        r#"{"totalWalletBalance":"0.80","totalMarginBalance":"0.80","availableBalance":"0.30","totalUnrealizedProfit":"0.0","positions":[{"symbol":"DOGEUSDT","positionAmt":"25.0","positionSide":"LONG","entryPrice":"0.20","unrealizedProfit":"0.0","leverage":"10","isolated":false}]}"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                }
            }
        });
        let pool = Arc::new(
            EndpointPool::new(
                vec![format!("http://{addr}")],
                ProxyMode::DirectFirstAuto,
                Duration::from_secs(2),
            )
            .expect("pool"),
        );
        let client = PersonalAccountClient::new(pool);
        let snap = client.fetch_personal_account("k", "s").await.expect("snap");
        assert!(
            (snap.effective_leverage.expect("0.80 USDT margin must compute 6.25x") - 6.25).abs() < 1e-6
        );
    }

    #[tokio::test]
    async fn test_issue_478_get_signed_recomputes_timestamp_and_signature_across_failover() {
        fn extract_param(req: &str, name: &str) -> Option<String> {
            let line = req.lines().next()?;
            let path = line.split_whitespace().nth(1)?;
            let query = path.split_once('?')?.1;
            query.split('&').find_map(|kv| {
                let (k, v) = kv.split_once('=')?;
                (k == name).then(|| v.to_string())
            })
        }

        let slow_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind slow");
        let slow_addr = slow_listener.local_addr().expect("slow addr");
        let backup_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind backup");
        let backup_addr = backup_listener.local_addr().expect("backup addr");

        let seen = Arc::new(Mutex::new(Vec::<(String, String)>::new()));
        let seen_slow = seen.clone();
        tokio::spawn(async move {
            if let Ok((mut socket, _)) = slow_listener.accept().await {
                let mut buf = [0u8; 2048];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                if let (Some(ts), Some(sig)) = (extract_param(&req, "timestamp"), extract_param(&req, "signature")) {
                    seen_slow.lock().unwrap().push((ts, sig));
                }
                tokio::time::sleep(Duration::from_millis(80)).await;
                let body = r#"{"code":-1,"msg":"upstream gateway timeout"}"#;
                let resp = format!(
                    "HTTP/1.1 502 Bad Gateway\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(resp.as_bytes()).await;
                let _ = socket.shutdown().await;
            }
        });

        let seen_backup = seen.clone();
        tokio::spawn(async move {
            if let Ok((mut socket, _)) = backup_listener.accept().await {
                let mut buf = [0u8; 2048];
                let n = socket.read(&mut buf).await.unwrap_or(0);
                let req = String::from_utf8_lossy(&buf[..n]).to_string();
                if let (Some(ts), Some(sig)) = (extract_param(&req, "timestamp"), extract_param(&req, "signature")) {
                    seen_backup.lock().unwrap().push((ts, sig));
                }
                let body = r#"{"totalWalletBalance":"100.0","totalMarginBalance":"100.0","availableBalance":"100.0","totalUnrealizedProfit":"0.0","positions":[]}"#;
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                let _ = socket.write_all(resp.as_bytes()).await;
                let _ = socket.shutdown().await;
            }
        });

        let pool = Arc::new(
            EndpointPool::new(
                vec![format!("http://{slow_addr}"), format!("http://{backup_addr}")],
                ProxyMode::DirectFirstAuto,
                Duration::from_secs(2),
            )
            .expect("pool"),
        );
        let client = PersonalAccountClient::new(pool);
        let _ = client.get_signed("/fapi/v2/account", "k", "my_secret").await.expect("failover ok");

        let recorded = seen.lock().unwrap();
        assert_eq!(recorded.len(), 2, "must hit primary then failover mirror");
        let ts1: i64 = recorded[0].0.parse().expect("ts1");
        let ts2: i64 = recorded[1].0.parse().expect("ts2");
        assert!(
            ts2 > ts1,
            "mirror failover must regenerate a fresher timestamp (ts1={ts1}, ts2={ts2})"
        );
        assert_ne!(
            recorded[0].1, recorded[1].1,
            "mirror failover must recompute HMAC signature for the new timestamp"
        );
    }

    #[tokio::test]
    async fn test_get_signed_resigns_fresh_timestamp_on_mirror_failover_and_429_retry() {
        use std::sync::Mutex;

        let seen_timestamps = Arc::new(Mutex::new(Vec::<i64>::new()));

        let listener_1 = TcpListener::bind("127.0.0.1:0").await.expect("bind 1");
        let addr_1 = listener_1.local_addr().expect("addr 1");
        let ts_1 = Arc::clone(&seen_timestamps);
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener_1.accept().await {
                let ts_store = Arc::clone(&ts_1);
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    if let Some(after_ts) = req.split("timestamp=").nth(1) {
                        let digits: String = after_ts.chars().take_while(|c| c.is_ascii_digit()).collect();
                        if let Ok(ts) = digits.parse::<i64>() {
                            ts_store.lock().unwrap().push(ts);
                        }
                    }
                    // Simulate slow mirror + HTTP 429 retry backoff
                    tokio::time::sleep(Duration::from_millis(80)).await;
                    let body = r#"{"code":-1003,"msg":"Too many requests"}"#;
                    let resp = format!(
                        "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 1\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new(
                vec![format!("http://{addr_1}")],
                ProxyMode::DirectFirstAuto,
                Duration::from_secs(5),
            )
            .expect("pool"),
        );
        let client = PersonalAccountClient::new(pool);

        let _ = client.get_signed("/fapi/v2/account", "k", "s").await;
        let timestamps = seen_timestamps.lock().unwrap().clone();
        assert!(
            timestamps.len() >= 2,
            "expected >= 2 signed attempts on 429 retry, got {timestamps:?}"
        );
        assert!(
            timestamps[1] > timestamps[0],
            "retry attempt after 429 backoff must re-sign with fresher timestamp: {timestamps:?}"
        );
    }

    #[tokio::test]
    async fn test_issue_532_personal_notional_overflow_stays_finite() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let body = if req.contains("GET /fapi/v2/account?") {
                        r#"{
                            "totalWalletBalance": "10000.00",
                            "totalMarginBalance": "10000.00",
                            "availableBalance": "8000.00",
                            "totalUnrealizedProfit": "0.0",
                            "positions": [
                                {"symbol":"BTCUSDT","positionSide":"LONG","positionAmt":"1e200","entryPrice":"1e120","unrealizedProfit":"0.0","leverage":"20","isolated":false}
                            ]
                        }"#
                    } else {
                        r#"[{"symbol":"BTCUSDT","positionSide":"LONG","positionAmt":"1e200","markPrice":"2e120","liquidationPrice":"0"}]"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new(
                vec![format!("http://{addr}")],
                ProxyMode::DirectFirstAuto,
                Duration::from_secs(2),
            )
            .expect("pool"),
        );
        let client = PersonalAccountClient::new(pool);
        let snap = client
            .fetch_personal_account("k", "s")
            .await
            .expect("fetch personal");
        assert_eq!(snap.positions.len(), 1);
        assert!(snap.positions[0].notional_usdt.is_finite());
        assert!(snap.total_notional_usdt.is_finite());
        let val = serde_json::to_value(&snap).expect("serialize PersonalAccountSnapshot");
        assert!(val["total_notional_usdt"].is_number(), "got {val}");
        assert!(val["positions"][0]["notional_usdt"].is_number(), "got {val}");
    }

    #[tokio::test]
    async fn test_issue_575_personal_api_resyncs_clock_on_1021_and_retries_once() {
        use std::sync::atomic::{AtomicUsize, Ordering};

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let acc_hits = Arc::new(AtomicUsize::new(0));
        let acc_hits_bg = acc_hits.clone();
        // Pretend exchange server clock is 30_000ms ahead of local clock.
        let server_offset_ms = 30_000_i64;

        let srv = tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                let acc_hits_c = acc_hits_bg.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let server_now_ms = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0)
                        + server_offset_ms;

                    let (status, body) = if req.contains("GET /fapi/v1/time") {
                        ("200 OK", format!(r#"{{"serverTime":{server_now_ms}}}"#))
                    } else if req.contains("GET /fapi/v2/account?") {
                        let hit = acc_hits_c.fetch_add(1, Ordering::SeqCst);
                        let req_ts = req
                            .split("timestamp=")
                            .nth(1)
                            .and_then(|s| {
                                let d: String = s.chars().take_while(|c| c.is_ascii_digit()).collect();
                                d.parse::<i64>().ok()
                            })
                            .unwrap_or(0);
                        if hit == 0 || (server_now_ms - req_ts).abs() > 10_000 {
                            (
                                "400 Bad Request",
                                r#"{"code":-1021,"msg":"Timestamp for this request is outside of the recvWindow."}"#.to_string(),
                            )
                        } else {
                            (
                                "200 OK",
                                r#"{"totalWalletBalance":"500.0","totalMarginBalance":"500.0","availableBalance":"500.0","totalUnrealizedProfit":"0.0","positions":[]}"#.to_string(),
                            )
                        }
                    } else if req.contains("GET /fapi/v2/positionRisk?") {
                        ("200 OK", "[]".to_string())
                    } else {
                        ("404 Not Found", r#"{"code":-1,"msg":"not found"}"#.to_string())
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new(
                vec![format!("http://{addr}")],
                ProxyMode::DirectFirstAuto,
                Duration::from_secs(2),
            )
            .expect("pool"),
        );
        let client = PersonalAccountClient::new(pool);
        let snap = client
            .fetch_personal_account("k", "s")
            .await
            .expect("must recover from -1021 via /fapi/v1/time resync");
        assert!((snap.margin_balance_usdt - 500.0).abs() < 1e-6);
        assert!(acc_hits.load(Ordering::SeqCst) >= 2);
        srv.abort();
    }

    #[tokio::test]
    async fn test_issue_575_personal_api_surfaces_position_risk_failure_warning() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let srv = tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let (status, body) = if req.contains("GET /fapi/v2/account?") {
                        (
                            "200 OK",
                            r#"{
                                "totalWalletBalance": "1000.00",
                                "totalMarginBalance": "1050.00",
                                "availableBalance": "800.00",
                                "totalUnrealizedProfit": "50.00",
                                "positions": [
                                    {"symbol":"BTCUSDT","positionSide":"LONG","positionAmt":"0.1","entryPrice":"95000.0","unrealizedProfit":"50.0","leverage":"10","isolated":false}
                                ]
                            }"#,
                        )
                    } else if req.contains("GET /fapi/v2/positionRisk?") {
                        ("503 Service Unavailable", r#"{"code":-1,"msg":"busy"}"#)
                    } else {
                        ("404 Not Found", r#"{"code":-1,"msg":"unexpected"}"#)
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new(
                vec![format!("http://{addr}")],
                ProxyMode::DirectFirstAuto,
                Duration::from_secs(2),
            )
            .expect("pool"),
        );
        let client = PersonalAccountClient::new(pool);
        let snap = client
            .fetch_personal_account("k", "s")
            .await
            .expect("account succeeds even if positionRisk degrades");
        assert_eq!(snap.positions.len(), 1);
        assert!(snap.positions[0].liquidation_price.is_none());
        let warn = snap
            .data_warning
            .as_deref()
            .expect("positionRisk failure must populate data_warning");
        assert!(warn.contains("positionRisk") && warn.contains("强平价"), "got {warn}");
        srv.abort();
    }

    #[tokio::test]
    async fn test_issue_555_personal_api_uses_coin_m_notional() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let srv = tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = socket.read(&mut buf).await.unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]).to_string();
                    let body = if req.contains("GET /fapi/v2/account?") {
                        r#"{
                            "totalWalletBalance": "1000.00",
                            "totalMarginBalance": "1000.00",
                            "availableBalance": "800.00",
                            "totalUnrealizedProfit": "0.0",
                            "positions": [
                                {"symbol":"BTCUSD_PERP","positionSide":"LONG","positionAmt":"10","entryPrice":"95000.0","unrealizedProfit":"0.0","leverage":"10","isolated":false}
                            ]
                        }"#
                    } else {
                        r#"[{"symbol":"BTCUSD_PERP","positionSide":"LONG","positionAmt":"10","markPrice":"96000.0","liquidationPrice":"0"}]"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new(
                vec![format!("http://{addr}")],
                ProxyMode::DirectFirstAuto,
                Duration::from_secs(2),
            )
            .expect("pool"),
        );
        let client = PersonalAccountClient::new(pool);
        let snap = client
            .fetch_personal_account("k", "s")
            .await
            .expect("fetch personal");
        assert_eq!(snap.positions.len(), 1);
        assert!(
            (snap.positions[0].notional_usdt - 1_000.0).abs() < 1e-6,
            "BTCUSD_PERP 10 contracts must be 1000.0 USD notional, got {}",
            snap.positions[0].notional_usdt
        );
        assert!((snap.total_notional_usdt - 1_000.0).abs() < 1e-6);
        srv.abort();
    }
}

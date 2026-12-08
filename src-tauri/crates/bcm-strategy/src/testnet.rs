use bcm_binance::personal_api::sign_hmac_sha256_hex;
use bcm_core::PositionSideLabel;
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use ts_rs::TS;

pub const BINANCE_FUTURES_TESTNET_URL: &str = "https://testnet.binancefuture.com";

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TestnetPosition {
    pub symbol: String,
    pub side: PositionSideLabel,
    pub qty: f64,
    pub entry_price: f64,
    pub mark_price: f64,
    pub unrealized_pnl_usdt: f64,
    pub leverage: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TestnetOrderReceipt {
    pub symbol: String,
    pub client_order_id: String,
    #[ts(type = "number")]
    pub entry_order_id: i64,
    #[ts(type = "number | null")]
    pub stop_order_id: Option<i64>,
    pub executed_qty: f64,
    pub avg_price: f64,
}

/// Signed Testnet market order + STOP_MARKET protective order payload.
pub struct TestnetOrderRequest<'a> {
    pub symbol: &'a str,
    pub side: PositionSideLabel,
    pub qty: f64,
    pub stop_price: f64,
    pub client_order_id: &'a str,
}

/// Strictly isolated executor targeting ONLY `testnet.binancefuture.com` (or localhost test mocks).
pub struct TestnetExecutor {
    base_url: String,
    client: Client,
}

impl TestnetExecutor {
    pub fn new(custom_base_url: Option<&str>) -> Result<Self, String> {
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

        let client = Client::builder()
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|e| format!("HTTP client 初始化失败: {e}"))?;
        Ok(Self {
            base_url: base,
            client,
        })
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
        let url = format!("{}{path}?{query}&signature={sig}", self.base_url);

        let resp = self
            .client
            .request(method, &url)
            .header("X-MBX-APIKEY", key)
            .send()
            .await
            .map_err(|e| format!("Testnet 请求失败: {e}"))?;

        let status = resp.status();
        let body: Value = resp
            .json()
            .await
            .map_err(|e| format!("Testnet 返回体解析失败 ({status}): {e}"))?;
        if !status.is_success() {
            let msg = body
                .get("msg")
                .and_then(|v| v.as_str())
                .unwrap_or("unknown error");
            return Err(format!("Testnet HTTP {status}: {msg}"));
        }
        Ok(body)
    }

    pub async fn fetch_usdt_balance(&self, api_key: &str, api_secret: &str) -> Result<f64, String> {
        let rows = self
            .signed_request(reqwest::Method::GET, "/fapi/v2/balance", &[], api_key, api_secret)
            .await?;
        let arr = rows
            .as_array()
            .ok_or_else(|| "Testnet /fapi/v2/balance 返回非数组".to_string())?;
        for item in arr {
            if item.get("asset").and_then(|v| v.as_str()) == Some("USDT") {
                let bal = item
                    .get("availableBalance")
                    .or_else(|| item.get("balance"))
                    .and_then(parse_num)
                    .unwrap_or(0.0);
                return Ok(bal);
            }
        }
        Ok(0.0)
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
            if amt.abs() <= 1e-9 {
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
            out.push(TestnetPosition {
                symbol: sym,
                side,
                qty: amt.abs(),
                entry_price: row.get("entryPrice").and_then(parse_num).unwrap_or(0.0),
                mark_price: row.get("markPrice").and_then(parse_num).unwrap_or(0.0),
                unrealized_pnl_usdt: row.get("unRealizedProfit").and_then(parse_num).unwrap_or(0.0),
                leverage: row.get("leverage").and_then(parse_num).unwrap_or(1.0) as u32,
            });
        }
        Ok(out)
    }

    pub async fn place_market_order_with_stop(
        &self,
        api_key: &str,
        api_secret: &str,
        req: &TestnetOrderRequest<'_>,
    ) -> Result<TestnetOrderReceipt, String> {
        let order_side = match req.side {
            PositionSideLabel::Long => "BUY",
            PositionSideLabel::Short => "SELL",
        };
        let stop_side = match req.side {
            PositionSideLabel::Long => "SELL",
            PositionSideLabel::Short => "BUY",
        };
        let sym_upper = req.symbol.to_ascii_uppercase();
        let entry = self
            .signed_request(
                reqwest::Method::POST,
                "/fapi/v1/order",
                &[
                    ("symbol", sym_upper.clone()),
                    ("side", order_side.into()),
                    ("type", "MARKET".into()),
                    ("quantity", format!("{:.6}", req.qty)),
                    ("newClientOrderId", req.client_order_id.into()),
                ],
                api_key,
                api_secret,
            )
            .await?;

        let entry_order_id = entry.get("orderId").and_then(|v| v.as_i64()).unwrap_or(0);
        let executed_qty = entry.get("executedQty").and_then(parse_num).unwrap_or(req.qty);
        let avg_price = entry.get("avgPrice").and_then(parse_num).unwrap_or(0.0);

        let stop_resp = self
            .signed_request(
                reqwest::Method::POST,
                "/fapi/v1/order",
                &[
                    ("symbol", sym_upper.clone()),
                    ("side", stop_side.into()),
                    ("type", "STOP_MARKET".into()),
                    ("stopPrice", format!("{:.4}", req.stop_price)),
                    ("closePosition", "true".into()),
                    ("workingType", "MARK_PRICE".into()),
                ],
                api_key,
                api_secret,
            )
            .await;

        let stop_order_id = stop_resp
            .ok()
            .and_then(|v| v.get("orderId").and_then(|o| o.as_i64()));

        Ok(TestnetOrderReceipt {
            symbol: sym_upper,
            client_order_id: req.client_order_id.to_string(),
            entry_order_id,
            stop_order_id,
            executed_qty,
            avg_price,
        })
    }

    pub async fn emergency_close_all(
        &self,
        api_key: &str,
        api_secret: &str,
        symbols: &[String],
    ) -> Result<Vec<String>, String> {
        let positions = self.fetch_open_positions(api_key, api_secret).await?;
        let mut actions = Vec::new();
        let mut cancel_set: Vec<String> = symbols.iter().map(|s| s.to_ascii_uppercase()).collect();
        for p in &positions {
            if !cancel_set.contains(&p.symbol) {
                cancel_set.push(p.symbol.clone());
            }
        }
        for sym in cancel_set {
            let _ = self
                .signed_request(
                    reqwest::Method::DELETE,
                    "/fapi/v1/allOpenOrders",
                    &[("symbol", sym)],
                    api_key,
                    api_secret,
                )
                .await;
        }
        for pos in positions {
            let close_side = match pos.side {
                PositionSideLabel::Long => "SELL",
                PositionSideLabel::Short => "BUY",
            };
            let _ = self
                .signed_request(
                    reqwest::Method::POST,
                    "/fapi/v1/order",
                    &[
                        ("symbol", pos.symbol.clone()),
                        ("side", close_side.into()),
                        ("type", "MARKET".into()),
                        ("quantity", format!("{:.6}", pos.qty)),
                        ("reduceOnly", "true".into()),
                    ],
                    api_key,
                    api_secret,
                )
                .await?;
            actions.push(format!("Testnet 已市价强平 {} qty={}", pos.symbol, pos.qty));
        }
        Ok(actions)
    }
}

fn parse_num(v: &Value) -> Option<f64> {
    match v {
        Value::Number(n) => n.as_f64(),
        Value::String(s) => s.trim().parse::<f64>().ok(),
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
                        r#"{"orderId":1001,"executedQty":"0.05","avgPrice":"47000"}"#.to_string()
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
                },
            )
            .await
            .expect("order");
        assert_eq!(receipt.entry_order_id, 1001);
        assert_eq!(receipt.stop_order_id, Some(1001));

        let closed = exec
            .emergency_close_all("tn_key", "tn_sec", &["BTCUSDT".into()])
            .await
            .expect("emergency close");
        assert_eq!(closed.len(), 1);

        let recorded = requests.lock().unwrap();
        assert!(recorded.iter().any(|l| l.contains("type=STOP_MARKET") && l.contains("closePosition=true")));
        assert!(recorded.iter().any(|l| l.contains("signature=")));
        assert!(recorded.iter().any(|l| l.contains("DELETE /fapi/v1/allOpenOrders")));
        assert!(recorded.iter().any(|l| l.contains("reduceOnly=true")));
    }
}

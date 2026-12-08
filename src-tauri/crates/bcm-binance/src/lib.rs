pub mod copy_api;
pub mod derivatives_api;
pub mod endpoints;
pub mod futures_api;
pub mod personal_api;
pub mod square_api;
pub mod ws_ticker;

pub use copy_api::*;
pub use derivatives_api::*;
pub use futures_api::*;
pub use personal_api::*;
pub use square_api::*;

pub use endpoints::{
    validate_proxy_mode, EndpointPool, DEFAULT_BAPI_ENDPOINTS, DEFAULT_FAPI_ENDPOINTS,
};
pub use ws_ticker::{
    build_futures_market_ws_urls, parse_anomaly_ws_frame, parse_futures_market_ws_frame,
    parse_mini_ticker_frame, spawn_anomaly_ws_stream, spawn_futures_market_ws_stream,
    spawn_mini_ticker_stream, spawn_mini_ticker_stream_with_idle_timeout,
    spawn_mini_ticker_stream_with_proxy, AnomalyWsEvent, FuturesWsEvent, DEFAULT_ANOMALY_WS_URLS,
    DEFAULT_FSTREAM_WS_BASES, DEFAULT_FSTREAM_WS_URLS,
};

use std::sync::Once;
use thiserror::Error;

static RUSTLS_INIT: Once = Once::new();

pub(crate) fn ensure_rustls_provider() {
    RUSTLS_INIT.call_once(|| {
        // `ring` compiles purely with MSVC/NDK without requiring external CMake/NASM on Windows/Android.
        #[allow(deprecated)]
        let _ = rustls::crypto::ring::default_provider().install_default();
    });
}

/// Normalizes remote avatar URLs and discards empty, unsafe, or generic default placeholders.
pub(crate) fn parse_avatar_url(val: Option<&serde_json::Value>) -> Option<String> {
    let raw = val.and_then(|v| v.as_str())?.trim();
    if raw.is_empty() {
        return None;
    }
    let normalized = if raw.starts_with("//") {
        format!("https:{raw}")
    } else {
        raw.to_string()
    };
    let lower = normalized.to_ascii_lowercase();
    if !(lower.starts_with("https://") || lower.starts_with("http://")) {
        return None;
    }
    if lower.contains("/square-default-avatar.") {
        return None;
    }
    Some(normalized)
}

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum BinanceNetError {
    #[error("币安接口请求过于频繁（{0}），系统将自动退避重试")]
    RateLimited(String),
    #[error("当前出口 IP 触发币安冷却封禁（{0}），请等待冷却结束或切换代理节点")]
    IpBanned(String),
    #[error("当前节点受地区或防火墙限制（HTTP {0}），系统将自动切换备用域名，或可在「免梯网络」开启系统/自定义代理")]
    RegionBlocked(u16),
    #[error("币安服务繁忙（{0}），系统将自动重试")]
    BusinessBusy(String),
    #[error("全部币安节点均不可用，请在「免梯网络」开启系统/自定义代理或稍后重试（详情：{0}）")]
    AllEndpointsFailed(String),
    #[error("网络传输异常：{0}")]
    Transport(String),
    #[error("接口返回数据异常：{0}")]
    InvalidPayload(String),
    #[error("币安 API 鉴权或权限失败（{0}），请核对只读 API Key/Secret 及合约读取权限或 IP 白名单")]
    AuthOrPermission(String),
}

impl BinanceNetError {
    /// Returns `true` when this error represents a Binance HTTP 418 IP-ban / cooldown,
    /// including aggregated `AllEndpointsFailed` messages from `EndpointPool`.
    pub fn is_ip_banned(&self) -> bool {
        match self {
            Self::IpBanned(_) => true,
            Self::AllEndpointsFailed(msg) => {
                let lower = msg.to_ascii_lowercase();
                lower.contains("418")
                    || lower.contains("ip banned")
                    || msg.contains("冷却封禁")
                    || msg.contains("临时冷却")
            }
            _ => false,
        }
    }

    /// Returns `true` when this error represents rate limiting (`429` / `90801003`) or
    /// transient Binance business busyness (`11012005`), including aggregated messages.
    pub fn is_rate_limited(&self) -> bool {
        match self {
            Self::RateLimited(_) | Self::BusinessBusy(_) => true,
            Self::AllEndpointsFailed(msg) => {
                let lower = msg.to_ascii_lowercase();
                lower.contains("429")
                    || lower.contains("rate limited")
                    || msg.contains("请求过于频繁")
                    || msg.contains("服务繁忙")
                    || lower.contains("90801003")
                    || lower.contains("11012005")
            }
            _ => false,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bcm_core::ProxyMode;
    use futures_util::SinkExt;
    use std::time::Duration;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio_util::sync::CancellationToken;

    async fn spawn_http_stub(
        status_line: &'static str,
        body: &'static str,
        delay: Duration,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            while let Ok((mut socket, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = socket.read(&mut buf).await;
                    if !delay.is_zero() {
                        tokio::time::sleep(delay).await;
                    }
                    let resp = format!(
                        "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.shutdown().await;
                });
            }
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn test_probe_all_ranks_fastest_healthy_endpoint_first() {
        let slow_url = spawn_http_stub(
            "200 OK",
            r#"{"serverTime":1700000000000}"#,
            Duration::from_millis(120),
        )
        .await;
        let fast_url = spawn_http_stub(
            "200 OK",
            r#"{"serverTime":1700000000001}"#,
            Duration::from_millis(5),
        )
        .await;

        let closed_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind closed");
        let closed_addr = closed_listener.local_addr().expect("closed addr");
        drop(closed_listener);
        let dead_url = format!("http://{closed_addr}");

        let pool = EndpointPool::new(
            vec![dead_url.clone(), slow_url.clone(), fast_url.clone()],
            ProxyMode::DirectFirstAuto,
            Duration::from_millis(800),
        )
        .expect("create pool");

        let report = pool.probe_all("/fapi/v1/time").await;
        assert_eq!(report.len(), 3);
        assert_eq!(report[0].base_url, fast_url);
        assert!(report[0].healthy);
        assert_eq!(report[1].base_url, slow_url);
        assert!(report[1].healthy);
        assert_eq!(report[2].base_url, dead_url);
        assert!(!report[2].healthy);
        assert!(report[2].last_error.is_some());
    }

    #[tokio::test]
    async fn test_failover_skips_451_and_11012005_to_healthy_mirror() {
        let blocked_451 = spawn_http_stub(
            "451 Unavailable For Legal Reasons",
            r#"{"code":0,"msg":"Service unavailable"}"#,
            Duration::ZERO,
        )
        .await;
        let busy_11012005 = spawn_http_stub(
            "200 OK",
            r#"{"code":"11012005","message":"system busy","success":false}"#,
            Duration::ZERO,
        )
        .await;
        let healthy_mirror = spawn_http_stub(
            "200 OK",
            r#"{"serverTime":1700000000999}"#,
            Duration::ZERO,
        )
        .await;

        let pool = EndpointPool::new(
            vec![
                blocked_451.clone(),
                busy_11012005.clone(),
                healthy_mirror.clone(),
            ],
            ProxyMode::DirectFirstAuto,
            Duration::from_secs(2),
        )
        .expect("pool");

        let json = pool
            .get_json("/bapi/futures/v1/friendly/future/copy-trade/home-page/query-list")
            .await
            .expect("failover should succeed on third endpoint");
        assert_eq!(json["serverTime"], 1_700_000_000_999_i64);

        let health = pool.snapshot_health().await;
        let h_451 = health.iter().find(|h| h.base_url == blocked_451).unwrap();
        let h_busy = health.iter().find(|h| h.base_url == busy_11012005).unwrap();
        let h_ok = health.iter().find(|h| h.base_url == healthy_mirror).unwrap();
        assert!(!h_451.healthy);
        assert!(h_451.last_error.as_deref().unwrap_or("").contains("451"));
        assert!(!h_busy.healthy);
        assert!(
            h_busy
                .last_error
                .as_deref()
                .unwrap_or("")
                .contains("11012005")
        );
        assert!(h_ok.healthy);
    }

    #[test]
    fn test_parse_mini_ticker_skips_invalid_entries_and_keeps_valid_ticks() {
        let raw = r#"[
            {"e":"24hrMiniTicker","E":1700000001000,"s":"BTCUSDT","c":"96500.50","o":"94000.00","h":"97000.00","l":"93500.00","v":"12345.6","q":"1180000000.0"},
            {"e":"24hrMiniTicker","E":1700000001001,"s":"BROKENUSDT","c":"not-a-number","o":"10.0","h":"11.0","l":"9.0","v":"1","q":"10"},
            {"e":"24hrMiniTicker","E":1700000001002,"s":"ETHUSDT","c":"3620.25","o":"3500.00","h":"3650.00","l":"3480.00","v":"88000","q":"318000000.0"}
        ]"#;

        let ticks = parse_mini_ticker_frame(raw);
        assert_eq!(ticks.len(), 2);
        assert_eq!(ticks[0].symbol, "BTCUSDT");
        assert!((ticks[0].last_price - 96500.50).abs() < 1e-6);
        assert_eq!(ticks[1].symbol, "ETHUSDT");
        assert!((ticks[1].last_price - 3620.25).abs() < 1e-6);
    }

    #[tokio::test]
    async fn test_spawn_mini_ticker_stream_receives_ws_batches_and_stops_cleanly() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind ws");
        let addr = listener.local_addr().expect("ws addr");
        tokio::spawn(async move {
            if let Ok((stream, _)) = listener.accept().await {
                let mut ws = tokio_tungstenite::accept_async(stream)
                    .await
                    .expect("accept ws");
                let payload = r#"[{"e":"24hrMiniTicker","E":1700000002000,"s":"SOLUSDT","c":"215.5","o":"200.0","h":"218.0","l":"198.0","v":"5000","q":"1050000"}]"#;
                let _ = ws
                    .send(tokio_tungstenite::tungstenite::Message::Text(
                        payload.into(),
                    ))
                    .await;
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        });

        let (tx, mut rx) = tokio::sync::broadcast::channel(16);
        let cancel = CancellationToken::new();
        let handle = spawn_mini_ticker_stream(
            vec![format!("ws://{addr}/ws/!miniTicker@arr")],
            tx,
            cancel.clone(),
        );

        let batch = tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .expect("ws timeout")
            .expect("broadcast recv");
        assert_eq!(batch.len(), 1);
        assert_eq!(batch[0].symbol, "SOLUSDT");

        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle)
            .await
            .expect("join timeout");
    }

    #[tokio::test]
    async fn test_get_json_demotes_unhealthy_endpoint_so_subsequent_calls_skip_it() {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };

        let listener_a = TcpListener::bind("127.0.0.1:0").await.expect("bind a");
        let addr_a = listener_a.local_addr().expect("addr a");
        let hits_a = Arc::new(AtomicUsize::new(0));
        let hits_a_clone = hits_a.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener_a.accept().await {
                let h = hits_a_clone.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 1024];
                    let _ = s.read(&mut buf).await;
                    h.fetch_add(1, Ordering::SeqCst);
                    let resp = "HTTP/1.1 451 Unavailable\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let healthy_b =
            spawn_http_stub("200 OK", r#"{"serverTime":1700000099999}"#, Duration::ZERO).await;

        let pool = EndpointPool::new(
            vec![format!("http://{addr_a}"), healthy_b],
            ProxyMode::DirectFirstAuto,
            Duration::from_secs(2),
        )
        .expect("pool");

        let _ = pool.get_json("/fapi/v1/time").await.expect("call 1");
        assert_eq!(hits_a.load(Ordering::SeqCst), 1);

        // Call 2 MUST hit healthy_b first without hitting demoted 451 endpoint A again!
        let _ = pool.get_json("/fapi/v1/time").await.expect("call 2");
        assert_eq!(
            hits_a.load(Ordering::SeqCst),
            1,
            "Demoted unhealthy endpoint must not be hit first on subsequent requests"
        );
    }

    #[tokio::test]
    async fn test_business_busy_11012005_retries_transient_burst_and_succeeds() {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let attempts = Arc::new(AtomicUsize::new(0));
        let attempts_clone = attempts.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let c = attempts_clone.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    let n = c.fetch_add(1, Ordering::SeqCst) + 1;
                    let body = if n <= 2 {
                        r#"{"code":"11012005","message":"The system is currently busy. Please try again later.","success":false}"#
                    } else {
                        r#"{"code":"000000","data":{"ok":true},"success":true}"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let base = format!("http://{addr}");
        let pool = EndpointPool::new(
            vec![base],
            ProxyMode::DirectFirstAuto,
            Duration::from_secs(2),
        )
        .expect("pool");

        let res = pool
            .post_json(
                "/bapi/futures/v1/friendly/future/copy-trade/lead-portfolio/order-history",
                &serde_json::json!({}),
            )
            .await
            .expect("transient 11012005 should succeed after brief retry");
        assert_eq!(res["data"]["ok"], true);
        assert_eq!(attempts.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn test_proxy_http_response_11012005_preserves_proxy_preference_and_error() {
        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");

        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    let body = r#"{"code":"11012005","message":"The system is currently busy. Please try again later.","success":false}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let pool = EndpointPool::new_with_fallback_proxy_for_test(
            vec![
                "http://nonexistent-mirror-a.invalid".to_string(),
                "http://nonexistent-mirror-b.invalid".to_string(),
            ],
            &format!("http://{proxy_addr}"),
            true,
            Duration::from_secs(2),
        )
        .expect("pool");

        let err = pool
            .get_json("/bapi/futures/v1/friendly/future/copy-trade/lead-portfolio/detail")
            .await
            .expect_err("persistent 11012005 should return error");
        let msg = err.to_string();
        assert!(
            msg.contains("11012005"),
            "Expected real 11012005 error from proxy, got masked error: {msg}"
        );
        assert!(
            pool.prefers_fallback_proxy(),
            "Receiving HTTP 200 (11012005) over proxy must NOT clear prefer_fallback_proxy"
        );
        let health = pool.snapshot_health().await;
        assert!(
            health.iter().all(|h| h.via_proxy),
            "Proxy response must NOT be overwritten with direct transport health: {health:?}"
        );
    }

    #[tokio::test]
    async fn test_rate_limited_90801003_retries_transient_burst_and_succeeds() {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };

        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let attempts = Arc::new(AtomicUsize::new(0));
        let attempts_clone = attempts.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let c = attempts_clone.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    let n = c.fetch_add(1, Ordering::SeqCst) + 1;
                    // Return 90801003 for the first 3 attempts to verify 3-retry recovery window.
                    let body = if n <= 3 {
                        r#"{"code":"90801003","message":"Too many requests. Please use WebSocket for updates.","success":false}"#
                    } else {
                        r#"{"code":"000000","data":{"ok":true},"success":true}"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let base = format!("http://{addr}");
        let pool = EndpointPool::new(
            vec![base],
            ProxyMode::DirectFirstAuto,
            Duration::from_secs(2),
        )
        .expect("pool");

        let res = pool
            .post_json(
                "/bapi/futures/v1/friendly/future/copy-trade/lead-portfolio/order-history",
                &serde_json::json!({}),
            )
            .await
            .expect("transient 90801003 should retry and succeed");
        assert_eq!(res["data"]["ok"], true);
        assert_eq!(attempts.load(Ordering::SeqCst), 4);
    }

    #[tokio::test]
    async fn test_http_418_ip_ban_does_not_amplify_retries_and_skips_cooldown_endpoint() {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };

        let listener_418 = TcpListener::bind("127.0.0.1:0").await.expect("bind 418");
        let addr_418 = listener_418.local_addr().expect("addr 418");
        let hits_418 = Arc::new(AtomicUsize::new(0));
        let hits_418_clone = hits_418.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener_418.accept().await {
                let h = hits_418_clone.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    h.fetch_add(1, Ordering::SeqCst);
                    let resp = "HTTP/1.1 418 I'm a teapot\r\nRetry-After: 30\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        // 1) All endpoints returning 418 must NOT trigger THROTTLE_RETRY_BACKOFF_MS 4x amplification,
        //    and a second immediate call during Retry-After cooldown must fail fast with 0 extra hits.
        let solo_pool = EndpointPool::new(
            vec![format!("http://{addr_418}")],
            ProxyMode::DirectFirstAuto,
            Duration::from_secs(2),
        )
        .expect("solo pool");

        let err1 = solo_pool
            .get_json("/futures/data/openInterestHist?symbol=BTCUSDT")
            .await
            .expect_err("all 418 endpoints must fail");
        assert!(
            err1.to_string().contains("418"),
            "error should report 418: {err1}"
        );
        assert_eq!(
            hits_418.load(Ordering::SeqCst),
            1,
            "HTTP 418 IP ban must hit endpoint only once without 3x retry amplification"
        );

        let err2 = solo_pool
            .get_json("/futures/data/openInterestHist?symbol=BTCUSDT")
            .await
            .expect_err("cooldown call must fail fast");
        assert!(
            err2.to_string().contains("418"),
            "cooldown error should explain 418 ban: {err2}"
        );
        assert_eq!(
            hits_418.load(Ordering::SeqCst),
            1,
            "Endpoint in 418 cooldown must not be hammered again immediately"
        );
    }

    #[tokio::test]
    async fn test_proxy_transport_failure_keeps_proxy_preference_when_direct_also_fails_transport() {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };

        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        let proxy_hits = Arc::new(AtomicUsize::new(0));
        let proxy_hits_clone = proxy_hits.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                let h = proxy_hits_clone.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    let attempt = h.fetch_add(1, Ordering::SeqCst) + 1;
                    if attempt == 1 {
                        // Simulate a large Square payload exceeding a short timeout on proxy
                        tokio::time::sleep(Duration::from_millis(400)).await;
                    } else {
                        let body = r#"{"code":"000000","data":{"contents":[]},"success":true}"#;
                        let resp = format!(
                            "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                            body.len()
                        );
                        let _ = s.write_all(resp.as_bytes()).await;
                    }
                });
            }
        });

        let direct_451 = spawn_http_stub(
            "451 Unavailable For Legal Reasons",
            r#"{"code":0,"msg":"Service unavailable"}"#,
            Duration::ZERO,
        )
        .await;

        let pool = EndpointPool::new_with_fallback_proxy_for_test(
            vec![
                "http://nonexistent-mirror-a.invalid".to_string(),
                direct_451.clone(),
            ],
            &format!("http://{proxy_addr}"),
            true,
            Duration::from_millis(150),
        )
        .expect("pool");

        let _ = pool
            .post_json(
                "/bapi/composite/v2/friendly/pgc/feed/community/list",
                &serde_json::json!({"pageIndex": 1, "pageSize": 12}),
            )
            .await
            .expect_err("first timed-out pass should return Err");

        assert!(
            pool.prefers_fallback_proxy(),
            "Transient proxy timeout when direct returns 451 or transport failure must NOT clear prefer_fallback_proxy"
        );
        let health = pool.snapshot_health().await;
        let mirror_health = health
            .iter()
            .find(|h| h.base_url == "http://nonexistent-mirror-a.invalid")
            .expect("nonexistent mirror entry");
        assert!(
            mirror_health.via_proxy,
            "Failed direct fallback probe must NOT overwrite proxy health snapshot: {health:?}"
        );

        // Next call immediately uses proxy and succeeds
        let ok = pool
            .post_json(
                "/bapi/composite/v2/friendly/pgc/feed/community/list",
                &serde_json::json!({"pageIndex": 1, "pageSize": 12}),
            )
            .await
            .expect("proxy recovery must succeed without direct delay");
        assert_eq!(ok["code"], "000000");
    }

    #[tokio::test]
    async fn test_rate_limited_90801003_does_not_amplify_across_mirrors() {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };

        let listener_a = TcpListener::bind("127.0.0.1:0").await.expect("bind a");
        let addr_a = listener_a.local_addr().expect("addr a");
        let hits_a = Arc::new(AtomicUsize::new(0));
        let hits_a_c = hits_a.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener_a.accept().await {
                let h = hits_a_c.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    let n = h.fetch_add(1, Ordering::SeqCst) + 1;
                    let body = if n == 1 {
                        r#"{"code":"90801003","message":"Too many requests. Please use WebSocket for updates.","success":false}"#
                    } else {
                        r#"{"code":"000000","data":{"ok":true},"success":true}"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let listener_b = TcpListener::bind("127.0.0.1:0").await.expect("bind b");
        let addr_b = listener_b.local_addr().expect("addr b");
        let hits_b = Arc::new(AtomicUsize::new(0));
        let hits_b_c = hits_b.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener_b.accept().await {
                let h = hits_b_c.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    h.fetch_add(1, Ordering::SeqCst);
                    let body = r#"{"code":"90801003","message":"Too many requests. Please use WebSocket for updates.","success":false}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let pool = EndpointPool::new(
            vec![format!("http://{addr_a}"), format!("http://{addr_b}")],
            ProxyMode::DirectFirstAuto,
            Duration::from_secs(2),
        )
        .expect("pool");

        let res = pool
            .post_json(
                "/bapi/futures/v1/friendly/future/copy-trade/lead-portfolio/order-history",
                &serde_json::json!({}),
            )
            .await
            .expect("should recover on retry");
        assert_eq!(res["data"]["ok"], true);
        assert_eq!(
            hits_b.load(Ordering::SeqCst),
            0,
            "HTTP 200 90801003 IP rate-limit must NOT immediately hammer sibling mirror B in the same pass"
        );
    }

    #[tokio::test]
    async fn test_probe_all_bounds_slow_hanging_endpoint_to_probe_timeout() {
        let fast_url = spawn_http_stub(
            "200 OK",
            r#"{"serverTime":1700000000123}"#,
            Duration::from_millis(5),
        )
        .await;

        let hang_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind hang");
        let hang_addr = hang_listener.local_addr().expect("hang addr");
        tokio::spawn(async move {
            while let Ok((socket, _)) = hang_listener.accept().await {
                tokio::spawn(async move {
                    let _keep_open = socket;
                    tokio::time::sleep(Duration::from_secs(15)).await;
                });
            }
        });
        let hang_url = format!("http://{hang_addr}");

        // Pool configured with 10s request timeout (like BAPI pool), yet probe_all must stay bounded (~4s)
        let pool = EndpointPool::new(
            vec![hang_url.clone(), fast_url.clone()],
            ProxyMode::DirectFirstAuto,
            Duration::from_secs(10),
        )
        .expect("pool");

        let started = std::time::Instant::now();
        let report = pool.probe_all("/fapi/v1/time").await;
        let elapsed = started.elapsed();

        assert!(
            elapsed < Duration::from_secs(6),
            "probe_all should bound hanging endpoints within ~4s instead of waiting full 10s pool timeout (took {elapsed:?})"
        );
        assert_eq!(report.len(), 2);
        assert_eq!(report[0].base_url, fast_url);
        assert!(report[0].healthy);
        assert_eq!(report[1].base_url, hang_url);
        assert!(!report[1].healthy);
        assert!(report[1].last_error.is_some());
    }

    #[tokio::test]
    async fn test_probe_all_runs_primary_and_fallback_concurrently_and_surfaces_fallback_418() {
        let hang_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind hang");
        let hang_addr = hang_listener.local_addr().expect("hang addr");
        tokio::spawn(async move {
            while let Ok((socket, _)) = hang_listener.accept().await {
                tokio::spawn(async move {
                    let _keep_open = socket;
                    tokio::time::sleep(Duration::from_secs(15)).await;
                });
            }
        });

        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    // Sleep 3s so serial execution (4s + 3s = 7s) would exceed the 6s assertion,
                    // whereas concurrent primary + fallback finishes in ~4s.
                    tokio::time::sleep(Duration::from_secs(3)).await;
                    let resp = "HTTP/1.1 418 I'm a teapot\r\nRetry-After: 45\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}";
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let hang_url = format!("http://{hang_addr}");
        let proxy_url = format!("http://{proxy_addr}");
        let mut pool = EndpointPool::new_with_fallback_proxy_for_test(
            vec![hang_url.clone()],
            &proxy_url,
            false,
            Duration::from_secs(10),
        )
        .expect("pool");
        pool.allow_loopback_fallback_for_test();

        let started = std::time::Instant::now();
        let report = pool.probe_all("/fapi/v1/time").await;
        let elapsed = started.elapsed();

        assert!(
            elapsed < Duration::from_secs(6),
            "concurrent primary + fallback probe_all must finish in ~4s (took {elapsed:?})"
        );
        assert_eq!(report.len(), 1);
        assert!(!report[0].healthy);
        let err_text = report[0].last_error.as_deref().unwrap_or("");
        assert!(
            err_text.contains("418"),
            "fallback HTTP 418 must not be swallowed by primary timeout: {err_text}"
        );
    }

    #[tokio::test]
    async fn test_probe_all_caps_stalled_direct_probe_timeout_and_switches_to_fallback_proxy() {
        let stalled_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind stalled");
        let stalled_port = stalled_listener.local_addr().expect("stalled addr").port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = stalled_listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    tokio::time::sleep(Duration::from_secs(15)).await;
                });
            }
        });

        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    let body = r#"{"code":"000000","data":[],"success":true}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        // 10s request timeout (matching BAPI_POOL_TIMEOUT_SECS); probe_all must cap direct hang well below 10s.
        let mut pool = EndpointPool::new_with_fallback_proxy_for_test(
            vec![format!("http://127.0.0.1:{stalled_port}")],
            &format!("http://{proxy_addr}"),
            false,
            Duration::from_secs(10),
        )
        .expect("pool");
        pool.allow_loopback_fallback_for_test();

        let report = tokio::time::timeout(
            Duration::from_secs(6),
            pool.probe_all("/bapi/futures/v1/public/future/common/get-funding-info"),
        )
        .await
        .expect("probe_all must cap stalled direct probe timeout below 6s and recover via proxy");
        assert_eq!(report.len(), 1);
        assert!(report[0].healthy);
        assert!(report[0].via_proxy);
        assert!(pool.prefers_fallback_proxy());
    }

    #[tokio::test]
    async fn test_direct_pass_aborts_remaining_mirrors_when_proxy_preference_flips_mid_flight() {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };

        let mirror_a = TcpListener::bind("127.0.0.1:0").await.expect("bind a");
        let port_a = mirror_a.local_addr().expect("addr a").port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = mirror_a.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    tokio::time::sleep(Duration::from_millis(120)).await;
                    let _ = s.shutdown().await;
                });
            }
        });

        let mirror_b = TcpListener::bind("127.0.0.1:0").await.expect("bind b");
        let port_b = mirror_b.local_addr().expect("addr b").port();
        let hits_b = Arc::new(AtomicUsize::new(0));
        let hits_b_c = hits_b.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = mirror_b.accept().await {
                let h = hits_b_c.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    h.fetch_add(1, Ordering::SeqCst);
                    let body = r#"{"code":"000000","data":{"contents":[]},"success":true}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    let body = r#"{"code":"000000","data":{"contents":[{"id":"via-proxy"}]},"success":true}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new_with_fallback_proxy_for_test(
                vec![
                    format!("http://localhost:{port_a}"),
                    format!("http://localhost:{port_b}"),
                ],
                &format!("http://{proxy_addr}"),
                false,
                Duration::from_secs(3),
            )
            .expect("pool"),
        );

        let pool_flip = pool.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(40)).await;
            pool_flip.set_prefer_fallback_proxy_for_test(true);
        });

        let res = pool
            .post_json(
                "/bapi/composite/v2/friendly/pgc/feed/community/list",
                &serde_json::json!({"pageIndex": 1, "pageSize": 12}),
            )
            .await
            .expect("should fall back to proxy and succeed");
        assert_eq!(res["data"]["contents"][0]["id"], "via-proxy");
        assert_eq!(
            hits_b.load(Ordering::SeqCst),
            0,
            "Once prefer_fallback_proxy flips true mid-flight, direct pass must abort remaining direct mirrors and switch to proxy"
        );
    }

    #[tokio::test]
    async fn test_aborted_direct_pass_preserves_proxy_transport_error_context() {
        use std::sync::{
            atomic::{AtomicUsize, Ordering},
            Arc,
        };

        let mirror_a = TcpListener::bind("127.0.0.1:0").await.expect("bind a");
        let port_a = mirror_a.local_addr().expect("addr a").port();
        let hits_a = Arc::new(AtomicUsize::new(0));

        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    let _ = s.shutdown().await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new_with_fallback_proxy_for_test(
                vec![format!("http://localhost:{port_a}")],
                &format!("http://{proxy_addr}"),
                false,
                Duration::from_secs(3),
            )
            .expect("pool"),
        );

        let pool_flip = pool.clone();
        let hits_a_c = hits_a.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = mirror_a.accept().await {
                let pf = pool_flip.clone();
                let ha = hits_a_c.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    ha.fetch_add(1, Ordering::SeqCst);
                    pf.set_prefer_fallback_proxy_for_test(true);
                    let body = r#"{"code":"90801003","message":"Too many requests","success":false}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let started = std::time::Instant::now();
        let err = pool
            .post_json(
                "/bapi/composite/v2/friendly/pgc/feed/community/list",
                &serde_json::json!({"pageIndex": 1, "pageSize": 12}),
            )
            .await
            .expect_err("both direct and proxy fail");
        let elapsed = started.elapsed();
        let msg = err.to_string();
        assert_eq!(
            hits_a.load(Ordering::SeqCst),
            1,
            "Must skip direct throttle retry once prefer_fallback_proxy flipped true"
        );
        assert!(
            elapsed < Duration::from_millis(1200),
            "Must not stack 750ms direct retry delay on top of 600ms rate-limit gate (elapsed={elapsed:?})"
        );
        assert!(
            msg.contains("90801003") && msg.contains("网络传输异常"),
            "AllEndpointsFailed must preserve both direct and proxy error context: {msg}"
        );
    }

    #[tokio::test]
    async fn test_stalled_direct_request_aborts_immediately_when_proxy_preferred_flips_true() {
        use std::sync::Arc;

        let mirror_a = TcpListener::bind("127.0.0.1:0").await.expect("bind a");
        let port_a = mirror_a.local_addr().expect("addr a").port();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = mirror_a.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    // Simulate GFW TLS/response blackhole holding the socket open for 10s
                    tokio::time::sleep(Duration::from_secs(10)).await;
                });
            }
        });

        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    let body = r#"{"code":"000000","data":{"total":1,"list":[{"leadPortfolioId":"5108371059752839168","nickname":"proxy-ok"}]},"success":true}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let pool = Arc::new(
            EndpointPool::new_with_fallback_proxy_for_test(
                vec![format!("http://localhost:{port_a}")],
                &format!("http://{proxy_addr}"),
                false,
                Duration::from_secs(10),
            )
            .expect("pool"),
        );

        let pool_flip = pool.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(60)).await;
            pool_flip.set_prefer_fallback_proxy_for_test(true);
        });

        let started = std::time::Instant::now();
        let res = pool
            .post_json(
                "/bapi/futures/v1/friendly/future/copy-trade/home-page/query-list",
                &serde_json::json!({"pageNumber": 1, "pageSize": 20}),
            )
            .await
            .expect("stalled direct request must abort when proxy becomes preferred and succeed via proxy");
        let elapsed = started.elapsed();

        assert_eq!(res["data"]["list"][0]["nickname"], "proxy-ok");
        assert!(
            elapsed < Duration::from_millis(1500),
            "Stalled direct request must abort immediately instead of waiting full 10s timeout (elapsed={elapsed:?})"
        );
    }

    #[test]
    fn test_binance_errors_are_actionable_zh_and_preserve_rate_limit_detection() {
        let region = BinanceNetError::RegionBlocked(451).to_string();
        assert!(region.contains("受地区或防火墙限制") && region.contains("451") && region.contains("代理"), "got: {region}");

        let auth = BinanceNetError::AuthOrPermission("code -2015".into()).to_string();
        assert!(auth.contains("只读 API Key/Secret") && auth.contains("IP 白名单"), "got: {auth}");

        let proxy_err = validate_proxy_mode(&ProxyMode::CustomProxy {
            url: "127.0.0.1:7890".into(),
        })
        .expect_err("missing scheme must fail")
        .to_string();
        assert!(proxy_err.contains("自定义代理地址") && proxy_err.contains("socks5://"), "got: {proxy_err}");

        assert!(BinanceNetError::AllEndpointsFailed("HTTP 429 限流".into()).is_rate_limited());
        assert!(BinanceNetError::AllEndpointsFailed("HTTP 418 冷却封禁".into()).is_ip_banned());
    }
}

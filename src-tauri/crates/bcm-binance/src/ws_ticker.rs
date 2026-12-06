use crate::ensure_rustls_provider;
use crate::futures_api::{parse_depth_levels, parse_f64_val, parse_i64_val};
use bcm_anomaly::{AggTradeSample, LiquidationOrderTick};
use bcm_core::{
    KlineBar, OrderBookSnapshot, ProxyMode, PublicTradeTick, TickerTick,
};
use futures_util::{SinkExt, StreamExt};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{broadcast, mpsc};
use tokio::task::JoinHandle;
use tokio_tungstenite::{tungstenite::Message, MaybeTlsStream, WebSocketStream};
use tokio_util::sync::CancellationToken;

pub const DEFAULT_FSTREAM_WS_URLS: &[&str] = &[
    "wss://fstream.binance.com/ws/!miniTicker@arr",
    "wss://fstream.binance.info/ws/!miniTicker@arr",
    "wss://fstream-auth.binance.com/ws/!miniTicker@arr",
];

pub const DEFAULT_ANOMALY_WS_URLS: &[&str] = &[
    "wss://fstream.binance.com/stream?streams=!forceOrder@arr/btcusdt@aggTrade/ethusdt@aggTrade/solusdt@aggTrade/bnbusdt@aggTrade/dogeusdt@aggTrade",
    "wss://fstream.binance.info/stream?streams=!forceOrder@arr/btcusdt@aggTrade/ethusdt@aggTrade/solusdt@aggTrade/bnbusdt@aggTrade/dogeusdt@aggTrade",
    "wss://fstream-auth.binance.com/stream?streams=!forceOrder@arr/btcusdt@aggTrade/ethusdt@aggTrade/solusdt@aggTrade/bnbusdt@aggTrade/dogeusdt@aggTrade",
];

pub const DEFAULT_FSTREAM_WS_BASES: &[&str] = &[
    "wss://fstream.binance.com",
    "wss://fstream.binance.info",
    "wss://fstream-auth.binance.com",
];

const DEFAULT_WS_IDLE_ROTATE: Duration = Duration::from_secs(20);
static WS_PREFER_FALLBACK_PROXY: AtomicBool = AtomicBool::new(false);

#[derive(Debug, Clone, PartialEq)]
pub enum FuturesWsEvent {
    Kline {
        symbol: String,
        interval: String,
        bar: KlineBar,
    },
    Depth(OrderBookSnapshot),
    Trade(PublicTradeTick),
}

pub fn build_futures_market_ws_urls(symbol: &str, interval: &str) -> Vec<String> {
    let sym_lower = symbol.trim().to_ascii_lowercase();
    let int_trim = interval.trim();
    DEFAULT_FSTREAM_WS_BASES
        .iter()
        .map(|base| {
            format!(
                "{base}/stream?streams={sym_lower}@kline_{int_trim}/{sym_lower}@depth20@100ms/{sym_lower}@aggTrade/{sym_lower}@trade"
            )
        })
        .collect()
}

pub fn parse_futures_market_ws_frame(raw: &str) -> Option<FuturesWsEvent> {
    let Ok(root) = serde_json::from_str::<serde_json::Value>(raw) else {
        return None;
    };
    let stream_name = root.get("stream").and_then(|v| v.as_str()).unwrap_or("");
    let data = root.get("data").unwrap_or(&root);
    let event_type = data.get("e").and_then(|v| v.as_str()).unwrap_or("");

    match event_type {
        "kline" => {
            let k = data.get("k")?;
            let symbol = k
                .get("s")
                .or_else(|| data.get("s"))
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_ascii_uppercase())
                .filter(|s| !s.is_empty())?;
            let interval = k
                .get("i")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())?
                .to_string();
            let open_time_ms = parse_i64_val(k.get("t"))?;
            let close_time_ms = parse_i64_val(k.get("T")).unwrap_or(open_time_ms);
            let open = parse_f64_val(k.get("o")).filter(|&v| v > 0.0)?;
            let high = parse_f64_val(k.get("h")).filter(|&v| v > 0.0)?;
            let low = parse_f64_val(k.get("l")).filter(|&v| v > 0.0)?;
            let close = parse_f64_val(k.get("c")).filter(|&v| v > 0.0)?;
            let volume = parse_f64_val(k.get("v")).unwrap_or(0.0);
            let quote_volume = parse_f64_val(k.get("q")).unwrap_or(0.0);
            let is_closed = k.get("x").and_then(|v| v.as_bool()).unwrap_or(false);
            Some(FuturesWsEvent::Kline {
                symbol,
                interval,
                bar: KlineBar {
                    open_time_ms,
                    open,
                    high,
                    low,
                    close,
                    volume,
                    close_time_ms,
                    quote_volume,
                    is_closed,
                },
            })
        }
        "depthUpdate" | "" if data.get("b").is_some() || data.get("bids").is_some() => {
            let symbol = data
                .get("s")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_ascii_uppercase())
                .filter(|s| !s.is_empty())
                .or_else(|| {
                    stream_name
                        .split('@')
                        .next()
                        .filter(|s| !s.is_empty())
                        .map(|s| s.to_ascii_uppercase())
                })?;
            let asks = parse_depth_levels(
                data.get("a")
                    .or_else(|| data.get("asks"))
                    .and_then(|v| v.as_array()),
                20,
            );
            let bids = parse_depth_levels(
                data.get("b")
                    .or_else(|| data.get("bids"))
                    .and_then(|v| v.as_array()),
                20,
            );
            if asks.is_empty() && bids.is_empty() {
                return None;
            }
            let updated_at_ms = parse_i64_val(data.get("T"))
                .or_else(|| parse_i64_val(data.get("E")))
                .unwrap_or(0);
            Some(FuturesWsEvent::Depth(OrderBookSnapshot {
                symbol,
                asks,
                bids,
                updated_at_ms,
            }))
        }
        "aggTrade" | "trade" => {
            let symbol = data
                .get("s")
                .and_then(|v| v.as_str())
                .map(|s| s.trim().to_ascii_uppercase())
                .filter(|s| !s.is_empty())?;
            let price = parse_f64_val(data.get("p")).filter(|&v| v > 0.0)?;
            let qty = parse_f64_val(data.get("q")).filter(|&v| v > 0.0)?;
            let id = parse_i64_val(data.get("a"))
                .or_else(|| parse_i64_val(data.get("t")))
                .unwrap_or(0);
            let is_buyer_maker = data.get("m").and_then(|v| v.as_bool()).unwrap_or(false);
            let timestamp_ms = parse_i64_val(data.get("T"))
                .or_else(|| parse_i64_val(data.get("E")))
                .unwrap_or(0);
            Some(FuturesWsEvent::Trade(PublicTradeTick {
                id,
                symbol,
                price,
                qty,
                is_buyer_maker,
                timestamp_ms,
            }))
        }
        _ => None,
    }
}

pub fn spawn_futures_market_ws_stream(
    ws_urls: Vec<String>,
    proxy_mode: ProxyMode,
    tx: mpsc::Sender<FuturesWsEvent>,
    cancel: CancellationToken,
) -> JoinHandle<()> {
    ensure_rustls_provider();
    tokio::spawn(async move {
        if ws_urls.is_empty() {
            return;
        }
        let mut idx = 0usize;
        let mut backoff_ms = 500u64;

        while !cancel.is_cancelled() {
            let target_url = &ws_urls[idx % ws_urls.len()];
            idx = idx.wrapping_add(1);

            let connect_res = tokio::select! {
                _ = cancel.cancelled() => break,
                res = connect_ws_with_optional_proxy(target_url, &proxy_mode) => res,
            };

            match connect_res {
                Ok(mut ws_stream) => {
                    backoff_ms = 500;
                    let idle_sleep = tokio::time::sleep(DEFAULT_WS_IDLE_ROTATE);
                    tokio::pin!(idle_sleep);
                    loop {
                        let next_msg = tokio::select! {
                            _ = cancel.cancelled() => return,
                            _ = &mut idle_sleep => break,
                            msg = ws_stream.next() => msg,
                        };
                        match next_msg {
                            Some(Ok(Message::Text(txt))) => {
                                if let Some(ev) = parse_futures_market_ws_frame(&txt) {
                                    idle_sleep
                                        .as_mut()
                                        .reset(tokio::time::Instant::now() + DEFAULT_WS_IDLE_ROTATE);
                                    if tx.send(ev).await.is_err() {
                                        return;
                                    }
                                }
                            }
                            Some(Ok(Message::Binary(bin))) => {
                                if let Ok(txt) = std::str::from_utf8(&bin) {
                                    if let Some(ev) = parse_futures_market_ws_frame(txt) {
                                        idle_sleep
                                            .as_mut()
                                            .reset(tokio::time::Instant::now() + DEFAULT_WS_IDLE_ROTATE);
                                        if tx.send(ev).await.is_err() {
                                            return;
                                        }
                                    }
                                }
                            }
                            Some(Ok(Message::Ping(payload))) => {
                                let _ = ws_stream.send(Message::Pong(payload)).await;
                            }
                            Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                            _ => {}
                        }
                    }
                }
                Err(_) => {
                    tokio::select! {
                        _ = cancel.cancelled() => break,
                        _ = tokio::time::sleep(Duration::from_millis(backoff_ms)) => {}
                    }
                    backoff_ms = (backoff_ms * 2).min(10_000);
                }
            }
        }
    })
}

#[derive(Debug, Clone, PartialEq)]
pub enum AnomalyWsEvent {
    Liquidation(LiquidationOrderTick),
    WhaleAggTrade(AggTradeSample),
}

pub fn parse_anomaly_ws_frame(raw: &str, min_whale_usdt: f64) -> Option<AnomalyWsEvent> {
    let Ok(root) = serde_json::from_str::<serde_json::Value>(raw) else {
        return None;
    };
    let data = root.get("data").unwrap_or(&root);
    let event_type = data.get("e").and_then(|v| v.as_str())?;

    match event_type {
        "forceOrder" => {
            let ord = data.get("o")?;
            let symbol = ord
                .get("s")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())?
                .to_string();
            let side = ord
                .get("S")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())?
                .to_string();
            let qty = parse_finite_f64(ord.get("q")).filter(|&q| q > 0.0)?;
            let price = parse_finite_f64(ord.get("ap"))
                .filter(|&p| p > 0.0)
                .or_else(|| parse_finite_f64(ord.get("p")).filter(|&p| p > 0.0))?;
            let timestamp_ms = ord
                .get("T")
                .or_else(|| data.get("E"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            let notional_usdt = price * qty;
            if !notional_usdt.is_finite() || notional_usdt <= 0.0 {
                return None;
            }
            Some(AnomalyWsEvent::Liquidation(LiquidationOrderTick {
                symbol,
                side,
                price,
                qty,
                notional_usdt,
                timestamp_ms,
            }))
        }
        "aggTrade" => {
            let symbol = data
                .get("s")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())?
                .to_string();
            let price = parse_finite_f64(data.get("p")).filter(|&p| p > 0.0)?;
            let qty = parse_finite_f64(data.get("q")).filter(|&q| q > 0.0)?;
            let notional = price * qty;
            if !notional.is_finite() || notional < min_whale_usdt.max(1.0) {
                return None;
            }
            let is_buyer_maker = data.get("m").and_then(|v| v.as_bool()).unwrap_or(false);
            let timestamp_ms = data
                .get("T")
                .or_else(|| data.get("E"))
                .and_then(|v| v.as_i64())
                .unwrap_or(0);
            Some(AnomalyWsEvent::WhaleAggTrade(AggTradeSample {
                symbol,
                price,
                qty,
                is_buyer_maker,
                timestamp_ms,
            }))
        }
        _ => None,
    }
}

pub fn spawn_anomaly_ws_stream(
    ws_urls: Vec<String>,
    proxy_mode: ProxyMode,
    min_whale_usdt: f64,
    tx: mpsc::Sender<AnomalyWsEvent>,
    cancel: CancellationToken,
) -> JoinHandle<()> {
    ensure_rustls_provider();
    tokio::spawn(async move {
        if ws_urls.is_empty() {
            return;
        }
        let mut idx = 0usize;
        let mut backoff_ms = 500u64;

        while !cancel.is_cancelled() {
            let target_url = &ws_urls[idx % ws_urls.len()];
            idx = idx.wrapping_add(1);

            let connect_res = tokio::select! {
                _ = cancel.cancelled() => break,
                res = connect_ws_with_optional_proxy(target_url, &proxy_mode) => res,
            };

            match connect_res {
                Ok(mut ws_stream) => {
                    backoff_ms = 500;
                    loop {
                        let next_msg = tokio::select! {
                            _ = cancel.cancelled() => return,
                            msg = ws_stream.next() => msg,
                        };
                        match next_msg {
                            Some(Ok(Message::Text(txt))) => {
                                if let Some(ev) = parse_anomaly_ws_frame(&txt, min_whale_usdt) {
                                    if tx.send(ev).await.is_err() {
                                        return;
                                    }
                                }
                            }
                            Some(Ok(Message::Binary(bin))) => {
                                if let Ok(txt) = std::str::from_utf8(&bin) {
                                    if let Some(ev) = parse_anomaly_ws_frame(txt, min_whale_usdt) {
                                        if tx.send(ev).await.is_err() {
                                            return;
                                        }
                                    }
                                }
                            }
                            Some(Ok(Message::Ping(payload))) => {
                                let _ = ws_stream.send(Message::Pong(payload)).await;
                            }
                            Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                            _ => {}
                        }
                    }
                }
                Err(_) => {
                    tokio::select! {
                        _ = cancel.cancelled() => break,
                        _ = tokio::time::sleep(Duration::from_millis(backoff_ms)) => {}
                    }
                    backoff_ms = (backoff_ms * 2).min(10_000);
                }
            }
        }
    })
}

fn parse_finite_f64(val: Option<&serde_json::Value>) -> Option<f64> {
    let raw = val?;
    let parsed = match raw {
        serde_json::Value::String(s) => s.parse::<f64>().ok()?,
        serde_json::Value::Number(n) => n.as_f64()?,
        _ => return None,
    };
    if parsed.is_finite() {
        Some(parsed)
    } else {
        None
    }
}

pub fn parse_mini_ticker_frame(raw_json: &str) -> Vec<TickerTick> {
    let Ok(root) = serde_json::from_str::<serde_json::Value>(raw_json) else {
        return Vec::new();
    };

    let arr = if let Some(items) = root.as_array() {
        items
    } else if let Some(items) = root.get("data").and_then(|d| d.as_array()) {
        items
    } else {
        return Vec::new();
    };

    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let Some(symbol) = item
            .get("s")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let Some(last_price) = parse_finite_f64(item.get("c")) else {
            continue;
        };
        let Some(open_price) = parse_finite_f64(item.get("o")) else {
            continue;
        };
        let Some(high_price) = parse_finite_f64(item.get("h")) else {
            continue;
        };
        let Some(low_price) = parse_finite_f64(item.get("l")) else {
            continue;
        };
        let Some(quote_volume) = parse_finite_f64(item.get("q")) else {
            continue;
        };
        let event_time_ms = item.get("E").and_then(|v| v.as_i64()).unwrap_or(0);

        out.push(TickerTick {
            symbol: symbol.to_string(),
            last_price,
            open_price,
            high_price,
            low_price,
            quote_volume,
            event_time_ms,
        });
    }
    out
}

fn parse_http_proxy_host_port(proxy_url: &str) -> Option<(String, u16)> {
    let rest = proxy_url
        .trim()
        .strip_prefix("http://")
        .or_else(|| proxy_url.trim().strip_prefix("https://"))?;
    let authority = rest.split('/').next()?;
    let host_port = authority.rsplit('@').next()?;
    if let Some((h, p)) = host_port.rsplit_once(':') {
        let port = p.parse::<u16>().ok()?;
        Some((h.to_string(), port))
    } else {
        Some((host_port.to_string(), 8080))
    }
}

fn parse_ws_target_host_port(ws_url: &str) -> Option<(String, u16)> {
    let (default_port, rest) = if let Some(r) = ws_url.strip_prefix("wss://") {
        (443u16, r)
    } else {
        let r = ws_url.strip_prefix("ws://")?;
        (80u16, r)
    };
    let authority = rest.split('/').next()?;
    if let Some((h, p)) = authority.rsplit_once(':') {
        let port = p.parse::<u16>().ok()?;
        Some((h.to_string(), port))
    } else {
        Some((authority.to_string(), default_port))
    }
}

async fn connect_ws_via_http_proxy(
    target_url: &str,
    proxy_host: &str,
    proxy_port: u16,
) -> Result<WebSocketStream<MaybeTlsStream<TcpStream>>, String> {
    let (dst_host, dst_port) = parse_ws_target_host_port(target_url)
        .ok_or_else(|| format!("invalid ws target url: {target_url}"))?;
    let mut tcp = TcpStream::connect((proxy_host, proxy_port))
        .await
        .map_err(|e| format!("proxy connect failed: {e}"))?;
    let connect_req = format!(
        "CONNECT {dst_host}:{dst_port} HTTP/1.1\r\nHost: {dst_host}:{dst_port}\r\nConnection: keep-alive\r\n\r\n"
    );
    tcp.write_all(connect_req.as_bytes())
        .await
        .map_err(|e| format!("proxy write failed: {e}"))?;

    let mut resp_buf = [0u8; 1024];
    let n = tcp
        .read(&mut resp_buf)
        .await
        .map_err(|e| format!("proxy read failed: {e}"))?;
    let head = String::from_utf8_lossy(&resp_buf[..n]);
    if !head.starts_with("HTTP/1.1 200") && !head.starts_with("HTTP/1.0 200") {
        return Err(format!("proxy CONNECT rejected: {head}"));
    }

    let (ws, _) = tokio_tungstenite::client_async_tls(target_url, tcp)
        .await
        .map_err(|e| format!("ws handshake over proxy failed: {e}"))?;
    Ok(ws)
}

pub fn parse_windows_registry_proxy_server(raw: &str) -> Option<(String, u16)> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if trimmed.contains('=') {
        let mut fallback_http: Option<&str> = None;
        for part in trimmed.split(';') {
            let part = part.trim();
            if let Some(v) = part.strip_prefix("https=") {
                return parse_bare_or_url_proxy(v);
            }
            if let Some(v) = part.strip_prefix("http=") {
                fallback_http = Some(v);
            }
        }
        if let Some(v) = fallback_http {
            return parse_bare_or_url_proxy(v);
        }
        None
    } else {
        parse_bare_or_url_proxy(trimmed)
    }
}

fn parse_bare_or_url_proxy(val: &str) -> Option<(String, u16)> {
    let v = val.trim();
    if v.is_empty() {
        return None;
    }
    if v.starts_with("http://") || v.starts_with("https://") {
        parse_http_proxy_host_port(v)
    } else {
        parse_http_proxy_host_port(&format!("http://{v}"))
    }
}

#[cfg(windows)]
fn windows_registry_http_proxy_host_port() -> Option<(String, u16)> {
    use windows_sys::Win32::System::Registry::{
        RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
    };

    fn wide_null(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let subkey = wide_null("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings");
    let enable_name = wide_null("ProxyEnable");
    let mut enable_val: u32 = 0;
    let mut enable_len = std::mem::size_of::<u32>() as u32;

    // SAFETY: Valid null-terminated UTF-16 strings and properly sized stack output buffer.
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            enable_name.as_ptr(),
            RRF_RT_REG_DWORD,
            std::ptr::null_mut(),
            (&mut enable_val as *mut u32).cast(),
            &mut enable_len,
        )
    };
    if status != 0 || enable_val == 0 {
        return None;
    }

    let server_name = wide_null("ProxyServer");
    let mut buf = [0u16; 512];
    let mut buf_bytes = (buf.len() * std::mem::size_of::<u16>()) as u32;
    // SAFETY: `buf` is 1024 bytes of valid writable memory and `buf_bytes` tracks exact byte length.
    let status = unsafe {
        RegGetValueW(
            HKEY_CURRENT_USER,
            subkey.as_ptr(),
            server_name.as_ptr(),
            RRF_RT_REG_SZ,
            std::ptr::null_mut(),
            buf.as_mut_ptr().cast(),
            &mut buf_bytes,
        )
    };
    if status != 0 {
        return None;
    }
    let u16_len = (buf_bytes as usize / 2).min(buf.len());
    let nul_pos = buf[..u16_len]
        .iter()
        .position(|&c| c == 0)
        .unwrap_or(u16_len);
    let proxy_str = String::from_utf16_lossy(&buf[..nul_pos]);
    parse_windows_registry_proxy_server(&proxy_str)
}

#[cfg(not(windows))]
fn windows_registry_http_proxy_host_port() -> Option<(String, u16)> {
    None
}

fn system_http_proxy_host_port() -> Option<(String, u16)> {
    std::env::var("HTTPS_PROXY")
        .or_else(|_| std::env::var("https_proxy"))
        .or_else(|_| std::env::var("HTTP_PROXY"))
        .or_else(|_| std::env::var("http_proxy"))
        .ok()
        .and_then(|u| parse_http_proxy_host_port(&u))
        .or_else(windows_registry_http_proxy_host_port)
}

async fn connect_ws_with_optional_proxy(
    target_url: &str,
    proxy_mode: &ProxyMode,
) -> Result<WebSocketStream<MaybeTlsStream<TcpStream>>, String> {
    let timeout_dur = Duration::from_secs(5);

    match proxy_mode {
        ProxyMode::CustomProxy { url } => {
            if let Some((ph, pp)) = parse_http_proxy_host_port(url) {
                return tokio::time::timeout(
                    timeout_dur,
                    connect_ws_via_http_proxy(target_url, &ph, pp),
                )
                .await
                .map_err(|_| "ws proxy connect timed out".to_string())?;
            }
        }
        ProxyMode::SystemProxy => {
            if let Some((ph, pp)) = system_http_proxy_host_port() {
                return tokio::time::timeout(
                    timeout_dur,
                    connect_ws_via_http_proxy(target_url, &ph, pp),
                )
                .await
                .map_err(|_| "ws system proxy connect timed out".to_string())?;
            }
        }
        ProxyMode::DirectFirstAuto => {
            if WS_PREFER_FALLBACK_PROXY.load(Ordering::Relaxed) {
                if let Some((ph, pp)) = system_http_proxy_host_port() {
                    if let Ok(Ok(ws)) = tokio::time::timeout(
                        timeout_dur,
                        connect_ws_via_http_proxy(target_url, &ph, pp),
                    )
                    .await
                    {
                        return Ok(ws);
                    }
                    WS_PREFER_FALLBACK_PROXY.store(false, Ordering::Relaxed);
                }
            }
            let direct_timeout = Duration::from_secs(3);
            let direct =
                tokio::time::timeout(direct_timeout, tokio_tungstenite::connect_async(target_url))
                    .await;
            if let Ok(Ok((ws, _))) = direct {
                return Ok(ws);
            }
            if let Some((ph, pp)) = system_http_proxy_host_port() {
                let res = tokio::time::timeout(
                    timeout_dur,
                    connect_ws_via_http_proxy(target_url, &ph, pp),
                )
                .await
                .map_err(|_| "ws fallback proxy connect timed out".to_string())?;
                if res.is_ok() {
                    WS_PREFER_FALLBACK_PROXY.store(true, Ordering::Relaxed);
                }
                return res;
            }
            return Err("direct ws connect failed and no fallback proxy configured".into());
        }
    }

    let (ws, _) = tokio::time::timeout(timeout_dur, tokio_tungstenite::connect_async(target_url))
        .await
        .map_err(|_| "ws connect timed out".to_string())?
        .map_err(|e| e.to_string())?;
    Ok(ws)
}

pub fn spawn_mini_ticker_stream(
    ws_urls: Vec<String>,
    tx: broadcast::Sender<Vec<TickerTick>>,
    shutdown: CancellationToken,
) -> JoinHandle<()> {
    spawn_mini_ticker_stream_with_proxy(ws_urls, ProxyMode::DirectFirstAuto, tx, shutdown)
}

pub fn spawn_mini_ticker_stream_with_proxy(
    ws_urls: Vec<String>,
    proxy_mode: ProxyMode,
    tx: broadcast::Sender<Vec<TickerTick>>,
    shutdown: CancellationToken,
) -> JoinHandle<()> {
    spawn_mini_ticker_stream_with_idle_timeout(
        ws_urls,
        proxy_mode,
        DEFAULT_WS_IDLE_ROTATE,
        tx,
        shutdown,
    )
}

pub fn spawn_mini_ticker_stream_with_idle_timeout(
    ws_urls: Vec<String>,
    proxy_mode: ProxyMode,
    idle_rotate: Duration,
    tx: broadcast::Sender<Vec<TickerTick>>,
    shutdown: CancellationToken,
) -> JoinHandle<()> {
    ensure_rustls_provider();
    tokio::spawn(async move {
        if ws_urls.is_empty() {
            return;
        }
        let mut idx = 0usize;
        let mut backoff_ms = 500u64;

        while !shutdown.is_cancelled() {
            let target_url = &ws_urls[idx % ws_urls.len()];
            idx = idx.wrapping_add(1);

            let connect_res = tokio::select! {
                _ = shutdown.cancelled() => break,
                res = connect_ws_with_optional_proxy(target_url, &proxy_mode) => res,
            };

            match connect_res {
                Ok(mut ws_stream) => {
                    backoff_ms = 500;
                    let idle_sleep = tokio::time::sleep(idle_rotate);
                    tokio::pin!(idle_sleep);
                    loop {
                        let next_msg = tokio::select! {
                            _ = shutdown.cancelled() => return,
                            _ = &mut idle_sleep => break,
                            msg = ws_stream.next() => msg,
                        };
                        match next_msg {
                            Some(Ok(Message::Text(txt))) => {
                                let ticks = parse_mini_ticker_frame(&txt);
                                if !ticks.is_empty() {
                                    idle_sleep
                                        .as_mut()
                                        .reset(tokio::time::Instant::now() + idle_rotate);
                                    let _ = tx.send(ticks);
                                }
                            }
                            Some(Ok(Message::Binary(bin))) => {
                                if let Ok(txt) = std::str::from_utf8(&bin) {
                                    let ticks = parse_mini_ticker_frame(txt);
                                    if !ticks.is_empty() {
                                        idle_sleep
                                            .as_mut()
                                            .reset(tokio::time::Instant::now() + idle_rotate);
                                        let _ = tx.send(ticks);
                                    }
                                }
                            }
                            Some(Ok(Message::Ping(payload))) => {
                                let _ = ws_stream.send(Message::Pong(payload)).await;
                            }
                            Some(Ok(Message::Close(_))) | None | Some(Err(_)) => break,
                            _ => {}
                        }
                    }
                }
                Err(_) => {
                    tokio::select! {
                        _ = shutdown.cancelled() => break,
                        _ = tokio::time::sleep(Duration::from_millis(backoff_ms)) => {}
                    }
                    backoff_ms = (backoff_ms * 2).min(10_000);
                }
            }
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn test_parse_and_stream_force_order_and_whale_agg_trade_frames() {
        let force_frame = r#"{"stream":"!forceOrder@arr","data":{"e":"forceOrder","E":1796454000000,"o":{"s":"BTCUSDT","S":"SELL","o":"LIMIT","q":"3.0","p":"45000.0","ap":"44980.0","X":"FILLED","T":1796454000005}}}"#;
        let parsed_liq = parse_anomaly_ws_frame(force_frame, 250_000.0).expect("liq frame");
        match parsed_liq {
            AnomalyWsEvent::Liquidation(l) => {
                assert_eq!(l.symbol, "BTCUSDT");
                assert_eq!(l.side, "SELL");
                assert!((l.notional_usdt - 3.0 * 44_980.0).abs() < 1e-3);
            }
            _ => panic!("expected Liquidation"),
        }

        // Small $4,500 aggTrade below min_whale_usdt must return None
        let small_agg = r#"{"stream":"btcusdt@aggTrade","data":{"e":"aggTrade","E":1796454001000,"s":"BTCUSDT","p":"45000.0","q":"0.1","T":1796454001000,"m":false}}"#;
        assert!(parse_anomaly_ws_frame(small_agg, 250_000.0).is_none());

        // Whale $675k aggTrade must parse & stream over WS
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind ws");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            if let Ok((stream, _)) = listener.accept().await {
                let mut ws = tokio_tungstenite::accept_async(stream).await.unwrap();
                let whale_frame = r#"{"stream":"btcusdt@aggTrade","data":{"e":"aggTrade","E":1796454002000,"s":"BTCUSDT","p":"45000.0","q":"15.0","T":1796454002000,"m":false}}"#;
                let _ = ws.send(Message::Text(whale_frame.into())).await;
                tokio::time::sleep(Duration::from_millis(200)).await;
            }
        });

        let (tx, mut rx) = mpsc::channel(8);
        let cancel = CancellationToken::new();
        let handle = spawn_anomaly_ws_stream(
            vec![format!("ws://{addr}/stream")],
            ProxyMode::DirectFirstAuto,
            250_000.0,
            tx,
            cancel.clone(),
        );

        let ev = tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .expect("ws recv timeout")
            .expect("channel msg");
        match ev {
            AnomalyWsEvent::WhaleAggTrade(w) => {
                assert_eq!(w.symbol, "BTCUSDT");
                assert!(!w.is_buyer_maker);
            }
            _ => panic!("expected WhaleAggTrade"),
        }
        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }

    #[test]
    fn test_parse_windows_registry_proxy_server_and_ws_mirrors() {
        assert_eq!(
            parse_windows_registry_proxy_server("127.0.0.1:7897"),
            Some(("127.0.0.1".to_string(), 7897))
        );
        assert_eq!(
            parse_windows_registry_proxy_server("http=127.0.0.1:7890;https=127.0.0.1:7897;socks=127.0.0.1:7891"),
            Some(("127.0.0.1".to_string(), 7897))
        );
        assert_eq!(
            parse_windows_registry_proxy_server("http://127.0.0.1:10809"),
            Some(("127.0.0.1".to_string(), 10809))
        );
        assert_eq!(parse_windows_registry_proxy_server(""), None);

        assert!(DEFAULT_FSTREAM_WS_URLS
            .iter()
            .any(|u| u.contains("fstream.binance.info")));
        assert!(DEFAULT_ANOMALY_WS_URLS
            .iter()
            .any(|u| u.contains("fstream.binance.info")));
    }

    #[test]
    fn test_parse_futures_market_ws_frames_kline_depth_and_trade_plus_info_mirror() {
        let urls = build_futures_market_ws_urls("BTCUSDT", "15m");
        assert!(urls.iter().any(|u| u.contains("fstream.binance.info/stream?streams=btcusdt@kline_15m/btcusdt@depth20@100ms/btcusdt@aggTrade")));

        let kline_raw = r#"{"stream":"btcusdt@kline_15m","data":{"e":"kline","E":1796454000000,"s":"BTCUSDT","k":{"t":1796453700000,"T":1796454599999,"s":"BTCUSDT","i":"15m","o":"96100.0","c":"96420.5","h":"96500.0","l":"96050.0","v":"125.4","x":false,"q":"12050000.0"}}}"#;
        match parse_futures_market_ws_frame(kline_raw).expect("kline frame") {
            FuturesWsEvent::Kline { symbol, interval, bar } => {
                assert_eq!(symbol, "BTCUSDT");
                assert_eq!(interval, "15m");
                assert!((bar.close - 96420.5).abs() < 1e-6);
                assert!(!bar.is_closed);
            }
            _ => panic!("expected Kline"),
        }

        let depth_raw = r#"{"stream":"btcusdt@depth20@100ms","data":{"e":"depthUpdate","E":1796454000500,"s":"BTCUSDT","b":[["96420.0","1.5"],["96419.5","2.5"]],"a":[["96420.5","2.0"],["96421.0","3.0"]]}}"#;
        match parse_futures_market_ws_frame(depth_raw).expect("depth frame") {
            FuturesWsEvent::Depth(ob) => {
                assert_eq!(ob.symbol, "BTCUSDT");
                assert_eq!(ob.bids.len(), 2);
                assert!((ob.bids[1].total - 4.0).abs() < 1e-6);
                assert_eq!(ob.asks.len(), 2);
                assert!((ob.asks[1].total - 5.0).abs() < 1e-6);
            }
            _ => panic!("expected Depth"),
        }

        let trade_raw = r#"{"stream":"btcusdt@aggTrade","data":{"e":"aggTrade","E":1796454001000,"a":556677,"s":"BTCUSDT","p":"96420.5","q":"0.42","T":1796454001000,"m":false}}"#;
        match parse_futures_market_ws_frame(trade_raw).expect("trade frame") {
            FuturesWsEvent::Trade(tr) => {
                assert_eq!(tr.id, 556677);
                assert_eq!(tr.symbol, "BTCUSDT");
                assert!((tr.qty - 0.42).abs() < 1e-6);
                assert!(!tr.is_buyer_maker);
            }
            _ => panic!("expected Trade"),
        }
    }

    #[test]
    fn test_futures_market_ws_subscribes_and_parses_raw_trade_stream_events() {
        let urls = build_futures_market_ws_urls("BTCUSDT", "15m");
        assert!(
            urls.iter().all(|u| u.contains("btcusdt@trade")),
            "all futures WS URLs must include raw @trade stream, got: {urls:?}"
        );

        let raw_trade = r#"{"stream":"btcusdt@trade","data":{"e":"trade","E":1796554202058,"T":1796554202058,"s":"BTCUSDT","t":8455656031,"p":"44821.70","q":"0.191","X":"MARKET","m":true,"st":1}}"#;
        match parse_futures_market_ws_frame(raw_trade).expect("raw trade frame must parse") {
            FuturesWsEvent::Trade(tr) => {
                assert_eq!(tr.id, 8455656031);
                assert_eq!(tr.symbol, "BTCUSDT");
                assert!((tr.price - 44821.70).abs() < 1e-6);
                assert!((tr.qty - 0.191).abs() < 1e-6);
                assert!(tr.is_buyer_maker);
            }
            other => panic!("expected Trade, got {other:?}"),
        }
    }

    #[tokio::test]
    async fn test_mini_ticker_stream_rotates_away_from_silent_ws_mirror() {
        let silent_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind silent");
        let silent_addr = silent_listener.local_addr().expect("silent addr");
        tokio::spawn(async move {
            if let Ok((stream, _)) = silent_listener.accept().await {
                let _ws = tokio_tungstenite::accept_async(stream).await.unwrap();
                // Intentionally hold connection open with zero market frames (simulates silent Binance edge).
                tokio::time::sleep(Duration::from_secs(5)).await;
            }
        });

        let active_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind active");
        let active_addr = active_listener.local_addr().expect("active addr");
        tokio::spawn(async move {
            if let Ok((stream, _)) = active_listener.accept().await {
                let mut ws = tokio_tungstenite::accept_async(stream).await.unwrap();
                let payload = r#"[{"s":"BTCUSDT","c":"44850.5","o":"44000.0","h":"45100.0","l":"43500.0","q":"123456789.0","E":1796554300000}]"#;
                let _ = ws.send(Message::Text(payload.into())).await;
                tokio::time::sleep(Duration::from_millis(300)).await;
            }
        });

        let (tx, mut rx) = broadcast::channel(8);
        let cancel = CancellationToken::new();
        let handle = spawn_mini_ticker_stream_with_idle_timeout(
            vec![
                format!("ws://{silent_addr}/ws/!miniTicker@arr"),
                format!("ws://{active_addr}/ws/!miniTicker@arr"),
            ],
            ProxyMode::DirectFirstAuto,
            Duration::from_millis(150),
            tx,
            cancel.clone(),
        );

        let batch = tokio::time::timeout(Duration::from_secs(3), rx.recv())
            .await
            .expect("rotation timeout")
            .expect("tick batch");
        assert_eq!(batch.len(), 1);
        assert_eq!(batch[0].symbol, "BTCUSDT");
        assert!((batch[0].last_price - 44850.5).abs() < 1e-6);

        cancel.cancel();
        let _ = tokio::time::timeout(Duration::from_secs(2), handle).await;
    }
}

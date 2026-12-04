use crate::ensure_rustls_provider;
use bcm_core::{ProxyMode, TickerTick};
use futures_util::{SinkExt, StreamExt};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::broadcast;
use tokio::task::JoinHandle;
use tokio_tungstenite::{tungstenite::Message, MaybeTlsStream, WebSocketStream};
use tokio_util::sync::CancellationToken;

pub const DEFAULT_FSTREAM_WS_URLS: &[&str] = &[
    "wss://fstream.binance.com/ws/!miniTicker@arr",
    "wss://fstream-auth.binance.com/ws/!miniTicker@arr",
];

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
    } else if let Some(r) = ws_url.strip_prefix("ws://") {
        (80u16, r)
    } else {
        return None;
    };
    let authority = rest.split('/').next()?;
    if let Some((h, p)) = authority.rsplit_once(':') {
        let port = p.parse::<u16>().ok()?;
        Some((h.to_string(), port))
    } else {
        Some((authority.to_string(), default_port))
    }
}

async fn connect_ws_with_optional_proxy(
    target_url: &str,
    proxy_mode: &ProxyMode,
) -> Result<WebSocketStream<MaybeTlsStream<TcpStream>>, String> {
    let resolved_proxy = match proxy_mode {
        ProxyMode::DirectFirstAuto => None,
        ProxyMode::CustomProxy { url } => parse_http_proxy_host_port(url),
        ProxyMode::SystemProxy => std::env::var("HTTPS_PROXY")
            .or_else(|_| std::env::var("https_proxy"))
            .or_else(|_| std::env::var("HTTP_PROXY"))
            .or_else(|_| std::env::var("http_proxy"))
            .ok()
            .and_then(|u| parse_http_proxy_host_port(&u)),
    };

    if let Some((proxy_host, proxy_port)) = resolved_proxy {
        if let Some((dst_host, dst_port)) = parse_ws_target_host_port(target_url) {
            let mut tcp = TcpStream::connect((proxy_host.as_str(), proxy_port))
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
            return Ok(ws);
        }
    }

    let (ws, _) = tokio_tungstenite::connect_async(target_url)
        .await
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
                    loop {
                        let next_msg = tokio::select! {
                            _ = shutdown.cancelled() => return,
                            msg = ws_stream.next() => msg,
                        };
                        match next_msg {
                            Some(Ok(Message::Text(txt))) => {
                                let ticks = parse_mini_ticker_frame(&txt);
                                if !ticks.is_empty() {
                                    let _ = tx.send(ticks);
                                }
                            }
                            Some(Ok(Message::Binary(bin))) => {
                                if let Ok(txt) = std::str::from_utf8(&bin) {
                                    let ticks = parse_mini_ticker_frame(txt);
                                    if !ticks.is_empty() {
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

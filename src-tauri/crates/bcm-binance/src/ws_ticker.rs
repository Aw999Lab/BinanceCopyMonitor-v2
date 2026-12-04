use crate::ensure_rustls_provider;
use bcm_core::TickerTick;
use futures_util::{SinkExt, StreamExt};
use std::time::Duration;
use tokio::sync::broadcast;
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::Message;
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

pub fn spawn_mini_ticker_stream(
    ws_urls: Vec<String>,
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
                res = tokio_tungstenite::connect_async(target_url) => res,
            };

            match connect_res {
                Ok((mut ws_stream, _)) => {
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

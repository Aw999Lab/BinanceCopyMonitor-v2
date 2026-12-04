use crate::{ensure_rustls_provider, BinanceNetError};
use bcm_core::{EndpointHealth, ProxyMode};
use futures_util::future::join_all;
use reqwest::header::{HeaderMap, HeaderValue};
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

pub const DEFAULT_FAPI_ENDPOINTS: &[&str] = &[
    "https://fapi.binance.com",
    "https://www.binance.com",
];

pub const DEFAULT_BAPI_ENDPOINTS: &[&str] = &[
    "https://www.binance.com",
    "https://api.binance.com",
    "https://api1.binance.com",
    "https://api2.binance.com",
    "https://api3.binance.com",
];

pub struct EndpointPool {
    primary_client: reqwest::Client,
    fallback_proxy_client: Option<reqwest::Client>,
    state: RwLock<Vec<EndpointHealth>>,
}

fn default_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert("clienttype", HeaderValue::from_static("web"));
    headers.insert("Accept", HeaderValue::from_static("application/json"));
    headers
}

fn build_client(timeout: Duration, mode: &ProxyMode, force_no_proxy: bool) -> Result<reqwest::Client, BinanceNetError> {
    ensure_rustls_provider();
    let mut builder = reqwest::Client::builder()
        .timeout(timeout)
        .http2_adaptive_window(true)
        .default_headers(default_headers())
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) BinanceCopyMonitor/2.0");

    if force_no_proxy {
        builder = builder.no_proxy();
    } else if let ProxyMode::CustomProxy { url } = mode {
        let proxy = reqwest::Proxy::all(url.trim())
            .map_err(|e| BinanceNetError::Transport(format!("invalid custom proxy url: {e}")))?;
        builder = builder.proxy(proxy);
    }

    builder
        .build()
        .map_err(|e| BinanceNetError::Transport(format!("build http client failed: {e}")))
}

impl EndpointPool {
    pub fn new(
        endpoints: Vec<String>,
        proxy_mode: ProxyMode,
        timeout: Duration,
    ) -> Result<Self, BinanceNetError> {
        if endpoints.is_empty() {
            return Err(BinanceNetError::InvalidPayload(
                "endpoint list must not be empty".into(),
            ));
        }

        let (primary_client, fallback_proxy_client) = match &proxy_mode {
            ProxyMode::DirectFirstAuto => {
                let direct = build_client(timeout, &proxy_mode, true)?;
                let sys_fallback = build_client(timeout, &ProxyMode::SystemProxy, false).ok();
                (direct, sys_fallback)
            }
            ProxyMode::SystemProxy | ProxyMode::CustomProxy { .. } => {
                let client = build_client(timeout, &proxy_mode, false)?;
                (client, None)
            }
        };

        let initial_state = endpoints
            .into_iter()
            .map(|url| EndpointHealth {
                base_url: url.trim_end_matches('/').to_string(),
                latency_ms: None,
                healthy: true,
                last_error: None,
            })
            .collect();

        Ok(Self {
            primary_client,
            fallback_proxy_client,
            state: RwLock::new(initial_state),
        })
    }

    async fn fetch_checked(
        client: &reqwest::Client,
        base_url: &str,
        path_and_query: &str,
    ) -> Result<(serde_json::Value, u64), BinanceNetError> {
        let sep = if path_and_query.starts_with('/') { "" } else { "/" };
        let url = format!("{}{}{}", base_url.trim_end_matches('/'), sep, path_and_query);
        let started = Instant::now();

        let resp = client
            .get(&url)
            .send()
            .await
            .map_err(|e| BinanceNetError::Transport(e.to_string()))?;

        let status = resp.status();
        let code_u16 = status.as_u16();
        if code_u16 == 429 || code_u16 == 418 {
            return Err(BinanceNetError::RateLimited(format!("HTTP {code_u16}")));
        }
        if code_u16 == 403 || code_u16 == 451 {
            return Err(BinanceNetError::RegionBlocked(code_u16));
        }
        if !status.is_success() {
            return Err(BinanceNetError::Transport(format!("HTTP {code_u16}")));
        }

        let text = resp
            .text()
            .await
            .map_err(|e| BinanceNetError::Transport(e.to_string()))?;
        let json: serde_json::Value = serde_json::from_str(&text)
            .map_err(|e| BinanceNetError::InvalidPayload(format!("invalid JSON: {e}")))?;

        if json.get("code").and_then(|v| v.as_str()) == Some("11012005") {
            let msg = json
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("system busy");
            return Err(BinanceNetError::BusinessBusy(format!("11012005: {msg}")));
        }

        let latency_ms = started.elapsed().as_millis() as u64;
        Ok((json, latency_ms))
    }

    pub async fn probe_all(&self, health_path: &str) -> Vec<EndpointHealth> {
        let urls: Vec<String> = {
            let guard = self.state.read().await;
            guard.iter().map(|e| e.base_url.clone()).collect()
        };

        let futures = urls.into_iter().map(|base_url| {
            let client = self.primary_client.clone();
            let fallback = self.fallback_proxy_client.clone();
            let path = health_path.to_string();
            async move {
                match Self::fetch_checked(&client, &base_url, &path).await {
                    Ok((_, latency_ms)) => EndpointHealth {
                        base_url,
                        latency_ms: Some(latency_ms),
                        healthy: true,
                        last_error: None,
                    },
                    Err(primary_err) => {
                        if let Some(sys_client) = fallback {
                            if !base_url.starts_with("http://127.0.0.1") {
                                if let Ok((_, latency_ms)) =
                                    Self::fetch_checked(&sys_client, &base_url, &path).await
                                {
                                    return EndpointHealth {
                                        base_url,
                                        latency_ms: Some(latency_ms),
                                        healthy: true,
                                        last_error: None,
                                    };
                                }
                            }
                        }
                        EndpointHealth {
                            base_url,
                            latency_ms: None,
                            healthy: false,
                            last_error: Some(primary_err.to_string()),
                        }
                    }
                }
            }
        });

        let mut results = join_all(futures).await;
        results.sort_by(|a, b| match (a.healthy, b.healthy) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            (true, true) => a
                .latency_ms
                .unwrap_or(u64::MAX)
                .cmp(&b.latency_ms.unwrap_or(u64::MAX)),
            (false, false) => std::cmp::Ordering::Equal,
        });

        let mut guard = self.state.write().await;
        *guard = results.clone();
        results
    }

    pub async fn get_json(&self, path_and_query: &str) -> Result<serde_json::Value, BinanceNetError> {
        let urls: Vec<String> = {
            let guard = self.state.read().await;
            guard.iter().map(|e| e.base_url.clone()).collect()
        };

        let mut errors = Vec::new();

        for base_url in &urls {
            match Self::fetch_checked(&self.primary_client, base_url, path_and_query).await {
                Ok((json, latency_ms)) => {
                    self.record_outcome(base_url, Some(latency_ms), true, None)
                        .await;
                    return Ok(json);
                }
                Err(err) => {
                    let msg = err.to_string();
                    self.record_outcome(base_url, None, false, Some(msg.clone()))
                        .await;
                    errors.push(format!("{base_url} -> {msg}"));
                }
            }
        }

        if let Some(sys_client) = &self.fallback_proxy_client {
            for base_url in &urls {
                if base_url.starts_with("http://127.0.0.1") {
                    continue;
                }
                if let Ok((json, latency_ms)) =
                    Self::fetch_checked(sys_client, base_url, path_and_query).await
                {
                    self.record_outcome(base_url, Some(latency_ms), true, None)
                        .await;
                    return Ok(json);
                }
            }
        }

        Err(BinanceNetError::AllEndpointsFailed(errors.join("; ")))
    }

    async fn record_outcome(
        &self,
        base_url: &str,
        latency_ms: Option<u64>,
        healthy: bool,
        last_error: Option<String>,
    ) {
        let mut guard = self.state.write().await;
        if let Some(entry) = guard.iter_mut().find(|e| e.base_url == base_url) {
            entry.latency_ms = latency_ms;
            entry.healthy = healthy;
            entry.last_error = last_error;
        }
    }

    pub async fn snapshot_health(&self) -> Vec<EndpointHealth> {
        self.state.read().await.clone()
    }
}

use crate::{ensure_rustls_provider, BinanceNetError};
use bcm_core::{EndpointHealth, ProxyMode};
use futures_util::future::join_all;
use reqwest::header::{HeaderMap, HeaderValue};
use std::collections::HashMap;
use std::time::{Duration, Instant};
use tokio::sync::RwLock;

pub const DEFAULT_FAPI_ENDPOINTS: &[&str] = &[
    "https://fapi.binance.com",
    "https://www.binance.com",
    "https://www.binance.info",
];

pub const DEFAULT_BAPI_ENDPOINTS: &[&str] = &[
    "https://www.binance.com",
    "https://www.binance.info",
];

enum ClientPassFailure {
    Auth(BinanceNetError),
    Endpoints {
        errors: Vec<String>,
        any_non_transport: bool,
        any_throttle: bool,
    },
}

struct RequestSpec<'a> {
    path_and_query: &'a str,
    post_body: Option<&'a serde_json::Value>,
    extra_headers: Option<&'a [(&'a str, &'a str)]>,
}

struct ClientTarget<'a> {
    client: &'a reqwest::Client,
    via_proxy: bool,
    skip_loopback: bool,
    record_failures: bool,
    abort_if_proxy_preferred: bool,
}

const THROTTLE_RETRY_BACKOFF_MS: &[u64] = &[750, 1600, 3200];
const PROBE_REQUEST_TIMEOUT: Duration = Duration::from_secs(4);
const DEFAULT_IP_BAN_COOLDOWN_SECS: u64 = 60;
const MIN_IP_BAN_COOLDOWN_SECS: u64 = 5;
const MAX_IP_BAN_COOLDOWN_SECS: u64 = 300;

#[derive(Debug)]
pub struct EndpointPool {
    primary_client: reqwest::Client,
    primary_uses_proxy: bool,
    fallback_proxy_client: Option<reqwest::Client>,
    prefer_proxy_tx: tokio::sync::watch::Sender<bool>,
    request_timeout: Duration,
    #[cfg(test)]
    skip_loopback_fallback: bool,
    state: RwLock<Vec<EndpointHealth>>,
    cooldowns: RwLock<HashMap<(String, bool), Instant>>,
    rate_limit_until: RwLock<Option<Instant>>,
}

fn default_headers() -> HeaderMap {
    let mut headers = HeaderMap::new();
    headers.insert("clienttype", HeaderValue::from_static("web"));
    headers.insert("Accept", HeaderValue::from_static("application/json"));
    headers
}

fn validate_custom_proxy_url(raw: &str) -> Result<String, BinanceNetError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(BinanceNetError::Transport(
            "自定义代理地址不能为空，请填写 http://、https:// 或 socks5:// 开头的代理地址".into(),
        ));
    }
    let has_scheme = trimmed.starts_with("http://")
        || trimmed.starts_with("https://")
        || trimmed.starts_with("socks5://")
        || trimmed.starts_with("socks5h://");
    if !has_scheme {
        return Err(BinanceNetError::Transport(
            "自定义代理地址必须以 http://、https:// 或 socks5:// 开头".into(),
        ));
    }
    Ok(trimmed.to_string())
}

fn parse_custom_proxy(raw: &str) -> Result<reqwest::Proxy, BinanceNetError> {
    let valid = validate_custom_proxy_url(raw)?;
    reqwest::Proxy::all(&valid).map_err(|e| {
        BinanceNetError::Transport(format!("自定义代理地址格式无效（{e}），请核对端口与协议格式"))
    })
}

fn summarize_reqwest_error(e: reqwest::Error) -> String {
    if e.is_timeout() {
        "连接超时，请检查本机网络或开启代理".to_string()
    } else if e.is_connect() {
        "无法建立网络连接，可能被防火墙拦截或代理未启动".to_string()
    } else if e.is_decode() || e.is_body() {
        "响应数据读取中断，请稍后重试".to_string()
    } else if e.is_request() {
        "网络请求发送失败，请检查代理配置".to_string()
    } else {
        e.without_url().to_string()
    }
}

/// Validates proxy configuration without allocating full TLS/HTTP client pools.
pub fn validate_proxy_mode(mode: &ProxyMode) -> Result<(), BinanceNetError> {
    match mode {
        ProxyMode::DirectFirstAuto | ProxyMode::SystemProxy => Ok(()),
        ProxyMode::CustomProxy { url } => {
            let _ = parse_custom_proxy(url)?;
            Ok(())
        }
    }
}

fn build_client(
    timeout: Duration,
    mode: &ProxyMode,
    force_no_proxy: bool,
) -> Result<reqwest::Client, BinanceNetError> {
    ensure_rustls_provider();
    let connect_timeout = timeout.min(Duration::from_secs(3));
    let mut builder = reqwest::Client::builder()
        .timeout(timeout)
        .connect_timeout(connect_timeout)
        .http2_adaptive_window(true)
        .default_headers(default_headers())
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) BinanceCopyMonitor/2.0");

    if force_no_proxy {
        builder = builder.no_proxy();
    } else if let ProxyMode::CustomProxy { url } = mode {
        builder = builder.proxy(parse_custom_proxy(url)?);
    }

    builder
        .build()
        .map_err(|e| BinanceNetError::Transport(format!("初始化网络客户端失败（{e}），请检查代理配置")))
}

fn sort_health_entries(entries: &mut [EndpointHealth]) {
    entries.sort_by(|a, b| match (a.healthy, b.healthy) {
        (true, false) => std::cmp::Ordering::Less,
        (false, true) => std::cmp::Ordering::Greater,
        (true, true) => a
            .latency_ms
            .unwrap_or(u64::MAX)
            .cmp(&b.latency_ms.unwrap_or(u64::MAX)),
        (false, false) => std::cmp::Ordering::Equal,
    });
}

impl EndpointPool {
    pub fn new(
        endpoints: Vec<String>,
        proxy_mode: ProxyMode,
        timeout: Duration,
    ) -> Result<Self, BinanceNetError> {
        if endpoints.is_empty() {
            return Err(BinanceNetError::InvalidPayload(
                "节点域名列表不能为空".into(),
            ));
        }

        let (primary_client, primary_uses_proxy, fallback_proxy_client) = match &proxy_mode {
            ProxyMode::DirectFirstAuto => {
                let direct = build_client(timeout, &proxy_mode, true)?;
                let sys_fallback = build_client(timeout, &ProxyMode::SystemProxy, false).ok();
                (direct, false, sys_fallback)
            }
            ProxyMode::SystemProxy | ProxyMode::CustomProxy { .. } => {
                let client = build_client(timeout, &proxy_mode, false)?;
                (client, true, None)
            }
        };

        let initial_state = endpoints
            .into_iter()
            .map(|url| EndpointHealth {
                base_url: url.trim_end_matches('/').to_string(),
                latency_ms: None,
                healthy: true,
                via_proxy: primary_uses_proxy,
                last_error: None,
            })
            .collect();

        let (prefer_proxy_tx, _) = tokio::sync::watch::channel(false);
        Ok(Self {
            primary_client,
            primary_uses_proxy,
            fallback_proxy_client,
            prefer_proxy_tx,
            request_timeout: timeout,
            #[cfg(test)]
            skip_loopback_fallback: true,
            state: RwLock::new(initial_state),
            cooldowns: RwLock::new(HashMap::new()),
            rate_limit_until: RwLock::new(None),
        })
    }

    #[cfg(test)]
    pub(crate) fn new_with_fallback_proxy_for_test(
        endpoints: Vec<String>,
        fallback_proxy_url: &str,
        prefer_fallback: bool,
        timeout: Duration,
    ) -> Result<Self, BinanceNetError> {
        let primary_client = build_client(timeout, &ProxyMode::DirectFirstAuto, true)?;
        let fallback_client = build_client(
            timeout,
            &ProxyMode::CustomProxy {
                url: fallback_proxy_url.to_string(),
            },
            false,
        )?;
        let initial_state = endpoints
            .into_iter()
            .map(|url| EndpointHealth {
                base_url: url.trim_end_matches('/').to_string(),
                latency_ms: None,
                healthy: true,
                via_proxy: false,
                last_error: None,
            })
            .collect();
        let (prefer_proxy_tx, _) = tokio::sync::watch::channel(prefer_fallback);
        Ok(Self {
            primary_client,
            primary_uses_proxy: false,
            fallback_proxy_client: Some(fallback_client),
            prefer_proxy_tx,
            request_timeout: timeout,
            #[cfg(test)]
            skip_loopback_fallback: true,
            state: RwLock::new(initial_state),
            cooldowns: RwLock::new(HashMap::new()),
            rate_limit_until: RwLock::new(None),
        })
    }

    #[cfg(test)]
    pub(crate) fn allow_loopback_fallback_for_test(&mut self) {
        self.skip_loopback_fallback = false;
    }

    fn parse_retry_after_secs(headers: &HeaderMap) -> u64 {
        headers
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
            .map(|secs| secs.clamp(MIN_IP_BAN_COOLDOWN_SECS, MAX_IP_BAN_COOLDOWN_SECS))
            .unwrap_or(DEFAULT_IP_BAN_COOLDOWN_SECS)
    }

    fn prefer_fallback_proxy(&self) -> bool {
        *self.prefer_proxy_tx.borrow()
    }

    fn set_prefer_fallback_proxy(&self, val: bool) {
        let _ = self.prefer_proxy_tx.send_replace(val);
    }

    async fn wait_for_proxy_preferred(&self) {
        let mut rx = self.prefer_proxy_tx.subscribe();
        let _ = rx.wait_for(|&preferred| preferred).await;
    }

    #[cfg(test)]
    pub(crate) fn prefers_fallback_proxy(&self) -> bool {
        self.prefer_fallback_proxy()
    }

    #[cfg(test)]
    pub(crate) fn set_prefer_fallback_proxy_for_test(&self, val: bool) {
        self.set_prefer_fallback_proxy(val);
    }

    async fn fetch_checked_with_timeout(
        client: &reqwest::Client,
        base_url: &str,
        path_and_query: &str,
        post_body: Option<&serde_json::Value>,
        request_timeout: Option<Duration>,
    ) -> Result<(serde_json::Value, u64), BinanceNetError> {
        Self::fetch_checked_inner(client, base_url, path_and_query, post_body, None, request_timeout)
            .await
    }

    async fn fetch_checked_with_headers(
        client: &reqwest::Client,
        base_url: &str,
        path_and_query: &str,
        post_body: Option<&serde_json::Value>,
        extra_headers: Option<&[(&str, &str)]>,
    ) -> Result<(serde_json::Value, u64), BinanceNetError> {
        Self::fetch_checked_inner(client, base_url, path_and_query, post_body, extra_headers, None)
            .await
    }

    async fn fetch_checked_inner(
        client: &reqwest::Client,
        base_url: &str,
        path_and_query: &str,
        post_body: Option<&serde_json::Value>,
        extra_headers: Option<&[(&str, &str)]>,
        request_timeout: Option<Duration>,
    ) -> Result<(serde_json::Value, u64), BinanceNetError> {
        let sep = if path_and_query.starts_with('/') { "" } else { "/" };
        let url = format!("{}{}{}", base_url.trim_end_matches('/'), sep, path_and_query);
        let started = Instant::now();

        let mut req = match post_body {
            Some(body) => client.post(&url).json(body),
            None => client.get(&url),
        };
        if let Some(t) = request_timeout {
            req = req.timeout(t);
        }
        if let Some(headers) = extra_headers {
            for (k, v) in headers {
                req = req.header(*k, *v);
            }
        }

        let resp = req
            .send()
            .await
            .map_err(|e| BinanceNetError::Transport(summarize_reqwest_error(e)))?;

        let status = resp.status();
        let code_u16 = status.as_u16();
        if code_u16 == 418 {
            let cooldown_secs = Self::parse_retry_after_secs(resp.headers());
            return Err(BinanceNetError::IpBanned(format!(
                "HTTP 418（冷却 {cooldown_secs} 秒）"
            )));
        }
        if code_u16 == 429 {
            return Err(BinanceNetError::RateLimited(format!("HTTP {code_u16}")));
        }
        if code_u16 == 451 {
            return Err(BinanceNetError::RegionBlocked(code_u16));
        }
        if code_u16 == 400 || code_u16 == 401 || code_u16 == 403 {
            let text = resp.text().await.unwrap_or_default();
            if let Ok(err_json) = serde_json::from_str::<serde_json::Value>(&text) {
                if let Some(api_code) = err_json.get("code").and_then(|v| v.as_i64()) {
                    let msg = err_json
                        .get("msg")
                        .and_then(|v| v.as_str())
                        .unwrap_or("接口返回异常");
                    if matches!(api_code, -2014 | -2015 | -1022 | -1021 | -1002)
                        || code_u16 == 401
                    {
                        return Err(BinanceNetError::AuthOrPermission(format!(
                            "错误码 {api_code}: {msg}"
                        )));
                    }
                    return Err(BinanceNetError::InvalidPayload(format!(
                        "HTTP {code_u16}（错误码 {api_code}）：{msg}"
                    )));
                }
            }
            if code_u16 == 401 {
                return Err(BinanceNetError::AuthOrPermission("HTTP 401 未授权".into()));
            }
            if code_u16 == 403 {
                return Err(BinanceNetError::RegionBlocked(code_u16));
            }
            return Err(BinanceNetError::Transport(format!("HTTP {code_u16} 响应异常")));
        }
        if !status.is_success() {
            return Err(BinanceNetError::Transport(format!("HTTP {code_u16} 响应异常")));
        }

        let text = resp
            .text()
            .await
            .map_err(|e| BinanceNetError::Transport(summarize_reqwest_error(e)))?;
        let json: serde_json::Value = serde_json::from_str(&text)
            .map_err(|e| BinanceNetError::InvalidPayload(format!("响应格式不是合法 JSON：{e}")))?;

        if let Some(code) = json.get("code").and_then(|v| v.as_str()) {
            let msg = json
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("系统繁忙");
            if code == "11012005" {
                return Err(BinanceNetError::BusinessBusy(format!("11012005: {msg}")));
            }
            if code == "90801003" {
                return Err(BinanceNetError::RateLimited(format!("90801003: {msg}")));
            }
        }

        let latency_ms = started.elapsed().as_millis() as u64;
        Ok((json, latency_ms))
    }

    async fn active_cooldown_until(&self, base_url: &str, via_proxy: bool) -> Option<Instant> {
        let now = Instant::now();
        let guard = self.cooldowns.read().await;
        guard
            .get(&(base_url.to_string(), via_proxy))
            .copied()
            .filter(|until| *until > now)
    }

    async fn set_cooldown_from_error(&self, base_url: &str, via_proxy: bool, err: &BinanceNetError) {
        if let BinanceNetError::IpBanned(msg) = err {
            let secs = msg
                .split("冷却 ")
                .nth(1)
                .and_then(|s| s.split(|c: char| !c.is_ascii_digit()).next())
                .or_else(|| {
                    msg.split("cooldown ")
                        .nth(1)
                        .and_then(|s| s.strip_suffix('s').or_else(|| s.split('s').next()))
                })
                .and_then(|s| s.trim().parse::<u64>().ok())
                .unwrap_or(DEFAULT_IP_BAN_COOLDOWN_SECS);
            let mut guard = self.cooldowns.write().await;
            guard.insert(
                (base_url.to_string(), via_proxy),
                Instant::now() + Duration::from_secs(secs),
            );
        }
    }

    async fn clear_cooldown(&self, base_url: &str, via_proxy: bool) {
        let mut guard = self.cooldowns.write().await;
        guard.remove(&(base_url.to_string(), via_proxy));
    }

    async fn wait_rate_limit_gate(&self) {
        let until = { *self.rate_limit_until.read().await };
        if let Some(deadline) = until {
            let now = Instant::now();
            if deadline > now {
                tokio::time::sleep(deadline.saturating_duration_since(now)).await;
            }
        }
    }

    async fn set_rate_limit_gate(&self, duration: Duration) {
        let candidate = Instant::now() + duration;
        let mut guard = self.rate_limit_until.write().await;
        match *guard {
            Some(existing) if existing >= candidate => {}
            _ => *guard = Some(candidate),
        }
    }

    pub async fn probe_all(&self, health_path: &str) -> Vec<EndpointHealth> {
        let urls: Vec<String> = {
            let guard = self.state.read().await;
            guard.iter().map(|e| e.base_url.clone()).collect()
        };

        let primary_proxy = self.primary_uses_proxy;
        let probe_timeout = self.request_timeout.min(PROBE_REQUEST_TIMEOUT);
        #[cfg(test)]
        let skip_loopback = self.skip_loopback_fallback;
        #[cfg(not(test))]
        let skip_loopback = true;
        let futures = urls.into_iter().map(|base_url| {
            let client = self.primary_client.clone();
            let fallback = self
                .fallback_proxy_client
                .clone()
                .filter(|_| !skip_loopback || !base_url.starts_with("http://127.0.0.1"));
            let path = health_path.to_string();
            async move {
                let primary_fut = Self::fetch_checked_with_timeout(
                    &client,
                    &base_url,
                    &path,
                    None,
                    Some(probe_timeout),
                );
                let (primary_res, fallback_res) = match fallback {
                    Some(sys_client) => {
                        let fallback_fut = Self::fetch_checked_with_timeout(
                            &sys_client,
                            &base_url,
                            &path,
                            None,
                            Some(probe_timeout),
                        );
                        let (p, f) = tokio::join!(primary_fut, fallback_fut);
                        (p, Some(f))
                    }
                    None => (primary_fut.await, None),
                };

                let mut cooldown_updates = Vec::new();
                let health = match primary_res {
                    Ok((_, latency_ms)) => {
                        cooldown_updates.push((primary_proxy, None));
                        if let Some(fb) = fallback_res {
                            cooldown_updates.push((true, fb.err()));
                        }
                        EndpointHealth {
                            base_url,
                            latency_ms: Some(latency_ms),
                            healthy: true,
                            via_proxy: primary_proxy,
                            last_error: None,
                        }
                    }
                    Err(primary_err) => {
                        cooldown_updates.push((primary_proxy, Some(primary_err.clone())));
                        match fallback_res {
                            Some(Ok((_, latency_ms))) => {
                                cooldown_updates.push((true, None));
                                EndpointHealth {
                                    base_url,
                                    latency_ms: Some(latency_ms),
                                    healthy: true,
                                    via_proxy: true,
                                    last_error: None,
                                }
                            }
                            Some(Err(fb_err)) => {
                                cooldown_updates.push((true, Some(fb_err.clone())));
                                let msg = if matches!(primary_err, BinanceNetError::Transport(_))
                                    && !matches!(fb_err, BinanceNetError::Transport(_))
                                {
                                    fb_err.to_string()
                                } else {
                                    primary_err.to_string()
                                };
                                EndpointHealth {
                                    base_url,
                                    latency_ms: None,
                                    healthy: false,
                                    via_proxy: primary_proxy,
                                    last_error: Some(msg),
                                }
                            }
                            None => EndpointHealth {
                                base_url,
                                latency_ms: None,
                                healthy: false,
                                via_proxy: primary_proxy,
                                last_error: Some(primary_err.to_string()),
                            },
                        }
                    }
                };
                (health, cooldown_updates)
            }
        });

        let probed = join_all(futures).await;
        let mut results = Vec::with_capacity(probed.len());
        for (health, cooldown_updates) in probed {
            for (via_proxy, err_opt) in cooldown_updates {
                match err_opt {
                    None => self.clear_cooldown(&health.base_url, via_proxy).await,
                    Some(err) => {
                        self.set_cooldown_from_error(&health.base_url, via_proxy, &err)
                            .await;
                    }
                }
            }
            results.push(health);
        }
        sort_health_entries(&mut results);

        let any_direct_healthy = results.iter().any(|r| r.healthy && !r.via_proxy);
        let any_proxy_healthy = results.iter().any(|r| r.healthy && r.via_proxy);
        self.set_prefer_fallback_proxy(
            !self.primary_uses_proxy && !any_direct_healthy && any_proxy_healthy,
        );

        let mut guard = self.state.write().await;
        *guard = results.clone();
        results
    }

    pub async fn get_json(&self, path_and_query: &str) -> Result<serde_json::Value, BinanceNetError> {
        self.request_json_with_headers(path_and_query, None, None)
            .await
    }

    pub async fn get_json_with_headers(
        &self,
        path_and_query: &str,
        extra_headers: &[(&str, &str)],
    ) -> Result<serde_json::Value, BinanceNetError> {
        self.request_json_with_headers(path_and_query, None, Some(extra_headers))
            .await
    }

    pub async fn post_json(
        &self,
        path_and_query: &str,
        body: &serde_json::Value,
    ) -> Result<serde_json::Value, BinanceNetError> {
        self.request_json_with_headers(path_and_query, Some(body), None)
            .await
    }

    async fn try_client_pass(
        &self,
        target: &ClientTarget<'_>,
        urls: &[String],
        req: &RequestSpec<'_>,
    ) -> Result<serde_json::Value, ClientPassFailure> {
        let mut errors = Vec::new();
        let mut any_non_transport = false;
        let mut any_throttle = false;

        for base_url in urls {
            if target.abort_if_proxy_preferred && self.prefer_fallback_proxy() {
                break;
            }
            if target.skip_loopback && base_url.starts_with("http://127.0.0.1") {
                continue;
            }
            if let Some(until) = self.active_cooldown_until(base_url, target.via_proxy).await {
                let rem_secs = until
                    .saturating_duration_since(Instant::now())
                    .as_secs()
                    .max(1);
                any_non_transport = true;
                errors.push(format!(
                    "{base_url} -> 当前出口 IP 冷却中（HTTP 418，剩余 {rem_secs} 秒）"
                ));
                continue;
            }
            let fetch_res = if target.abort_if_proxy_preferred {
                tokio::select! {
                    _ = async {
                        self.wait_for_proxy_preferred().await;
                        // Allow an already-responding socket (e.g. concurrent 90801003/451) a brief
                        // window to flush its status before cancelling a stalled direct request.
                        tokio::time::sleep(Duration::from_millis(25)).await;
                    } => {
                        errors.push(format!("{base_url} -> 直连通道响应过慢，已切换至代理通道"));
                        break;
                    }
                    res = Self::fetch_checked_with_headers(
                        target.client,
                        base_url,
                        req.path_and_query,
                        req.post_body,
                        req.extra_headers,
                    ) => res,
                }
            } else {
                Self::fetch_checked_with_headers(
                    target.client,
                    base_url,
                    req.path_and_query,
                    req.post_body,
                    req.extra_headers,
                )
                .await
            };
            match fetch_res {
                Ok((json, latency_ms)) => {
                    self.clear_cooldown(base_url, target.via_proxy).await;
                    self.record_outcome(base_url, Some(latency_ms), true, target.via_proxy, None)
                        .await;
                    return Ok(json);
                }
                Err(e @ BinanceNetError::AuthOrPermission(_)) => {
                    return Err(ClientPassFailure::Auth(e));
                }
                Err(err) => {
                    let msg = err.to_string();
                    if !matches!(err, BinanceNetError::Transport(_)) {
                        any_non_transport = true;
                    }
                    if matches!(err, BinanceNetError::RateLimited(_)) {
                        any_throttle = true;
                        self.set_rate_limit_gate(Duration::from_millis(600)).await;
                    } else if matches!(err, BinanceNetError::BusinessBusy(_)) {
                        any_throttle = true;
                    }
                    let is_rate_limited = matches!(err, BinanceNetError::RateLimited(_));
                    self.set_cooldown_from_error(base_url, target.via_proxy, &err)
                        .await;
                    if target.record_failures {
                        self.record_outcome(
                            base_url,
                            None,
                            false,
                            target.via_proxy,
                            Some(msg.clone()),
                        )
                        .await;
                    }
                    errors.push(format!("{base_url} -> {msg}"));
                    // 429 / 90801003 rate limits share the same exit IP bucket across .com/.info mirrors;
                    // stop immediately instead of hammering sibling mirrors in the same pass.
                    if is_rate_limited {
                        break;
                    }
                }
            }
        }

        Err(ClientPassFailure::Endpoints {
            errors,
            any_non_transport,
            any_throttle,
        })
    }

    async fn try_client_with_throttle_retries(
        &self,
        target: &ClientTarget<'_>,
        urls: &[String],
        req: &RequestSpec<'_>,
    ) -> Result<serde_json::Value, ClientPassFailure> {
        let mut attempt = 0usize;
        loop {
            if attempt == 0 {
                if target.abort_if_proxy_preferred {
                    tokio::select! {
                        biased;
                        _ = self.wait_for_proxy_preferred() => {
                            return Err(ClientPassFailure::Endpoints {
                                errors: vec!["直连通道响应过慢，已切换至代理通道".into()],
                                any_non_transport: false,
                                any_throttle: false,
                            });
                        }
                        _ = self.wait_rate_limit_gate() => {}
                    }
                } else {
                    self.wait_rate_limit_gate().await;
                }
            }
            match self.try_client_pass(target, urls, req).await {
                Ok(json) => return Ok(json),
                Err(ClientPassFailure::Auth(e)) => return Err(ClientPassFailure::Auth(e)),
                Err(ClientPassFailure::Endpoints {
                    errors,
                    any_non_transport,
                    any_throttle,
                }) => {
                    if any_throttle
                        && attempt < THROTTLE_RETRY_BACKOFF_MS.len()
                        && !(target.abort_if_proxy_preferred && self.prefer_fallback_proxy())
                    {
                        let delay_ms = THROTTLE_RETRY_BACKOFF_MS[attempt];
                        attempt += 1;
                        if target.abort_if_proxy_preferred {
                            let aborted = tokio::select! {
                                biased;
                                _ = self.wait_for_proxy_preferred() => true,
                                _ = tokio::time::sleep(Duration::from_millis(delay_ms)) => false,
                            };
                            if aborted {
                                return Err(ClientPassFailure::Endpoints {
                                    errors,
                                    any_non_transport,
                                    any_throttle,
                                });
                            }
                        } else {
                            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                        }
                        continue;
                    }
                    return Err(ClientPassFailure::Endpoints {
                        errors,
                        any_non_transport,
                        any_throttle,
                    });
                }
            }
        }
    }

    async fn request_json_with_headers(
        &self,
        path_and_query: &str,
        post_body: Option<&serde_json::Value>,
        extra_headers: Option<&[(&str, &str)]>,
    ) -> Result<serde_json::Value, BinanceNetError> {
        let urls: Vec<String> = {
            let guard = self.state.read().await;
            guard.iter().map(|e| e.base_url.clone()).collect()
        };
        let req = RequestSpec {
            path_and_query,
            post_body,
            extra_headers,
        };

        let mut tried_fallback_proxy = false;
        let mut preferred_proxy_transport_errors: Option<Vec<String>> = None;

        if self.prefer_fallback_proxy() {
            if let Some(sys_client) = &self.fallback_proxy_client {
                tried_fallback_proxy = true;
                let proxy_target = ClientTarget {
                    client: sys_client,
                    via_proxy: true,
                    skip_loopback: true,
                    record_failures: true,
                    abort_if_proxy_preferred: false,
                };
                match self
                    .try_client_with_throttle_retries(&proxy_target, &urls, &req)
                    .await
                {
                    Ok(json) => return Ok(json),
                    Err(ClientPassFailure::Auth(e)) => return Err(e),
                    Err(ClientPassFailure::Endpoints {
                        errors,
                        any_non_transport,
                        ..
                    }) => {
                        // Proxy reached the upstream server (e.g. HTTP 200 code 11012005 / 429 / 451);
                        // keep proxy preference and surface the real upstream error instead of masking it with direct GFW resets.
                        if any_non_transport {
                            return Err(BinanceNetError::AllEndpointsFailed(errors.join("; ")));
                        }
                        preferred_proxy_transport_errors = Some(errors);
                    }
                }
            }
        }

        let primary_target = ClientTarget {
            client: &self.primary_client,
            via_proxy: self.primary_uses_proxy,
            skip_loopback: false,
            record_failures: preferred_proxy_transport_errors.is_none(),
            abort_if_proxy_preferred: !tried_fallback_proxy
                && !self.primary_uses_proxy
                && self.fallback_proxy_client.is_some(),
        };
        let primary_errors = match self
            .try_client_with_throttle_retries(&primary_target, &urls, &req)
            .await
        {
            Ok(json) => {
                if preferred_proxy_transport_errors.is_some() {
                    self.set_prefer_fallback_proxy(false);
                }
                return Ok(json);
            }
            Err(ClientPassFailure::Auth(e)) => return Err(e),
            Err(ClientPassFailure::Endpoints { errors, .. }) => errors,
        };

        let mut fallback_transport_errors: Option<Vec<String>> = None;
        if !tried_fallback_proxy {
            if let Some(sys_client) = &self.fallback_proxy_client {
                let proxy_target = ClientTarget {
                    client: sys_client,
                    via_proxy: true,
                    skip_loopback: true,
                    record_failures: true,
                    abort_if_proxy_preferred: false,
                };
                match self
                    .try_client_with_throttle_retries(&proxy_target, &urls, &req)
                    .await
                {
                    Ok(json) => {
                        self.set_prefer_fallback_proxy(true);
                        return Ok(json);
                    }
                    Err(ClientPassFailure::Auth(e)) => return Err(e),
                    Err(ClientPassFailure::Endpoints {
                        errors: sys_errors,
                        any_non_transport,
                        ..
                    }) => {
                        if any_non_transport {
                            self.set_prefer_fallback_proxy(true);
                            return Err(BinanceNetError::AllEndpointsFailed(
                                sys_errors.join("; "),
                            ));
                        }
                        fallback_transport_errors = Some(sys_errors);
                    }
                }
            }
        }

        if let Some(proxy_errors) = preferred_proxy_transport_errors {
            return Err(BinanceNetError::AllEndpointsFailed(
                proxy_errors.join("; "),
            ));
        }

        let mut all_errors = primary_errors;
        if let Some(sys_errors) = fallback_transport_errors {
            all_errors.extend(sys_errors);
        }
        Err(BinanceNetError::AllEndpointsFailed(all_errors.join("; ")))
    }

    async fn record_outcome(
        &self,
        base_url: &str,
        latency_ms: Option<u64>,
        healthy: bool,
        via_proxy: bool,
        last_error: Option<String>,
    ) {
        let mut guard = self.state.write().await;
        if let Some(entry) = guard.iter_mut().find(|e| e.base_url == base_url) {
            entry.latency_ms = latency_ms;
            entry.healthy = healthy;
            entry.via_proxy = via_proxy;
            entry.last_error = last_error;
        }
        sort_health_entries(&mut guard);
    }

    pub async fn snapshot_health(&self) -> Vec<EndpointHealth> {
        self.state.read().await.clone()
    }
}

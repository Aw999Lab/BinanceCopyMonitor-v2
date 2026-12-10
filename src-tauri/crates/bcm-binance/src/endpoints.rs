use crate::{ensure_rustls_provider, BinanceNetError};
use bcm_core::{EndpointHealth, ProxyMode};
use futures_util::future::join_all;
use reqwest::header::{HeaderMap, HeaderValue};
use std::collections::HashMap;
#[cfg(test)]
use std::sync::Arc;
use std::sync::RwLock as StdRwLock;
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
    NonRetriable(BinanceNetError),
    Endpoints {
        errors: Vec<String>,
        any_non_transport: bool,
        any_throttle: bool,
        retry_after_hint: Option<Duration>,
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
const PROBE_REQUEST_TIMEOUT: Duration = Duration::from_millis(2500);
const DEFAULT_IP_BAN_COOLDOWN_SECS: u64 = 60;
const MIN_IP_BAN_COOLDOWN_SECS: u64 = 5;
const MAX_IP_BAN_COOLDOWN_SECS: u64 = 300;
const MIN_429_RETRY_AFTER_SECS: u64 = 1;
const MAX_429_GATE_SECS: u64 = 60;
const MAX_429_INLINE_RETRY_SECS: u64 = 10;

#[derive(Clone)]
pub(crate) enum SystemProxyDetector {
    Os,
    #[cfg(test)]
    StaticFallback(String),
    #[cfg(test)]
    Mock(Arc<dyn Fn() -> Option<String> + Send + Sync>),
}

impl std::fmt::Debug for SystemProxyDetector {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Os => f.write_str("Os"),
            #[cfg(test)]
            Self::StaticFallback(u) => f.debug_tuple("StaticFallback").field(u).finish(),
            #[cfg(test)]
            Self::Mock(_) => f.write_str("Mock(<fn>)"),
        }
    }
}

impl SystemProxyDetector {
    pub(crate) fn current_signature(&self) -> Option<String> {
        match self {
            Self::Os => current_system_proxy_signature(),
            #[cfg(test)]
            Self::StaticFallback(u) => Some(u.clone()),
            #[cfg(test)]
            Self::Mock(func) => func(),
        }
    }

    pub(crate) fn uses_explicit_proxy_url(&self) -> bool {
        match self {
            Self::Os => false,
            #[cfg(test)]
            Self::StaticFallback(_) | Self::Mock(_) => true,
        }
    }
}

#[derive(Debug, Clone)]
struct PoolClients {
    proxy_mode: ProxyMode,
    system_proxy_sig: Option<String>,
    primary_client: reqwest::Client,
    primary_uses_proxy: bool,
    fallback_proxy_client: Option<reqwest::Client>,
}

#[derive(Debug)]
pub struct EndpointPool {
    clients: StdRwLock<PoolClients>,
    system_proxy_detector: SystemProxyDetector,
    prefer_proxy_tx: tokio::sync::watch::Sender<bool>,
    request_timeout: Duration,
    last_proxy_check: std::sync::Mutex<Option<Instant>>,
    proxy_check_interval: Duration,
    #[cfg(test)]
    skip_loopback_fallback: bool,
    state: RwLock<Vec<EndpointHealth>>,
    cooldowns: StdRwLock<HashMap<(String, bool), Instant>>,
    // Separate direct (`false`) and proxy (`true`) rate-limit gates so direct 429 never stalls proxy fallback.
    rate_limit_until: StdRwLock<(Option<Instant>, Option<Instant>)>,
}

#[cfg(windows)]
pub(crate) fn read_windows_registry_proxy_server() -> Option<String> {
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
    let proxy_str = String::from_utf16_lossy(&buf[..nul_pos]).trim().to_string();
    (!proxy_str.is_empty()).then_some(proxy_str)
}

#[cfg(not(windows))]
pub(crate) fn read_windows_registry_proxy_server() -> Option<String> {
    None
}

/// Returns a canonical signature of the active OS/env system proxy, or `None` when no
/// system proxy is enabled. Changes whenever the user turns Clash/v2rayN on/off or swaps ports.
pub fn current_system_proxy_signature() -> Option<String> {
    let mut parts = Vec::new();
    for key in [
        "HTTPS_PROXY",
        "https_proxy",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
    ] {
        if let Ok(val) = std::env::var(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                parts.push(format!("{key}={trimmed}"));
            }
        }
    }
    if let Some(reg) = read_windows_registry_proxy_server() {
        parts.push(format!("winreg={reg}"));
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("|"))
    }
}

fn extract_symbol_from_path(path_and_query: &str) -> Option<String> {
    let query = path_and_query.split_once('?')?.1;
    for pair in query.split('&') {
        let Some((k, v)) = pair.split_once('=') else {
            continue;
        };
        if k.eq_ignore_ascii_case("symbol") {
            let trimmed = v.trim().to_ascii_uppercase();
            if !trimmed.is_empty()
                && trimmed
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_')
            {
                return Some(trimmed);
            }
        }
    }
    None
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
    if bcm_core::url_has_redacted_userinfo(trimmed) {
        return Err(BinanceNetError::Transport(
            "自定义代理凭据已脱敏，如需修改代理地址请重新填写完整的用户名与密码".into(),
        ));
    }
    let parsed = url::Url::parse(trimmed).map_err(|_| {
        BinanceNetError::Transport(
            "自定义代理地址格式无效，请核对协议、主机与端口格式".into(),
        )
    })?;
    bcm_core::validate_proxy_url_security(
        parsed.scheme(),
        parsed.host_str(),
        !parsed.username().is_empty() || parsed.password().is_some(),
    )
    .map_err(BinanceNetError::Transport)?;
    Ok(trimmed.to_string())
}

pub(crate) fn parse_custom_proxy(raw: &str) -> Result<reqwest::Proxy, BinanceNetError> {
    let valid = validate_custom_proxy_url(raw)?;
    reqwest::Proxy::all(&valid).map_err(|e| {
        let sanitized = bcm_core::redact_url_userinfo(&e.to_string());
        BinanceNetError::Transport(format!(
            "自定义代理地址格式无效（{sanitized}），请核对端口与协议格式"
        ))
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
        .map_err(|e| {
            let sanitized = bcm_core::redact_url_userinfo(&e.to_string());
            BinanceNetError::Transport(format!(
                "初始化网络客户端失败（{sanitized}），请检查代理配置"
            ))
        })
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

fn build_system_proxy_client(
    timeout: Duration,
    sys_sig: Option<&str>,
    detector: &SystemProxyDetector,
) -> Result<reqwest::Client, BinanceNetError> {
    if detector.uses_explicit_proxy_url() {
        return match sys_sig {
            Some(url) => build_client(
                timeout,
                &ProxyMode::CustomProxy {
                    url: url.to_string(),
                },
                false,
            ),
            None => build_client(timeout, &ProxyMode::DirectFirstAuto, true),
        };
    }
    build_client(timeout, &ProxyMode::SystemProxy, sys_sig.is_none())
}

fn build_pool_clients(
    proxy_mode: &ProxyMode,
    sys_sig: Option<String>,
    detector: &SystemProxyDetector,
    timeout: Duration,
) -> Result<PoolClients, BinanceNetError> {
    let (primary_client, primary_uses_proxy, fallback_proxy_client) = match proxy_mode {
        ProxyMode::DirectFirstAuto => {
            let direct = build_client(timeout, proxy_mode, true)?;
            let sys_fallback = match sys_sig.as_deref() {
                Some(_) => build_system_proxy_client(timeout, sys_sig.as_deref(), detector).ok(),
                None => None,
            };
            (direct, false, sys_fallback)
        }
        ProxyMode::SystemProxy => {
            let client = build_system_proxy_client(timeout, sys_sig.as_deref(), detector)?;
            (client, sys_sig.is_some(), None)
        }
        ProxyMode::CustomProxy { .. } => {
            let client = build_client(timeout, proxy_mode, false)?;
            (client, true, None)
        }
    };
    Ok(PoolClients {
        proxy_mode: proxy_mode.clone(),
        system_proxy_sig: sys_sig,
        primary_client,
        primary_uses_proxy,
        fallback_proxy_client,
    })
}

impl EndpointPool {
    pub fn new(
        endpoints: Vec<String>,
        proxy_mode: ProxyMode,
        timeout: Duration,
    ) -> Result<Self, BinanceNetError> {
        Self::new_with_detector(endpoints, proxy_mode, timeout, SystemProxyDetector::Os)
    }

    fn new_with_detector(
        endpoints: Vec<String>,
        proxy_mode: ProxyMode,
        timeout: Duration,
        detector: SystemProxyDetector,
    ) -> Result<Self, BinanceNetError> {
        if endpoints.is_empty() {
            return Err(BinanceNetError::InvalidPayload(
                "节点域名列表不能为空".into(),
            ));
        }

        let sys_sig = detector.current_signature();
        let clients = build_pool_clients(&proxy_mode, sys_sig, &detector, timeout)?;
        let initial_via_proxy = clients.primary_uses_proxy;

        let initial_state = endpoints
            .into_iter()
            .map(|url| EndpointHealth {
                base_url: url.trim_end_matches('/').to_string(),
                latency_ms: None,
                healthy: true,
                via_proxy: initial_via_proxy,
                last_error: None,
            })
            .collect();

        let proxy_check_interval = match &detector {
            SystemProxyDetector::Os => Duration::from_secs(3),
            #[cfg(test)]
            SystemProxyDetector::StaticFallback(_) | SystemProxyDetector::Mock(_) => Duration::ZERO,
        };
        let (prefer_proxy_tx, _) = tokio::sync::watch::channel(false);
        Ok(Self {
            clients: StdRwLock::new(clients),
            system_proxy_detector: detector,
            prefer_proxy_tx,
            request_timeout: timeout,
            last_proxy_check: std::sync::Mutex::new(Some(Instant::now())),
            proxy_check_interval,
            #[cfg(test)]
            skip_loopback_fallback: true,
            state: RwLock::new(initial_state),
            cooldowns: StdRwLock::new(HashMap::new()),
            rate_limit_until: StdRwLock::new((None, None)),
        })
    }

    #[cfg(test)]
    pub(crate) fn new_with_proxy_detector_for_test(
        endpoints: Vec<String>,
        proxy_mode: ProxyMode,
        timeout: Duration,
        detector_fn: Arc<dyn Fn() -> Option<String> + Send + Sync>,
    ) -> Result<Self, BinanceNetError> {
        Self::new_with_detector(
            endpoints,
            proxy_mode,
            timeout,
            SystemProxyDetector::Mock(detector_fn),
        )
    }

    #[cfg(test)]
    pub(crate) fn new_with_fallback_proxy_for_test(
        endpoints: Vec<String>,
        fallback_proxy_url: &str,
        prefer_fallback: bool,
        timeout: Duration,
    ) -> Result<Self, BinanceNetError> {
        let pool = Self::new_with_detector(
            endpoints,
            ProxyMode::DirectFirstAuto,
            timeout,
            SystemProxyDetector::StaticFallback(fallback_proxy_url.to_string()),
        )?;
        pool.set_prefer_fallback_proxy(prefer_fallback);
        Ok(pool)
    }

    #[cfg(test)]
    pub(crate) fn allow_loopback_fallback_for_test(&mut self) {
        self.skip_loopback_fallback = false;
    }

    fn snapshot_clients(&self) -> (reqwest::Client, bool, Option<reqwest::Client>) {
        let guard = self.clients.read().unwrap_or_else(|p| p.into_inner());
        (
            guard.primary_client.clone(),
            guard.primary_uses_proxy,
            guard.fallback_proxy_client.clone(),
        )
    }

    /// Rebuilds system-proxy-backed `reqwest::Client` instances when the OS/env proxy changes at
    /// runtime (e.g., Clash / v2rayN toggled or port edited after startup).
    pub fn refresh_system_proxy_if_changed(&self) -> bool {
        let (proxy_mode, current_sig) = {
            let guard = self.clients.read().unwrap_or_else(|p| p.into_inner());
            if matches!(guard.proxy_mode, ProxyMode::CustomProxy { .. }) {
                return false;
            }
            (guard.proxy_mode.clone(), guard.system_proxy_sig.clone())
        };

        let latest_sig = self.system_proxy_detector.current_signature();
        if current_sig == latest_sig {
            return false;
        }

        let Ok(next_clients) = build_pool_clients(
            &proxy_mode,
            latest_sig.clone(),
            &self.system_proxy_detector,
            self.request_timeout,
        ) else {
            return false;
        };

        {
            let mut guard = self.clients.write().unwrap_or_else(|p| p.into_inner());
            if matches!(guard.proxy_mode, ProxyMode::CustomProxy { .. })
                || guard.system_proxy_sig == latest_sig
            {
                return false;
            }
            *guard = next_clients;
        }
        // Clear proxy-scoped 418 cooldowns and 429 gate when system proxy changes (e.g. proxy A -> B).
        {
            let mut cd = self.cooldowns.write().unwrap_or_else(|p| p.into_inner());
            cd.retain(|(_, via_proxy), _| !*via_proxy);
        }
        {
            let mut rl = self.rate_limit_until.write().unwrap_or_else(|p| p.into_inner());
            rl.1 = None;
        }
        self.set_prefer_fallback_proxy(false);
        true
    }

    async fn refresh_system_proxy_if_changed_async(&self, min_interval: Duration) -> bool {
        let (proxy_mode, current_sig) = {
            let guard = self.clients.read().unwrap_or_else(|p| p.into_inner());
            if matches!(guard.proxy_mode, ProxyMode::CustomProxy { .. }) {
                return false;
            }
            (guard.proxy_mode.clone(), guard.system_proxy_sig.clone())
        };

        if !min_interval.is_zero() {
            let mut last_guard = self.last_proxy_check.lock().unwrap_or_else(|p| p.into_inner());
            let now = Instant::now();
            if last_guard.is_some_and(|prev| now.saturating_duration_since(prev) < min_interval) {
                return false;
            }
            *last_guard = Some(now);
        }

        let detector = self.system_proxy_detector.clone();
        let timeout = self.request_timeout;
        let prepared = tokio::task::spawn_blocking(move || {
            let latest_sig = detector.current_signature();
            if current_sig == latest_sig {
                return None;
            }
            let next_clients = build_pool_clients(&proxy_mode, latest_sig.clone(), &detector, timeout).ok()?;
            Some((latest_sig, next_clients))
        })
        .await
        .ok()
        .flatten();

        let Some((latest_sig, next_clients)) = prepared else {
            return false;
        };

        {
            let mut guard = self.clients.write().unwrap_or_else(|p| p.into_inner());
            if matches!(guard.proxy_mode, ProxyMode::CustomProxy { .. })
                || guard.system_proxy_sig == latest_sig
            {
                return false;
            }
            *guard = next_clients;
        }
        {
            let mut cd = self.cooldowns.write().unwrap_or_else(|p| p.into_inner());
            cd.retain(|(_, via_proxy), _| !*via_proxy);
        }
        {
            let mut rl = self.rate_limit_until.write().unwrap_or_else(|p| p.into_inner());
            rl.1 = None;
        }
        self.set_prefer_fallback_proxy(false);
        true
    }

    fn parse_retry_after_secs(headers: &HeaderMap) -> u64 {
        headers
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
            .map(|secs| secs.clamp(MIN_IP_BAN_COOLDOWN_SECS, MAX_IP_BAN_COOLDOWN_SECS))
            .unwrap_or(DEFAULT_IP_BAN_COOLDOWN_SECS)
    }

    fn parse_429_retry_after_secs(headers: &HeaderMap) -> Option<u64> {
        headers
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(|s| s.trim().parse::<u64>().ok())
            .map(|secs| secs.clamp(MIN_429_RETRY_AFTER_SECS, MAX_429_GATE_SECS))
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
        Self::fetch_checked_inner(
            client,
            base_url,
            path_and_query,
            post_body,
            None,
            request_timeout,
        )
        .await
        .map_err(|(err, _)| err)
    }

    async fn fetch_checked_with_headers(
        client: &reqwest::Client,
        base_url: &str,
        path_and_query: &str,
        post_body: Option<&serde_json::Value>,
        extra_headers: Option<&[(&str, &str)]>,
    ) -> Result<(serde_json::Value, u64), (BinanceNetError, Option<Duration>)> {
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
    ) -> Result<(serde_json::Value, u64), (BinanceNetError, Option<Duration>)> {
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
            .map_err(|e| (BinanceNetError::Transport(summarize_reqwest_error(e)), None))?;

        let status = resp.status();
        let code_u16 = status.as_u16();
        if code_u16 == 418 {
            let cooldown_secs = Self::parse_retry_after_secs(resp.headers());
            return Err((
                BinanceNetError::IpBanned(format!("HTTP 418（冷却 {cooldown_secs} 秒）")),
                None,
            ));
        }
        if code_u16 == 429 {
            if let Some(secs) = Self::parse_429_retry_after_secs(resp.headers()) {
                return Err((
                    BinanceNetError::RateLimited(format!("HTTP 429（建议等待 {secs} 秒）")),
                    Some(Duration::from_secs(secs)),
                ));
            }
            return Err((BinanceNetError::RateLimited(format!("HTTP {code_u16}")), None));
        }
        if code_u16 == 451 {
            return Err((BinanceNetError::RegionBlocked(code_u16), None));
        }
        if code_u16 == 400 || code_u16 == 401 || code_u16 == 403 {
            let text = resp.text().await.unwrap_or_default();
            if let Ok(err_json) = serde_json::from_str::<serde_json::Value>(&text) {
                if let Some(api_code) = err_json.get("code").and_then(|v| v.as_i64()) {
                    let msg = err_json
                        .get("msg")
                        .and_then(|v| v.as_str())
                        .unwrap_or("接口返回异常");
                    if api_code == -1021 {
                        return Err((
                            BinanceNetError::TimestampSkew(format!(
                                "错误码 {api_code}: {msg}"
                            )),
                            None,
                        ));
                    }
                    if api_code == -1003 {
                        return Err((
                            BinanceNetError::RateLimited(format!("错误码 {api_code}: {msg}")),
                            None,
                        ));
                    }
                    if api_code == -1121 {
                        let sym_label = extract_symbol_from_path(path_and_query)
                            .map(|s| format!("合约 {s}"))
                            .unwrap_or_else(|| "该合约".to_string());
                        return Err((
                            BinanceNetError::InvalidSymbol(format!(
                                "未找到{sym_label}（合约交易对无效 -1121），请检查合约代码（如补全 USDT 或 1000 前缀）"
                            )),
                            None,
                        ));
                    }
                    if matches!(api_code, -2014 | -2015 | -1022 | -1002)
                        || code_u16 == 401
                    {
                        return Err((
                            BinanceNetError::AuthOrPermission(format!(
                                "错误码 {api_code}: {msg}"
                            )),
                            None,
                        ));
                    }
                    if api_code < 0 {
                        return Err((
                            BinanceNetError::InvalidPayload(format!(
                                "HTTP {code_u16}（错误码 {api_code}）：{msg}"
                            )),
                            None,
                        ));
                    }
                }
            }
            if code_u16 == 401 {
                return Err((
                    BinanceNetError::AuthOrPermission("HTTP 401 未授权".into()),
                    None,
                ));
            }
            if code_u16 == 403 {
                return Err((BinanceNetError::RegionBlocked(code_u16), None));
            }
            return Err((
                BinanceNetError::Transport(format!("HTTP {code_u16} 响应异常")),
                None,
            ));
        }
        if !status.is_success() {
            return Err((
                BinanceNetError::Transport(format!("HTTP {code_u16} 响应异常")),
                None,
            ));
        }

        let text = resp
            .text()
            .await
            .map_err(|e| (BinanceNetError::Transport(summarize_reqwest_error(e)), None))?;
        let json: serde_json::Value = serde_json::from_str(&text).map_err(|e| {
            (
                BinanceNetError::InvalidPayload(format!("响应格式不是合法 JSON：{e}")),
                None,
            )
        })?;

        if let Some(code) = json.get("code").and_then(|v| v.as_str()) {
            let msg = json
                .get("message")
                .and_then(|v| v.as_str())
                .unwrap_or("系统繁忙");
            if code == "11012005" {
                return Err((
                    BinanceNetError::BusinessBusy(format!("11012005: {msg}")),
                    None,
                ));
            }
            if code == "90801003" {
                return Err((
                    BinanceNetError::RateLimited(format!("90801003: {msg}")),
                    None,
                ));
            }
        }

        let latency_ms = started.elapsed().as_millis() as u64;
        Ok((json, latency_ms))
    }

    fn active_cooldown_until(&self, base_url: &str, via_proxy: bool) -> Option<Instant> {
        let now = Instant::now();
        let guard = self.cooldowns.read().unwrap_or_else(|p| p.into_inner());
        guard
            .get(&(base_url.to_string(), via_proxy))
            .copied()
            .filter(|until| *until > now)
    }

    fn set_cooldown_from_error(&self, base_url: &str, via_proxy: bool, err: &BinanceNetError) {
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
            let mut guard = self.cooldowns.write().unwrap_or_else(|p| p.into_inner());
            guard.insert(
                (base_url.to_string(), via_proxy),
                Instant::now() + Duration::from_secs(secs),
            );
        }
    }

    fn clear_cooldown(&self, base_url: &str, via_proxy: bool) {
        let mut guard = self.cooldowns.write().unwrap_or_else(|p| p.into_inner());
        guard.remove(&(base_url.to_string(), via_proxy));
    }

    async fn wait_rate_limit_gate(&self, via_proxy: bool) -> Result<(), BinanceNetError> {
        let until = {
            let guard = self.rate_limit_until.read().unwrap_or_else(|p| p.into_inner());
            if via_proxy { guard.1 } else { guard.0 }
        };
        if let Some(deadline) = until {
            let now = Instant::now();
            if deadline > now {
                let remaining = deadline.saturating_duration_since(now);
                if remaining > Duration::from_secs(MAX_429_INLINE_RETRY_SECS) {
                    let rem_secs = remaining.as_secs().max(1);
                    return Err(BinanceNetError::RateLimited(format!(
                        "HTTP 429（限流冷却剩余 {rem_secs} 秒）"
                    )));
                }
                tokio::time::sleep(remaining).await;
            }
        }
        Ok(())
    }

    fn set_rate_limit_gate(&self, via_proxy: bool, duration: Duration) {
        let candidate = Instant::now() + duration;
        let mut guard = self.rate_limit_until.write().unwrap_or_else(|p| p.into_inner());
        let slot = if via_proxy { &mut guard.1 } else { &mut guard.0 };
        match *slot {
            Some(existing) if existing >= candidate => {}
            _ => *slot = Some(candidate),
        }
    }

    pub async fn probe_all(&self, health_path: &str) -> Vec<EndpointHealth> {
        self.refresh_system_proxy_if_changed_async(Duration::ZERO).await;
        let (primary_client, primary_proxy, fallback_client) = self.snapshot_clients();

        let urls: Vec<String> = {
            let guard = self.state.read().await;
            guard.iter().map(|e| e.base_url.clone()).collect()
        };

        let probe_timeout = self.request_timeout.min(PROBE_REQUEST_TIMEOUT);
        #[cfg(test)]
        let skip_loopback = self.skip_loopback_fallback;
        #[cfg(not(test))]
        let skip_loopback = true;
        let futures = urls.into_iter().map(|base_url| {
            let client = primary_client.clone();
            let fallback = fallback_client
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
                    None => self.clear_cooldown(&health.base_url, via_proxy),
                    Some(err) => {
                        self.set_cooldown_from_error(&health.base_url, via_proxy, &err);
                    }
                }
            }
            results.push(health);
        }
        sort_health_entries(&mut results);

        let any_direct_healthy = results.iter().any(|r| r.healthy && !r.via_proxy);
        let any_proxy_healthy = results.iter().any(|r| r.healthy && r.via_proxy);
        self.set_prefer_fallback_proxy(
            !primary_proxy && fallback_client.is_some() && !any_direct_healthy && any_proxy_healthy,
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
        let mut retry_after_hint: Option<Duration> = None;

        for base_url in urls {
            if target.abort_if_proxy_preferred && self.prefer_fallback_proxy() {
                break;
            }
            if target.skip_loopback && base_url.starts_with("http://127.0.0.1") {
                continue;
            }
            if let Some(until) = self.active_cooldown_until(base_url, target.via_proxy) {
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
                    self.clear_cooldown(base_url, target.via_proxy);
                    self.record_outcome(base_url, Some(latency_ms), true, target.via_proxy, None)
                        .await;
                    return Ok(json);
                }
                Err((
                    e @ (BinanceNetError::AuthOrPermission(_)
                    | BinanceNetError::TimestampSkew(_)
                    | BinanceNetError::MissingCredentials(_)
                    | BinanceNetError::InvalidSymbol(_)),
                    _,
                )) => {
                    return Err(ClientPassFailure::NonRetriable(e));
                }
                Err((BinanceNetError::InvalidPayload(msg), _))
                    if msg.starts_with("HTTP 400（错误码 -") =>
                {
                    return Err(ClientPassFailure::NonRetriable(
                        BinanceNetError::InvalidPayload(msg),
                    ));
                }
                Err((err, retry_after)) => {
                    let msg = err.to_string();
                    if !matches!(err, BinanceNetError::Transport(_)) {
                        any_non_transport = true;
                    }
                    if matches!(err, BinanceNetError::RateLimited(_)) {
                        any_throttle = true;
                        if let Some(wait) = retry_after {
                            retry_after_hint = Some(
                                retry_after_hint
                                    .map(|cur| cur.max(wait))
                                    .unwrap_or(wait),
                            );
                        }
                        self.set_rate_limit_gate(
                            target.via_proxy,
                            retry_after.unwrap_or_else(|| Duration::from_millis(600)),
                        );
                    } else if matches!(err, BinanceNetError::BusinessBusy(_)) {
                        any_throttle = true;
                    }
                    let should_stop_pass = matches!(
                        err,
                        BinanceNetError::RateLimited(_) | BinanceNetError::IpBanned(_)
                    );
                    self.set_cooldown_from_error(base_url, target.via_proxy, &err);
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
                    // 429 / 90801003 rate limits and HTTP 418 IP bans share the same exit IP bucket
                    // across .com/.info mirrors; stop immediately instead of hammering sibling mirrors.
                    if should_stop_pass {
                        break;
                    }
                }
            }
        }

        Err(ClientPassFailure::Endpoints {
            errors,
            any_non_transport,
            any_throttle,
            retry_after_hint,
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
                let gate_res = if target.abort_if_proxy_preferred {
                    tokio::select! {
                        biased;
                        _ = self.wait_for_proxy_preferred() => {
                            return Err(ClientPassFailure::Endpoints {
                                errors: vec!["直连通道响应过慢，已切换至代理通道".into()],
                                any_non_transport: false,
                                any_throttle: false,
                                retry_after_hint: None,
                            });
                        }
                        res = self.wait_rate_limit_gate(target.via_proxy) => res,
                    }
                } else {
                    self.wait_rate_limit_gate(target.via_proxy).await
                };
                if let Err(gate_err) = gate_res {
                    return Err(ClientPassFailure::Endpoints {
                        errors: vec![gate_err.to_string()],
                        any_non_transport: true,
                        any_throttle: false,
                        retry_after_hint: None,
                    });
                }
            }
            match self.try_client_pass(target, urls, req).await {
                Ok(json) => return Ok(json),
                Err(ClientPassFailure::NonRetriable(e)) => {
                    return Err(ClientPassFailure::NonRetriable(e))
                }
                Err(ClientPassFailure::Endpoints {
                    errors,
                    any_non_transport,
                    any_throttle,
                    retry_after_hint,
                }) => {
                    let retry_after_exceeds_inline = retry_after_hint
                        .is_some_and(|d| d > Duration::from_secs(MAX_429_INLINE_RETRY_SECS));
                    if any_throttle
                        && !retry_after_exceeds_inline
                        && attempt < THROTTLE_RETRY_BACKOFF_MS.len()
                        && !(target.abort_if_proxy_preferred && self.prefer_fallback_proxy())
                    {
                        let base_delay = Duration::from_millis(THROTTLE_RETRY_BACKOFF_MS[attempt]);
                        let delay = retry_after_hint.map(|h| base_delay.max(h)).unwrap_or(base_delay);
                        attempt += 1;
                        if target.abort_if_proxy_preferred {
                            let aborted = tokio::select! {
                                biased;
                                _ = self.wait_for_proxy_preferred() => true,
                                _ = tokio::time::sleep(delay) => false,
                            };
                            if aborted {
                                return Err(ClientPassFailure::Endpoints {
                                    errors,
                                    any_non_transport,
                                    any_throttle,
                                    retry_after_hint,
                                });
                            }
                        } else {
                            tokio::time::sleep(delay).await;
                        }
                        continue;
                    }
                    return Err(ClientPassFailure::Endpoints {
                        errors,
                        any_non_transport,
                        any_throttle,
                        retry_after_hint,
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
        self.refresh_system_proxy_if_changed_async(self.proxy_check_interval)
            .await;
        let (primary_client, primary_uses_proxy, fallback_proxy_client) = self.snapshot_clients();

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
            if let Some(sys_client) = &fallback_proxy_client {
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
                    Err(ClientPassFailure::NonRetriable(e)) => return Err(e),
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
            client: &primary_client,
            via_proxy: primary_uses_proxy,
            skip_loopback: false,
            record_failures: preferred_proxy_transport_errors.is_none(),
            abort_if_proxy_preferred: !tried_fallback_proxy
                && !primary_uses_proxy
                && fallback_proxy_client.is_some(),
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
            Err(ClientPassFailure::NonRetriable(e)) => return Err(e),
            Err(ClientPassFailure::Endpoints { errors, .. }) => errors,
        };

        let mut fallback_transport_errors: Option<Vec<String>> = None;
        if !tried_fallback_proxy {
            if let Some(sys_client) = &fallback_proxy_client {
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
                    Err(ClientPassFailure::NonRetriable(e)) => return Err(e),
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

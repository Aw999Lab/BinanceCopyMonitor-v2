use crate::{ensure_rustls_provider, BinanceNetError};
use bcm_core::{EndpointHealth, ProxyMode};
use futures_util::future::join_all;
use reqwest::header::{HeaderMap, HeaderValue};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::sync::RwLock as StdRwLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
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

pub const CLIENT_USER_AGENT: &str = if cfg!(target_os = "windows") {
    concat!("BCM-Terminal/", env!("CARGO_PKG_VERSION"), " (Windows)")
} else if cfg!(target_os = "macos") {
    concat!("BCM-Terminal/", env!("CARGO_PKG_VERSION"), " (macOS)")
} else if cfg!(target_os = "android") {
    concat!("BCM-Terminal/", env!("CARGO_PKG_VERSION"), " (Android)")
} else {
    concat!("BCM-Terminal/", env!("CARGO_PKG_VERSION"), " (Linux)")
};

pub const HTTP_BROWSER_USER_AGENT: &str = if cfg!(target_os = "windows") {
    concat!("Mozilla/5.0 (Windows NT 10.0; Win64; x64) BCM-Terminal/", env!("CARGO_PKG_VERSION"))
} else if cfg!(target_os = "macos") {
    concat!("Mozilla/5.0 (Macintosh; Intel Mac OS X) BCM-Terminal/", env!("CARGO_PKG_VERSION"))
} else if cfg!(target_os = "android") {
    concat!("Mozilla/5.0 (Linux; Android) BCM-Terminal/", env!("CARGO_PKG_VERSION"))
} else {
    concat!("Mozilla/5.0 (X11; Linux x86_64) BCM-Terminal/", env!("CARGO_PKG_VERSION"))
};

enum ClientPassFailure {
    NonRetriable(BinanceNetError),
    Endpoints {
        errors: Vec<String>,
        any_non_transport: bool,
        any_throttle: bool,
        retry_after_hint: Option<Duration>,
    },
}

enum RequestPath<'a> {
    Static(&'a str),
    Dynamic(&'a (dyn Fn() -> String + Send + Sync)),
}

impl<'a> RequestPath<'a> {
    fn resolve(&self) -> std::borrow::Cow<'a, str> {
        match self {
            Self::Static(s) => std::borrow::Cow::Borrowed(s),
            Self::Dynamic(f) => std::borrow::Cow::Owned(f()),
        }
    }

    fn is_dynamic(&self) -> bool {
        matches!(self, Self::Dynamic(_))
    }
}

struct RequestSpec<'a> {
    path_source: RequestPath<'a>,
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

static JITTER_STATE: AtomicU64 = AtomicU64::new(0);

fn next_jitter_u64() -> u64 {
    let seed = JITTER_STATE.fetch_add(0x9E37_79B9_7F4A_7C15, Ordering::Relaxed);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x517c_c1b7_2722_0a95);
    let mut z = seed ^ nanos.rotate_left(17);
    z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
    z ^ (z >> 31)
}

fn jitter_duration_ms(min_ms: u64, max_ms: u64) -> Duration {
    if max_ms <= min_ms {
        return Duration::from_millis(min_ms);
    }
    let span = max_ms - min_ms + 1;
    Duration::from_millis(min_ms + (next_jitter_u64() % span))
}

fn apply_backoff_jitter(base: Duration) -> Duration {
    let base_ms = base.as_millis().min(u128::from(u64::MAX)) as u64;
    if base_ms == 0 {
        return Duration::ZERO;
    }
    let max_extra = (base_ms / 4).max(40);
    let extra = next_jitter_u64() % (max_extra + 1);
    Duration::from_millis(base_ms.saturating_add(extra))
}

#[derive(Debug, Default)]
pub struct EgressCooldownRegistry {
    entries: StdRwLock<HashMap<String, Instant>>,
}

impl EgressCooldownRegistry {
    pub fn new() -> Arc<Self> {
        Arc::new(Self::default())
    }

    pub fn active_until(&self, egress_key: &str) -> Option<Instant> {
        let now = Instant::now();
        let guard = self.entries.read().unwrap_or_else(|p| p.into_inner());
        guard.get(egress_key).copied().filter(|until| *until > now)
    }

    pub fn set_cooldown(&self, egress_key: &str, secs: u64) {
        let mut guard = self.entries.write().unwrap_or_else(|p| p.into_inner());
        let now = Instant::now();
        guard.retain(|_, until| *until > now);
        let candidate = now + Duration::from_secs(secs);
        match guard.get_mut(egress_key) {
            Some(existing) if *existing >= candidate => {}
            Some(existing) => *existing = candidate,
            None => {
                guard.insert(egress_key.to_string(), candidate);
            }
        }
    }

    pub fn clear(&self, egress_key: &str) {
        let mut guard = self.entries.write().unwrap_or_else(|p| p.into_inner());
        guard.remove(egress_key);
    }

    pub fn clear_proxy_entries(&self) {
        let mut guard = self.entries.write().unwrap_or_else(|p| p.into_inner());
        guard.retain(|k, _| !k.starts_with("proxy:"));
    }
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = y - if m <= 2 { 1 } else { 0 };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (m + if m > 2 { -3 } else { 9 }) + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn month_from_abbrev(raw: &str) -> Option<i64> {
    match raw.to_ascii_lowercase().as_str() {
        "jan" => Some(1),
        "feb" => Some(2),
        "mar" => Some(3),
        "apr" => Some(4),
        "may" => Some(5),
        "jun" => Some(6),
        "jul" => Some(7),
        "aug" => Some(8),
        "sep" => Some(9),
        "oct" => Some(10),
        "nov" => Some(11),
        "dec" => Some(12),
        _ => None,
    }
}

fn parse_hms(raw: &str) -> Option<(i64, i64, i64)> {
    let mut parts = raw.split(':');
    let h: i64 = parts.next()?.parse().ok()?;
    let m: i64 = parts.next()?.parse().ok()?;
    let s: i64 = parts.next()?.parse().ok()?;
    if parts.next().is_some()
        || !(0..=23).contains(&h)
        || !(0..=59).contains(&m)
        || !(0..=60).contains(&s)
    {
        return None;
    }
    Some((h, m, s))
}

fn parse_http_date_unix_secs(raw: &str) -> Option<i64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let after_comma = if let Some((_, rest)) = trimmed.split_once(',') {
        rest.trim()
    } else {
        trimmed
    };
    let tokens: Vec<&str> = after_comma.split_whitespace().collect();
    let (year, month, day, h, m, s) = if tokens.len() == 5 && tokens[4].eq_ignore_ascii_case("GMT") {
        // IMF-fixdate: 21 Oct 2015 07:28:00 GMT
        let day: i64 = tokens[0].parse().ok()?;
        let month = month_from_abbrev(tokens[1])?;
        let year: i64 = tokens[2].parse().ok()?;
        let (h, m, s) = parse_hms(tokens[3])?;
        (year, month, day, h, m, s)
    } else if tokens.len() == 3 && tokens[2].eq_ignore_ascii_case("GMT") && tokens[0].contains('-') {
        // RFC 850: 21-Oct-15 07:28:00 GMT
        let mut dp = tokens[0].split('-');
        let day: i64 = dp.next()?.parse().ok()?;
        let month = month_from_abbrev(dp.next()?)?;
        let yy: i64 = dp.next()?.parse().ok()?;
        if dp.next().is_some() {
            return None;
        }
        let year = if yy >= 70 { 1900 + yy } else { 2000 + yy };
        let (h, m, s) = parse_hms(tokens[1])?;
        (year, month, day, h, m, s)
    } else if tokens.len() == 5 {
        // asctime: Wed Oct 21 07:28:00 2015
        let month = month_from_abbrev(tokens[1])?;
        let day: i64 = tokens[2].parse().ok()?;
        let (h, m, s) = parse_hms(tokens[3])?;
        let year: i64 = tokens[4].parse().ok()?;
        (year, month, day, h, m, s)
    } else {
        return None;
    };

    if !(1970..=9999).contains(&year) || !(1..=31).contains(&day) {
        return None;
    }
    let days = days_from_civil(year, month, day);
    Some(days * 86_400 + h * 3_600 + m * 60 + s)
}

pub(crate) fn parse_retry_after_header_secs(headers: &HeaderMap, now_unix_secs: i64) -> Option<u64> {
    let raw = headers
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())?
        .trim();
    if let Ok(secs) = raw.parse::<u64>() {
        return Some(secs);
    }
    let target_unix = parse_http_date_unix_secs(raw)?;
    Some(target_unix.saturating_sub(now_unix_secs).max(0) as u64)
}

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
    cooldowns: Arc<EgressCooldownRegistry>,
    outcome_seq: AtomicU64,
    last_outcome_seqs: StdRwLock<HashMap<String, u64>>,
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

#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) struct MacosScutilProxy {
    pub https: Option<(String, u16)>,
    pub http: Option<(String, u16)>,
    pub socks: Option<(String, u16)>,
    pub pac_url: Option<String>,
}

impl MacosScutilProxy {
    pub(crate) fn signature(&self) -> Option<String> {
        let mut parts = Vec::new();
        if let Some((ref h, p)) = self.https {
            parts.push(format!("https={h}:{p}"));
        }
        if let Some((ref h, p)) = self.http {
            parts.push(format!("http={h}:{p}"));
        }
        if let Some((ref h, p)) = self.socks {
            parts.push(format!("socks={h}:{p}"));
        }
        if let Some(ref pac) = self.pac_url {
            parts.push(format!("pac={pac}"));
        }
        if parts.is_empty() {
            None
        } else {
            Some(parts.join("|"))
        }
    }
}

#[cfg(any(target_os = "macos", test))]
fn valid_macos_proxy_host_port(
    enabled: bool,
    host: Option<&str>,
    port: Option<u16>,
) -> Option<(String, u16)> {
    if !enabled {
        return None;
    }
    let h = host?.trim();
    let p = port?;
    if h.is_empty()
        || p == 0
        || h.chars()
            .any(|c| c.is_whitespace() || c.is_control() || matches!(c, '/' | '?' | '#' | '@'))
    {
        return None;
    }
    Some((h.to_string(), p))
}

#[cfg(any(target_os = "macos", test))]
pub(crate) fn parse_macos_scutil_proxy_output(raw: &str) -> Option<MacosScutilProxy> {
    let mut depth: i32 = 0;
    let mut http_enable = false;
    let mut http_host: Option<String> = None;
    let mut http_port: Option<u16> = None;
    let mut https_enable = false;
    let mut https_host: Option<String> = None;
    let mut https_port: Option<u16> = None;
    let mut socks_enable = false;
    let mut socks_host: Option<String> = None;
    let mut socks_port: Option<u16> = None;
    let mut pac_enable = false;
    let mut pac_url: Option<String> = None;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if depth == 1 && !trimmed.ends_with('{') && trimmed != "}" {
            if let Some((k, v)) = trimmed.split_once(':') {
                let key = k.trim();
                let val = v.trim();
                match key {
                    "HTTPEnable" => http_enable = val == "1" || val.eq_ignore_ascii_case("true"),
                    "HTTPProxy" => http_host = Some(val.to_string()),
                    "HTTPPort" => http_port = val.parse::<u16>().ok(),
                    "HTTPSEnable" => https_enable = val == "1" || val.eq_ignore_ascii_case("true"),
                    "HTTPSProxy" => https_host = Some(val.to_string()),
                    "HTTPSPort" => https_port = val.parse::<u16>().ok(),
                    "SOCKSEnable" => socks_enable = val == "1" || val.eq_ignore_ascii_case("true"),
                    "SOCKSProxy" => socks_host = Some(val.to_string()),
                    "SOCKSPort" => socks_port = val.parse::<u16>().ok(),
                    "ProxyAutoConfigEnable" => {
                        pac_enable = val == "1" || val.eq_ignore_ascii_case("true")
                    }
                    "ProxyAutoConfigURLString" => pac_url = Some(val.to_string()),
                    _ => {}
                }
            }
        }
        for ch in trimmed.chars() {
            if ch == '{' {
                depth += 1;
            } else if ch == '}' {
                depth = (depth - 1).max(0);
            }
        }
    }

    let parsed = MacosScutilProxy {
        https: valid_macos_proxy_host_port(https_enable, https_host.as_deref(), https_port),
        http: valid_macos_proxy_host_port(http_enable, http_host.as_deref(), http_port),
        socks: valid_macos_proxy_host_port(socks_enable, socks_host.as_deref(), socks_port),
        pac_url: if pac_enable {
            pac_url
                .map(|u| u.trim().to_string())
                .filter(|u| !u.is_empty() && !u.chars().any(char::is_control))
        } else {
            None
        },
    };
    if parsed.https.is_some()
        || parsed.http.is_some()
        || parsed.socks.is_some()
        || parsed.pac_url.is_some()
    {
        Some(parsed)
    } else {
        None
    }
}

#[cfg(target_os = "macos")]
pub(crate) fn read_macos_scutil_proxy() -> Option<MacosScutilProxy> {
    use std::sync::{Mutex, OnceLock};

    type MacosProxyCache = Mutex<Option<(Instant, Option<MacosScutilProxy>)>>;
    const CACHE_TTL: Duration = Duration::from_millis(1_500);
    static CACHE: OnceLock<MacosProxyCache> = OnceLock::new();

    let lock = CACHE.get_or_init(|| Mutex::new(None));
    {
        let guard = lock.lock().unwrap_or_else(|p| p.into_inner());
        if let Some((checked_at, ref cached)) = *guard {
            if checked_at.elapsed() < CACHE_TTL {
                return cached.clone();
            }
        }
    }

    let output = match std::process::Command::new("/usr/sbin/scutil")
        .arg("--proxy")
        .output()
    {
        Ok(out) => Some(out),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            std::process::Command::new("scutil")
                .arg("--proxy")
                .output()
                .ok()
        }
        Err(_) => None,
    };

    let parsed = output
        .filter(|out| out.status.success())
        .and_then(|out| String::from_utf8(out.stdout).ok())
        .and_then(|text| parse_macos_scutil_proxy_output(&text));

    let mut guard = lock.lock().unwrap_or_else(|p| p.into_inner());
    *guard = Some((Instant::now(), parsed.clone()));
    parsed
}

#[cfg(not(target_os = "macos"))]
pub(crate) fn read_macos_scutil_proxy() -> Option<MacosScutilProxy> {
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
    if let Some(mac_sig) = read_macos_scutil_proxy().and_then(|m| m.signature()) {
        parts.push(format!("macos={mac_sig}"));
    }
    if parts.is_empty() {
        None
    } else {
        Some(parts.join("|"))
    }
}

/// Non-blocking async wrapper around [`current_system_proxy_signature`] for Tokio worker threads.
pub async fn current_system_proxy_signature_async() -> Option<String> {
    tokio::task::spawn_blocking(current_system_proxy_signature)
        .await
        .ok()
        .flatten()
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

fn has_explicit_valid_proxy_port(raw: &str) -> bool {
    let Some(scheme_idx) = raw.find("://") else {
        return false;
    };
    let after_scheme = &raw[scheme_idx + 3..];
    let authority_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..authority_end];
    let host_port = authority
        .rsplit_once('@')
        .map(|(_, hp)| hp)
        .unwrap_or(authority);
    let port_str = if host_port.starts_with('[') {
        host_port
            .find(']')
            .and_then(|end_bracket| host_port[end_bracket + 1..].strip_prefix(':'))
    } else {
        host_port.rsplit_once(':').map(|(_, p)| p)
    };
    port_str
        .and_then(|p| p.parse::<u16>().ok())
        .is_some_and(|port| port >= 1)
}

fn validate_custom_proxy_url(raw: &str) -> Result<String, BinanceNetError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(BinanceNetError::Transport(
            "自定义代理地址不能为空，请填写 http://、https://、socks5:// 或 socks5h:// 开头的代理地址"
                .into(),
        ));
    }
    if trimmed.chars().count() > 512 {
        return Err(BinanceNetError::Transport(
            "自定义代理地址长度不得超过 512 个字符".into(),
        ));
    }
    if trimmed.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(BinanceNetError::Transport(
            "自定义代理地址不得包含空格或控制字符".into(),
        ));
    }
    let lower = trimmed.to_ascii_lowercase();
    let has_scheme = lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("socks5://")
        || lower.starts_with("socks5h://");
    if !has_scheme {
        return Err(BinanceNetError::Transport(
            "自定义代理地址必须以 http://、https://、socks5:// 或 socks5h:// 开头".into(),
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
    if !matches!(parsed.path(), "" | "/") || parsed.query().is_some() || parsed.fragment().is_some()
    {
        return Err(BinanceNetError::Transport(
            "自定义代理地址不得包含多余路径、查询参数或片段（例如 http://127.0.0.1:7890）".into(),
        ));
    }
    if !has_explicit_valid_proxy_port(trimmed) {
        return Err(BinanceNetError::Transport(
            "自定义代理地址必须明确指定端口号（1–65535，例如 http://127.0.0.1:7890）".into(),
        ));
    }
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
        bcm_core::sanitize_error_for_ui(&e.without_url().to_string())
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

fn is_loopback_url(raw_url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(raw_url.trim()) else {
        return false;
    };
    matches!(
        parsed.host_str().map(str::to_ascii_lowercase).as_deref(),
        Some("127.0.0.1" | "localhost" | "::1")
    )
}

/// Shared proxy-aware HTTP client pair (`primary` + optional `SystemProxy` fallback for `DirectFirstAuto`).
#[derive(Debug, Clone)]
pub struct ProxyHttpClients {
    proxy_mode: ProxyMode,
    system_proxy_sig: Option<String>,
    pub primary: reqwest::Client,
    pub fallback: Option<reqwest::Client>,
    #[cfg(test)]
    skip_loopback_fallback: bool,
}

impl ProxyHttpClients {
    pub fn build_for(
        proxy_mode: &ProxyMode,
        timeout: Duration,
        user_agent: Option<&str>,
    ) -> Result<Self, BinanceNetError> {
        let sys_sig = if matches!(proxy_mode, ProxyMode::CustomProxy { .. }) {
            None
        } else {
            current_system_proxy_signature()
        };
        Self::build_with_sys_sig(proxy_mode, sys_sig, timeout, user_agent, false)
    }

    pub fn build_with_sys_sig(
        proxy_mode: &ProxyMode,
        sys_sig: Option<String>,
        timeout: Duration,
        user_agent: Option<&str>,
        explicit_proxy_url: bool,
    ) -> Result<Self, BinanceNetError> {
        let build_plain = |mode: &ProxyMode, no_proxy: bool| -> Result<reqwest::Client, BinanceNetError> {
            ensure_rustls_provider();
            let connect_timeout = timeout.min(Duration::from_secs(2));
            let mut builder = reqwest::Client::builder()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(timeout)
                .connect_timeout(connect_timeout)
                .read_timeout(timeout)
                .tcp_keepalive(Duration::from_secs(30))
                .http2_keep_alive_interval(Duration::from_secs(15))
                .http2_keep_alive_timeout(Duration::from_secs(5))
                .http2_keep_alive_while_idle(true)
                .http2_adaptive_window(true)
                .pool_max_idle_per_host(4)
                .pool_idle_timeout(Duration::from_secs(45));
            if let Some(ua) = user_agent {
                builder = builder.user_agent(ua);
            }
            if no_proxy {
                builder = builder.no_proxy();
            } else if let ProxyMode::CustomProxy { url } = mode {
                builder = builder.proxy(parse_custom_proxy(url)?);
            }
            builder.build().map_err(|e| {
                let redacted = bcm_core::redact_url_userinfo(&e.to_string());
                BinanceNetError::Transport(format!("初始化网络客户端失败（{redacted}），请检查代理配置"))
            })
        };

        let (primary, fallback) = match proxy_mode {
            ProxyMode::DirectFirstAuto => {
                let direct = build_plain(proxy_mode, true)?;
                let fb = match sys_sig.as_deref() {
                    Some(sig) if explicit_proxy_url => build_plain(
                        &ProxyMode::CustomProxy {
                            url: sig.to_string(),
                        },
                        false,
                    )
                    .ok(),
                    Some(_) => build_plain(&ProxyMode::SystemProxy, false).ok(),
                    None => None,
                };
                (direct, fb)
            }
            ProxyMode::SystemProxy => {
                let client = match sys_sig.as_deref() {
                    Some(sig) if explicit_proxy_url => build_plain(
                        &ProxyMode::CustomProxy {
                            url: sig.to_string(),
                        },
                        false,
                    )?,
                    Some(_) => build_plain(proxy_mode, false)?,
                    // Never force `.no_proxy()` in OS `SystemProxy` mode; preserve reqwest native OS proxy lookup.
                    None if explicit_proxy_url => build_plain(&ProxyMode::DirectFirstAuto, true)?,
                    None => build_plain(proxy_mode, false)?,
                };
                (client, None)
            }
            ProxyMode::CustomProxy { .. } => {
                let client = build_plain(proxy_mode, false)?;
                (client, None)
            }
        };

        Ok(Self {
            proxy_mode: proxy_mode.clone(),
            system_proxy_sig: sys_sig,
            primary,
            fallback,
            #[cfg(test)]
            skip_loopback_fallback: !explicit_proxy_url,
        })
    }

    pub fn from_fixed_client(client: reqwest::Client) -> Self {
        Self {
            proxy_mode: ProxyMode::DirectFirstAuto,
            system_proxy_sig: None,
            primary: client,
            fallback: None,
            #[cfg(test)]
            skip_loopback_fallback: true,
        }
    }

    pub fn matches(&self, proxy_mode: &ProxyMode, current_sig: Option<&str>) -> bool {
        if &self.proxy_mode != proxy_mode {
            return false;
        }
        if matches!(proxy_mode, ProxyMode::CustomProxy { .. }) {
            return true;
        }
        self.system_proxy_sig.as_deref() == current_sig
    }

    pub fn proxy_mode(&self) -> &ProxyMode {
        &self.proxy_mode
    }

    pub async fn send_request_with_fallback<F>(
        &self,
        url: &str,
        mut build_req: F,
    ) -> Result<reqwest::Response, reqwest::Error>
    where
        F: FnMut(&reqwest::Client) -> reqwest::RequestBuilder,
    {
        #[cfg(test)]
        let skip_loopback = self.skip_loopback_fallback;
        #[cfg(not(test))]
        let skip_loopback = true;
        let fallback_client = self
            .fallback
            .as_ref()
            .filter(|_| !skip_loopback || !is_loopback_url(url));

        let primary_req = build_req(&self.primary).build()?;
        let is_idempotent = matches!(
            primary_req.method(),
            &reqwest::Method::GET | &reqwest::Method::HEAD
        );

        match self.primary.execute(primary_req).await {
            Ok(resp) => {
                if is_idempotent && matches!(resp.status().as_u16(), 451 | 403) {
                    if let Some(fb) = fallback_client {
                        return build_req(fb).send().await;
                    }
                }
                Ok(resp)
            }
            Err(primary_err) => {
                if let Some(fb) = fallback_client {
                    return build_req(fb).send().await;
                }
                Err(primary_err)
            }
        }
    }

    /// Fetches plain text (e.g. GitHub release manifest JSON) with optional `DirectFirstAuto`
    /// fallback on transport error or non-success HTTP status, never bypassing `CustomProxy`.
    pub async fn get_text_with_fallback(&self, url: &str) -> Result<String, BinanceNetError> {
        #[cfg(test)]
        let skip_loopback = self.skip_loopback_fallback;
        #[cfg(not(test))]
        let skip_loopback = true;
        let fallback_client = self
            .fallback
            .as_ref()
            .filter(|_| !skip_loopback || !is_loopback_url(url));

        let primary_resp = match self.primary.get(url).send().await {
            Ok(resp) if resp.status().is_success() => Some(resp),
            Ok(resp) => {
                if fallback_client.is_some() {
                    None
                } else {
                    return Err(BinanceNetError::Transport(format!(
                        "HTTP {} 状态异常",
                        resp.status().as_u16()
                    )));
                }
            }
            Err(err) => {
                if fallback_client.is_some() {
                    None
                } else {
                    return Err(BinanceNetError::Transport(summarize_reqwest_error(err)));
                }
            }
        };

        let resp = match primary_resp {
            Some(r) => r,
            None => {
                let Some(fb) = fallback_client else {
                    return Err(BinanceNetError::Transport("系统代理回退客户端不可用".into()));
                };
                let r = fb
                    .get(url)
                    .send()
                    .await
                    .map_err(|e| BinanceNetError::Transport(summarize_reqwest_error(e)))?;
                if !r.status().is_success() {
                    return Err(BinanceNetError::Transport(format!(
                        "HTTP {} 状态异常",
                        r.status().as_u16()
                    )));
                }
                r
            }
        };

        resp.text()
            .await
            .map_err(|e| BinanceNetError::Transport(summarize_reqwest_error(e)))
    }
}

/// Thread-safe cached `ProxyHttpClients` slot that reuses HTTP connection pools across calls
/// and rebuilds only when `ProxyMode`, OS/env system proxy signature, or timeout changes.
#[derive(Debug, Default)]
pub struct SharedProxyHttpClient {
    slot: StdRwLock<Option<(u64, ProxyHttpClients)>>,
}

impl SharedProxyHttpClient {
    pub const fn new() -> Self {
        Self {
            slot: StdRwLock::new(None),
        }
    }

    pub fn get_or_build(
        &self,
        proxy_mode: &ProxyMode,
        timeout: Duration,
        user_agent: Option<&str>,
    ) -> Result<ProxyHttpClients, BinanceNetError> {
        let current_sig = if matches!(proxy_mode, ProxyMode::CustomProxy { .. }) {
            None
        } else {
            current_system_proxy_signature()
        };
        self.get_or_build_with_sig(proxy_mode, current_sig, timeout, user_agent)
    }

    pub async fn get_or_build_async(
        &self,
        proxy_mode: &ProxyMode,
        timeout: Duration,
        user_agent: Option<&str>,
    ) -> Result<ProxyHttpClients, BinanceNetError> {
        let current_sig = if matches!(proxy_mode, ProxyMode::CustomProxy { .. }) {
            None
        } else {
            current_system_proxy_signature_async().await
        };
        let timeout_ms = timeout.as_millis() as u64;
        {
            let guard = self.slot.read().unwrap_or_else(|p| p.into_inner());
            if let Some((cached_ms, ref clients)) = *guard {
                if cached_ms == timeout_ms && clients.matches(proxy_mode, current_sig.as_deref()) {
                    return Ok(clients.clone());
                }
            }
        }
        let mode_owned = proxy_mode.clone();
        let sig_owned = current_sig.clone();
        let ua_owned = user_agent.map(str::to_string);
        let next = tokio::task::spawn_blocking(move || {
            ProxyHttpClients::build_with_sys_sig(
                &mode_owned,
                sig_owned,
                timeout,
                ua_owned.as_deref(),
                false,
            )
        })
        .await
        .map_err(|e| BinanceNetError::Transport(format!("初始化网络客户端任务异常: {e}")))??;
        let mut guard = self.slot.write().unwrap_or_else(|p| p.into_inner());
        if let Some((cached_ms, ref clients)) = *guard {
            if cached_ms == timeout_ms && clients.matches(proxy_mode, current_sig.as_deref()) {
                return Ok(clients.clone());
            }
        }
        *guard = Some((timeout_ms, next.clone()));
        Ok(next)
    }

    fn get_or_build_with_sig(
        &self,
        proxy_mode: &ProxyMode,
        current_sig: Option<String>,
        timeout: Duration,
        user_agent: Option<&str>,
    ) -> Result<ProxyHttpClients, BinanceNetError> {
        let timeout_ms = timeout.as_millis() as u64;
        {
            let guard = self.slot.read().unwrap_or_else(|p| p.into_inner());
            if let Some((cached_ms, ref clients)) = *guard {
                if cached_ms == timeout_ms && clients.matches(proxy_mode, current_sig.as_deref()) {
                    return Ok(clients.clone());
                }
            }
        }
        let next = ProxyHttpClients::build_with_sys_sig(
            proxy_mode,
            current_sig.clone(),
            timeout,
            user_agent,
            false,
        )?;
        let mut guard = self.slot.write().unwrap_or_else(|p| p.into_inner());
        if let Some((cached_ms, ref clients)) = *guard {
            if cached_ms == timeout_ms && clients.matches(proxy_mode, current_sig.as_deref()) {
                return Ok(clients.clone());
            }
        }
        *guard = Some((timeout_ms, next.clone()));
        Ok(next)
    }
}

fn build_client_with_proxy(
    timeout: Duration,
    mode: &ProxyMode,
    force_no_proxy: bool,
    proxy_override: Option<reqwest::Proxy>,
) -> Result<reqwest::Client, BinanceNetError> {
    ensure_rustls_provider();
    let connect_timeout = timeout.min(Duration::from_secs(3));
    let mut builder = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(timeout)
        .connect_timeout(connect_timeout)
        .read_timeout(timeout)
        .tcp_keepalive(Duration::from_secs(30))
        .http2_keep_alive_interval(Duration::from_secs(15))
        .http2_keep_alive_timeout(Duration::from_secs(5))
        .http2_keep_alive_while_idle(true)
        .pool_max_idle_per_host(8)
        .pool_idle_timeout(Duration::from_secs(45))
        .http2_adaptive_window(true)
        .default_headers(default_headers())
        .user_agent(HTTP_BROWSER_USER_AGENT);

    if let Some(proxy) = proxy_override {
        builder = builder.proxy(proxy);
    } else if force_no_proxy {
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

fn build_client(
    timeout: Duration,
    mode: &ProxyMode,
    force_no_proxy: bool,
) -> Result<reqwest::Client, BinanceNetError> {
    build_client_with_proxy(timeout, mode, force_no_proxy, None)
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
    build_client(timeout, &ProxyMode::SystemProxy, false)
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
        Self::new_with_detector_and_cooldowns(
            endpoints,
            proxy_mode,
            timeout,
            SystemProxyDetector::Os,
            EgressCooldownRegistry::new(),
        )
    }

    pub fn new_with_cooldowns(
        endpoints: Vec<String>,
        proxy_mode: ProxyMode,
        timeout: Duration,
        cooldowns: Arc<EgressCooldownRegistry>,
    ) -> Result<Self, BinanceNetError> {
        Self::new_with_detector_and_cooldowns(
            endpoints,
            proxy_mode,
            timeout,
            SystemProxyDetector::Os,
            cooldowns,
        )
    }

    fn new_with_detector_and_cooldowns(
        endpoints: Vec<String>,
        proxy_mode: ProxyMode,
        timeout: Duration,
        detector: SystemProxyDetector,
        cooldowns: Arc<EgressCooldownRegistry>,
    ) -> Result<Self, BinanceNetError> {
        let sys_sig = detector.current_signature();
        let clients = build_pool_clients(&proxy_mode, sys_sig, &detector, timeout)?;
        Self::from_clients_with_detector_and_cooldowns(
            endpoints,
            clients,
            detector,
            timeout,
            cooldowns,
        )
    }

    /// Builds a fail-closed `EndpointPool` that preserves the configured `proxy_mode` and routes
    /// all requests through an unreachable loopback proxy so misconfigured/undecryptable proxy
    /// settings never fall back to direct egress.
    pub fn new_fail_closed_with_mode_and_cooldowns(
        endpoints: Vec<String>,
        proxy_mode: ProxyMode,
        system_proxy_sig: Option<String>,
        timeout: Duration,
        cooldowns: Arc<EgressCooldownRegistry>,
    ) -> Result<Self, BinanceNetError> {
        let fail_closed_proxy = reqwest::Proxy::all("http://127.0.0.1:0")
            .map_err(|e| BinanceNetError::Transport(format!("初始化隔离代理失败：{e}")))?;
        let dead_client = build_client_with_proxy(
            timeout,
            &ProxyMode::DirectFirstAuto,
            false,
            Some(fail_closed_proxy),
        )?;
        let clients = PoolClients {
            proxy_mode,
            system_proxy_sig,
            primary_client: dead_client,
            primary_uses_proxy: true,
            fallback_proxy_client: None,
        };
        Self::from_clients_with_detector_and_cooldowns(
            endpoints,
            clients,
            SystemProxyDetector::Os,
            timeout,
            cooldowns,
        )
    }

    /// Builds a fail-closed `EndpointPool` that keeps `ProxyMode::CustomProxy` and routes all
    /// requests through an unreachable loopback proxy so misconfigured/undecryptable `CustomProxy`
    /// settings never fall back to direct egress.
    pub fn new_fail_closed_custom_proxy_with_cooldowns(
        endpoints: Vec<String>,
        timeout: Duration,
        cooldowns: Arc<EgressCooldownRegistry>,
    ) -> Result<Self, BinanceNetError> {
        Self::new_fail_closed_with_mode_and_cooldowns(
            endpoints,
            ProxyMode::CustomProxy { url: String::new() },
            None,
            timeout,
            cooldowns,
        )
    }

    fn from_clients_with_detector_and_cooldowns(
        endpoints: Vec<String>,
        clients: PoolClients,
        detector: SystemProxyDetector,
        timeout: Duration,
        cooldowns: Arc<EgressCooldownRegistry>,
    ) -> Result<Self, BinanceNetError> {
        if endpoints.is_empty() {
            return Err(BinanceNetError::InvalidPayload(
                "节点域名列表不能为空".into(),
            ));
        }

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
            cooldowns,
            outcome_seq: AtomicU64::new(0),
            last_outcome_seqs: StdRwLock::new(HashMap::new()),
            rate_limit_until: StdRwLock::new((None, None)),
        })
    }

    pub fn proxy_mode(&self) -> ProxyMode {
        self.clients
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .proxy_mode
            .clone()
    }

    #[cfg(test)]
    pub(crate) fn new_with_proxy_detector_for_test(
        endpoints: Vec<String>,
        proxy_mode: ProxyMode,
        timeout: Duration,
        detector_fn: Arc<dyn Fn() -> Option<String> + Send + Sync>,
    ) -> Result<Self, BinanceNetError> {
        Self::new_with_detector_and_cooldowns(
            endpoints,
            proxy_mode,
            timeout,
            SystemProxyDetector::Mock(detector_fn),
            EgressCooldownRegistry::new(),
        )
    }

    #[cfg(test)]
    pub(crate) fn new_with_fallback_proxy_for_test(
        endpoints: Vec<String>,
        fallback_proxy_url: &str,
        prefer_fallback: bool,
        timeout: Duration,
    ) -> Result<Self, BinanceNetError> {
        let pool = Self::new_with_detector_and_cooldowns(
            endpoints,
            ProxyMode::DirectFirstAuto,
            timeout,
            SystemProxyDetector::StaticFallback(fallback_proxy_url.to_string()),
            EgressCooldownRegistry::new(),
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

    fn snapshot_proxy_context(&self) -> (ProxyMode, Option<String>) {
        let guard = self.clients.read().unwrap_or_else(|p| p.into_inner());
        (guard.proxy_mode.clone(), guard.system_proxy_sig.clone())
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

        self.apply_refreshed_system_proxy(&latest_sig, next_clients)
    }

    fn apply_refreshed_system_proxy(
        &self,
        latest_sig: &Option<String>,
        next_clients: PoolClients,
    ) -> bool {
        {
            let mut guard = self.clients.write().unwrap_or_else(|p| p.into_inner());
            if matches!(guard.proxy_mode, ProxyMode::CustomProxy { .. })
                || &guard.system_proxy_sig == latest_sig
            {
                return false;
            }
            *guard = next_clients;
        }
        // Clear proxy-scoped 418 cooldowns and 429 gate when system proxy changes (e.g. proxy A -> B).
        self.cooldowns.clear_proxy_entries();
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
            let next_clients =
                build_pool_clients(&proxy_mode, latest_sig.clone(), &detector, timeout).ok()?;
            Some((latest_sig, next_clients))
        })
        .await
        .ok()
        .flatten();

        let Some((latest_sig, next_clients)) = prepared else {
            return false;
        };

        self.apply_refreshed_system_proxy(&latest_sig, next_clients)
    }

    fn current_unix_secs() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0)
    }

    fn parse_retry_after_secs(headers: &HeaderMap) -> u64 {
        parse_retry_after_header_secs(headers, Self::current_unix_secs())
            .map(|secs| secs.clamp(MIN_IP_BAN_COOLDOWN_SECS, MAX_IP_BAN_COOLDOWN_SECS))
            .unwrap_or(DEFAULT_IP_BAN_COOLDOWN_SECS)
    }

    fn parse_429_retry_after_secs(headers: &HeaderMap) -> Option<u64> {
        parse_retry_after_header_secs(headers, Self::current_unix_secs())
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
                BinanceNetError::IpBanned {
                    message: format!("HTTP 418（冷却 {cooldown_secs} 秒）"),
                    cooldown_secs,
                },
                Some(Duration::from_secs(cooldown_secs)),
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

    fn egress_key(&self, via_proxy: bool) -> String {
        if !via_proxy {
            return "direct".to_string();
        }
        let guard = self.clients.read().unwrap_or_else(|p| p.into_inner());
        match &guard.proxy_mode {
            ProxyMode::CustomProxy { url } => format!("proxy:custom:{url}"),
            _ => match guard.system_proxy_sig.as_deref() {
                Some(sig) => format!("proxy:sys:{sig}"),
                None => "proxy:default".to_string(),
            },
        }
    }

    fn active_cooldown_until(&self, via_proxy: bool) -> Option<Instant> {
        let key = self.egress_key(via_proxy);
        self.cooldowns.active_until(&key)
    }

    fn set_cooldown_from_error(&self, via_proxy: bool, err: &BinanceNetError) {
        if let BinanceNetError::IpBanned { cooldown_secs, .. } = err {
            let secs = (*cooldown_secs).clamp(MIN_IP_BAN_COOLDOWN_SECS, MAX_IP_BAN_COOLDOWN_SECS);
            let key = self.egress_key(via_proxy);
            self.cooldowns.set_cooldown(&key, secs);
        }
    }

    fn clear_cooldown(&self, via_proxy: bool) {
        let key = self.egress_key(via_proxy);
        self.cooldowns.clear(&key);
    }

    async fn wait_rate_limit_gate(&self, via_proxy: bool) -> Result<(), BinanceNetError> {
        loop {
            let until = {
                let guard = self.rate_limit_until.read().unwrap_or_else(|p| p.into_inner());
                if via_proxy { guard.1 } else { guard.0 }
            };
            let Some(deadline) = until else {
                return Ok(());
            };
            let now = Instant::now();
            if deadline <= now {
                return Ok(());
            }
            let remaining = deadline.saturating_duration_since(now);
            if remaining > Duration::from_secs(MAX_429_INLINE_RETRY_SECS) {
                let rem_secs = remaining.as_secs().max(1);
                return Err(BinanceNetError::RateLimited(format!(
                    "HTTP 429（限流冷却剩余 {rem_secs} 秒）"
                )));
            }
            let wait = remaining.saturating_add(jitter_duration_ms(30, 220));
            tokio::time::sleep(wait).await;
        }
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

    fn active_rate_limit_until(&self, via_proxy: bool) -> Option<Instant> {
        let now = Instant::now();
        let guard = self.rate_limit_until.read().unwrap_or_else(|p| p.into_inner());
        let slot = if via_proxy { guard.1 } else { guard.0 };
        slot.filter(|until| *until > now)
    }

    pub async fn probe_all(&self, health_path: &str) -> Vec<EndpointHealth> {
        self.refresh_system_proxy_if_changed_async(Duration::ZERO).await;
        let (primary_client, primary_proxy, fallback_client) = self.snapshot_clients();
        let probe_start_seq = self.outcome_seq.load(Ordering::SeqCst);
        let primary_cooldown_until = self.active_cooldown_until(primary_proxy);
        let fallback_cooldown_until = fallback_client
            .as_ref()
            .and_then(|_| self.active_cooldown_until(true));
        let primary_rate_limit_until = self.active_rate_limit_until(primary_proxy);
        let fallback_rate_limit_until = fallback_client
            .as_ref()
            .and_then(|_| self.active_rate_limit_until(true));
        let (active_proxy_mode, active_sys_sig) = self.snapshot_proxy_context();
        let non_win_missing_sys_proxy = cfg!(not(windows))
            && matches!(active_proxy_mode, ProxyMode::SystemProxy)
            && active_sys_sig.is_none();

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
                let primary_fut = async {
                    if let Some(until) = primary_cooldown_until {
                        let rem_secs = until
                            .saturating_duration_since(Instant::now())
                            .as_secs()
                            .max(1);
                        Err((
                            BinanceNetError::IpBanned {
                                message: format!("HTTP 418（出口冷却剩余 {rem_secs} 秒）"),
                                cooldown_secs: rem_secs,
                            },
                            None,
                        ))
                    } else if let Some(until) = primary_rate_limit_until {
                        let rem_secs = until
                            .saturating_duration_since(Instant::now())
                            .as_secs()
                            .max(1);
                        Err((
                            BinanceNetError::RateLimited(format!(
                                "HTTP 429（限流冷却剩余 {rem_secs} 秒）"
                            )),
                            None,
                        ))
                    } else {
                        Self::fetch_checked_inner(
                            &client,
                            &base_url,
                            &path,
                            None,
                            None,
                            Some(probe_timeout),
                        )
                        .await
                    }
                };
                let fallback_fut = async {
                    match fallback {
                        Some(sys_client) => {
                            if let Some(until) = fallback_cooldown_until {
                                let rem_secs = until
                                    .saturating_duration_since(Instant::now())
                                    .as_secs()
                                    .max(1);
                                Some(Err((
                                    BinanceNetError::IpBanned {
                                        message: format!(
                                            "HTTP 418（代理出口冷却剩余 {rem_secs} 秒）"
                                        ),
                                        cooldown_secs: rem_secs,
                                    },
                                    None,
                                )))
                            } else if let Some(until) = fallback_rate_limit_until {
                                let rem_secs = until
                                    .saturating_duration_since(Instant::now())
                                    .as_secs()
                                    .max(1);
                                Some(Err((
                                    BinanceNetError::RateLimited(format!(
                                        "HTTP 429（代理限流冷却剩余 {rem_secs} 秒）"
                                    )),
                                    None,
                                )))
                            } else {
                                Some(
                                    Self::fetch_checked_inner(
                                        &sys_client,
                                        &base_url,
                                        &path,
                                        None,
                                        None,
                                        Some(probe_timeout),
                                    )
                                    .await,
                                )
                            }
                        }
                        None => None,
                    }
                };
                let (primary_res, fallback_res) = tokio::join!(primary_fut, fallback_fut);

                let mut cooldown_updates = Vec::new();
                let mut rate_limit_updates: Vec<(bool, Duration)> = Vec::new();
                let mut proxy_non_transport = false;
                let record_rl = |via_proxy: bool,
                                 err: &BinanceNetError,
                                 hint: Option<Duration>,
                                 gate_skipped: bool,
                                 out: &mut Vec<(bool, Duration)>| {
                    if gate_skipped {
                        return;
                    }
                    if matches!(err, BinanceNetError::RateLimited(_)) {
                        out.push((via_proxy, hint.unwrap_or_else(|| Duration::from_millis(600))));
                    } else if matches!(err, BinanceNetError::BusinessBusy(_)) {
                        out.push((via_proxy, Duration::from_millis(600)));
                    }
                };
                let health = match primary_res {
                    Ok((_, latency_ms)) => {
                        cooldown_updates.push((primary_proxy, None));
                        if let Some(fb) = fallback_res {
                            match fb {
                                Ok(_) => cooldown_updates.push((true, None)),
                                Err((fb_err, fb_hint)) => {
                                    if !matches!(fb_err, BinanceNetError::Transport(_)) {
                                        proxy_non_transport = true;
                                    }
                                    record_rl(
                                        true,
                                        &fb_err,
                                        fb_hint,
                                        fallback_rate_limit_until.is_some(),
                                        &mut rate_limit_updates,
                                    );
                                    cooldown_updates.push((true, Some(fb_err)));
                                }
                            }
                        }
                        EndpointHealth {
                            base_url,
                            latency_ms: Some(latency_ms),
                            healthy: true,
                            via_proxy: primary_proxy,
                            last_error: None,
                        }
                    }
                    Err((primary_err, primary_hint)) => {
                        if primary_cooldown_until.is_none() {
                            cooldown_updates.push((primary_proxy, Some(primary_err.clone())));
                        }
                        record_rl(
                            primary_proxy,
                            &primary_err,
                            primary_hint,
                            primary_rate_limit_until.is_some(),
                            &mut rate_limit_updates,
                        );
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
                            Some(Err((fb_err, fb_hint))) => {
                                if !matches!(fb_err, BinanceNetError::Transport(_)) {
                                    proxy_non_transport = true;
                                }
                                if fallback_cooldown_until.is_none() {
                                    cooldown_updates.push((true, Some(fb_err.clone())));
                                }
                                record_rl(
                                    true,
                                    &fb_err,
                                    fb_hint,
                                    fallback_rate_limit_until.is_some(),
                                    &mut rate_limit_updates,
                                );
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
                            None => {
                                let err_msg = if non_win_missing_sys_proxy {
                                    format!(
                                        "未检测到系统代理（HTTP_PROXY/HTTPS_PROXY 或系统网络代理），当前按直连运行：{}",
                                        primary_err
                                    )
                                } else {
                                    primary_err.to_string()
                                };
                                EndpointHealth {
                                    base_url,
                                    latency_ms: None,
                                    healthy: false,
                                    via_proxy: primary_proxy,
                                    last_error: Some(err_msg),
                                }
                            }
                        }
                    }
                };
                (health, cooldown_updates, rate_limit_updates, proxy_non_transport)
            }
        });

        let probed = join_all(futures).await;
        let mut results = Vec::with_capacity(probed.len());
        let mut any_proxy_non_transport = false;
        for (health, cooldown_updates, rate_limit_updates, proxy_non_transport) in probed {
            if proxy_non_transport {
                any_proxy_non_transport = true;
            }
            for (via_proxy, err_opt) in cooldown_updates {
                match err_opt {
                    None => self.clear_cooldown(via_proxy),
                    Some(err) => {
                        self.set_cooldown_from_error(via_proxy, &err);
                    }
                }
            }
            for (via_proxy, dur) in rate_limit_updates {
                self.set_rate_limit_gate(via_proxy, dur);
            }
            results.push(health);
        }

        let mut guard = self.state.write().await;
        let seq_snapshot = self
            .last_outcome_seqs
            .read()
            .unwrap_or_else(|p| p.into_inner())
            .clone();
        for res in &mut results {
            let had_newer_failure = seq_snapshot
                .get(&res.base_url)
                .is_some_and(|&seq| seq > probe_start_seq);
            if had_newer_failure {
                if let Some(live) = guard.iter().find(|e| e.base_url == res.base_url && !e.healthy)
                {
                    *res = live.clone();
                }
            }
        }
        sort_health_entries(&mut results);

        let any_direct_healthy = results.iter().any(|r| r.healthy && !r.via_proxy);
        let any_proxy_healthy = results.iter().any(|r| r.healthy && r.via_proxy);
        let next_prefer_proxy = if primary_proxy || fallback_client.is_none() || any_direct_healthy
        {
            false
        } else if any_proxy_healthy {
            true
        } else if any_proxy_non_transport {
            self.prefer_fallback_proxy()
        } else {
            false
        };
        self.set_prefer_fallback_proxy(next_prefer_proxy);

        *guard = results.clone();
        results
    }

    pub async fn get_json(&self, path_and_query: &str) -> Result<serde_json::Value, BinanceNetError> {
        self.request_json_with_spec(
            RequestSpec {
                path_source: RequestPath::Static(path_and_query),
                post_body: None,
                extra_headers: None,
            },
        )
        .await
    }

    pub async fn get_json_with_headers(
        &self,
        path_and_query: &str,
        extra_headers: &[(&str, &str)],
    ) -> Result<serde_json::Value, BinanceNetError> {
        self.request_json_with_spec(
            RequestSpec {
                path_source: RequestPath::Static(path_and_query),
                post_body: None,
                extra_headers: Some(extra_headers),
            },
        )
        .await
    }

    /// Executes a signed/time-sensitive GET request where `build_path` is re-invoked before every
    /// mirror failover or 429 retry attempt so `timestamp` & HMAC signatures stay fresh.
    pub async fn get_json_with_signer<F>(
        &self,
        extra_headers: &[(&str, &str)],
        build_path: F,
    ) -> Result<serde_json::Value, BinanceNetError>
    where
        F: Fn() -> String + Send + Sync,
    {
        self.request_json_with_spec(RequestSpec {
            path_source: RequestPath::Dynamic(&build_path),
            post_body: None,
            extra_headers: Some(extra_headers),
        })
        .await
    }

    pub async fn post_json(
        &self,
        path_and_query: &str,
        body: &serde_json::Value,
    ) -> Result<serde_json::Value, BinanceNetError> {
        self.request_json_with_spec(
            RequestSpec {
                path_source: RequestPath::Static(path_and_query),
                post_body: Some(body),
                extra_headers: None,
            },
        )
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

        if let Some(until) = self.active_cooldown_until(target.via_proxy) {
            let rem_secs = until
                .saturating_duration_since(Instant::now())
                .as_secs()
                .max(1);
            return Err(ClientPassFailure::Endpoints {
                errors: vec![format!(
                    "当前出口 IP 冷却中（HTTP 418，剩余 {rem_secs} 秒），已跳过全部镜像"
                )],
                any_non_transport: true,
                any_throttle: false,
                retry_after_hint: None,
            });
        }

        for base_url in urls {
            if target.abort_if_proxy_preferred && self.prefer_fallback_proxy() {
                break;
            }
            if target.skip_loopback && base_url.starts_with("http://127.0.0.1") {
                continue;
            }
            if let Some(until) = self.active_cooldown_until(target.via_proxy) {
                let rem_secs = until
                    .saturating_duration_since(Instant::now())
                    .as_secs()
                    .max(1);
                any_non_transport = true;
                errors.push(format!(
                    "{base_url} -> 当前出口 IP 冷却中（HTTP 418，剩余 {rem_secs} 秒）"
                ));
                break;
            }
            let resolved_path = req.path_source.resolve();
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
                        resolved_path.as_ref(),
                        req.post_body,
                        req.extra_headers,
                    ) => res,
                }
            } else {
                Self::fetch_checked_with_headers(
                    target.client,
                    base_url,
                    resolved_path.as_ref(),
                    req.post_body,
                    req.extra_headers,
                )
                .await
            };
            let fetch_res = if req.path_source.is_dynamic()
                && matches!(fetch_res, Err((BinanceNetError::TimestampSkew(_), _)))
            {
                // Re-sign once immediately in case socket stall aged timestamp past recvWindow.
                let fresh_path = req.path_source.resolve();
                Self::fetch_checked_with_headers(
                    target.client,
                    base_url,
                    fresh_path.as_ref(),
                    req.post_body,
                    req.extra_headers,
                )
                .await
            } else {
                fetch_res
            };
            match fetch_res {
                Ok((json, latency_ms)) => {
                    self.clear_cooldown(target.via_proxy);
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
                        self.set_rate_limit_gate(target.via_proxy, Duration::from_millis(600));
                    }
                    let should_stop_pass = matches!(
                        err,
                        BinanceNetError::RateLimited(_) | BinanceNetError::IpBanned { .. }
                    );
                    self.set_cooldown_from_error(target.via_proxy, &err);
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
                        let delay = apply_backoff_jitter(
                            retry_after_hint.map(|h| base_delay.max(h)).unwrap_or(base_delay),
                        );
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

    async fn request_json_with_spec(
        &self,
        req: RequestSpec<'_>,
    ) -> Result<serde_json::Value, BinanceNetError> {
        self.refresh_system_proxy_if_changed_async(self.proxy_check_interval)
            .await;
        let (primary_client, primary_uses_proxy, fallback_proxy_client) = self.snapshot_clients();

        let urls: Vec<String> = {
            let guard = self.state.read().await;
            guard.iter().map(|e| e.base_url.clone()).collect()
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
        let seq = self.outcome_seq.fetch_add(1, Ordering::SeqCst) + 1;
        {
            let mut seq_guard = self
                .last_outcome_seqs
                .write()
                .unwrap_or_else(|p| p.into_inner());
            seq_guard.insert(base_url.to_string(), seq);
        }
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

#[cfg(test)]
mod proxy_client_tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    #[tokio::test]
    async fn test_proxy_http_clients_routes_custom_proxy_and_direct_first_fallback() {
        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        let proxy_hits = Arc::new(AtomicUsize::new(0));
        let hits_bg = proxy_hits.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                let h = hits_bg.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    h.fetch_add(1, Ordering::SeqCst);
                    let body = r#"{"ok":true}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let dead_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind dead");
        let dead_addr = dead_listener.local_addr().expect("dead addr");
        drop(dead_listener);
        let dead_url = format!("http://{dead_addr}/ping");

        // 1) CustomProxy routes HTTP request through proxy_addr
        let custom = ProxyHttpClients::build_with_sys_sig(
            &ProxyMode::CustomProxy {
                url: format!("http://{proxy_addr}"),
            },
            None,
            Duration::from_secs(3),
            None,
            true,
        )
        .expect("custom clients");
        let resp = custom
            .send_request_with_fallback(&dead_url, |c| c.get(&dead_url))
            .await
            .expect("custom proxy request succeeds");
        assert!(resp.status().is_success());
        assert_eq!(proxy_hits.load(Ordering::SeqCst), 1);

        // 2) DirectFirstAuto tries direct (fails on dead_addr) then falls back to system proxy
        let direct_fallback = ProxyHttpClients::build_with_sys_sig(
            &ProxyMode::DirectFirstAuto,
            Some(format!("http://{proxy_addr}")),
            Duration::from_secs(3),
            None,
            true,
        )
        .expect("direct+fallback clients");
        let resp2 = direct_fallback
            .send_request_with_fallback(&dead_url, |c| c.get(&dead_url))
            .await
            .expect("direct_first fallback succeeds");
        assert!(resp2.status().is_success());
        assert_eq!(proxy_hits.load(Ordering::SeqCst), 2);

        let body = direct_fallback
            .get_text_with_fallback(&dead_url)
            .await
            .expect("get_text_with_fallback must fall back on dead direct endpoint");
        assert!(body.contains("ok"));
        assert_eq!(proxy_hits.load(Ordering::SeqCst), 3);
    }

    #[tokio::test]
    async fn test_send_request_with_fallback_falls_back_on_get_451_403_but_not_post() {
        let primary_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind primary");
        let primary_addr = primary_listener.local_addr().expect("primary addr");
        let primary_hits = Arc::new(AtomicUsize::new(0));
        let p_hits = primary_hits.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = primary_listener.accept().await {
                let h = p_hits.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    h.fetch_add(1, Ordering::SeqCst);
                    let resp = "HTTP/1.1 451 Unavailable For Legal Reasons\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        let proxy_hits = Arc::new(AtomicUsize::new(0));
        let fb_hits = proxy_hits.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                let h = fb_hits.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    h.fetch_add(1, Ordering::SeqCst);
                    let body = r#"{"ok":true}"#;
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let clients = ProxyHttpClients::build_with_sys_sig(
            &ProxyMode::DirectFirstAuto,
            Some(format!("http://{proxy_addr}")),
            Duration::from_secs(3),
            None,
            true,
        )
        .expect("clients");

        let url = format!("http://{primary_addr}/test");
        let get_resp = clients
            .send_request_with_fallback(&url, |c| c.get(&url))
            .await
            .expect("GET 451 should fall back to proxy");
        assert_eq!(get_resp.status().as_u16(), 200);
        assert_eq!(proxy_hits.load(Ordering::SeqCst), 1);

        let post_resp = clients
            .send_request_with_fallback(&url, |c| c.post(&url).body("{}"))
            .await
            .expect("POST 451 should not double-send");
        assert_eq!(post_resp.status().as_u16(), 451);
        assert_eq!(proxy_hits.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn test_probe_all_respects_429_gate_and_preserves_prefer_fallback_on_proxy_418_429() {
        let direct_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind direct");
        let direct_addr = direct_listener.local_addr().expect("direct addr");
        let direct_hits = Arc::new(AtomicUsize::new(0));
        let d_hits = direct_hits.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = direct_listener.accept().await {
                let h = d_hits.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 2048];
                    let _ = s.read(&mut buf).await;
                    h.fetch_add(1, Ordering::SeqCst);
                    let resp = "HTTP/1.1 451 Unavailable For Legal Reasons\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let proxy_listener = TcpListener::bind("127.0.0.1:0").await.expect("bind proxy");
        let proxy_addr = proxy_listener.local_addr().expect("proxy addr");
        let proxy_hits = Arc::new(AtomicUsize::new(0));
        let p_hits = proxy_hits.clone();
        tokio::spawn(async move {
            while let Ok((mut s, _)) = proxy_listener.accept().await {
                let h = p_hits.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    h.fetch_add(1, Ordering::SeqCst);
                    let resp = "HTTP/1.1 429 Too Many Requests\r\nRetry-After: 5\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let mut pool = EndpointPool::new_with_fallback_proxy_for_test(
            vec![format!("http://{direct_addr}")],
            &format!("http://{proxy_addr}"),
            true,
            Duration::from_secs(2),
        )
        .expect("pool");
        pool.allow_loopback_fallback_for_test();

        let _ = pool.probe_all("/fapi/v1/time").await;
        assert!(
            pool.prefers_fallback_proxy(),
            "transient proxy 429 when direct is blocked must preserve prefer_fallback_proxy"
        );
        let hits_after_first_probe = proxy_hits.load(Ordering::SeqCst);
        assert_eq!(hits_after_first_probe, 1);

        // Second probe while 429 gate is active must NOT hit proxy again
        let _ = pool.probe_all("/fapi/v1/time").await;
        assert_eq!(
            proxy_hits.load(Ordering::SeqCst),
            hits_after_first_probe,
            "probe_all must respect active 429 rate_limit_until gate"
        );
    }

    #[test]
    fn test_shared_proxy_http_client_reuses_pool_until_proxy_mode_changes() {
        let shared = SharedProxyHttpClient::new();
        let a = shared
            .get_or_build(
                &ProxyMode::CustomProxy {
                    url: "http://127.0.0.1:17890".into(),
                },
                Duration::from_secs(5),
                None,
            )
            .expect("build a");
        let b = shared
            .get_or_build(
                &ProxyMode::CustomProxy {
                    url: "http://127.0.0.1:17890".into(),
                },
                Duration::from_secs(5),
                None,
            )
            .expect("reuse a");
        assert_eq!(a.proxy_mode(), b.proxy_mode());

        let c = shared
            .get_or_build(
                &ProxyMode::CustomProxy {
                    url: "http://127.0.0.1:17891".into(),
                },
                Duration::from_secs(5),
                None,
            )
            .expect("rebuild c");
        assert_ne!(a.proxy_mode(), c.proxy_mode());
    }

    #[tokio::test]
    async fn test_fail_closed_custom_proxy_pool_blocks_direct_requests_and_validates_schemes() {
        use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
        use tokio::io::AsyncWriteExt;

        assert!(validate_custom_proxy_url("SOCKS5H://alice:pw@127.0.0.1:1080").is_ok());
        assert!(validate_custom_proxy_url("socks://127.0.0.1:1080").is_err());

        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        let direct_hit = Arc::new(AtomicBool::new(false));
        let hit_flag = direct_hit.clone();
        let srv = tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                hit_flag.store(true, AtomicOrdering::SeqCst);
                let _ = sock
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
                    .await;
            }
        });

        let pool = EndpointPool::new_fail_closed_custom_proxy_with_cooldowns(
            vec![format!("http://{addr}")],
            Duration::from_secs(2),
            EgressCooldownRegistry::new(),
        )
        .expect("fail-closed pool");
        assert!(matches!(pool.proxy_mode(), ProxyMode::CustomProxy { .. }));
        let res = pool.get_json("/fapi/v1/time").await;
        assert!(res.is_err(), "fail-closed pool must fail request: {res:?}");
        assert!(
            !direct_hit.load(AtomicOrdering::SeqCst),
            "fail-closed pool must never bypass directly to target server"
        );
        srv.abort();
    }

    #[tokio::test]
    async fn test_http_clients_disable_redirects_to_prevent_header_and_ssrf_leaks() {
        use std::sync::atomic::{AtomicBool, Ordering as AtomicOrdering};
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let target_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind target");
        let target_addr = target_listener.local_addr().expect("target addr");
        let target_hit = Arc::new(AtomicBool::new(false));
        let target_hit_flag = target_hit.clone();
        let target_srv = tokio::spawn(async move {
            while let Ok((mut sock, _)) = target_listener.accept().await {
                let mut buf = [0u8; 2048];
                let _ = sock.read(&mut buf).await;
                target_hit_flag.store(true, AtomicOrdering::SeqCst);
                let _ = sock
                    .write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}")
                    .await;
                let _ = sock.shutdown().await;
            }
        });

        let redir_listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind redirector");
        let redir_addr = redir_listener.local_addr().expect("redir addr");
        let redir_srv = tokio::spawn(async move {
            while let Ok((mut sock, _)) = redir_listener.accept().await {
                let mut buf = [0u8; 2048];
                let _ = sock.read(&mut buf).await;
                let resp = format!(
                    "HTTP/1.1 302 Found\r\nLocation: http://{target_addr}/leak\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                );
                let _ = sock.write_all(resp.as_bytes()).await;
                let _ = sock.shutdown().await;
            }
        });

        let clients = ProxyHttpClients::build_with_sys_sig(
            &ProxyMode::DirectFirstAuto,
            None,
            Duration::from_secs(2),
            None,
            false,
        )
        .expect("clients");
        let resp = clients
            .primary
            .get(format!("http://{redir_addr}/start"))
            .send()
            .await
            .expect("302 response should return directly without following");
        assert_eq!(resp.status().as_u16(), 302);
        assert!(
            !target_hit.load(AtomicOrdering::SeqCst),
            "ProxyHttpClients must not follow HTTP redirects"
        );

        let pool = EndpointPool::new(
            vec![format!("http://{redir_addr}")],
            ProxyMode::DirectFirstAuto,
            Duration::from_secs(2),
        )
        .expect("pool");
        let pool_res = pool.get_json("/start").await;
        assert!(pool_res.is_err(), "EndpointPool 302 must fail without following");
        assert!(
            !target_hit.load(AtomicOrdering::SeqCst),
            "EndpointPool must not follow HTTP redirects"
        );

        target_srv.abort();
        redir_srv.abort();
    }
}

#[cfg(test)]
mod ua_tests {
    use super::{CLIENT_USER_AGENT, HTTP_BROWSER_USER_AGENT};

    #[test]
    fn user_agents_use_dynamic_package_version_and_bcm_terminal_brand() {
        let ver = env!("CARGO_PKG_VERSION");
        assert!(CLIENT_USER_AGENT.starts_with(&format!("BCM-Terminal/{ver} (")));
        assert!(HTTP_BROWSER_USER_AGENT.contains(&format!("BCM-Terminal/{ver}")));
        assert!(!HTTP_BROWSER_USER_AGENT.contains("BinanceCopyMonitor"));
        if cfg!(not(target_os = "windows")) {
            assert!(!HTTP_BROWSER_USER_AGENT.contains("Windows NT"));
        }
    }
}

#[cfg(test)]
mod cooldown_tests {
    use super::EgressCooldownRegistry;

    #[test]
    fn test_egress_cooldown_registry_evicts_expired_entries_on_set() {
        let reg = EgressCooldownRegistry::new();
        reg.set_cooldown("proxy:custom:http://127.0.0.1:9001", 0);
        std::thread::sleep(std::time::Duration::from_millis(2));
        reg.set_cooldown("proxy:custom:http://127.0.0.1:9002", 60);
        let guard = reg.entries.read().expect("read lock");
        assert_eq!(
            guard.len(),
            1,
            "expired cooldown entries must be purged when inserting new entries"
        );
        assert!(guard.contains_key("proxy:custom:http://127.0.0.1:9002"));
    }
}

#[cfg(test)]
mod macos_proxy_tests {
    use super::{parse_macos_scutil_proxy_output, MacosScutilProxy, ProxyHttpClients};
    use bcm_core::ProxyMode;
    use std::time::Duration;

    #[test]
    fn test_parse_macos_scutil_proxy_output_extracts_enabled_protocols_and_ignores_exceptions() {
        let sample = r#"
<dictionary> {
  ExceptionsList : <array> {
    0 : 127.0.0.1
    1 : localhost
    2 : *.local
  }
  FTPPassive : 1
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7891
  HTTPSProxy : 127.0.0.1
  ProxyAutoConfigEnable : 0
  SOCKSEnable : 1
  SOCKSPort : 7892
  SOCKSProxy : 127.0.0.1
}
"#;
        let parsed = parse_macos_scutil_proxy_output(sample).expect("enabled proxy should parse");
        assert_eq!(
            parsed,
            MacosScutilProxy {
                https: Some(("127.0.0.1".into(), 7891)),
                http: Some(("127.0.0.1".into(), 7890)),
                socks: Some(("127.0.0.1".into(), 7892)),
                pac_url: None,
            }
        );
        assert_eq!(
            parsed.signature().as_deref(),
            Some("https=127.0.0.1:7891|http=127.0.0.1:7890|socks=127.0.0.1:7892")
        );

        let disabled = r#"
<dictionary> {
  FTPPassive : 1
  HTTPEnable : 0
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 0
  HTTPSPort : 7890
  HTTPSProxy : 127.0.0.1
  ProxyAutoConfigEnable : 0
  SOCKSEnable : 0
}
"#;
        assert!(parse_macos_scutil_proxy_output(disabled).is_none());

        let bad_host = r#"
<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : http://127.0.0.1
}
"#;
        assert!(parse_macos_scutil_proxy_output(bad_host).is_none());
    }

    #[tokio::test]
    async fn test_proxy_http_clients_system_proxy_without_sig_preserves_native_proxy_lookup() {
        // When explicit_proxy_url=false and sys_sig=None (e.g. OS native SCDynamicStore path),
        // ProxyHttpClients must NOT call `.no_proxy()`, so OS/env proxies are still honored.
        let clients = ProxyHttpClients::build_with_sys_sig(
            &ProxyMode::SystemProxy,
            None,
            Duration::from_secs(2),
            None,
            false,
        )
        .expect("SystemProxy clients");
        assert!(clients.fallback.is_none());
    }
}

pub mod copy;
pub mod futures;
pub mod personal;
pub use copy::*;
pub use futures::*;
pub use personal::*;

use serde::{Deserialize, Serialize};
#[cfg(feature = "ts-export")]
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub enum ThemeMode {
    #[default]
    Dark,
    Light,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ProxyMode {
    #[default]
    DirectFirstAuto,
    SystemProxy,
    CustomProxy { url: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub enum AlertSeverity {
    Info,
    Important,
    CriticalPhone,
}

impl AlertSeverity {
    pub fn label_zh(&self) -> &'static str {
        match self {
            Self::Info => "普通提醒",
            Self::Important => "重要异动",
            Self::CriticalPhone => "紧急强提醒（电话）",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub enum AlertCategory {
    TraderAction,
    MarketAnomaly,
    SquarePost,
    SystemTest,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[serde(default)]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct AlertEvent {
    pub id: String,
    pub category: AlertCategory,
    pub severity: AlertSeverity,
    pub cooldown_key: String,
    pub title: String,
    pub summary: String,
    pub symbol: Option<String>,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub timestamp_ms: i64,
}

impl Default for AlertEvent {
    fn default() -> Self {
        Self {
            id: String::new(),
            category: AlertCategory::MarketAnomaly,
            severity: AlertSeverity::Info,
            cooldown_key: String::new(),
            title: String::new(),
            summary: String::new(),
            symbol: None,
            timestamp_ms: 0,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct TickerTick {
    pub symbol: String,
    pub last_price: f64,
    pub open_price: f64,
    pub high_price: f64,
    pub low_price: f64,
    pub quote_volume: f64,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub event_time_ms: i64,
}

impl TickerTick {
    pub fn price_change_pct(&self) -> f64 {
        if self.open_price <= 0.0 || !self.open_price.is_finite() || !self.last_price.is_finite() {
            return 0.0;
        }
        (self.last_price - self.open_price) / self.open_price * 100.0
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct EndpointHealth {
    pub base_url: String,
    #[cfg_attr(feature = "ts-export", ts(type = "number | null"))]
    pub latency_ms: Option<u64>,
    pub healthy: bool,
    #[serde(default)]
    pub via_proxy: bool,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[cfg_attr(feature = "ts-export", ts(export))]
pub enum VoicePhoneProvider {
    #[default]
    PushPlusVoice,
    Miaotixing,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "ts-export", derive(TS))]
#[serde(default)]
#[cfg_attr(feature = "ts-export", ts(export))]
pub struct AppSettings {
    pub theme: ThemeMode,
    pub proxy_mode: ProxyMode,
    #[cfg_attr(feature = "ts-export", ts(type = "number"))]
    pub phone_cooldown_secs: u64,
    pub tts_enabled: bool,
    pub popup_enabled: bool,
    pub feishu_enabled: bool,
    pub wechat_pushplus_enabled: bool,
    pub wxpusher_enabled: bool,
    pub voice_phone_provider: VoicePhoneProvider,
    pub voice_phone_enabled: bool,
    pub personal_readonly_api_enabled: bool,
    #[serde(default)]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub ntfy_enabled: Option<bool>,
    #[serde(default)]
    #[cfg_attr(feature = "ts-export", ts(optional))]
    pub alert_sound_mode: Option<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: ThemeMode::Dark,
            proxy_mode: ProxyMode::DirectFirstAuto,
            phone_cooldown_secs: 300,
            tts_enabled: true,
            popup_enabled: false,
            feishu_enabled: false,
            wechat_pushplus_enabled: false,
            wxpusher_enabled: false,
            voice_phone_provider: VoicePhoneProvider::PushPlusVoice,
            voice_phone_enabled: false,
            personal_readonly_api_enabled: false,
            ntfy_enabled: Some(false),
            alert_sound_mode: Some("chime_and_voice".into()),
        }
    }
}

pub fn redact_secret(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "<empty>".to_string();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() <= 8 {
        return "****".to_string();
    }
    let prefix: String = chars[..4].iter().collect();
    let suffix: String = chars[chars.len() - 4..].iter().collect();
    format!("{prefix}****{suffix}")
}

/// Returns true only for `localhost`, `127.0.0.0/8`, or `::1` loopback hosts.
pub fn is_loopback_host(host: &str) -> bool {
    let normalized = host.trim().trim_start_matches('[').trim_end_matches(']');
    if normalized.eq_ignore_ascii_case("localhost") {
        return true;
    }
    normalized
        .parse::<std::net::IpAddr>()
        .map(|ip| ip.is_loopback())
        .unwrap_or(false)
}

/// Enforces `https://` for remote custom endpoints while allowing `http://` only on loopback hosts.
pub fn validate_https_or_loopback_parts(
    scheme: &str,
    host: Option<&str>,
    has_userinfo: bool,
    field_label: &str,
) -> Result<(), String> {
    if has_userinfo {
        return Err(format!("{field_label} 不允许在 URL 中包含用户名或密码"));
    }
    let Some(host_str) = host.map(str::trim).filter(|s| !s.is_empty()) else {
        return Err(format!("{field_label} 缺少有效主机名"));
    };
    match scheme.to_ascii_lowercase().as_str() {
        "https" => Ok(()),
        "http" if is_loopback_host(host_str) => Ok(()),
        "http" => Err(format!(
            "{field_label} 非本地回环地址仅允许使用 https:// 协议"
        )),
        _ => Err(format!(
            "{field_label} 仅支持 https://（或本地回环 http://）协议"
        )),
    }
}

/// Redacts embedded `user:pass@` credentials in a URL while preserving scheme, host, port, and path.
pub fn redact_url_userinfo(raw: &str) -> String {
    let trimmed = raw.trim();
    let Some(scheme_idx) = trimmed.find("://") else {
        return trimmed.to_string();
    };
    let after_scheme = &trimmed[scheme_idx + 3..];
    let authority_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..authority_end];
    let Some(at_idx) = authority.rfind('@') else {
        return trimmed.to_string();
    };
    let prefix = &trimmed[..scheme_idx + 3];
    let rest_of_authority = &authority[at_idx + 1..];
    let suffix = &after_scheme[authority_end..];
    format!("{prefix}***@{rest_of_authority}{suffix}")
}

/// Returns true when the URL authority carries the redacted `***@` userinfo placeholder.
pub fn url_has_redacted_userinfo(raw: &str) -> bool {
    let trimmed = raw.trim();
    let Some(scheme_idx) = trimmed.find("://") else {
        return false;
    };
    let after_scheme = &trimmed[scheme_idx + 3..];
    let authority_end = after_scheme
        .find(['/', '?', '#'])
        .unwrap_or(after_scheme.len());
    let authority = &after_scheme[..authority_end];
    let Some(at_idx) = authority.rfind('@') else {
        return false;
    };
    let userinfo = &authority[..at_idx];
    userinfo == "***" || userinfo == "***:***"
}

/// Validates custom proxy URL scheme, host, and prohibits plaintext credentials over remote `http://`.
pub fn validate_proxy_url_security(
    scheme: &str,
    host: Option<&str>,
    has_userinfo: bool,
) -> Result<(), String> {
    let lower_scheme = scheme.to_ascii_lowercase();
    if !matches!(
        lower_scheme.as_str(),
        "http" | "https" | "socks5" | "socks5h"
    ) {
        return Err("自定义代理地址必须以 http://、https://、socks5:// 或 socks5h:// 开头".into());
    }
    let Some(host_str) = host.map(str::trim).filter(|s| !s.is_empty()) else {
        return Err("自定义代理地址缺少有效主机名".into());
    };
    if lower_scheme == "http" && has_userinfo && !is_loopback_host(host_str) {
        return Err(
            "远程明文 http:// 代理不允许携带用户名或密码凭据，请改用 https:// 代理或移除凭据".into(),
        );
    }
    Ok(())
}

/// Sanitizes error strings before returning them to the UI so proxy credentials and local file paths never leak.
pub fn sanitize_error_for_ui(raw: &str) -> String {
    let mut tokens: Vec<String> = Vec::new();
    for token in raw.split_whitespace() {
        let trimmed_token = token
            .trim_start_matches(['"', '\'', '(', '[', '{'])
            .trim_end_matches(['"', '\'', ')', ']', '}', ',', ';']);
        let cleaned = if trimmed_token.contains("://") {
            redact_url_userinfo(trimmed_token)
        } else {
            trimmed_token.to_string()
        };
        let lower = cleaned.to_ascii_lowercase();
        let is_win_path = cleaned.len() >= 3
            && cleaned.as_bytes()[0].is_ascii_alphabetic()
            && cleaned.as_bytes()[1] == b':'
            && (cleaned.as_bytes()[2] == b'\\' || cleaned.as_bytes()[2] == b'/');
        let is_unix_path = lower.starts_with("/users/")
            || lower.starts_with("/home/")
            || lower.starts_with("/data/")
            || lower.starts_with("/tmp/")
            || lower.starts_with("/var/")
            || lower.starts_with("/private/");
        if is_win_path || is_unix_path {
            tokens.push("[本地路径已脱敏]".to_string());
        } else {
            tokens.push(if token.contains("://") {
                redact_url_userinfo(token)
            } else {
                token.to_string()
            });
        }
    }
    let joined = tokens.join(" ");
    if joined.trim().is_empty() {
        "请稍后重试或检查网络配置".to_string()
    } else {
        joined
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_ticker_price_change_pct_handles_normal_and_zero_open() {
        let tick = TickerTick {
            symbol: "BTCUSDT".into(),
            last_price: 96420.0,
            open_price: 93000.0,
            high_price: 96880.0,
            low_price: 92900.0,
            quote_volume: 1_500_000_000.0,
            event_time_ms: 1_700_000_000_000,
        };
        assert!((tick.price_change_pct() - 3.677419).abs() < 1e-4);

        let zero = TickerTick {
            open_price: 0.0,
            ..tick
        };
        assert_eq!(zero.price_change_pct(), 0.0);
    }

    #[test]
    fn test_redact_secret_never_exposes_short_or_long_tokens() {
        assert_eq!(redact_secret(""), "<empty>");
        assert_eq!(redact_secret("abcd1234"), "****");
        assert_eq!(redact_secret("pp_live_9876543210abcdef"), "pp_l****cdef");
    }

    #[test]
    fn test_default_settings_match_spec_defaults() {
        let s = AppSettings::default();
        assert_eq!(s.theme, ThemeMode::Dark);
        assert_eq!(s.proxy_mode, ProxyMode::DirectFirstAuto);
        assert_eq!(s.phone_cooldown_secs, 300);
        assert!(!s.popup_enabled);
    }

    #[test]
    fn test_app_settings_deserializes_partial_json_with_serde_default() {
        let partial = r#"{"theme":"Light"}"#;
        let parsed: AppSettings =
            serde_json::from_str(partial).expect("partial AppSettings JSON must deserialize");
        assert_eq!(parsed.theme, ThemeMode::Light);
        assert_eq!(parsed.phone_cooldown_secs, 300);
        assert!(!parsed.personal_readonly_api_enabled);
    }

    #[test]
    fn test_validate_https_or_loopback_parts_enforces_https_for_remote_hosts() {
        assert!(validate_https_or_loopback_parts("https", Some("open.feishu.cn"), false, "url").is_ok());
        assert!(validate_https_or_loopback_parts("http", Some("localhost"), false, "url").is_ok());
        assert!(validate_https_or_loopback_parts("http", Some("127.0.0.1"), false, "url").is_ok());
        assert!(validate_https_or_loopback_parts("http", Some("[::1]"), false, "url").is_ok());

        assert!(validate_https_or_loopback_parts("http", Some("open.feishu.cn"), false, "url").is_err());
        assert!(validate_https_or_loopback_parts("http", Some("localhost.evil.com"), false, "url").is_err());
        assert!(validate_https_or_loopback_parts("http", Some("169.254.169.254"), false, "url").is_err());
        assert!(validate_https_or_loopback_parts("ftp", Some("127.0.0.1"), false, "url").is_err());
        assert!(validate_https_or_loopback_parts("https", None, false, "url").is_err());
        assert!(validate_https_or_loopback_parts("https", Some("open.feishu.cn"), true, "url").is_err());
    }

    #[test]
    fn test_redact_url_userinfo_and_proxy_security_and_error_sanitization() {
        assert_eq!(
            redact_url_userinfo("https://alice:s3cr3t@proxy.example.com:8443/path?x=1"),
            "https://***@proxy.example.com:8443/path?x=1"
        );
        assert_eq!(
            redact_url_userinfo("http://127.0.0.1:7890"),
            "http://127.0.0.1:7890"
        );
        assert_eq!(
            redact_url_userinfo("socks5://user%40name:p@ss@127.0.0.1:1080"),
            "socks5://***@127.0.0.1:1080"
        );

        assert!(validate_proxy_url_security("http", Some("proxy.example.com"), true).is_err());
        assert!(validate_proxy_url_security("http", Some("127.0.0.1"), true).is_ok());
        assert!(validate_proxy_url_security("http", Some("proxy.example.com"), false).is_ok());
        assert!(validate_proxy_url_security("https", Some("proxy.example.com"), true).is_ok());
        assert!(validate_proxy_url_security("socks5", Some("proxy.example.com"), true).is_ok());
        assert!(validate_proxy_url_security("socks5h", Some("proxy.example.com"), true).is_ok());
        assert!(validate_proxy_url_security("socks", Some("proxy.example.com"), true).is_err());

        assert!(url_has_redacted_userinfo("https://***@proxy.example.com:8443"));
        assert!(!url_has_redacted_userinfo("https://alice:pw@proxy.example.com:8443"));

        let win_dir = "Users";
        let unix_dir = "home";
        let raw_msg = format!(
            r#"io error at "C:\{win_dir}\alice\AppData\Local\bcm\file.tmp" via https://bob:pw@proxy.example.com:8443 and ('/{unix_dir}/alice/secret')"#
        );
        let sanitized = sanitize_error_for_ui(&raw_msg);
        assert!(!sanitized.contains("alice"));
        assert!(!sanitized.contains("bob"));
        assert!(!sanitized.contains("pw"));
        assert!(!sanitized.contains(win_dir));
        assert!(!sanitized.contains(unix_dir));
        assert!(sanitized.contains("https://***@proxy.example.com:8443"));
    }
}

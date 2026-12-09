pub mod copy;
pub mod futures;
pub mod personal;
pub use copy::*;
pub use futures::*;
pub use personal::*;

use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum ThemeMode {
    #[default]
    Dark,
    Light,
}

#[derive(Debug, Clone, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ProxyMode {
    #[default]
    DirectFirstAuto,
    SystemProxy,
    CustomProxy { url: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum AlertCategory {
    TraderAction,
    MarketAnomaly,
    SquarePost,
    SystemTest,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export)]
pub struct AlertEvent {
    pub id: String,
    pub category: AlertCategory,
    pub severity: AlertSeverity,
    pub cooldown_key: String,
    pub title: String,
    pub summary: String,
    pub symbol: Option<String>,
    #[ts(type = "number")]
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

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct TickerTick {
    pub symbol: String,
    pub last_price: f64,
    pub open_price: f64,
    pub high_price: f64,
    pub low_price: f64,
    pub quote_volume: f64,
    #[ts(type = "number")]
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

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct EndpointHealth {
    pub base_url: String,
    #[ts(type = "number | null")]
    pub latency_ms: Option<u64>,
    pub healthy: bool,
    #[serde(default)]
    pub via_proxy: bool,
    pub last_error: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, TS)]
#[ts(export)]
pub enum VoicePhoneProvider {
    #[default]
    PushPlusVoice,
    Miaotixing,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(default)]
#[ts(export)]
pub struct AppSettings {
    pub theme: ThemeMode,
    pub proxy_mode: ProxyMode,
    #[ts(type = "number")]
    pub phone_cooldown_secs: u64,
    pub tts_enabled: bool,
    pub popup_enabled: bool,
    pub feishu_enabled: bool,
    pub wechat_pushplus_enabled: bool,
    pub wxpusher_enabled: bool,
    pub voice_phone_provider: VoicePhoneProvider,
    pub voice_phone_enabled: bool,
    pub personal_readonly_api_enabled: bool,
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
}

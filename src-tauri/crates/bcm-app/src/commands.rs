use bcm_binance::{EndpointPool, DEFAULT_FAPI_ENDPOINTS};
use bcm_core::{
    redact_secret, AlertCategory, AlertEvent, AlertSeverity, AppSettings, EndpointHealth,
    TickerTick,
};
use bcm_notify::{ChannelKind, ChannelSecrets, DispatchOutcome, NotificationBus};
use bcm_storage::{DpapiCipher, Storage, StoredAlertRecord};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::RwLock;
use tokio_util::sync::CancellationToken;

const ALLOWED_SECRET_KEYS: &[&str] = &[
    "feishu_webhook",
    "pushplus_token",
    "wxpusher_app_token",
    "wxpusher_uid",
    "miaotixing_id",
];

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SecretStatus {
    pub has_feishu_webhook: bool,
    pub has_pushplus_token: bool,
    pub has_wxpusher_app_token: bool,
    pub has_wxpusher_uid: bool,
    pub has_miaotixing_id: bool,
    pub feishu_webhook_masked: String,
    pub pushplus_token_masked: String,
    pub wxpusher_app_token_masked: String,
    pub wxpusher_uid_masked: String,
    pub miaotixing_id_masked: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TestChannelResult {
    pub ok: bool,
    pub message: String,
}

pub struct AppCoreState {
    pub storage: Arc<Storage>,
    pub endpoint_pool: RwLock<Arc<EndpointPool>>,
    pub notify_bus: Arc<NotificationBus>,
    pub latest_ticks: Arc<RwLock<HashMap<String, TickerTick>>>,
    pub shutdown: CancellationToken,
}

impl AppCoreState {
    pub fn open_at(db_path: &Path) -> Result<Self, String> {
        let storage =
            Arc::new(Storage::open(db_path, Arc::new(DpapiCipher)).map_err(|e| e.to_string())?);
        Self::from_storage(storage)
    }

    pub fn new_in_memory() -> Result<Self, String> {
        let storage = Arc::new(
            Storage::open_in_memory(Arc::new(DpapiCipher)).map_err(|e| e.to_string())?,
        );
        Self::from_storage(storage)
    }

    fn from_storage(storage: Arc<Storage>) -> Result<Self, String> {
        let settings = storage.load_settings().map_err(|e| e.to_string())?;
        let endpoints: Vec<String> = DEFAULT_FAPI_ENDPOINTS
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        let pool = EndpointPool::new(endpoints, settings.proxy_mode, Duration::from_secs(4))
            .map_err(|e| e.to_string())?;

        Ok(Self {
            storage,
            endpoint_pool: RwLock::new(Arc::new(pool)),
            notify_bus: Arc::new(NotificationBus::new_default()),
            latest_ticks: Arc::new(RwLock::new(HashMap::new())),
            shutdown: CancellationToken::new(),
        })
    }

    pub fn get_settings_sync(&self) -> Result<AppSettings, String> {
        self.storage.load_settings().map_err(|e| e.to_string())
    }

    pub fn save_settings_sync(&self, settings: AppSettings) -> Result<(), String> {
        self.storage
            .save_settings(&settings)
            .map_err(|e| e.to_string())
    }

    pub fn save_secret_sync(&self, key: &str, value: &str) -> Result<(), String> {
        if !ALLOWED_SECRET_KEYS.contains(&key) {
            return Err(format!("unsupported secret key: {key}"));
        }
        let trimmed = value.trim();
        if trimmed.is_empty() {
            self.storage
                .delete_secret(key)
                .map_err(|e| e.to_string())
        } else {
            self.storage
                .set_secret(key, trimmed)
                .map_err(|e| e.to_string())
        }
    }

    pub fn load_channel_secrets_sync(&self) -> Result<ChannelSecrets, String> {
        let get = |k: &str| self.storage.get_secret(k).map_err(|e| e.to_string());
        Ok(ChannelSecrets {
            feishu_webhook_url: get("feishu_webhook")?,
            pushplus_token: get("pushplus_token")?,
            wxpusher_app_token: get("wxpusher_app_token")?,
            wxpusher_uid: get("wxpusher_uid")?,
            miaotixing_id: get("miaotixing_id")?,
        })
    }

    pub fn get_secret_status_sync(&self) -> Result<SecretStatus, String> {
        let secrets = self.load_channel_secrets_sync()?;
        let mask_opt = |opt: &Option<String>| -> (bool, String) {
            match opt.as_deref() {
                Some(raw) if !raw.trim().is_empty() => (true, redact_secret(raw)),
                _ => (false, "<empty>".to_string()),
            }
        };
        let (has_feishu_webhook, feishu_webhook_masked) = mask_opt(&secrets.feishu_webhook_url);
        let (has_pushplus_token, pushplus_token_masked) = mask_opt(&secrets.pushplus_token);
        let (has_wxpusher_app_token, wxpusher_app_token_masked) =
            mask_opt(&secrets.wxpusher_app_token);
        let (has_wxpusher_uid, wxpusher_uid_masked) = mask_opt(&secrets.wxpusher_uid);
        let (has_miaotixing_id, miaotixing_id_masked) = mask_opt(&secrets.miaotixing_id);

        Ok(SecretStatus {
            has_feishu_webhook,
            has_pushplus_token,
            has_wxpusher_app_token,
            has_wxpusher_uid,
            has_miaotixing_id,
            feishu_webhook_masked,
            pushplus_token_masked,
            wxpusher_app_token_masked,
            wxpusher_uid_masked,
            miaotixing_id_masked,
        })
    }

    pub fn list_alerts_sync(&self, limit: usize) -> Result<Vec<StoredAlertRecord>, String> {
        self.storage
            .list_alerts(limit.clamp(1, 200))
            .map_err(|e| e.to_string())
    }

    pub async fn dispatch_and_record_alert(
        &self,
        event: &AlertEvent,
    ) -> Result<DispatchOutcome, String> {
        let settings = self.get_settings_sync()?;
        let secrets = self.load_channel_secrets_sync()?;
        let outcome = self.notify_bus.dispatch(event, &settings, &secrets).await;
        let delivered_names: Vec<String> = outcome
            .delivered
            .iter()
            .map(|c| format!("{c:?}"))
            .collect();
        self.storage
            .append_alert(event, &delivered_names)
            .map_err(|e| e.to_string())?;
        Ok(outcome)
    }

    pub async fn dispatch_and_record_demo_alert(
        &self,
    ) -> Result<(AlertEvent, DispatchOutcome), String> {
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let ev = AlertEvent {
            id: format!("demo-{now_ms}"),
            category: AlertCategory::SystemTest,
            severity: AlertSeverity::CriticalPhone,
            cooldown_key: "DEMO:BTCUSDT".into(),
            title: "BTCUSDT 重点信号置顶与语音联动演示".into(),
            summary: "带单员建仓 / 短线精灵急跌触发时将置顶弹出并按配置拨打国内直呼语音电话。".into(),
            symbol: Some("BTCUSDT".into()),
            timestamp_ms: now_ms,
        };
        let outcome = self.dispatch_and_record_alert(&ev).await?;
        Ok((ev, outcome))
    }
}

#[tauri::command]
pub async fn get_settings(state: State<'_, Arc<AppCoreState>>) -> Result<AppSettings, String> {
    state.get_settings_sync()
}

#[tauri::command]
pub async fn save_settings(
    settings: AppSettings,
    state: State<'_, Arc<AppCoreState>>,
) -> Result<(), String> {
    state.save_settings_sync(settings.clone())?;
    let endpoints: Vec<String> = DEFAULT_FAPI_ENDPOINTS
        .iter()
        .map(|s| (*s).to_string())
        .collect();
    if let Ok(new_pool) = EndpointPool::new(endpoints, settings.proxy_mode, Duration::from_secs(4))
    {
        let mut guard = state.endpoint_pool.write().await;
        *guard = Arc::new(new_pool);
    }
    Ok(())
}

#[tauri::command]
pub async fn save_secret(
    key: String,
    value: String,
    state: State<'_, Arc<AppCoreState>>,
) -> Result<(), String> {
    state.save_secret_sync(&key, &value)
}

#[tauri::command]
pub async fn get_secret_status(
    state: State<'_, Arc<AppCoreState>>,
) -> Result<SecretStatus, String> {
    state.get_secret_status_sync()
}

#[tauri::command]
pub async fn test_channel(
    kind: ChannelKind,
    state: State<'_, Arc<AppCoreState>>,
) -> Result<TestChannelResult, String> {
    let secrets = state.load_channel_secrets_sync()?;
    match state.notify_bus.send_test(kind, &secrets).await {
        Ok(()) => Ok(TestChannelResult {
            ok: true,
            message: format!("{kind:?} 测试消息/语音电话拨号请求已成功送达"),
        }),
        Err(err) => Ok(TestChannelResult {
            ok: false,
            message: format!("{kind:?} 测试未通过：{err}"),
        }),
    }
}

#[tauri::command]
pub async fn probe_endpoints(
    state: State<'_, Arc<AppCoreState>>,
) -> Result<Vec<EndpointHealth>, String> {
    let pool = state.endpoint_pool.read().await.clone();
    Ok(pool.probe_all("/fapi/v1/time").await)
}

#[tauri::command]
pub async fn list_alerts(
    limit: usize,
    state: State<'_, Arc<AppCoreState>>,
) -> Result<Vec<StoredAlertRecord>, String> {
    state.list_alerts_sync(limit)
}

#[tauri::command]
pub async fn get_initial_ticks(
    state: State<'_, Arc<AppCoreState>>,
) -> Result<Vec<TickerTick>, String> {
    let guard = state.latest_ticks.read().await;
    Ok(guard.values().cloned().collect())
}

#[tauri::command]
pub async fn trigger_demo_alert(
    app: AppHandle,
    state: State<'_, Arc<AppCoreState>>,
) -> Result<DispatchOutcome, String> {
    let settings = state.get_settings_sync()?;
    let (ev, outcome) = state.dispatch_and_record_demo_alert().await?;
    let _ = app.emit("alert-event", &ev);

    if settings.popup_enabled {
        if let Some(overlay) = app.get_webview_window("alert-overlay") {
            let _ = overlay.show();
            let overlay_clone = overlay.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(6)).await;
                let _ = overlay_clone.hide();
            });
        }
    }

    Ok(outcome)
}

#[cfg(test)]
mod tests {
    use super::*;
    use bcm_core::ThemeMode;

    #[test]
    fn test_save_settings_and_secret_masking_state() {
        let state = AppCoreState::new_in_memory().expect("in-memory app state");

        let next = AppSettings {
            theme: ThemeMode::Light,
            voice_phone_enabled: true,
            ..AppSettings::default()
        };
        state
            .save_settings_sync(next.clone())
            .expect("save settings");
        assert_eq!(state.get_settings_sync().expect("get settings"), next);

        state
            .save_secret_sync("pushplus_token", "pp_tok_secret_1234")
            .expect("save secret");

        let status = state.get_secret_status_sync().expect("secret status");
        assert!(status.has_pushplus_token);
        assert_eq!(status.pushplus_token_masked, "pp_t****1234");
        assert!(!status.pushplus_token_masked.contains("secret"));
    }

    #[tokio::test]
    async fn test_trigger_demo_alert_persists_to_alert_logs() {
        let state = AppCoreState::new_in_memory().expect("in-memory app state");
        let (ev, _outcome) = state
            .dispatch_and_record_demo_alert()
            .await
            .expect("dispatch demo");

        let logs = state.list_alerts_sync(10).expect("list alerts");
        assert_eq!(logs.len(), 1);
        assert_eq!(logs[0].event.id, ev.id);
    }
}

pub mod dpapi;

pub use dpapi::DpapiCipher;

use bcm_core::{AlertEvent, AppSettings};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use thiserror::Error;
use ts_rs::TS;

#[derive(Debug, Clone, PartialEq, Eq, Error)]
pub enum StorageError {
    #[error("sqlite operation failed: {0}")]
    Sqlite(String),
    #[error("json serialization failed: {0}")]
    Json(String),
    #[error("failed to encrypt secret")]
    SecretEncryptFailed,
    #[error("failed to decrypt stored secret")]
    SecretDecryptFailed,
}

pub trait SecretCipher: Send + Sync {
    fn seal(&self, plaintext: &[u8]) -> Result<Vec<u8>, StorageError>;
    fn open(&self, ciphertext: &[u8]) -> Result<Vec<u8>, StorageError>;
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, TS)]
#[ts(export)]
pub struct StoredAlertRecord {
    pub event: AlertEvent,
    pub delivered_channels: Vec<String>,
}

pub struct Storage {
    conn: Mutex<Connection>,
    cipher: Arc<dyn SecretCipher>,
}

impl Storage {
    pub fn open(db_path: &Path, cipher: Arc<dyn SecretCipher>) -> Result<Self, StorageError> {
        if let Some(parent) = db_path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .map_err(|e| StorageError::Sqlite(format!("create db parent dir: {e}")))?;
            }
        }
        let conn =
            Connection::open(db_path).map_err(|e| StorageError::Sqlite(e.to_string()))?;
        Self::init_connection(conn, cipher)
    }

    pub fn open_in_memory(cipher: Arc<dyn SecretCipher>) -> Result<Self, StorageError> {
        let conn =
            Connection::open_in_memory().map_err(|e| StorageError::Sqlite(e.to_string()))?;
        Self::init_connection(conn, cipher)
    }

    fn init_connection(
        conn: Connection,
        cipher: Arc<dyn SecretCipher>,
    ) -> Result<Self, StorageError> {
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS kv_settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS secrets (
                key TEXT PRIMARY KEY,
                ciphertext BLOB NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS alert_logs (
                id TEXT PRIMARY KEY,
                timestamp_ms INTEGER NOT NULL,
                event_json TEXT NOT NULL,
                channels_json TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_alert_logs_timestamp_desc
                ON alert_logs (timestamp_ms DESC);
            ",
        )
        .map_err(|e| StorageError::Sqlite(e.to_string()))?;

        Ok(Self {
            conn: Mutex::new(conn),
            cipher,
        })
    }

    fn lock_conn(&self) -> Result<std::sync::MutexGuard<'_, Connection>, StorageError> {
        self.conn
            .lock()
            .map_err(|_| StorageError::Sqlite("storage mutex poisoned".into()))
    }

    pub fn load_settings(&self) -> Result<AppSettings, StorageError> {
        let conn = self.lock_conn()?;
        let row: Option<String> = conn
            .query_row("SELECT json FROM kv_settings WHERE id = 1", [], |r| r.get(0))
            .optional()
            .map_err(|e| StorageError::Sqlite(e.to_string()))?;
        match row {
            Some(raw) => serde_json::from_str(&raw).map_err(|e| StorageError::Json(e.to_string())),
            None => Ok(AppSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), StorageError> {
        let raw = serde_json::to_string(settings).map_err(|e| StorageError::Json(e.to_string()))?;
        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT INTO kv_settings (id, json) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET json = excluded.json",
            params![raw],
        )
        .map_err(|e| StorageError::Sqlite(e.to_string()))?;
        Ok(())
    }

    pub fn set_secret(&self, key: &str, plaintext: &str) -> Result<(), StorageError> {
        let sealed = self.cipher.seal(plaintext.as_bytes())?;
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT INTO secrets (key, ciphertext, updated_at) VALUES (?1, ?2, ?3)
             ON CONFLICT(key) DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at",
            params![key, sealed, now_ms],
        )
        .map_err(|e| StorageError::Sqlite(e.to_string()))?;
        Ok(())
    }

    pub fn get_secret(&self, key: &str) -> Result<Option<String>, StorageError> {
        let conn = self.lock_conn()?;
        let row: Option<Vec<u8>> = conn
            .query_row(
                "SELECT ciphertext FROM secrets WHERE key = ?1",
                params![key],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| StorageError::Sqlite(e.to_string()))?;
        drop(conn);

        match row {
            None => Ok(None),
            Some(cipher_bytes) => {
                let plain_bytes = self.cipher.open(&cipher_bytes)?;
                String::from_utf8(plain_bytes)
                    .map(Some)
                    .map_err(|_| StorageError::SecretDecryptFailed)
            }
        }
    }

    pub fn delete_secret(&self, key: &str) -> Result<(), StorageError> {
        let conn = self.lock_conn()?;
        conn.execute("DELETE FROM secrets WHERE key = ?1", params![key])
            .map_err(|e| StorageError::Sqlite(e.to_string()))?;
        Ok(())
    }

    pub fn append_alert(
        &self,
        event: &AlertEvent,
        delivered_channels: &[String],
    ) -> Result<(), StorageError> {
        let event_json =
            serde_json::to_string(event).map_err(|e| StorageError::Json(e.to_string()))?;
        let channels_json = serde_json::to_string(delivered_channels)
            .map_err(|e| StorageError::Json(e.to_string()))?;
        let conn = self.lock_conn()?;
        conn.execute(
            "INSERT OR REPLACE INTO alert_logs (id, timestamp_ms, event_json, channels_json)
             VALUES (?1, ?2, ?3, ?4)",
            params![event.id, event.timestamp_ms, event_json, channels_json],
        )
        .map_err(|e| StorageError::Sqlite(e.to_string()))?;
        Ok(())
    }

    pub fn list_alerts(&self, limit: usize) -> Result<Vec<StoredAlertRecord>, StorageError> {
        let conn = self.lock_conn()?;
        let mut stmt = conn
            .prepare(
                "SELECT event_json, channels_json
                 FROM alert_logs
                 ORDER BY timestamp_ms DESC
                 LIMIT ?1",
            )
            .map_err(|e| StorageError::Sqlite(e.to_string()))?;

        let rows = stmt
            .query_map(params![limit as i64], |row| {
                let ev_raw: String = row.get(0)?;
                let ch_raw: String = row.get(1)?;
                Ok((ev_raw, ch_raw))
            })
            .map_err(|e| StorageError::Sqlite(e.to_string()))?;

        let mut out = Vec::new();
        for row in rows {
            let (ev_raw, ch_raw) = row.map_err(|e| StorageError::Sqlite(e.to_string()))?;
            let event: AlertEvent =
                serde_json::from_str(&ev_raw).map_err(|e| StorageError::Json(e.to_string()))?;
            let delivered_channels: Vec<String> =
                serde_json::from_str(&ch_raw).map_err(|e| StorageError::Json(e.to_string()))?;
            out.push(StoredAlertRecord {
                event,
                delivered_channels,
            });
        }
        Ok(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bcm_core::{
        AlertCategory, AlertEvent, AlertSeverity, AppSettings, ProxyMode, ThemeMode,
        VoicePhoneProvider,
    };
    use rusqlite::Connection;
    use std::sync::Arc;
    use tempfile::tempdir;

    #[test]
    fn test_settings_roundtrip_and_wal_mode_on_disk() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join("bcm.sqlite3");

        let cipher: Arc<dyn SecretCipher> = Arc::new(DpapiCipher);
        let store = Storage::open(&db_path, cipher.clone()).expect("open storage");

        let raw_conn = Connection::open(&db_path).expect("inspect sqlite");
        let mode: String = raw_conn
            .query_row("PRAGMA journal_mode;", [], |r| r.get(0))
            .expect("pragma journal_mode");
        assert_eq!(mode.to_lowercase(), "wal");

        let custom = AppSettings {
            theme: ThemeMode::Light,
            proxy_mode: ProxyMode::CustomProxy {
                url: "http://127.0.0.1:7890".into(),
            },
            phone_cooldown_secs: 600,
            tts_enabled: false,
            popup_enabled: true,
            feishu_enabled: true,
            wechat_pushplus_enabled: true,
            wxpusher_enabled: false,
            voice_phone_provider: VoicePhoneProvider::Miaotixing,
            voice_phone_enabled: true,
        };
        store.save_settings(&custom).expect("save settings");
        drop(store);

        let reopened = Storage::open(&db_path, cipher).expect("reopen storage");
        assert_eq!(reopened.load_settings().expect("load settings"), custom);
    }

    #[test]
    fn test_dpapi_seals_secret_so_sqlite_never_stores_plaintext() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join("secrets.sqlite3");
        let store = Storage::open(&db_path, Arc::new(DpapiCipher)).expect("open");

        let secret_val = "https://open.feishu.cn/open-apis/bot/v2/hook/secret-token-123";
        store
            .set_secret("feishu_webhook", secret_val)
            .expect("set secret");

        let raw_conn = Connection::open(&db_path).expect("raw sqlite");
        let raw_bytes: Vec<u8> = raw_conn
            .query_row(
                "SELECT ciphertext FROM secrets WHERE key = 'feishu_webhook'",
                [],
                |r| r.get(0),
            )
            .expect("select raw ciphertext");
        assert!(!raw_bytes.is_empty());
        let needle = b"secret-token-123";
        assert!(
            !raw_bytes.windows(needle.len()).any(|w| w == needle),
            "SQLite ciphertext MUST NOT contain plaintext token bytes"
        );

        assert_eq!(
            store.get_secret("feishu_webhook").expect("get secret"),
            Some(secret_val.to_string())
        );

        store.delete_secret("feishu_webhook").expect("delete secret");
        assert_eq!(
            store.get_secret("feishu_webhook").expect("get deleted"),
            None
        );
    }

    #[test]
    fn test_corrupted_ciphertext_returns_clean_error_without_leak() {
        let dir = tempdir().expect("tempdir");
        let db_path = dir.path().join("corrupt.sqlite3");
        let store = Storage::open(&db_path, Arc::new(DpapiCipher)).expect("open");

        store
            .set_secret("pushplus_token", "pp_super_secret_999")
            .expect("set secret");

        let raw_conn = Connection::open(&db_path).expect("raw sqlite");
        raw_conn
            .execute(
                "UPDATE secrets SET ciphertext = X'DEADBEEF0102' WHERE key = 'pushplus_token'",
                [],
            )
            .expect("corrupt row");

        let err = store
            .get_secret("pushplus_token")
            .expect_err("corrupted ciphertext must fail");
        assert_eq!(err, StorageError::SecretDecryptFailed);
        let msg = err.to_string();
        assert!(!msg.contains("DEADBEEF"));
        assert!(!msg.contains("pp_super_secret_999"));
    }

    #[test]
    fn test_alert_log_append_and_newest_first_limit() {
        let store = Storage::open_in_memory(Arc::new(DpapiCipher)).expect("in memory");

        for (idx, ts) in [(1, 1000_i64), (2, 3000_i64), (3, 2000_i64)] {
            let ev = AlertEvent {
                id: format!("ev-{idx}"),
                category: AlertCategory::MarketAnomaly,
                severity: AlertSeverity::CriticalPhone,
                cooldown_key: "BTCUSDT:pump".into(),
                title: format!("Alert {idx}"),
                summary: "Rapid pump".into(),
                symbol: Some("BTCUSDT".into()),
                timestamp_ms: ts,
            };
            store
                .append_alert(&ev, &["FeishuWebhook".into(), "VoicePhonePushPlus".into()])
                .expect("append alert");
        }

        let top2 = store.list_alerts(2).expect("list alerts");
        assert_eq!(top2.len(), 2);
        assert_eq!(top2[0].event.id, "ev-2");
        assert_eq!(top2[0].event.timestamp_ms, 3000);
        assert_eq!(top2[1].event.id, "ev-3");
        assert_eq!(top2[1].event.timestamp_ms, 2000);
        assert_eq!(
            top2[0].delivered_channels,
            vec![
                "FeishuWebhook".to_string(),
                "VoicePhonePushPlus".to_string()
            ]
        );
    }
}

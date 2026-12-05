use crate::commands::{present_alert_on_host, AppCoreState};
use bcm_binance::TraderFullSnapshot;
use bcm_core::{diff_positions_for_alerts, WatchTier};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub struct FragmentCoalescer {
    window_ms: i64,
    seen: Mutex<HashMap<String, i64>>,
}

impl FragmentCoalescer {
    pub fn new(window_ms: i64) -> Self {
        Self {
            window_ms,
            seen: Mutex::new(HashMap::new()),
        }
    }

    pub fn should_dispatch_external(&self, key: &str, now_ms: i64) -> bool {
        let mut guard = self.seen.lock().unwrap_or_else(|p| p.into_inner());
        if let Some(&prev_ms) = guard.get(key) {
            if now_ms.saturating_sub(prev_ms) < self.window_ms {
                return false;
            }
        }
        guard.insert(key.to_string(), now_ms);
        true
    }
}

pub fn is_trader_poll_due(tier: WatchTier, last_polled_ms: Option<i64>, now_ms: i64) -> bool {
    let Some(last) = last_polled_ms else {
        return true;
    };
    let interval_ms = match tier {
        WatchTier::VipSubSecond => 1_000,
        WatchTier::StandardSilent => 15_000,
    };
    now_ms.saturating_sub(last) >= interval_ms
}

fn current_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn spawn_copy_monitor_poller(app: AppHandle, state: Arc<AppCoreState>) {
    tauri::async_runtime::spawn(async move {
        let coalescer = FragmentCoalescer::new(15_000);
        let mut last_polled: HashMap<String, i64> = HashMap::new();
        let mut ticker = tokio::time::interval(Duration::from_millis(500));

        loop {
            tokio::select! {
                _ = state.shutdown.cancelled() => break,
                _ = ticker.tick() => {}
            }

            let Ok(watched) = state.storage.list_watched_traders() else {
                continue;
            };
            if watched.is_empty() {
                continue;
            }

            let now_ms = current_epoch_ms();
            let mark_prices = state.snapshot_mark_prices().await;
            let client = state.copy_client().await;

            for trader in watched {
                if state.shutdown.is_cancelled() {
                    return;
                }
                let prev_poll = last_polled.get(&trader.portfolio_id).copied();
                if !is_trader_poll_due(trader.tier, prev_poll, now_ms) {
                    continue;
                }
                last_polled.insert(trader.portfolio_id.clone(), current_epoch_ms());

                let prev_snap: Option<TraderFullSnapshot> = state
                    .storage
                    .load_trader_snapshot_json(&trader.portfolio_id)
                    .ok()
                    .flatten()
                    .and_then(|raw| serde_json::from_str(&raw).ok());

                let Ok(curr_snap) = client
                    .fetch_trader_snapshot(&trader.portfolio_id, "30D", &mark_prices)
                    .await
                else {
                    continue;
                };

                if let Ok(json_str) = serde_json::to_string(&curr_snap) {
                    let _ = state
                        .storage
                        .save_trader_snapshot_json(&trader.portfolio_id, &json_str);
                }
                let _ = app.emit("trader-snapshot-updated", &curr_snap);

                if trader.alerts_enabled {
                    if let Some(prev) = prev_snap {
                        let alerts = diff_positions_for_alerts(
                            &trader.portfolio_id,
                            &curr_snap.nickname,
                            &prev.positions,
                            &curr_snap.positions,
                            trader.phone_call_enabled,
                            curr_snap.fetched_at_ms,
                        );
                        for ev in alerts {
                            present_alert_on_host(&app, &state, &ev);
                            if coalescer.should_dispatch_external(&ev.cooldown_key, ev.timestamp_ms)
                            {
                                let _ = state.dispatch_and_record_alert(&ev).await;
                            }
                        }
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_fragment_burst_coalescer_fires_first_immediately_and_suppresses_15s_followups() {
        let coalescer = FragmentCoalescer::new(15_000);

        assert!(coalescer.should_dispatch_external("trader:p1:BTCUSDT:Long:entry", 1_000));
        assert!(!coalescer.should_dispatch_external("trader:p1:BTCUSDT:Long:entry", 3_000));
        assert!(!coalescer.should_dispatch_external("trader:p1:BTCUSDT:Long:entry", 15_000));
        assert!(coalescer.should_dispatch_external("trader:p1:BTCUSDT:Long:exit", 5_000));
        assert!(coalescer.should_dispatch_external("trader:p1:BTCUSDT:Long:entry", 16_500));
    }

    #[test]
    fn test_tier_schedule_due_check_respects_vip_and_standard_cadence() {
        assert!(is_trader_poll_due(WatchTier::VipSubSecond, None, 10_000));
        assert!(!is_trader_poll_due(
            WatchTier::VipSubSecond,
            Some(9_400),
            10_000
        ));
        assert!(is_trader_poll_due(
            WatchTier::VipSubSecond,
            Some(8_900),
            10_000
        ));

        assert!(!is_trader_poll_due(
            WatchTier::StandardSilent,
            Some(2_000),
            10_000
        ));
        assert!(is_trader_poll_due(
            WatchTier::StandardSilent,
            Some(2_000),
            18_000
        ));
    }
}

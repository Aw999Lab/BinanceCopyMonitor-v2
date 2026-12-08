use crate::commands::{present_alert_on_host, AppCoreState};
use bcm_binance::{BinanceNetError, TraderFullSnapshot};
use bcm_core::{diff_positions_for_alerts, AlertEvent, TraderPosition, WatchTier};
use bcm_storage::WatchedTraderRecord;
use std::collections::{HashMap, HashSet};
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

pub struct PollerAlertTracker {
    live_baselines: HashMap<String, Vec<TraderPosition>>,
    coalescer: FragmentCoalescer,
}

impl PollerAlertTracker {
    pub fn new(window_ms: i64) -> Self {
        Self {
            live_baselines: HashMap::new(),
            coalescer: FragmentCoalescer::new(window_ms),
        }
    }

    pub fn prune_unwatched(&mut self, active_ids: &HashSet<String>) {
        self.live_baselines.retain(|k, _| active_ids.contains(k));
    }

    pub fn ingest_poll(
        &mut self,
        trader: &WatchedTraderRecord,
        snap: &TraderFullSnapshot,
    ) -> Vec<(AlertEvent, bool)> {
        let Some(prev_positions) = self
            .live_baselines
            .insert(trader.portfolio_id.clone(), snap.positions.clone())
        else {
            // Initial hydration in this process: record baseline silently without firing stale alerts
            return Vec::new();
        };

        if !trader.alerts_enabled {
            return Vec::new();
        }

        let alerts = diff_positions_for_alerts(
            &trader.portfolio_id,
            &snap.nickname,
            &prev_positions,
            &snap.positions,
            trader.phone_call_enabled,
            snap.fetched_at_ms,
        );

        alerts
            .into_iter()
            .map(|ev| {
                let first_in_burst = self
                    .coalescer
                    .should_dispatch_external(&ev.cooldown_key, ev.timestamp_ms);
                (ev, first_in_burst)
            })
            .collect()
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

pub fn next_poll_anchor_after_error(now_ms: i64, err: &BinanceNetError) -> i64 {
    if err.is_ip_banned() {
        now_ms.saturating_add(30_000)
    } else if err.is_rate_limited() || matches!(err, BinanceNetError::AllEndpointsFailed(_)) {
        now_ms.saturating_add(5_000)
    } else {
        now_ms
    }
}

fn current_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

pub fn spawn_copy_monitor_poller(app: AppHandle, state: Arc<AppCoreState>) {
    tauri::async_runtime::spawn(async move {
        let mut alert_tracker = PollerAlertTracker::new(15_000);
        let mut last_polled: HashMap<String, i64> = HashMap::new();
        let mut last_full_hydration: HashMap<String, i64> = HashMap::new();
        let mut ticker = tokio::time::interval(Duration::from_millis(500));

        loop {
            tokio::select! {
                _ = state.shutdown.cancelled() => break,
                _ = ticker.tick() => {}
            }

            let Ok(watched) = state.storage.list_watched_traders() else {
                continue;
            };
            let active_ids: HashSet<String> =
                watched.iter().map(|w| w.portfolio_id.clone()).collect();
            alert_tracker.prune_unwatched(&active_ids);
            last_polled.retain(|k, _| active_ids.contains(k));
            last_full_hydration.retain(|k, _| active_ids.contains(k));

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
                let poll_started = current_epoch_ms();
                last_polled.insert(trader.portfolio_id.clone(), poll_started);

                let cached_snap: Option<TraderFullSnapshot> = state
                    .storage
                    .load_trader_snapshot_json(&trader.portfolio_id)
                    .ok()
                    .flatten()
                    .and_then(|raw| serde_json::from_str(&raw).ok());

                let needs_full = cached_snap.is_none()
                    || last_full_hydration
                        .get(&trader.portfolio_id)
                        .is_none_or(|&t| poll_started.saturating_sub(t) >= 30_000);

                let fetch_res = if needs_full {
                    let target_range = cached_snap
                        .as_ref()
                        .map(|c| c.time_range.as_str())
                        .unwrap_or("30D");
                    let res = client
                        .fetch_trader_snapshot(&trader.portfolio_id, target_range, &mark_prices)
                        .await;
                    if res.is_ok() {
                        last_full_hydration.insert(trader.portfolio_id.clone(), poll_started);
                    }
                    res
                } else {
                    client
                        .fetch_trader_positions_fast(
                            &trader.portfolio_id,
                            cached_snap.as_ref(),
                            Some(&trader.nickname),
                            &mark_prices,
                        )
                        .await
                };

                let mut curr_snap = match fetch_res {
                    Ok(snap) => snap,
                    Err(err) => {
                        let anchor = next_poll_anchor_after_error(current_epoch_ms(), &err);
                        last_polled.insert(trader.portfolio_id.clone(), anchor);
                        continue;
                    }
                };
                if curr_snap.nickname == trader.portfolio_id && !trader.nickname.trim().is_empty() {
                    curr_snap.nickname = trader.nickname.clone();
                }

                if let Ok(json_str) = serde_json::to_string(&curr_snap) {
                    let _ = state
                        .storage
                        .save_trader_snapshot_json(&trader.portfolio_id, &json_str);
                }
                state
                    .record_fresh_trader_snapshot(&curr_snap, curr_snap.fetched_at_ms)
                    .await;
                let _ = app.emit("trader-snapshot-updated", &curr_snap);

                for (ev, first_in_burst) in alert_tracker.ingest_poll(&trader, &curr_snap) {
                    present_alert_on_host(&app, &state, &ev, first_in_burst);
                    if first_in_burst {
                        let _ = state.dispatch_and_record_alert(&ev).await;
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

        let busy_anchor =
            next_poll_anchor_after_error(10_000, &BinanceNetError::BusinessBusy("11012005".into()));
        assert!(!is_trader_poll_due(
            WatchTier::VipSubSecond,
            Some(busy_anchor),
            12_000
        ));
        assert!(is_trader_poll_due(
            WatchTier::VipSubSecond,
            Some(busy_anchor),
            16_500
        ));

        let ban_anchor = next_poll_anchor_after_error(
            10_000,
            &BinanceNetError::AllEndpointsFailed(
                "https://www.binance.com -> ip banned: HTTP 418 (cooldown 60s remaining)".into(),
            ),
        );
        assert!(!is_trader_poll_due(
            WatchTier::VipSubSecond,
            Some(ban_anchor),
            35_000
        ));
        assert!(is_trader_poll_due(
            WatchTier::VipSubSecond,
            Some(ban_anchor),
            41_500
        ));
    }

    #[test]
    fn test_poller_alert_tracker_skips_startup_hydration_and_flags_burst_followups() {
        use bcm_core::{PortfolioStatus, PositionSideLabel, ThreeTierLeverage};

        let mut tracker = PollerAlertTracker::new(15_000);
        let trader = WatchedTraderRecord {
            portfolio_id: "p1".into(),
            nickname: "鎏渊".into(),
            avatar_url: None,
            tier: WatchTier::VipSubSecond,
            alerts_enabled: true,
            phone_call_enabled: true,
            added_at_ms: 1_000,
        };

        let make_snap = |qty: f64, ts: i64| TraderFullSnapshot {
            portfolio_id: "p1".into(),
            nickname: "鎏渊".into(),
            avatar_url: None,
            status: PortfolioStatus::Active,
            position_show: false,
            time_range: "30D".into(),
            current_copy_count: 600,
            max_copy_count: 600,
            total_copy_count: 1000,
            close_lead_count: 1,
            aum_usdt: 1_000_000.0,
            copy_aum_usdt: 500_000.0,
            margin_balance_usdt: 500_000.0,
            copier_pnl_usdt: 0.0,
            profit_sharing_rate: 10.0,
            min_copy_usdt: 100.0,
            roi_30d: 50.0,
            pnl_30d: 100_000.0,
            mdd_30d: 10.0,
            win_rate_30d: 75.0,
            sharp_ratio: Some(2.0),
            win_orders: 5,
            total_orders: 6,
            tags: vec![],
            roi_curve: vec![],
            coin_preferences: vec![],
            leverage_summary: ThreeTierLeverage {
                static_wallet_usdt: 500_000.0,
                dynamic_equity_usdt: 500_000.0,
                total_notional_usdt: qty * 95_000.0,
                total_unrealized_pnl_usdt: 0.0,
                nominal_leverage: Some(1.9),
                effective_leverage: Some(1.9),
            },
            positions: vec![TraderPosition {
                symbol: "BTCUSDT".into(),
                side: PositionSideLabel::Long,
                qty,
                entry_price: 95_000.0,
                mark_price: 95_000.0,
                unrealized_pnl: 0.0,
                roe_pct: 0.0,
                leverage: Some(20),
                leverage_inferred: true,
                is_hidden_penetrated: true,
            }],
            timeline: vec![],
            recent_orders: vec![],
            position_history: vec![],
            fetched_at_ms: ts,
        };

        // 1) Initial session hydration with already-open 100 BTC MUST emit 0 alerts (Critical #2)
        let first = tracker.ingest_poll(&trader, &make_snap(100.0, 10_000));
        assert!(first.is_empty(), "First session poll must hydrate silently");

        // 2) Next poll 1s later adds +0.4 BTC TWAP: fires immediately with first_in_burst = true
        let second = tracker.ingest_poll(&trader, &make_snap(100.4, 11_000));
        assert_eq!(second.len(), 1);
        assert!(second[0].1, "First fill in burst must wake popup/TTS/external");

        // 3) Follow-up fragment 2s later (+0.4 BTC -> 100.8 BTC): first_in_burst = false (silent toast update only)
        let third = tracker.ingest_poll(&trader, &make_snap(100.8, 13_000));
        assert_eq!(third.len(), 1);
        assert!(!third[0].1, "Follow-up fill within 15s must be coalesced");
    }
}

use crate::commands::{present_alert_on_host, AppCoreState, ThrottleSlot};
use bcm_anomaly::{
    AnomalyEmission, AnomalyKind, DerivativesOverview, ElfAnomalyItem, FundingRateRankItem,
    LiquidationOrderTick, ShortTermElfEngine,
};
use bcm_binance::{AnomalyWsEvent, BinanceNetError};
use bcm_core::TickerTick;
use bcm_storage::Storage;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};
use tokio::sync::broadcast::error::RecvError;
use tokio::sync::mpsc;

const PRIORITY_ANOMALY_SYMBOLS: &[&str] = &[
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "DOGEUSDT", "XRPUSDT", "SUIUSDT", "ADAUSDT",
    "LINKUSDT", "AVAXUSDT", "PEPEUSDT", "WIFUSDT", "LTCUSDT", "NEARUSDT", "APTUSDT", "ARBUSDT",
    "OPUSDT", "TRXUSDT", "TONUSDT", "AAVEUSDT",
];

struct PolledDerivativesBatch {
    rates: Vec<FundingRateRankItem>,
    overviews: Vec<DerivativesOverview>,
    fetched_at_ms: i64,
}

#[derive(Default)]
pub struct AnomalyRuntimeCoordinator {
    engine: ShortTermElfEngine,
}

fn sanitize_phone_flag(storage: &Storage, em: &mut AnomalyEmission) {
    let voice_enabled = storage
        .load_settings()
        .map(|s| s.voice_phone_enabled)
        .unwrap_or(false);
    if !voice_enabled {
        em.item.phone_triggered = false;
    }
}

impl AnomalyRuntimeCoordinator {
    pub fn new() -> Self {
        Self {
            engine: ShortTermElfEngine::new(),
        }
    }

    pub fn process_ticks(
        &mut self,
        storage: &Storage,
        batch: &[TickerTick],
    ) -> Vec<AnomalyEmission> {
        let cfg = storage.get_anomaly_config().unwrap_or_default();
        let mut rules = storage.list_price_alert_rules().unwrap_or_default();

        let mut watch_syms: HashSet<String> = PRIORITY_ANOMALY_SYMBOLS
            .iter()
            .map(|s| (*s).to_string())
            .collect();
        for r in &rules {
            if r.enabled {
                watch_syms.insert(r.symbol.trim().to_ascii_uppercase());
            }
        }

        let mut out = Vec::new();
        let mut triggered_updates: Vec<(String, bool, i64)> = Vec::new();

        for tick in batch {
            let sym_up = tick.symbol.trim().to_ascii_uppercase();
            if !watch_syms.contains(&sym_up) {
                continue;
            }
            let emissions = self.engine.ingest_ticker(tick, &cfg, &mut rules);
            for mut em in emissions {
                sanitize_phone_flag(storage, &mut em);
                let _ = storage.append_elf_anomaly(&em.item);
                if let Some(ref rid) = em.triggered_rule_id {
                    let is_oneshot = rules
                        .iter()
                        .find(|r| &r.id == rid)
                        .map(|r| r.one_shot)
                        .unwrap_or(false);
                    triggered_updates.push((rid.clone(), is_oneshot, em.item.timestamp_ms));
                }
                out.push(em);
            }
        }

        // UPDATE-only writeback so concurrently deleted rules are never resurrected
        for (rid, disable, ts) in triggered_updates {
            let _ = storage.mark_price_alert_rule_triggered(&rid, disable, ts);
        }

        out
    }

    pub fn process_ws_event(
        &mut self,
        storage: &Storage,
        ev: &AnomalyWsEvent,
    ) -> Option<AnomalyEmission> {
        let cfg = storage.get_anomaly_config().unwrap_or_default();
        let mut em = match ev {
            AnomalyWsEvent::Liquidation(liq) => self.engine.ingest_liquidation(liq, &cfg),
            AnomalyWsEvent::WhaleAggTrade(tr) => self.engine.ingest_agg_trade(tr, &cfg),
        }?;
        sanitize_phone_flag(storage, &mut em);
        let _ = storage.append_elf_anomaly(&em.item);
        Some(em)
    }

    #[allow(clippy::too_many_arguments)]
    pub fn process_funding_and_oi(
        &mut self,
        storage: &Storage,
        symbol: &str,
        mark_price: f64,
        funding_pct: f64,
        oi_change_5m_pct: f64,
        current_oi_usdt: f64,
        now_ms: i64,
    ) -> Vec<AnomalyEmission> {
        let cfg = storage.get_anomaly_config().unwrap_or_default();
        let mut emissions = self.engine.ingest_funding_and_oi(
            symbol,
            mark_price,
            funding_pct,
            oi_change_5m_pct,
            current_oi_usdt,
            now_ms,
            &cfg,
        );
        for em in &mut emissions {
            sanitize_phone_flag(storage, em);
            let _ = storage.append_elf_anomaly(&em.item);
        }
        emissions
    }
}

fn should_route_to_host_alert(item: &ElfAnomalyItem) -> bool {
    item.phone_triggered
        || matches!(
            item.kind,
            AnomalyKind::PriceTargetHit
                | AnomalyKind::RapidPump
                | AnomalyKind::RapidDump
                | AnomalyKind::LargeLiquidation
        )
}

fn should_wake_host_popup(item: &ElfAnomalyItem) -> bool {
    item.phone_triggered || matches!(item.kind, AnomalyKind::PriceTargetHit)
}

fn emit_and_dispatch_nonblocking(
    app: &AppHandle,
    state: &Arc<AppCoreState>,
    emissions: Vec<AnomalyEmission>,
) {
    for em in emissions {
        let _ = app.emit("elf-anomaly-event", &em.item);
        if should_route_to_host_alert(&em.item) {
            present_alert_on_host(app, state, &em.alert, should_wake_host_popup(&em.item));
            let state_bg = state.clone();
            let alert_bg = em.alert.clone();
            tauri::async_runtime::spawn(async move {
                let _ = state_bg.dispatch_and_record_alert(&alert_bg).await;
            });
        }
    }
}

pub fn rate_limit_backoff_duration(err: &BinanceNetError) -> Duration {
    if err.is_ip_banned() {
        Duration::from_secs(90)
    } else if err.is_rate_limited() {
        Duration::from_secs(45)
    } else {
        Duration::ZERO
    }
}

pub fn spawn_anomaly_monitor(app: AppHandle, state: Arc<AppCoreState>) {
    let Some(mut ws_rx) = state
        .anomaly_ws_rx
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take()
    else {
        return;
    };

    let mut tick_rx = state.ticker_tx.subscribe();
    let (deriv_tx, mut deriv_rx) = mpsc::channel::<PolledDerivativesBatch>(4);

    // Separate paced 45s HTTP poller task so hot-path ticker/WS loop never blocks on network I/O
    // and startup App/Futures fetches do not collide into a rate-limit burst.
    let state_poll = state.clone();
    tauri::async_runtime::spawn(async move {
        tokio::select! {
            _ = state_poll.shutdown.cancelled() => return,
            _ = tokio::time::sleep(Duration::from_secs(3)) => {}
        }

        let mut deriv_timer = tokio::time::interval(Duration::from_secs(45));
        deriv_timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = state_poll.shutdown.cancelled() => break,
                _ = deriv_timer.tick() => {}
            }

            let client = state_poll.derivatives_client().await;
            let rates = match client.fetch_perpetual_funding_rates().await {
                Ok(rates) => rates,
                Err(err) => {
                    let backoff = rate_limit_backoff_duration(&err);
                    if !backoff.is_zero() {
                        tokio::select! {
                            _ = state_poll.shutdown.cancelled() => return,
                            _ = tokio::time::sleep(backoff) => {}
                        }
                    }
                    continue;
                }
            };
            {
                let mut guard = state_poll.funding_cache.write().await;
                *guard = rates.clone();
            }

            let mut overviews = Vec::with_capacity(3);
            let mut hit_backoff = Duration::ZERO;
            for (idx, focus_sym) in ["BTCUSDT", "ETHUSDT", "SOLUSDT"].iter().enumerate() {
                if state_poll.shutdown.is_cancelled() {
                    return;
                }
                if idx > 0 {
                    tokio::select! {
                        _ = state_poll.shutdown.cancelled() => return,
                        _ = tokio::time::sleep(Duration::from_millis(1_500)) => {}
                    }
                }
                match state_poll
                    .get_or_fetch_derivatives_overview_with_client(
                        &client,
                        focus_sym,
                        "5m",
                        AppCoreState::DERIVATIVES_CACHE_TTL_MS,
                    )
                    .await
                {
                    Ok(ov) => overviews.push(ov),
                    Err(err) => {
                        let backoff = rate_limit_backoff_duration(&err);
                        if !backoff.is_zero() {
                            hit_backoff = backoff;
                            break;
                        }
                    }
                }
            }

            let fetched_at_ms = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0);
            let _ = deriv_tx
                .send(PolledDerivativesBatch {
                    rates,
                    overviews,
                    fetched_at_ms,
                })
                .await;

            if !hit_backoff.is_zero() {
                tokio::select! {
                    _ = state_poll.shutdown.cancelled() => return,
                    _ = tokio::time::sleep(hit_backoff) => {}
                }
            }
        }
    });

    // Sub-millisecond non-blocking stream coordinator task
    tauri::async_runtime::spawn(async move {
        let mut coord = AnomalyRuntimeCoordinator::new();
        let mut liq_emit_slot = ThrottleSlot::<LiquidationOrderTick>::new(Duration::from_millis(200));

        loop {
            let liq_deadline = liq_emit_slot.next_deadline();
            tokio::select! {
                _ = state.shutdown.cancelled() => break,
                _ = async {
                    match liq_deadline {
                        Some(deadline) => tokio::time::sleep_until(deadline).await,
                        None => std::future::pending::<()>().await,
                    }
                } => {
                    if let Some(liq) = liq_emit_slot.drain_due(tokio::time::Instant::now()) {
                        let _ = app.emit("liquidation-tick", &liq);
                    }
                }
                tick_msg = tick_rx.recv() => {
                    match tick_msg {
                        Ok(batch) => {
                            let emissions = coord.process_ticks(&state.storage, &batch);
                            if !emissions.is_empty() {
                                emit_and_dispatch_nonblocking(&app, &state, emissions);
                            }
                        }
                        Err(RecvError::Lagged(_)) => continue,
                        Err(RecvError::Closed) => break,
                    }
                }
                Some(ws_ev) = ws_rx.recv() => {
                    if let AnomalyWsEvent::Liquidation(ref liq) = ws_ev {
                        {
                            let mut liqs = state.recent_liquidations.write().await;
                            liqs.push_back(liq.clone());
                            while liqs.len() > 200 {
                                liqs.pop_front();
                            }
                        }
                        if let Some(ready_liq) = liq_emit_slot.push_or_emit(
                            liq.clone(),
                            false,
                            tokio::time::Instant::now(),
                        ) {
                            let _ = app.emit("liquidation-tick", &ready_liq);
                        }
                    }
                    if let Some(em) = coord.process_ws_event(&state.storage, &ws_ev) {
                        emit_and_dispatch_nonblocking(&app, &state, vec![em]);
                    }
                }
                Some(batch) = deriv_rx.recv() => {
                    // Scan all active perpetuals for ExtremeFunding (including altcoins)
                    let mut all_emissions = Vec::new();
                    for r in &batch.rates {
                        let ems = coord.process_funding_and_oi(
                            &state.storage,
                            &r.symbol,
                            r.mark_price,
                            r.funding_rate_pct,
                            0.0,
                            0.0,
                            batch.fetched_at_ms,
                        );
                        all_emissions.extend(ems);
                    }
                    for ov in batch.overviews {
                        let ems = coord.process_funding_and_oi(
                            &state.storage,
                            &ov.symbol,
                            ov.mark_price,
                            ov.funding_rate_pct,
                            ov.oi_change_5m_pct,
                            ov.current_oi_usdt,
                            ov.fetched_at_ms,
                        );
                        all_emissions.extend(ems);
                        let _ = app.emit("derivatives-overview-updated", &ov);
                    }
                    if !all_emissions.is_empty() {
                        emit_and_dispatch_nonblocking(&app, &state, all_emissions);
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use bcm_anomaly::{LiquidationOrderTick, PriceAlertRule, PriceCondition};
    use bcm_storage::DpapiCipher;

    #[test]
    fn test_anomaly_coordinator_persists_triggered_one_shot_rule_and_records_elf_log() {
        let storage = Storage::open_in_memory(Arc::new(DpapiCipher)).expect("storage");
        let mut settings = storage.load_settings().expect("load settings");
        settings.voice_phone_enabled = true;
        storage.save_settings(&settings).expect("enable voice");

        storage
            .upsert_price_alert_rule(&PriceAlertRule {
                id: "rule-eth-break".into(),
                symbol: "ETHUSDT".into(),
                condition: PriceCondition::CrossAbove,
                target_price: 2600.0,
                note: "ETH突破2600电话提醒".into(),
                phone_call_enabled: true,
                one_shot: true,
                enabled: true,
                triggered_at_ms: None,
                created_at_ms: 1_000,
            })
            .expect("save rule");

        let mut coord = AnomalyRuntimeCoordinator::new();
        let batch = vec![TickerTick {
            symbol: "ETHUSDT".into(),
            last_price: 2615.0,
            open_price: 2550.0,
            high_price: 2620.0,
            low_price: 2540.0,
            quote_volume: 500_000_000.0,
            event_time_ms: 20_000,
        }];

        let out = coord.process_ticks(&storage, &batch);
        assert_eq!(out.len(), 1);
        assert!(out[0].item.phone_triggered);

        let saved_rules = storage.list_price_alert_rules().expect("rules");
        assert!(!saved_rules[0].enabled);
        assert_eq!(saved_rules[0].triggered_at_ms, Some(20_000));

        let second_out = coord.process_ticks(&storage, &batch);
        assert!(second_out.is_empty());

        // When global voice_phone_enabled is false, phone_triggered MUST be sanitized to false
        settings.voice_phone_enabled = false;
        storage.save_settings(&settings).expect("disable voice");
        storage
            .upsert_price_alert_rule(&PriceAlertRule {
                id: "rule-btc-silent".into(),
                symbol: "BTCUSDT".into(),
                condition: PriceCondition::CrossAbove,
                target_price: 45_000.0,
                note: "".into(),
                phone_call_enabled: true,
                one_shot: true,
                enabled: true,
                triggered_at_ms: None,
                created_at_ms: 2_000,
            })
            .expect("save silent rule");
        let silent_out = coord.process_ticks(
            &storage,
            &[TickerTick {
                symbol: "BTCUSDT".into(),
                last_price: 45_100.0,
                open_price: 44_900.0,
                high_price: 45_200.0,
                low_price: 44_800.0,
                quote_volume: 800_000_000.0,
                event_time_ms: 25_000,
            }],
        );
        assert_eq!(silent_out.len(), 1);
        assert!(
            !silent_out[0].item.phone_triggered,
            "Must not stamp phone_triggered=true when global voice calling is disabled"
        );

        let liq_em = coord
            .process_ws_event(
                &storage,
                &AnomalyWsEvent::Liquidation(LiquidationOrderTick {
                    symbol: "BTCUSDT".into(),
                    side: "SELL".into(),
                    price: 45_000.0,
                    qty: 4.0,
                    notional_usdt: 180_000.0,
                    timestamp_ms: 30_000,
                }),
            )
            .expect("liq emission");
        assert!(liq_em.item.headline.contains("多单爆仓"));

        let stored_elf = storage.list_elf_anomalies(10).expect("list elf");
        assert_eq!(stored_elf.len(), 3);
    }

    #[test]
    fn test_rate_limit_backoff_duration_handles_ip_ban_and_429() {
        assert_eq!(
            rate_limit_backoff_duration(&BinanceNetError::IpBanned("HTTP 418".into())),
            Duration::from_secs(90)
        );
        assert_eq!(
            rate_limit_backoff_duration(&BinanceNetError::AllEndpointsFailed(
                "https://www.binance.com -> ip banned: HTTP 418".into()
            )),
            Duration::from_secs(90)
        );
        assert_eq!(
            rate_limit_backoff_duration(&BinanceNetError::RateLimited("HTTP 429".into())),
            Duration::from_secs(45)
        );
        assert_eq!(
            rate_limit_backoff_duration(&BinanceNetError::Transport("timeout".into())),
            Duration::ZERO
        );
    }

    #[test]
    fn test_routine_anomalies_do_not_wake_host_popup() {
        let make_item = |kind: AnomalyKind, phone_triggered: bool| ElfAnomalyItem {
            id: "a1".into(),
            kind,
            symbol: "BTCUSDT".into(),
            is_bullish: true,
            headline: "h".into(),
            detail: "d".into(),
            price: 90_000.0,
            delta_pct: Some(2.5),
            notional_usdt: Some(200_000.0),
            phone_triggered,
            timestamp_ms: 1_000,
        };

        let rapid_routine = make_item(AnomalyKind::RapidPump, false);
        assert!(should_route_to_host_alert(&rapid_routine));
        assert!(!should_wake_host_popup(&rapid_routine));

        let dump_routine = make_item(AnomalyKind::RapidDump, false);
        assert!(!should_wake_host_popup(&dump_routine));

        let liq_routine = make_item(AnomalyKind::LargeLiquidation, false);
        assert!(!should_wake_host_popup(&liq_routine));

        let rapid_phone = make_item(AnomalyKind::RapidPump, true);
        assert!(should_wake_host_popup(&rapid_phone));

        let price_hit = make_item(AnomalyKind::PriceTargetHit, false);
        assert!(should_wake_host_popup(&price_hit));
    }

    #[test]
    fn test_coordinator_ignores_partial_trade_ticks_for_stage_extreme_after_24h_seed() {
        let storage = Storage::open_in_memory(Arc::new(DpapiCipher)).expect("storage");
        let mut coord = AnomalyRuntimeCoordinator::new();

        // Seed real 24h range for BTCUSDT & ETHUSDT
        let seed_batch = vec![
            TickerTick {
                symbol: "BTCUSDT".into(),
                last_price: 47_547.6,
                open_price: 47_000.0,
                high_price: 48_750.0,
                low_price: 46_045.30,
                quote_volume: 1_800_000_000.0,
                event_time_ms: 100_000,
            },
            TickerTick {
                symbol: "ETHUSDT".into(),
                last_price: 1_444.78,
                open_price: 1_450.0,
                high_price: 1_517.70,
                low_price: 1_422.95,
                quote_volume: 900_000_000.0,
                event_time_ms: 100_000,
            },
        ];
        assert!(coord.process_ticks(&storage, &seed_batch).is_empty());

        // Simulate trade/kline ticks in the middle of the 24h range
        for (i, (btc_p, eth_p)) in [
            (47_547.7, 1_444.61),
            (47_496.5, 1_444.70),
            (47_496.4, 1_444.78),
        ]
        .into_iter()
        .enumerate()
        {
            let ts = 101_000 + (i as i64) * 1_000;
            let btc_tick = crate::commands::trade_tick_to_ticker_update(
                &bcm_core::PublicTradeTick {
                    id: i as i64,
                    symbol: "BTCUSDT".into(),
                    price: btc_p,
                    qty: 0.05,
                    is_buyer_maker: false,
                    timestamp_ms: ts,
                },
                ts,
            )
            .unwrap();
            let eth_tick = crate::commands::trade_tick_to_ticker_update(
                &bcm_core::PublicTradeTick {
                    id: 100 + i as i64,
                    symbol: "ETHUSDT".into(),
                    price: eth_p,
                    qty: 0.5,
                    is_buyer_maker: true,
                    timestamp_ms: ts,
                },
                ts,
            )
            .unwrap();
            let out = coord.process_ticks(&storage, &[btc_tick, eth_tick]);
            assert!(
                !out.iter().any(|e| e.item.kind == AnomalyKind::StageExtreme),
                "Mid-range trade ticks must not trigger StageExtreme"
            );
        }
    }

    #[test]
    fn test_liquidation_tick_throttle_slot_coalesces_cascade_bursts() {
        let mut slot = ThrottleSlot::new(Duration::from_millis(200));
        let t0 = tokio::time::Instant::now();
        let make_liq = |idx: usize| LiquidationOrderTick {
            symbol: "BTCUSDT".into(),
            side: "SELL".into(),
            price: 47_000.0 - idx as f64,
            qty: 1.5,
            notional_usdt: 70_000.0,
            timestamp_ms: 1_796_554_000_000 + idx as i64,
        };

        assert!(slot.push_or_emit(make_liq(1), false, t0).is_some());
        for i in 2..=50 {
            assert!(slot
                .push_or_emit(make_liq(i), false, t0 + Duration::from_millis(20))
                .is_none());
        }
        assert!(slot.drain_due(t0 + Duration::from_millis(100)).is_none());
        let flushed = slot
            .drain_due(t0 + Duration::from_millis(200))
            .expect("flushed liquidation");
        assert_eq!(flushed.timestamp_ms, 1_796_554_000_050);
    }
}

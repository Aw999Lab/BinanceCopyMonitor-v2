use crate::commands::{present_alert_on_host, AppCoreState};
use bcm_anomaly::{
    AnomalyEmission, AnomalyKind, ElfAnomalyItem, ShortTermElfEngine,
};
use bcm_binance::AnomalyWsEvent;
use bcm_core::TickerTick;
use bcm_storage::Storage;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::sync::broadcast::error::RecvError;

const PRIORITY_ANOMALY_SYMBOLS: &[&str] = &[
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "DOGEUSDT", "XRPUSDT", "SUIUSDT", "ADAUSDT",
    "LINKUSDT", "AVAXUSDT", "PEPEUSDT", "WIFUSDT", "LTCUSDT", "NEARUSDT", "APTUSDT", "ARBUSDT",
    "OPUSDT", "TRXUSDT", "TONUSDT", "AAVEUSDT",
];

#[derive(Default)]
pub struct AnomalyRuntimeCoordinator {
    engine: ShortTermElfEngine,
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
        let mut dirty_rule_ids: HashSet<String> = HashSet::new();

        for tick in batch {
            let sym_up = tick.symbol.trim().to_ascii_uppercase();
            if !watch_syms.contains(&sym_up) {
                continue;
            }
            let emissions = self.engine.ingest_ticker(tick, &cfg, &mut rules);
            for em in emissions {
                let _ = storage.append_elf_anomaly(&em.item);
                if let Some(ref rid) = em.triggered_rule_id {
                    dirty_rule_ids.insert(rid.clone());
                }
                out.push(em);
            }
        }

        if !dirty_rule_ids.is_empty() {
            for r in &rules {
                if dirty_rule_ids.contains(&r.id) {
                    let _ = storage.upsert_price_alert_rule(r);
                }
            }
        }

        out
    }

    pub fn process_ws_event(
        &mut self,
        storage: &Storage,
        ev: &AnomalyWsEvent,
    ) -> Option<AnomalyEmission> {
        let cfg = storage.get_anomaly_config().unwrap_or_default();
        let em = match ev {
            AnomalyWsEvent::Liquidation(liq) => self.engine.ingest_liquidation(liq, &cfg),
            AnomalyWsEvent::WhaleAggTrade(tr) => self.engine.ingest_agg_trade(tr, &cfg),
        }?;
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
        let emissions = self.engine.ingest_funding_and_oi(
            symbol,
            mark_price,
            funding_pct,
            oi_change_5m_pct,
            current_oi_usdt,
            now_ms,
            &cfg,
        );
        for em in &emissions {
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

async fn emit_and_dispatch(app: &AppHandle, state: &AppCoreState, emissions: Vec<AnomalyEmission>) {
    for em in emissions {
        let _ = app.emit("elf-anomaly-event", &em.item);
        if should_route_to_host_alert(&em.item) {
            present_alert_on_host(app, state, &em.alert, true);
            let _ = state.dispatch_and_record_alert(&em.alert).await;
        }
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

    tauri::async_runtime::spawn(async move {
        let mut coord = AnomalyRuntimeCoordinator::new();
        let mut deriv_timer = tokio::time::interval(Duration::from_secs(30));
        deriv_timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = state.shutdown.cancelled() => break,
                tick_msg = tick_rx.recv() => {
                    match tick_msg {
                        Ok(batch) => {
                            let emissions = coord.process_ticks(&state.storage, &batch);
                            if !emissions.is_empty() {
                                emit_and_dispatch(&app, &state, emissions).await;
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
                        let _ = app.emit("liquidation-tick", liq);
                    }
                    if let Some(em) = coord.process_ws_event(&state.storage, &ws_ev) {
                        emit_and_dispatch(&app, &state, vec![em]).await;
                    }
                }
                _ = deriv_timer.tick() => {
                    let client = state.derivatives_client().await;
                    if let Ok(rates) = client.fetch_perpetual_funding_rates().await {
                        {
                            let mut guard = state.funding_cache.write().await;
                            *guard = rates.clone();
                        }
                        let liq_snapshot: Vec<_> = {
                            state.recent_liquidations.read().await.iter().cloned().collect()
                        };
                        let cg_key = state.storage.get_secret("coinglass_api_key").ok().flatten();

                        for focus_sym in ["BTCUSDT", "ETHUSDT", "SOLUSDT"] {
                            if state.shutdown.is_cancelled() {
                                return;
                            }
                            if let Ok(ov) = client
                                .fetch_derivatives_overview(
                                    focus_sym,
                                    "5m",
                                    &rates,
                                    &liq_snapshot,
                                    cg_key.as_deref(),
                                )
                                .await
                            {
                                let emissions = coord.process_funding_and_oi(
                                    &state.storage,
                                    &ov.symbol,
                                    ov.mark_price,
                                    ov.funding_rate_pct,
                                    ov.oi_change_5m_pct,
                                    ov.current_oi_usdt,
                                    ov.fetched_at_ms,
                                );
                                if !emissions.is_empty() {
                                    emit_and_dispatch(&app, &state, emissions).await;
                                }
                                let _ = app.emit("derivatives-overview-updated", &ov);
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
    use bcm_anomaly::{LiquidationOrderTick, PriceAlertRule, PriceCondition};
    use bcm_storage::DpapiCipher;

    #[test]
    fn test_anomaly_coordinator_persists_triggered_one_shot_rule_and_records_elf_log() {
        let storage = Storage::open_in_memory(Arc::new(DpapiCipher)).expect("storage");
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
        assert_eq!(stored_elf.len(), 2);
    }
}

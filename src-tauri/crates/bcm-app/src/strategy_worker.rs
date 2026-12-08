use crate::commands::AppCoreState;
use bcm_core::PositionSideLabel;
use bcm_strategy::{
    evaluate_signal_at, evaluate_with_ai, AiDecision, ExecutionMode, SignalAction,
    TestnetExecutor, TestnetOrderRequest,
};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

pub fn spawn_strategy_worker(app: AppHandle, state: Arc<AppCoreState>) {
    tauri::async_runtime::spawn(async move {
        tokio::select! {
            _ = state.shutdown.cancelled() => return,
            _ = tokio::time::sleep(Duration::from_secs(5)) => {}
        }

        let mut ticker = tokio::time::interval(Duration::from_secs(30));
        ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = state.shutdown.cancelled() => break,
                _ = ticker.tick() => {
                    run_strategy_cycle(&app, &state).await;
                }
            }
        }
    });
}

async fn run_strategy_cycle(app: &AppHandle, state: &Arc<AppCoreState>) {
    let cfg = state.strategy_config.read().await.clone();
    if !cfg.auto_enabled {
        return;
    }
    let kill_active = state.paper_portfolio.read().await.kill_switch_triggered;
    if kill_active {
        let mut cfg_w = state.strategy_config.write().await;
        cfg_w.auto_enabled = false;
        drop(cfg_w);
        state
            .append_strategy_log(
                "WARN",
                "SYSTEM",
                "Kill Switch 已激活，自动托管已停止；请先重置模拟盘状态再重启".into(),
            )
            .await;
        let _ = state.persist_strategy_state().await;
        let snapshot = state.get_strategy_dashboard_state().await;
        let _ = app.emit("strategy-state-updated", &snapshot);
        return;
    }

    let futures_client = state.futures_client().await;
    let ai_key = state.storage.get_secret("ai_filter_api_key").ok().flatten();
    let tn_key = state
        .storage
        .get_secret("binance_testnet_api_key")
        .ok()
        .flatten();
    let tn_sec = state
        .storage
        .get_secret("binance_testnet_api_secret")
        .ok()
        .flatten();

    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    let mut changed = false;
    for sym in &cfg.symbols {
        let Ok(bars) = futures_client.fetch_klines(sym, &cfg.interval, 120).await else {
            continue;
        };
        if bars.len() < 55 {
            continue;
        }
        // Evaluate strictly up to the last closed candle to prevent intrabar repainting
        let closed_bars = &bars[..bars.len() - 1];
        let latest_price = bars.last().map(|b| b.close).unwrap_or(0.0);

        let existing_pos = {
            let mut paper = state.paper_portfolio.write().await;
            paper.update_mark_price(sym, latest_price);
            paper
                .open_positions
                .iter()
                .find(|p| &p.symbol == sym)
                .cloned()
        };

        let unrealized_r = existing_pos
            .as_ref()
            .map(|p| {
                let r_dist = (p.entry_price - p.stop_price).abs().max(1e-8);
                match p.side {
                    PositionSideLabel::Long => (latest_price - p.entry_price) / r_dist,
                    PositionSideLabel::Short => (p.entry_price - latest_price) / r_dist,
                }
            })
            .unwrap_or(0.0);

        let sig = evaluate_signal_at(
            cfg.preset,
            closed_bars,
            closed_bars.len() - 1,
            existing_pos.as_ref().map(|p| p.side),
            unrealized_r,
            existing_pos.as_ref().map(|p| p.pyramid_count).unwrap_or(0),
        );

        let mut risk_mult = 1.0_f64;
        if cfg.ai_filter.enabled
            && matches!(sig.action, SignalAction::OpenLong | SignalAction::OpenShort)
        {
            let verdict = evaluate_with_ai(
                &cfg.ai_filter,
                ai_key.as_deref(),
                sym,
                cfg.preset,
                &sig,
                latest_price,
            )
            .await;
            match verdict.decision {
                AiDecision::Reject => {
                    state
                        .append_strategy_log(
                            "INFO",
                            sym,
                            format!("AI 过滤拦截开仓 ({}): {}", cfg.ai_filter.model, verdict.reason),
                        )
                        .await;
                    changed = true;
                    continue;
                }
                AiDecision::ReduceHalf => {
                    risk_mult = 0.5;
                    state
                        .append_strategy_log(
                            "INFO",
                            sym,
                            format!("AI 过滤建议减半仓位: {}", verdict.reason),
                        )
                        .await;
                }
                AiDecision::Allow => {}
            }
        }

        let prev_count = existing_pos.is_some();
        let step_msg = {
            let mut paper = state.paper_portfolio.write().await;
            paper.step_bar(sym, closed_bars, &cfg, risk_mult, now_ms)
        };

        if let Some(msg) = step_msg {
            changed = true;
            state.append_strategy_log("INFO", sym, msg.clone()).await;

            // Execute corresponding order on Binance Futures Testnet when configured & outside sandbox
            if cfg.mode == ExecutionMode::BinanceTestnet && !state.is_sandbox() {
                if let (Some(k), Some(s)) = (tn_key.as_deref(), tn_sec.as_deref()) {
                    let after_pos = {
                        let paper = state.paper_portfolio.read().await;
                        paper
                            .open_positions
                            .iter()
                            .find(|p| &p.symbol == sym)
                            .cloned()
                    };
                    if let Ok(exec) = TestnetExecutor::new(None) {
                        if !prev_count {
                            if let Some(pos) = after_pos {
                                let cid = format!("bcm_{}_{}", sym.to_lowercase(), now_ms);
                                match exec
                                    .place_market_order_with_stop(
                                        k,
                                        s,
                                        &TestnetOrderRequest {
                                            symbol: sym,
                                            side: pos.side,
                                            qty: pos.qty,
                                            stop_price: pos.stop_price,
                                            client_order_id: &cid,
                                        },
                                    )
                                    .await
                                {
                                    Ok(r) => {
                                        state
                                            .append_strategy_log(
                                                "INFO",
                                                sym,
                                                format!(
                                                    "Testnet 实盘模拟单成交: orderId={}, stopId={:?}, qty={}",
                                                    r.entry_order_id, r.stop_order_id, r.executed_qty
                                                ),
                                            )
                                            .await;
                                    }
                                    Err(err) => {
                                        state
                                            .append_strategy_log(
                                                "ERROR",
                                                sym,
                                                format!("Testnet 下单失败: {err}"),
                                            )
                                            .await;
                                    }
                                }
                            }
                        } else if after_pos.is_none() {
                            if let Err(err) = exec
                                .emergency_close_all(k, s, std::slice::from_ref(sym))
                                .await
                            {
                                state
                                    .append_strategy_log(
                                        "ERROR",
                                        sym,
                                        format!("Testnet 平仓同步失败: {err}"),
                                    )
                                    .await;
                            }
                        }
                    }
                }
            }
        }
    }

    if changed {
        let _ = state.persist_strategy_state().await;
    }
    let snapshot = state.get_strategy_dashboard_state().await;
    let _ = app.emit("strategy-state-updated", &snapshot);
}

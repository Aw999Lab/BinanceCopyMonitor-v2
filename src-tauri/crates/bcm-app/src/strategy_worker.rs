use crate::commands::AppCoreState;
use bcm_binance::FuturesMarketClient;
use bcm_core::{KlineBar, SymbolTradeSpec};
use bcm_strategy::{
    evaluate_signal_at, evaluate_with_ai, AiDecision, AutoPosition, ExecutionMode, SignalAction,
    StrategyConfig, TestnetExecutor, TestnetOrderError, TestnetOrderRequest,
};
use std::collections::HashMap;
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
        {
            let mut cfg_w = state.strategy_config.write().await;
            cfg_w.auto_enabled = false;
        }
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
        let sym_changed = process_symbol_bars(
            state,
            &futures_client,
            sym,
            &bars,
            &cfg,
            ai_key.as_deref(),
            tn_key.as_deref().zip(tn_sec.as_deref()),
            None,
            now_ms,
        )
        .await;
        if sym_changed {
            changed = true;
            if state.paper_portfolio.read().await.kill_switch_triggered {
                break;
            }
        }
    }

    if changed {
        let _ = state.persist_strategy_state().await;
    }
    let snapshot = state.get_strategy_dashboard_state().await;
    let _ = app.emit("strategy-state-updated", &snapshot);
}

#[allow(clippy::too_many_arguments)]
async fn maybe_sync_testnet(
    state: &Arc<AppCoreState>,
    futures_client: &FuturesMarketClient,
    cfg: &StrategyConfig,
    tn_creds: Option<(&str, &str)>,
    testnet_base_url: Option<&str>,
    sym: &str,
    prev_pos: Option<&AutoPosition>,
    prev_available_margin: f64,
    last_bar_ts: i64,
    now_ms: i64,
) {
    if cfg.mode != ExecutionMode::BinanceTestnet || state.is_sandbox() {
        return;
    }
    let Some((k, s)) = tn_creds else {
        return;
    };
    let spec = futures_client.get_or_fetch_spec(sym).await;
    match TestnetExecutor::new(testnet_base_url) {
        Ok(exec) => {
            sync_paper_action_to_testnet(
                state,
                &exec,
                k,
                s,
                sym,
                prev_pos,
                prev_available_margin,
                &spec,
                last_bar_ts,
                now_ms,
            )
            .await;
        }
        Err(err) => {
            state
                .append_strategy_log(
                    "ERROR",
                    sym,
                    format!("Testnet 执行器初始化失败: {err}"),
                )
                .await;
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn process_symbol_bars(
    state: &Arc<AppCoreState>,
    futures_client: &FuturesMarketClient,
    sym: &str,
    bars: &[KlineBar],
    cfg: &StrategyConfig,
    ai_key: Option<&str>,
    tn_creds: Option<(&str, &str)>,
    testnet_base_url: Option<&str>,
    now_ms: i64,
) -> bool {
    if bars.len() < 55 {
        return false;
    }
    // Evaluate strictly up to the last closed candle to prevent intrabar repainting
    let closed_bars = &bars[..bars.len() - 1];
    let last_bar_ts = closed_bars.last().map(|b| b.open_time_ms).unwrap_or(0);
    let latest_price = bars.last().map(|b| b.close).unwrap_or(0.0);

    let spec = futures_client.get_or_fetch_spec(sym).await;
    let bar_failed_testnet = cfg.mode == ExecutionMode::BinanceTestnet
        && !state.is_sandbox()
        && should_skip_failed_testnet_bar(state, sym, last_bar_ts).await;
    let (existing_pos, prev_available_margin, prev_day_bucket, already_processed, rt_msg_if_processed) =
        {
            let mut paper = state.paper_portfolio.write().await;
            let pos = paper
                .open_positions
                .iter()
                .find(|p| p.symbol.eq_ignore_ascii_case(sym))
                .cloned();
            let avail = paper.available_margin_usdt;
            let day_before = paper.last_day_bucket;
            let processed = paper.has_processed_bar(sym, last_bar_ts);
            let rt_msg = if processed {
                paper.check_realtime_risk_with_spec_opts(
                    sym,
                    latest_price,
                    cfg,
                    Some(&spec),
                    !bar_failed_testnet,
                    now_ms,
                )
            } else {
                None
            };
            (pos, avail, day_before, processed, rt_msg)
        };

    if already_processed {
        if let Some(msg) = rt_msg_if_processed {
            state.append_strategy_log("INFO", sym, msg).await;
            maybe_sync_testnet(
                state,
                futures_client,
                cfg,
                tn_creds,
                testnet_base_url,
                sym,
                existing_pos.as_ref(),
                prev_available_margin,
                last_bar_ts,
                now_ms,
            )
            .await;
            return true;
        }
        let day_rolled = state.paper_portfolio.read().await.last_day_bucket != prev_day_bucket;
        return day_rolled;
    }

    // Prevent 30s retry storms on the same closed candle after a Testnet open/stop failure
    if bar_failed_testnet && existing_pos.is_none() {
        return false;
    }

    let mut risk_mult = 1.0_f64;
    if cfg.ai_filter.enabled && existing_pos.is_none() {
        let sig = evaluate_signal_at(
            cfg.preset,
            closed_bars,
            closed_bars.len() - 1,
            None,
            0.0,
            0,
        );
        if matches!(sig.action, SignalAction::OpenLong | SignalAction::OpenShort) {
            let verdict = evaluate_with_ai(
                &cfg.ai_filter,
                ai_key,
                sym,
                cfg.preset,
                &sig,
                latest_price,
            )
            .await;
            match verdict.decision {
                AiDecision::Reject => {
                    state
                        .paper_portfolio
                        .write()
                        .await
                        .mark_bar_processed(sym, last_bar_ts);
                    state
                        .append_strategy_log(
                            "INFO",
                            sym,
                            format!("AI 过滤拦截开仓 ({}): {}", cfg.ai_filter.model, verdict.reason),
                        )
                        .await;
                    return true;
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
    }

    let mut state_dirty = true;
    let step_msg = {
        let mut paper = state.paper_portfolio.write().await;
        paper.step_bar_with_spec(sym, closed_bars, cfg, Some(&spec), risk_mult, now_ms)
    };

    if let Some(msg) = step_msg {
        state.append_strategy_log("INFO", sym, msg).await;
        maybe_sync_testnet(
            state,
            futures_client,
            cfg,
            tn_creds,
            testnet_base_url,
            sym,
            existing_pos.as_ref(),
            prev_available_margin,
            last_bar_ts,
            now_ms,
        )
        .await;
    }

    if !state.paper_portfolio.read().await.kill_switch_triggered {
        let allow_rt_2r = !(cfg.mode == ExecutionMode::BinanceTestnet
            && !state.is_sandbox()
            && should_skip_failed_testnet_bar(state, sym, last_bar_ts).await);
        let (mid_pos, mid_avail, rt_msg) = {
            let mut paper = state.paper_portfolio.write().await;
            let pos = paper
                .open_positions
                .iter()
                .find(|p| p.symbol.eq_ignore_ascii_case(sym))
                .cloned();
            let avail = paper.available_margin_usdt;
            let rt_msg = paper.check_realtime_risk_with_spec_opts(
                sym,
                latest_price,
                cfg,
                Some(&spec),
                allow_rt_2r,
                now_ms,
            );
            (pos, avail, rt_msg)
        };
        if let Some(msg) = rt_msg {
            state_dirty = true;
            state.append_strategy_log("INFO", sym, msg).await;
            maybe_sync_testnet(
                state,
                futures_client,
                cfg,
                tn_creds,
                testnet_base_url,
                sym,
                mid_pos.as_ref(),
                mid_avail,
                last_bar_ts,
                now_ms,
            )
            .await;
        }
    }

    state_dirty
}

pub(crate) async fn should_skip_failed_testnet_bar(
    state: &Arc<AppCoreState>,
    sym: &str,
    bar_open_time_ms: i64,
) -> bool {
    if bar_open_time_ms <= 0 {
        return false;
    }
    let guard = state.testnet_failed_bar_guard.read().await;
    guard.get(&sym.to_ascii_uppercase()) == Some(&bar_open_time_ms)
}

async fn mark_failed_testnet_bar(state: &Arc<AppCoreState>, sym: &str, bar_open_time_ms: i64) {
    if bar_open_time_ms <= 0 {
        return;
    }
    let mut guard = state.testnet_failed_bar_guard.write().await;
    guard.insert(sym.to_ascii_uppercase(), bar_open_time_ms);
}

#[allow(clippy::too_many_arguments)]
async fn handle_testnet_order_failure(
    state: &Arc<AppCoreState>,
    sym: &str,
    err: TestnetOrderError,
    prev_pos: Option<&AutoPosition>,
    prev_available_margin: f64,
    after_pos: &AutoPosition,
    bar_open_time_ms: i64,
    now_ms: i64,
) {
    state
        .append_strategy_log("ERROR", sym, format!("Testnet 下单失败: {err}"))
        .await;
    match err {
        TestnetOrderError::InvalidInput(_) | TestnetOrderError::EntryRejected(_) => {
            mark_failed_testnet_bar(state, sym, bar_open_time_ms).await;
            {
                let mut paper = state.paper_portfolio.write().await;
                if let Some(prev) = prev_pos {
                    paper.restore_position_snapshot_at(prev, prev_available_margin, now_ms);
                } else {
                    paper.rollback_unfilled_open(sym);
                }
            }
            state
                .append_strategy_log(
                    "WARN",
                    sym,
                    "Testnet 下单未成交，已回滚模拟盘该步变动以保持持仓一致".into(),
                )
                .await;
        }
        TestnetOrderError::StopRejectedCompensated { .. } => {
            mark_failed_testnet_bar(state, sym, bar_open_time_ms).await;
            {
                let mut paper = state.paper_portfolio.write().await;
                paper.close_symbol_position(
                    sym,
                    after_pos.entry_price,
                    "Testnet 止损挂单失败并已补偿平仓",
                    now_ms,
                );
            }
            state
                .append_strategy_log(
                    "WARN",
                    sym,
                    "Testnet 止损失败并已对该标的补偿平仓，模拟盘已同步平仓".into(),
                )
                .await;
        }
        TestnetOrderError::StopRejectedCompensationFailed { .. } => {
            {
                let mut paper = state.paper_portfolio.write().await;
                paper.kill_switch_triggered = true;
                paper.circuit_breaker_reason = Some(format!(
                    "Testnet {sym} 止损挂单与补偿平仓均失败，已紧急熔断停止自动托管"
                ));
            }
            {
                let mut cfg_w = state.strategy_config.write().await;
                cfg_w.auto_enabled = false;
            }
            state
                .append_strategy_log(
                    "ERROR",
                    "SYSTEM",
                    format!(
                        "紧急熔断：Testnet {sym} 存在无止损裸奔持仓且补偿平仓失败，已停止自动托管，请立即人工检查平仓"
                    ),
                )
                .await;
        }
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn sync_paper_action_to_testnet(
    state: &Arc<AppCoreState>,
    exec: &TestnetExecutor,
    api_key: &str,
    api_secret: &str,
    sym: &str,
    prev_pos: Option<&AutoPosition>,
    prev_available_margin: f64,
    spec: &SymbolTradeSpec,
    bar_open_time_ms: i64,
    now_ms: i64,
) {
    let after_pos = {
        let paper = state.paper_portfolio.read().await;
        paper
            .open_positions
            .iter()
            .find(|p| p.symbol.eq_ignore_ascii_case(sym))
            .cloned()
    };

    match (prev_pos, after_pos) {
        (None, Some(pos)) => {
            let cid = format!("bcm_{}_{}", sym.to_lowercase(), now_ms);
            match exec
                .place_market_order_with_stop(
                    api_key,
                    api_secret,
                    &TestnetOrderRequest {
                        symbol: sym,
                        side: pos.side,
                        qty: pos.qty,
                        stop_price: pos.stop_price,
                        client_order_id: &cid,
                        spec: Some(spec),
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
                    handle_testnet_order_failure(
                        state,
                        sym,
                        err,
                        None,
                        prev_available_margin,
                        &pos,
                        bar_open_time_ms,
                        now_ms,
                    )
                    .await;
                }
            }
        }
        (Some(prev), Some(after)) if after.qty > prev.qty + 1e-9 => {
            let add_qty = ((after.qty - prev.qty).max(0.0) * 1e10).round() / 1e10;
            let cid = format!("bcm_pyr_{}_{}", sym.to_lowercase(), now_ms);
            match exec
                .place_pyramid_add_with_stop(
                    api_key,
                    api_secret,
                    &TestnetOrderRequest {
                        symbol: sym,
                        side: after.side,
                        qty: add_qty,
                        stop_price: after.stop_price,
                        client_order_id: &cid,
                        spec: Some(spec),
                    },
                    prev.qty,
                )
                .await
            {
                Ok(r) => {
                    state
                        .append_strategy_log(
                            "INFO",
                            sym,
                            format!(
                                "Testnet 加码成交并更新硬止损: orderId={}, stopId={:?}, addQty={}",
                                r.entry_order_id, r.stop_order_id, r.executed_qty
                            ),
                        )
                        .await;
                }
                Err(err) => {
                    handle_testnet_order_failure(
                        state,
                        sym,
                        err,
                        Some(prev),
                        prev_available_margin,
                        &after,
                        bar_open_time_ms,
                        now_ms,
                    )
                    .await;
                }
            }
        }
        (Some(prev), Some(after)) if after.qty + 1e-9 < prev.qty => {
            let reduce_qty = ((prev.qty - after.qty).max(0.0) * 1e10).round() / 1e10;
            let cid = format!("bcm_2r_{}_{}", sym.to_lowercase(), now_ms);
            match exec
                .reduce_position_with_stop(
                    api_key,
                    api_secret,
                    &TestnetOrderRequest {
                        symbol: sym,
                        side: after.side,
                        qty: reduce_qty,
                        stop_price: after.stop_price,
                        client_order_id: &cid,
                        spec: Some(spec),
                    },
                    after.qty,
                )
                .await
            {
                Ok(r) => {
                    state
                        .append_strategy_log(
                            "INFO",
                            sym,
                            format!(
                                "Testnet 2R 减半平仓并更新保本止损: orderId={}, stopId={:?}, reduceQty={}",
                                r.entry_order_id, r.stop_order_id, r.executed_qty
                            ),
                        )
                        .await;
                }
                Err(err) => {
                    handle_testnet_order_failure(
                        state,
                        sym,
                        err,
                        Some(prev),
                        prev_available_margin,
                        &after,
                        bar_open_time_ms,
                        now_ms,
                    )
                    .await;
                }
            }
        }
        (Some(prev), Some(after)) if (after.stop_price - prev.stop_price).abs() > 1e-9 => {
            let cid = format!("bcm_sl_{}_{}", sym.to_lowercase(), now_ms);
            match exec
                .replace_protective_stop(
                    api_key,
                    api_secret,
                    &TestnetOrderRequest {
                        symbol: sym,
                        side: after.side,
                        qty: after.qty,
                        stop_price: after.stop_price,
                        client_order_id: &cid,
                        spec: Some(spec),
                    },
                )
                .await
            {
                Ok(stop_id) => {
                    state
                        .append_strategy_log(
                            "INFO",
                            sym,
                            format!(
                                "Testnet 保护止损已更新: stopId={stop_id}, stopPrice={:.2}",
                                after.stop_price
                            ),
                        )
                        .await;
                }
                Err(err) => {
                    handle_testnet_order_failure(
                        state,
                        sym,
                        err,
                        Some(prev),
                        prev_available_margin,
                        &after,
                        bar_open_time_ms,
                        now_ms,
                    )
                    .await;
                }
            }
        }
        (Some(_), None) => {
            let mut specs = HashMap::new();
            specs.insert(sym.to_ascii_uppercase(), spec.clone());
            match exec
                .close_symbols(api_key, api_secret, &[sym.to_string()], &specs)
                .await
            {
                Ok(actions) => {
                    for act in actions {
                        state.append_strategy_log("INFO", sym, act).await;
                    }
                }
                Err(err) => {
                    state
                        .append_strategy_log("ERROR", sym, format!("Testnet 平仓同步失败: {err}"))
                        .await;
                    let mut paper = state.paper_portfolio.write().await;
                    paper.circuit_breaker_reason = Some(format!(
                        "Testnet {sym} 平仓同步失败，请核对测试网持仓: {err}"
                    ));
                }
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use bcm_core::{default_symbol_trade_spec, PositionSideLabel};
    use std::sync::Mutex;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    fn sample_position(symbol: &str) -> AutoPosition {
        AutoPosition {
            symbol: symbol.into(),
            side: PositionSideLabel::Long,
            qty: 0.05,
            entry_price: 50_000.0,
            mark_price: 50_100.0,
            initial_stop: 49_000.0,
            stop_price: 49_000.0,
            take_profit_price: None,
            liquidation_price: 40_000.0,
            leverage: 5,
            margin_used_usdt: 500.0,
            unrealized_pnl_usdt: 5.0,
            pyramid_count: 0,
            partial_taken: false,
            opened_at_ms: 1_000,
            entry_fee_usdt: 0.0,
            opened_bar_open_time_ms: None,
        }
    }

    #[tokio::test]
    async fn test_worker_stop_market_failure_compensates_logs_error_and_syncs_paper() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let (status, body) = if line.contains("type=STOP_MARKET") {
                        ("400 Bad Request", r#"{"code":-2021,"msg":"Order would immediately trigger."}"#)
                    } else if line.contains("reduceOnly=true") {
                        ("200 OK", r#"{"orderId":5002,"executedQty":"0.05","avgPrice":"50000"}"#)
                    } else {
                        ("200 OK", r#"{"orderId":5001,"status":"FILLED","executedQty":"0.05","avgPrice":"50000"}"#)
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let state = Arc::new(AppCoreState::new_in_memory().expect("in-memory"));
        {
            let mut paper = state.paper_portfolio.write().await;
            paper.available_margin_usdt = 498.75;
            paper.open_positions.push(sample_position("BTCUSDT"));
            paper.refresh_equity();
        }
        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("exec");
        let spec = default_symbol_trade_spec("BTCUSDT");

        sync_paper_action_to_testnet(
            &state, &exec, "k", "s", "BTCUSDT", None, 1_000.0, &spec, 900_000, 2_000,
        )
        .await;

        let paper = state.paper_portfolio.read().await;
        assert!(paper.open_positions.is_empty(), "paper position must be flattened after compensated stop failure");
        assert!(!paper.kill_switch_triggered);
        drop(paper);

        // Same closed bar timestamp must now be guarded against 30s retry loops
        assert!(should_skip_failed_testnet_bar(&state, "BTCUSDT", 900_000).await);
        assert!(!should_skip_failed_testnet_bar(&state, "BTCUSDT", 1_800_000).await);

        let logs = state.strategy_logs.read().await;
        assert!(logs.iter().any(|l| l.level == "ERROR" && l.message.contains("Testnet 下单失败")));
        assert!(logs.iter().any(|l| l.level == "WARN" && l.message.contains("补偿平仓")));

        let recorded = requests.lock().unwrap();
        assert!(recorded.iter().any(|l| l.contains("symbol=BTCUSDT") && l.contains("reduceOnly=true")));
    }

    #[tokio::test]
    async fn test_worker_stop_and_compensation_failure_triggers_kill_switch_and_stops_auto() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();

                    let (status, body) = if line.contains("type=STOP_MARKET") {
                        ("400 Bad Request", r#"{"code":-1111,"msg":"bad stop"}"#)
                    } else if line.contains("reduceOnly=true") {
                        ("500 Internal Server Error", r#"{"code":-1000,"msg":"close failed"}"#)
                    } else {
                        ("200 OK", r#"{"orderId":5101,"status":"FILLED","executedQty":"0.05","avgPrice":"50000"}"#)
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let state = Arc::new(AppCoreState::new_in_memory().expect("in-memory"));
        {
            let mut cfg = state.strategy_config.write().await;
            cfg.auto_enabled = true;
            cfg.mode = ExecutionMode::BinanceTestnet;
        }
        {
            let mut paper = state.paper_portfolio.write().await;
            paper.available_margin_usdt = 498.75;
            paper.open_positions.push(sample_position("BTCUSDT"));
            paper.refresh_equity();
        }
        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("exec");
        let spec = default_symbol_trade_spec("BTCUSDT");

        sync_paper_action_to_testnet(
            &state, &exec, "k", "s", "BTCUSDT", None, 1_000.0, &spec, 900_000, 3_000,
        )
        .await;

        assert!(state.paper_portfolio.read().await.kill_switch_triggered);
        assert!(state.paper_portfolio.read().await.circuit_breaker_reason.is_some());
        assert!(!state.strategy_config.read().await.auto_enabled);
        let logs = state.strategy_logs.read().await;
        assert!(logs.iter().any(|l| l.level == "ERROR" && l.message.contains("紧急熔断")));
    }

    #[tokio::test]
    async fn test_worker_entry_rejection_rolls_back_paper_open_cleanly() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let _ = s.read(&mut buf).await;
                    let body = r#"{"code":-2019,"msg":"Margin is insufficient."}"#;
                    let resp = format!(
                        "HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let state = Arc::new(AppCoreState::new_in_memory().expect("in-memory"));
        {
            let mut paper = state.paper_portfolio.write().await;
            paper.available_margin_usdt = 498.75; // 1000 - 500 - 1.25 open_fee
            paper.open_positions.push(sample_position("BTCUSDT"));
            paper.refresh_equity();
        }
        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("exec");
        let spec = default_symbol_trade_spec("BTCUSDT");

        sync_paper_action_to_testnet(
            &state, &exec, "k", "s", "BTCUSDT", None, 1_000.0, &spec, 900_000, 4_000,
        )
        .await;

        let paper = state.paper_portfolio.read().await;
        assert!(paper.open_positions.is_empty());
        assert!(paper.closed_trades.is_empty(), "unfilled entry rollback must not create a phantom trade");
        assert!((paper.available_margin_usdt - 1_000.0).abs() < 1e-6);
        drop(paper);
        assert!(should_skip_failed_testnet_bar(&state, "BTCUSDT", 900_000).await);
    }

    #[tokio::test]
    async fn test_worker_pyramid_add_syncs_testnet_and_rolls_back_on_entry_rejection() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let (status, body) = if line.contains("newClientOrderId=bcm_pyr_btcusdt_6000") {
                        ("400 Bad Request", r#"{"code":-2019,"msg":"Margin is insufficient."}"#)
                    } else if line.contains("DELETE /fapi/v1/allOpenOrders") {
                        ("200 OK", r#"{"code":200,"msg":"success"}"#)
                    } else {
                        ("200 OK", r#"{"orderId":7001,"status":"FILLED","executedQty":"0.03","avgPrice":"51000"}"#)
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let state = Arc::new(AppCoreState::new_in_memory().expect("in-memory"));
        let prev = sample_position("BTCUSDT");
        let mut after = prev.clone();
        after.qty = 0.08;
        after.stop_price = 50_000.0;
        after.margin_used_usdt = 800.0;
        after.pyramid_count = 1;

        {
            let mut paper = state.paper_portfolio.write().await;
            paper.available_margin_usdt = 198.0;
            paper.open_positions.push(after.clone());
            paper.refresh_equity();
        }
        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("exec");
        let spec = default_symbol_trade_spec("BTCUSDT");

        // 1. Add-on succeeds: sends 0.03 add-on + cancels old stop + places new STOP_MARKET @ 50000
        sync_paper_action_to_testnet(
            &state, &exec, "k", "s", "BTCUSDT", Some(&prev), 498.75, &spec, 900_000, 5_000,
        )
        .await;
        {
            let recorded = requests.lock().unwrap();
            assert!(recorded.iter().any(|l| l.contains("quantity=0.030") && l.contains("type=MARKET")));
            assert!(recorded.iter().any(|l| l.contains("DELETE /fapi/v1/allOpenOrders") && l.contains("symbol=BTCUSDT")));
            assert!(recorded.iter().any(|l| l.contains("type=STOP_MARKET") && l.contains("stopPrice=50000.0")));
        }

        // 2. If pyramid add-on is rejected, Paper rolls back cleanly to `prev` snapshot
        sync_paper_action_to_testnet(
            &state, &exec, "k", "s", "BTCUSDT", Some(&prev), 498.75, &spec, 1_800_000, 6_000,
        )
        .await;
        let paper = state.paper_portfolio.read().await;
        assert_eq!(paper.open_positions.len(), 1);
        assert!((paper.open_positions[0].qty - 0.05).abs() < 1e-9);
        assert!((paper.available_margin_usdt - 498.75).abs() < 1e-6);
    }

    #[tokio::test]
    async fn test_worker_single_symbol_close_does_not_close_other_testnet_positions() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let body = if line.contains("/fapi/v2/positionRisk") {
                        r#"[
                            {"symbol":"BTCUSDT","positionAmt":"0.05","entryPrice":"50000","markPrice":"50200","unRealizedProfit":"10.0","leverage":"5"},
                            {"symbol":"ETHUSDT","positionAmt":"1.50","entryPrice":"2500","markPrice":"2520","unRealizedProfit":"30.0","leverage":"5"}
                        ]"#
                    } else if line.contains("DELETE /fapi/v1/allOpenOrders") {
                        r#"{"code":200,"msg":"success"}"#
                    } else {
                        r#"{"orderId":6001,"executedQty":"0.05","avgPrice":"50200"}"#
                    };
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let state = Arc::new(AppCoreState::new_in_memory().expect("in-memory"));
        // Paper already closed BTCUSDT (so prev_pos=Some, after_pos=None), while ETHUSDT remains open
        let prev_btc = sample_position("BTCUSDT");
        {
            let mut paper = state.paper_portfolio.write().await;
            paper.open_positions.push(sample_position("ETHUSDT"));
        }
        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("exec");
        let spec = default_symbol_trade_spec("BTCUSDT");

        sync_paper_action_to_testnet(
            &state, &exec, "k", "s", "BTCUSDT", Some(&prev_btc), 500.0, &spec, 900_000, 5_000,
        )
        .await;

        let recorded = requests.lock().unwrap();
        assert!(recorded.iter().any(|l| l.contains("DELETE /fapi/v1/allOpenOrders") && l.contains("symbol=BTCUSDT")));
        assert!(recorded.iter().any(|l| l.contains("POST /fapi/v1/order") && l.contains("symbol=BTCUSDT") && l.contains("reduceOnly=true")));
        assert!(
            !recorded.iter().any(|l| l.contains("ETHUSDT")),
            "single-symbol close must NEVER cancel or close ETHUSDT: {recorded:?}"
        );
    }

    fn make_bar(open_time_ms: i64, open: f64, high: f64, low: f64, close: f64) -> KlineBar {
        KlineBar {
            open_time_ms,
            close_time_ms: open_time_ms + 899_999,
            open,
            high,
            low,
            close,
            volume: 1_000.0,
            quote_volume: 100_000.0,
            is_closed: true,
        }
    }

    #[tokio::test]
    async fn test_worker_process_symbol_bars_prevents_same_bar_wick_loop_and_monitors_live_price() {
        let state = Arc::new(AppCoreState::new_in_memory().expect("in-memory"));
        *state.paper_portfolio.write().await = bcm_strategy::PaperPortfolio::new(1_000.0, 0);
        let fc = state.futures_client().await;
        let mut cfg = StrategyConfig {
            auto_enabled: true,
            preset: bcm_strategy::StrategyPreset::TrendBreakout,
            ..Default::default()
        };
        cfg.symbols = vec!["SOLUSDT".into()];

        let mut bars = Vec::new();
        for i in 0..55 {
            let wave = if i % 3 == 0 { -0.7 } else { 0.35 };
            let p = 100.0 + (i as f64) * 0.25 + wave;
            bars.push(make_bar(i * 900_000, p - 0.3, p + 0.6, p - 0.6, p));
        }
        // Closed breakout bar with deep lower wick (low=105.0, close=121.0)
        bars.push(make_bar(55 * 900_000, 114.5, 121.5, 105.0, 121.0));
        // Forming live candle at index 56 (currently at 122.0)
        bars.push(make_bar(56 * 900_000, 121.0, 122.2, 120.8, 122.0));

        // Poll 1: opens Long on closed bar 55, updates mark_price to live 122.0
        let c1 = process_symbol_bars(
            &state,
            &fc,
            "SOLUSDT",
            &bars,
            &cfg,
            None,
            None,
            None,
            56 * 900_000 + 5_000,
        )
        .await;
        assert!(c1);
        {
            let paper = state.paper_portfolio.read().await;
            assert_eq!(paper.open_positions.len(), 1);
            assert!((paper.open_positions[0].mark_price - 122.0).abs() < 1e-6);
            assert!(paper.open_positions[0].stop_price > 105.0);
        }

        // Poll 2 (30s later, same closed bar 55, live price moved to 122.5): must NOT re-open or wick-stop
        bars.last_mut().unwrap().close = 122.5;
        let c2 = process_symbol_bars(
            &state,
            &fc,
            "SOLUSDT",
            &bars,
            &cfg,
            None,
            None,
            None,
            56 * 900_000 + 35_000,
        )
        .await;
        assert!(!c2);

        // Poll 2b: simulate midnight rollover on same bar with sharp spike -> anchor stays at day-0 close (122.5),
        // then dropping back to 122.0 does not falsely trip breaker, while a genuine drop triggers SL.
        let midnight_ms = 86_400_000 + 5_000;
        bars.last_mut().unwrap().close = 122.5;
        let c_mid = process_symbol_bars(
            &state,
            &fc,
            "SOLUSDT",
            &bars,
            &cfg,
            None,
            None,
            None,
            midnight_ms,
        )
        .await;
        assert!(c_mid, "day rollover must mark state dirty for persistence");
        {
            let paper = state.paper_portfolio.read().await;
            assert_eq!(paper.open_positions.len(), 1);
            assert!(paper.closed_trades.is_empty());
            assert!((paper.open_positions[0].mark_price - 122.5).abs() < 1e-6);
        }

        // Poll 3 (same closed bar 55, live price actually drops below stop_price): real-time SL triggers
        let stop_px = state.paper_portfolio.read().await.open_positions[0].stop_price;
        bars.last_mut().unwrap().close = stop_px - 0.5;
        let c3 = process_symbol_bars(
            &state,
            &fc,
            "SOLUSDT",
            &bars,
            &cfg,
            None,
            None,
            None,
            midnight_ms + 30_000,
        )
        .await;
        assert!(c3);
        let paper = state.paper_portfolio.read().await;
        assert!(paper.open_positions.is_empty());
        assert_eq!(paper.closed_trades.len(), 1);
        assert!(paper.closed_trades[0].close_reason.contains("实时触发硬止损"));
    }

    #[tokio::test]
    async fn test_worker_2r_partial_reduce_syncs_testnet_and_rolls_back_on_rejection() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let (status, body) = if line.contains("newClientOrderId=bcm_2r_btcusdt_9000") {
                        ("400 Bad Request", r#"{"code":-2022,"msg":"ReduceOnly Order is rejected."}"#)
                    } else if line.contains("DELETE /fapi/v1/allOpenOrders") {
                        ("200 OK", r#"{"code":200,"msg":"success"}"#)
                    } else if line.contains("type=STOP_MARKET") {
                        ("200 OK", r#"{"orderId":9002}"#)
                    } else {
                        ("200 OK", r#"{"orderId":9001,"status":"FILLED","executedQty":"0.025","avgPrice":"52000"}"#)
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let state = Arc::new(AppCoreState::new_in_memory().expect("in-memory"));
        let prev = sample_position("BTCUSDT");
        let mut after = prev.clone();
        after.qty = 0.025;
        after.stop_price = 50_000.0;
        after.margin_used_usdt = 250.0;
        after.partial_taken = true;

        let partial_trade = bcm_strategy::SimulatedTrade {
            id: "paper-8000-1".into(),
            symbol: "BTCUSDT".into(),
            side: PositionSideLabel::Long,
            entry_price: 50_000.0,
            exit_price: 51_984.4,
            qty: 0.025,
            leverage: 5,
            pnl_usdt: 48.3,
            pnl_pct: 19.3,
            fee_usdt: 1.3,
            close_reason: "2R 减半保本".into(),
            opened_at_ms: 1_000,
            closed_at_ms: 8_000,
        };
        {
            let mut paper = state.paper_portfolio.write().await;
            paper.available_margin_usdt = 797.0;
            paper.open_positions.push(after.clone());
            paper.closed_trades.insert(0, partial_trade);
            paper.refresh_equity();
        }
        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("exec");
        let spec = default_symbol_trade_spec("BTCUSDT");

        // 1. 2R partial reduce succeeds -> sends reduceOnly=true 0.025 + replaces STOP_MARKET @ 50000
        sync_paper_action_to_testnet(
            &state, &exec, "k", "s", "BTCUSDT", Some(&prev), 498.75, &spec, 900_000, 8_000,
        )
        .await;
        {
            let recorded = requests.lock().unwrap();
            assert!(recorded.iter().any(|l| l.contains("quantity=0.025") && l.contains("reduceOnly=true")));
            assert!(recorded.iter().any(|l| l.contains("DELETE /fapi/v1/allOpenOrders")));
            assert!(recorded.iter().any(|l| l.contains("type=STOP_MARKET") && l.contains("stopPrice=50000.0")));
        }

        // 2. If 2R reduceOnly is rejected on Testnet -> rolls back open_positions, margin, AND drops phantom 2R closed trade
        {
            let mut paper = state.paper_portfolio.write().await;
            paper.closed_trades[0].closed_at_ms = 9_000;
        }
        sync_paper_action_to_testnet(
            &state, &exec, "k", "s", "BTCUSDT", Some(&prev), 498.75, &spec, 1_800_000, 9_000,
        )
        .await;
        let paper = state.paper_portfolio.read().await;
        assert_eq!(paper.open_positions.len(), 1);
        assert!((paper.open_positions[0].qty - 0.05).abs() < 1e-9);
        assert!(!paper.open_positions[0].partial_taken);
        assert!((paper.available_margin_usdt - 498.75).abs() < 1e-6);
        assert!(paper.closed_trades.is_empty(), "rejected Testnet 2R reduce must drop phantom closed_trade");
    }

    #[tokio::test]
    async fn test_worker_2r_large_qty_precision_and_no_retry_storm_after_rejection() {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let requests = Arc::new(Mutex::new(Vec::<String>::new()));
        let req_log = requests.clone();

        tokio::spawn(async move {
            while let Ok((mut s, _)) = listener.accept().await {
                let log = req_log.clone();
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let n = s.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]).to_string();
                    let line = raw.lines().next().unwrap_or("").to_string();
                    log.lock().unwrap().push(line.clone());

                    let (status, body) = if line.contains("symbol=SOLUSDT") && line.contains("reduceOnly=true") {
                        ("400 Bad Request", r#"{"code":-2022,"msg":"ReduceOnly Order is rejected."}"#)
                    } else if line.contains("DELETE /fapi/v1/allOpenOrders") {
                        ("200 OK", r#"{"code":200,"msg":"success"}"#)
                    } else if line.contains("type=STOP_MARKET") {
                        ("200 OK", r#"{"orderId":9102}"#)
                    } else {
                        ("200 OK", r#"{"orderId":9101,"status":"FILLED","executedQty":"64.00","avgPrice":"180"}"#)
                    };
                    let resp = format!(
                        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                        body.len()
                    );
                    let _ = s.write_all(resp.as_bytes()).await;
                });
            }
        });

        let state = Arc::new(AppCoreState::new_in_memory().expect("in-memory"));
        // 1. Exact IEEE-754 subtraction: 128.01 - 64.01 must send quantity=64.00 (not 63.99)
        let mut prev = sample_position("ETHUSDT");
        prev.qty = 128.01;
        let mut after = prev.clone();
        after.qty = 64.01;
        after.stop_price = 50_000.0;
        after.partial_taken = true;
        {
            let mut paper = state.paper_portfolio.write().await;
            paper.open_positions.push(after);
        }
        let exec = TestnetExecutor::new(Some(&format!("http://{addr}"))).expect("exec");
        let centi_spec = SymbolTradeSpec {
            symbol: "ETHUSDT".into(),
            base_asset: "ETH".into(),
            quote_asset: "USDT".into(),
            tick_size: 0.01,
            step_size: 0.01,
            min_qty: 0.01,
            min_notional: 5.0,
            price_precision: 2,
            quantity_precision: 2,
        };
        sync_paper_action_to_testnet(
            &state, &exec, "k", "s", "ETHUSDT", Some(&prev), 500.0, &centi_spec, 900_000, 10_000,
        )
        .await;
        {
            let recorded = requests.lock().unwrap();
            assert!(
                recorded.iter().any(|l| l.contains("symbol=ETHUSDT") && l.contains("quantity=64.00")),
                "128.01 - 64.01 must send exact quantity=64.00 without IEEE-754 step loss: {recorded:?}"
            );
        }

        // 2. When 2R reduceOnly fails on Testnet, process_symbol_bars must NOT double-attempt in the same cycle
        //    and must NOT retry 2R on the next 30s tick for the same bar
        requests.lock().unwrap().clear();
        let fc = state.futures_client().await;
        let mut cfg = StrategyConfig {
            auto_enabled: true,
            mode: ExecutionMode::BinanceTestnet,
            preset: bcm_strategy::StrategyPreset::MeanReversion,
            risk: bcm_strategy::StrategyRiskConfig {
                daily_max_drawdown_pct: 25.0,
                ..Default::default()
            },
            ..Default::default()
        };
        cfg.symbols = vec!["SOLUSDT".into()];
        let mut bars = Vec::new();
        for i in 0..55 {
            let p = 100.0 + ((i % 4) as f64) * 0.15;
            bars.push(make_bar(i * 900_000, p - 0.1, p + 0.3, p - 0.3, p));
        }
        bars.push(make_bar(55 * 900_000, 100.2, 100.3, 96.0, 96.2));
        bars.push(make_bar(56 * 900_000, 96.2, 96.4, 93.0, 93.2));
        bars.push(make_bar(57 * 900_000, 93.2, 95.6, 92.8, 95.4));
        // Seed open position directly as of bar 57 (skipping Testnet open)
        {
            let mut paper = state.paper_portfolio.write().await;
            paper.open_positions.clear();
            paper.closed_trades.clear();
            paper.available_margin_usdt = 800.0;
            paper.open_positions.push(AutoPosition {
                symbol: "SOLUSDT".into(),
                side: PositionSideLabel::Long,
                qty: 10.0,
                entry_price: 95.4,
                mark_price: 95.4,
                initial_stop: 92.0,
                stop_price: 92.0,
                take_profit_price: Some(110.0),
                liquidation_price: 75.0,
                leverage: 5,
                margin_used_usdt: 190.8,
                unrealized_pnl_usdt: 0.0,
                pyramid_count: 0,
                partial_taken: false,
                opened_at_ms: 57 * 900_000 + 1_000,
                entry_fee_usdt: 0.48,
                opened_bar_open_time_ms: Some(57 * 900_000),
            });
            paper.mark_bar_processed("SOLUSDT", 57 * 900_000);
            paper.refresh_equity();
        }
        // Bar 58 closed hits 2R (target_2r = 95.4 + 2 * 3.4 = 102.2); forming bar 59 also above 2R
        bars.push(make_bar(58 * 900_000, 95.4, 102.5, 95.0, 102.3));
        bars.push(make_bar(59 * 900_000, 102.3, 102.6, 102.0, 102.4));

        let base_url = format!("http://{addr}");
        let _ = process_symbol_bars(
            &state,
            &fc,
            "SOLUSDT",
            &bars,
            &cfg,
            None,
            Some(("k", "s")),
            Some(&base_url),
            59 * 900_000 + 1_000,
        )
        .await;
        // Subsequent 30s tick on the same bar 58 (forming bar 59 still > 2R)
        let _ = process_symbol_bars(
            &state,
            &fc,
            "SOLUSDT",
            &bars,
            &cfg,
            None,
            Some(("k", "s")),
            Some(&base_url),
            59 * 900_000 + 31_000,
        )
        .await;

        let sol_attempts = requests
            .lock()
            .unwrap()
            .iter()
            .filter(|l| l.contains("symbol=SOLUSDT") && l.contains("reduceOnly=true"))
            .count();
        assert_eq!(
            sol_attempts, 1,
            "rejected 2R reduceOnly must attempt Testnet at most ONCE per bar (no same-cycle double attempt or 30s retry storm)"
        );
    }
}

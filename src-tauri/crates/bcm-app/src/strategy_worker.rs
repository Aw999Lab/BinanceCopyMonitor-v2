use crate::commands::AppCoreState;
use bcm_core::{PositionSideLabel, SymbolTradeSpec};
use bcm_strategy::{
    evaluate_signal_at, evaluate_with_ai, AiDecision, AutoPosition, ExecutionMode, SignalAction,
    TestnetExecutor, TestnetOrderError, TestnetOrderRequest,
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
        if bars.len() < 55 {
            continue;
        }
        // Evaluate strictly up to the last closed candle to prevent intrabar repainting
        let closed_bars = &bars[..bars.len() - 1];
        let last_bar_ts = closed_bars.last().map(|b| b.open_time_ms).unwrap_or(0);
        let latest_price = bars.last().map(|b| b.close).unwrap_or(0.0);

        let (existing_pos, prev_available_margin) = {
            let mut paper = state.paper_portfolio.write().await;
            paper.update_mark_price(sym, latest_price);
            let pos = paper
                .open_positions
                .iter()
                .find(|p| &p.symbol == sym)
                .cloned();
            (pos, paper.available_margin_usdt)
        };

        // Prevent 30s retry storms on the same closed candle after a Testnet open/stop failure
        if cfg.mode == ExecutionMode::BinanceTestnet
            && !state.is_sandbox()
            && should_skip_failed_testnet_bar(state, sym, last_bar_ts).await
            && existing_pos.is_none()
        {
            continue;
        }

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
                    let spec = futures_client.get_or_fetch_spec(sym).await;
                    match TestnetExecutor::new(None) {
                        Ok(exec) => {
                            sync_paper_action_to_testnet(
                                state,
                                &exec,
                                k,
                                s,
                                sym,
                                existing_pos.as_ref(),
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
            }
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
                    paper.restore_position_snapshot(prev, prev_available_margin);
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
            .find(|p| p.symbol == sym)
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
            let add_qty = after.qty - prev.qty;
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
    use bcm_core::default_symbol_trade_spec;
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
            stop_price: 49_000.0,
            take_profit_price: None,
            liquidation_price: 40_000.0,
            leverage: 5,
            margin_used_usdt: 500.0,
            unrealized_pnl_usdt: 5.0,
            pyramid_count: 0,
            opened_at_ms: 1_000,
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
}

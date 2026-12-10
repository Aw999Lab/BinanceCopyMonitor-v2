pub mod anomaly_worker;
pub mod commands;
pub mod copy_poller;
pub mod square_poller;
pub mod strategy_worker;

use bcm_binance::{LobbyQuery, SquareFeedQuery, SquareFeedTab};
use commands::{merge_ticker_into_map, AppCoreState};
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{Emitter, Manager, RunEvent};
#[cfg(desktop)]
use tauri::WindowEvent;
use tokio::sync::broadcast::error::RecvError;

const PRIORITY_SYMBOLS: &[&str] = &[
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "DOGEUSDT", "XRPUSDT", "SUIUSDT", "ADAUSDT",
    "LINKUSDT", "AVAXUSDT",
];

pub fn should_hide_on_window_close(label: &str) -> bool {
    label == "main"
}

pub fn runtime_profile_from(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() || trimmed.len() > 32 {
        return None;
    }
    if trimmed
        .bytes()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
    {
        Some(trimmed.to_string())
    } else {
        None
    }
}

pub fn profile_data_dir(base: &Path, profile: Option<&str>) -> PathBuf {
    match runtime_profile_from(profile) {
        Some(p) => base.join("profiles").join(p),
        None => base.to_path_buf(),
    }
}

#[cfg(desktop)]
fn setup_desktop_tray(app: &tauri::App, shutdown: tokio_util::sync::CancellationToken) {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let Ok(show_item) = MenuItem::with_id(app, "show_main", "显示主界面", true, None::<&str>) else {
        return;
    };
    let Ok(quit_item) = MenuItem::with_id(app, "quit_app", "退出程序", true, None::<&str>) else {
        return;
    };
    let Ok(menu) = Menu::with_items(app, &[&show_item, &quit_item]) else {
        return;
    };

    let mut builder = TrayIconBuilder::new()
        .menu(&menu)
        .tooltip("BCM Terminal")
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                if let Some(win) = tray.app_handle().get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
        })
        .on_menu_event(move |app_handle, event| match event.id.as_ref() {
            "show_main" => {
                if let Some(win) = app_handle.get_webview_window("main") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }
            "quit_app" => {
                shutdown.cancel();
                app_handle.exit(0);
            }
            _ => {}
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }
    let _ = builder.build(app);
}

#[cfg(desktop)]
fn setup_desktop_alert_overlay(app: &tauri::App) {
    if app.get_webview_window("alert-overlay").is_some() {
        return;
    }
    let _ = tauri::WebviewWindowBuilder::new(
        app,
        "alert-overlay",
        tauri::WebviewUrl::App("index.html#alert-overlay".into()),
    )
    .title("BCM Terminal Signal")
    .inner_size(
        commands::ALERT_OVERLAY_LOGICAL_WIDTH,
        commands::ALERT_OVERLAY_LOGICAL_HEIGHT,
    )
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .resizable(false)
    .focused(false)
    .build();
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let active_profile = runtime_profile_from(std::env::var("BCM_PROFILE").ok().as_deref());
    #[cfg(desktop)]
    let is_sandbox = active_profile.is_some();

    let builder = tauri::Builder::default();
    #[cfg(desktop)]
    let builder = {
        let b = if !is_sandbox {
            builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.unminimize();
                    let _ = win.show();
                    let _ = win.set_focus();
                }
            }))
        } else {
            builder
        };
        b.plugin(tauri_plugin_updater::Builder::new().build())
    };

    let setup_profile = active_profile.clone();
    let app = builder
        .on_window_event(move |window, event| {
            #[cfg(not(desktop))]
            let _ = (window, event);
            #[cfg(desktop)]
            if let WindowEvent::CloseRequested { api, .. } = event {
                let sandbox_mode = window
                    .app_handle()
                    .try_state::<Arc<AppCoreState>>()
                    .map(|s| s.is_sandbox())
                    .unwrap_or(is_sandbox);
                if !sandbox_mode && should_hide_on_window_close(window.label()) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(move |app| {
            let base_data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("com.bcm.terminal"));
            let data_dir = profile_data_dir(&base_data_dir, setup_profile.as_deref());
            let db_path = data_dir.join("bcm_v2.sqlite3");

            let state = Arc::new(
                AppCoreState::open_at(&db_path).unwrap_or_else(|err| {
                    eprintln!(
                        "[bcm-app] failed to initialize persistent SQLite database ({err}); falling back to in-memory store"
                    );
                    AppCoreState::new_in_memory()
                        .expect("failed to initialize fallback in-memory state")
                }),
            );
            state.set_runtime_profile(setup_profile.clone());
            app.manage(state.clone());

            #[cfg(desktop)]
            if setup_profile.is_some() {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.set_title("BCM Terminal [试用分身]");
                    let _ = win.set_skip_taskbar(true);
                    let _ = win.set_always_on_bottom(true);
                }
            } else {
                setup_desktop_tray(app, state.shutdown.clone());
                setup_desktop_alert_overlay(app);
            }

            let initial_proxy = state
                .get_settings_sync()
                .map(|s| s.proxy_mode)
                .unwrap_or_default();
            state.set_futures_app_handle(app.handle().clone());
            state.restart_ws_stream(initial_proxy);

            let state_probe = state.clone();
            tauri::async_runtime::spawn(async move {
                let pool = state_probe.endpoint_pool.read().await.clone();
                let bapi = state_probe.bapi_pool.read().await.clone();
                let state_fapi = state_probe.clone();
                let fapi_warm = async move {
                    let _ = pool.probe_all("/fapi/v1/time").await;
                    let client = state_fapi.futures_client().await;
                    if let Ok(ticks) = client.fetch_24hr_tickers().await {
                        let _ = state_fapi.ticker_tx.send(ticks);
                    }
                };
                let state_bapi = state_probe.clone();
                let bapi_warm = async move {
                    let _ = bapi
                        .probe_all("/bapi/futures/v1/public/future/common/get-funding-info")
                        .await;
                    let warm_square_query = SquareFeedQuery {
                        tab: SquareFeedTab::Discover,
                        page_index: 1,
                        page_size: 12,
                        coin: None,
                    };
                    let warm_copy_lobby_query = LobbyQuery {
                        page_number: 1,
                        page_size: 20,
                        time_range: "30D".into(),
                        data_type: "PNL".into(),
                        nickname: String::new(),
                        hide_full: false,
                    };
                    let _ = tokio::join!(
                        state_bapi.get_or_fetch_square_feed(
                            &warm_square_query,
                            AppCoreState::SQUARE_FEED_CACHE_TTL_MS,
                        ),
                        state_bapi.get_or_fetch_copy_lobby(
                            &warm_copy_lobby_query,
                            AppCoreState::COPY_LOBBY_CACHE_TTL_MS,
                        )
                    );
                };
                tokio::join!(fapi_warm, bapi_warm);
            });

            let state_rest_ticker = state.clone();
            tauri::async_runtime::spawn(async move {
                let mut consecutive_errs: u32 = 0;
                loop {
                    let backoff_wait = if consecutive_errs > 0 {
                        let exp_secs = (6u64 << consecutive_errs.min(3)).min(30);
                        Duration::from_secs(exp_secs)
                    } else {
                        Duration::from_secs(5)
                    };
                    tokio::select! {
                        _ = state_rest_ticker.shutdown.cancelled() => break,
                        _ = tokio::time::sleep(backoff_wait) => {}
                    }
                    let now_ms = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    let last_ws = state_rest_ticker
                        .last_ws_mini_ticker_ms
                        .load(Ordering::Relaxed);
                    if last_ws == 0 || now_ms.saturating_sub(last_ws) >= 5_000 {
                        let client = state_rest_ticker.futures_client().await;
                        match client.fetch_24hr_tickers().await {
                            Ok(ticks) => {
                                consecutive_errs = 0;
                                let _ = state_rest_ticker.ticker_tx.send(ticks);
                            }
                            Err(err) => {
                                consecutive_errs = consecutive_errs.saturating_add(1);
                                let rl_backoff = anomaly_worker::rate_limit_backoff_duration(&err);
                                if !rl_backoff.is_zero() {
                                    tokio::select! {
                                        _ = state_rest_ticker.shutdown.cancelled() => break,
                                        _ = tokio::time::sleep(rl_backoff) => {}
                                    }
                                }
                            }
                        }
                    } else {
                        consecutive_errs = 0;
                    }
                }
            });

            copy_poller::spawn_copy_monitor_poller(app.handle().clone(), state.clone());
            anomaly_worker::spawn_anomaly_monitor(app.handle().clone(), state.clone());
            square_poller::spawn_square_monitor_poller(app.handle().clone(), state.clone());
            strategy_worker::spawn_strategy_worker(app.handle().clone(), state.clone());
            strategy_worker::spawn_meme_radar_worker(app.handle().clone(), state.clone());

            let state_maint = state.clone();
            tauri::async_runtime::spawn(async move {
                let mut ticker = tokio::time::interval(Duration::from_secs(600));
                ticker.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
                ticker.tick().await;
                loop {
                    tokio::select! {
                        _ = state_maint.shutdown.cancelled() => break,
                        _ = ticker.tick() => {
                            let storage = state_maint.storage.clone();
                            let _ = tokio::task::spawn_blocking(move || {
                                let _ = storage.wal_checkpoint_truncate();
                            })
                            .await;
                        }
                    }
                }
            });

            let mut rx = state.ticker_tx.subscribe();
            let app_handle = app.handle().clone();
            let state_ticks = state.clone();
            tauri::async_runtime::spawn(async move {
                let mut last_emit = Instant::now() - Duration::from_secs(1);
                loop {
                    tokio::select! {
                        _ = state_ticks.shutdown.cancelled() => break,
                        res = rx.recv() => {
                            let batch = match res {
                                Ok(b) => b,
                                Err(RecvError::Lagged(_)) => continue,
                                Err(RecvError::Closed) => break,
                            };
                            let is_multi_symbol = batch.len() > 1;
                            {
                                let mut map = state_ticks.latest_ticks.write().await;
                                for tick in batch {
                                    merge_ticker_into_map(&mut map, tick);
                                }
                            }
                            if is_multi_symbol || last_emit.elapsed() >= Duration::from_millis(250) {
                                last_emit = Instant::now();
                                let active_sym = state_ticks
                                    .active_futures_sub
                                    .lock()
                                    .map(|g| g.0.clone())
                                    .unwrap_or_else(|p| p.into_inner().0.clone());
                                let map = state_ticks.latest_ticks.read().await;
                                let mut emit_subset: Vec<_> = PRIORITY_SYMBOLS
                                    .iter()
                                    .filter_map(|sym| map.get(*sym).cloned())
                                    .collect();
                                if !PRIORITY_SYMBOLS.contains(&active_sym.as_str()) {
                                    if let Some(active_tick) = map.get(&active_sym).cloned() {
                                        emit_subset.push(active_tick);
                                    }
                                }
                                drop(map);
                                if !emit_subset.is_empty() {
                                    let _ = app_handle.emit("ticker-batch", &emit_subset);
                                }
                            }
                        }
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_settings,
            commands::save_settings,
            commands::save_secret,
            commands::get_secret_status,
            commands::test_channel,
            commands::probe_endpoints,
            commands::get_endpoint_health,
            commands::list_alerts,
            commands::get_initial_ticks,
            commands::trigger_demo_alert,
            commands::dismiss_alert_overlay,
            commands::query_copy_lobby,
            commands::get_cached_copy_lobby,
            commands::get_trader_snapshot,
            commands::get_cached_trader_snapshots,
            commands::list_watched_traders,
            commands::upsert_watched_trader,
            commands::remove_watched_trader,
            commands::get_derivatives_overview,
            commands::list_elf_anomalies,
            commands::get_anomaly_rule_config,
            commands::get_anomaly_ws_status,
            commands::save_anomaly_rule_config,
            commands::list_price_alert_rules,
            commands::upsert_price_alert_rule,
            commands::delete_price_alert_rule,
            commands::get_futures_market_snapshot,
            commands::subscribe_futures_market,
            commands::query_square_feed,
            commands::get_square_comments,
            commands::list_watched_square_creators,
            commands::upsert_watched_square_creator,
            commands::remove_watched_square_creator,
            commands::list_square_bookmarks,
            commands::toggle_square_bookmark,
            commands::list_cached_square_posts,
            commands::get_personal_account_snapshot,
            commands::compare_personal_with_trader,
            commands::check_app_update,
            commands::install_app_update,
            commands::get_runtime_profile,
            commands::get_strategy_state,
            commands::save_strategy_config,
            commands::run_strategy_backtest,
            commands::compare_strategy_presets,
            commands::reset_paper_portfolio,
            commands::trigger_strategy_kill_switch,
            commands::test_testnet_connection,
            commands::get_meme_radar_state,
            commands::save_meme_sniper_config,
            commands::scan_golden_dogs_now,
            commands::paper_snipe_golden_dog,
            commands::close_paper_meme_position,
            commands::reset_paper_meme_portfolio,
        ])
        .build(tauri::generate_context!())
        .expect("error while building Binance Copy Monitor Tauri application");

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit) {
            if let Some(state) = app_handle.try_state::<Arc<AppCoreState>>() {
                state.shutdown.cancel();
                let _ = state.storage.wal_checkpoint_truncate();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{profile_data_dir, runtime_profile_from};
    use std::path::Path;

    #[test]
    fn test_runtime_profile_validation_and_data_dir_isolation() {
        assert_eq!(runtime_profile_from(Some("dogfood")), Some("dogfood".to_string()));
        assert_eq!(runtime_profile_from(Some("ai-user-1")), Some("ai-user-1".to_string()));
        assert_eq!(runtime_profile_from(None), None);
        assert_eq!(runtime_profile_from(Some("")), None);
        assert_eq!(runtime_profile_from(Some("../escape")), None);
        assert_eq!(runtime_profile_from(Some("DogFood")), None);
        let too_long = "a".repeat(33);
        assert_eq!(runtime_profile_from(Some(&too_long)), None);

        let base = Path::new("app_data_base");
        assert_eq!(profile_data_dir(base, None), base);
        assert_eq!(
            profile_data_dir(base, Some("dogfood")),
            base.join("profiles").join("dogfood")
        );
        assert_eq!(profile_data_dir(base, Some("../bad")), base);
    }
}

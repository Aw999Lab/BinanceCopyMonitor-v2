pub mod commands;

use bcm_binance::{spawn_mini_ticker_stream, DEFAULT_FSTREAM_WS_URLS};
use commands::AppCoreState;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager};

const PRIORITY_SYMBOLS: &[&str] = &[
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "DOGEUSDT", "XRPUSDT", "SUIUSDT", "ADAUSDT",
    "LINKUSDT", "AVAXUSDT",
];

#[cfg(desktop)]
fn setup_desktop_tray(app: &tauri::App, shutdown: tokio_util::sync::CancellationToken) {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::TrayIconBuilder;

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
        .tooltip("Binance Futures & Copy Monitor")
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

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("com.bcm.terminal"));
            let db_path = data_dir.join("bcm_v2.sqlite3");

            let state = Arc::new(
                AppCoreState::open_at(&db_path)
                    .or_else(|_| AppCoreState::new_in_memory())
                    .expect("initialize AppCoreState"),
            );
            app.manage(state.clone());

            #[cfg(desktop)]
            setup_desktop_tray(app, state.shutdown.clone());

            let state_probe = state.clone();
            tauri::async_runtime::spawn(async move {
                let pool = state_probe.endpoint_pool.read().await.clone();
                let _ = pool.probe_all("/fapi/v1/time").await;
            });

            let (tx, mut rx) = tokio::sync::broadcast::channel(32);
            let ws_urls: Vec<String> = DEFAULT_FSTREAM_WS_URLS
                .iter()
                .map(|u| (*u).to_string())
                .collect();
            let _ws_handle = spawn_mini_ticker_stream(ws_urls, tx, state.shutdown.clone());

            let app_handle = app.handle().clone();
            let state_ticks = state.clone();
            tauri::async_runtime::spawn(async move {
                let mut last_emit = Instant::now() - Duration::from_secs(1);
                loop {
                    tokio::select! {
                        _ = state_ticks.shutdown.cancelled() => break,
                        res = rx.recv() => {
                            let Ok(batch) = res else { continue; };
                            let mut emit_subset = Vec::new();
                            {
                                let mut map = state_ticks.latest_ticks.write().await;
                                for tick in batch {
                                    if PRIORITY_SYMBOLS.contains(&tick.symbol.as_str()) {
                                        emit_subset.push(tick.clone());
                                    }
                                    map.insert(tick.symbol.clone(), tick);
                                }
                            }
                            if !emit_subset.is_empty() && last_emit.elapsed() >= Duration::from_millis(250) {
                                last_emit = Instant::now();
                                let _ = app_handle.emit("ticker-batch", &emit_subset);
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
            commands::list_alerts,
            commands::get_initial_ticks,
            commands::trigger_demo_alert,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Binance Copy Monitor Tauri application");
}

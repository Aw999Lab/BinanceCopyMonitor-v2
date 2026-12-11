pub mod anomaly_worker;
pub mod commands;
pub mod copy_poller;
pub mod square_poller;
pub mod strategy_worker;

use bcm_binance::{LobbyQuery, SquareFeedQuery, SquareFeedTab};
use commands::{merge_ticker_into_map, AppCoreState};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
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

pub(crate) fn shutdown_and_checkpoint_storage(
    shutdown: &tokio_util::sync::CancellationToken,
    storage: &bcm_storage::Storage,
    drain_window: Duration,
) -> Result<(), bcm_storage::StorageError> {
    shutdown.cancel();
    if !drain_window.is_zero() {
        std::thread::sleep(drain_window);
    }
    storage.wal_checkpoint_truncate()
}

pub fn should_hide_on_window_close(label: &str) -> bool {
    label == "main"
}

pub(crate) fn is_command_allowed_for_window(window_label: &str, command: &str) -> bool {
    match window_label {
        "alert-overlay" => matches!(
            command,
            "get_overlay_theme" | "get_overlay_pending_alerts" | "dismiss_alert_overlay"
        ),
        "main" => true,
        _ => false,
    }
}

fn invoke_with_window_acl<R: tauri::Runtime>(
    inner: impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<R>) -> bool + Send + Sync + 'static {
    move |invoke| {
        let label = invoke.message.webview().label().to_string();
        let cmd = invoke.message.command().to_string();
        if !is_command_allowed_for_window(&label, &cmd) {
            invoke
                .resolver
                .reject(format!("权限不足：窗口 '{label}' 无权调用命令 '{cmd}'"));
            return true;
        }
        inner(invoke)
    }
}

pub fn should_hide_window_on_close(
    label: &str,
    sandbox_mode: bool,
    tray_available: bool,
) -> bool {
    if sandbox_mode {
        return false;
    }
    match label {
        "alert-overlay" => true,
        "main" => tray_available,
        _ => false,
    }
}

pub fn format_webview_startup_error_zh(err: &str) -> String {
    let lower = err.to_ascii_lowercase();
    if lower.contains("0x800700aa")
        || lower.contains("ebwebview")
        || lower.contains("user data")
        || lower.contains("in use")
    {
        format!(
            "客户端界面启动失败：WebView2 数据目录（%LOCALAPPDATA%\\com.bcm.terminal\\EBWebView）正被其他进程占用或锁定。\n\n请先关闭残留的 binance-copy-monitor / msedgewebview2 进程后重试。\n\n技术详情：{err}"
        )
    } else if lower.contains("webview2")
        || lower.contains("edge")
        || lower.contains("runtime")
        || lower.contains("0x80070002")
    {
        format!(
            "客户端界面启动失败：未检测到可用的 Microsoft Edge WebView2 运行时。\n\n请安装或修复 Microsoft Edge WebView2 Runtime 后重新打开客户端。\n\n技术详情：{err}"
        )
    } else {
        format!(
            "客户端界面初始化失败，无法创建应用窗口。\n\n请检查显卡驱动或 WebView2 运行环境后重试。\n\n技术详情：{err}"
        )
    }
}

pub(crate) fn try_acquire_profile_lock(data_dir: &Path) -> Result<std::fs::File, String> {
    std::fs::create_dir_all(data_dir)
        .map_err(|e| format!("创建沙盒数据目录失败: {e}"))?;
    let lock_path = data_dir.join("bcm-profile.lock");
    let file = std::fs::OpenOptions::new()
        .create(true)
        .read(true)
        .write(true)
        .truncate(false)
        .open(&lock_path)
        .map_err(|e| format!("打开沙盒互斥锁文件失败: {e}"))?;
    match file.try_lock() {
        Ok(()) => Ok(file),
        Err(std::fs::TryLockError::WouldBlock) => Err(
            "同配置沙盒实例已在运行中，为防止多开踩踏同一个本地数据库，已阻止本次启动".to_string(),
        ),
        Err(std::fs::TryLockError::Error(e)) => {
            Err(format!("获取沙盒互斥锁失败: {e}"))
        }
    }
}

#[cfg(desktop)]
fn restore_desktop_main_window<R: tauri::Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg(all(desktop, windows, not(test)))]
fn show_startup_error_dialog_windows(message: &str) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};
    let mut title_w: Vec<u16> = "BCM Terminal 启动失败".encode_utf16().collect();
    title_w.push(0);
    let mut body_w: Vec<u16> = message.encode_utf16().collect();
    body_w.push(0);
    // SAFETY: Null-terminated UTF-16 buffers valid for the synchronous MessageBoxW call.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            body_w.as_ptr(),
            title_w.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

fn handle_webview_build_failure(err: &str, is_sandbox: bool) {
    let msg = format_webview_startup_error_zh(err);
    eprintln!("[bcm-app] {msg}");
    if !is_sandbox {
        #[cfg(all(desktop, windows, not(test)))]
        show_startup_error_dialog_windows(&msg);
    }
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

pub const APP_DATA_DIR_ID: &str = "com.bcm.terminal";
pub const FALLBACK_HOME_DIR_NAME: &str = ".bcm-terminal";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TargetOsKind {
    Windows,
    MacOs,
    Unix,
}

impl TargetOsKind {
    pub const fn current() -> Self {
        if cfg!(target_os = "windows") {
            Self::Windows
        } else if cfg!(target_os = "macos") {
            Self::MacOs
        } else {
            Self::Unix
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DataDirResolutionKind {
    Primary,
    PersistentFallback,
    MemoryOnly,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DataDirResolution {
    pub base_dir: Option<PathBuf>,
    pub kind: DataDirResolutionKind,
    pub warning: Option<String>,
}

fn sanitize_dir_error_summary(raw_err: &str) -> &'static str {
    let lower = raw_err.to_ascii_lowercase();
    if lower.contains("empty") || raw_err.contains("空") {
        "系统返回空应用数据路径"
    } else if lower.contains("temp") || raw_err.contains("临时") {
        "系统应用数据目录位于临时目录"
    } else if lower.contains("permission denied")
        || lower.contains("access is denied")
        || lower.contains("read-only")
        || raw_err.contains("拒绝访问")
        || raw_err.contains("不可写")
    {
        "目录无写入权限"
    } else if lower.contains("not a directory")
        || lower.contains("file exists")
        || raw_err.contains("创建目录失败")
    {
        "目标路径被非目录文件占用或无法创建"
    } else {
        "系统应用数据目录解析或读写失败"
    }
}

fn normalize_path_for_prefix_cmp(path: &Path, os: TargetOsKind) -> String {
    let raw = path.to_string_lossy().replace('\\', "/");
    let trimmed = raw.trim_end_matches('/');
    if matches!(os, TargetOsKind::Windows | TargetOsKind::MacOs) {
        trimmed.to_ascii_lowercase()
    } else {
        trimmed.to_string()
    }
}

fn is_inside_temp_env(
    candidate: &Path,
    os: TargetOsKind,
    env_get: &dyn Fn(&str) -> Option<String>,
) -> bool {
    let cand_norm = normalize_path_for_prefix_cmp(candidate, os);
    for key in ["TEMP", "TMP", "TMPDIR"] {
        let Some(raw) = env_get(key) else {
            continue;
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let temp_path = Path::new(trimmed);
        // Ignore bare filesystem/drive roots like "C:\\" or "/" so invalid env vars cannot reject all disks.
        if temp_path.parent().is_none() {
            continue;
        }
        let temp_norm = normalize_path_for_prefix_cmp(temp_path, os);
        if temp_norm.is_empty() {
            continue;
        }
        if cand_norm == temp_norm
            || (cand_norm.starts_with(&temp_norm)
                && cand_norm.as_bytes().get(temp_norm.len()) == Some(&b'/'))
        {
            return true;
        }
    }
    false
}

pub fn ensure_persistent_dir_writable(dir: &Path) -> Result<(), String> {
    use std::io::Write;
    static PROBE_SEQ: AtomicU64 = AtomicU64::new(0);
    std::fs::create_dir_all(dir).map_err(|e| format!("创建目录失败: {e}"))?;
    let seq = PROBE_SEQ.fetch_add(1, Ordering::Relaxed);
    let probe_path = dir.join(format!(".bcm-dir-probe-{}-{seq}", std::process::id()));
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .open(&probe_path)
        .map_err(|e| format!("目录不可写: {e}"))?;
    let write_res = file.write_all(b"ok").and_then(|_| file.flush());
    drop(file);
    let _ = std::fs::remove_file(&probe_path);
    write_res.map_err(|e| format!("目录写入探测失败: {e}"))
}

fn persistent_fallback_candidates(
    os: TargetOsKind,
    env_get: &dyn Fn(&str) -> Option<String>,
) -> Vec<(&'static str, PathBuf)> {
    let specs: &[(&str, &[&str], &str)] = match os {
        TargetOsKind::Windows => &[
            ("APPDATA", &[APP_DATA_DIR_ID], "%APPDATA%\\com.bcm.terminal"),
            (
                "LOCALAPPDATA",
                &[APP_DATA_DIR_ID],
                "%LOCALAPPDATA%\\com.bcm.terminal",
            ),
            (
                "USERPROFILE",
                &[FALLBACK_HOME_DIR_NAME],
                "%USERPROFILE%\\.bcm-terminal",
            ),
        ],
        TargetOsKind::MacOs => &[
            (
                "HOME",
                &["Library", "Application Support", APP_DATA_DIR_ID],
                "$HOME/Library/Application Support/com.bcm.terminal",
            ),
            ("HOME", &[FALLBACK_HOME_DIR_NAME], "$HOME/.bcm-terminal"),
        ],
        TargetOsKind::Unix => &[
            (
                "XDG_DATA_HOME",
                &[APP_DATA_DIR_ID],
                "$XDG_DATA_HOME/com.bcm.terminal",
            ),
            (
                "HOME",
                &[".local", "share", APP_DATA_DIR_ID],
                "$HOME/.local/share/com.bcm.terminal",
            ),
            ("HOME", &[FALLBACK_HOME_DIR_NAME], "$HOME/.bcm-terminal"),
        ],
    };

    let mut out: Vec<(&'static str, PathBuf)> = Vec::new();
    for (env_key, segments, label) in specs {
        let Some(raw) = env_get(env_key) else {
            continue;
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            continue;
        }
        let base = Path::new(trimmed);
        if !base.is_absolute() {
            continue;
        }
        let mut candidate = base.to_path_buf();
        for seg in *segments {
            candidate.push(seg);
        }
        if is_inside_temp_env(&candidate, os, env_get) {
            continue;
        }
        if out.iter().any(|(_, existing)| existing == &candidate) {
            continue;
        }
        out.push((*label, candidate));
    }
    out
}

pub fn resolve_persistent_base_data_dir_with<FEnv, FWrite>(
    primary: Result<PathBuf, String>,
    profile: Option<&str>,
    os: TargetOsKind,
    env_get: FEnv,
    check_writable: FWrite,
) -> DataDirResolution
where
    FEnv: Fn(&str) -> Option<String>,
    FWrite: Fn(&Path) -> Result<(), String>,
{
    let mut primary_skip_dir: Option<PathBuf> = None;
    let primary_reason: &'static str = match primary {
        Ok(path) if path.as_os_str().is_empty() => "系统返回空应用数据路径",
        Ok(path) if is_inside_temp_env(&path, os, &env_get) => {
            primary_skip_dir = Some(path);
            "系统应用数据目录位于临时目录"
        }
        Ok(path) => {
            let target_dir = profile_data_dir(&path, profile);
            match check_writable(&target_dir) {
                Ok(()) => {
                    return DataDirResolution {
                        base_dir: Some(path),
                        kind: DataDirResolutionKind::Primary,
                        warning: None,
                    };
                }
                Err(err) => {
                    primary_skip_dir = Some(path);
                    sanitize_dir_error_summary(&err)
                }
            }
        }
        Err(err) => sanitize_dir_error_summary(&err),
    };

    let candidates = persistent_fallback_candidates(os, &env_get);
    let mut last_probe_reason: Option<(&'static str, &'static str)> = None;
    for (label, base_candidate) in candidates {
        if primary_skip_dir
            .as_ref()
            .is_some_and(|skip| skip == &base_candidate)
        {
            continue;
        }
        let target_dir = profile_data_dir(&base_candidate, profile);
        match check_writable(&target_dir) {
            Ok(()) => {
                return DataDirResolution {
                    base_dir: Some(base_candidate),
                    kind: DataDirResolutionKind::PersistentFallback,
                    warning: Some(format!(
                        "系统应用数据目录不可用（{primary_reason}），已改用备用持久化目录（{label}）；请检查系统目录权限，避免设置与监控记录分散。"
                    )),
                };
            }
            Err(err) => {
                last_probe_reason = Some((label, sanitize_dir_error_summary(&err)));
            }
        }
    }

    let detail = last_probe_reason
        .map(|(label, reason)| format!("（最后探测 {label} 失败：{reason}）"))
        .unwrap_or_default();
    DataDirResolution {
        base_dir: None,
        kind: DataDirResolutionKind::MemoryOnly,
        warning: Some(format!(
            "系统应用数据目录不可用（{primary_reason}）且无可用备用持久化目录（已禁止回退到系统临时目录）{detail}；当前处于仅内存保护模式，本次会话的设置与持仓不会保存，请修复目录权限后重启。"
        )),
    }
}

pub fn initialize_app_core_state_for_startup<FEnv, FWrite>(
    primary: Result<PathBuf, String>,
    profile: Option<String>,
    os: TargetOsKind,
    env_get: FEnv,
    check_writable: FWrite,
) -> Result<(AppCoreState, DataDirResolution), String>
where
    FEnv: Fn(&str) -> Option<String>,
    FWrite: Fn(&Path) -> Result<(), String>,
{
    let resolution = resolve_persistent_base_data_dir_with(
        primary,
        profile.as_deref(),
        os,
        env_get,
        check_writable,
    );

    let state = match &resolution.base_dir {
        Some(base_data_dir) => {
            let data_dir = profile_data_dir(base_data_dir, profile.as_deref());
            let profile_lock = if profile.is_some() {
                Some(try_acquire_profile_lock(&data_dir)?)
            } else {
                None
            };
            let db_path = data_dir.join("bcm_v2.sqlite3");
            let state = match AppCoreState::open_at(&db_path) {
                Ok(s) => {
                    if let Some(warn) = &resolution.warning {
                        eprintln!("[bcm-app] {warn}");
                        s.record_startup_warning(warn.clone());
                    }
                    s
                }
                Err(err) => {
                    let safe_err = bcm_core::sanitize_error_for_ui(&err);
                    eprintln!(
                        "[bcm-app] failed to initialize persistent SQLite database ({safe_err}); entering read-only degraded in-memory mode"
                    );
                    let fallback = AppCoreState::new_in_memory().map_err(|mem_err| {
                        format!(
                            "初始化内存兜底状态失败: {}",
                            bcm_core::sanitize_error_for_ui(&mem_err)
                        )
                    })?;
                    if let Some(warn) = &resolution.warning {
                        fallback.record_startup_warning(warn.clone());
                    }
                    fallback.mark_db_degraded(&db_path, &err);
                    fallback
                }
            };
            if let Some(lock_file) = profile_lock {
                state.set_profile_lock_file(lock_file);
            }
            state
        }
        None => {
            let fallback = AppCoreState::new_in_memory().map_err(|mem_err| {
                format!(
                    "初始化内存兜底状态失败: {}",
                    bcm_core::sanitize_error_for_ui(&mem_err)
                )
            })?;
            let warn = resolution.warning.clone().unwrap_or_else(|| {
                "系统应用数据目录不可用（已禁止回退到系统临时目录），当前处于仅内存保护模式；本次会话的设置与持仓不会保存。".to_string()
            });
            eprintln!("[bcm-app] {warn}");
            fallback.mark_ephemeral_memory_only(warn);
            fallback
        }
    };

    state.set_runtime_profile(profile);
    Ok((state, resolution))
}

#[cfg(desktop)]
fn setup_desktop_tray(app: &tauri::App, shutdown: tokio_util::sync::CancellationToken) -> bool {
    use tauri::menu::{Menu, MenuItem};
    use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};

    let Ok(show_item) = MenuItem::with_id(app, "show_main", "显示主界面", true, None::<&str>) else {
        return false;
    };
    let Ok(quit_item) = MenuItem::with_id(app, "quit_app", "退出程序", true, None::<&str>) else {
        return false;
    };
    let Ok(menu) = Menu::with_items(app, &[&show_item, &quit_item]) else {
        return false;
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
                restore_desktop_main_window(tray.app_handle());
            }
        })
        .on_menu_event(move |app_handle, event| match event.id.as_ref() {
            "show_main" => {
                restore_desktop_main_window(app_handle);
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
    match builder.build(app) {
        Ok(_) => true,
        Err(err) => {
            eprintln!("[bcm-app] failed to build desktop tray icon: {err}");
            false
        }
    }
}

#[cfg(desktop)]
pub(crate) fn build_desktop_alert_overlay_window(
    app: &tauri::AppHandle,
) -> Option<tauri::WebviewWindow> {
    if let Some(existing) = app.get_webview_window("alert-overlay") {
        return Some(existing);
    }
    match tauri::WebviewWindowBuilder::new(
        app,
        "alert-overlay",
        tauri::WebviewUrl::App("index.html#alert-overlay".into()),
    )
    .title("BCM Terminal 信号弹窗")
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
    .build()
    {
        Ok(win) => Some(win),
        Err(err) => {
            eprintln!("[bcm-app] failed to build alert-overlay window: {err}");
            None
        }
    }
}

#[cfg(desktop)]
fn setup_desktop_alert_overlay(app: &tauri::App) {
    let _ = build_desktop_alert_overlay_window(app.handle());
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let active_profile = runtime_profile_from(std::env::var("BCM_PROFILE").ok().as_deref());
    #[cfg(desktop)]
    let is_sandbox = active_profile.is_some();

    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_bcm_android::init());
    #[cfg(desktop)]
    let builder = if !is_sandbox {
        builder
            .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
                restore_desktop_main_window(app);
            }))
            .plugin(tauri_plugin_updater::Builder::new().build())
    } else {
        builder
    };

    let setup_profile = active_profile.clone();
    let app_build = builder
        .on_window_event(move |window, event| {
            #[cfg(not(desktop))]
            let _ = (window, event);
            #[cfg(desktop)]
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state_opt = window.app_handle().try_state::<Arc<AppCoreState>>();
                let sandbox_mode = state_opt
                    .as_ref()
                    .map(|s| s.is_sandbox())
                    .unwrap_or(is_sandbox);
                let tray_available = state_opt
                    .as_ref()
                    .map(|s| s.is_tray_available())
                    .unwrap_or(false);
                if should_hide_window_on_close(window.label(), sandbox_mode, tray_available) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .setup(move |app| {
            let (state, _resolution) = initialize_app_core_state_for_startup(
                app.path().app_data_dir().map_err(|e| e.to_string()),
                setup_profile.clone(),
                TargetOsKind::current(),
                |key| std::env::var(key).ok(),
                ensure_persistent_dir_writable,
            )
            .map_err(|err| {
                eprintln!("[bcm-app] {err}");
                std::io::Error::other(err)
            })?;
            let state = Arc::new(state);
            app.manage(state.clone());

            #[cfg(desktop)]
            if setup_profile.is_some() {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.set_title("BCM Terminal [试用分身]");
                    let _ = win.set_skip_taskbar(true);
                    let _ = win.set_always_on_bottom(true);
                }
            } else {
                let tray_ok = setup_desktop_tray(app, state.shutdown.clone());
                state.set_tray_available(tray_ok);
                setup_desktop_alert_overlay(app);
            }

            let initial_proxy = state
                .get_settings_sync()
                .map(|s| s.proxy_mode)
                .unwrap_or_default();
            state.set_futures_app_handle(app.handle().clone());
            state.restart_ws_stream(initial_proxy);

            #[cfg(target_os = "android")]
            {
                let bg_keepalive = state
                    .get_settings_sync()
                    .is_ok_and(|s| s.android_bg_keepalive_enabled.unwrap_or(false));
                if bg_keepalive && !state.is_sandbox() {
                    let app_for_android = app.handle().clone();
                    tauri::async_runtime::spawn(async move {
                        use tauri_plugin_bcm_android::BcmAndroidExt;
                        let _ = app_for_android
                            .bcm_android()
                            .set_foreground_service(true)
                            .await;
                    });
                }
            }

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

            let state_proxy_watch = state.clone();
            tauri::async_runtime::spawn(async move {
                loop {
                    tokio::select! {
                        _ = state_proxy_watch.shutdown.cancelled() => break,
                        _ = tokio::time::sleep(Duration::from_secs(3)) => {}
                    }
                    state_proxy_watch.sync_system_proxy_if_changed().await;
                }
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
                            let storage = state_maint.active_storage();
                            match tokio::task::spawn_blocking(move || {
                                if let Err(err) = storage.reclaim_freelist_if_needed(64, 512) {
                                    eprintln!("[bcm-app] periodic freelist reclaim failed: {err}");
                                }
                                storage.wal_checkpoint_truncate()
                            })
                            .await
                            {
                                Ok(Ok(_)) => {}
                                Ok(Err(err)) => {
                                    eprintln!("[bcm-app] periodic WAL checkpoint failed: {err}");
                                }
                                Err(join_err) => {
                                    eprintln!(
                                        "[bcm-app] periodic WAL checkpoint task panicked: {join_err}"
                                    );
                                }
                            }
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
                            let (batch, was_lagged) = match res {
                                Ok(b) => (b, false),
                                Err(RecvError::Lagged(skipped)) => {
                                    eprintln!("[bcm-app] main ticker_tx lagged by {skipped} batches, syncing latest snapshot");
                                    (Vec::new(), true)
                                }
                                Err(RecvError::Closed) => break,
                            };
                            let is_multi_symbol = was_lagged || batch.len() > 1;
                            if !batch.is_empty() {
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
        .invoke_handler(invoke_with_window_acl(tauri::generate_handler![
            commands::get_settings,
            commands::get_overlay_theme,
            commands::get_overlay_pending_alerts,
            commands::save_settings,
            commands::save_secret,
            commands::get_secret_status,
            commands::test_channel,
            commands::test_coinglass_api_key,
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
            commands::get_futures_ws_status,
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
            commands::retry_open_persistent_db,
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
            commands::open_external_url,
            commands::get_mobile_monitoring_status,
            commands::request_mobile_notification_permission,
            commands::set_mobile_background_service,
            commands::open_mobile_battery_optimization_settings,
            commands::open_mobile_notification_settings,
        ]))
        .build(tauri::generate_context!());

    let app = match app_build {
        Ok(app) => app,
        Err(err) => {
            let is_sandbox =
                runtime_profile_from(std::env::var("BCM_PROFILE").ok().as_deref()).is_some();
            handle_webview_build_failure(&err.to_string(), is_sandbox);
            std::process::exit(1);
        }
    };

    app.run(|app_handle, event| {
        if matches!(event, RunEvent::Exit) {
            if let Some(state) = app_handle.try_state::<Arc<AppCoreState>>() {
                if let Err(err) = shutdown_and_checkpoint_storage(
                    &state.shutdown,
                    state.active_storage().as_ref(),
                    Duration::from_millis(60),
                ) {
                    eprintln!("[bcm-app] exit WAL checkpoint failed: {err}");
                }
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

    #[test]
    fn test_webview_startup_error_formatting_and_window_close_policy() {
        let lock_msg = super::format_webview_startup_error_zh("HRESULT(0x800700AA) EBWebView in use");
        assert!(lock_msg.contains("0x800700AA") || lock_msg.contains("占用"));

        let missing_msg = super::format_webview_startup_error_zh("WebView2 runtime not found");
        assert!(missing_msg.contains("WebView2"));

        assert!(super::should_hide_window_on_close("main", false, true));
        assert!(
            !super::should_hide_window_on_close("main", false, false),
            "when tray creation failed, closing main must exit instead of hiding forever"
        );
        assert!(
            super::should_hide_window_on_close("alert-overlay", false, false),
            "closing alert-overlay via Alt+F4 must hide instead of destroying window"
        );
        assert!(!super::should_hide_window_on_close("main", true, true));
    }

    #[test]
    fn test_try_acquire_profile_lock_blocks_concurrent_same_profile() {
        let dir = tempfile::tempdir().expect("tempdir");
        let lock1 = super::try_acquire_profile_lock(dir.path()).expect("first lock");
        let err = super::try_acquire_profile_lock(dir.path())
            .expect_err("second lock on same profile dir must fail cleanly");
        assert!(err.contains("已在运行中"), "unexpected lock error: {err}");
        drop(lock1);
        let _lock2 = super::try_acquire_profile_lock(dir.path())
            .expect("lock must succeed after first holder drops");
    }

    #[test]
    fn test_app_data_dir_failure_uses_controlled_persistent_fallback_and_warns() {
        let dir = tempfile::tempdir().expect("tempdir");
        let blocked_file = dir.path().join("blocked_as_file");
        std::fs::write(&blocked_file, b"not a directory").expect("create blocking file");
        let fallback_local = dir.path().join("persistent_local");
        let temp_trap = dir.path().join("system_temp");
        std::fs::create_dir_all(&temp_trap).expect("create temp trap");

        let env_map = std::collections::HashMap::from([
            ("TEMP", temp_trap.to_string_lossy().to_string()),
            ("TMP", temp_trap.to_string_lossy().to_string()),
            ("APPDATA", blocked_file.to_string_lossy().to_string()),
            (
                "LOCALAPPDATA",
                fallback_local.to_string_lossy().to_string(),
            ),
        ]);

        let (state, res) = super::initialize_app_core_state_for_startup(
            Err(format!("permission denied at {}", blocked_file.display())),
            None,
            super::TargetOsKind::Windows,
            |k| env_map.get(k).cloned(),
            super::ensure_persistent_dir_writable,
        )
        .expect("startup state must initialize");

        assert_eq!(res.kind, super::DataDirResolutionKind::PersistentFallback);
        assert_eq!(
            res.base_dir.as_deref(),
            Some(fallback_local.join("com.bcm.terminal").as_path())
        );
        assert!(fallback_local
            .join("com.bcm.terminal")
            .join("bcm_v2.sqlite3")
            .exists());
        assert!(!state.db_degraded.load(std::sync::atomic::Ordering::SeqCst));
        let warnings = state
            .get_runtime_profile_info()
            .startup_warnings
            .expect("persistent fallback must populate startup_warnings");
        let joined = warnings.join(" ");
        assert!(joined.contains("备用持久化目录"));
        assert!(
            !joined.contains(&blocked_file.to_string_lossy().to_string()),
            "startup warning must not leak raw local paths: {joined}"
        );
    }

    #[test]
    fn test_primary_dir_in_temp_or_unwritable_falls_back_to_persistent_dir() {
        let dir = tempfile::tempdir().expect("tempdir");
        let temp_trap = dir.path().join("system_temp");
        std::fs::create_dir_all(&temp_trap).expect("create temp trap");
        let primary_in_temp = temp_trap.join("com.bcm.terminal");
        let blocked_primary = dir.path().join("blocked_primary");
        std::fs::write(&blocked_primary, b"file").expect("create blocking file");
        let fallback_home = dir.path().join("home_dir");

        let env_map = std::collections::HashMap::from([
            ("TEMP", temp_trap.to_string_lossy().to_string()),
            ("USERPROFILE", fallback_home.to_string_lossy().to_string()),
        ]);

        let res_temp = super::resolve_persistent_base_data_dir_with(
            Ok(primary_in_temp),
            None,
            super::TargetOsKind::Windows,
            |k| env_map.get(k).cloned(),
            super::ensure_persistent_dir_writable,
        );
        assert_eq!(
            res_temp.kind,
            super::DataDirResolutionKind::PersistentFallback
        );
        assert_eq!(
            res_temp.base_dir.as_deref(),
            Some(fallback_home.join(".bcm-terminal").as_path())
        );

        let res_unwritable = super::resolve_persistent_base_data_dir_with(
            Ok(blocked_primary),
            None,
            super::TargetOsKind::Windows,
            |k| env_map.get(k).cloned(),
            super::ensure_persistent_dir_writable,
        );
        assert_eq!(
            res_unwritable.kind,
            super::DataDirResolutionKind::PersistentFallback
        );
        assert_eq!(
            res_unwritable.base_dir.as_deref(),
            Some(fallback_home.join(".bcm-terminal").as_path())
        );
    }

    #[test]
    fn test_app_data_dir_and_fallbacks_unavailable_locks_memory_mode_without_temp() {
        let dir = tempfile::tempdir().expect("tempdir");
        let temp_trap = dir.path().join("system_temp");
        std::fs::create_dir_all(&temp_trap).expect("create temp trap");
        let env_map = std::collections::HashMap::from([
            ("TEMP", temp_trap.to_string_lossy().to_string()),
            (
                "APPDATA",
                temp_trap.join("spoofed").to_string_lossy().to_string(),
            ),
        ]);

        let (state, res) = super::initialize_app_core_state_for_startup(
            Err("app_data_dir failed".to_string()),
            Some("dogfood".to_string()),
            super::TargetOsKind::Windows,
            |k| env_map.get(k).cloned(),
            super::ensure_persistent_dir_writable,
        )
        .expect("memory fallback must initialize");

        assert_eq!(res.kind, super::DataDirResolutionKind::MemoryOnly);
        assert!(res.base_dir.is_none());
        assert!(state.db_degraded.load(std::sync::atomic::Ordering::SeqCst));
        assert!(!temp_trap.join("com.bcm.terminal").exists());
        assert!(!temp_trap.join("spoofed").exists());
        let info = state.get_runtime_profile_info();
        assert!(info.db_degraded);
        let warnings = info
            .startup_warnings
            .expect("memory-only fallback must populate startup_warnings");
        assert!(warnings.iter().any(|w| w.contains("仅内存保护模式")));
        let save_err = state
            .save_settings_sync(Default::default())
            .expect_err("ephemeral memory mode must reject persistent writes");
        assert!(save_err.contains("仅内存保护模式"));
    }

    #[test]
    fn test_primary_dir_open_failure_locks_db_degraded_and_warns_without_path_leak() {
        let dir = tempfile::tempdir().expect("tempdir");
        let primary_dir = dir.path().join("primary_appdata");
        std::fs::create_dir_all(&primary_dir).expect("create primary");
        // Make bcm_v2.sqlite3 an existing directory so SQLite open_at fails while dir is writable.
        std::fs::create_dir_all(primary_dir.join("bcm_v2.sqlite3")).expect("block sqlite file");

        let (state, res) = super::initialize_app_core_state_for_startup(
            Ok(primary_dir.clone()),
            None,
            super::TargetOsKind::Windows,
            |_| None,
            super::ensure_persistent_dir_writable,
        )
        .expect("open failure must degrade safely to locked memory mode");

        assert_eq!(res.kind, super::DataDirResolutionKind::Primary);
        assert!(state.db_degraded.load(std::sync::atomic::Ordering::SeqCst));
        let info = state.get_runtime_profile_info();
        assert!(info.db_degraded);
        let warnings = info
            .startup_warnings
            .expect("db open failure must populate startup_warnings");
        let joined = warnings.join(" ");
        assert!(joined.contains("只读保护态"));
        assert!(
            !joined.contains(&primary_dir.to_string_lossy().to_string()),
            "startup warning must not leak raw local filesystem paths: {joined}"
        );
    }

    #[test]
    fn test_cross_platform_persistent_fallback_chains_macos_and_unix() {
        let dir = tempfile::tempdir().expect("tempdir");
        let mac_home = dir.path().join("mac_home");
        let unix_xdg = dir.path().join("xdg_data");
        let mac_env =
            std::collections::HashMap::from([("HOME", mac_home.to_string_lossy().to_string())]);
        let unix_env = std::collections::HashMap::from([
            ("XDG_DATA_HOME", unix_xdg.to_string_lossy().to_string()),
            (
                "HOME",
                dir.path().join("unix_home").to_string_lossy().to_string(),
            ),
        ]);

        let mac_res = super::resolve_persistent_base_data_dir_with(
            Err("no app data".to_string()),
            None,
            super::TargetOsKind::MacOs,
            |k| mac_env.get(k).cloned(),
            super::ensure_persistent_dir_writable,
        );
        assert_eq!(
            mac_res.kind,
            super::DataDirResolutionKind::PersistentFallback
        );
        assert_eq!(
            mac_res.base_dir.as_deref(),
            Some(
                mac_home
                    .join("Library")
                    .join("Application Support")
                    .join("com.bcm.terminal")
                    .as_path()
            )
        );

        let unix_res = super::resolve_persistent_base_data_dir_with(
            Err("no app data".to_string()),
            None,
            super::TargetOsKind::Unix,
            |k| unix_env.get(k).cloned(),
            super::ensure_persistent_dir_writable,
        );
        assert_eq!(
            unix_res.kind,
            super::DataDirResolutionKind::PersistentFallback
        );
        assert_eq!(
            unix_res.base_dir.as_deref(),
            Some(unix_xdg.join("com.bcm.terminal").as_path())
        );
    }

    #[test]
    fn test_no_production_rust_calls_std_env_temp_dir() {
        let crates_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("crates dir");
        let mut stack = vec![crates_dir.to_path_buf()];
        let mut rs_files = Vec::new();
        while let Some(dir) = stack.pop() {
            if let Ok(entries) = std::fs::read_dir(&dir) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.is_dir() {
                        stack.push(path);
                    } else if path.extension().and_then(|e| e.to_str()) == Some("rs") {
                        rs_files.push(path);
                    }
                }
            }
        }
        let forbidden = concat!("std::env::", "temp_dir(");
        let mut offenders = Vec::new();
        for file in rs_files {
            let content = std::fs::read_to_string(&file).expect("read rs");
            let mut pending_cfg_test = false;
            let mut in_cfg_test = false;
            let mut brace_depth: i32 = 0;
            for (idx, line) in content.lines().enumerate() {
                let trimmed = line.trim();
                if trimmed.contains("#[cfg(test)]") {
                    pending_cfg_test = true;
                } else if pending_cfg_test {
                    let opens = trimmed.matches('{').count() as i32;
                    let closes = trimmed.matches('}').count() as i32;
                    if opens > 0 {
                        in_cfg_test = true;
                        brace_depth = opens - closes;
                        if brace_depth <= 0 {
                            in_cfg_test = false;
                            brace_depth = 0;
                        }
                        pending_cfg_test = false;
                    } else if trimmed.ends_with(';') {
                        // External test module declaration like `#[cfg(test)] mod tests;`
                        pending_cfg_test = false;
                    }
                } else if in_cfg_test {
                    brace_depth += trimmed.matches('{').count() as i32;
                    brace_depth -= trimmed.matches('}').count() as i32;
                    if brace_depth <= 0 {
                        in_cfg_test = false;
                        brace_depth = 0;
                    }
                }
                if !in_cfg_test && !trimmed.starts_with("//") && line.contains(forbidden) {
                    offenders.push(format!("{}:{}", file.display(), idx + 1));
                }
            }
        }
        assert!(
            offenders.is_empty(),
            "Production Rust code must never call {forbidden}: {offenders:?}"
        );
    }

    #[test]
    fn test_window_command_isolation_restricts_alert_overlay_to_readonly_theme_and_dismiss() {
        assert!(super::is_command_allowed_for_window(
            "alert-overlay",
            "get_overlay_theme"
        ));
        assert!(super::is_command_allowed_for_window(
            "alert-overlay",
            "get_overlay_pending_alerts"
        ));
        assert!(super::is_command_allowed_for_window(
            "alert-overlay",
            "dismiss_alert_overlay"
        ));

        for forbidden_cmd in [
            "get_settings",
            "save_settings",
            "save_secret",
            "get_secret_status",
            "save_strategy_config",
            "open_external_url",
            "test_testnet_connection",
        ] {
            assert!(
                !super::is_command_allowed_for_window("alert-overlay", forbidden_cmd),
                "alert-overlay must be denied {forbidden_cmd}"
            );
            assert!(
                super::is_command_allowed_for_window("main", forbidden_cmd),
                "main window must remain allowed for {forbidden_cmd}"
            );
        }

        assert!(!super::is_command_allowed_for_window("unknown", "get_overlay_theme"));
    }

    #[test]
    fn test_shutdown_and_checkpoint_storage_drains_reader_before_truncate() {
        let dir = tempfile::tempdir().expect("tempdir");
        let db_path = dir.path().join("exit_drain.sqlite3");
        let wal_path = dir.path().join("exit_drain.sqlite3-wal");
        let cipher = bcm_storage::platform_cipher_for_db(&db_path).expect("cipher");
        let storage = bcm_storage::Storage::open(&db_path, cipher).expect("open storage");

        storage
            .save_trader_snapshot_json("init", r#"{"portfolio_id":"init"}"#)
            .expect("seed snapshot");

        let shutdown = tokio_util::sync::CancellationToken::new();
        let reader_shutdown = shutdown.clone();
        let db_path_reader = db_path.clone();
        let (ready_tx, ready_rx) = std::sync::mpsc::channel();
        let reader_handle = std::thread::spawn(move || {
            let conn = rusqlite::Connection::open(&db_path_reader).expect("open reader");
            conn.execute_batch("BEGIN; SELECT COUNT(*) FROM trader_snapshots;")
                .expect("start read snapshot");
            ready_tx.send(()).expect("signal reader ready");
            while !reader_shutdown.is_cancelled() {
                std::thread::sleep(std::time::Duration::from_millis(5));
            }
            // Simulate a brief in-flight teardown before dropping the read snapshot.
            std::thread::sleep(std::time::Duration::from_millis(20));
            let _ = conn.execute_batch("COMMIT;");
        });

        ready_rx.recv().expect("wait for reader snapshot");
        let pad = "z".repeat(4096);
        for i in 0..4 {
            storage
                .save_trader_snapshot_json(
                    &format!("post-{i}"),
                    &format!(r#"{{"portfolio_id":"post-{i}","pad":"{pad}"}}"#),
                )
                .expect("write WAL rows");
        }
        assert!(
            std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0) > 0,
            "WAL must be non-empty before shutdown checkpoint"
        );

        super::shutdown_and_checkpoint_storage(
            &shutdown,
            &storage,
            std::time::Duration::from_millis(60),
        )
            .expect("shutdown_and_checkpoint_storage must drain reader and truncate WAL");
        reader_handle.join().expect("reader thread joined");

        assert!(shutdown.is_cancelled(), "shutdown token must be cancelled");
        assert_eq!(
            std::fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0),
            0,
            "WAL file must be truncated to 0 bytes after exit drain"
        );
    }
}

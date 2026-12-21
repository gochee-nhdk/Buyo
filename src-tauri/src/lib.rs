mod commands;

use serde::Serialize;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct DesktopRuntimeInfo {
    platform: &'static str,
    version: String,
    native_smtp: bool,
    native_backup: bool,
    native_notification: bool,
    native_opener: bool,
    native_download: bool,
}

#[tauri::command]
fn get_desktop_runtime_info(app: AppHandle) -> DesktopRuntimeInfo {
    DesktopRuntimeInfo {
        platform: std::env::consts::OS,
        version: app.package_info().version.to_string(),
        native_smtp: true,
        native_backup: true,
        native_notification: true,
        native_opener: true,
        native_download: true,
    }
}

fn is_allowed_external_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.chars().any(|c| c.is_control()) {
        return false;
    }
    let lower = trimmed.to_ascii_lowercase();
    lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:")
        || lower.starts_with("tel:")
}

#[tauri::command]
fn open_external_url(app: AppHandle, url: String) -> Result<bool, String> {
    let trimmed = url.trim();
    if !is_allowed_external_url(trimmed) {
        return Err("Liên kết không thuộc giao thức được phép mở (chỉ hỗ trợ https, http, mailto, tel).".to_string());
    }
    app.opener()
        .open_url(trimmed, None::<&str>)
        .map_err(|e| format!("Không thể mở liên kết bằng ứng dụng mặc định của hệ thống: {e}"))?;
    Ok(true)
}

#[tauri::command]
fn send_native_notification(app: AppHandle, title: String, body: String) -> Result<bool, String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(|e| format!("Không thể hiển thị thông báo hệ thống: {e}"))?;
    Ok(true)
}

fn reveal_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
                reveal_main_window(app);
            }))
            .plugin(tauri_plugin_window_state::Builder::new().build())
            .plugin(tauri_plugin_autostart::init(
                tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                Some(vec!["--minimized"]),
            ));
    }

    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let show_item = MenuItem::with_id(app, "show", "Mở Buyo", true, None::<&str>)?;
            let quit_item =
                MenuItem::with_id(app, "quit", "Thoát hoàn toàn", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_item, &quit_item])?;

            let mut tray_builder = TrayIconBuilder::new()
                .menu(&menu)
                .tooltip("Buyo - Gọn việc trọn nhịp")
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => reveal_main_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        reveal_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            tray_builder.build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            get_desktop_runtime_info,
            open_external_url,
            send_native_notification,
            commands::smtp::verify_smtp,
            commands::smtp::send_reminder_email,
            commands::backup::pick_backup_folder,
            commands::backup::write_backup_file,
            commands::download::save_downloaded_file,
            commands::download::open_local_blob_file,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Buyo desktop application");
}

#[cfg(test)]
mod tests {
    use super::is_allowed_external_url;

    #[test]
    fn allows_safe_external_schemes() {
        assert!(is_allowed_external_url("https://myaccount.google.com/apppasswords"));
        assert!(is_allowed_external_url("http://example.com"));
        assert!(is_allowed_external_url("mailto:test@example.com"));
        assert!(is_allowed_external_url("tel:+84901234567"));
    }

    #[test]
    fn blocks_unsafe_or_malformed_schemes() {
        assert!(!is_allowed_external_url(""));
        assert!(!is_allowed_external_url("file:///C:/Windows/System32/cmd.exe"));
        assert!(!is_allowed_external_url("javascript:alert(1)"));
        assert!(!is_allowed_external_url("data:text/html,<h1>x</h1>"));
        assert!(!is_allowed_external_url("https://example.com\nnewline"));
    }
}

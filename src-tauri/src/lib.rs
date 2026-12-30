mod token_usage;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(token_usage::TokenUsage::new(app.path().home_dir().ok()));
            #[cfg(target_os = "linux")]
            if std::env::var_os("DISPLAY").is_some()
                && std::env::var_os("WAYLAND_DISPLAY").is_none()
                && let Some(window) = app.get_webview_window("main")
            {
                use webkit2gtk::{HardwareAccelerationPolicy, SettingsExt, WebViewExt};

                // Accelerated WebKit can expose a blank buffer when this transparent window shrinks on X11.
                window.with_webview(|webview| {
                    if let Some(settings) = webview.inner().settings() {
                        settings
                            .set_hardware_acceleration_policy(HardwareAccelerationPolicy::Never);
                    }
                })?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![token_usage::token_usage])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

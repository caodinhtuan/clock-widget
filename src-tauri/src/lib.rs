mod token_usage;

use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(token_usage::TokenUsage::new(app.path().home_dir().ok()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![token_usage::token_usage])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

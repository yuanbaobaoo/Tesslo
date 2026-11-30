// Tesslo 桌面壳：只负责窗口、WebView 与后续的宿主能力；业务逻辑在 Rust 核心与 Vue UI。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("Tesslo 桌面壳启动失败");
}

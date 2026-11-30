// Tesslo 桌面壳入口：窗口与 WebView 由 `tesslo_desktop_lib` 装配。
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tesslo_desktop_lib::run();
}

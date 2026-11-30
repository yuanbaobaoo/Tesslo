//! Tesslo 桌面 / 鸿蒙壳：窗口、WebView 与宿主命令。
//!
//! 业务逻辑在 Rust 核心与 Vue UI；本 crate 只提供壳与宿主能力入口。
//! 宿主命令的边界见 `docs/plans/P3-engine.md`（ADR-012）：页面内 tick 走
//! wasm，命令只承载低频的文件、素材与生命周期操作。

use serde::Serialize;

mod projects;

/// 壳与页面之间的协议版本；页面侧握手时校验。
const SHELL_PROTOCOL: u32 = 1;

/// 宿主信息：页面启动时握手用。
#[derive(Serialize)]
pub struct HostInfo {
    /// 壳实现名称（`tauri`）。
    name: String,
    /// 壳版本（取 crate 版本）。
    version: String,
    /// 壳协议版本；与页面侧 `ADAPTER_PROTOCOL` 独立演进。
    protocol: u32,
}

/// 返回宿主信息，供页面确认运行在哪个壳里。
///
/// @returns 宿主名称、版本与壳协议版本。
#[tauri::command]
fn host_info() -> HostInfo {
    HostInfo {
        name: "tauri".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        protocol: SHELL_PROTOCOL,
    }
}

/// 启动壳。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            host_info,
            projects::storage_root,
            projects::project_list,
            projects::project_create,
            projects::project_read,
            projects::project_save,
            projects::project_asset,
            projects::project_write_asset,
            projects::project_assets,
            projects::project_rename,
            projects::project_duplicate,
            projects::project_delete,
            projects::project_set_favorite,
            projects::project_snapshots,
            projects::project_snapshot_read,
            projects::project_export_sb3,
            projects::project_export_html,
            projects::project_meta
        ])
        .run(tauri::generate_context!())
        .expect("Tesslo 壳启动失败");
}

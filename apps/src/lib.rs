//! Tesslo 桌面 / 鸿蒙壳：窗口、WebView 与宿主命令。
//!
//! 业务逻辑在 Rust 核心与 Vue UI；本 crate 只提供壳与宿主能力入口。
//! 宿主命令的边界见 `docs/architecture-engine.md`（ADR-012）：页面内 tick 走
//! wasm，命令只承载低频的文件、素材与生命周期操作。

use std::sync::Mutex;

use std::collections::HashMap;

use serde::Serialize;
use tauri::{Manager, State};
use tesslo_core::host::link::{BleAdapter, FakeAdapter, OhosBleAdapter, Peripheral};

mod external;
mod file_bridge;
mod git;
mod permission;
mod picker;
mod prefs;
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

/// 平台 BLE 适配器：OHOS 走 ArkTS 桥，其他平台用假适配器。
enum DesktopBle {
    /// OHOS 真实/模拟蓝牙桥。
    Ohos(OhosBleAdapter),
    /// 无蓝牙平台的假适配器。
    Fake(FakeAdapter),
}

impl DesktopBle {
    /// 按目标平台选择适配器。
    fn platform() -> Self {
        if cfg!(target_env = "ohos") {
            Self::Ohos(OhosBleAdapter::new())
        } else {
            Self::Fake(FakeAdapter::default())
        }
    }
}

impl BleAdapter for DesktopBle {
    fn scan(
        &mut self,
        name: Option<&str>,
        name_prefix: Option<&str>,
    ) -> Result<Vec<Peripheral>, String> {
        match self {
            Self::Ohos(adapter) => adapter.scan(name, name_prefix),
            Self::Fake(adapter) => adapter.scan(name, name_prefix),
        }
    }

    fn connect(&mut self, peripheral_id: &str) -> Result<HashMap<String, Vec<String>>, String> {
        match self {
            Self::Ohos(adapter) => adapter.connect(peripheral_id),
            Self::Fake(adapter) => adapter.connect(peripheral_id),
        }
    }

    fn disconnect(&mut self, peripheral_id: &str) -> Result<(), String> {
        match self {
            Self::Ohos(adapter) => adapter.disconnect(peripheral_id),
            Self::Fake(adapter) => adapter.disconnect(peripheral_id),
        }
    }
}

/// Scratch Link 会话。
struct LinkState(Mutex<tesslo_core::host::link::Session<DesktopBle>>);

/// 发现 BLE 外设。
///
/// @param state - Link 会话。
/// @param prefix - 名称前缀过滤。
/// @returns JSON-RPC result。
#[tauri::command]
fn link_discover(
    state: State<'_, LinkState>,
    prefix: Option<String>,
) -> Result<serde_json::Value, String> {
    let mut session = state.0.lock().map_err(|_| "link 会话锁失败".to_string())?;
    let params = match prefix {
        Some(prefix) if !prefix.is_empty() => serde_json::json!({"namePrefix": prefix}),
        _ => serde_json::json!({}),
    };
    let response = session.handle(tesslo_core::host::link::Request {
        jsonrpc: "2.0".to_string(),
        id: serde_json::json!(1),
        method: "discover".to_string(),
        params,
    });
    match (response.result, response.error) {
        (Some(result), _) => Ok(result),
        (_, Some(error)) => Err(error.message),
        _ => Err("link 无响应".to_string()),
    }
}

/// 连接一个外设。
///
/// @param state - Link 会话。
/// @param peripheralId - 外设 ID。
/// @returns 服务表。
#[tauri::command]
fn link_connect(
    state: State<'_, LinkState>,
    peripheral_id: String,
) -> Result<serde_json::Value, String> {
    let mut session = state.0.lock().map_err(|_| "link 会话锁失败".to_string())?;
    let response = session.handle(tesslo_core::host::link::Request {
        jsonrpc: "2.0".to_string(),
        id: serde_json::json!(2),
        method: "connect".to_string(),
        params: serde_json::json!({"peripheralId": peripheral_id}),
    });
    match (response.result, response.error) {
        (Some(result), _) => Ok(result),
        (_, Some(error)) => Err(error.message),
        _ => Err("link 无响应".to_string()),
    }
}

/// 启动壳。
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // 运行时会在 build 阶段取走 tauri::ohos::APP，必须先克隆一份给宿主命令用。
        .manage(permission::OhosAppSlot::capture())
        .setup(|app| {
            app.manage(LinkState(Mutex::new(
                tesslo_core::host::link::Session::new(DesktopBle::platform()),
            )));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            host_info,
            prefs::prefs_read,
            prefs::prefs_write,
            link_discover,
            link_connect,
            picker::pick_dir,
            picker::save_file,
            external::open_external,
            permission::device_permission_request,
            projects::storage_root,
            projects::project_list,
            projects::project_create,
            projects::project_relink,
            projects::project_register_existing,
            projects::project_read,
            projects::project_save,
            projects::project_asset,
            projects::project_write_asset,
            projects::project_assets,
            projects::project_rename,
            projects::project_duplicate,
            projects::project_delete,
            projects::project_set_favorite,
            projects::project_set_liked,
            projects::project_record_view,
            projects::project_save_download,
            projects::project_export_begin,
            projects::project_export_chunk,
            projects::project_export_commit,
            projects::project_export_discard,
            projects::project_meta,
            projects::project_git_info,
            projects::project_git_mark,
            projects::project_git_mark_state,
            projects::project_file_stat,
            projects::project_location,
            git::project_git_available,
            git::project_git_status,
            git::project_git_log,
            git::project_git_diff_stat,
            git::project_git_diff_project,
            git::project_git_branches,
            git::project_git_add_commit,
            git::project_git_checkout,
            git::project_git_pull,
            git::project_git_push,
            git::project_git_merge,
            git::project_git_conflict_stages,
            git::project_git_merge_resolve,
            git::project_git_merge_abort
        ])
        .run(tauri::generate_context!())
        .expect("Tesslo 壳启动失败");
}

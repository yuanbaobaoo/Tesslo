//! 项目库命令：Vue UI 经 `platform-adapter` 的 desktop 实现调用。
//!
//! 库根在应用沙箱的 `projects/` 下（与旧 ArkTS 宿主一致）；命令层只做
//! 参数解包与错误文本化，文件语义在 `tesslo-project`。

use serde_json::Value;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager};
use tesslo_project::{ProjectBundle, ProjectMeta, ProjectSnapshot, ProjectStore, ProjectSummary};

/// 库根目录：应用数据目录下的 `projects/`。
///
/// @param app - Tauri 应用句柄。
/// @returns 项目库。
fn store(app: &AppHandle) -> Result<ProjectStore, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|error| format!("无法定位应用数据目录：{error}"))?
        .join("projects");
    Ok(ProjectStore::new(root))
}

/// 列出项目。
///
/// @param app - 应用句柄。
/// @returns 摘要列表。
#[tauri::command]
pub fn project_list(app: AppHandle) -> Result<Vec<ProjectSummary>, String> {
    store(&app)?.list().map_err(|error| error.to_string())
}

/// 新建项目。
///
/// @param app - 应用句柄。
/// @param name - 项目名。
/// @param project - 初始 `project.json`。
/// @returns 新项目摘要。
#[tauri::command]
pub fn project_create(
    app: AppHandle,
    name: String,
    project: Value,
) -> Result<ProjectSummary, String> {
    store(&app)?
        .create(&name, project)
        .map_err(|error| error.to_string())
}

/// 读取项目。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 元数据与工程 JSON。
#[tauri::command]
pub fn project_read(app: AppHandle, id: String) -> Result<ProjectBundle, String> {
    store(&app)?.read(&id).map_err(|error| error.to_string())
}

/// 保存项目。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param project - `project.json`。
/// @param thumbnail - 可选封面。
/// @returns 更新后的摘要。
#[tauri::command]
pub fn project_save(
    app: AppHandle,
    id: String,
    project: Value,
    thumbnail: Option<String>,
) -> Result<ProjectSummary, String> {
    store(&app)?
        .save(&id, project, thumbnail)
        .map_err(|error| error.to_string())
}

/// 读取素材字节。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param md5ext - 素材名。
/// @returns 原始字节响应。
#[tauri::command]
pub fn project_asset(app: AppHandle, id: String, md5ext: String) -> Result<Response, String> {
    let bytes = store(&app)?
        .read_asset(&id, &md5ext)
        .map_err(|error| error.to_string())?;
    Ok(Response::new(bytes))
}

/// 重命名项目。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param name - 新名字。
/// @returns 摘要。
#[tauri::command]
pub fn project_rename(app: AppHandle, id: String, name: String) -> Result<ProjectSummary, String> {
    store(&app)?
        .rename(&id, &name)
        .map_err(|error| error.to_string())
}

/// 复制项目。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param name - 副本名字。
/// @returns 摘要。
#[tauri::command]
pub fn project_duplicate(
    app: AppHandle,
    id: String,
    name: String,
) -> Result<ProjectSummary, String> {
    store(&app)?
        .duplicate(&id, &name)
        .map_err(|error| error.to_string())
}

/// 删除项目。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
#[tauri::command]
pub fn project_delete(app: AppHandle, id: String) -> Result<(), String> {
    store(&app)?.delete(&id).map_err(|error| error.to_string())
}

/// 收藏 / 取消收藏。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param favorite - 是否收藏。
/// @returns 摘要。
#[tauri::command]
pub fn project_set_favorite(
    app: AppHandle,
    id: String,
    favorite: bool,
) -> Result<ProjectSummary, String> {
    store(&app)?
        .set_favorite(&id, favorite)
        .map_err(|error| error.to_string())
}

/// 列出快照。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 快照列表。
#[tauri::command]
pub fn project_snapshots(app: AppHandle, id: String) -> Result<Vec<ProjectSnapshot>, String> {
    store(&app)?
        .list_snapshots(&id)
        .map_err(|error| error.to_string())
}

/// 读取快照工程。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param snapshot - 快照 ID。
/// @returns 快照里的 `project.json`。
#[tauri::command]
pub fn project_snapshot_read(
    app: AppHandle,
    id: String,
    snapshot: String,
) -> Result<Value, String> {
    store(&app)?
        .read_snapshot(&id, &snapshot)
        .map_err(|error| error.to_string())
}

/// 读取项目元数据（不含工程 JSON）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 元数据。
#[tauri::command]
pub fn project_meta(app: AppHandle, id: String) -> Result<ProjectMeta, String> {
    store(&app)?
        .read(&id)
        .map(|bundle| bundle.meta)
        .map_err(|error| error.to_string())
}

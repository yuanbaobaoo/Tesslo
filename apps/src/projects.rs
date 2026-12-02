//! 项目库命令：Vue UI 经 `platform-adapter` 的 desktop 实现调用。
//!
//! 库根在应用沙箱的 `projects/` 下（与旧 ArkTS 宿主一致）；命令层只做
//! 参数解包与错误文本化，文件语义在 `tesslo-project`。

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use std::path::PathBuf;

use serde_json::Value;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager};
use tesslo_core::host::{
    ProjectBundle, ProjectMeta, ProjectSnapshot, ProjectStore, ProjectSummary,
};

/// 解析库根：优先 Tauri 的应用数据目录，鸿蒙上依次尝试沙箱固定路径。
///
/// Tauri-OHOS 的路径解析依赖插件桥初始化；当前 `apps/ohos` 的
/// `RustAbility` 还没接这一步，`app_data_dir()` 会返回 unknown path。
/// 这里按 OHOS 沙箱约定回退，并只认第一个能真正创建目录的候选。
///
/// @param app - Tauri 应用句柄。
/// @returns 可写的库根。
fn project_root(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().app_data_dir() {
        candidates.push(dir.join("projects"));
    }
    #[cfg(target_env = "ohos")]
    {
        // OHOS 应用沙箱的 filesDir（与 ArkTS context.filesDir 同义）。
        for base in [
            "/data/storage/el2/base/haps/entry/files",
            "/data/storage/el2/base/files",
            "/data/storage/el1/base/files",
        ] {
            candidates.push(PathBuf::from(base).join("projects"));
        }
    }
    #[cfg(not(target_env = "ohos"))]
    {
        if let Ok(dir) = std::env::current_dir() {
            candidates.push(dir.join(".tesslo/projects"));
        }
    }
    let mut tried: Vec<String> = Vec::new();
    for candidate in candidates {
        tried.push(candidate.display().to_string());
        if std::fs::create_dir_all(&candidate).is_ok() {
            return Ok(candidate);
        }
    }
    Err(format!(
        "找不到可写的项目目录（已尝试：{}）",
        tried.join(", ")
    ))
}

/// 库根目录。
///
/// @param app - Tauri 应用句柄。
/// @returns 项目库。
fn store(app: &AppHandle) -> Result<ProjectStore, String> {
    Ok(ProjectStore::new(project_root(app)?))
}

/// 返回当前库根（诊断与首次引导用）。
///
/// @param app - Tauri 应用句柄。
/// @returns 库根路径。
#[tauri::command]
pub fn storage_root(app: AppHandle) -> Result<String, String> {
    Ok(project_root(&app)?.display().to_string())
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

/// 写入素材（base64 传入；素材名由内容决定，调用方保证与工程引用一致）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param md5ext - 素材名。
/// @param bytes_base64 - 素材字节的 base64。
#[tauri::command]
pub fn project_write_asset(
    app: AppHandle,
    id: String,
    md5ext: String,
    bytes_base64: String,
) -> Result<(), String> {
    let bytes = STANDARD
        .decode(bytes_base64.as_bytes())
        .map_err(|error| format!("素材 base64 解码失败：{error}"))?;
    store(&app)?
        .write_asset(&id, &md5ext, &bytes)
        .map_err(|error| error.to_string())
}

/// 列出项目素材名。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 素材名列表。
#[tauri::command]
pub fn project_assets(app: AppHandle, id: String) -> Result<Vec<String>, String> {
    store(&app)?
        .list_assets(&id)
        .map_err(|error| error.to_string())
}

/// 导出 `.sb3` 到项目目录的 `exports/`。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param bytes_base64 - `.sb3` 字节的 base64。
/// @returns 导出文件的绝对路径。
#[tauri::command]
pub fn project_export_sb3(
    app: AppHandle,
    id: String,
    bytes_base64: String,
) -> Result<String, String> {
    let bytes = STANDARD
        .decode(bytes_base64.as_bytes())
        .map_err(|error| format!("导出内容 base64 解码失败：{error}"))?;
    let store = store(&app)?;
    let bundle = store.read(&id).map_err(|error| error.to_string())?;
    let file_name = format!(
        "{}-{}.sb3",
        sanitize_file_stem(&bundle.meta.name),
        now_millis()
    );
    let exports = project_root(&app)?.join(&id).join("exports");
    std::fs::create_dir_all(&exports).map_err(|error| format!("创建导出目录失败：{error}"))?;
    let path = exports.join(file_name);
    std::fs::write(&path, bytes).map_err(|error| format!("写导出文件失败：{error}"))?;
    Ok(path.display().to_string())
}

/// 导出独立 HTML 播放器到项目导出目录。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param html - 完整 HTML 文本。
/// @returns 导出文件路径。
#[tauri::command]
pub fn project_export_html(app: AppHandle, id: String, html: String) -> Result<String, String> {
    let store = store(&app)?;
    let bundle = store.read(&id).map_err(|error| error.to_string())?;
    let file_name = format!(
        "{}-{}.html",
        sanitize_file_stem(&bundle.meta.name),
        now_millis()
    );
    let exports = project_root(&app)?.join(&id).join("exports");
    std::fs::create_dir_all(&exports).map_err(|error| format!("创建导出目录失败：{error}"))?;
    let path = exports.join(file_name);
    std::fs::write(&path, html).map_err(|error| format!("写导出文件失败：{error}"))?;
    Ok(path.display().to_string())
}

/// 把项目名清洗成安全文件名主干（保留中英文、数字与常见连接符）。
///
/// @param name - 项目名。
/// @returns 文件名主干。
fn sanitize_file_stem(name: &str) -> String {
    let stem: String = name
        .chars()
        .map(|ch| {
            if ch.is_alphanumeric() || matches!(ch, '-' | '_' | ' ') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let trimmed = stem.trim();
    if trimmed.is_empty() {
        "project".to_string()
    } else {
        trimmed.chars().take(60).collect()
    }
}

/// 当前 Unix 毫秒（导出文件名用）。
///
/// @returns 毫秒。
fn now_millis() -> u128 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0)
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

/// 点赞 / 取消点赞（详情页操作行；状态存 `tesslo.json`）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param liked - 是否点赞。
/// @returns 元数据。
#[tauri::command]
pub fn project_set_liked(app: AppHandle, id: String, liked: bool) -> Result<ProjectMeta, String> {
    store(&app)?
        .set_liked(&id, liked)
        .map_err(|error| error.to_string())
}

/// 记一次浏览（每次进详情页调用；计数存 `tesslo.json`）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 元数据（含新的浏览计数）。
#[tauri::command]
pub fn project_record_view(app: AppHandle, id: String) -> Result<ProjectMeta, String> {
    store(&app)?
        .record_view(&id)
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

//! 项目库命令：Vue UI 经 `platform-adapter` 的 desktop 实现调用。
//!
//! 库根在应用沙箱的 `projects/` 下（与旧 ArkTS 宿主一致）；命令层只做
//! 参数解包与错误文本化，文件语义在 `tesslo-project`。

use base64::engine::general_purpose::STANDARD;
use base64::Engine;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, MutexGuard};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::ipc::Response;
use tauri::{AppHandle, Manager};
use tesslo_core::host::{
    CreateOptions, DeleteMode, GitInfo, ProjectBundle, ProjectError, ProjectFileStat, ProjectMeta,
    ProjectStore, ProjectSummary, RegisterExistingOutcome,
};

/// 下载文件名清洗失败时的回退名。
const DOWNLOAD_FALLBACK_NAME: &str = "tesslo.wav";

/// 单块导出的最大解码字节数（与 master `EXPORT_CHUNK_BYTES` 同值）。3 的倍数
/// 保证相邻块的 base64 拼接无填充错位；分块写让内存占用与导出物大小解耦。
const EXPORT_CHUNK_BYTES: usize = 3 * 1024 * 1024;

/// 经文件桥落盘时的单块字节数：桥协议走 base64 文本行，块太大时单行过长。
const BRIDGE_CHUNK_BYTES: usize = 256 * 1024;

/// 导出文件名的 UTF-8 字节上限：文件系统单成员上限 255 字节，留路径拼接余量。
const EXPORT_NAME_MAX_BYTES: usize = 240;

/// 视为扩展名的最大长度（字符，含点）：更长的“扩展名”算主体的一部分。
const EXPORT_NAME_MAX_EXTENSION_CHARS: usize = 16;

/// 文件名兜底清洗后的回退主干（照 master `sanitizeFileName`）。
const EXPORT_NAME_FALLBACK_STEM: &str = "tesslo";

/// 建议名没有可用扩展名时的回退扩展名（.sb3 是默认互通格式）。
const EXPORT_NAME_FALLBACK_EXTENSION: &str = ".sb3";

/// 路径分隔符与系统非法字符（三平台并集，照 master）：替换为下划线。
const FORBIDDEN_NAME_CHARS: [char; 9] = ['\\', '/', ':', '*', '?', '"', '<', '>', '|'];

/// 把 core 错误文本化为 `[稳定码] 中文文本`（UI 层按码映射文案）。
///
/// @param error - core 项目错误。
/// @returns 宿主错误文本。
fn to_error_text(error: ProjectError) -> String {
    format!("[{}] {}", error.code(), error)
}

/// 新建项目的可选参数（camelCase，与 TS 侧 `options` 同形）。
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateCommandOptions {
    /// 自定义外部目录（绝对路径）；缺省 = 库内沙箱。
    pub custom_dir: Option<String>,
}

/// 解析应用数据目录：优先 Tauri 的应用数据目录，鸿蒙上依次尝试沙箱固定路径。
///
/// Tauri-OHOS 的路径解析依赖插件桥初始化；当前 `apps/ohos` 的
/// `RustAbility` 还没接这一步，`app_data_dir()` 会返回 unknown path。
/// 这里按 OHOS 沙箱约定回退，并只认第一个能真正创建目录的候选。
///
/// @param app - Tauri 应用句柄。
/// @returns 可写的应用数据目录。
pub(crate) fn app_data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(dir) = app.path().app_data_dir() {
        candidates.push(dir);
    }
    #[cfg(target_env = "ohos")]
    {
        // OHOS 应用沙箱的 filesDir（与 ArkTS context.filesDir 同义）。
        for base in [
            "/data/storage/el2/base/haps/entry/files",
            "/data/storage/el2/base/files",
            "/data/storage/el1/base/files",
        ] {
            candidates.push(PathBuf::from(base));
        }
    }
    #[cfg(not(target_env = "ohos"))]
    {
        if let Ok(dir) = std::env::current_dir() {
            candidates.push(dir.join(".tesslo"));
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
        "找不到可写的应用数据目录（已尝试：{}）",
        tried.join(", ")
    ))
}

/// 解析库根：应用数据目录下的 `projects/`。
///
/// @param app - Tauri 应用句柄。
/// @returns 可写的库根。
fn project_root(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app_data_dir(app)?.join("projects");
    std::fs::create_dir_all(&root).map_err(|error| format!("创建项目目录失败：{error}"))?;
    Ok(root)
}

/// 库根目录。
///
/// @param app - Tauri 应用句柄。
/// @returns 项目库。
pub(crate) fn store(app: &AppHandle) -> Result<ProjectStore, String> {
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
    store(&app)?.list().map_err(to_error_text)
}

/// 新建项目。
///
/// @param app - 应用句柄。
/// @param name - 项目名；缺省时用「我的作品」。
/// @param project - 初始 `project.json`。
/// @param options - 位置选项；`customDir` 指向的目录必须存在且为空
///   （非空返回 `E_DIR_NOT_EMPTY`）。
/// @returns 新项目摘要。
#[tauri::command]
pub fn project_create(
    app: AppHandle,
    name: Option<String>,
    project: Value,
    options: Option<CreateCommandOptions>,
) -> Result<ProjectSummary, String> {
    let options = options.unwrap_or(CreateCommandOptions { custom_dir: None });
    let custom_dir = match options.custom_dir.as_deref() {
        Some(raw) if !raw.trim().is_empty() => Some(PathBuf::from(raw)),
        _ => None,
    };
    store(&app)?
        .create(
            name.as_deref(),
            project,
            CreateOptions {
                custom_dir: custom_dir.as_deref(),
            },
        )
        .map_err(to_error_text)
}

/// 重新关联外部目录（身份不变：id 与 createdAt 保留）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param dir - 新目录（绝对路径；目录里须有 `project.json`）。
/// @returns 更新后的摘要。
#[tauri::command]
pub fn project_relink(app: AppHandle, id: String, dir: String) -> Result<ProjectSummary, String> {
    store(&app)?
        .relink(&id, Path::new(&dir))
        .map_err(to_error_text)
}

/// 「打开已有目录」：把用户选定的目录登记进作品库。
///
/// 登记结果按 `outcome` 分流（前端直接打开 / 提示已在库中 / 转重新关联）；
/// 目录被占用返回 `E_DIR_IN_USE`，没有可认领工作区返回 `E_DIR_MISSING` /
/// `E_UNSUPPORTED`。
///
/// @param app - 应用句柄。
/// @param dir - 用户选择的目录（绝对路径）。
/// @returns 登记结果。
#[tauri::command]
pub fn project_register_existing(
    app: AppHandle,
    dir: String,
) -> Result<RegisterExistingOutcome, String> {
    store(&app)?
        .register_existing(Path::new(&dir))
        .map_err(to_error_text)
}

/// 读取项目。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 元数据与工程 JSON。
#[tauri::command]
pub fn project_read(app: AppHandle, id: String) -> Result<ProjectBundle, String> {
    store(&app)?.read(&id).map_err(to_error_text)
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
        .map_err(to_error_text)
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
        .map_err(to_error_text)?;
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
        .map_err(to_error_text)
}

/// 列出项目素材名。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 素材名列表。
#[tauri::command]
pub fn project_assets(app: AppHandle, id: String) -> Result<Vec<String>, String> {
    store(&app)?.list_assets(&id).map_err(to_error_text)
}

/// 把前端给的下载文件名清洗成安全文件名（删路径分隔符与非法字符）。
///
/// 保留扩展名，点开头的隐藏名剥掉前导点；清洗后为空（或全是非法字符）时
/// 回退 `tesslo.wav`。
///
/// @param name - 前端传入的文件名。
/// @returns 安全文件名。
fn sanitize_download_file_name(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|ch| {
            if matches!(ch, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') || ch.is_control()
            {
                '_'
            } else {
                ch
            }
        })
        .collect();
    let trimmed = cleaned.trim().trim_start_matches('.');
    if trimmed.is_empty() {
        DOWNLOAD_FALLBACK_NAME.to_string()
    } else {
        trimmed.chars().take(120).collect()
    }
}

/// 保存下载产物到库根的导出目录（与分块导出 commit 的落位约定一致）。
///
/// 声音编辑器「导出」等下载场景用；系统保存框是 M6 的事，本步先直接落盘。
///
/// @param app - 应用句柄。
/// @param file_name - 前端给的文件名（宿主侧再净化一次）。
/// @param bytes_base64 - 文件字节的 base64。
/// @param mime_type - MIME 类型（只落盘不参与命名）。
/// @returns 写入文件的绝对路径。
#[tauri::command]
pub fn project_save_download(
    app: AppHandle,
    file_name: String,
    bytes_base64: String,
    mime_type: String,
) -> Result<String, String> {
    let bytes = STANDARD
        .decode(bytes_base64.as_bytes())
        .map_err(|error| format!("下载内容 base64 解码失败：{error}"))?;
    let _ = mime_type;
    let downloads = project_root(&app)?.join("exports");
    std::fs::create_dir_all(&downloads).map_err(|error| format!("创建导出目录失败：{error}"))?;
    let path = downloads.join(sanitize_download_file_name(&file_name));
    std::fs::write(&path, bytes).map_err(|error| format!("写下载文件失败：{error}"))?;
    Ok(path.display().to_string())
}

// ==================== 分块导出（begin → chunk → commit / discard） ====================

/// 一次分块导出的宿主侧会话：临时文件路径与累计写入字节数。
struct ExportSession {
    /// `.part` 临时文件的绝对路径（begin 时创建，commit 时被 rename 走）。
    path: PathBuf,
    /// 已追加的累计字节数（`project_export_chunk` 的返回值）。
    written: u64,
}

/// 全部进行中的导出会话（句柄 → 会话）；同一时间允许多个导出并存。
///
/// `HashMap::new` 依赖非常量的随机种子，包一层 `Option` 惰性初始化。
static EXPORT_SESSIONS: Mutex<Option<HashMap<String, ExportSession>>> = Mutex::new(None);

/// 导出句柄序号（进程内自增；与毫秒时间戳拼成唯一句柄）。
static EXPORT_HANDLE_SEQ: AtomicU64 = AtomicU64::new(0);

/// 取导出会话表；锁被毒化时按 IO 错误处理。
fn export_sessions() -> Result<MutexGuard<'static, Option<HashMap<String, ExportSession>>>, String>
{
    EXPORT_SESSIONS
        .lock()
        .map_err(|_| "[E_IO] 导出会话表锁失败".to_string())
}

/// 开始一次分块导出：创建宿主侧 `.part` 临时文件并返回句柄。
///
/// 临时文件放库根 `cache/exports/` 而不是 `std::env::temp_dir()` 下的应用专属
/// 目录：commit 用 `rename` 落盘，跨卷 rename 不是原子操作（EXDEV 直接失败），
/// 系统临时目录可能与库根不在同一卷；库根目录在鸿蒙沙箱与桌面都保证可写。
///
/// @param app - 应用句柄。
/// @returns 导出句柄（chunk / commit / discard 用）。
#[tauri::command]
pub fn project_export_begin(app: AppHandle) -> Result<String, String> {
    let cache = project_root(&app)?.join("cache").join("exports");
    std::fs::create_dir_all(&cache)
        .map_err(|error| format!("[E_IO] 创建导出缓存目录失败：{error}"))?;
    let handle = format!(
        "export-{}-{}",
        now_millis(),
        EXPORT_HANDLE_SEQ.fetch_add(1, Ordering::Relaxed)
    );
    let path = cache.join(format!("{handle}.part"));
    std::fs::File::create(&path)
        .map_err(|error| format!("[E_IO] 创建导出临时文件失败：{error}"))?;
    export_sessions()?
        .get_or_insert_with(HashMap::new)
        .insert(handle.clone(), ExportSession { path, written: 0 });
    Ok(handle)
}

/// 追加一块导出字节（base64 解码后追加写临时文件）。
///
/// 持有会话表锁完成解码与追加，保证并发 chunk 的累计字节按到达顺序一致。
///
/// @param app - 应用句柄（未直接使用；保留在契约里与 begin/commit 对称）。
/// @param handle - 导出句柄。
/// @param data_base64 - 本块字节的 base64（解码后不得超过 3MB）。
/// @returns 累计已写字节数。
#[tauri::command]
pub fn project_export_chunk(
    _app: AppHandle,
    handle: String,
    data_base64: String,
) -> Result<u64, String> {
    let mut sessions = export_sessions()?;
    let session = sessions
        .get_or_insert_with(HashMap::new)
        .get_mut(&handle)
        .ok_or_else(|| format!("[E_INVALID] 导出会话不存在或已结束：{handle}"))?;
    append_chunk(session, &decode_chunk(&data_base64)?)
}

/// 提交导出：宿主侧文件名兜底后，把临时文件原子落到库根 `exports/`；
/// 前端弹过系统保存框时按 `target_path` 落到用户选的位置。
///
/// 不传 `target_path`：落到库根 `exports/`，目标同名不覆盖用户文件（追加
/// `-序号`）。传 `target_path`：必须是绝对路径，目标已存在时覆盖（系统保存
/// 框已确认过），跨卷 rename（EXDEV）回退为复制 + 删除临时文件。
/// 提交成功后清理句柄；句柄不存在返回 `E_INVALID`。
///
/// `target_path` 两种形态：桌面是系统保存框选定的绝对路径；鸿蒙是保存目标令牌
/// （`ohos-save://` 前缀，系统选择器只给 URI，宿主拿不到路径）。
///
/// @param app - 应用句柄。
/// @param handle - 导出句柄。
/// @param file_name - 前端建议文件名（宿主侧兜底清洗一次；仅默认目录分支用）。
/// @param target_path - 系统保存框选定的目标文件绝对路径或保存目标令牌（可选）。
/// @returns 最终落盘位置的标识（桌面为绝对路径，鸿蒙为 URI）。
#[tauri::command]
pub fn project_export_commit(
    app: AppHandle,
    handle: String,
    file_name: String,
    target_path: Option<String>,
) -> Result<String, String> {
    // 先摘会话再落盘：同句柄并发提交时后到者拿到「不存在」，不会写坏文件
    let session = export_sessions()?
        .get_or_insert_with(HashMap::new)
        .remove(&handle)
        .ok_or_else(|| format!("[E_INVALID] 导出会话不存在或已结束：{handle}"))?;
    match target_path {
        Some(raw) if !raw.trim().is_empty() => {
            // 鸿蒙：保存目标令牌走文件桥落盘（URI 由 ArkTS 侧写入）。
            match crate::file_bridge::save_target_token(&raw) {
                Some(_) => commit_session_to_bridge(
                    raw.trim(),
                    session,
                    crate::file_bridge::write_save_chunk,
                    crate::file_bridge::close_save_target,
                    crate::file_bridge::abort_save_target,
                ),
                None => commit_session_to_target(Path::new(raw.trim()), session),
            }
        }
        _ => {
            let exports_dir = project_root(&app)?.join("exports");
            commit_session(&exports_dir, session, &file_name)
        }
    }
}

/// 经文件桥把会话临时文件写到用户选定位置（鸿蒙）。
///
/// 鸿蒙的系统选择器只给 URI，宿主拿不到路径；桥在 ArkTS 侧用 `fs.openSync(uri)`
/// 写入。这里按块读临时文件、经桥送字节，收尾后删临时文件。任一步失败都放弃
/// 目标（关句柄、清理空文件）并删临时文件，原始错误上抛。
///
/// @param target - 保存目标令牌（含 `ohos-save://` 前缀）。
/// @param session - 导出会话。
/// @param write_chunk - 写块回调（入参为令牌主体，不含前缀）。
/// @param close_target - 收尾回调（入参为令牌主体）。
/// @param abort_target - 放弃回调（入参为令牌主体）。
/// @returns 落盘位置标识（URI）。
fn commit_session_to_bridge(
    target: &str,
    session: ExportSession,
    mut write_chunk: impl FnMut(&str, &[u8]) -> Result<u64, String>,
    mut close_target: impl FnMut(&str) -> Result<String, String>,
    mut abort_target: impl FnMut(&str) -> Result<(), String>,
) -> Result<String, String> {
    // 桥侧只认令牌主体（前缀是宿主内部的形态标记）。
    let id = crate::file_bridge::save_target_token(target)
        .ok_or_else(|| format!("[E_INVALID] 保存目标令牌非法：{target}"))?;
    let mut file = std::fs::File::open(&session.path)
        .map_err(|error| format!("[E_IO] 打开导出临时文件失败：{error}"))?;
    let mut buffer = vec![0u8; BRIDGE_CHUNK_BYTES];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|error| format!("[E_IO] 读取导出临时文件失败：{error}"))?;
        if read == 0 {
            break;
        }
        if let Err(error) = write_chunk(id, &buffer[..read]) {
            let _ = abort_target(id);
            let _ = std::fs::remove_file(&session.path);
            return Err(error);
        }
    }
    let location = match close_target(id) {
        Ok(location) => location,
        Err(error) => {
            let _ = abort_target(id);
            let _ = std::fs::remove_file(&session.path);
            return Err(error);
        }
    };
    let _ = std::fs::remove_file(&session.path);
    Ok(location)
}

/// 丢弃导出会话：删除宿主侧临时文件并清理句柄。
///
/// 幂等：句柄不存在时也返回成功（失败重试 / 重复取消不再报错）。
///
/// @param app - 应用句柄（未直接使用；保留在契约里与 begin/commit 对称）。
/// @param handle - 导出句柄。
#[tauri::command]
pub fn project_export_discard(_app: AppHandle, handle: String) -> Result<(), String> {
    let session = export_sessions()?
        .get_or_insert_with(HashMap::new)
        .remove(&handle);
    if let Some(session) = session {
        discard_session(session)?;
    }
    Ok(())
}

/// 校验单块大小（解码后超过 3MB 拒绝）并解码 base64。
///
/// @param data_base64 - 分块字节的 base64。
/// @returns 解码后的字节。
fn decode_chunk(data_base64: &str) -> Result<Vec<u8>, String> {
    let bytes = STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|error| format!("[E_INVALID] 导出分块 base64 解码失败：{error}"))?;
    if bytes.len() > EXPORT_CHUNK_BYTES {
        return Err(format!(
            "[E_INVALID] 导出分块超过单块上限（{EXPORT_CHUNK_BYTES} 字节）：{} 字节",
            bytes.len()
        ));
    }
    Ok(bytes)
}

/// 把已解码的分块追加写入会话临时文件，更新并返回累计字节。
fn append_chunk(session: &mut ExportSession, bytes: &[u8]) -> Result<u64, String> {
    let mut file = std::fs::OpenOptions::new()
        .append(true)
        .open(&session.path)
        .map_err(|error| format!("[E_IO] 打开导出临时文件失败：{error}"))?;
    file.write_all(bytes)
        .map_err(|error| format!("[E_IO] 追加导出分块失败：{error}"))?;
    session.written += bytes.len() as u64;
    Ok(session.written)
}

/// 把会话临时文件落到导出目录：文件名兜底 + 同名追加序号 + 原子 rename。
///
/// 临时文件在库根 `cache/exports/`（与 exports 同卷），rename 原子完成落盘。
fn commit_session(
    exports_dir: &Path,
    session: ExportSession,
    file_name: &str,
) -> Result<String, String> {
    std::fs::create_dir_all(exports_dir)
        .map_err(|error| format!("[E_IO] 创建导出目录失败：{error}"))?;
    let target = reserve_target_path(exports_dir, &sanitize_file_name(file_name))?;
    std::fs::rename(&session.path, &target)
        .map_err(|error| format!("[E_IO] 导出落盘失败：{error}"))?;
    Ok(target.display().to_string())
}

/// 把会话临时文件落到系统保存框选定的目标位置。
///
/// `target_path` 必须是绝对路径；目标已存在时覆盖（保存框已确认）；跨卷
/// rename（EXDEV）回退为复制 + 删除 `.part`，复制失败清理半成品。
///
/// @param target - 保存框返回的目标文件路径。
/// @param session - 导出会话。
/// @returns 最终落盘的绝对路径。
fn commit_session_to_target(target: &Path, session: ExportSession) -> Result<String, String> {
    let text = target.display().to_string();
    if !crate::picker::path_is_absolute_on_current_platform(&text) {
        return Err(format!("[E_INVALID] 导出目标必须是绝对路径：{text}"));
    }
    if let Some(parent) = target.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|error| format!("[E_IO] 创建导出目标目录失败：{error}"))?;
    }
    commit_with_fallback(
        session,
        target,
        |from, to| std::fs::rename(from, to),
        |from, to| std::fs::copy(from, to),
    )
}

/// rename 优先落盘；跨卷（EXDEV）回退为复制 + 删除临时文件。
///
/// rename / copy 实现作为参数注入（生产传 `std::fs::rename` / `std::fs::copy`，
/// 测试注入失败模拟跨卷）。复制失败时删除可能产生的半成品目标文件。
fn commit_with_fallback(
    session: ExportSession,
    target: &Path,
    perform_rename: impl Fn(&Path, &Path) -> std::io::Result<()>,
    perform_copy: impl Fn(&Path, &Path) -> std::io::Result<u64>,
) -> Result<String, String> {
    match perform_rename(&session.path, target) {
        Ok(()) => Ok(target.display().to_string()),
        Err(error) if error.kind() == std::io::ErrorKind::CrossesDevices => {
            if let Err(copy_error) = perform_copy(&session.path, target) {
                // 半成品清理：尽力而为（失败不影响原始错误的抛出）。
                let _ = std::fs::remove_file(target);
                return Err(format!("[E_IO] 导出跨卷复制失败：{copy_error}"));
            }
            discard_session(session)?;
            Ok(target.display().to_string())
        }
        Err(error) => Err(format!("[E_IO] 导出落盘失败：{error}")),
    }
}

/// 找一个不冲突的目标路径：原名被占用时追加 `-序号`（上限 999，到顶报错）。
///
/// 单用户应用，`exists → rename` 之间的竞窗可接受；序号兜底保证正常流程不覆盖。
fn reserve_target_path(exports_dir: &Path, final_name: &str) -> Result<PathBuf, String> {
    let first = exports_dir.join(final_name);
    if !first.exists() {
        return Ok(first);
    }
    let (stem, extension) = split_export_extension(final_name);
    for seq in 1..=999 {
        let candidate = exports_dir.join(format!("{stem}-{seq}{extension}"));
        if !candidate.exists() {
            return Ok(candidate);
        }
    }
    Err(format!(
        "[E_IO] 导出目录同名文件过多（序号用尽）：{final_name}"
    ))
}

/// 删除会话的临时文件；文件已不在（NotFound）按成功处理。
fn discard_session(session: ExportSession) -> Result<(), String> {
    match std::fs::remove_file(&session.path) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(format!("[E_IO] 删除导出临时文件失败：{error}")),
    }
}

/// 按主体 / 扩展名切分（照 master `splitExtension`）：扩展名 = 最后一个点之后、
/// 长度不超过上限且点不在开头；不满足时视为无扩展名。
///
/// @param name - 已清洗的文件名。
/// @returns `(主体, 含点的扩展名)`。
fn split_export_extension(name: &str) -> (String, String) {
    match name.rfind('.') {
        Some(dot) if dot > 0 => {
            let extension = &name[dot..];
            if extension.chars().count() > EXPORT_NAME_MAX_EXTENSION_CHARS {
                (name.to_string(), String::new())
            } else {
                (name[..dot].to_string(), extension.to_string())
            }
        }
        _ => (name.to_string(), String::new()),
    }
}

/// 把主体按 UTF-8 字节截断到预算内。
///
/// Rust 字符串是合法 UTF-8（无孤立代理对），按 `char` 边界累加天然不劈字符。
fn truncate_stem_bytes(stem: &str, budget: usize) -> String {
    let mut end = 0usize;
    let mut used = 0usize;
    for ch in stem.chars() {
        let width = ch.len_utf8();
        if used + width > budget {
            break;
        }
        used += width;
        end += width;
    }
    stem[..end].to_string()
}

/// 判断截断后的主体是否为 Windows 保留设备名（大小写不敏感）。
fn is_windows_reserved_stem(stem: &str) -> bool {
    let lower = stem.to_ascii_lowercase();
    if matches!(lower.as_str(), "con" | "prn" | "aux" | "nul") {
        return true;
    }
    if let Some(digits) = lower
        .strip_prefix("com")
        .or_else(|| lower.strip_prefix("lpt"))
    {
        if let Some(digit) = digits.chars().next() {
            if digits.len() == 1 && matches!(digit, '1'..='9') {
                return true;
            }
        }
    }
    false
}

/// 导出文件名兜底清洗（照 master `sanitizeFileName` 口径）：非法字符替换
/// 下划线、删控制字符、trim、剥结尾点/空格、UTF-8 总字节不超过 240 且不劈
/// 字符、避开 Windows 保留设备名；清洗后为空时回退
/// `tesslo.{建议名的扩展名}`，建议名无扩展名则回退 `tesslo.sb3`。
///
/// @param suggested - 前端建议的文件名（含扩展名）。
/// @returns 三平台（鸿蒙 / macOS / Windows）均合法的文件名。
fn sanitize_file_name(suggested: &str) -> String {
    // 回退名取建议名的扩展名（与下方同一套切分规则）
    let (_, original_extension) = split_export_extension(suggested.trim());
    let fallback = if original_extension.is_empty() {
        format!("{EXPORT_NAME_FALLBACK_STEM}{EXPORT_NAME_FALLBACK_EXTENSION}")
    } else {
        format!("{EXPORT_NAME_FALLBACK_STEM}{original_extension}")
    };
    let cleaned: String = suggested
        .chars()
        .map(|ch| {
            if FORBIDDEN_NAME_CHARS.contains(&ch) {
                '_'
            } else {
                ch
            }
        })
        .filter(|ch| !ch.is_control())
        .collect();
    let trimmed = cleaned.trim().trim_end_matches(['.', ' ']);
    if trimmed.is_empty() {
        return fallback;
    }
    let (stem, extension) = split_export_extension(trimmed);
    let budget = EXPORT_NAME_MAX_BYTES.saturating_sub(extension.len());
    // 截断后结尾可能又落在点/空格上，需再剥一次
    let stem = truncate_stem_bytes(&stem, budget)
        .trim_end_matches(['.', ' '])
        .to_string();
    if stem.is_empty() {
        return fallback;
    }
    let stem = if is_windows_reserved_stem(&stem) {
        format!("_{stem}")
    } else {
        stem
    };
    format!("{stem}{extension}")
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

#[cfg(test)]
mod download_tests {
    use super::sanitize_download_file_name;

    #[test]
    fn sanitizes_path_separators_and_illegal_characters() {
        // 表驱动：输入 → 期望文件名。
        let cases = [
            ("Meow.wav", "Meow.wav"),
            ("a/b\\c:name.wav", "a_b_c_name.wav"),
            ("声音 导出?.wav", "声音 导出_.wav"),
            ("..hidden.wav", "hidden.wav"),
            ("", "tesslo.wav"),
            (".", "tesslo.wav"),
        ];
        for (input, expected) in cases {
            assert_eq!(
                sanitize_download_file_name(input),
                expected,
                "文件名清洗用例失败：{input}"
            );
        }
    }
}

/// 重命名项目。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param name - 新名字。
/// @returns 摘要。
#[tauri::command]
pub fn project_rename(app: AppHandle, id: String, name: String) -> Result<ProjectSummary, String> {
    store(&app)?.rename(&id, &name).map_err(to_error_text)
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
    store(&app)?.duplicate(&id, &name).map_err(to_error_text)
}

/// 删除项目（按位置分流：沙箱删目录 / 外部清空内容保留文件夹）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param delete_dir - 是否同时删除/清空作品目录；缺省 true（与既有行为一致）。
///   外部目录勾选时只清内容、保留文件夹本身，无权限清空返回 `E_NO_AUTH`
///   且不删登记；不勾选只删登记。
#[tauri::command]
pub fn project_delete(app: AppHandle, id: String, delete_dir: Option<bool>) -> Result<(), String> {
    let mode = if delete_dir.unwrap_or(true) {
        DeleteMode::RemoveContents
    } else {
        DeleteMode::KeepDir
    };
    store(&app)?.delete(&id, mode).map_err(to_error_text)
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
        .map_err(to_error_text)
}

/// 点赞 / 取消点赞（详情页操作行；状态存 `tesslo.json`）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param liked - 是否点赞。
/// @returns 元数据。
#[tauri::command]
pub fn project_set_liked(app: AppHandle, id: String, liked: bool) -> Result<ProjectMeta, String> {
    store(&app)?.set_liked(&id, liked).map_err(to_error_text)
}

/// 记一次浏览（每次进详情页调用；计数存 `tesslo.json`）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 元数据（含新的浏览计数）。
#[tauri::command]
pub fn project_record_view(app: AppHandle, id: String) -> Result<ProjectMeta, String> {
    store(&app)?.record_view(&id).map_err(to_error_text)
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
        .map_err(to_error_text)
}

/// 识别作品的 Git 状态（只读；不执行任何 git 命令、不改 `.git` 配置）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 分支 / detached 短 SHA / worktree 形态；非仓库时为 `null`。
#[tauri::command]
pub fn project_git_info(app: AppHandle, id: String) -> Result<Option<GitInfo>, String> {
    store(&app)?.git_info(&id).map_err(to_error_text)
}

/// 标记 / 取消「由 Git 管理」（仓库在上级目录时使用）。
///
/// 只改注册表，不写作品目录、不碰 `.git`。标记前先做一次只读查找：作品
/// 目录自身没有 `.git` 且向上找不到仓库（授权范围内）时返回
/// `E_NOT_REPO` 且**不落标记**，避免留下过期标记。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param enabled - true = 标记；false = 取消（幂等）。
/// @returns 更新后的作品摘要。
#[tauri::command]
pub fn project_git_mark(
    app: AppHandle,
    id: String,
    enabled: bool,
) -> Result<ProjectSummary, String> {
    let store = store(&app)?;
    if enabled {
        let dir = store.workdir(&id).map_err(to_error_text)?;
        let local_repo = tesslo_core::host::git::read_git_info(&dir).is_some();
        if !local_repo && tesslo_core::host::git::find_repo_root_upwards(&dir).is_none() {
            return Err("[E_NOT_REPO] 没有在上级目录找到 .git".to_string());
        }
    }
    store.set_git_managed(&id, enabled).map_err(to_error_text)
}

/// 「由 Git 管理」标记状态（界面展示仓库根与取消入口）。
#[derive(Serialize)]
pub struct GitMarkState {
    /// 注册表里的标记（标记过期时仍为 true，用户可取消）。
    managed: bool,
    /// 向上查找到的仓库根；未标记或标记过期时为 `null`。
    root: Option<String>,
}

/// 读取「由 Git 管理」标记状态与仓库根（只读）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns `{managed, root}`；`root` 为绝对路径或 `null`。
#[tauri::command]
pub fn project_git_mark_state(app: AppHandle, id: String) -> Result<GitMarkState, String> {
    let store = store(&app)?;
    let (managed, root) = store.git_mark_state(&id).map_err(to_error_text)?;
    Ok(GitMarkState { managed, root })
}

/// 作品文件夹位置（第一层指引：用户需要知道去哪里 `git init`）。
#[derive(Serialize)]
pub struct ProjectLocationInfo {
    /// 作品目录绝对路径（非仓库也能查）。
    path: String,
}

/// 读取作品文件夹路径（非仓库也可用）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns `{path}`：作品的绝对目录。
#[tauri::command]
pub fn project_location(app: AppHandle, id: String) -> Result<ProjectLocationInfo, String> {
    let path = store(&app)?.workdir(&id).map_err(to_error_text)?;
    Ok(ProjectLocationInfo {
        path: path.display().to_string(),
    })
}

/// 读取作品文件的磁盘指纹（外部改动检测的比对基线）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns `project.json` / `tesslo.json` 的 mtime 与大小。
#[tauri::command]
pub fn project_file_stat(app: AppHandle, id: String) -> Result<ProjectFileStat, String> {
    store(&app)?.file_stat(&id).map_err(to_error_text)
}

#[cfg(test)]
mod export_tests {
    use super::{
        append_chunk, commit_session, commit_session_to_bridge, commit_session_to_target,
        commit_with_fallback, decode_chunk, discard_session, sanitize_file_name, ExportSession,
        EXPORT_CHUNK_BYTES,
    };
    use base64::engine::general_purpose::STANDARD;
    use base64::Engine;
    use std::path::Path;

    /// 建一个一次性测试目录（进程 ID + 标签保证唯一），返回路径。
    fn temp_dir(tag: &str) -> std::path::PathBuf {
        let dir =
            std::env::temp_dir().join(format!("tesslo-export-test-{}-{tag}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        // 测试前置：临时目录必须可建
        std::fs::create_dir_all(&dir).expect("创建测试临时目录失败");
        dir
    }

    /// 在测试目录里建一个空白临时会话文件。
    fn make_session(dir: &Path) -> ExportSession {
        let path = dir.join("session.part");
        std::fs::File::create(&path).expect("创建会话临时文件失败");
        ExportSession { path, written: 0 }
    }

    #[test]
    fn sanitizes_export_file_name() {
        // 表驱动：输入 → 期望文件名（覆盖非法字符 / 控制字符 / trim / 结尾点
        // 空格 / Windows 保留名 / 空回退各分支）。
        let cases = [
            ("我的作品.sb3", "我的作品.sb3"),
            ("a/b\\c:name?.wav", "a_b_c_name_.wav"),
            ("a\u{1}b\u{7f}.txt", "ab.txt"),
            ("  名字 .sb3  ", "名字.sb3"),
            ("名字..", "名字"),
            ("名字 . ", "名字"),
            ("con.sb3", "_con.sb3"),
            ("COM3", "_COM3"),
            ("lpt7.png", "_lpt7.png"),
            ("console.txt", "console.txt"),
            ("com10", "com10"),
            ("///", "___"),
            ("", "tesslo.sb3"),
            ("\u{1}", "tesslo.sb3"),
            ("   ", "tesslo.sb3"),
            (".hidden", ".hidden"),
        ];
        for (input, expected) in cases {
            assert_eq!(
                sanitize_file_name(input),
                expected,
                "导出文件名兜底用例失败：{input:?}"
            );
        }
    }

    #[test]
    fn truncates_long_name_by_utf8_bytes_without_splitting_chars() {
        // 90 个中文 = 270 字节主体，扣掉 .sb3 后预算 236 → 78 个中文（234 字节）
        let long = format!("{}{}.sb3", "好".repeat(90), "");
        assert_eq!(
            sanitize_file_name(&long),
            format!("{}.sb3", "好".repeat(78))
        );
        // emoji 4 字节/个：240 字节预算恰好容纳 60 个，不劈开任何一个
        assert_eq!(sanitize_file_name(&"😀".repeat(100)), "😀".repeat(60));
        // 预算要扣掉扩展名字节：237 个 a + .wav → 236 个 a + .wav，总 240 字节
        let with_ext = format!("{}.wav", "a".repeat(237));
        assert_eq!(
            sanitize_file_name(&with_ext),
            format!("{}.wav", "a".repeat(236))
        );
    }

    #[test]
    fn bridge_commit_passes_bare_token_id_and_streams_bytes() {
        // 回归：宿主内部形态是「ohos-save://<id>」，桥侧只认 <id>。
        // 写块 / 收尾回调收到的必须是裸 id，不能是带前缀的整串。
        let dir = temp_dir("bridge");
        let path = dir.join("session.part");
        std::fs::write(&path, b"hello").expect("写会话临时文件失败");
        let session = ExportSession { path, written: 0 };
        let mut written_ids: Vec<String> = Vec::new();
        let mut written_bytes: Vec<u8> = Vec::new();
        let mut closed_ids: Vec<String> = Vec::new();
        let location = commit_session_to_bridge(
            "ohos-save://S1",
            session,
            |id: &str, bytes: &[u8]| {
                written_ids.push(id.to_string());
                written_bytes.extend_from_slice(bytes);
                Ok(written_bytes.len() as u64)
            },
            |id: &str| {
                closed_ids.push(id.to_string());
                Ok("file://docs/a.tess".to_string())
            },
            |_id: &str| Ok(()),
        )
        .expect("落盘");
        assert_eq!(location, "file://docs/a.tess");
        assert_eq!(written_ids, vec!["S1".to_string()]);
        assert_eq!(closed_ids, vec!["S1".to_string()]);
        assert_eq!(written_bytes, b"hello".to_vec());
        // 临时文件在落盘后被清理。
        assert!(!dir.join("session.part").exists());
    }

    #[test]
    fn bridge_commit_rejects_malformed_token() {
        let dir = temp_dir("bridge-bad");
        let path = dir.join("session.part");
        std::fs::write(&path, b"hello").expect("写会话临时文件失败");
        let session = ExportSession { path, written: 0 };
        let error = commit_session_to_bridge(
            "ohos-save://",
            session,
            |_id: &str, _bytes: &[u8]| Ok(0),
            |_id: &str| Ok(String::new()),
            |_id: &str| Ok(()),
        )
        .expect_err("非法令牌");
        assert!(error.starts_with("[E_INVALID]"), "{error}");
    }

    #[test]
    fn rejects_oversize_chunk_and_bad_base64() {
        // 恰好 3MB 通过
        assert!(decode_chunk(&STANDARD.encode(vec![0u8; EXPORT_CHUNK_BYTES])).is_ok());
        // 超限拒绝，错误带稳定码
        let error = decode_chunk(&STANDARD.encode(vec![0u8; EXPORT_CHUNK_BYTES + 1])).unwrap_err();
        assert!(error.starts_with("[E_INVALID]"), "{error}");
        // 坏 base64 同样拒绝
        let error = decode_chunk("not-base64!!").unwrap_err();
        assert!(error.starts_with("[E_INVALID]"), "{error}");
    }

    #[test]
    fn commit_writes_chunks_verbatim_and_consumes_temp_file() {
        let dir = temp_dir("commit");
        let mut session = make_session(&dir);
        let first = b"hello ".to_vec();
        // 5MB 大块内容，验证跨块拼接逐字节一致
        let second: Vec<u8> = (0..5_000_000u32).map(|index| (index % 251) as u8).collect();
        assert_eq!(
            append_chunk(&mut session, &first).unwrap(),
            first.len() as u64
        );
        assert_eq!(
            append_chunk(&mut session, &second).unwrap(),
            (first.len() + second.len()) as u64
        );
        let exports = dir.join("exports");
        let path = commit_session(&exports, session, "作品.sb3").unwrap();
        let expected = [first.as_slice(), second.as_slice()].concat();
        assert_eq!(
            std::fs::read(&path).unwrap(),
            expected,
            "内容不等于分块拼接"
        );
        assert!(
            path.starts_with(exports.to_string_lossy().as_ref()),
            "落盘不在 exports 目录：{path:?}"
        );
        assert!(path.ends_with("作品.sb3"));
        // 临时文件已被 rename 走
        assert!(!dir.join("session.part").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn discard_removes_temp_file() {
        let dir = temp_dir("discard");
        let mut session = make_session(&dir);
        let path = session.path.clone();
        append_chunk(&mut session, b"partial").unwrap();
        discard_session(session).unwrap();
        assert!(!path.exists(), "丢弃后临时文件仍在");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn commit_does_not_overwrite_existing_file() {
        let dir = temp_dir("no-overwrite");
        let exports = dir.join("exports");
        std::fs::create_dir_all(&exports).expect("建导出目录失败");
        let existing = exports.join("作品.sb3");
        std::fs::write(&existing, b"keep").expect("预置用户文件失败");
        let mut session = make_session(&dir);
        append_chunk(&mut session, b"new").unwrap();
        let path = commit_session(&exports, session, "作品.sb3").unwrap();
        assert_ne!(path, existing, "覆盖了用户文件");
        assert_eq!(std::fs::read(&existing).unwrap(), b"keep");
        assert_eq!(std::fs::read(&path).unwrap(), b"new");
        assert!(path.contains("作品-1.sb3"), "{path}");
        // 第三次提交 → 序号顺延到 -2
        let mut session = make_session(&dir);
        append_chunk(&mut session, b"new2").unwrap();
        let path = commit_session(&exports, session, "作品.sb3").unwrap();
        assert!(path.contains("作品-2.sb3"), "{path}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn target_commit_overwrites_existing_target() {
        // 系统保存框已确认覆盖：同名目标直接覆盖。
        let dir = temp_dir("target-overwrite");
        let target = dir.join("选的位置").join("作品.tess");
        std::fs::create_dir_all(target.parent().expect("有父目录")).expect("建目标目录");
        std::fs::write(&target, b"old").expect("预置旧文件");
        let mut session = make_session(&dir);
        append_chunk(&mut session, b"new-bytes").unwrap();
        let path = commit_session_to_target(&target, session).unwrap();
        assert_eq!(path, target.display().to_string());
        assert_eq!(std::fs::read(&target).unwrap(), b"new-bytes");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn target_commit_rejects_relative_path() {
        let dir = temp_dir("target-relative");
        let session = make_session(&dir);
        let error = commit_session_to_target(Path::new("relative/x.tess"), session).unwrap_err();
        assert!(error.starts_with("[E_INVALID]"), "{error}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn target_commit_falls_back_to_copy_on_cross_volume_rename() {
        // 注入「rename 一律失败 EXDEV」模拟跨卷：回退复制 + 删除 .part。
        let dir = temp_dir("target-exdev");
        let target = dir.join("其他卷").join("作品.sb3");
        std::fs::create_dir_all(target.parent().expect("有父目录")).expect("建目标目录");
        let mut session = make_session(&dir);
        append_chunk(&mut session, b"copied").unwrap();
        let part = session.path.clone();
        let path = commit_with_fallback(
            session,
            &target,
            |_from, _to| Err(std::io::Error::from_raw_os_error(18)),
            |from, to| std::fs::copy(from, to),
        )
        .unwrap();
        assert_eq!(path, target.display().to_string());
        assert_eq!(std::fs::read(&target).unwrap(), b"copied");
        assert!(!part.exists(), "EXDEV 回退后 .part 应删除");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn target_commit_cleans_partial_file_when_copy_fails() {
        // 注入 rename EXDEV + copy 失败：目标半成品被清理，返回 E_IO。
        let dir = temp_dir("target-copy-fail");
        let target = dir.join("其他卷").join("作品.sb3");
        let session = make_session(&dir);
        let error = commit_with_fallback(
            session,
            &target,
            |_from, _to| Err(std::io::Error::from_raw_os_error(18)),
            |_from, _to| Err(std::io::Error::other("disk full")),
        )
        .unwrap_err();
        assert!(error.starts_with("[E_IO]"), "{error}");
        assert!(!target.exists(), "复制失败后不应留下半成品");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

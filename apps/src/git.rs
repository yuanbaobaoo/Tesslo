//! Git 命令层（方案 §9.2 第二 / 三层）：把 UI 请求转成对用户环境 Git 的异步调用。
//!
//! 命令层只做参数校验、工作目录解析与错误文本化；执行与解析在
//! `tesslo_core::host::git_ops`，积木级三方合并的纯函数在
//! `tesslo_core::host::git_merge`。所有 Git 进程走 `spawn_blocking`，不阻塞
//! UI 线程；写命令（提交 / 切换 / 拉取 / 推送 / 合并）只在用户点击时执行。

use std::collections::BTreeMap;
use std::path::PathBuf;

use tauri::AppHandle;
use tesslo_core::host::git_ops::{
    self, GitAvailable, GitBranch, GitConflictStages, GitDiffStat, GitLogEntry, GitMergeOutput,
    GitMergeResolveOutput, GitOutput, GitProjectDiff, GitRunError, GitStatus, TargetChoice,
};

/// 提交说明的最大字符数：避免把超长文本塞进进程参数。
const COMMIT_MESSAGE_MAX_CHARS: usize = 4000;

/// 作品的工作目录与「由 Git 管理」标记（Git 命令准入与范围限定用）。
struct GitWorkdir {
    /// 作品目录（git 进程的工作目录）。
    dir: PathBuf,
    /// 注册表里用户显式标记的「由 Git 管理」。
    managed: bool,
}

/// 解析作品的工作区目录与 Git 管理标记。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 工作区目录与标记。
fn workdir(app: &AppHandle, id: &str) -> Result<GitWorkdir, String> {
    let (dir, managed) = crate::projects::store(app)?
        .git_workdir(id)
        .map_err(|error| format!("[{}] {}", error.code(), error))?;
    Ok(GitWorkdir { dir, managed })
}

/// 把 Git 执行错误映射成 UI 的稳定错误码文本。
///
/// @param error - core 的 Git 错误。
/// @returns `[稳定码] 中文说明`。
fn git_error_text(error: GitRunError) -> String {
    match error {
        GitRunError::Missing => "[E_GIT_MISSING] 未在系统中找到 Git，请先安装 Git".to_string(),
        GitRunError::Timeout { millis } => {
            format!("[E_GIT_TIMEOUT] Git 命令超过 {millis} 毫秒未完成，已终止")
        }
        GitRunError::NotRepo => "[E_NOT_REPO] 作品目录不是 Git 仓库".to_string(),
        GitRunError::BadBranch { reason } => {
            format!("[E_BAD_BRANCH] 分支名不合法：{reason}")
        }
        GitRunError::Command { code, stderr } => {
            // 仓库被移动 / `.git` 损坏时 git 自己也会报 not a git repository。
            if stderr.contains("not a git repository") {
                "[E_NOT_REPO] 作品目录不是 Git 仓库".to_string()
            } else {
                format!("[E_IO] Git 命令执行失败（退出码 {code}）：{stderr}")
            }
        }
        GitRunError::Io(error) => format!("[E_IO] Git 命令启动失败：{error}"),
        GitRunError::MergeDirty => {
            "[E_MERGE_DIRTY] 工作区有未提交的更改，请先提交后再合并".to_string()
        }
        GitRunError::NoUpstream => {
            "[E_NO_UPSTREAM] 当前分支没有设置上游分支，无法自动合并".to_string()
        }
        GitRunError::MergeState(reason) => format!("[E_MERGE_STATE] {reason}"),
        GitRunError::MergeInvalid { errors } => {
            format!(
                "[E_MERGE_INVALID] 合并结果没有通过结构校验：{}",
                errors.join("；")
            )
        }
        GitRunError::MergeManual { paths } => {
            format!(
                "[E_MERGE_MANUAL] 还有其它文件存在冲突：{}",
                paths.join("、")
            )
        }
    }
}

/// 在阻塞线程池里执行一段 Git 逻辑，避免阻塞 UI 线程。
///
/// @param task - 只在阻塞线程里运行的闭包。
/// @returns 任务结果或稳定错误文本。
async fn run_blocking<T, F>(task: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, GitRunError> + Send + 'static,
{
    match tauri::async_runtime::spawn_blocking(task).await {
        Ok(result) => result.map_err(git_error_text),
        Err(error) => Err(format!("[E_IO] Git 后台任务失败：{error}")),
    }
}

/// 探活系统中的 Git（`git --version`，缓存 30 秒）。
///
/// @returns `{available, version}`；找不到时 `available: false`。
#[tauri::command]
pub async fn project_git_available() -> Result<GitAvailable, String> {
    run_blocking(|| Ok(git_ops::git_available())).await
}

/// 读取作品的工作区状态。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 分支、领先 / 落后与变更文件。
#[tauri::command]
pub async fn project_git_status(app: AppHandle, id: String) -> Result<GitStatus, String> {
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_status(&dir, managed)).await
}

/// 读取最近 30 条提交。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 提交记录（新到旧）。
#[tauri::command]
pub async fn project_git_log(app: AppHandle, id: String) -> Result<Vec<GitLogEntry>, String> {
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_log(&dir, managed)).await
}

/// 读取工作区相对 HEAD 的逐文件增删行数。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 每个变更文件的 numstat。
#[tauri::command]
pub async fn project_git_diff_stat(app: AppHandle, id: String) -> Result<Vec<GitDiffStat>, String> {
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_diff_stat(&dir, managed)).await
}

/// 读取 `project.json` 的版本库版本、工作区版本与原始差异。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns HEAD / 工作区文本与截断后的 diff（孩子可读摘要由前端生成）。
#[tauri::command]
pub async fn project_git_diff_project(
    app: AppHandle,
    id: String,
) -> Result<GitProjectDiff, String> {
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_diff_project(&dir, managed)).await
}

/// 列出本地分支。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns 分支名与当前分支标记。
#[tauri::command]
pub async fn project_git_branches(app: AppHandle, id: String) -> Result<Vec<GitBranch>, String> {
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_branches(&dir, managed)).await
}

/// 暂存全部更改并提交（用户点击「提交全部更改」时调用）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param message - 提交说明（前后空白会去掉；空消息拒绝）。
/// @returns commit 的原始结果（非零退出原样返回，UI 展示 stderr）。
#[tauri::command]
pub async fn project_git_add_commit(
    app: AppHandle,
    id: String,
    message: String,
) -> Result<GitOutput, String> {
    let message = message.trim().to_string();
    if message.is_empty() {
        return Err("[E_INVALID] 提交说明不能为空".to_string());
    }
    if message.chars().count() > COMMIT_MESSAGE_MAX_CHARS {
        return Err("[E_INVALID] 提交说明过长".to_string());
    }
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_add_commit(&dir, managed, &message)).await
}

/// 切换分支（分支名先过白名单）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param branch - 目标分支名。
/// @returns 切换命令的原始结果。
#[tauri::command]
pub async fn project_git_checkout(
    app: AppHandle,
    id: String,
    branch: String,
) -> Result<GitOutput, String> {
    if let Err(reason) = git_ops::validate_branch_name(&branch) {
        return Err(format!("[E_BAD_BRANCH] 分支名不合法：{reason}"));
    }
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_checkout(&dir, managed, &branch)).await
}

/// 拉取（只允许快进合并）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns pull 的原始结果。
#[tauri::command]
pub async fn project_git_pull(app: AppHandle, id: String) -> Result<GitOutput, String> {
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_pull(&dir, managed)).await
}

/// 推送当前分支。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns push 的原始结果。
#[tauri::command]
pub async fn project_git_push(app: AppHandle, id: String) -> Result<GitOutput, String> {
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_push(&dir, managed)).await
}

/// 开始一次合并（`git merge --no-edit`）。
///
/// 工作区不干净报 `E_MERGE_DIRTY`；缺省合并 upstream、没有设置时报
/// `E_NO_UPSTREAM`；是否冲突以 `git ls-files -u` 非空为准。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param ref_name - 要合并进来的分支名；缺省取当前分支的 upstream。
/// @returns merge 原始结果与冲突标记。
#[tauri::command]
pub async fn project_git_merge(
    app: AppHandle,
    id: String,
    ref_name: Option<String>,
) -> Result<GitMergeOutput, String> {
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_merge(&dir, managed, ref_name.as_deref())).await
}

/// 读取合并中状态、冲突路径清单与 `project.json` 三个阶段文本。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns `{merging, conflicts, base, ours, theirs}`（缺失阶段为 null）。
#[tauri::command]
pub async fn project_git_conflict_stages(
    app: AppHandle,
    id: String,
) -> Result<GitConflictStages, String> {
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_conflict_stages(&dir, managed)).await
}

/// 按孩子的裁决完成合并：三方合并 → 结构校验 → 落盘 → 提交。
///
/// 校验不通过报 `E_MERGE_INVALID` 且不写任何文件；还有其它文件冲突时返回
/// `manual_paths`（本次不提交）。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @param choices - 角色名 → `"ours" | "theirs" | "both"`（每个冲突角色必须齐）。
/// @param message - 合并提交说明（非空）。
/// @returns 提交结果与待手工处理的路径。
#[tauri::command]
pub async fn project_git_merge_resolve(
    app: AppHandle,
    id: String,
    choices: BTreeMap<String, String>,
    message: String,
) -> Result<GitMergeResolveOutput, String> {
    let message = message.trim().to_string();
    if message.is_empty() {
        return Err("[E_INVALID] 合并提交说明不能为空".to_string());
    }
    if message.chars().count() > COMMIT_MESSAGE_MAX_CHARS {
        return Err("[E_INVALID] 合并提交说明过长".to_string());
    }
    let mut resolved = BTreeMap::new();
    for (name, raw) in &choices {
        let choice = TargetChoice::parse(raw).map_err(|reason| format!("[E_INVALID] {reason}"))?;
        resolved.insert(name.clone(), choice);
    }
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_merge_resolve(&dir, managed, &resolved, &message)).await
}

/// 放弃当前合并（`git merge --abort`），回到合并前的状态。
///
/// @param app - 应用句柄。
/// @param id - 项目 ID。
/// @returns abort 的原始结果。
#[tauri::command]
pub async fn project_git_merge_abort(app: AppHandle, id: String) -> Result<GitOutput, String> {
    let GitWorkdir { dir, managed } = workdir(&app, &id)?;
    run_blocking(move || git_ops::git_merge_abort(&dir, managed)).await
}

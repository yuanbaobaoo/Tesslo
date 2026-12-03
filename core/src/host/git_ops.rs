//! 调用用户环境里的 Git（第二层）：版本探活、状态 / 历史 / 差异 / 分支与
//! 提交 / 切换 / 拉取 / 推送。
//!
//! 安全边界：参数数组直传（不经过 shell）、每次执行 12 秒超时、最小基线环境
//! （系统变量 + SSH agent 位置 + `GIT_*` 只读项，不注入凭据）、集中禁用仓库
//! 钩子与自动维护。所有写命令只在用户明确点击时由命令层调用；本模块只负责执行
//! 与解析，不自动重试。
//!
//! 只读命令（status / log / diff / branch / show）不修改仓库；写命令
//! （add / commit / switch / pull / push）本身会改变工作区，由调用方决定时机。

use std::collections::BTreeMap;
use std::env;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use thiserror::Error;

pub use crate::host::git_merge::{ProjectMerge, TargetChoice};
pub use crate::host::git_parse::{
    GitBranch, GitConflictPath, GitDiffStat, GitLogEntry, GitProjectDiff, GitStatus,
    GitStatusEntry, validate_branch_name,
};
use crate::host::git_parse::{
    STAGE_BASE, STAGE_OURS, STAGE_THEIRS, parse_branches, parse_log, parse_numstat, parse_status,
    parse_unmerged, parse_version, scope_status, truncate_utf8, workdir_relative_path,
};

/// 单次 Git 命令的超时（毫秒）：超时后 kill 子进程并返回 `E_GIT_TIMEOUT`。
pub const GIT_TIMEOUT_MS: u64 = 12_000;

/// `git --version` 探活结果的缓存时长。
const AVAILABILITY_TTL: Duration = Duration::from_secs(30);

/// 轮询子进程退出的间隔（毫秒）；够短以免拖慢正常命令，又不会空转。
const WAIT_POLL_MS: u64 = 10;

/// `project.json` 原始差异的展示上限（字节）；超出截断并标记。
const DIFF_LIMIT_BYTES: usize = 200 * 1024;

/// 错误文本里保留的 stderr 上限（字符），避免把整段输出塞进错误提示。
const STDERR_LIMIT_CHARS: usize = 4000;

/// 工程文件名（合并三阶段与裁决落盘的对象）。
const PROJECT_FILE: &str = "project.json";

/// 元数据文件名（合并冲突时固定取我的，见 `git_merge_resolve`）。
const META_FILE: &str = "tesslo.json";

/// 子进程退出后读管道的兜底等待：孙进程占住管道时最多再等这么久就整组清理。
const PIPE_DRAIN_DEADLINE: Duration = Duration::from_secs(2);

/// 整组清理后的收尾窗口：管道已随进程关闭，正常会立即 EOF。
const PIPE_DRAIN_AFTER_KILL: Duration = Duration::from_millis(500);

/// 禁用钩子的空目录被抢占时的换名重试次数。
const NO_HOOKS_CREATE_RETRIES: usize = 8;

/// 常见 Git 安装目录：优先使用，再追加继承的 PATH（保证找到用户自己的 Git）。
const BASE_PATH_DIRS: [&str; 6] = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
    "/usr/sbin",
    "/sbin",
];

/// 需要继承的系统变量（不含凭据；`HOME` 决定读取用户自己的 `.gitconfig`）。
/// SSH_AUTH_SOCK / SSH_AGENT_PID / XDG_RUNTIME_DIR 是 agent 的 socket 路径、
/// 进程号与运行时目录，不是凭据本身；不传会让 ssh 找不到 agent。
const INHERITED_ENV: [&str; 12] = [
    "HOME",
    "USERPROFILE",
    "SYSTEMROOT",
    "WINDIR",
    "TEMP",
    "TMP",
    "LANG",
    "LC_ALL",
    "LC_CTYPE",
    "SSH_AUTH_SOCK",
    "SSH_AGENT_PID",
    "XDG_RUNTIME_DIR",
];

/// 视为凭据、不继承的 `GIT_*` 环境变量关键字（大写比较）。
const SENSITIVE_ENV_MARKERS: [&str; 5] = ["ASKPASS", "TOKEN", "PASSWORD", "SECRET", "CREDENTIAL"];

/// 视为「替代配置文件」、不继承的 `GIT_*` 前缀：只用用户常规配置。
const CONFIG_ENV_PREFIXES: [&str; 2] = ["GIT_CONFIG", "GIT_DIR"];

/// 集中注入的 `-c` 覆盖：禁仓库钩子 / fsmonitor / askpass / 自动维护。
///
/// 不可信仓库可能自带 `.git/hooks/*` 或 `core.hooksPath`（CVE-2024-32002 的
/// 利用面）；孩子打开别人分享来的作品目录时，点一下按钮就会以用户权限执行。
const SAFE_CONFIGS: [(&str, &str); 3] = [
    ("core.fsmonitor", "false"),
    // 空值即禁用 askpass；配合 GIT_TERMINAL_PROMPT=0 保证不弹凭据、不挂起。
    ("core.askPass", ""),
    ("maintenance.auto", "false"),
];

/// 禁用钩子的空目录前缀（系统临时目录下，Unix 0700）。
const NO_HOOKS_PREFIX: &str = "tesslo-git-no-hooks";

/// 工作区状态参数：`-- .` 把范围限定在当前作品目录（关键：不显示上级仓库
/// 其它文件的改动）。在作品目录里执行时 pathspec 相对当前目录。
const STATUS_ARGS: [&str; 6] = ["status", "--porcelain=v1", "-z", "-b", "--", "."];

/// 工作区对 HEAD 的逐文件差异参数（同样限定作品目录）。
const DIFF_HEAD_NUMSTAT_ARGS: [&str; 6] = ["diff", "HEAD", "--numstat", "-z", "--", "."];

/// 空仓库（尚无 HEAD）回退：工作区对索引的差异，限定作品目录。
const DIFF_NUMSTAT_ARGS: [&str; 5] = ["diff", "--numstat", "-z", "--", "."];

/// 暂存参数：`-A` 必须配合 `-- .`，提交只包含作品目录内的改动。
const ADD_ALL_ARGS: [&str; 4] = ["add", "-A", "--", "."];

/// 普通提交的固定前缀（提交说明由调用方插入中间）。
const COMMIT_ARGS_PREFIX: [&str; 2] = ["commit", "-m"];

/// 普通提交的路径限定：`-- .` 只提交作品目录内的路径。
///
/// `git commit -- <pathspec>` 只提交这些路径的当前内容，**忽略索引里的其它
/// 条目**；否则用户在上级仓库里事先 `git add` 的无关文件会被一并提交。
const COMMIT_PATHSPEC_ARGS: [&str; 2] = ["--", "."];

/// 合并前置的整仓脏检查参数（合并作用于整个仓库，不能用作品目录范围）。
const DIRTY_STATUS_ARGS: [&str; 3] = ["status", "--porcelain", "-z"];

/// `git --version` 探活结果。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitAvailable {
    /// 系统中能找到并执行 Git 时为 true。
    pub available: bool,
    /// Git 版本号（如 `2.43.0`）；不可用时为空串。
    pub version: String,
}

/// 一次 Git 命令的原始结果（写命令按此原样回传给 UI）。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
pub struct GitOutput {
    /// 进程退出码；被信号终止或无法取得时为 -1。
    pub code: i32,
    /// 标准输出（UTF-8 有损解码）。
    pub stdout: String,
    /// 标准错误（UTF-8 有损解码）。
    pub stderr: String,
}

/// `git merge` 的结果。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitMergeOutput {
    /// merge 命令原始结果（非零退出原样回传，UI 展示 stderr）。
    pub result: GitOutput,
    /// 是否留下未解决冲突（`git ls-files -u` 非空）。
    pub conflicted: bool,
    /// 实际合并的引用（分支名或 upstream 全名）。
    pub ref_name: String,
}

/// 合并中状态与 `project.json` 的三个阶段文本。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitConflictStages {
    /// 是否处于合并中（`.git/MERGE_HEAD` 存在）。
    pub merging: bool,
    /// 未解决冲突路径清单。
    pub conflicts: Vec<GitConflictPath>,
    /// `:1:project.json`（共同祖先）；缺失为 null。
    pub base: Option<String>,
    /// `:2:project.json`（我的）；缺失为 null。
    pub ours: Option<String>,
    /// `:3:project.json`（对方的）；缺失为 null。
    pub theirs: Option<String>,
}

/// 按裁决完成合并的产出。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitMergeResolveOutput {
    /// 提交结果（完成合并时给出）；还有其它冲突待手工处理时为 null。
    pub result: Option<GitOutput>,
    /// 需要孩子在 Git 工具里手动解决的其它文件（非空时本次不提交）。
    pub manual_paths: Vec<String>,
}

/// Git 执行失败：只表达「没能执行 / 超时 / 明确失败」，业务失败走 `GitOutput`。
#[derive(Debug, Error)]
pub enum GitRunError {
    /// 系统中找不到 Git 可执行文件。
    #[error("未在系统中找到 Git")]
    Missing,
    /// 命令超过超时时间，已被终止。
    #[error("Git 命令超过 {millis} 毫秒未完成，已终止")]
    Timeout {
        /// 实际使用的超时毫秒数。
        millis: u64,
    },
    /// 作品目录不是 Git 仓库（或 `.git` 不可读）。
    #[error("作品目录不是 Git 仓库")]
    NotRepo,
    /// 分支名未通过白名单（执行层二次校验）。
    #[error("分支名不合法：{reason}")]
    BadBranch {
        /// 拒绝原因（中文短句）。
        reason: &'static str,
    },
    /// 只读命令以非零退出码结束。
    #[error("Git 命令执行失败（退出码 {code}）：{stderr}")]
    Command {
        /// 退出码。
        code: i32,
        /// 截断后的标准错误。
        stderr: String,
    },
    /// 启动子进程失败（权限等）。
    #[error("Git 命令启动失败：{0}")]
    Io(#[from] io::Error),
    /// 工作区有未提交改动，不能开始合并。
    #[error("工作区有未提交的更改，请先提交或放弃更改，再合并")]
    MergeDirty,
    /// 当前分支没有设置 upstream，无法自动确定合并对象。
    #[error("当前分支没有设置上游分支，无法自动合并；请先推送一次或在 Git 中设置")]
    NoUpstream,
    /// 合并状态不满足前置条件（没有进行中的合并 / 缺少阶段 / 双侧删除）。
    #[error("{0}")]
    MergeState(String),
    /// 合并产物没有通过结构校验（此时没有写任何文件）。
    #[error("合并结果没有通过结构校验：{}", Self::join_list(errors))]
    MergeInvalid {
        /// 可展示的中文错误列表。
        errors: Vec<String>,
    },
    /// 还有作品文件以外的冲突，需要用户在 Git 工具里解决。
    #[error(
        "还有其它文件存在冲突：{}，请在 Git 工具里解决后再提交",
        Self::join_list(paths)
    )]
    MergeManual {
        /// 冲突路径清单。
        paths: Vec<String>,
    },
}

impl GitRunError {
    /// 把字符串列表拼成中文顿号分隔的展示文本（错误文案专用）。
    fn join_list(items: &[String]) -> String {
        items.join("、")
    }
}

/// 缓存的探活结果。
struct CachedAvailability {
    /// 取得结果的时间。
    checked_at: Instant,
    /// 探活结果。
    value: GitAvailable,
}

/// 进程级探活缓存（30 秒）；避免每次打开面板都起一个 git 进程。
static AVAILABILITY: Mutex<Option<CachedAvailability>> = Mutex::new(None);

/// 探活系统中的 Git（`git --version`，结果缓存 30 秒）。
///
/// @returns `{available, version}`；找不到或超时时 `available: false`。
pub fn git_available() -> GitAvailable {
    // let 链：拿到锁、有缓存且未过期时直接复用（Rust 2024 允许）。
    if let Ok(guard) = AVAILABILITY.lock()
        && let Some(cached) = guard.as_ref()
        && cached.checked_at.elapsed() < AVAILABILITY_TTL
    {
        return cached.value.clone();
    }
    let value = match run_git(None, &["--version"]) {
        Ok(output) if output.code == 0 => GitAvailable {
            available: true,
            version: parse_version(&output.stdout),
        },
        _ => GitAvailable::default(),
    };
    if let Ok(mut guard) = AVAILABILITY.lock() {
        *guard = Some(CachedAvailability {
            checked_at: Instant::now(),
            value: value.clone(),
        });
    }
    value
}

/// 读取工作区状态（范围限定作品目录）。
///
/// @param dir - 作品目录（工作目录）。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @returns 分支、领先 / 落后与变更文件（路径相对作品目录）。
pub fn git_status(dir: &Path, managed: bool) -> Result<GitStatus, GitRunError> {
    let scope = require_repo(dir, managed)?;
    let output = ensure_success(run_git(Some(dir), &STATUS_ARGS)?)?;
    let mut status = parse_status(&output.stdout);
    scope_status(&mut status, &scope.prefix);
    Ok(status)
}

/// 读取最近 30 条提交（整个仓库的历史）。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @returns 提交记录（新到旧）。
pub fn git_log(dir: &Path, managed: bool) -> Result<Vec<GitLogEntry>, GitRunError> {
    require_repo(dir, managed)?;
    let output = run_git(
        Some(dir),
        &[
            "log",
            "-n",
            "30",
            "--date=short",
            "--format=%H%x1f%h%x1f%ad%x1f%an%x1f%s",
        ],
    )?;
    // 空仓库：`git log` 以 128 退出，按「没有历史」处理而不是错误。
    if output.code != 0 {
        if output.stderr.contains("does not have any commits")
            || output.stderr.contains("bad default revision")
        {
            return Ok(Vec::new());
        }
        return Err(command_error(output));
    }
    Ok(parse_log(&output.stdout))
}

/// 读取工作区相对 HEAD 的逐文件增删行数（范围限定作品目录）。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @returns 每个变更文件的 numstat（路径相对作品目录）。
pub fn git_diff_stat(dir: &Path, managed: bool) -> Result<Vec<GitDiffStat>, GitRunError> {
    let scope = require_repo(dir, managed)?;
    let output = run_git(Some(dir), &DIFF_HEAD_NUMSTAT_ARGS)?;
    let output = if output.code != 0 && is_unknown_revision(&output.stderr) {
        // 首次提交前没有 HEAD：退回「工作区 vs 索引」的比较。
        ensure_success(run_git(Some(dir), &DIFF_NUMSTAT_ARGS)?)?
    } else {
        ensure_success(output)?
    };
    Ok(scope_numstat(&output.stdout, &scope.prefix))
}

/// 列出本地分支（整个仓库）。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @returns 分支名与当前分支标记。
pub fn git_branches(dir: &Path, managed: bool) -> Result<Vec<GitBranch>, GitRunError> {
    require_repo(dir, managed)?;
    let output = run_git(
        Some(dir),
        &["branch", "--format=%(refname:short)%1f%(HEAD)"],
    )?;
    let output = ensure_success(output)?;
    Ok(parse_branches(&output.stdout))
}

/// 读取 `project.json` 的版本库版本、工作区版本与原始差异。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @returns HEAD 文本 / 工作区文本 / 截断后的 diff。
pub fn git_diff_project(dir: &Path, managed: bool) -> Result<GitProjectDiff, GitRunError> {
    let scope = require_repo(dir, managed)?;
    let project_spec = scope.project_spec();
    let head = match run_git(Some(dir), &["show", &format!("HEAD:{project_spec}")]) {
        Ok(output) if output.code == 0 => Some(output.stdout),
        Ok(_) => None,
        Err(GitRunError::Missing) => return Err(GitRunError::Missing),
        Err(GitRunError::Timeout { millis }) => return Err(GitRunError::Timeout { millis }),
        Err(_) => None,
    };
    let work = std::fs::read(dir.join(PROJECT_FILE))
        .ok()
        .map(|bytes| String::from_utf8_lossy(&bytes).into_owned());
    let diff = match run_git(Some(dir), &["diff", "--", PROJECT_FILE]) {
        Ok(output) if output.code == 0 => output.stdout,
        Ok(output) if output.code == 1 => output.stdout,
        Ok(_) => String::new(),
        Err(GitRunError::Missing) => return Err(GitRunError::Missing),
        Err(GitRunError::Timeout { millis }) => return Err(GitRunError::Timeout { millis }),
        Err(_) => String::new(),
    };
    let (diff, truncated) = truncate_utf8(diff, DIFF_LIMIT_BYTES);
    Ok(GitProjectDiff {
        head,
        work,
        diff,
        truncated,
    })
}

/// 暂存作品目录内的全部更改并提交。
///
/// `git add -A -- .` 只暂存作品目录内的改动；`git commit -m <说明> -- .` 再
/// 用同一 pathspec 限定提交，忽略索引里作品目录之外的条目（用户在上级仓库
/// 事先 `git add` 的无关文件不会被顺手提交）。`git add` 失败按错误返回；
/// `git commit` 以非零退出（如没有可提交内容）时原样返回，由 UI 展示 stderr，
/// 不重试。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @param message - 提交说明（调用方已校验非空）。
/// @returns commit 的原始结果。
pub fn git_add_commit(dir: &Path, managed: bool, message: &str) -> Result<GitOutput, GitRunError> {
    require_repo(dir, managed)?;
    ensure_success(run_git(Some(dir), &ADD_ALL_ARGS)?)?;
    let mut args = Vec::with_capacity(COMMIT_ARGS_PREFIX.len() + 1 + COMMIT_PATHSPEC_ARGS.len());
    args.extend_from_slice(&COMMIT_ARGS_PREFIX);
    args.push(message);
    args.extend_from_slice(&COMMIT_PATHSPEC_ARGS);
    run_git(Some(dir), &args)
}

/// 切换分支（优先 `switch`，旧版 Git 回退 `checkout`）。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @param branch - 已通过白名单校验的分支名。
/// @returns 切换命令的原始结果。
pub fn git_checkout(dir: &Path, managed: bool, branch: &str) -> Result<GitOutput, GitRunError> {
    // 执行层再校验一次：即使调用方漏了，危险分支名也进不了 argv。
    validate_branch_name(branch).map_err(|reason| GitRunError::BadBranch { reason })?;
    require_repo(dir, managed)?;
    let output = run_git(Some(dir), &["switch", branch])?;
    if output.code != 0 && output.stderr.contains("not a git command") {
        return run_git(Some(dir), &["checkout", branch]);
    }
    Ok(output)
}

/// 拉取（只允许快进合并；作用于整个仓库）。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @returns pull 的原始结果。
pub fn git_pull(dir: &Path, managed: bool) -> Result<GitOutput, GitRunError> {
    require_repo(dir, managed)?;
    run_git(Some(dir), &["pull", "--ff-only"])
}

/// 推送当前分支到 upstream（作用于整个仓库）。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @returns push 的原始结果。
pub fn git_push(dir: &Path, managed: bool) -> Result<GitOutput, GitRunError> {
    require_repo(dir, managed)?;
    run_git(Some(dir), &["push"])
}

/// 开始一次合并（方案 §9.2「积木级合并」的执行入口）。
///
/// 前置检查：整个仓库的工作区必须干净（任何未提交改动，含未跟踪文件 →
/// `MergeDirty`）；上一次合并必须已结束。`ref_name` 缺省取当前分支的
/// upstream（没有 → `NoUpstream`）。是否冲突以 `git ls-files -u` 非空为准，
/// 不靠 stderr 文案判断。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @param ref_name - 要合并进来的分支名；`None` = upstream。
/// @returns merge 的原始结果与冲突标记。
pub fn git_merge(
    dir: &Path,
    managed: bool,
    ref_name: Option<&str>,
) -> Result<GitMergeOutput, GitRunError> {
    let scope = require_repo(dir, managed)?;
    if merge_head_exists(&scope.root) {
        return Err(GitRunError::MergeState(
            "上一次合并还没有完成，请先裁决或放弃".to_string(),
        ));
    }
    let status = full_status(dir)?;
    if !status.entries.is_empty() {
        return Err(GitRunError::MergeDirty);
    }
    let resolved = match ref_name {
        Some(name) => {
            validate_branch_name(name).map_err(|reason| GitRunError::BadBranch { reason })?;
            name.to_string()
        }
        None => {
            let upstream = current_upstream(dir).ok_or(GitRunError::NoUpstream)?;
            // upstream 全名同样过白名单：进 argv 的引用名一律先校验。
            validate_branch_name(&upstream).map_err(|reason| GitRunError::BadBranch { reason })?;
            upstream
        }
    };
    let result = run_git(Some(dir), &["merge", "--no-edit", &resolved])?;
    let conflicted = !list_unmerged(dir)?.is_empty();
    Ok(GitMergeOutput {
        result,
        conflicted,
        ref_name: resolved,
    })
}

/// 读取合并中状态、冲突路径清单与 `project.json` 的三个阶段文本。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @returns 是否合并中（`.git/MERGE_HEAD`，兼容 `gitdir:` 文件形态）、
///   冲突清单（UU / AA / DU / UD / AU / UA，路径相对作品目录）与三阶段
///   文本（缺失阶段为 null）。
pub fn git_conflict_stages(dir: &Path, managed: bool) -> Result<GitConflictStages, GitRunError> {
    let scope = require_repo(dir, managed)?;
    let conflicts = scope_conflicts(list_unmerged(dir)?, &scope.prefix);
    let merging = merge_head_exists(&scope.root);
    let base = show_stage(dir, &scope.project_spec(), STAGE_BASE);
    let ours = show_stage(dir, &scope.project_spec(), STAGE_OURS);
    let theirs = show_stage(dir, &scope.project_spec(), STAGE_THEIRS);
    Ok(GitConflictStages {
        merging,
        conflicts,
        base,
        ours,
        theirs,
    })
}

/// 按孩子的裁决完成合并：三阶段 → 积木级三方合并 → 裁决 → 结构校验 → 落盘提交。
///
/// 顺序与边界：作品目录之外还有冲突时**一律不提交**（`MergeManual`，路径
/// 相对仓库根），由用户在 Git 工具里解决；结构校验不通过时**不写任何文件**；
/// `tesslo.json` 冲突固定取我的；作品文件以外的（作品目录内）冲突不动，
/// 返回 `manual_paths`（本次不提交，路径相对作品目录）。`project.json` 一侧
/// 被删除时保留文件（采用仍存在的一边），不提供会让「作品被删」的选项；
/// 两侧都删则要求放弃合并。`git add -A -- .` 只暂存作品目录内的裁决结果。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @param choices - 角色名 → 裁决（每个冲突角色都必须有裁决）。
/// @param message - 合并提交说明（非空）。
/// @returns 提交结果；`manual_paths` 非空时 `result` 为 null。
pub fn git_merge_resolve(
    dir: &Path,
    managed: bool,
    choices: &BTreeMap<String, TargetChoice>,
    message: &str,
) -> Result<GitMergeResolveOutput, GitRunError> {
    let scope = require_repo(dir, managed)?;
    if !merge_head_exists(&scope.root) {
        return Err(GitRunError::MergeState("当前没有进行中的合并".to_string()));
    }
    if message.trim().is_empty() {
        return Err(GitRunError::MergeState("合并提交说明不能为空".to_string()));
    }
    let project_spec = scope.project_spec();
    let meta_spec = scope.meta_spec();
    let conflicts = list_unmerged(dir)?;
    // 作品目录之外的冲突一律交给用户：不替用户裁决、不提交其它文件。
    let outside: Vec<String> = conflicts
        .iter()
        .filter(|path| workdir_relative_path(&scope.prefix, &path.path).is_none())
        .map(|path| path.path.clone())
        .collect();
    if !outside.is_empty() {
        return Err(GitRunError::MergeManual { paths: outside });
    }
    let base_text = show_stage(dir, &project_spec, STAGE_BASE);
    let ours_text = show_stage(dir, &project_spec, STAGE_OURS);
    let theirs_text = show_stage(dir, &project_spec, STAGE_THEIRS);
    let final_project = match (ours_text, theirs_text) {
        (Some(ours_text), Some(theirs_text)) => {
            let ours = parse_stage(&ours_text)?;
            let theirs = parse_stage(&theirs_text)?;
            // 基线解析失败按「没有共同祖先」处理（双方各自新增的宽容口径）。
            let base = base_text
                .as_deref()
                .and_then(|text| crate::host::store::parse_project_json(text).ok());
            let merge =
                crate::host::git_merge::merge_projects(base.as_ref(), Some(&ours), Some(&theirs))
                    .map_err(GitRunError::MergeState)?;
            crate::host::git_merge::apply_choices(&merge, choices)
                .map_err(GitRunError::MergeState)?
        }
        // 我这边删了文件：保留文件 = 采用对方的内容（不提供「作品被删」的选项）。
        (None, Some(theirs_text)) => parse_stage(&theirs_text)?,
        // 对方删了文件：保留文件 = 采用我的内容。
        (Some(ours_text), None) => parse_stage(&ours_text)?,
        // 两侧都删：没有可保留的内容，只能放弃合并。
        (None, None) => {
            return Err(GitRunError::MergeState(
                "project.json 在两边都被删除，没有可保留的内容，请放弃合并".to_string(),
            ));
        }
    };
    // 先结构校验再落盘：不通过时一个文件都不写。
    let errors = crate::host::git_merge_validate::validate_project(&final_project);
    if !errors.is_empty() {
        return Err(GitRunError::MergeInvalid { errors });
    }
    let serialized = serde_json::to_string_pretty(&final_project).map_err(|error| {
        GitRunError::Io(io::Error::new(
            io::ErrorKind::InvalidData,
            format!("合并结果序列化失败：{error}"),
        ))
    })?;
    // 缩进口径与前端 serializeProjectJson 一致：两空格缩进 + 末尾换行。
    let text = format!("{serialized}\n");
    crate::host::store::write_bytes_atomic(&dir.join(PROJECT_FILE), text.as_bytes()).map_err(
        |error| GitRunError::MergeState(format!("合并结果写入 project.json 失败：{error}")),
    )?;

    let conflicts = list_unmerged(dir)?;
    // tesslo.json 冲突固定取我的（元数据以本机为准）；pathspec 相对当前目录。
    if conflicts.iter().any(|path| path.path == meta_spec) {
        let output = run_git(Some(dir), &["checkout", "--ours", "--", META_FILE])?;
        ensure_success(output)?;
    }
    let manual_paths: Vec<String> = conflicts
        .iter()
        .filter_map(|path| {
            let relative = workdir_relative_path(&scope.prefix, &path.path)?;
            (relative != PROJECT_FILE && relative != META_FILE).then_some(relative)
        })
        .collect();
    if !manual_paths.is_empty() {
        // 其它的冲突不动：等用户在 Git 工具里解决后再提交。
        return Ok(GitMergeResolveOutput {
            result: None,
            manual_paths,
        });
    }
    ensure_success(run_git(Some(dir), &ADD_ALL_ARGS)?)?;
    // 合并提交与普通提交不同：合并状态下 Git 不允许 partial commit，且合并
    // 开始前已做整仓干净检查（作品目录外的改动必须先提交），所以这里保持
    // `git commit` 不带 pathspec——不要为「统一口径」加上 `-- .`。
    let commit = run_git(Some(dir), &["commit", "-m", message])?;
    Ok(GitMergeResolveOutput {
        result: Some(commit),
        manual_paths: Vec::new(),
    })
}

/// 放弃当前合并（`git merge --abort`），回到合并前的状态。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @returns abort 的原始结果。
pub fn git_merge_abort(dir: &Path, managed: bool) -> Result<GitOutput, GitRunError> {
    let scope = require_repo(dir, managed)?;
    if !merge_head_exists(&scope.root) {
        return Err(GitRunError::MergeState("当前没有进行中的合并".to_string()));
    }
    run_git(Some(dir), &["merge", "--abort"])
}

/// 判断是否处于合并中（`<仓库根>/.git/MERGE_HEAD`；兼容 `gitdir:` 文件形态）。
///
/// @param repo_root - 仓库根目录（本地仓库即作品目录；「由 Git 管理」时为
///   向上查找到的仓库根）。
/// @returns 合并中时为 true。
fn merge_head_exists(repo_root: &Path) -> bool {
    crate::host::git::gitdir_path(repo_root)
        .map(|gitdir| gitdir.join("MERGE_HEAD").exists())
        .unwrap_or(false)
}

/// 读取当前分支的 upstream 全名（`git rev-parse @{u}`）。
///
/// @param dir - 作品目录。
/// @returns upstream 名（如 `origin/main`）；没有设置或读取失败时为 `None`。
fn current_upstream(dir: &Path) -> Option<String> {
    let output = run_git(
        Some(dir),
        &["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .ok()?;
    if output.code != 0 {
        return None;
    }
    let name = output.stdout.trim();
    if name.is_empty() {
        None
    } else {
        Some(name.to_string())
    }
}

/// 读取 `project.json` 的指定阶段文本（`:N:<仓库内路径>`）。
///
/// @param dir - 作品目录。
/// @param project_spec - `project.json` 相对仓库根的路径。
/// @param stage - 阶段号（1 祖先 / 2 我的 / 3 对方的）。
/// @returns 阶段文本；该阶段不存在（未冲突 / 单侧删除）或读取失败时为 `None`。
fn show_stage(dir: &Path, project_spec: &str, stage: usize) -> Option<String> {
    let spec = format!(":{stage}:{project_spec}");
    let output = run_git(Some(dir), &["show", &spec]).ok()?;
    (output.code == 0).then_some(output.stdout)
}

/// 列出未解决冲突的路径（`git ls-files -u -z`，按阶段组合分类）。
///
/// @param dir - 作品目录。
/// @returns 冲突路径清单。
fn list_unmerged(dir: &Path) -> Result<Vec<GitConflictPath>, GitRunError> {
    let output = ensure_success(run_git(Some(dir), &["ls-files", "-u", "-z"])?)?;
    Ok(parse_unmerged(&output.stdout))
}

/// 解析一个阶段的工程 JSON（冲突标记不该出现在阶段文本里，出现时同样拒绝）。
///
/// @param text - 阶段文本。
/// @returns 工程 JSON。
fn parse_stage(text: &str) -> Result<Value, GitRunError> {
    crate::host::store::parse_project_json(text).map_err(|error| GitRunError::MergeInvalid {
        errors: vec![error.to_string()],
    })
}

/// 执行一条 Git 命令（默认超时）。
///
/// @param dir - 工作目录；`None` 用当前进程目录（仅 `--version` 探活用）。
/// @param args - 参数数组（直传，不经过 shell）。
/// @returns 原始输出；启动失败 / 超时返回错误。
pub fn run_git(dir: Option<&Path>, args: &[&str]) -> Result<GitOutput, GitRunError> {
    // 所有 Git 调用（含 --version 探活）统一走安全配置：禁用仓库钩子与自动维护。
    let safety = git_safety_args();
    let mut full: Vec<&str> = Vec::with_capacity(safety.len() + args.len());
    for value in &safety {
        full.push(value.as_str());
    }
    full.extend_from_slice(args);
    run_program("git", dir, &full, Duration::from_millis(GIT_TIMEOUT_MS))
}

/// 执行任意子进程（测试用 `sleep` 模拟超时；生产只经 `run_git` 调 git）。
///
/// @param program - 可执行文件名。
/// @param dir - 工作目录。
/// @param args - 参数数组。
/// @param timeout - 超时时间。
/// @returns 原始输出。
pub(crate) fn run_program(
    program: &str,
    dir: Option<&Path>,
    args: &[&str],
    timeout: Duration,
) -> Result<GitOutput, GitRunError> {
    let mut command = Command::new(program);
    if let Some(dir) = dir {
        command.current_dir(dir);
    }
    command.args(args);
    apply_base_env(&mut command);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // 独立进程组：超时可整组清理 git 派生的 ssh / remote-helper，避免孤儿
    // 继续占住 stdout/stderr 管道导致读线程挂死。
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Err(GitRunError::Missing),
        Err(error) => return Err(GitRunError::Io(error)),
    };
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| GitRunError::Io(io::Error::other("stdout 管道不可用")))?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| GitRunError::Io(io::Error::other("stderr 管道不可用")))?;
    // 读线程经通道回传数据：join 没有超时能力，改为带截止时间的接收，
    // 孙进程占住管道时不再无限等待（见 collect_pipe_outputs）。
    let (sender, receiver) = mpsc::channel::<(usize, Vec<u8>)>();
    let stdout_sender = sender.clone();
    let stdout_reader = thread::spawn(move || {
        let data = read_all(stdout);
        let _ = stdout_sender.send((0, data));
    });
    let stderr_reader = thread::spawn(move || {
        let data = read_all(stderr);
        let _ = sender.send((1, data));
    });
    let pid = child.id();
    let deadline = Instant::now() + timeout;
    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) => {}
            Err(error) => {
                // 尽力回收整棵进程树，原始错误优先返回。
                kill_process_tree(child.id());
                let _ = child.wait();
                return Err(GitRunError::Io(error));
            }
        }
        if Instant::now() >= deadline {
            timed_out = true;
            break None;
        }
        thread::sleep(Duration::from_millis(WAIT_POLL_MS));
    };
    if timed_out {
        kill_process_tree(pid);
    }
    // 先回收父进程再看管道 EOF：读线程结束依赖所有写端关闭。
    let _ = child.wait();
    let (stdout_bytes, stderr_bytes) = collect_pipe_outputs(&receiver, pid);
    // 读线程此时要么已结束，要么已在整组清理后按兜底窗口收尾；不 join 也
    // 不会泄漏数据，但为保持线程纪律仍尽力回收。
    let _ = stdout_reader.join();
    let _ = stderr_reader.join();
    if timed_out {
        return Err(GitRunError::Timeout {
            millis: timeout.as_millis() as u64,
        });
    }
    Ok(GitOutput {
        code: status.map(|value| value.code().unwrap_or(-1)).unwrap_or(-1),
        stdout: String::from_utf8_lossy(&stdout_bytes).into_owned(),
        stderr: String::from_utf8_lossy(&stderr_bytes).into_owned(),
    })
}

/// 收集两个读管道的输出（通道回传）。
///
/// 子进程正常退出后读线程通常立即 EOF；若孙进程仍占住管道，最多等
/// `PIPE_DRAIN_DEADLINE` 就整组清理，随后再给 `PIPE_DRAIN_AFTER_KILL` 的
/// 短收尾窗口收已就绪的数据，保证调用不再无限阻塞。
///
/// @param receiver - 读线程的数据通道。
/// @param pid - 子进程 PID（同时是进程组组长）。
/// @returns `(stdout 字节, stderr 字节)`。
fn collect_pipe_outputs(
    receiver: &mpsc::Receiver<(usize, Vec<u8>)>,
    pid: u32,
) -> (Vec<u8>, Vec<u8>) {
    let mut slots: [Option<Vec<u8>>; 2] = [None, None];
    let mut phase_deadline = Instant::now() + PIPE_DRAIN_DEADLINE;
    let mut cleaned = false;
    while slots.iter().any(Option::is_none) {
        let remaining = phase_deadline.saturating_duration_since(Instant::now());
        let received = if remaining.is_zero() {
            Err(RecvTimeoutError::Timeout)
        } else {
            receiver.recv_timeout(remaining)
        };
        match received {
            Ok((slot, data)) => slots[slot] = Some(data),
            Err(RecvTimeoutError::Disconnected) => break,
            Err(RecvTimeoutError::Timeout) => {
                if cleaned {
                    break;
                }
                // 兜底窗口耗尽：孙进程还占着管道，整组清理后换短窗口收尾。
                kill_process_tree(pid);
                cleaned = true;
                phase_deadline = Instant::now() + PIPE_DRAIN_AFTER_KILL;
            }
        }
    }
    (
        slots[0].clone().unwrap_or_default(),
        slots[1].clone().unwrap_or_default(),
    )
}

/// 清理整棵进程树：Unix 杀负 PID 的进程组，Windows 用 `taskkill /T`。
///
/// @param pid - 子进程 PID（同时是独立进程组的组长）。
fn kill_process_tree(pid: u32) {
    #[cfg(unix)]
    {
        // 负号 = 整个进程组；kill 失败（进程已退出）按清理成功处理。
        let _ = Command::new("kill")
            .args(["-KILL", &format!("-{pid}")])
            .status();
    }
    #[cfg(windows)]
    {
        let _ = Command::new("taskkill")
            .args(["/F", "/T", "/PID", &pid.to_string()])
            .status();
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = pid;
    }
}

/// 判断 stderr 是否表示「HEAD 不存在」（首次提交前的空仓库）。
///
/// @param stderr - 命令标准错误。
/// @returns 命中时为 true。
fn is_unknown_revision(stderr: &str) -> bool {
    stderr.contains("unknown revision")
        || stderr.contains("bad revision")
        || stderr.contains("ambiguous argument")
}

/// 只读命令必须以 0 退出；否则转成 `GitRunError::Command`。
///
/// @param output - 命令结果。
/// @returns 原结果或错误。
fn ensure_success(output: GitOutput) -> Result<GitOutput, GitRunError> {
    if output.code == 0 {
        Ok(output)
    } else {
        Err(command_error(output))
    }
}

/// 把非零结果转成错误（stderr 截断，避免错误文本过长）。
///
/// @param output - 命令结果。
/// @returns 命令错误。
fn command_error(output: GitOutput) -> GitRunError {
    GitRunError::Command {
        code: output.code,
        stderr: truncate_chars(output.stderr.trim(), STDERR_LIMIT_CHARS),
    }
}

/// Git 命令的作品范围：仓库根与作品目录相对仓库根的路径前缀。
struct RepoScope {
    /// 仓库根目录（本地仓库即作品目录；「由 Git 管理」时为向上找到的根）。
    root: PathBuf,
    /// 作品目录相对仓库根的路径（`/` 分隔；空串 = 作品目录即仓库根）。
    prefix: String,
}

impl RepoScope {
    /// `project.json` 相对仓库根的路径（`git show HEAD:<路径>` 与三阶段用）。
    fn project_spec(&self) -> String {
        self.spec_of(PROJECT_FILE)
    }

    /// `tesslo.json` 相对仓库根的路径。
    fn meta_spec(&self) -> String {
        self.spec_of(META_FILE)
    }

    /// 拼接仓库内路径。
    ///
    /// @param name - 作品目录内的文件名。
    /// @returns 仓库根相对路径。
    fn spec_of(&self, name: &str) -> String {
        if self.prefix.is_empty() {
            name.to_string()
        } else {
            format!("{}/{}", self.prefix, name)
        }
    }
}

/// 作品目录必须是仓库：目录内有 `.git`，或者用户标记「由 Git 管理」后
/// 能在授权范围内向上找到仓库根。
///
/// @param dir - 作品目录。
/// @param managed - 是否允许按「由 Git 管理」标记向上查找仓库。
/// @returns 仓库范围；不满足时为 `Err(GitRunError::NotRepo)`。
fn require_repo(dir: &Path, managed: bool) -> Result<RepoScope, GitRunError> {
    if crate::host::git::read_git_info(dir).is_some() {
        return Ok(RepoScope {
            root: dir.to_path_buf(),
            prefix: String::new(),
        });
    }
    if managed && let Some(repo) = crate::host::git::find_repo_root_upwards(dir) {
        return Ok(RepoScope {
            root: repo.root,
            prefix: repo.relative,
        });
    }
    Err(GitRunError::NotRepo)
}

/// 读取整仓工作区状态（合并前置的脏检查用；不加 pathspec）。
///
/// @param dir - 作品目录（工作目录）。
/// @returns 状态（路径相对仓库根）。
fn full_status(dir: &Path) -> Result<GitStatus, GitRunError> {
    let output = ensure_success(run_git(Some(dir), &DIRTY_STATUS_ARGS)?)?;
    Ok(parse_status(&output.stdout))
}

/// 解析 numstat 并把路径换算到作品目录范围（范围外条目丢弃）。
///
/// @param raw - `git diff --numstat -z` 输出。
/// @param prefix - 作品目录相对仓库根的路径。
/// @returns 作品目录内的逐文件增删行数。
fn scope_numstat(raw: &str, prefix: &str) -> Vec<GitDiffStat> {
    let prefix = prefix.trim_matches('/');
    parse_numstat(raw)
        .into_iter()
        .filter_map(|mut stat| {
            stat.path = workdir_relative_path(prefix, &stat.path)?;
            Some(stat)
        })
        .collect()
}

/// 把未解决冲突的路径换算到作品目录范围（范围外条目丢弃）。
///
/// @param conflicts - 仓库根相对路径的冲突清单。
/// @param prefix - 作品目录相对仓库根的路径。
/// @returns 作品目录内的冲突清单。
fn scope_conflicts(conflicts: Vec<GitConflictPath>, prefix: &str) -> Vec<GitConflictPath> {
    let prefix = prefix.trim_matches('/');
    conflicts
        .into_iter()
        .filter_map(|mut conflict| {
            conflict.path = workdir_relative_path(prefix, &conflict.path)?;
            Some(conflict)
        })
        .collect()
}

/// 读取完整管道内容（忽略读取错误，保留已读部分）。
///
/// @param mut pipe - 管道。
/// @returns 字节。
fn read_all(mut pipe: impl Read) -> Vec<u8> {
    let mut buffer = Vec::new();
    let _ = pipe.read_to_end(&mut buffer);
    buffer
}

/// 组装 Git 安全 `-c` 参数：禁用仓库钩子 / fsmonitor / askpass / 自动维护。
///
/// @returns `-c key=value` 形式的参数列表（插在 git 子命令之前）。
fn git_safety_args() -> Vec<String> {
    let hooks = no_hooks_dir();
    let mut args = vec![
        "-c".to_string(),
        format!("core.hooksPath={}", hooks.display()),
    ];
    for (key, value) in SAFE_CONFIGS {
        args.push("-c".to_string());
        args.push(format!("{key}={value}"));
    }
    args
}

/// 进程级惰性创建禁用钩子的空目录（系统临时目录、Unix 权限 0700）。
///
/// 安全边界：只接受本进程亲手创建的目录——`create_dir` 在目录已存在时失败
/// 并换名重试（共享 `/tmp` 上被人预置的同名目录绝不复用）；创建成功后校验
/// 属主是当前用户。全部重试失败时返回一个必然不存在的路径（Git 对缺失的
/// `hooksPath` 不执行任何钩子，是安全兜底）。
///
/// @returns 空目录路径。
fn no_hooks_dir() -> PathBuf {
    static HOOKS_DIR: OnceLock<PathBuf> = OnceLock::new();
    HOOKS_DIR
        .get_or_init(|| {
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map(|duration| duration.as_nanos())
                .unwrap_or(0);
            for attempt in 0..NO_HOOKS_CREATE_RETRIES {
                let name = if attempt == 0 {
                    format!("{NO_HOOKS_PREFIX}-{}-{nanos}", std::process::id())
                } else {
                    format!("{NO_HOOKS_PREFIX}-{}-{nanos}-{attempt}", std::process::id())
                };
                let dir = env::temp_dir().join(name);
                if fs::create_dir(&dir).is_err() {
                    // 已存在（不是本进程刚建的）或创建失败：换名重试。
                    continue;
                }
                if !hooks_dir_owned_by_self(&dir) {
                    continue;
                }
                return dir;
            }
            env::temp_dir().join(format!(
                "{NO_HOOKS_PREFIX}-{}-{nanos}-unavailable",
                std::process::id()
            ))
        })
        .clone()
}

/// 校验刚创建的钩子目录属主是当前用户（Unix）。
///
/// @param dir - 刚创建的目录。
/// @returns 属主是当前用户且权限收敛到 0700 时为 true。
#[cfg(unix)]
fn hooks_dir_owned_by_self(dir: &Path) -> bool {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};
    let _ = fs::set_permissions(dir, fs::Permissions::from_mode(0o700));
    // 属主比对：与本进程刚创建的探测文件比 uid（两者都出自当前用户）。
    let probe = dir.join("owner-probe");
    let owned = match fs::write(&probe, b"0") {
        Ok(()) => match (fs::metadata(&probe), fs::metadata(dir)) {
            (Ok(probe_meta), Ok(dir_meta)) => probe_meta.uid() == dir_meta.uid(),
            _ => false,
        },
        Err(_) => false,
    };
    let _ = fs::remove_file(&probe);
    owned
}

/// 校验刚创建的钩子目录可用（非 Unix：`create_dir` 竞争取胜即本进程创建）。
///
/// @param dir - 刚创建的目录。
/// @returns 目录存在即为 true。
#[cfg(not(unix))]
fn hooks_dir_owned_by_self(dir: &Path) -> bool {
    dir.is_dir()
}

/// 设置最小基线环境：PATH、系统变量（含 SSH agent 位置）与只读 `GIT_*`。
///
/// 环境来源抽成参数，单测可直接注入，不依赖宿主进程的真实环境。
///
/// @param command - 待配置的子进程。
fn apply_base_env(command: &mut Command) {
    let source: Vec<(String, String)> = env::vars().collect();
    command.env_clear();
    for (key, value) in environment_pairs(&source) {
        command.env(key, value);
    }
}

/// 由环境来源构建最小基线环境（纯函数，便于单测）。
///
/// @param source - 环境变量来源（键值对）。
/// @returns 最终要注入子进程的键值对；固定项在后，覆盖来源里的同名项。
fn environment_pairs(source: &[(String, String)]) -> Vec<(String, String)> {
    let mut output = Vec::new();
    output.push(("PATH".to_string(), base_path_from(source)));
    for key in INHERITED_ENV {
        if let Some((_, value)) = source.iter().find(|(name, _)| name == key) {
            output.push((key.to_string(), value.clone()));
        }
    }
    for (key, value) in source {
        if !key.starts_with("GIT_") {
            continue;
        }
        let upper = key.to_ascii_uppercase();
        if SENSITIVE_ENV_MARKERS
            .iter()
            .any(|marker| upper.contains(marker))
        {
            continue;
        }
        if CONFIG_ENV_PREFIXES
            .iter()
            .any(|prefix| upper.starts_with(prefix))
        {
            continue;
        }
        output.push((key.clone(), value.clone()));
    }
    // 禁止凭据交互（无 tty 时也不会挂起）、分页与编辑器；status 不写索引锁。
    for (key, value) in [
        ("GIT_TERMINAL_PROMPT", "0"),
        ("GIT_PAGER", "cat"),
        ("GIT_EDITOR", "true"),
        ("GIT_OPTIONAL_LOCKS", "0"),
    ] {
        output.push((key.to_string(), value.to_string()));
    }
    output
}

/// 组装 PATH：常见 Git 目录在前，再追加来源里的 PATH。
///
/// @param source - 环境变量来源。
/// @returns PATH 文本。
fn base_path_from(source: &[(String, String)]) -> String {
    let separator = if cfg!(windows) { ";" } else { ":" };
    let mut parts: Vec<String> = BASE_PATH_DIRS.iter().map(|dir| dir.to_string()).collect();
    if let Some((_, existing)) = source.iter().find(|(name, _)| name == "PATH")
        && !existing.is_empty()
    {
        parts.push(existing.clone());
    }
    parts.join(separator)
}

/// 按字符数截断文本，超出时追加省略号。
///
/// @param text - 原文本。
/// @param max_chars - 最大字符数。
/// @returns 截断后的文本。
fn truncate_chars(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_string();
    }
    let mut output: String = text.chars().take(max_chars).collect();
    output.push('…');
    output
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicU64, Ordering};

    /// 每个测试一个独立临时目录。
    fn temp_dir(tag: &str) -> std::path::PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "tesslo-git-ops-{tag}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试临时目录失败");
        dir
    }

    #[cfg(unix)]
    #[test]
    fn timeout_terminates_child_and_reports_timeout() {
        let started = Instant::now();
        let error = run_program("sleep", None, &["5"], Duration::from_millis(120))
            .expect_err("sleep 5 应在超时后终止");
        assert!(matches!(error, GitRunError::Timeout { .. }), "{error:?}");
        assert!(
            started.elapsed() < Duration::from_secs(3),
            "超时返回过慢：{:?}",
            started.elapsed()
        );
    }

    #[cfg(unix)]
    #[test]
    fn timeout_kills_the_whole_process_tree() {
        let dir = temp_dir("tree");
        let pidfile = dir.join("child.pid");
        // sh 保留父进程并派生 sleep；超时后整组应被清理。
        let script = format!("echo $$ > '{}'; sleep 30", pidfile.display());
        let started = Instant::now();
        let error = run_program("sh", None, &["-c", &script], Duration::from_millis(200))
            .expect_err("sleep 30 应在超时后终止");
        assert!(matches!(error, GitRunError::Timeout { .. }), "{error:?}");
        let pid_text = fs::read_to_string(&pidfile).expect("应写入子进程 PID");
        let pid = pid_text.trim().parse::<u32>().expect("PID 应为数字");
        // 父进程已被 wait 回收；kill -0 仍成功说明进程（或僵尸）还在。
        let alive = Command::new("kill")
            .args(["-0", &pid.to_string()])
            .stderr(Stdio::null())
            .status()
            .map(|status| status.success())
            .unwrap_or(false);
        assert!(!alive, "超时后子进程 {pid} 仍存活");
        assert!(
            started.elapsed() < Duration::from_secs(5),
            "进程树清理过慢：{:?}",
            started.elapsed()
        );
    }

    #[test]
    fn inherits_ssh_agent_and_filters_credentials() {
        let source: Vec<(String, String)> = [
            ("HOME", "/home/u"),
            ("PATH", "/custom/bin"),
            ("SSH_AUTH_SOCK", "/tmp/agent.sock"),
            ("SSH_AGENT_PID", "123"),
            ("XDG_RUNTIME_DIR", "/run/user/1000"),
            ("GIT_ASKPASS", "/tmp/evil-askpass"),
            ("GIT_TOKEN", "secret"),
            ("GIT_CONFIG_GLOBAL", "/tmp/evil-config"),
            ("GIT_SSH_COMMAND", "ssh -i /tmp/key"),
            ("UNRELATED", "x"),
        ]
        .iter()
        .map(|(key, value)| (key.to_string(), value.to_string()))
        .collect();
        let env = environment_pairs(&source);
        let get = |key: &str| {
            env.iter()
                .find(|(name, _)| name == key)
                .map(|(_, value)| value.as_str())
        };
        // agent 的 socket / 进程号 / 运行时目录必须透传。
        assert_eq!(get("SSH_AUTH_SOCK"), Some("/tmp/agent.sock"));
        assert_eq!(get("SSH_AGENT_PID"), Some("123"));
        assert_eq!(get("XDG_RUNTIME_DIR"), Some("/run/user/1000"));
        // 凭据类与替代配置仍被过滤；非白名单变量不继承。
        assert_eq!(get("GIT_ASKPASS"), None);
        assert_eq!(get("GIT_TOKEN"), None);
        assert_eq!(get("GIT_CONFIG_GLOBAL"), None);
        assert_eq!(get("UNRELATED"), None);
        // 非凭据的 GIT_ 只读项与固定项保留。
        assert_eq!(get("GIT_SSH_COMMAND"), Some("ssh -i /tmp/key"));
        assert_eq!(get("GIT_TERMINAL_PROMPT"), Some("0"));
        assert!(get("PATH").unwrap_or_default().contains("/custom/bin"));
    }

    #[test]
    fn checkout_rejects_bad_branch_at_execution_layer() {
        let dir = temp_dir("bad-branch");
        let error = git_checkout(&dir, false, "feat/../escape").expect_err("危险分支名应被拒绝");
        assert!(matches!(error, GitRunError::BadBranch { .. }), "{error:?}");
    }

    #[test]
    fn rejects_non_repository() {
        let dir = temp_dir("no-repo");
        let error = git_status(&dir, false).expect_err("非仓库应报 NotRepo");
        assert!(matches!(error, GitRunError::NotRepo));
    }

    #[test]
    fn require_repo_accepts_local_managed_and_rejects_stale_mark() {
        let dir = temp_dir("require-repo");
        let project = dir.join("repo/作品A");
        fs::create_dir_all(&project).expect("创建作品目录失败");

        // 一态：作品目录自身有 .git。
        fs::create_dir_all(project.join(".git")).expect("创建 .git 失败");
        let scope = require_repo(&project, false).expect("目录内有 .git 应放行");
        assert_eq!(scope.prefix, "");

        // 二态：目录内没有 .git，但 managed=true 且向上能找到仓库。
        let standalone = dir.join("loose/作品B");
        fs::create_dir_all(&standalone).expect("创建独立作品目录失败");
        fs::create_dir_all(dir.join("loose/.git")).expect("创建上级 .git 失败");
        let scope = require_repo(&standalone, true).expect("标记 + 上级仓库应放行");
        assert_eq!(scope.prefix, "作品B");
        assert_eq!(scope.project_spec(), "作品B/project.json");

        // 三态：未标记或标记过期（向上找不到）都拒绝。
        assert!(matches!(
            require_repo(&standalone, false),
            Err(GitRunError::NotRepo)
        ));
        let stale = dir.join("stale/作品C");
        fs::create_dir_all(&stale).expect("创建标记过期目录失败");
        assert!(matches!(
            require_repo(&stale, true),
            Err(GitRunError::NotRepo)
        ));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn git_commands_restrict_paths_to_workdir() {
        // status / diff / add 必须带 `-- .`；合并的脏检查是整仓范围。
        for args in [
            &STATUS_ARGS[..],
            &DIFF_HEAD_NUMSTAT_ARGS[..],
            &DIFF_NUMSTAT_ARGS[..],
        ] {
            assert_eq!(
                args[args.len() - 2..],
                ["--", "."],
                "缺少受限 pathspec：{args:?}"
            );
        }
        assert_eq!(&ADD_ALL_ARGS[ADD_ALL_ARGS.len() - 2..], ["--", "."]);
        // 普通提交的固定参数：`commit -m <说明> -- .`，不能只靠 add 限定。
        assert_eq!(COMMIT_ARGS_PREFIX, ["commit", "-m"]);
        assert_eq!(COMMIT_PATHSPEC_ARGS, ["--", "."]);
        assert!(!DIRTY_STATUS_ARGS.contains(&"--"));
    }

    #[test]
    fn numstat_scoped_to_workdir_prefix() {
        // 普通、二进制、重命名（第三段为空 + 原路径 + 新路径）。
        let raw = concat!(
            "3\t1\t作品A/project.json\0",
            "-\t-\t作品A/assets/a.png\0",
            "2\t0\t其它.txt\0",
            "0\t0\t\0",
            "作品A/old.txt\0",
            "作品A/new.txt\0"
        );
        let stats = scope_numstat(raw, "作品A");
        assert_eq!(stats.len(), 3);
        assert_eq!(stats[0].path, "project.json");
        assert_eq!(stats[0].additions, Some(3));
        assert_eq!(stats[1].path, "assets/a.png");
        assert_eq!(stats[1].additions, None);
        assert_eq!(stats[2].path, "new.txt");
    }

    /// 端到端：在 /tmp 下建临时仓库，真实调用 git 验证解析结果。
    /// 手动运行：`cargo test -p tesslo-core -- --ignored git_end_to_end`。
    #[test]
    #[ignore = "需要系统 git；只在 /tmp 临时仓库里执行"]
    fn git_end_to_end_in_temp_repository() {
        let dir = temp_dir("e2e");
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .current_dir(&dir)
                .args(args)
                .output()
                .expect("执行 git 失败（需要系统 Git）");
            assert!(
                output.status.success(),
                "git {:?} 失败：{}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q"]);
        git(&["config", "user.email", "test@example.com"]);
        git(&["config", "user.name", "Test"]);
        fs::write(dir.join("a.txt"), "a").expect("写文件失败");
        fs::write(dir.join("b.txt"), "b").expect("写文件失败");
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "初始化"]);

        let status = git_status(&dir, false).expect("status 失败");
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert!(status.entries.is_empty());

        let log = git_log(&dir, false).expect("log 失败");
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].subject, "初始化");

        let branches = git_branches(&dir, false).expect("branch 失败");
        assert!(
            branches
                .iter()
                .any(|branch| branch.name == "main" && branch.current)
        );

        fs::write(dir.join("a.txt"), "changed").expect("写文件失败");
        let stats = git_diff_stat(&dir, false).expect("diff 失败");
        assert!(stats.iter().any(|stat| stat.path == "a.txt"));

        let _ = fs::remove_dir_all(&dir);
    }

    /// 端到端：「由 Git 管理」时 status / add 只作用于作品目录，仓库其它文件
    /// 不被顺手提交；log 读取整个仓库历史；取消标记后拒绝执行。
    /// 手动运行：`cargo test -p tesslo-core -- --ignored managed_mark_scopes_git_operations`。
    #[test]
    #[ignore = "需要系统 git；只在 /tmp 临时仓库里执行"]
    fn managed_mark_scopes_git_operations() {
        let repo = temp_dir("managed-e2e");
        let workdir = repo.join("作品A");
        fs::create_dir_all(&workdir).expect("创建作品目录失败");
        let git = |args: &[&str], cwd: &Path| {
            let output = std::process::Command::new("git")
                .current_dir(cwd)
                .args(args)
                .output()
                .expect("执行 git 失败（需要系统 Git）");
            assert!(
                output.status.success(),
                "git {:?} 失败：{}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q"], &repo);
        git(&["config", "user.email", "test@example.com"], &repo);
        git(&["config", "user.name", "Test"], &repo);
        fs::write(workdir.join("project.json"), "{\"targets\":[]}").expect("写作品失败");
        fs::write(workdir.join("tesslo.json"), "{}").expect("写元数据失败");
        fs::write(repo.join("其它.txt"), "v1").expect("写仓库其它文件失败");
        git(&["add", "-A"], &repo);
        git(&["commit", "-q", "-m", "初始化"], &repo);

        // 同时改动作品内文件与仓库里的无关文件。
        fs::write(workdir.join("project.json"), "{\"targets\":[1]}").expect("改作品失败");
        fs::write(repo.join("其它.txt"), "v2").expect("改仓库其它文件失败");
        // 预先在仓库里暂存一个无关新文件（用户在命令行顺手 `git add` 的常见形态）。
        fs::write(repo.join("暂存.txt"), "先暂存").expect("写暂存文件失败");
        git(&["add", "--", "暂存.txt"], &repo);

        // 未标记：拒绝。
        assert!(matches!(
            git_status(&workdir, false),
            Err(GitRunError::NotRepo)
        ));

        // 标记后：status 只显示作品内改动（路径换算为作品内相对路径）。
        let status = git_status(&workdir, true).expect("status 失败");
        assert_eq!(status.entries.len(), 1, "状态：{status:?}");
        assert_eq!(status.entries[0].path, "project.json");

        let stats = git_diff_stat(&workdir, true).expect("diff 失败");
        assert!(
            stats.iter().all(|stat| stat.path == "project.json"),
            "{stats:?}"
        );

        // 提交：只提交作品目录内的改动。
        let output = git_add_commit(&workdir, true, "作品A 更新").expect("提交应成功");
        assert_eq!(output.code, 0, "stderr：{}", output.stderr);

        // 仓库里那个无关文件仍未提交（没被顺手提交）。
        let repo_status = std::process::Command::new("git")
            .current_dir(&repo)
            // -z 关闭路径引号转义：中文路径按 UTF-8 原样输出，便于断言。
            .args(["status", "--porcelain", "-z"])
            .output()
            .expect("执行 git status 失败");
        let text = String::from_utf8_lossy(&repo_status.stdout);
        assert!(text.contains("其它.txt"), "无关文件应仍未提交：{text}");
        assert!(!text.contains("作品A/"), "作品目录改动应已提交：{text}");
        // 预先暂存的无关文件既没进提交，也保持「已暂存未提交」。
        assert!(
            text.contains("A  暂存.txt"),
            "预先暂存的无关文件不应被提交、且应保持暂存：{text}"
        );

        // 检查本次提交的文件清单：只含作品目录内的 project.json。
        let show = std::process::Command::new("git")
            .current_dir(&repo)
            .args([
                "-c",
                "core.quotePath=false",
                "show",
                "--name-only",
                "--format=",
                "HEAD",
            ])
            .output()
            .expect("执行 git show 失败");
        let committed = String::from_utf8_lossy(&show.stdout);
        assert!(
            committed.contains("作品A/project.json"),
            "作品改动应在提交里：{committed}"
        );
        assert!(
            !committed.contains("暂存.txt") && !committed.contains("其它.txt"),
            "提交不应包含作品目录外的文件：{committed}"
        );

        // log 读取整个仓库历史（取舍：作品内不显示，但能看到仓库提交）。
        let log = git_log(&workdir, true).expect("log 失败");
        assert!(log.iter().any(|entry| entry.subject == "作品A 更新"));

        // 分支与 README 阶段文本读取也按仓库根路径工作。
        let diff = git_diff_project(&workdir, true).expect("project diff 失败");
        assert!(diff.head.is_some(), "HEAD 里的 project.json 应可读");
        assert_eq!(diff.work.as_deref(), Some("{\"targets\":[1]}"));

        // 取消标记（managed=false）：再次拒绝。
        assert!(matches!(
            git_status(&workdir, false),
            Err(GitRunError::NotRepo)
        ));
        let _ = fs::remove_dir_all(&repo);
    }

    /// 端到端：仓库自带 pre-commit 钩子时，提交应成功且钩子不执行。
    /// 手动运行：`cargo test -p tesslo-core -- --ignored commit_disables_repository_hooks`。
    #[cfg(unix)]
    #[test]
    #[ignore = "需要系统 git；只在 /tmp 临时仓库里执行"]
    fn commit_disables_repository_hooks() {
        use std::os::unix::fs::PermissionsExt;

        let dir = temp_dir("hooks");
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .current_dir(&dir)
                .args(args)
                .output()
                .expect("执行 git 失败（需要系统 Git）");
            assert!(
                output.status.success(),
                "git {:?} 失败：{}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q"]);
        git(&["config", "user.email", "test@example.com"]);
        git(&["config", "user.name", "Test"]);
        fs::write(dir.join("a.txt"), "a").expect("写文件失败");
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "初始化"]);

        // 初始化提交之后放钩子：若未禁用，commit 会写哨兵文件。
        let sentinel = dir.join("hook-ran.txt");
        let hooks = dir.join(".git/hooks");
        fs::create_dir_all(&hooks).expect("创建 hooks 目录失败");
        let hook = hooks.join("pre-commit");
        fs::write(
            &hook,
            format!(
                "#!/bin/sh\necho hacked > '{}'\nexit 0\n",
                sentinel.display()
            ),
        )
        .expect("写 pre-commit 失败");
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).expect("chmod 失败");

        fs::write(dir.join("a.txt"), "changed").expect("写文件失败");
        let output = git_add_commit(&dir, false, "带钩子仓库").expect("提交应成功");
        assert_eq!(output.code, 0, "stderr：{}", output.stderr);
        assert!(!sentinel.exists(), "仓库钩子被执行了（哨兵文件存在）");

        let _ = fs::remove_dir_all(&dir);
    }

    /// 端到端：askpass 被禁用时，访问不存在的 HTTPS 远端应快速失败而不是挂到超时。
    /// 手动运行：`cargo test -p tesslo-core -- --ignored askpass_disabled_fails_fast`。
    #[test]
    #[ignore = "需要网络与系统 git；访问保留域名，数秒内失败"]
    fn askpass_disabled_fails_fast() {
        let started = Instant::now();
        let result = run_git(
            None,
            &["ls-remote", "https://tesslo.invalid/nonexistent.git"],
        );
        assert!(
            !matches!(result, Err(GitRunError::Timeout { .. })),
            "不应等到 12 秒超时：{result:?}"
        );
        assert!(
            started.elapsed() < Duration::from_secs(11),
            "失败耗时过长：{:?}",
            started.elapsed()
        );
        if let Ok(output) = result {
            assert_ne!(output.code, 0, "不存在的远端不应成功");
        }
    }

    /// 端到端：分叉 + `project.json` 冲突 → 三种裁决各跑一轮。
    /// 手动运行：`cargo test -p tesslo-core -- --ignored merge_end_to_end_three_choices`。
    #[test]
    #[ignore = "需要系统 git；只在 /tmp 临时仓库里执行"]
    fn merge_end_to_end_three_choices() {
        let cases: [(&str, TargetChoice, i64, i64, bool); 3] = [
            ("保留我的", TargetChoice::KeepOurs, 20, 20, false),
            ("用对方", TargetChoice::KeepTheirs, 30, 30, false),
            ("两份都留", TargetChoice::KeepBoth, 20, 30, true),
        ];
        for (label, choice, ours_steps, theirs_steps, extra) in cases {
            let dir = temp_dir("merge-e2e");
            let git = |args: &[&str]| {
                let output = std::process::Command::new("git")
                    .current_dir(&dir)
                    .args(args)
                    .output()
                    .expect("执行 git 失败（需要系统 Git）");
                assert!(
                    output.status.success(),
                    "git {:?} 失败：{}",
                    args,
                    String::from_utf8_lossy(&output.stderr)
                );
            };
            let project = |steps: i64| merge_project_json(steps);
            git(&["init", "-q", "-b", "main"]);
            git(&["config", "user.email", "test@example.com"]);
            git(&["config", "user.name", "Test"]);
            fs::write(dir.join(PROJECT_FILE), project(10)).expect("写基线工程");
            git(&["add", "-A"]);
            git(&["commit", "-q", "-m", "基线"]);
            // 对方分支改同一块积木（步数 30）。
            git(&["switch", "-q", "-c", "other"]);
            fs::write(dir.join(PROJECT_FILE), project(30)).expect("写对方工程");
            git(&["add", "-A"]);
            git(&["commit", "-q", "-m", "对方改步数"]);
            // 我的分支改同一块积木（步数 20）。
            git(&["switch", "-q", "main"]);
            fs::write(dir.join(PROJECT_FILE), project(20)).expect("写我的工程");
            git(&["add", "-A"]);
            git(&["commit", "-q", "-m", "我改步数"]);

            let merged = git_merge(&dir, false, Some("other")).expect("merge 应执行");
            assert_eq!(merged.result.code, 1, "分叉合并应留下冲突");
            assert!(merged.conflicted, "ls-files -u 应非空");
            let stages = git_conflict_stages(&dir, false).expect("读三阶段");
            assert!(stages.merging, "MERGE_HEAD 应存在");
            assert!(
                stages
                    .conflicts
                    .iter()
                    .any(|path| path.path == PROJECT_FILE),
                "冲突清单应含 project.json"
            );
            let base_project =
                crate::host::store::parse_project_json(stages.base.as_deref().expect("基线阶段"))
                    .expect("基线可解析");
            assert_eq!(steps_of_target(find_target(&base_project, "Cat")), 10);

            let mut choices = BTreeMap::new();
            choices.insert("Cat".to_string(), choice);
            let outcome = git_merge_resolve(&dir, false, &choices, "合并远端改动")
                .unwrap_or_else(|error| panic!("[{label}] 裁决失败：{error}"));
            assert!(outcome.manual_paths.is_empty(), "[{label}] 不应有手工冲突");
            assert_eq!(outcome.result.expect("应有提交").code, 0, "[{label}]");

            // 工作区干净、合并提交（双亲）在历史里。
            let status = git_status(&dir, false).expect("[{label}] status");
            assert!(status.entries.is_empty(), "[{label}] 工作区应干净");
            let parents = run_git(Some(&dir), &["log", "-1", "--format=%P"])
                .expect("log")
                .stdout;
            assert!(
                parents.trim().contains(' '),
                "[{label}] 应有双亲：{parents}"
            );

            // 落盘的 project.json 可解析、无冲突标记、结构合法。
            let text = fs::read_to_string(dir.join(PROJECT_FILE)).expect("读回工程");
            assert!(
                !crate::host::git::contains_conflict_markers(&text),
                "[{label}] 不应残留冲突标记"
            );
            let final_project =
                crate::host::store::parse_project_json(&text).expect("[{label}] 落盘工程应可解析");
            assert!(
                crate::host::git_merge_validate::validate_project(&final_project).is_empty(),
                "[{label}] 落盘工程应过结构校验"
            );
            let names: Vec<&str> = final_project["targets"]
                .as_array()
                .expect("targets")
                .iter()
                .filter_map(|target| target["name"].as_str())
                .collect();
            let cat = final_project["targets"]
                .as_array()
                .expect("targets")
                .iter()
                .find(|target| target["name"].as_str() == Some("Cat"))
                .expect("Cat 应保留");
            assert_eq!(steps_of_target(cat), ours_steps, "[{label}] 我的步数");
            if extra {
                let copy = final_project["targets"]
                    .as_array()
                    .expect("targets")
                    .iter()
                    .find(|target| target["name"].as_str() == Some("Cat (2)"))
                    .expect("两份都留应有 Cat (2)");
                assert_eq!(
                    steps_of_target(copy),
                    theirs_steps,
                    "[{label}] 对方副本步数"
                );
            } else {
                assert!(!names.contains(&"Cat (2)"), "[{label}] 不应有副本");
            }
            let _ = fs::remove_dir_all(&dir);
        }
    }

    /// 端到端：仓库自带 pre-merge-commit 钩子时，合并与裁决提交都不执行钩子。
    /// 手动运行：`cargo test -p tesslo-core -- --ignored merge_commit_disables_repository_hooks`。
    #[cfg(unix)]
    #[test]
    #[ignore = "需要系统 git；只在 /tmp 临时仓库里执行"]
    fn merge_commit_disables_repository_hooks() {
        use std::os::unix::fs::PermissionsExt;
        let dir = temp_dir("merge-hooks");
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .current_dir(&dir)
                .args(args)
                .output()
                .expect("执行 git 失败（需要系统 Git）");
            assert!(
                output.status.success(),
                "git {:?} 失败：{}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.email", "test@example.com"]);
        git(&["config", "user.name", "Test"]);
        fs::write(dir.join(PROJECT_FILE), merge_project_json(10)).expect("写基线工程");
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "基线"]);
        // 基线提交之后放钩子：若未禁用，merge / commit 会写哨兵文件。
        let sentinel = dir.join("hook-ran.txt");
        let hooks = dir.join(".git/hooks");
        fs::create_dir_all(&hooks).expect("创建 hooks 目录失败");
        let hook = hooks.join("pre-merge-commit");
        fs::write(
            &hook,
            format!(
                "#!/bin/sh\necho hacked > '{}'\nexit 0\n",
                sentinel.display()
            ),
        )
        .expect("写 pre-merge-commit 失败");
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).expect("chmod 失败");

        git(&["switch", "-q", "-c", "other"]);
        fs::write(dir.join(PROJECT_FILE), merge_project_json(30)).expect("写对方工程");
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "对方改步数"]);
        git(&["switch", "-q", "main"]);
        fs::write(dir.join(PROJECT_FILE), merge_project_json(20)).expect("写我的工程");
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "我改步数"]);

        let merged = git_merge(&dir, false, Some("other")).expect("merge 应执行");
        assert!(merged.conflicted);
        let mut choices = BTreeMap::new();
        choices.insert("Cat".to_string(), TargetChoice::KeepOurs);
        let outcome =
            git_merge_resolve(&dir, false, &choices, "带钩子仓库的合并").expect("裁决应成功");
        assert_eq!(outcome.result.expect("应有提交").code, 0);
        assert!(!sentinel.exists(), "仓库钩子被执行了（哨兵文件存在）");
        let _ = fs::remove_dir_all(&dir);
    }

    /// 端到端：工作区有未提交改动时，合并被拒绝（`MergeDirty`）。
    /// 手动运行：`cargo test -p tesslo-core -- --ignored merge_rejects_dirty_worktree`。
    #[test]
    #[ignore = "需要系统 git；只在 /tmp 临时仓库里执行"]
    fn merge_rejects_dirty_worktree() {
        let dir = temp_dir("merge-dirty");
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .current_dir(&dir)
                .args(args)
                .output()
                .expect("执行 git 失败（需要系统 Git）");
            assert!(
                output.status.success(),
                "git {:?} 失败：{}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.email", "test@example.com"]);
        git(&["config", "user.name", "Test"]);
        fs::write(dir.join(PROJECT_FILE), merge_project_json(10)).expect("写工程");
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "基线"]);
        fs::write(dir.join("notes.txt"), "未提交").expect("写脏文件");
        let error = git_merge(&dir, false, Some("main")).expect_err("脏工作区应拒绝");
        assert!(matches!(error, GitRunError::MergeDirty), "{error:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    /// 端到端：没有 upstream 时缺省合并对象报 `NoUpstream`。
    /// 手动运行：`cargo test -p tesslo-core -- --ignored merge_without_upstream_errors`。
    #[test]
    #[ignore = "需要系统 git；只在 /tmp 临时仓库里执行"]
    fn merge_without_upstream_errors() {
        let dir = temp_dir("merge-noupstream");
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .current_dir(&dir)
                .args(args)
                .output()
                .expect("执行 git 失败（需要系统 Git）");
            assert!(
                output.status.success(),
                "git {:?} 失败：{}",
                args,
                String::from_utf8_lossy(&output.stderr)
            );
        };
        git(&["init", "-q", "-b", "main"]);
        git(&["config", "user.email", "test@example.com"]);
        git(&["config", "user.name", "Test"]);
        fs::write(dir.join(PROJECT_FILE), merge_project_json(10)).expect("写工程");
        git(&["add", "-A"]);
        git(&["commit", "-q", "-m", "基线"]);
        let error = git_merge(&dir, false, None).expect_err("无 upstream 应报错");
        assert!(matches!(error, GitRunError::NoUpstream), "{error:?}");
        let _ = fs::remove_dir_all(&dir);
    }

    /// 构造一条带单脚本的工程 JSON（积木 b 的步数可参数化）。
    fn merge_project_json(steps: i64) -> String {
        serde_json::json!({
            "targets": [
                {
                    "isStage": true,
                    "name": "Stage",
                    "variables": {},
                    "lists": {},
                    "broadcasts": {},
                    "blocks": {},
                    "comments": {},
                    "costumes": [],
                    "sounds": [],
                    "volume": 100,
                    "layerOrder": 0
                },
                {
                    "isStage": false,
                    "name": "Cat",
                    "variables": {},
                    "lists": {},
                    "broadcasts": {},
                    "blocks": {
                        "a": {
                            "opcode": "event_whenflagclicked",
                            "next": "b",
                            "parent": null,
                            "inputs": {},
                            "fields": {},
                            "shadow": false,
                            "topLevel": true,
                            "x": 0,
                            "y": 0
                        },
                        "b": {
                            "opcode": "motion_movesteps",
                            "next": null,
                            "parent": "a",
                            "inputs": {"STEPS": [1, [4, steps.to_string()]]},
                            "fields": {},
                            "shadow": false
                        }
                    },
                    "comments": {},
                    "costumes": [],
                    "sounds": [],
                    "volume": 100,
                    "layerOrder": 1,
                    "visible": true,
                    "x": 0,
                    "y": 0,
                    "size": 100,
                    "direction": 90
                }
            ],
            "monitors": [],
            "extensions": [],
            "meta": {"semver": "3.0.0", "vm": "0.2.0", "agent": "Tesslo"}
        })
        .to_string()
    }

    /// 从工程 JSON 里取指定角色的 target。
    fn find_target<'a>(project: &'a serde_json::Value, name: &str) -> &'a serde_json::Value {
        project["targets"]
            .as_array()
            .and_then(|targets| {
                targets
                    .iter()
                    .find(|target| target["name"].as_str() == Some(name))
            })
            .unwrap_or_else(|| panic!("应有 {name}"))
    }

    /// 取角色积木 b 的步数。
    fn steps_of_target(target: &serde_json::Value) -> i64 {
        target["blocks"]["b"]["inputs"]["STEPS"][1][1]
            .as_str()
            .expect("步数文本")
            .parse()
            .expect("步数应为数字")
    }
}

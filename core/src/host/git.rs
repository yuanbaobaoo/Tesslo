//! 作品的 Git 识别与冲突标记保护（只读，不执行任何 git 命令）。
//!
//! 识别分两种来源：作品目录自身的 `.git`（默认口径），或用户显式标记
//! 「由 Git 管理」后向上查找到的仓库根。`.git` 既可能是目录，也可能是文本
//! 文件（worktree / submodule 形态，内容形如 `gitdir: /path`）。分支名读
//! `.git/HEAD`；detached HEAD 显示短 SHA 前 7 位。识别结果只决定展示与提示，
//! 不改变存储，也不读写 `.git` 配置与凭据。

use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::Serialize;

/// `.git` 文本文件里的目录指向前缀。
const GITDIR_PREFIX: &str = "gitdir:";

/// HEAD 里分支引用的前缀。
const REF_PREFIX: &str = "ref:";

/// 本地分支引用前缀（`ref: refs/heads/<branch>`）。
const HEADS_PREFIX: &str = "refs/heads/";

/// detached HEAD 展示的短 SHA 位数。
const SHORT_SHA_LEN: usize = 7;

/// Git 冲突标记：行首命中的任一文本即视为未解决的冲突。
const CONFLICT_MARKERS: [&str; 3] = ["<<<<<<<", "=======", ">>>>>>>"];

/// 作品的 Git 识别结果（序列化为 camelCase，与 UI 类型同形）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitInfo {
    /// 作品目录里检测到 `.git`（目录或文件）时为 true。
    pub is_repo: bool,
    /// 当前分支名（HEAD 指向 `refs/heads/<branch>` 时）；detached 或 HEAD 不可读时缺省。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// detached HEAD 的短 SHA（前 7 位）；ref 形态或缺省时为空。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub head: Option<String>,
    /// `.git` 是文本文件（worktree / submodule）时为 true。
    pub worktree: bool,
    /// `.git` 文件指向的 gitdir 路径（仅 worktree 形态且解析成功时）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub gitdir: Option<String>,
    /// 是否由用户显式标记「由 Git 管理」（仓库在上级目录）。
    pub managed: bool,
}

/// 向上查找到的仓库范围。
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpwardRepo {
    /// 仓库根目录（含 `.git` 的目录）。
    pub root: PathBuf,
    /// 作品目录相对仓库根的路径（`/` 分隔；作品目录等于仓库根时为空串）。
    pub relative: String,
}

/// HEAD 的解析结果（branch 与 head 至多一个非空）。
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct HeadState {
    /// 当前分支名。
    pub branch: Option<String>,
    /// detached HEAD 的短 SHA。
    pub head: Option<String>,
}

/// 识别作品目录的 Git 状态。
///
/// `.git` 不存在（或既不是目录也不是文件）时返回 `None`；存在但 HEAD 缺失 /
/// 损坏时仍返回 `is_repo: true`，分支与短 SHA 缺省——展示层据此静默降级，
/// 不把损坏仓库误报成错误。
///
/// @param project_dir - 作品目录。
/// @returns Git 识别结果；非仓库时为 `None`。
pub fn read_git_info(project_dir: &Path) -> Option<GitInfo> {
    let dot_git = project_dir.join(".git");
    let metadata = fs::symlink_metadata(&dot_git).ok()?;
    let worktree = metadata.is_file();
    let gitdir = gitdir_path(project_dir)?;
    let state = read_head(&gitdir.join("HEAD"));
    Some(GitInfo {
        is_repo: true,
        branch: state.branch,
        head: state.head,
        worktree,
        gitdir: worktree.then(|| gitdir.display().to_string()),
        managed: false,
    })
}

/// 按「由 Git 管理」标记向上查找仓库并识别。
///
/// 只在作品目录自身没有 `.git` 时使用：从作品目录逐级向上找 `.git`（目录或
/// `gitdir:` 文件），找到后按仓库根读取 HEAD。查找边界见
/// `find_repo_root_upwards`：最远到用户主目录，不越过 `$HOME`。
///
/// @param project_dir - 作品目录。
/// @returns 识别结果（`managed: true`）；向上找不到仓库时为 `None`。
pub fn read_git_info_upwards(project_dir: &Path) -> Option<GitInfo> {
    let repo = find_repo_root_upwards(project_dir)?;
    let mut info = read_git_info(&repo.root)?;
    info.managed = true;
    Some(info)
}

/// 从目录向上查找 Git 仓库根。
///
/// 从 `dir` 自身开始逐级向上，`dir` 或任一祖先含 `.git`（目录或可解析的
/// `gitdir:` 文件）即命中。边界：`dir` 在用户主目录下时最远查到主目录本身，
/// 不检查主目录的上一级（不得越过 `$HOME`）；`dir` 不在主目录下时以文件系统
/// 根为界。主目录取 `HOME`（Windows 回退 `USERPROFILE`）。
///
/// @param dir - 起始目录（通常是作品目录）。
/// @returns 仓库根与作品目录相对仓库根的路径；没有仓库时为 `None`。
pub fn find_repo_root_upwards(dir: &Path) -> Option<UpwardRepo> {
    find_repo_root_upwards_within(dir, home_dir().as_deref())
}

/// 读取用户主目录（`HOME`；Windows 回退 `USERPROFILE`）。
///
/// @returns 主目录路径；两个变量都缺省时为 `None`（此时以文件系统根为界）。
fn home_dir() -> Option<PathBuf> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
}

/// 带显式主目录边界的向上查找（测试可注入边界，不依赖进程环境变量）。
///
/// @param dir - 起始目录。
/// @param home - 主目录；`None` = 以文件系统根为界。
/// @returns 仓库根与相对路径。
fn find_repo_root_upwards_within(dir: &Path, home: Option<&Path>) -> Option<UpwardRepo> {
    let start = fs::canonicalize(dir).unwrap_or_else(|_| dir.to_path_buf());
    let home = home.map(|path| fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf()));
    // 主目录的上一级是禁越线：循环先比较再检查，主目录本身仍会被检查。
    let ceiling = home.as_deref().and_then(Path::parent);
    let mut current = start.as_path();
    loop {
        if let Some(ceiling) = ceiling
            && current == ceiling
        {
            return None;
        }
        if gitdir_path(current).is_some() {
            return Some(UpwardRepo {
                root: current.to_path_buf(),
                relative: relative_to_root(current, &start),
            });
        }
        let parent = current.parent()?;
        if parent == current {
            return None;
        }
        current = parent;
    }
}

/// 计算 `dir` 相对 `root` 的路径文本（`/` 分隔，不含 `.` 段）。
///
/// @param root - 仓库根。
/// @param dir - 作品目录。
/// @returns 相对路径；无法相对化时为空串。
fn relative_to_root(root: &Path, dir: &Path) -> String {
    let Ok(rest) = dir.strip_prefix(root) else {
        return String::new();
    };
    rest.components()
        .filter_map(|component| match component {
            Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

/// 解析作品目录的 `.git` 实际目录：目录形态直接用；文本文件形态解析
/// `gitdir:` 指向（相对路径按 `.git` 所在目录解析）。
///
/// 合并层的「是否处于合并中」（`.git/MERGE_HEAD`）用它兼容两种 `.git` 形态。
///
/// @param project_dir - 作品目录。
/// @returns gitdir 目录；`.git` 不存在或 `gitdir:` 解析失败时为 `None`。
pub fn gitdir_path(project_dir: &Path) -> Option<PathBuf> {
    let dot_git = project_dir.join(".git");
    let metadata = fs::symlink_metadata(&dot_git).ok()?;
    if metadata.is_dir() {
        return Some(dot_git);
    }
    if metadata.is_file() {
        return read_gitdir_file(&dot_git);
    }
    None
}

/// 解析 HEAD 文件内容：`ref: refs/heads/<branch>` 取分支名，纯 SHA 取前 7 位。
///
/// @param text - HEAD 文本；长度不限，取第一行。
/// @returns 解析结果；两者都解析不出时返回 `None`（损坏 HEAD 不 panic）。
pub fn parse_head(text: &str) -> Option<HeadState> {
    let first = text.lines().next().map(str::trim).unwrap_or_default();
    if let Some(reference) = first.strip_prefix(REF_PREFIX) {
        let reference = reference.trim();
        let branch = reference.strip_prefix(HEADS_PREFIX)?.trim();
        if branch.is_empty() {
            return None;
        }
        return Some(HeadState {
            branch: Some(branch.to_string()),
            head: None,
        });
    }
    if first.len() >= SHORT_SHA_LEN && first.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Some(HeadState {
            branch: None,
            head: Some(first[..SHORT_SHA_LEN].to_ascii_lowercase()),
        });
    }
    None
}

/// 判断文本是否含行首 Git 冲突标记。
///
/// 只认行首（不做 trim）：Git 写冲突标记时固定在列 0，JSON 的缩进值不会
/// 命中，避免把字符串内容误报成冲突。
///
/// @param text - 文件全文。
/// @returns 命中任一标记时为 true。
pub fn contains_conflict_markers(text: &str) -> bool {
    text.lines().any(|line| {
        CONFLICT_MARKERS
            .iter()
            .any(|marker| line.starts_with(marker))
    })
}

/// 解析 `.git` 文件的 `gitdir:` 行（相对路径按 `.git` 文件所在目录解析）。
///
/// @param path - `.git` 文本文件路径。
/// @returns 解析成功时的 gitdir 路径。
fn read_gitdir_file(path: &Path) -> Option<PathBuf> {
    let text = fs::read_to_string(path).ok()?;
    let target = text
        .lines()
        .next()?
        .trim()
        .strip_prefix(GITDIR_PREFIX)?
        .trim();
    if target.is_empty() {
        return None;
    }
    let resolved = PathBuf::from(target);
    if resolved.is_absolute() {
        return Some(resolved);
    }
    let base = path.parent()?;
    Some(base.join(resolved))
}

/// 读取并解析 HEAD；文件缺失或内容损坏时返回空状态。
///
/// @param path - HEAD 文件路径。
/// @returns 分支 / 短 SHA 解析结果。
fn read_head(path: &Path) -> HeadState {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| parse_head(&text))
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicU64, Ordering};

    /// 每个测试一个独立临时目录。
    fn temp_dir(tag: &str) -> PathBuf {
        static COUNTER: AtomicU64 = AtomicU64::new(0);
        let dir = std::env::temp_dir().join(format!(
            "tesslo-git-{tag}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("创建测试临时目录失败");
        dir
    }

    #[test]
    fn reads_branch_from_git_directory() {
        let dir = temp_dir("dir-ref");
        let gitdir = dir.join(".git");
        fs::create_dir_all(&gitdir).expect("创建 .git 失败");
        fs::write(gitdir.join("HEAD"), "ref: refs/heads/main\n").expect("写 HEAD 失败");
        let info = read_git_info(&dir).expect("应识别为 Git 仓库");
        assert!(info.is_repo);
        assert_eq!(info.branch.as_deref(), Some("main"));
        assert_eq!(info.head, None);
        assert!(!info.worktree);
        assert_eq!(info.gitdir, None);
        assert!(!info.managed);
    }

    #[test]
    fn reads_short_sha_for_detached_head() {
        let dir = temp_dir("dir-detached");
        let gitdir = dir.join(".git");
        fs::create_dir_all(&gitdir).expect("创建 .git 失败");
        fs::write(
            gitdir.join("HEAD"),
            "0123456789abcdef0123456789abcdef01234567\n",
        )
        .expect("写 HEAD 失败");
        let info = read_git_info(&dir).expect("应识别为 Git 仓库");
        assert_eq!(info.branch, None);
        assert_eq!(info.head.as_deref(), Some("0123456"));
    }

    #[test]
    fn follows_relative_gitdir_file() {
        let dir = temp_dir("file-relative");
        // worktree 布局：<dir>/.git 是文本文件，指向 <dir>/../repo.git/worktrees/wt
        let worktree_gitdir = dir.join("repo.git/worktrees/wt");
        fs::create_dir_all(&worktree_gitdir).expect("创建 worktree gitdir 失败");
        fs::write(worktree_gitdir.join("HEAD"), "ref: refs/heads/feat/x\n").expect("写 HEAD 失败");
        let project = dir.join("proj");
        fs::create_dir_all(&project).expect("创建作品目录失败");
        fs::write(project.join(".git"), "gitdir: ../repo.git/worktrees/wt\n")
            .expect("写 .git 文件失败");
        let info = read_git_info(&project).expect("应识别为 Git 仓库");
        assert!(info.worktree);
        assert_eq!(info.branch.as_deref(), Some("feat/x"));
        let gitdir = info.gitdir.expect("应给出 gitdir");
        assert!(
            Path::new(&gitdir).ends_with("repo.git/worktrees/wt"),
            "gitdir 解析错误：{gitdir}"
        );
    }

    #[test]
    fn follows_absolute_gitdir_file() {
        let dir = temp_dir("file-absolute");
        let worktree_gitdir = dir.join("elsewhere/gitdir");
        fs::create_dir_all(&worktree_gitdir).expect("创建 gitdir 失败");
        fs::write(
            worktree_gitdir.join("HEAD"),
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n",
        )
        .expect("写 HEAD 失败");
        let project = dir.join("proj");
        fs::create_dir_all(&project).expect("创建作品目录失败");
        fs::write(
            project.join(".git"),
            format!("gitdir: {}\n", worktree_gitdir.display()),
        )
        .expect("写 .git 文件失败");
        let info = read_git_info(&project).expect("应识别为 Git 仓库");
        assert_eq!(info.branch, None);
        assert_eq!(info.head.as_deref(), Some("aaaaaaa"));
    }

    #[test]
    fn missing_head_falls_back_to_none() {
        let dir = temp_dir("broken-head");
        let gitdir = dir.join(".git");
        fs::create_dir_all(&gitdir).expect("创建 .git 失败");
        fs::write(gitdir.join("HEAD"), "not a ref and not a sha\n").expect("写 HEAD 失败");
        let info = read_git_info(&dir).expect("仍应识别为 Git 仓库");
        assert!(info.is_repo);
        assert_eq!(info.branch, None);
        assert_eq!(info.head, None);
        assert!(parse_head("garbage").is_none());
    }

    #[test]
    fn non_repository_returns_none() {
        let dir = temp_dir("no-repo");
        assert!(read_git_info(&dir).is_none());
    }

    #[test]
    fn finds_repository_root_one_level_up() {
        let dir = temp_dir("upward-one");
        let repo = dir.join("repo");
        let project = repo.join("作品A");
        fs::create_dir_all(repo.join(".git")).expect("创建 .git 失败");
        fs::write(repo.join(".git/HEAD"), "ref: refs/heads/main\n").expect("写 HEAD 失败");
        fs::create_dir_all(&project).expect("创建作品目录失败");
        let found = find_repo_root_upwards_within(&project, None).expect("应找到上级仓库");
        assert_eq!(
            fs::canonicalize(&found.root).expect("规范根路径"),
            fs::canonicalize(&repo).expect("规范仓库路径")
        );
        assert_eq!(found.relative, "作品A");
        let info = read_git_info_upwards(&project).expect("应按标记识别");
        assert!(info.is_repo);
        assert!(info.managed);
        assert_eq!(info.branch.as_deref(), Some("main"));
    }

    #[test]
    fn finds_repository_root_multiple_levels_up() {
        let dir = temp_dir("upward-multi");
        let repo = dir.join("repo");
        let project = repo.join("组/作品B");
        fs::create_dir_all(repo.join(".git")).expect("创建 .git 失败");
        fs::create_dir_all(&project).expect("创建作品目录失败");
        let found = find_repo_root_upwards_within(&project, None).expect("应找到上级仓库");
        assert_eq!(found.relative, "组/作品B");
        // 起始目录自身就是仓库根时也命中（相对路径为空）。
        let self_found = find_repo_root_upwards_within(&repo, None).expect("自身应命中");
        assert_eq!(self_found.relative, "");
    }

    #[test]
    fn upward_search_stops_at_home_boundary() {
        let dir = temp_dir("upward-home");
        // 仓库在「主目录」的上一级：不得越过 HOME 命中。
        fs::create_dir_all(dir.join(".git")).expect("创建 .git 失败");
        let home = dir.join("home");
        let project = home.join("作品C");
        fs::create_dir_all(&project).expect("创建作品目录失败");
        assert!(
            find_repo_root_upwards_within(&project, Some(&home)).is_none(),
            "越过 HOME 的仓库不应命中"
        );
        // 主目录自身是仓库时允许命中（边界包含 HOME 本身）。
        fs::create_dir_all(home.join(".git")).expect("创建 HOME/.git 失败");
        let found = find_repo_root_upwards_within(&project, Some(&home)).expect("HOME 仓库应命中");
        assert_eq!(
            fs::canonicalize(&found.root).expect("规范根路径"),
            fs::canonicalize(&home).expect("规范 HOME 路径")
        );
        assert_eq!(found.relative, "作品C");
    }

    #[test]
    fn upward_search_returns_none_without_repository() {
        let dir = temp_dir("upward-none");
        let project = dir.join("a/b");
        fs::create_dir_all(&project).expect("创建作品目录失败");
        // 主目录边界取项目之上的中间目录：查找范围内没有 `.git`。
        assert!(find_repo_root_upwards_within(&project, Some(&dir)).is_none());
        assert!(read_git_info_upwards(&project).is_none());
    }

    #[test]
    fn upward_search_accepts_gitdir_file() {
        let dir = temp_dir("upward-file");
        fs::create_dir_all(dir.join("real-git")).expect("创建 gitdir 失败");
        fs::write(dir.join("real-git/HEAD"), "ref: refs/heads/dev\n").expect("写 HEAD 失败");
        fs::write(dir.join(".git"), "gitdir: real-git\n").expect("写 .git 文件失败");
        let project = dir.join("proj");
        fs::create_dir_all(&project).expect("创建作品目录失败");
        let found = find_repo_root_upwards_within(&project, None).expect("应识别 gitdir 文件");
        assert_eq!(found.relative, "proj");
        let info = read_git_info_upwards(&project).expect("应按标记识别");
        assert!(info.worktree);
        assert!(info.managed);
        assert_eq!(info.branch.as_deref(), Some("dev"));
    }

    #[test]
    fn detects_conflict_markers_at_line_start() {
        assert!(contains_conflict_markers("{\n<<<<<<< HEAD\n}\n"));
        assert!(contains_conflict_markers("=======\n"));
        assert!(contains_conflict_markers(">>>>>>> theirs\n"));
        assert!(!contains_conflict_markers(
            "{\n  \"name\": \"=======\"\n}\n"
        ));
        assert!(!contains_conflict_markers("{\n  \"name\": \"tesslo\"\n}\n"));
    }
}

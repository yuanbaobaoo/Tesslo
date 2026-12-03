//! Git 输出解析与分支名校验（第二层执行器 `git_ops` 的纯函数部分）。
//!
//! 解析 `git status --porcelain=v1 -z -b`、`git log` 格式化输出、
//! `git diff --numstat -z` 与 `git branch --format` 的原始文本；全部是纯函数，
//! 不启动进程、不碰文件系统，便于按固定样例做表驱动测试。

use serde::Serialize;
use std::collections::BTreeMap;

/// 分支名的最大长度（与 Git 引用名习惯一致）。
const BRANCH_NAME_MAX_LEN: usize = 255;

/// 未解决冲突的阶段号（1 = 共同祖先，2 = 我的，3 = 对方的）。
pub(crate) const STAGE_BASE: usize = 1;
pub(crate) const STAGE_OURS: usize = 2;
pub(crate) const STAGE_THEIRS: usize = 3;

/// 工作区状态条目（`git status --porcelain=v1 -z` 的一条记录）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatusEntry {
    /// 两位状态码（XY，如 ` M` / `??` / `R `）。
    pub xy: String,
    /// 变更后的路径（相对作品目录；「由 Git 管理」时由执行层按仓库根前缀换算）。
    pub path: String,
    /// 重命名 / 复制时的原路径；其它状态缺省。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub orig_path: Option<String>,
}

/// 工作区状态（分支、领先 / 落后与变更文件）。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    /// 当前分支名；detached HEAD 或 unborn 之外的异常形态缺省。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// 相对 upstream 待推送的提交数。
    pub ahead: u32,
    /// 相对 upstream 待拉取的提交数。
    pub behind: u32,
    /// 变更文件列表（顺序与 git 输出一致）。
    pub entries: Vec<GitStatusEntry>,
}

/// 一条提交记录。
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitLogEntry {
    /// 完整提交哈希。
    pub hash: String,
    /// 短哈希。
    pub short_hash: String,
    /// 提交日期（`YYYY-MM-DD`）。
    pub date: String,
    /// 作者名。
    pub author: String,
    /// 提交标题（单行）。
    pub subject: String,
}

/// 单个文件的增删行数（`git diff --numstat`）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitDiffStat {
    /// 新增行数；二进制文件缺省。
    pub additions: Option<u32>,
    /// 删除行数；二进制文件缺省。
    pub deletions: Option<u32>,
    /// 文件路径（重命名时取新路径；相对作品目录）。
    pub path: String,
}

/// 一个本地分支。
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranch {
    /// 分支名（`%(refname:short)`）。
    pub name: String,
    /// 是否为当前分支。
    pub current: bool,
}

/// `project.json` 的版本库版本、工作区版本与原始差异。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitProjectDiff {
    /// `HEAD:project.json` 的文本；尚无提交时为 null。
    pub head: Option<String>,
    /// 工作区 `project.json` 的文本；读取失败时为 null。
    pub work: Option<String>,
    /// `git diff -- project.json` 的原始输出（超限截断）。
    pub diff: String,
    /// 原始差异是否因超限被截断。
    pub truncated: bool,
}

/// 一条未解决冲突的路径（按阶段组合分类，供面板与合并流程展示）。
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitConflictPath {
    /// 冲突类型码：UU（双方改）/ AA（双方增）/ DU（我删他改）/ UD（我改他删）/
    /// AU（我增）/ UA（他增）。
    pub code: String,
    /// 冲突路径（相对作品目录；作品目录之外的不在面板清单里）。
    pub path: String,
}

/// 校验分支名白名单：允许 Unicode 字母数字与 `. _ / -`，拒绝空白、控制字符与
/// Git 引用名禁用字符（`~ ^ : ? * [ \`），并排除 `..`、`//`、前导 `-`/`/`、
/// 尾随 `/`、以点开头或 `.lock` 结尾的路径段。
///
/// 参数数组直传不经过 shell，因此中文分支名（如 `功能/新角色`）是安全的；
/// 仍拒绝一切可能被解释为选项或破坏引用的字符。
///
/// @param name - 待校验的分支名。
/// @returns 合法时为 `Ok(())`；否则为 `Err`（命令层 / 执行层映射 `E_BAD_BRANCH`）。
pub fn validate_branch_name(name: &str) -> Result<(), &'static str> {
    if name.is_empty() {
        return Err("分支名不能为空");
    }
    if name.len() > BRANCH_NAME_MAX_LEN {
        return Err("分支名过长");
    }
    for ch in name.chars() {
        if ch.is_whitespace() || ch.is_control() {
            return Err("分支名不能包含空白或控制字符");
        }
        if matches!(ch, '~' | '^' | ':' | '?' | '*' | '[' | '\\') {
            return Err("分支名含 Git 禁止的字符");
        }
        if !(ch.is_alphanumeric() || matches!(ch, '.' | '_' | '/' | '-')) {
            return Err("分支名含非法字符");
        }
    }
    if name.starts_with('-') || name.starts_with('/') || name.ends_with('/') {
        return Err("分支名首尾不能是 - 或 /");
    }
    if name.contains("..") || name.contains("//") {
        return Err("分支名不能包含 .. 或 //");
    }
    for segment in name.split('/') {
        if segment.is_empty() || segment.starts_with('.') || segment.ends_with(".lock") {
            return Err("分支名的路径段非法");
        }
    }
    Ok(())
}

/// 解析 `git status --porcelain=v1 -z -b` 的输出。
///
/// 分支头为 `## ...` 记录；重命名 / 复制的条目在 `-z` 下把原路径放在下一段。
///
/// @param raw - 标准输出（NUL 分隔）。
/// @returns 解析后的状态；无法识别的记录跳过。
pub fn parse_status(raw: &str) -> GitStatus {
    let mut status = GitStatus::default();
    let mut tokens = raw.split('\0').filter(|token| !token.is_empty());
    while let Some(token) = tokens.next() {
        if let Some(header) = token.strip_prefix("## ") {
            apply_status_header(&mut status, header);
            continue;
        }
        if token.len() < 3 {
            continue;
        }
        let xy = token.get(..2).unwrap_or_default().to_string();
        let path = token.get(3..).unwrap_or_default().to_string();
        if path.is_empty() {
            continue;
        }
        let is_rename = xy.contains('R') || xy.contains('C');
        let orig_path = if is_rename {
            tokens.next().map(str::to_string)
        } else {
            None
        };
        status.entries.push(GitStatusEntry {
            xy,
            path,
            orig_path,
        });
    }
    status
}

/// 把仓库根相对路径换算为作品目录相对路径。
///
/// `git status` / `git diff` 即使在工作目录里执行，路径仍相对仓库根输出；
/// 「由 Git 管理」的作品目录在仓库子目录里，必须换算后前端才显示作品内路径。
///
/// @param prefix - 作品目录相对仓库根的路径（`/` 分隔；空串 = 作品目录即仓库根）。
/// @param path - 仓库根相对路径。
/// @returns 作品目录相对路径；路径不在作品目录内时返回 `None`。
pub fn workdir_relative_path(prefix: &str, path: &str) -> Option<String> {
    let prefix = prefix.trim_matches('/');
    if prefix.is_empty() {
        return Some(path.to_string());
    }
    let rest = path.strip_prefix(prefix)?.strip_prefix('/')?;
    if rest.is_empty() {
        return None;
    }
    Some(rest.to_string())
}

/// 把状态的路径换算到作品目录范围：范围外的条目丢弃，重命名原路径越界时清空。
///
/// @param status - 待换算的状态（原地修改）。
/// @param prefix - 作品目录相对仓库根的路径。
pub fn scope_status(status: &mut GitStatus, prefix: &str) {
    let prefix = prefix.trim_matches('/');
    if prefix.is_empty() {
        return;
    }
    status.entries = std::mem::take(&mut status.entries)
        .into_iter()
        .filter_map(|mut entry| {
            entry.path = workdir_relative_path(prefix, &entry.path)?;
            entry.orig_path = entry
                .orig_path
                .as_deref()
                .and_then(|orig| workdir_relative_path(prefix, orig));
            Some(entry)
        })
        .collect();
}

/// 解析 `git ls-files -u -z` 的输出（每条为 `<mode> <hash> <stage>\t<path>`）。
///
/// 按路径聚合出现的阶段号后分类冲突码；分类口径与 `git status` 一致。
///
/// @param raw - 标准输出（NUL 分隔）。
/// @returns 未解决冲突的路径清单（按首次出现顺序）。
pub fn parse_unmerged(raw: &str) -> Vec<GitConflictPath> {
    // BTreeMap 保证顺序稳定；值是三个阶段的出现标记。
    let mut stages: BTreeMap<&str, [bool; 4]> = BTreeMap::new();
    for token in raw.split('\0').filter(|token| !token.is_empty()) {
        let Some((meta, path)) = token.split_once('\t') else {
            continue;
        };
        let stage = meta
            .split_whitespace()
            .nth(2)
            .and_then(|value| value.parse::<usize>().ok())
            .unwrap_or(0);
        let entry = stages.entry(path).or_insert([false; 4]);
        if (STAGE_BASE..=STAGE_THEIRS).contains(&stage) {
            entry[stage] = true;
        }
    }
    stages
        .into_iter()
        .map(|(path, present)| GitConflictPath {
            code: classify_conflict(&present).to_string(),
            path: path.to_string(),
        })
        .collect()
}

/// 按阶段出现组合分类冲突码。
fn classify_conflict(present: &[bool; 4]) -> &'static str {
    let base = present[STAGE_BASE];
    let ours = present[STAGE_OURS];
    let theirs = present[STAGE_THEIRS];
    match (base, ours, theirs) {
        // 双方都改（有共同祖先）。
        (true, true, true) => "UU",
        // 双方都新增（无共同祖先）。
        (false, true, true) => "AA",
        // 我删了、对方改了（祖先与对方的版本在，我的不在）。
        (true, false, true) => "DU",
        // 我改了、对方删了。
        (true, true, false) => "UD",
        // 只有我的版本：我新增的文件。
        (false, true, false) => "AU",
        // 只有对方的版本：对方新增的文件。
        (false, false, true) => "UA",
        // 只剩祖先版本等罕见组合：按双方改动上报。
        _ => "UU",
    }
}

/// 解析 `git log` 的格式化输出（每行一条，字段用 0x1F 分隔）。
///
/// @param raw - 标准输出。
/// @returns 提交记录；字段不足的行跳过。
pub fn parse_log(raw: &str) -> Vec<GitLogEntry> {
    raw.lines()
        .filter_map(|line| {
            let mut fields = line.split('\u{1f}');
            let hash = fields.next()?.trim();
            let short_hash = fields.next()?.trim();
            let date = fields.next()?.trim();
            let author = fields.next()?.trim();
            let subject = fields.next().unwrap_or_default().trim();
            if hash.is_empty() {
                return None;
            }
            Some(GitLogEntry {
                hash: hash.to_string(),
                short_hash: short_hash.to_string(),
                date: date.to_string(),
                author: author.to_string(),
                subject: subject.to_string(),
            })
        })
        .collect()
}

/// 解析 `git diff --numstat -z` 的输出。
///
/// 普通记录为 `新增\t删除\t路径`；二进制为 `-\t-\t路径`；重命名在 `-z` 下
/// 第三段为空，后接原路径与新路径两段。
///
/// @param raw - 标准输出（NUL 分隔）。
/// @returns 每个文件的增删行数。
pub fn parse_numstat(raw: &str) -> Vec<GitDiffStat> {
    let mut stats = Vec::new();
    let mut tokens = raw.split('\0').filter(|token| !token.is_empty());
    while let Some(token) = tokens.next() {
        let mut fields = token.splitn(3, '\t');
        let additions = fields.next().unwrap_or_default();
        let deletions = fields.next().unwrap_or_default();
        let path = fields.next().unwrap_or_default();
        let path = if path.is_empty() {
            // 重命名：先原路径，再新路径；展示取新路径。
            let _orig = tokens.next();
            tokens.next().unwrap_or_default().to_string()
        } else {
            path.to_string()
        };
        if path.is_empty() {
            continue;
        }
        stats.push(GitDiffStat {
            additions: additions.parse().ok(),
            deletions: deletions.parse().ok(),
            path,
        });
    }
    stats
}

/// 解析 `git branch --format=%(refname:short)%1f%(HEAD)` 的输出。
///
/// @param raw - 标准输出（每行一个分支）。
/// @returns 分支列表。
pub fn parse_branches(raw: &str) -> Vec<GitBranch> {
    raw.lines()
        .filter_map(|line| {
            let (name, marker) = line.split_once('\u{1f}')?;
            let name = name.trim();
            if name.is_empty() {
                return None;
            }
            Some(GitBranch {
                name: name.to_string(),
                current: marker.trim() == "*",
            })
        })
        .collect()
}

/// 解析 `git --version` 的版本号（`git version 2.43.0 (Apple Git-154)` → `2.43.0`）。
///
/// @param raw - 标准输出。
/// @returns 版本号；解析不出时返回原始单行文本。
pub(crate) fn parse_version(raw: &str) -> String {
    let line = raw.lines().next().unwrap_or_default().trim();
    line.strip_prefix("git version ")
        .and_then(|rest| rest.split_whitespace().next())
        .unwrap_or(line)
        .to_string()
}

/// 把分支头写入状态。
///
/// @param status - 目标状态。
/// @param header - 去掉 `## ` 前缀后的文本。
fn apply_status_header(status: &mut GitStatus, header: &str) {
    let header = header.trim();
    if header == "HEAD (no branch)" {
        status.branch = None;
    } else if let Some(rest) = header.strip_prefix("No commits yet on ") {
        status.branch = Some(rest.trim().to_string());
    } else if let Some(rest) = header.strip_prefix("Initial commit on ") {
        status.branch = Some(rest.trim().to_string());
    } else {
        let name = header.split("...").next().unwrap_or_default();
        let name = name.split_whitespace().next().unwrap_or_default();
        if !name.is_empty() && name != "HEAD" {
            status.branch = Some(name.to_string());
        }
    }
    status.ahead = parse_counter(header, "ahead ");
    status.behind = parse_counter(header, "behind ");
}

/// 从分支头里取 `ahead N` / `behind N` 的计数。
///
/// @param header - 分支头文本。
/// @param keyword - `ahead ` 或 `behind `。
/// @returns 计数；没有该段时为 0。
fn parse_counter(header: &str, keyword: &str) -> u32 {
    let Some(index) = header.find(keyword) else {
        return 0;
    };
    let digits: String = header[index + keyword.len()..]
        .chars()
        .take_while(|ch| ch.is_ascii_digit())
        .collect();
    digits.parse().unwrap_or(0)
}

/// 按 UTF-8 字节边界截断文本。
///
/// @param text - 原文本。
/// @param max_bytes - 最大字节数。
/// @returns `(截断后的文本, 是否发生截断)`。
pub(crate) fn truncate_utf8(text: String, max_bytes: usize) -> (String, bool) {
    if text.len() <= max_bytes {
        return (text, false);
    }
    let mut end = max_bytes;
    while end > 0 && !text.is_char_boundary(end) {
        end -= 1;
    }
    let mut output = text[..end].to_string();
    output.push_str("\n…（差异过长，已截断）");
    (output, true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_status_with_branch_and_rename() {
        // -z 输出：分支头、重命名（新路径后接原路径）、带空格路径。
        let raw = "## main...origin/main [ahead 2, behind 1]\0R  ren amed.txt\0old.txt\0 M sp ace.txt\0?? new.txt\0";
        let status = parse_status(raw);
        assert_eq!(status.branch.as_deref(), Some("main"));
        assert_eq!(status.ahead, 2);
        assert_eq!(status.behind, 1);
        assert_eq!(status.entries.len(), 3);
        assert_eq!(
            status.entries[0],
            GitStatusEntry {
                xy: "R ".to_string(),
                path: "ren amed.txt".to_string(),
                orig_path: Some("old.txt".to_string()),
            }
        );
        assert_eq!(status.entries[1].path, "sp ace.txt");
        assert_eq!(status.entries[2].xy, "??");
    }

    #[test]
    fn parses_status_edge_headers() {
        let detached = parse_status("## HEAD (no branch)\0");
        assert_eq!(detached.branch, None);

        let unborn = parse_status("## No commits yet on main\0A  a.txt\0");
        assert_eq!(unborn.branch.as_deref(), Some("main"));
        assert_eq!(unborn.entries.len(), 1);

        let plain = parse_status("## feat/x\0");
        assert_eq!(plain.branch.as_deref(), Some("feat/x"));
        assert_eq!(plain.ahead, 0);
        assert_eq!(plain.behind, 0);
    }

    #[test]
    fn scopes_repository_paths_to_workdir() {
        let mut status = parse_status(
            "## main\0 M 作品A/project.json\0?? 作品A/assets/a.svg\0 M 其它.txt\0\
             R  作品A/new.txt\0作品A/old.txt\0R  作品A/renamed.txt\0其它/old.txt\0",
        );
        scope_status(&mut status, "作品A");
        assert_eq!(status.entries.len(), 4);
        assert_eq!(status.entries[0].path, "project.json");
        assert_eq!(status.entries[1].path, "assets/a.svg");
        assert_eq!(status.entries[2].path, "new.txt");
        assert_eq!(status.entries[3].path, "renamed.txt");
        // 重命名原路径在作品目录内时同样换算；越界时清空。
        assert_eq!(status.entries[0].orig_path, None);
        assert_eq!(status.entries[2].orig_path.as_deref(), Some("old.txt"));
        assert_eq!(status.entries[3].orig_path, None);
        assert_eq!(
            workdir_relative_path("作品A", "作品A/a/b.txt").as_deref(),
            Some("a/b.txt")
        );
        assert_eq!(workdir_relative_path("作品A", "作品AB/x.txt"), None);
        assert_eq!(
            workdir_relative_path("", "a/b.txt").as_deref(),
            Some("a/b.txt")
        );
        assert_eq!(workdir_relative_path("作品A", "作品A"), None);
    }

    #[test]
    fn keeps_rename_original_inside_workdir() {
        let mut status = parse_status("R  作品A/new.txt\0作品A/old.txt\0");
        scope_status(&mut status, "作品A");
        assert_eq!(status.entries.len(), 1);
        assert_eq!(status.entries[0].path, "new.txt");
        assert_eq!(status.entries[0].orig_path.as_deref(), Some("old.txt"));
    }

    #[test]
    fn parses_numstat_with_rename_and_binary() {
        // 普通 + 二进制 + 重命名（第三段为空，后接原路径与新路径）。
        // 用拼接构造 NUL，避免 `\00` 被 clippy 当成八进制转义。
        let raw = concat!(
            "3\t1\tsp ace.txt\0",
            "-\t-\timage.png\0",
            "0\t0\t\0",
            "old.txt\0",
            "new name.txt\0"
        );
        let stats = parse_numstat(raw);
        assert_eq!(stats.len(), 3);
        assert_eq!(
            stats[0],
            GitDiffStat {
                additions: Some(3),
                deletions: Some(1),
                path: "sp ace.txt".to_string(),
            }
        );
        assert_eq!(stats[1].additions, None);
        assert_eq!(stats[1].deletions, None);
        assert_eq!(stats[1].path, "image.png");
        assert_eq!(stats[2].path, "new name.txt");
        assert_eq!(stats[2].additions, Some(0));
    }

    #[test]
    fn parses_log_lines_and_skips_malformed() {
        let raw = "abc123\u{1f}abc\u{1f}2026-12-03\u{1f}Alice\u{1f}初始化\nbad-line\n\u{1f}\u{1f}\u{1f}\u{1f}x\n";
        let log = parse_log(raw);
        assert_eq!(log.len(), 1);
        assert_eq!(log[0].subject, "初始化");
        assert_eq!(log[0].short_hash, "abc");
    }

    #[test]
    fn parses_branches_with_current_marker() {
        let raw = "main\u{1f}*\nfeat/x\u{1f} \n\n";
        let branches = parse_branches(raw);
        assert_eq!(
            branches,
            vec![
                GitBranch {
                    name: "main".to_string(),
                    current: true,
                },
                GitBranch {
                    name: "feat/x".to_string(),
                    current: false,
                },
            ]
        );
    }

    #[test]
    fn validates_branch_names() {
        // Unicode 字母数字：中文分支名应可用（参数数组直传，不经过 shell）。
        for good in [
            "main",
            "feat/x",
            "fix-1.2",
            "a_b/c.d",
            "功能/新角色",
            "feature/新角色-2",
            "修复/问题_1",
        ] {
            assert!(validate_branch_name(good).is_ok(), "{good} 应合法");
        }
        for bad in [
            "",
            "-x",
            "--force",
            "/abs",
            "tail/",
            "a..b",
            "a b",
            "a;rm",
            "a//b",
            ".hidden",
            "x.lock",
            "x/y.lock",
            "a\\b",
            "a~b",
            "a^b",
            "功能/新 角色",
            "功能/新:角色",
            "功能/新\t角色",
            "功能/~x",
            "功能/新*角色",
            "功能/新[角色",
            "功能/新?角色",
            "功能/.hidden",
            "功能/新.lock",
            "功能\u{7f}角色",
        ] {
            assert!(validate_branch_name(bad).is_err(), "{bad:?} 应非法");
        }
    }

    #[test]
    fn parses_unmerged_paths_and_classifies() {
        // UU：三个阶段都在；AA：双方新增无祖先；DU / UD / AU / UA。
        let n = '\0';
        // 每条记录是「mode hash stage\t 路径」，记录之间用 NUL 分隔。
        let raw = format!(
            "100644 a1 1\tp.json{n}100644 b2 2\tp.json{n}100644 c3 3\tp.json{n}\
             100644 a1 2\tboth-added.json{n}100644 c3 3\tboth-added.json{n}\
             100644 a1 1\tdeleted-by-us.json{n}100644 c3 3\tdeleted-by-us.json{n}\
             100644 b2 2\tadded-by-us.json{n}100644 c3 3\tadded-by-them.json{n}"
        );
        let paths = parse_unmerged(&raw);
        // 结果按路径字母序聚合。
        assert_eq!(
            paths,
            vec![
                GitConflictPath {
                    code: "UA".to_string(),
                    path: "added-by-them.json".to_string()
                },
                GitConflictPath {
                    code: "AU".to_string(),
                    path: "added-by-us.json".to_string()
                },
                GitConflictPath {
                    code: "AA".to_string(),
                    path: "both-added.json".to_string()
                },
                GitConflictPath {
                    code: "DU".to_string(),
                    path: "deleted-by-us.json".to_string()
                },
                GitConflictPath {
                    code: "UU".to_string(),
                    path: "p.json".to_string()
                },
            ]
        );
        assert_eq!(parse_unmerged(""), Vec::new());
        assert_eq!(parse_unmerged("garbage-without-tab"), Vec::new());
    }

    #[test]
    fn classifies_deleted_by_them() {
        // UD：我改了、对方删了（祖先与我的版本在，对方的不在）。
        let n = '\0';
        let raw = format!("100644 a1 1\tp.json{n}100644 b2 2\tp.json{n}");
        let paths = parse_unmerged(&raw);
        assert_eq!(paths.len(), 1);
        assert_eq!(paths[0].code, "UD");
    }

    #[test]
    fn truncates_utf8_without_splitting_characters() {
        let text = "好".repeat(10);
        let (truncated, did) = truncate_utf8(text, 7);
        assert!(did);
        assert!(truncated.starts_with("好好"));
        assert!(truncated.contains("已截断"));
    }
}

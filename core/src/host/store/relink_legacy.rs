//! 旧 `.tess` 单文件目录的重新关联：容器校验、冲突预检与原子安装。
//!
//! 容器先解到工作目录下的临时目录 `.tess-relink-tmp-*`，再逐个 `rename`
//! 就位：已存在且内容不同的同名文件一律拒绝（不覆盖用户文件）；任何一步
//! 失败都回滚已就位文件并删除临时目录，不留半成品。原 `.tess` 文件保留不动。

use super::zip_store::{ZipStoreError, read_zip_store_file};
use super::*;

/// 目录里的旧 `.tess` 候选。
pub(crate) enum LegacyCandidate {
    /// 没有 `.tess`。
    None,
    /// 恰好一个（完整路径）。
    Single(PathBuf),
    /// 多于一个（文件名列表，已排序）。
    Multiple(Vec<String>),
}

/// 解析后的旧容器内容。
#[derive(Debug)]
pub(crate) struct LegacyContainer {
    /// `project.json` 原始字节（已通过结构校验）。
    pub(crate) project: Vec<u8>,
    /// `tesslo.json` 原始字节；容器缺该成员时为 `None`。
    pub(crate) meta: Option<Vec<u8>>,
    /// 容器元数据里的 `projectId`（身份校验用；缺成员时为 `None`）。
    pub(crate) meta_project_id: Option<String>,
    /// 素材（`md5.ext` → 字节）。
    pub(crate) assets: Vec<(String, Vec<u8>)>,
}

/// 扫描目录顶层的 `.tess` 文件。
///
/// @param dir - 用户选择的目录。
/// @returns 候选：无 / 恰好一个 / 多个。
pub(crate) fn find_candidate(dir: &Path) -> Result<LegacyCandidate, ProjectError> {
    let mut found: Vec<(String, PathBuf)> = Vec::new();
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        if !entry.file_type()?.is_file() {
            continue;
        }
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        let is_tess = Path::new(name)
            .extension()
            .is_some_and(|extension| extension.eq_ignore_ascii_case("tess"));
        if is_tess {
            found.push((name.to_string(), entry.path()));
        }
    }
    found.sort_by(|left, right| left.0.cmp(&right.0));
    match found.len() {
        0 => Ok(LegacyCandidate::None),
        1 => Ok(LegacyCandidate::Single(
            found.pop().map(|(_, path)| path).unwrap_or_default(),
        )),
        _ => Ok(LegacyCandidate::Multiple(
            found.into_iter().map(|(name, _)| name).collect(),
        )),
    }
}

/// 读取并校验旧容器：成员白名单、`project.json` 结构、`tesslo.json` 形状。
///
/// @param path - `.tess` 文件路径。
/// @returns 容器内容；未知成员 / 缺工程 / JSON 非法时报稳定错误码。
pub(crate) fn read_container(path: &Path) -> Result<LegacyContainer, ProjectError> {
    let entries = read_zip_store_file(path).map_err(zip_error_to_project)?;
    let mut project: Option<Vec<u8>> = None;
    let mut meta: Option<Vec<u8>> = None;
    let mut assets = Vec::new();
    for entry in entries {
        match entry.name.as_str() {
            PROJECT_FILE => project = Some(entry.data),
            META_FILE => meta = Some(entry.data),
            _ if is_valid_name(&entry.name) => assets.push((entry.name, entry.data)),
            _ => {
                return Err(ProjectError::Coded {
                    code: ProjectErrorCode::Invalid,
                    message: format!("旧版容器里有未知成员：{}", entry.name),
                });
            }
        }
    }
    let project = project.ok_or_else(|| ProjectError::Coded {
        code: ProjectErrorCode::Io,
        message: "旧版容器里缺少 project.json".to_string(),
    })?;
    let text = std::str::from_utf8(&project).map_err(|_| ProjectError::Coded {
        code: ProjectErrorCode::Io,
        message: "旧版容器的 project.json 不是 UTF-8".to_string(),
    })?;
    // 复用工作区的工程校验：Git 冲突标记与坏 JSON 都在写盘前拒绝。
    parse_project_json(text)?;
    let meta_project_id = match &meta {
        Some(bytes) => {
            let parsed: ProjectMeta =
                serde_json::from_slice(bytes).map_err(|error| ProjectError::Coded {
                    code: ProjectErrorCode::Io,
                    message: format!("旧版容器的 tesslo.json 结构不合法：{error}"),
                })?;
            Some(parsed.project_id)
        }
        None => None,
    };
    Ok(LegacyContainer {
        project,
        meta,
        meta_project_id,
        assets,
    })
}

/// 按注册表记录合成 `tesslo.json`（容器缺该成员时补身份）。
///
/// `createdAt` 取记录缓存，保住重新关联的身份字段；记录里为空时回退当前时刻。
///
/// @param record - 注册表记录。
/// @returns 待写入的项目元数据。
pub(crate) fn meta_from_record(record: &Record) -> ProjectMeta {
    let created_at = if record.created_at.is_empty() {
        now_iso()
    } else {
        record.created_at.clone()
    };
    ProjectMeta {
        format_version: FORMAT_VERSION,
        project_id: record.id.clone(),
        name: record.name.clone(),
        created_at,
        updated_at: now_iso(),
        thumbnail: None,
        author: None,
        instructions: None,
        liked: false,
        views: 0,
        remix_of: None,
        remix_count: 0,
    }
}

/// 把容器内容安装进工作目录（冲突预检 → 临时目录 → 逐项 rename）。
///
/// @param dir - 目标工作目录。
/// @param container - 已校验的容器。
/// @param fallback_meta - 容器缺 `tesslo.json` 时使用的身份。
pub(crate) fn install(
    dir: &Path,
    container: &LegacyContainer,
    fallback_meta: &ProjectMeta,
) -> Result<(), ProjectError> {
    let meta_bytes = match &container.meta {
        Some(bytes) => bytes.clone(),
        None => serde_json::to_vec_pretty(&serde_json::to_value(fallback_meta)?)?,
    };
    let mut files = vec![
        (PathBuf::from(PROJECT_FILE), container.project.clone()),
        (PathBuf::from(META_FILE), meta_bytes),
    ];
    for (name, bytes) in &container.assets {
        files.push((Path::new(ASSETS_DIR).join(name), bytes.clone()));
    }
    install_files(dir, files, None)
}

/// 预检同名文件后原子安装一组相对路径 → 字节。
///
/// `fail_after_renames` 只供测试注入失败点：前 N 个 rename 成功后制造失败，
/// 用于验证回滚与临时目录清理；生产调用传 `None`。
pub(crate) fn install_files(
    dir: &Path,
    files: Vec<(PathBuf, Vec<u8>)>,
    fail_after_renames: Option<usize>,
) -> Result<(), ProjectError> {
    let mut pending: Vec<(PathBuf, Vec<u8>)> = Vec::with_capacity(files.len());
    let mut conflicts: Vec<String> = Vec::new();
    for (relative, bytes) in files {
        let target = dir.join(&relative);
        match fs::read(&target) {
            // 内容相同：用户目录里已有同一份文件，跳过即可。
            Ok(existing) if existing == bytes => continue,
            Ok(_) => conflicts.push(relative.display().to_string()),
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                pending.push((relative, bytes))
            }
            // 目录 / 无权限 / 其它类型占位：一律按冲突处理，绝不覆盖。
            Err(_) => conflicts.push(relative.display().to_string()),
        }
    }
    if !conflicts.is_empty() {
        return Err(ProjectError::Coded {
            code: ProjectErrorCode::Invalid,
            message: format!(
                "目录里已有同名但内容不同的文件：{}；请先移走这些文件再重新关联",
                conflicts.join("、")
            ),
        });
    }
    if pending.is_empty() {
        return Ok(());
    }
    let temp = create_temp_dir(dir)?;
    let mut installed: Vec<PathBuf> = Vec::with_capacity(pending.len());
    let result = move_into_place(dir, &temp, &pending, fail_after_renames, &mut installed);
    if result.is_err() {
        // 回滚只删本次新建的目标（预检保证它们原本不存在）。
        for target in installed.iter().rev() {
            let _ = fs::remove_file(target);
        }
    }
    // 成功时临时目录只剩空壳，同样清理；失败时删除未 rename 的暂存文件。
    let _ = fs::remove_dir_all(&temp);
    result
}

/// 在目标目录内创建本次解包的临时目录（同卷保证 rename 原子）。
fn create_temp_dir(dir: &Path) -> Result<PathBuf, ProjectError> {
    for _ in 0..8 {
        let name = format!(
            ".tess-relink-tmp-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        );
        let candidate = dir.join(name);
        match fs::create_dir(&candidate) {
            Ok(()) => return Ok(candidate),
            Err(error) if error.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(ProjectError::Io(error)),
        }
    }
    Err(ProjectError::Coded {
        code: ProjectErrorCode::Io,
        message: "无法创建重新关联的临时目录".to_string(),
    })
}

/// 先全部写入临时目录，再逐项 rename 到目标路径。
fn move_into_place(
    dir: &Path,
    temp: &Path,
    pending: &[(PathBuf, Vec<u8>)],
    fail_after_renames: Option<usize>,
    installed: &mut Vec<PathBuf>,
) -> Result<(), ProjectError> {
    for (relative, bytes) in pending {
        let staged = temp.join(relative);
        if let Some(parent) = staged.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&staged, bytes)?;
    }
    for (index, (relative, _)) in pending.iter().enumerate() {
        if fail_after_renames == Some(index) {
            return Err(ProjectError::Io(io::Error::other(
                "重新关联解包失败（测试注入）",
            )));
        }
        let target = dir.join(relative);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        // 预检之后目标才出现的文件（并发写 / 用户操作）同样不覆盖。
        if target.symlink_metadata().is_ok() {
            return Err(ProjectError::Coded {
                code: ProjectErrorCode::Invalid,
                message: format!(
                    "重新关联过程中出现同名文件：{}；请移走后重试",
                    relative.display()
                ),
            });
        }
        fs::rename(temp.join(relative), &target)?;
        installed.push(target);
    }
    Ok(())
}

/// 目录里有多个 `.tess` 时的错误：要求用户只保留一个。
pub(crate) fn multiple_tess_error(names: &[String]) -> ProjectError {
    ProjectError::Coded {
        code: ProjectErrorCode::Invalid,
        message: format!(
            "目录里有多个 .tess 文件（{}），请只保留一个后再重新关联",
            names.join("、")
        ),
    }
}

/// 旧容器身份与记录不一致时的错误（与工作区 relink 同语义）。
pub(crate) fn legacy_identity_mismatch_error() -> ProjectError {
    ProjectError::Coded {
        code: ProjectErrorCode::ProjectMismatch,
        message: "旧版容器属于另一个作品，请改用「打开文件夹」把它加入作品库".to_string(),
    }
}

/// zip 解析错误 → 稳定项目错误码；不支持的格式与损坏字节分开。
fn zip_error_to_project(error: ZipStoreError) -> ProjectError {
    match &error {
        ZipStoreError::UnsafeMemberName(name) => ProjectError::Coded {
            code: ProjectErrorCode::Invalid,
            message: format!("旧版容器的成员名不安全：{name}"),
        },
        ZipStoreError::Zip64Unsupported
        | ZipStoreError::UnsupportedCompression(_)
        | ZipStoreError::EncryptedMember(_) => ProjectError::Coded {
            code: ProjectErrorCode::Unsupported,
            message: error.to_string(),
        },
        _ => ProjectError::Coded {
            code: ProjectErrorCode::Io,
            message: error.to_string(),
        },
    }
}

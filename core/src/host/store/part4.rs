//! 由 `mod.rs` 拆分出来：把已有目录登记为作品（「打开已有目录」）与注册表只读查询。

use super::*;

use super::part2::relink_missing_workspace_error;

/// 「打开已有目录」的登记结果；调用方按变体分流（直接打开 / 提示已在库中 /
/// 转重新关联）。`E_DIR_IN_USE` 等拒绝走 `Result::Err`，不在此枚举内。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase", tag = "outcome")]
pub enum RegisterExistingOutcome {
    /// 目录是新作品：已登记为 external。
    #[serde(rename = "registered")]
    Registered {
        /// 新登记作品的摘要。
        summary: ProjectSummary,
    },
    /// 本机已有同 `projectId` 的作品且目录可用：不重复登记，直接返回它。
    #[serde(rename = "existing")]
    Existing {
        /// 已有作品的摘要。
        summary: ProjectSummary,
        /// 已有作品登记的就是所选目录（true = 直接打开，false = 提示「已在作品库中」）。
        same_dir: bool,
    },
    /// 同 `projectId` 的记录工作区 missing：由调用方转重新关联（relink）。
    #[serde(rename = "missing")]
    RegistryMissing {
        /// 待重新关联的作品 ID。
        id: String,
    },
}

/// 规范化登记目录字符串：去首尾空白与结尾路径分隔符后精确比较。
///
/// 不做大小写折叠：macOS / Windows 文件系统大小写不敏感，但登记字符串以
/// 选择器返回的原样为准，保守精确匹配避免误判占用。
///
/// @param dir - 目录路径。
/// @returns 规范化后的目录文本。
fn normalize_registered_dir(dir: &Path) -> String {
    dir.to_string_lossy()
        .trim()
        .trim_end_matches(['/', '\\'])
        .to_string()
}

impl ProjectStore {
    /// 把已有目录登记为作品（「打开已有目录」入口）。
    ///
    /// 要求目录里有合法的 `project.json`（走 `parse_project_json` 校验，含
    /// Git 冲突标记即拒绝）；作品身份以 `tesslo.json` 的 `projectId` 为准
    /// （与 relink 的现有口径一致）。分流：
    /// - 目录已被登记且目录身份与之相符 → 返回 `Existing`（幂等重开）；
    /// - 目录已被另一个作品登记 → `E_DIR_IN_USE`（登记即占用）；
    /// - 已有同 `projectId` 的记录且目录可用 → `Existing`（不重复登记）；
    /// - 已有同 `projectId` 的记录但工作区 missing → `RegistryMissing`
    ///   （调用方转重新关联）；
    /// - 无任何登记 → 新登记为 external（缺 `tesslo.json` 时生成新身份补写）。
    ///
    /// @param dir - 用户选择的目录（绝对路径）。
    /// @returns 登记结果。
    pub fn register_existing(&self, dir: &Path) -> Result<RegisterExistingOutcome, ProjectError> {
        let project_path = dir.join(PROJECT_FILE);
        if !project_path.is_file() {
            return Err(relink_missing_workspace_error(dir));
        }
        let text = fs::read_to_string(&project_path)?;
        parse_project_json(&text)?;
        // 身份以 tesslo.json 为准；文件缺失 = 目录没有身份信息。
        let dir_meta: Option<ProjectMeta> = match read_json::<ProjectMeta>(&dir.join(META_FILE)) {
            Ok(meta) => Some(meta),
            Err(ProjectError::Io(error)) if error.kind() == io::ErrorKind::NotFound => None,
            Err(error) => return Err(error),
        };
        if let Some(meta) = &dir_meta
            && !is_safe_component(&meta.project_id)
        {
            return Err(ProjectError::Coded {
                code: ProjectErrorCode::Invalid,
                message: format!("tesslo.json 的 projectId 不合法：{}", meta.project_id),
            });
        }
        // 占用判定优先：登记即占用；目录身份与占用记录相符时视为幂等重开。
        if let Some(occupant) = self.find_by_dir(dir)? {
            let same_identity = dir_meta
                .as_ref()
                .is_some_and(|meta| meta.project_id == occupant.id);
            if !same_identity {
                return Err(ProjectError::Coded {
                    code: ProjectErrorCode::DirInUse,
                    message: format!("这个文件夹已被作品「{}」使用", occupant.name),
                });
            }
            let record_dir = self.workspace_dir(&occupant);
            let favorite = occupant.favorite;
            // 目录刚被读到合法的 project.json，且 find_by_dir 命中的就是这条记录：
            // 登记路径与所选目录一致时必然不 missing（不再走 is_missing 的双重判定）。
            // 仅当记录损坏（sandbox 记录却带 dir 字段，登记路径 ≠ 所选目录）时
            // 回退到常规判定，避免把「注册表指向别处」误报成可用。
            let missing = if normalize_registered_dir(&record_dir) == normalize_registered_dir(dir)
            {
                false
            } else {
                self.is_missing(&occupant, &record_dir)
            };
            return Ok(RegisterExistingOutcome::Existing {
                summary: ProjectSummary {
                    id: occupant.id.clone(),
                    name: occupant.name.clone(),
                    updated_at: occupant.updated_at.clone(),
                    location: occupant.location,
                    missing,
                    favorite,
                    thumbnail: read_json::<ProjectMeta>(&record_dir.join(META_FILE))
                        .ok()
                        .and_then(|meta| meta.thumbnail),
                    sprite_count: read_json::<Value>(&record_dir.join(PROJECT_FILE))
                        .ok()
                        .map(|project| count_sprites(&project)),
                },
                same_dir: true,
            });
        }
        // 同 projectId 已有登记：目录可用直接复用；missing 转重新关联。
        if let Some(meta) = &dir_meta
            && let Some(existing) = self.find_by_project_id(&meta.project_id)?
        {
            let record_dir = self.workspace_dir(&existing);
            if self.is_missing(&existing, &record_dir) {
                return Ok(RegisterExistingOutcome::RegistryMissing {
                    id: existing.id.clone(),
                });
            }
            let favorite = existing.favorite;
            return Ok(RegisterExistingOutcome::Existing {
                summary: ProjectSummary {
                    id: existing.id.clone(),
                    name: existing.name.clone(),
                    updated_at: existing.updated_at.clone(),
                    location: existing.location,
                    missing: false,
                    favorite,
                    thumbnail: read_json::<ProjectMeta>(&record_dir.join(META_FILE))
                        .ok()
                        .and_then(|meta| meta.thumbnail),
                    sprite_count: read_json::<Value>(&record_dir.join(PROJECT_FILE))
                        .ok()
                        .map(|project| count_sprites(&project)),
                },
                same_dir: false,
            });
        }
        self.register_new(dir, dir_meta)
    }

    /// 按登记目录查注册表记录（「打开已有目录」与 relink 的占用判定用）。
    ///
    /// @param dir - 目录路径。
    /// @returns 命中的记录；没有登记时为 `None`。
    pub fn find_by_dir(&self, dir: &Path) -> Result<Option<Record>, ProjectError> {
        let normalized = normalize_registered_dir(dir);
        let registry = self.load_registry()?;
        Ok(registry.projects.into_iter().find(|record| {
            record
                .dir
                .as_deref()
                .map(|registered| normalize_registered_dir(Path::new(registered)) == normalized)
                .unwrap_or(false)
        }))
    }

    /// 按 projectId（注册表记录 id）查记录。
    ///
    /// @param project_id - 作品 ID（`tesslo.json` 的 `projectId`）。
    /// @returns 命中的记录；没有登记时为 `None`。
    pub fn find_by_project_id(&self, project_id: &str) -> Result<Option<Record>, ProjectError> {
        let registry = self.load_registry()?;
        Ok(registry
            .projects
            .into_iter()
            .find(|record| record.id == project_id))
    }

    /// 把目录作为新作品登记为 external。
    ///
    /// 目录带合法 `tesslo.json` 时沿用其身份（id / name / createdAt 不变）；
    /// 没有时生成新身份并补写 `tesslo.json`，作品名取文件夹名（超长或非法
    /// 回退默认名），补写口径与 relink 一致。
    fn register_new(
        &self,
        dir: &Path,
        dir_meta: Option<ProjectMeta>,
    ) -> Result<RegisterExistingOutcome, ProjectError> {
        let (id, name, created_at, updated_at) = match dir_meta {
            Some(meta) => (meta.project_id, meta.name, meta.created_at, meta.updated_at),
            None => {
                let id = next_id();
                // 作品名取文件夹名；取不到（空 / 超长 / 非法）回退默认名。
                let folder = dir
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string())
                    .unwrap_or_default();
                let name =
                    validate_name(&folder).unwrap_or_else(|_| DEFAULT_PROJECT_NAME.to_string());
                let created_at = now_iso();
                let meta = ProjectMeta {
                    format_version: FORMAT_VERSION,
                    project_id: id.clone(),
                    name: name.clone(),
                    created_at: created_at.clone(),
                    updated_at: created_at.clone(),
                    thumbnail: None,
                    author: None,
                    instructions: None,
                    liked: false,
                    views: 0,
                    remix_of: None,
                    remix_count: 0,
                };
                write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
                (id, name, created_at.clone(), created_at)
            }
        };
        let mut registry = self.load_registry()?;
        registry.projects.push(Record {
            id: id.clone(),
            name: name.clone(),
            updated_at: updated_at.clone(),
            favorite: false,
            location: ProjectLocation::External,
            dir: Some(dir.display().to_string()),
            created_at,
            saved_once: true,
            git_managed: false,
        });
        self.save_registry(&registry)?;
        let sprite_count = read_json::<Value>(&dir.join(PROJECT_FILE))
            .ok()
            .map(|project| count_sprites(&project));
        Ok(RegisterExistingOutcome::Registered {
            summary: ProjectSummary {
                id,
                name,
                updated_at,
                location: ProjectLocation::External,
                missing: false,
                favorite: false,
                thumbnail: read_json::<ProjectMeta>(&dir.join(META_FILE))
                    .ok()
                    .and_then(|meta| meta.thumbnail),
                sprite_count,
            },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 每个测试一个独立临时库。
    fn temp_store(tag: &str) -> (ProjectStore, PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "tesslo-register-{tag}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        (ProjectStore::new(&root), root)
    }

    /// 造一个带完整工作区的目录（tesslo.json 身份由调用方覆盖 projectId）。
    fn workspace_dir(tag: &str, project_id: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tesslo-register-dir-{tag}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).expect("建工作区目录");
        fs::write(
            dir.join(PROJECT_FILE),
            serde_json::to_vec(&empty_project("Stage")).expect("序列化"),
        )
        .expect("写 project.json");
        let meta = ProjectMeta {
            format_version: FORMAT_VERSION,
            project_id: project_id.to_string(),
            name: "目录作品".to_string(),
            created_at: now_iso(),
            updated_at: now_iso(),
            thumbnail: None,
            author: None,
            instructions: None,
            liked: false,
            views: 0,
            remix_of: None,
            remix_count: 0,
        };
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta).unwrap())
            .expect("写 tesslo.json");
        dir
    }

    #[test]
    fn register_existing_registers_fresh_dir_as_external() {
        let (store, root) = temp_store("fresh");
        let dir = workspace_dir("fresh", "p-100-0");
        let outcome = store.register_existing(&dir).expect("登记");
        let RegisterExistingOutcome::Registered { summary } = outcome else {
            panic!("应为新登记：{outcome:?}");
        };
        assert_eq!(summary.id, "p-100-0");
        assert_eq!(summary.name, "目录作品");
        assert_eq!(summary.location, ProjectLocation::External);
        assert!(!summary.missing);
        // 登记落注册表：按目录与按 projectId 都能查到。
        assert!(store.find_by_dir(&dir).expect("按目录查").is_some());
        assert!(
            store
                .find_by_project_id("p-100-0")
                .expect("按 ID 查")
                .is_some()
        );
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn register_existing_is_idempotent_for_same_dir() {
        let (store, root) = temp_store("idempotent");
        let dir = workspace_dir("idempotent", "p-200-0");
        store.register_existing(&dir).expect("首次登记");
        let outcome = store.register_existing(&dir).expect("重复登记");
        let RegisterExistingOutcome::Existing { summary, same_dir } = outcome else {
            panic!("应为已有作品：{outcome:?}");
        };
        assert!(same_dir, "同目录重开应标记 same_dir");
        assert_eq!(summary.id, "p-200-0");
        // 目录刚被读到 project.json：同目录重开不可能 missing（saved_once 不参与误报）。
        assert!(!summary.missing, "同目录重开不应报 missing");
        // 幂等：注册表只有一条记录。
        assert_eq!(store.list().expect("列表").len(), 1);
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn register_existing_reuses_same_project_id_elsewhere() {
        let (store, root) = temp_store("same-id");
        let home = workspace_dir("same-id-home", "p-300-0");
        store.register_existing(&home).expect("登记主目录");
        // 另一份拷贝（同 projectId、不同目录）：不重复登记，返回已有作品。
        let copy = workspace_dir("same-id-copy", "p-300-0");
        let outcome = store.register_existing(&copy).expect("登记拷贝");
        let RegisterExistingOutcome::Existing { summary, same_dir } = outcome else {
            panic!("应为已有作品：{outcome:?}");
        };
        assert!(!same_dir, "不同目录的同 ID 作品应标记 same_dir = false");
        assert_eq!(summary.id, "p-300-0");
        assert_eq!(store.list().expect("列表").len(), 1);
        // 拷贝目录不产生登记。
        assert!(store.find_by_dir(&copy).expect("按目录查").is_none());
        let _ = fs::remove_dir_all(home);
        let _ = fs::remove_dir_all(copy);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn register_existing_routes_missing_record_to_relink() {
        let (store, root) = temp_store("missing");
        let home = workspace_dir("missing-home", "p-400-0");
        let summary = match store.register_existing(&home).expect("登记") {
            RegisterExistingOutcome::Registered { summary } => summary,
            other => panic!("应为新登记：{other:?}"),
        };
        // 模拟主目录被搬走：记录 missing，再登记同 ID 拷贝应转重新关联。
        let _ = fs::remove_dir_all(&home);
        let copy = workspace_dir("missing-copy", "p-400-0");
        let outcome = store.register_existing(&copy).expect("登记拷贝");
        let RegisterExistingOutcome::RegistryMissing { id } = outcome else {
            panic!("应转重新关联：{outcome:?}");
        };
        assert_eq!(id, summary.id);
        let _ = fs::remove_dir_all(copy);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn register_existing_rejects_dir_registered_by_another_project() {
        let (store, root) = temp_store("in-use");
        // 占用者身份与新 tesslo.json 身份不同：目录被另一个作品占用。
        let dir = workspace_dir("in-use-occupied", "p-500-1");
        store.register_existing(&dir).expect("占用登记");
        fs::write(dir.join(META_FILE), r#"{"formatVersion":1,"projectId":"p-500-2","name":"冒名","createdAt":"","updatedAt":""}"#)
            .expect("改写身份");
        let error = store.register_existing(&dir).expect_err("占用目录拒绝");
        assert_eq!(error.code(), ProjectErrorCode::DirInUse);
        assert!(error.to_string().contains("已被作品"), "{error}");
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn register_existing_rejects_dir_without_workspace() {
        let (store, root) = temp_store("no-workspace");
        let empty = std::env::temp_dir().join(format!(
            "tesslo-register-empty-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&empty).expect("建空目录");
        // 没有 project.json：E_DIR_MISSING。
        let error = store.register_existing(&empty).expect_err("空目录拒绝");
        assert_eq!(error.code(), ProjectErrorCode::DirMissing);
        // 只放旧 .tess：E_UNSUPPORTED，文案引导改用「重新关联」。
        fs::write(empty.join("旧作品.tess"), b"legacy").expect("放旧文件");
        let error = store.register_existing(&empty).expect_err("旧格式拒绝");
        assert_eq!(error.code(), ProjectErrorCode::Unsupported);
        assert!(error.to_string().contains("重新关联"), "{error}");
        let _ = fs::remove_dir_all(empty);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn register_existing_rejects_conflict_markers_and_bad_json() {
        let (store, root) = temp_store("bad-json");
        let dir = std::env::temp_dir().join(format!(
            "tesslo-register-bad-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).expect("建目录");
        fs::write(dir.join(PROJECT_FILE), "<<<<<<< HEAD\n{}\n>>>>>>> x\n").expect("写冲突");
        let error = store.register_existing(&dir).expect_err("冲突标记拒绝");
        assert_eq!(error.code(), ProjectErrorCode::ConflictMarkers);
        fs::write(dir.join(PROJECT_FILE), "not-json").expect("写坏 JSON");
        let error = store.register_existing(&dir).expect_err("坏 JSON 拒绝");
        assert_eq!(error.code(), ProjectErrorCode::Io);
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn register_existing_identity_less_dir_gets_new_id_and_meta() {
        let (store, root) = temp_store("identity-less");
        let dir = std::env::temp_dir().join(format!(
            "tesslo-register-bare-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).expect("建目录");
        fs::write(
            dir.join(PROJECT_FILE),
            serde_json::to_vec(&empty_project("Stage")).expect("序列化"),
        )
        .expect("只放 project.json");
        let outcome = store.register_existing(&dir).expect("登记");
        let RegisterExistingOutcome::Registered { summary } = outcome else {
            panic!("应为新登记：{outcome:?}");
        };
        // 身份是新生成的，tesslo.json 已补写且与注册表一致。
        assert_ne!(summary.id, "");
        assert!(store.find_by_project_id(&summary.id).is_ok());
        let meta: ProjectMeta = read_json(&dir.join(META_FILE)).expect("补写的 tesslo.json 可读");
        assert_eq!(meta.project_id, summary.id);
        let _ = fs::remove_dir_all(dir);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn relink_rejects_dir_in_use_by_another_record() {
        let (store, root) = temp_store("relink-in-use");
        let owner = store
            .create(
                Some("占用者"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建占用者");
        let mover = store
            .create(
                Some("搬家作品"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建搬家作品");
        // 占用者转外部目录。
        let occupied = workspace_dir("relink-occupied", &owner.id);
        store.relink(&owner.id, &occupied).expect("占用者关联目录");
        // 搬家作品关联同一目录：E_DIR_IN_USE。
        let error = store
            .relink(&mover.id, &occupied)
            .expect_err("被占用目录拒绝");
        assert_eq!(error.code(), ProjectErrorCode::DirInUse);
        // 自己关联自己登记的目录：幂等成功。
        let again = store.relink(&owner.id, &occupied).expect("重关联自己");
        assert_eq!(again.id, owner.id);
        let _ = fs::remove_dir_all(occupied);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn relink_rejects_identity_mismatch() {
        let (store, root) = temp_store("relink-mismatch");
        let summary = store
            .create(
                Some("原作品"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        // 目录里 tesslo.json 的身份是别的作品：E_PROJECT_MISMATCH。
        let other = workspace_dir("mismatch", "p-900-9");
        let error = store.relink(&summary.id, &other).expect_err("身份不符拒绝");
        assert_eq!(error.code(), ProjectErrorCode::ProjectMismatch);
        assert!(error.to_string().contains("打开文件夹"), "{error}");
        // 登记不变：仍是沙箱且不 missing。
        let listed = store.list().expect("列表");
        assert_eq!(listed[0].location, ProjectLocation::Sandbox);
        // 目录未被登记（mismatch 拒绝后没有产生登记）。
        assert!(store.find_by_dir(&other).expect("按目录查").is_none());
        let _ = fs::remove_dir_all(other);
        let _ = fs::remove_dir_all(root);
    }
}

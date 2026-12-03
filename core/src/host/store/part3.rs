//! 由 `mod.rs` 拆分出来。

use super::*;

/// 校验项目 ID 是单层安全目录名。
///
/// @param value - 目录名。
/// @returns 合法时为 true。
pub fn is_safe_component(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 64
        && value
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'-')
}

/// 校验项目名。
///
/// @param name - 项目名。
/// @returns 去掉首尾空白后的名字。
pub fn validate_name(name: &str) -> Result<String, ProjectError> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.chars().count() > MAX_NAME_LEN {
        return Err(ProjectError::InvalidName(name.to_string()));
    }
    Ok(trimmed.to_string())
}

/// 数 `project.json` 的角色数（targets 排除舞台；结构异常时按 0 处理）。
///
/// @param project - `project.json`。
/// @returns 角色数。
pub fn count_sprites(project: &Value) -> u32 {
    let Some(targets) = project.get("targets").and_then(Value::as_array) else {
        return 0;
    };
    targets
        .iter()
        .filter(|target| target.get("isStage").and_then(Value::as_bool) != Some(true))
        .count() as u32
}

/// serde `skip_serializing_if`：u32 为 0 时省略（保持旧 `tesslo.json` 形状）。
///
/// @param value - 数值。
/// @returns 为 0 时 true。
pub fn is_zero_u32(value: &u32) -> bool {
    *value == 0
}

/// 生成项目 ID。
///
/// @returns `p-<毫秒>-<序号>`。
pub fn next_id() -> String {
    let millis = unix_ms();
    let sequence = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("p-{millis}-{sequence}")
}

/// 进程内自增序号。
pub static COUNTER: AtomicU64 = AtomicU64::new(0);

/// 当前 Unix 毫秒。
///
/// @returns 毫秒。
pub fn unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// 当前时间的 ISO 8601 字符串（UTC，毫秒精度）。
///
/// @returns 形如 `2026-11-30T12:34:56.789Z`。
pub fn now_iso() -> String {
    iso_from_unix_ms(unix_ms() as i64)
}

/// Unix 毫秒 → ISO 8601（UTC）。
///
/// @param millis - Unix 毫秒。
/// @returns ISO 字符串。
pub fn iso_from_unix_ms(millis: i64) -> String {
    const MS_PER_DAY: i64 = 86_400_000;
    let days = millis.div_euclid(MS_PER_DAY);
    let day_ms = millis.rem_euclid(MS_PER_DAY);
    let (year, month, day) = civil_from_days(days);
    let hour = day_ms / 3_600_000;
    let minute = day_ms / 60_000 % 60;
    let second = day_ms / 1000 % 60;
    let milli = day_ms % 1000;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{milli:03}Z")
}

/// 自 1970-01-01 起的天数 → 公历年月日（Howard Hinnant 算法）。
///
/// @param days - 天数。
/// @returns (年, 月, 日)。
pub fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = mp + if mp < 10 { 3 } else { -9 };
    (year + i64::from(month <= 2), month, day)
}

/// 读 JSON 文件。
///
/// @param path - 文件路径。
/// @returns 解析结果。
pub fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Result<T, ProjectError> {
    let text = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&text)?)
}

/// 解析 `project.json` 文本：含行首 Git 冲突标记时拒绝加载。
///
/// 冲突标记会让 JSON 解析失败成一个难以理解的语法错误；这里先给出稳定错误码
/// `E_CONFLICT_MARKERS`，UI 才能提示「请先解决冲突」。
///
/// @param text - 文件全文。
/// @returns 解析出的 JSON；含冲突标记时返回 Coded 错误。
pub fn parse_project_json(text: &str) -> Result<Value, ProjectError> {
    if crate::host::git::contains_conflict_markers(text) {
        return Err(ProjectError::Coded {
            code: ProjectErrorCode::ConflictMarkers,
            message: "project.json 含未解决的 Git 冲突标记".to_string(),
        });
    }
    Ok(serde_json::from_str(text)?)
}

/// 读取单个文件的磁盘指纹（mtime + 大小）；文件缺失或不可读时两者皆空。
///
/// @param path - 文件路径。
/// @returns 指纹。
pub fn read_file_stamp(path: &Path) -> FileStamp {
    let Ok(metadata) = fs::metadata(path) else {
        return FileStamp::default();
    };
    let mtime_ms = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|duration| duration.as_millis() as u64);
    FileStamp {
        mtime_ms,
        size: metadata.is_file().then_some(metadata.len()),
    }
}

/// 原子写 JSON（同目录临时文件 + rename）。
///
/// @param path - 目标文件。
/// @param value - JSON 值。
pub fn write_json_atomic(path: &Path, value: &Value) -> Result<(), ProjectError> {
    let text = serde_json::to_string_pretty(value)?;
    write_bytes_atomic(path, text.as_bytes())
}

/// 原子写字节。
///
/// 临时文件与目标同目录，名字带进程号、当前毫秒与进程内序号：多进程同时
/// 保存同一作品时也不撞名；写入或 rename 失败都会清理临时文件，不留半写
/// 文件。rename 前对临时文件 `sync_all()` 尽力刷盘；失败不阻断（普通崩溃
/// 仍安全，掉电一致性尽力而为）。
///
/// @param path - 目标文件。
/// @param bytes - 字节。
pub fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), ProjectError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let temp = path.with_extension(format!(
        "tesslo-tmp-{}-{}-{}",
        std::process::id(),
        unix_ms(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let write_result = write_and_rename(&temp, path, bytes);
    if write_result.is_err() {
        // 清理失败不覆盖主错误：目标文件要么是旧内容，要么是新内容，不会半截。
        let _ = fs::remove_file(&temp);
    }
    write_result
}

/// 写临时文件并 rename 到目标（`write_bytes_atomic` 的失败清理外层）。
fn write_and_rename(temp: &Path, path: &Path, bytes: &[u8]) -> Result<(), ProjectError> {
    let mut file = fs::File::create(temp)?;
    io::Write::write_all(&mut file, bytes)?;
    let _ = file.sync_all();
    drop(file);
    fs::rename(temp, path)?;
    Ok(())
}

/// 新建工程的最小 JSON（供宿主初始化用）。
///
/// @param name - 舞台名（仅作占位）。
/// @returns `project.json` 值。
pub fn empty_project(name: &str) -> Value {
    json!({
        "targets": [
            {
                "isStage": true,
                "name": name,
                "variables": {},
                "lists": {},
                "broadcasts": {},
                "blocks": {},
                "comments": {},
                "currentCostume": 0,
                "costumes": [],
                "sounds": [],
                "volume": 100,
                "layerOrder": 0,
                "tempo": 60,
                "videoTransparency": 50,
                "videoState": "on",
                "textToSpeechLanguage": null
            }
        ],
        "monitors": [],
        "extensions": [],
        "meta": {"semver": "3.0.0", "vm": "0.2.0", "agent": "Tesslo"}
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 每个测试一个独立临时库。
    fn temp_store(tag: &str) -> (ProjectStore, PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "tesslo-project-{tag}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        (ProjectStore::new(&root), root)
    }

    #[test]
    fn create_read_save_and_list() {
        let (store, root) = temp_store("crud");
        let summary = store
            .create(
                Some("我的作品"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        assert_eq!(summary.name, "我的作品");
        assert_eq!(summary.location, ProjectLocation::Sandbox);
        assert_eq!(store.list().expect("列表").len(), 1);
        let bundle = store.read(&summary.id).expect("读取");
        assert_eq!(bundle.meta.project_id, summary.id);
        assert_eq!(bundle.project["targets"][0]["isStage"], json!(true));
        let saved = store
            .save(&summary.id, empty_project("舞台"), None)
            .expect("保存");
        assert!(saved.updated_at >= summary.updated_at);
        assert_eq!(saved.location, ProjectLocation::Sandbox);
        // 保存不再写快照（历史归 Git）；旧用户目录里的 snapshots/ 保持原样。
        assert!(!root.join(&summary.id).join("snapshots").exists());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn git_managed_mark_persists_and_is_idempotent() {
        let (store, root) = temp_store("git-managed");
        let summary = store
            .create(
                Some("标记"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        let id = summary.id;

        // 默认未标记。
        let record = store
            .load_registry()
            .expect("读注册表")
            .projects
            .into_iter()
            .find(|record| record.id == id)
            .expect("记录应存在");
        assert!(!record.git_managed);

        // 标记：落注册表、摘要可返回。
        let updated = store.set_git_managed(&id, true).expect("标记");
        assert_eq!(updated.id, id);
        assert!(!updated.missing);
        let record = store
            .load_registry()
            .expect("读注册表")
            .projects
            .into_iter()
            .find(|record| record.id == id)
            .expect("记录应存在");
        assert!(record.git_managed);

        // 重复标记幂等；新建的 store 实例也读得到（持久化）。
        store.set_git_managed(&id, true).expect("重复标记");
        let reopened = ProjectStore::new(&root);
        assert!(
            reopened
                .load_registry()
                .expect("重开注册表")
                .projects
                .iter()
                .find(|record| record.id == id)
                .expect("记录应存在")
                .git_managed
        );

        // 取消标记同样幂等。
        reopened.set_git_managed(&id, false).expect("取消标记");
        reopened.set_git_managed(&id, false).expect("重复取消");
        assert!(
            !reopened
                .load_registry()
                .expect("读注册表")
                .projects
                .iter()
                .find(|record| record.id == id)
                .expect("记录应存在")
                .git_managed
        );

        // 未知 id：沿用 NotFound（宿主文本为 E_DIR_MISSING）。
        let error = reopened
            .set_git_managed("p-404-0", true)
            .expect_err("未知 id 应报错");
        assert_eq!(error.code(), ProjectErrorCode::DirMissing);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn git_managed_mark_does_not_touch_workspace() {
        let (store, root) = temp_store("git-managed-workspace");
        let summary = store
            .create(
                Some("只改注册表"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        let dir = root.join(&summary.id);
        let before = fs::read(dir.join(PROJECT_FILE)).expect("读工程");
        store.set_git_managed(&summary.id, true).expect("标记");
        assert_eq!(
            fs::read(dir.join(PROJECT_FILE)).expect("再读工程"),
            before,
            "标记不得改写作品目录文件"
        );
        assert!(!dir.join(".git").exists(), "标记不得创建 .git");
        assert!(store.git_managed_root(&summary.id).expect("读根").is_none());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn git_info_uses_upward_repository_only_when_marked() {
        let (store, root) = temp_store("git-managed-info");
        let summary = store
            .create(
                Some("上级仓库"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        // 库根就是仓库：作品目录在 <root>/<id>，自身没有 .git。
        fs::create_dir_all(root.join(".git")).expect("创建 .git 失败");
        fs::write(root.join(".git/HEAD"), "ref: refs/heads/main\n").expect("写 HEAD 失败");
        assert!(
            store.git_info(&summary.id).expect("识别").is_none(),
            "未标记不向上查找"
        );

        store.set_git_managed(&summary.id, true).expect("标记");
        let info = store
            .git_info(&summary.id)
            .expect("识别")
            .expect("应按标记识别");
        assert!(info.is_repo);
        assert!(info.managed);
        assert_eq!(info.branch.as_deref(), Some("main"));
        assert_eq!(
            store
                .git_managed_root(&summary.id)
                .expect("读根")
                .as_deref(),
            Some(
                fs::canonicalize(&root)
                    .expect("规范库根")
                    .display()
                    .to_string()
                    .as_str()
            )
        );

        // 删除仓库后标记过期：git_info 返回 None，根路径也为 None。
        fs::remove_dir_all(root.join(".git")).expect("删 .git 失败");
        assert!(store.git_info(&summary.id).expect("识别").is_none());
        assert!(store.git_managed_root(&summary.id).expect("读根").is_none());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn create_uses_default_name_and_rejects_empty_name() {
        let (store, root) = temp_store("default-name");
        let summary = store
            .create(None, empty_project("Stage"), CreateOptions::default())
            .expect("默认名创建");
        assert_eq!(summary.name, DEFAULT_PROJECT_NAME);
        assert!(matches!(
            store.create(
                Some("   "),
                empty_project("Stage"),
                CreateOptions::default()
            ),
            Err(ProjectError::InvalidName(_))
        ));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn read_rejects_conflict_markers() {
        let (store, root) = temp_store("conflict");
        let summary = store
            .create(
                Some("冲突"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        let project_path = root.join(&summary.id).join(PROJECT_FILE);
        fs::write(
            &project_path,
            "{\n<<<<<<< HEAD\n  \"targets\": []\n=======\n  \"targets\": []\n>>>>>>> theirs\n}\n",
        )
        .expect("写冲突文件");
        let error = store.read(&summary.id).expect_err("应拒绝加载");
        assert_eq!(error.code(), ProjectErrorCode::ConflictMarkers);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn git_info_and_file_stat_follow_workspace() {
        let (store, root) = temp_store("git-stat");
        let summary = store
            .create(
                Some("仓库"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        // 非仓库：git_info 为 None。
        assert!(store.git_info(&summary.id).expect("识别").is_none());
        let stat = store.file_stat(&summary.id).expect("指纹");
        assert!(stat.project.size.unwrap_or(0) > 0);
        assert!(stat.project.mtime_ms.is_some());
        // 手工造一个 .git 目录：识别为仓库并读到分支。
        let gitdir = root.join(&summary.id).join(".git");
        fs::create_dir_all(&gitdir).expect("创建 .git");
        fs::write(gitdir.join("HEAD"), "ref: refs/heads/main\n").expect("写 HEAD");
        let info = store.git_info(&summary.id).expect("识别").expect("仓库");
        assert_eq!(info.branch.as_deref(), Some("main"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rename_duplicate_and_delete() {
        let (store, root) = temp_store("ops");
        let summary = store
            .create(
                Some("原名"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        store
            .write_asset(&summary.id, "0123456789abcdef0123456789abcdef.png", b"png")
            .expect("素材");
        let renamed = store.rename(&summary.id, "新名字").expect("重命名");
        assert_eq!(renamed.name, "新名字");
        let copy = store.duplicate(&summary.id, "副本").expect("复制");
        assert_ne!(copy.id, summary.id);
        assert_eq!(store.list_assets(&copy.id).expect("素材").len(), 1);
        assert_eq!(store.list().expect("列表").len(), 2);
        store
            .delete(&copy.id, DeleteMode::RemoveContents)
            .expect("删除");
        assert_eq!(store.list().expect("列表").len(), 1);
        assert!(store.read(&copy.id).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn assets_reject_bad_names() {
        let (store, root) = temp_store("assets");
        let summary = store
            .create(
                Some("素材"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        assert!(store.read_asset(&summary.id, "../x").is_err());
        assert!(
            store
                .write_asset(&summary.id, "not-a-hash.png", b"x")
                .is_err()
        );
        store
            .write_asset(&summary.id, "0123456789abcdef0123456789abcdef.png", b"png")
            .expect("合法素材");
        assert_eq!(
            store
                .read_asset(&summary.id, "0123456789abcdef0123456789abcdef.png")
                .expect("读取"),
            b"png"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn list_reports_sprite_count() {
        let (store, root) = temp_store("sprites");
        let mut project = empty_project("Stage");
        project["targets"]
            .as_array_mut()
            .expect("targets")
            .push(json!({"isStage": false, "name": "Cat", "blocks": {}}));
        project["targets"]
            .as_array_mut()
            .expect("targets")
            .push(json!({"isStage": false, "name": "Ball", "blocks": {}}));
        let summary = store
            .create(Some("角色数"), project.clone(), CreateOptions::default())
            .expect("创建");
        let listed = store.list().expect("列表");
        assert_eq!(listed[0].sprite_count, Some(2));
        // 工程文件缺失：不阻塞列表，sprite_count 缺省。
        let dir = root.join(&summary.id);
        let _ = fs::remove_file(dir.join(PROJECT_FILE));
        let listed = store.list().expect("列表");
        assert!(listed[0].missing);
        assert_eq!(listed[0].sprite_count, None);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn duplicate_links_remix_tree() {
        let (store, root) = temp_store("remix");
        let summary = store
            .create(
                Some("母本"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        let copy = store.duplicate(&summary.id, "改编稿").expect("复制");
        let parent = store.read(&summary.id).expect("读母本");
        assert_eq!(parent.meta.remix_count, 1);
        assert_eq!(parent.meta.remix_of, None);
        let child = store.read(&copy.id).expect("读副本");
        assert_eq!(child.meta.remix_of, Some(summary.id.clone()));
        assert_eq!(child.meta.remix_count, 0);
        // 再删掉副本不影响母本的已有计数（计数只增不减，避免历史抖动）。
        store
            .delete(&copy.id, DeleteMode::RemoveContents)
            .expect("删除副本");
        let parent = store.read(&summary.id).expect("再读母本");
        assert_eq!(parent.meta.remix_count, 1);
        let _ = fs::remove_dir_all(root);
    }

    /// 每个外部目录测试一个独立空目录。
    fn temp_custom_dir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "tesslo-custom-{tag}-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir_all(&dir).expect("建外部目录");
        dir
    }

    #[test]
    fn create_external_claims_empty_dir() {
        let (store, root) = temp_store("external");
        let custom = temp_custom_dir("create");
        let summary = store
            .create(
                Some("外部作品"),
                empty_project("Stage"),
                CreateOptions {
                    custom_dir: Some(&custom),
                },
            )
            .expect("外部创建");
        assert_eq!(summary.location, ProjectLocation::External);
        assert!(!summary.missing);
        // 工作区文件写进了外部目录，而不是库根。
        assert!(custom.join(PROJECT_FILE).is_file());
        assert!(custom.join(META_FILE).is_file());
        assert!(custom.join(ASSETS_DIR).is_dir());
        assert!(!root.join(&summary.id).exists());
        let listed = store.list().expect("列表");
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].location, ProjectLocation::External);
        // 保存也写外部目录。
        store
            .save(&summary.id, empty_project("舞台"), None)
            .expect("保存");
        assert!(custom.join(PROJECT_FILE).is_file());
        let _ = fs::remove_dir_all(custom);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn create_rejects_non_empty_custom_dir() {
        let (store, root) = temp_store("external-nonempty");
        let custom = temp_custom_dir("nonempty");
        fs::write(custom.join("occupied.txt"), b"occupied").expect("占位文件");
        let error = store
            .create(
                Some("外部作品"),
                empty_project("Stage"),
                CreateOptions {
                    custom_dir: Some(&custom),
                },
            )
            .expect_err("非空目录必须拒绝");
        assert_eq!(error.code(), ProjectErrorCode::DirNotEmpty);
        // 展示文本是中文诊断（稳定码由宿主层加前缀）。
        assert!(error.to_string().contains("自定义目录必须是空目录"));
        // 拒绝后不产生注册记录。
        assert!(store.list().expect("列表").is_empty());
        let _ = fs::remove_dir_all(custom);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn external_missing_when_dir_gone() {
        let (store, root) = temp_store("missing-dir");
        let custom = temp_custom_dir("gone");
        let summary = store
            .create(
                Some("被删目录"),
                empty_project("Stage"),
                CreateOptions {
                    custom_dir: Some(&custom),
                },
            )
            .expect("外部创建");
        assert!(!store.list().expect("列表")[0].missing);
        let _ = fs::remove_dir_all(&custom);
        let listed = store.list().expect("列表");
        assert!(listed[0].missing);
        // 目录没了：读取报稳定错误码。
        assert_eq!(
            store.read(&summary.id).unwrap_err().code(),
            ProjectErrorCode::Io
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn external_missing_when_workspace_unreadable() {
        let (store, root) = temp_store("missing-workspace");
        let custom = temp_custom_dir("unreadable");
        let summary = store
            .create(
                Some("半截目录"),
                empty_project("Stage"),
                CreateOptions {
                    custom_dir: Some(&custom),
                },
            )
            .expect("外部创建");
        // 刚创建未保存：目录在但工程没了不算 missing（master savedOnce 语义）。
        let _ = fs::remove_file(custom.join(PROJECT_FILE));
        assert!(!store.list().expect("列表")[0].missing);
        // 保存一次后（saved_once = true），工作区不可读即 missing。
        store
            .save(&summary.id, empty_project("舞台"), None)
            .expect("保存");
        let _ = fs::remove_file(custom.join(PROJECT_FILE));
        let listed = store.list().expect("列表");
        assert!(listed[0].missing);
        let _ = fs::remove_dir_all(custom);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn relink_keeps_identity_and_claims_dir() {
        let (store, root) = temp_store("relink");
        let old = temp_custom_dir("old");
        let summary = store
            .create(
                Some("搬家作品"),
                empty_project("Stage"),
                CreateOptions {
                    custom_dir: Some(&old),
                },
            )
            .expect("外部创建");
        let original_created_at = {
            let bundle = store.read(&summary.id).expect("读取");
            bundle.meta.created_at.clone()
        };
        store
            .write_asset(&summary.id, "0123456789abcdef0123456789abcdef.png", b"png")
            .expect("素材");
        // 模拟目录被搬走：目录消失 → missing。
        let moved = temp_custom_dir("moved");
        let _ = fs::remove_dir_all(&old);
        assert!(store.list().expect("列表")[0].missing);
        // 新目录里只有 project.json（无 tesslo.json）：认领并按注册表补元数据。
        fs::write(
            moved.join(PROJECT_FILE),
            serde_json::to_vec(&empty_project("Stage")).expect("序列化"),
        )
        .expect("放工程文件");
        let relinked = store.relink(&summary.id, &moved).expect("重新关联");
        assert_eq!(relinked.id, summary.id);
        assert_eq!(relinked.location, ProjectLocation::External);
        assert!(!relinked.missing);
        assert!(relinked.sprite_count == Some(0));
        // 身份不变：projectId 与 createdAt 与原目录一致。
        let bundle = store.read(&summary.id).expect("读取");
        assert_eq!(bundle.meta.project_id, summary.id);
        assert_eq!(bundle.meta.created_at, original_created_at);
        // 素材目录也指向新目录。
        store
            .write_asset(&summary.id, "ffffffffffffffffffffffffffffffff.png", b"new")
            .expect("新目录写素材");
        assert!(
            moved
                .join(ASSETS_DIR)
                .join("ffffffffffffffffffffffffffffffff.png")
                .is_file()
        );
        let _ = fs::remove_dir_all(moved);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn relink_rejects_dir_without_workspace() {
        let (store, root) = temp_store("relink-empty");
        let summary = store
            .create(
                Some("普通作品"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        let empty = temp_custom_dir("empty");
        // 目录里既无 project.json 也无 .tess：E_DIR_MISSING。
        let error = store.relink(&summary.id, &empty).expect_err("空目录拒绝");
        assert_eq!(error.code(), ProjectErrorCode::DirMissing);
        // 旧 .tess 单文件目录：容器损坏（不是 zip）时按解析失败报 E_IO；
        // 合法 STORE 容器的解包见 relink_legacy_test。
        fs::write(empty.join("我的作品.tess"), b"legacy").expect("放旧文件");
        let error = store.relink(&summary.id, &empty).expect_err("损坏容器拒绝");
        assert_eq!(error.code(), ProjectErrorCode::Io);
        // 失败后登记不变：仍是沙箱且不 missing。
        let listed = store.list().expect("列表");
        assert_eq!(listed[0].location, ProjectLocation::Sandbox);
        assert!(!listed[0].missing);
        let _ = fs::remove_dir_all(empty);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn delete_keeps_sandbox_dir_when_keep_dir() {
        let (store, root) = temp_store("delete-keep");
        let summary = store
            .create(
                Some("留目录"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        let dir = root.join(&summary.id);
        store
            .delete(&summary.id, DeleteMode::KeepDir)
            .expect("删登记");
        assert!(store.list().expect("列表").is_empty());
        assert!(dir.is_dir());
        assert!(dir.join(PROJECT_FILE).is_file());
        // 登记已删：读取按 NotFound 报缺失码。
        assert_eq!(
            store.read(&summary.id).unwrap_err().code(),
            ProjectErrorCode::DirMissing
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn delete_external_clears_contents_but_keeps_folder() {
        let (store, root) = temp_store("delete-external");
        let custom = temp_custom_dir("clear");
        let summary = store
            .create(
                Some("外部删除"),
                empty_project("Stage"),
                CreateOptions {
                    custom_dir: Some(&custom),
                },
            )
            .expect("外部创建");
        fs::write(custom.join("顺手.txt"), b"x").expect("用户文件");
        // 不勾选（KeepDir）：登记删除，目录与内容全保留。
        store
            .delete(&summary.id, DeleteMode::KeepDir)
            .expect("只删登记");
        assert!(custom.join(PROJECT_FILE).is_file());
        assert!(custom.join("顺手.txt").is_file());
        // 重新登记后勾选删除（RemoveContents）：内容清空、文件夹保留。
        let again = store
            .create(
                Some("外部删除"),
                empty_project("Stage"),
                CreateOptions {
                    custom_dir: Some(&custom),
                },
            )
            .expect_err("内容仍在时目录非空");
        assert_eq!(again.code(), ProjectErrorCode::DirNotEmpty);
        // 内容保留时无法重建登记：手工清掉内容（模拟用户清空）后重建。
        let _ = fs::remove_dir_all(&custom);
        let _ = fs::create_dir_all(&custom);
        let summary = store
            .create(
                Some("外部删除"),
                empty_project("Stage"),
                CreateOptions {
                    custom_dir: Some(&custom),
                },
            )
            .expect("重建登记");
        store
            .delete(&summary.id, DeleteMode::RemoveContents)
            .expect("勾选删除");
        assert!(!custom.join(PROJECT_FILE).exists());
        assert!(!custom.join(META_FILE).exists());
        assert!(custom.is_dir());
        assert!(store.list().expect("列表").is_empty());
        let _ = fs::remove_dir_all(custom);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn delete_external_no_auth_keeps_registration() {
        let (store, root) = temp_store("delete-noauth");
        let custom = temp_custom_dir("locked");
        let summary = store
            .create(
                Some("锁定目录"),
                empty_project("Stage"),
                CreateOptions {
                    custom_dir: Some(&custom),
                },
            )
            .expect("外部创建");
        // 目录去掉写权限模拟无权限清空（macOS/Linux 有效）。
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&custom, fs::Permissions::from_mode(0o555)).expect("设只读");
        }
        #[cfg(not(unix))]
        {
            let mut permissions = fs::metadata(&custom).expect("元数据").permissions();
            permissions.set_readonly(true);
            fs::set_permissions(&custom, permissions).expect("设只读");
        }
        let error = store
            .delete(&summary.id, DeleteMode::RemoveContents)
            .expect_err("无权限清空拒绝");
        assert_eq!(error.code(), ProjectErrorCode::NoAuth);
        // 不删登记：列表仍在且不 missing（目录还在）。
        let listed = store.list().expect("列表");
        assert_eq!(listed.len(), 1);
        assert!(!listed[0].missing);
        // 恢复权限，正常删除并清理。
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&custom, fs::Permissions::from_mode(0o755)).expect("恢复权限");
        }
        #[cfg(not(unix))]
        {
            let mut permissions = fs::metadata(&custom).expect("元数据").permissions();
            permissions.set_readonly(false);
            fs::set_permissions(&custom, permissions).expect("恢复权限");
        }
        store
            .delete(&summary.id, DeleteMode::RemoveContents)
            .expect("恢复后删除");
        assert!(custom.is_dir());
        assert!(store.list().expect("列表").is_empty());
        let _ = fs::remove_dir_all(custom);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn write_asset_skips_existing_non_empty_file() {
        let (store, root) = temp_store("asset-skip");
        let summary = store
            .create(
                Some("素材跳过"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        let name = "0123456789abcdef0123456789abcdef.png";
        store
            .write_asset(&summary.id, name, b"original")
            .expect("首次写入");
        // 同名非 0 字节素材跳过：内容保持不变。
        store
            .write_asset(&summary.id, name, b"changed")
            .expect("跳过不报错");
        assert_eq!(
            store.read_asset(&summary.id, name).expect("读取"),
            b"original"
        );
        // 0 字节同名文件不跳过：重新写入。
        let dir = root.join(&summary.id).join(ASSETS_DIR);
        fs::write(dir.join(name), b"").expect("清空素材");
        store
            .write_asset(&summary.id, name, b"refilled")
            .expect("补写");
        assert_eq!(
            store.read_asset(&summary.id, name).expect("读取"),
            b"refilled"
        );
        // duplicate 的副本素材目录为空，逐条写入不受跳过策略影响。
        store
            .write_asset(&summary.id, "ffffffffffffffffffffffffffffffff.png", b"logo")
            .expect("第二个素材");
        let copy = store.duplicate(&summary.id, "副本").expect("复制");
        assert_eq!(store.list_assets(&copy.id).expect("素材").len(), 2);
        assert_eq!(
            store.read_asset(&copy.id, name).expect("读副本素材"),
            b"refilled"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn write_asset_ignores_empty_bytes() {
        let (store, root) = temp_store("asset-empty");
        let summary = store
            .create(
                Some("空素材"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        let name = "0123456789abcdef0123456789abcdef.png";
        store
            .write_asset(&summary.id, name, b"")
            .expect("0 字节素材忽略");
        assert!(
            !root.join(&summary.id).join(ASSETS_DIR).join(name).exists(),
            "0 字节素材不应落盘"
        );
        assert!(store.list_assets(&summary.id).expect("素材").is_empty());
        // 有内容时照常写入（空字节不是「已存在」的替代品）。
        store
            .write_asset(&summary.id, name, b"png")
            .expect("正常写入");
        assert_eq!(store.read_asset(&summary.id, name).expect("读取"), b"png");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn atomic_write_leaves_no_temp_files() {
        let (_, root) = temp_store("atomic-ok");
        fs::create_dir_all(&root).expect("建目录");
        let target = root.join(PROJECT_FILE);
        write_json_atomic(&target, &json!({"a": 1})).expect("首次写");
        write_json_atomic(&target, &json!({"a": 2})).expect("覆盖写");
        let text = fs::read_to_string(&target).expect("读目标");
        assert!(text.contains("\"a\": 2"), "{text}");
        let names = list_file_names(&root);
        assert_eq!(names, vec![PROJECT_FILE.to_string()], "不应残留临时文件");
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn atomic_write_cleans_temp_when_rename_fails() {
        let (_, root) = temp_store("atomic-fail");
        fs::create_dir_all(&root).expect("建目录");
        // 目标路径是目录：rename 文件到目录失败，触发临时文件清理。
        let target = root.join("blocked.json");
        fs::create_dir_all(&target).expect("建同名目录");
        assert!(write_bytes_atomic(&target, b"x").is_err());
        let names = list_file_names(&root);
        assert_eq!(names, vec!["blocked.json".to_string()], "临时文件必须清理");
        let _ = fs::remove_dir_all(root);
    }

    /// 列出目录顶层的文件名（排序，断言用）。
    fn list_file_names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .expect("列目录")
            .map(|entry| {
                entry
                    .expect("目录条目")
                    .file_name()
                    .to_string_lossy()
                    .to_string()
            })
            .collect();
        names.sort();
        names
    }

    #[test]
    fn liked_and_views_persist_in_meta() {
        let (store, root) = temp_store("social");
        let summary = store
            .create(
                Some("互动"),
                empty_project("Stage"),
                CreateOptions::default(),
            )
            .expect("创建");
        let meta = store.set_liked(&summary.id, true).expect("点赞");
        assert!(meta.liked);
        let meta = store.record_view(&summary.id).expect("浏览 1");
        assert_eq!(meta.views, 1);
        let meta = store.record_view(&summary.id).expect("浏览 2");
        assert_eq!(meta.views, 2);
        // 重读确认已落盘。
        let bundle = store.read(&summary.id).expect("读取");
        assert!(bundle.meta.liked);
        assert_eq!(bundle.meta.views, 2);
        store.set_liked(&summary.id, false).expect("取消点赞");
        let bundle = store.read(&summary.id).expect("再读取");
        assert!(!bundle.meta.liked);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn error_codes_are_stable() {
        assert_eq!(ProjectErrorCode::NoAuth.as_str(), "E_NO_AUTH");
        assert_eq!(ProjectErrorCode::DirMissing.as_str(), "E_DIR_MISSING");
        assert_eq!(ProjectErrorCode::DirNotEmpty.as_str(), "E_DIR_NOT_EMPTY");
        assert_eq!(ProjectErrorCode::Cancelled.as_str(), "E_CANCELLED");
        assert_eq!(ProjectErrorCode::Io.as_str(), "E_IO");
        assert_eq!(ProjectErrorCode::Invalid.as_str(), "E_INVALID");
        assert_eq!(ProjectErrorCode::Unsupported.as_str(), "E_UNSUPPORTED");
        // 现有错误变体归一到稳定码。
        assert_eq!(
            ProjectError::InvalidId("X".to_string()).code(),
            ProjectErrorCode::Invalid
        );
        assert_eq!(
            ProjectError::NotFound("p-1".to_string()).code(),
            ProjectErrorCode::DirMissing
        );
        // 序列化位置字符串与 master 一致。
        assert_eq!(
            serde_json::to_value(ProjectLocation::External).expect("序列化"),
            json!("external")
        );
        assert_eq!(
            serde_json::to_value(ProjectLocation::Sandbox).expect("序列化"),
            json!("sandbox")
        );
    }

    #[test]
    fn count_sprites_skips_stage() {
        let project = json!({"targets": [
            {"isStage": true, "name": "Stage"},
            {"isStage": false, "name": "A"}
        ]});
        assert_eq!(count_sprites(&project), 1);
        assert_eq!(count_sprites(&json!({"targets": []})), 0);
        assert_eq!(count_sprites(&json!({})), 0);
    }

    #[test]
    fn unsafe_ids_are_rejected() {
        let (store, root) = temp_store("ids");
        assert!(matches!(
            store.read("../etc"),
            Err(ProjectError::InvalidId(_))
        ));
        assert!(matches!(
            store.read("UPPER"),
            Err(ProjectError::InvalidId(_))
        ));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn iso_format_matches_expected() {
        assert_eq!(iso_from_unix_ms(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            iso_from_unix_ms(1_796_042_096_123),
            "2026-11-30T12:34:56.123Z"
        );
    }
}

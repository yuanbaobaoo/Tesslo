//! 由 `mod.rs` 拆分出来。

use super::*;

/// 校验项目 ID / 快照 ID 是单层安全目录名。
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

/// 生成快照目录名（按字典序即时间序）。
///
/// @returns 目录名。
pub fn next_snapshot_id() -> String {
    let millis = unix_ms();
    let sequence = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("s-{millis:013}-{sequence:04}")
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
/// @param path - 目标文件。
/// @param bytes - 字节。
pub fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), ProjectError> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let temp = path.with_extension(format!(
        "tesslo-tmp-{}",
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::write(&temp, bytes)?;
    if let Err(error) = fs::rename(&temp, path) {
        let _ = fs::remove_file(&temp);
        return Err(ProjectError::Io(error));
    }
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
            .create("我的作品", empty_project("Stage"))
            .expect("创建");
        assert_eq!(summary.name, "我的作品");
        assert_eq!(store.list().expect("列表").len(), 1);
        let bundle = store.read(&summary.id).expect("读取");
        assert_eq!(bundle.meta.project_id, summary.id);
        assert_eq!(bundle.project["targets"][0]["isStage"], json!(true));
        let saved = store
            .save(&summary.id, empty_project("舞台"), None)
            .expect("保存");
        assert!(saved.updated_at >= summary.updated_at);
        assert_eq!(store.list_snapshots(&summary.id).expect("快照").len(), 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn rename_duplicate_and_delete() {
        let (store, root) = temp_store("ops");
        let summary = store.create("原名", empty_project("Stage")).expect("创建");
        store
            .write_asset(&summary.id, "0123456789abcdef0123456789abcdef.png", b"png")
            .expect("素材");
        let renamed = store.rename(&summary.id, "新名字").expect("重命名");
        assert_eq!(renamed.name, "新名字");
        let copy = store.duplicate(&summary.id, "副本").expect("复制");
        assert_ne!(copy.id, summary.id);
        assert_eq!(store.list_assets(&copy.id).expect("素材").len(), 1);
        assert_eq!(store.list().expect("列表").len(), 2);
        store.delete(&copy.id).expect("删除");
        assert_eq!(store.list().expect("列表").len(), 1);
        assert!(store.read(&copy.id).is_err());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn assets_reject_bad_names() {
        let (store, root) = temp_store("assets");
        let summary = store.create("素材", empty_project("Stage")).expect("创建");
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
    fn snapshots_are_listed_newest_first() {
        let (store, root) = temp_store("snapshots");
        let summary = store.create("快照", empty_project("Stage")).expect("创建");
        store
            .save(&summary.id, empty_project("舞台"), None)
            .expect("保存 1");
        store
            .save(&summary.id, empty_project("舞台 2"), None)
            .expect("保存 2");
        let snapshots = store.list_snapshots(&summary.id).expect("快照列表");
        assert_eq!(snapshots.len(), 2);
        assert!(snapshots[0].id > snapshots[1].id);
        let project = store
            .read_snapshot(&summary.id, &snapshots[0].id)
            .expect("读快照");
        assert!(project["targets"].is_array());
        assert!(store.read_snapshot(&summary.id, "../x").is_err());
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
        let summary = store.create("角色数", project.clone()).expect("创建");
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
        let summary = store.create("母本", empty_project("Stage")).expect("创建");
        let copy = store.duplicate(&summary.id, "改编稿").expect("复制");
        let parent = store.read(&summary.id).expect("读母本");
        assert_eq!(parent.meta.remix_count, 1);
        assert_eq!(parent.meta.remix_of, None);
        let child = store.read(&copy.id).expect("读副本");
        assert_eq!(child.meta.remix_of, Some(summary.id.clone()));
        assert_eq!(child.meta.remix_count, 0);
        // 再删掉副本不影响母本的已有计数（计数只增不减，避免历史抖动）。
        store.delete(&copy.id).expect("删除副本");
        let parent = store.read(&summary.id).expect("再读母本");
        assert_eq!(parent.meta.remix_count, 1);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn liked_and_views_persist_in_meta() {
        let (store, root) = temp_store("social");
        let summary = store.create("互动", empty_project("Stage")).expect("创建");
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

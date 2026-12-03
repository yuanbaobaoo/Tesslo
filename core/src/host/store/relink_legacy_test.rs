//! 旧 `.tess` 目录重新关联的集成测试：真实临时目录 + 内存 zip 夹具。

use super::relink_legacy::{LegacyCandidate, find_candidate, install_files, read_container};
use super::zip_store::fixtures::store_zip;
use super::*;

/// 合法素材成员名。
const ASSET_NAME: &str = "0123456789abcdef0123456789abcdef.png";
/// 容器里的工程 JSON（与 `empty_project` 不同，便于确认来自容器）。
const CONTAINER_PROJECT: &[u8] = br#"{"targets":[],"monitors":[],"extensions":[]}"#;

/// 每个测试一个独立临时目录。
fn temp_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!(
        "tesslo-relink-{tag}-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).expect("建测试目录");
    dir
}

/// 每个测试一个独立临时库。
fn temp_store(tag: &str) -> (ProjectStore, PathBuf) {
    let root = std::env::temp_dir().join(format!(
        "tesslo-relink-store-{tag}-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    (ProjectStore::new(&root), root)
}

/// 组装一个旧 `.tess` 容器字节。
fn legacy_tess(project_id: &str, with_meta: bool, assets: &[(&str, &[u8])]) -> Vec<u8> {
    let mut members: Vec<(String, Vec<u8>)> =
        vec![(PROJECT_FILE.to_string(), CONTAINER_PROJECT.to_vec())];
    if with_meta {
        members.push((META_FILE.to_string(), legacy_meta(project_id)));
    }
    for (name, bytes) in assets {
        members.push(((*name).to_string(), bytes.to_vec()));
    }
    let refs: Vec<(&str, &[u8])> = members
        .iter()
        .map(|(name, bytes)| (name.as_str(), bytes.as_slice()))
        .collect();
    store_zip(&refs)
}

/// 容器 `tesslo.json` 的固定字节（测试里复用它构造「内容相同」文件）。
fn legacy_meta(project_id: &str) -> Vec<u8> {
    format!(
        r#"{{"formatVersion":1,"projectId":"{project_id}","name":"旧作品","createdAt":"2026-01-01T00:00:00.000Z","updatedAt":"2026-01-01T00:00:00.000Z"}}"#
    )
    .into_bytes()
}

/// 断言目录里没有解包临时目录残留。
fn assert_no_temp_dir(dir: &Path) {
    for entry in fs::read_dir(dir).expect("列目录") {
        let name = entry.expect("目录条目").file_name();
        let name = name.to_string_lossy();
        assert!(
            !name.starts_with(".tess-relink-tmp-"),
            "临时目录未清理：{name}"
        );
    }
}

#[test]
fn relink_unpacks_legacy_tess_and_keeps_container() {
    let (store, root) = temp_store("legacy-ok");
    let summary = store
        .create(
            Some("旧作品"),
            empty_project("Stage"),
            CreateOptions::default(),
        )
        .expect("创建");
    let dir = temp_dir("legacy-ok");
    let tess = legacy_tess(&summary.id, true, &[(ASSET_NAME, b"png")]);
    fs::write(dir.join("旧作品.tess"), &tess).expect("放容器");

    let relinked = store.relink(&summary.id, &dir).expect("重新关联");
    assert_eq!(relinked.id, summary.id);
    assert_eq!(relinked.location, ProjectLocation::External);
    assert!(!relinked.missing);

    // 解包产物：工程可解析、素材就位、原 .tess 保留。
    let text = fs::read_to_string(dir.join(PROJECT_FILE)).expect("project.json");
    parse_project_json(&text).expect("工程 JSON 合法");
    assert_eq!(
        fs::read(dir.join(ASSETS_DIR).join(ASSET_NAME)).expect("素材"),
        b"png"
    );
    assert_eq!(
        fs::read(dir.join("旧作品.tess")).expect("原容器"),
        tess,
        "原 .tess 必须保留不动"
    );
    assert_no_temp_dir(&dir);

    // 身份沿用记录，位置切到 external 并写回注册表。
    let bundle = store.read(&summary.id).expect("读取");
    assert_eq!(bundle.meta.project_id, summary.id);
    let listed = store.list().expect("列表");
    assert_eq!(listed[0].location, ProjectLocation::External);
    assert!(!listed[0].missing);

    let _ = fs::remove_dir_all(dir);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn relink_without_tesslo_meta_uses_registry_identity() {
    let (store, root) = temp_store("legacy-no-meta");
    let summary = store
        .create(
            Some("补身份"),
            empty_project("Stage"),
            CreateOptions::default(),
        )
        .expect("创建");
    let original = store.read(&summary.id).expect("读原作品").meta;
    let dir = temp_dir("legacy-no-meta");
    fs::write(dir.join("旧.tess"), legacy_tess(&summary.id, false, &[])).expect("放容器");

    store.relink(&summary.id, &dir).expect("重新关联");
    let meta: ProjectMeta = read_json(&dir.join(META_FILE)).expect("补写的 tesslo.json");
    assert_eq!(meta.project_id, summary.id);
    assert_eq!(
        meta.created_at, original.created_at,
        "createdAt 必须沿用记录"
    );
    assert_eq!(meta.name, original.name);

    let _ = fs::remove_dir_all(dir);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn relink_rejects_multiple_legacy_containers() {
    let (store, root) = temp_store("legacy-multi");
    let summary = store
        .create(
            Some("多个容器"),
            empty_project("Stage"),
            CreateOptions::default(),
        )
        .expect("创建");
    let dir = temp_dir("legacy-multi");
    fs::write(dir.join("a.tess"), b"a").expect("放容器 a");
    fs::write(dir.join("b.tess"), b"b").expect("放容器 b");

    let error = store.relink(&summary.id, &dir).expect_err("多个容器应拒绝");
    assert_eq!(error.code(), ProjectErrorCode::Invalid);
    assert!(error.to_string().contains("多个 .tess"), "{error}");
    // 不写任何文件，登记保持沙箱。
    assert!(!dir.join(PROJECT_FILE).exists());
    assert!(!dir.join(META_FILE).exists());
    assert_no_temp_dir(&dir);
    assert_eq!(
        store.list().expect("列表")[0].location,
        ProjectLocation::Sandbox
    );

    let _ = fs::remove_dir_all(dir);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn relink_rejects_conflicting_asset_and_writes_nothing() {
    let (store, root) = temp_store("legacy-conflict");
    let summary = store
        .create(
            Some("素材冲突"),
            empty_project("Stage"),
            CreateOptions::default(),
        )
        .expect("创建");
    let dir = temp_dir("legacy-conflict");
    fs::write(
        dir.join("旧.tess"),
        legacy_tess(&summary.id, true, &[(ASSET_NAME, b"new")]),
    )
    .expect("放容器");
    fs::create_dir_all(dir.join(ASSETS_DIR)).expect("建素材目录");
    fs::write(dir.join(ASSETS_DIR).join(ASSET_NAME), b"old").expect("放冲突素材");

    let error = store.relink(&summary.id, &dir).expect_err("冲突应拒绝");
    assert_eq!(error.code(), ProjectErrorCode::Invalid);
    assert!(error.to_string().contains(ASSET_NAME), "{error}");
    // 不覆盖用户文件，也不落任何其它文件。
    assert_eq!(
        fs::read(dir.join(ASSETS_DIR).join(ASSET_NAME)).expect("读冲突素材"),
        b"old"
    );
    assert!(!dir.join(PROJECT_FILE).exists());
    assert!(!dir.join(META_FILE).exists());
    assert_no_temp_dir(&dir);

    let _ = fs::remove_dir_all(dir);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn relink_skips_identical_existing_files() {
    let (store, root) = temp_store("legacy-skip");
    let summary = store
        .create(
            Some("相同内容"),
            empty_project("Stage"),
            CreateOptions::default(),
        )
        .expect("创建");
    let dir = temp_dir("legacy-skip");
    fs::write(
        dir.join("旧.tess"),
        legacy_tess(&summary.id, true, &[(ASSET_NAME, b"same")]),
    )
    .expect("放容器");
    // 目录里已有内容相同的 tesslo.json 与素材：安装时跳过而不是报冲突。
    fs::write(dir.join(META_FILE), legacy_meta(&summary.id)).expect("写相同元数据");
    fs::create_dir_all(dir.join(ASSETS_DIR)).expect("建素材目录");
    fs::write(dir.join(ASSETS_DIR).join(ASSET_NAME), b"same").expect("写相同素材");

    store
        .relink(&summary.id, &dir)
        .expect("相同内容应跳过并成功");
    assert!(dir.join(PROJECT_FILE).is_file(), "缺失的工程仍需写入");
    assert_eq!(
        fs::read(dir.join(ASSETS_DIR).join(ASSET_NAME)).expect("素材"),
        b"same"
    );
    assert_no_temp_dir(&dir);

    let _ = fs::remove_dir_all(dir);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn relink_rejects_legacy_identity_mismatch() {
    let (store, root) = temp_store("legacy-mismatch");
    let summary = store
        .create(
            Some("原作品"),
            empty_project("Stage"),
            CreateOptions::default(),
        )
        .expect("创建");
    let dir = temp_dir("legacy-mismatch");
    fs::write(dir.join("别人的.tess"), legacy_tess("p-other-9", true, &[])).expect("放容器");

    let error = store.relink(&summary.id, &dir).expect_err("身份不符应拒绝");
    assert_eq!(error.code(), ProjectErrorCode::ProjectMismatch);
    assert!(!dir.join(PROJECT_FILE).exists());
    assert!(!dir.join(META_FILE).exists());

    let _ = fs::remove_dir_all(dir);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn install_failure_rolls_back_and_cleans_temp() {
    let dir = temp_dir("legacy-fail");
    let files = vec![
        (PathBuf::from(PROJECT_FILE), b"{}".to_vec()),
        (PathBuf::from(META_FILE), b"{}".to_vec()),
    ];
    // 注入：第一个 rename 成功后失败，验证回滚 + 临时目录清理。
    let error = install_files(&dir, files, Some(1)).expect_err("注入失败");
    assert_eq!(error.code(), ProjectErrorCode::Io);
    assert!(!dir.join(PROJECT_FILE).exists(), "已就位文件必须回滚");
    assert!(!dir.join(META_FILE).exists());
    assert_no_temp_dir(&dir);
    let _ = fs::remove_dir_all(dir);
}

#[test]
fn read_container_rejects_unknown_member_and_bad_project() {
    let dir = temp_dir("legacy-bad");
    let path = dir.join("bad.tess");

    fs::write(
        &path,
        store_zip(&[(PROJECT_FILE, b"{}"), ("notes.txt", b"x")]),
    )
    .expect("写未知成员容器");
    let error = read_container(&path).expect_err("未知成员应拒绝");
    assert_eq!(error.code(), ProjectErrorCode::Invalid);
    assert!(error.to_string().contains("notes.txt"), "{error}");

    fs::write(&path, store_zip(&[(PROJECT_FILE, b"not-json")])).expect("写坏工程");
    assert_eq!(
        read_container(&path).expect_err("坏 JSON").code(),
        ProjectErrorCode::Io
    );

    fs::write(&path, store_zip(&[(META_FILE, b"{}")])).expect("写缺工程容器");
    assert_eq!(
        read_container(&path).expect_err("缺 project.json").code(),
        ProjectErrorCode::Io
    );

    let _ = fs::remove_dir_all(dir);
}

#[test]
fn candidate_counts_tess_files() {
    let dir = temp_dir("legacy-candidate");
    assert!(matches!(
        find_candidate(&dir).expect("扫描空目录"),
        LegacyCandidate::None
    ));
    fs::write(dir.join("A.TESS"), b"a").expect("写大写扩展名");
    assert!(matches!(
        find_candidate(&dir).expect("扫描单容器"),
        LegacyCandidate::Single(_)
    ));
    fs::write(dir.join("b.tess"), b"b").expect("写第二个");
    assert!(matches!(
        find_candidate(&dir).expect("扫描多容器"),
        LegacyCandidate::Multiple(names) if names.len() == 2
    ));
    let _ = fs::remove_dir_all(dir);
}

#[test]
#[ignore = "端到端：手工运行（真实 /tmp 目录 + 宿主 relink + 工程解析）"]
fn e2e_relink_legacy_directory_in_tmp() {
    let (store, root) = temp_store("legacy-e2e");
    let summary = store
        .create(
            Some("端到端"),
            empty_project("Stage"),
            CreateOptions::default(),
        )
        .expect("创建");
    let dir = std::env::temp_dir().join(format!(
        "tesslo-storerelink-e2e-{}-{}",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).expect("建 /tmp 目录");
    // 可选真实样例：设置 `TESSLO_LEGACY_TESS_SAMPLE` 指向 JSZip 等第三方
    // 生成的 .tess，验证本解析器对真实产物的兼容性（样例需含 project.json）。
    let tess = match std::env::var_os("TESSLO_LEGACY_TESS_SAMPLE") {
        Some(path) => fs::read(path).expect("读入外部 .tess 样例"),
        None => legacy_tess(&summary.id, true, &[(ASSET_NAME, b"png")]),
    };
    fs::write(dir.join("端到端.tess"), tess).expect("放容器");
    store.relink(&summary.id, &dir).expect("重新关联");
    let text = fs::read_to_string(dir.join(PROJECT_FILE)).expect("project.json");
    parse_project_json(&text).expect("工程解析通过");
    assert!(dir.join(ASSETS_DIR).join(ASSET_NAME).is_file());
    let _ = fs::remove_dir_all(dir);
    let _ = fs::remove_dir_all(root);
}

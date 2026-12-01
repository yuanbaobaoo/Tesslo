//! 项目库实现：注册表、目录工作区、快照与素材。
//!
//! 所有写操作先落临时文件再 `rename`，中途崩溃不会留下半截 JSON；
//! 保存前的旧版本会进 `snapshots/`，只保留最近若干份。

use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tesslo_assets::is_valid_name;

/// `tesslo.json` 当前格式版本（与 `packages/formats` 的
/// `TESS_FORMAT_VERSION` 对齐）。
pub const FORMAT_VERSION: u32 = 1;

/// 注册表文件名。
const REGISTRY_FILE: &str = "library.json";
/// 项目元数据文件名。
const META_FILE: &str = "tesslo.json";
/// 工程文件名。
const PROJECT_FILE: &str = "project.json";
/// 素材目录。
const ASSETS_DIR: &str = "assets";
/// 快照目录。
const SNAPSHOTS_DIR: &str = "snapshots";
/// 快照保留数量。
const SNAPSHOT_KEEP: usize = 10;
/// 项目名长度上限。
const MAX_NAME_LEN: usize = 120;

/// 项目操作错误。
#[derive(Debug, thiserror::Error)]
pub enum ProjectError {
    /// 项目 ID 非法。
    #[error("项目 ID 非法：{0}")]
    InvalidId(String),
    /// 项目名非法。
    #[error("项目名非法：{0}")]
    InvalidName(String),
    /// 项目不存在。
    #[error("项目不存在：{0}")]
    NotFound(String),
    /// 快照不存在。
    #[error("快照不存在：{0}")]
    SnapshotNotFound(String),
    /// 素材名非法。
    #[error("素材名非法：{0}")]
    InvalidAsset(String),
    /// JSON 结构错误。
    #[error("项目文件解析失败：{0}")]
    Json(#[from] serde_json::Error),
    /// 素材操作错误。
    #[error("素材操作失败：{0}")]
    Asset(#[from] tesslo_assets::AssetError),
    /// 文件系统错误。
    #[error("项目文件操作失败：{0}")]
    Io(#[from] io::Error),
}

/// 项目元数据（`tesslo.json`）。
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMeta {
    /// 格式版本。
    pub format_version: u32,
    /// 项目 ID（与目录名一致）。
    pub project_id: String,
    /// 项目名。
    pub name: String,
    /// 创建时间（ISO 8601）。
    pub created_at: String,
    /// 更新时间（ISO 8601）。
    pub updated_at: String,
    /// 封面（dataURI）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<String>,
    /// 作者。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub author: Option<String>,
    /// 操作说明（详情页"说明"tab 展示；旧项目可缺省）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instructions: Option<String>,
    /// 是否点赞（本地社交状态；旧项目可缺省）。
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub liked: bool,
    /// 本地浏览计数（每次进详情页 +1；旧项目可缺省）。
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub views: u32,
    /// 母项目 ID（由 `duplicate` 复制而来；原创作品缺省）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remix_of: Option<String>,
    /// 由本作品复制（改编）出的作品数。
    #[serde(default, skip_serializing_if = "is_zero_u32")]
    pub remix_count: u32,
}

/// 列表页用的摘要。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSummary {
    /// 项目 ID。
    pub id: String,
    /// 项目名。
    pub name: String,
    /// 更新时间。
    pub updated_at: String,
    /// 存储位置（本 crate 只产出 sandbox）。
    pub location: String,
    /// 工程文件是否缺失。
    pub missing: bool,
    /// 是否收藏。
    pub favorite: bool,
    /// 封面。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thumbnail: Option<String>,
    /// 角色数（`project.json` 的 targets 去掉舞台；工程缺失时缺省）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sprite_count: Option<u32>,
}

/// 读取到的工程内容。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectBundle {
    /// 元数据。
    pub meta: ProjectMeta,
    /// 纯净 `project.json`。
    pub project: Value,
}

/// 快照条目。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectSnapshot {
    /// 快照 ID。
    pub id: String,
    /// 快照时间（ISO 8601）。
    pub updated_at: String,
}

/// 注册表记录。
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Record {
    /// 项目 ID。
    id: String,
    /// 项目名（缓存）。
    name: String,
    /// 更新时间（缓存）。
    updated_at: String,
    /// 是否收藏。
    #[serde(default)]
    favorite: bool,
}

/// 注册表文件。
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Registry {
    /// 项目记录。
    #[serde(default)]
    projects: Vec<Record>,
}

/// 一个目录根下的项目库。
#[derive(Debug, Clone)]
pub struct ProjectStore {
    /// 库根目录。
    root: PathBuf,
}

impl ProjectStore {
    /// 打开（必要时创建）项目库。
    ///
    /// @param root - 库根目录。
    /// @returns 项目库。
    pub fn new(root: impl Into<PathBuf>) -> Self {
        Self { root: root.into() }
    }

    /// 库根目录。
    ///
    /// @returns 目录路径。
    pub fn root(&self) -> &Path {
        &self.root
    }

    /// 列出项目（注册表顺序；工程文件缺失时 `missing` 为 true）。
    ///
    /// @returns 摘要列表。
    pub fn list(&self) -> Result<Vec<ProjectSummary>, ProjectError> {
        let registry = self.load_registry()?;
        let mut summaries = Vec::with_capacity(registry.projects.len());
        for record in registry.projects {
            let dir = self.project_dir(&record.id)?;
            let project_path = dir.join(PROJECT_FILE);
            let missing = !project_path.is_file();
            let meta = read_json::<ProjectMeta>(&dir.join(META_FILE)).ok();
            let thumbnail = meta.as_ref().and_then(|meta| meta.thumbnail.clone());
            // 列表页的"N 个角色"：数 project.json 的 targets，排除舞台。
            // 单个工程读不出来不阻塞整个列表。
            let sprite_count = read_json::<Value>(&project_path)
                .ok()
                .map(|project| count_sprites(&project));
            summaries.push(ProjectSummary {
                id: record.id,
                name: record.name,
                updated_at: record.updated_at,
                location: "sandbox".to_string(),
                missing,
                favorite: record.favorite,
                thumbnail,
                sprite_count,
            });
        }
        Ok(summaries)
    }

    /// 新建项目。
    ///
    /// @param name - 项目名。
    /// @param project - 纯净 `project.json`。
    /// @returns 新项目摘要。
    pub fn create(&self, name: &str, project: Value) -> Result<ProjectSummary, ProjectError> {
        let name = validate_name(name)?;
        let id = next_id();
        let now = now_iso();
        let dir = self.project_dir(&id)?;
        fs::create_dir_all(dir.join(ASSETS_DIR))?;
        let meta = ProjectMeta {
            format_version: FORMAT_VERSION,
            project_id: id.clone(),
            name: name.clone(),
            created_at: now.clone(),
            updated_at: now.clone(),
            thumbnail: None,
            author: None,
            instructions: None,
            liked: false,
            views: 0,
            remix_of: None,
            remix_count: 0,
        };
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        write_json_atomic(&dir.join(PROJECT_FILE), &project)?;
        let mut registry = self.load_registry()?;
        registry.projects.push(Record {
            id: id.clone(),
            name,
            updated_at: now.clone(),
            favorite: false,
        });
        self.save_registry(&registry)?;
        Ok(ProjectSummary {
            id,
            name: meta.name,
            updated_at: now,
            location: "sandbox".to_string(),
            missing: false,
            favorite: false,
            thumbnail: None,
            sprite_count: Some(count_sprites(&project)),
        })
    }

    /// 读取项目。
    ///
    /// @param id - 项目 ID。
    /// @returns 元数据与工程 JSON。
    pub fn read(&self, id: &str) -> Result<ProjectBundle, ProjectError> {
        let dir = self.project_dir(id)?;
        let meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        let project: Value = read_json(&dir.join(PROJECT_FILE))?;
        Ok(ProjectBundle { meta, project })
    }

    /// 保存工程（先给旧版本拍快照，再原子写）。
    ///
    /// @param id - 项目 ID。
    /// @param project - 纯净 `project.json`。
    /// @param thumbnail - 可选封面。
    /// @returns 更新后的摘要。
    pub fn save(
        &self,
        id: &str,
        project: Value,
        thumbnail: Option<String>,
    ) -> Result<ProjectSummary, ProjectError> {
        let dir = self.project_dir(id)?;
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        if dir.join(PROJECT_FILE).is_file() {
            self.snapshot(id)?;
        }
        let now = now_iso();
        meta.updated_at = now.clone();
        if thumbnail.is_some() {
            meta.thumbnail = thumbnail;
        }
        write_json_atomic(&dir.join(PROJECT_FILE), &project)?;
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        let mut registry = self.load_registry()?;
        if let Some(record) = registry.projects.iter_mut().find(|record| record.id == id) {
            record.updated_at = now.clone();
        }
        self.save_registry(&registry)?;
        Ok(ProjectSummary {
            id: meta.project_id,
            name: meta.name,
            updated_at: now,
            location: "sandbox".to_string(),
            missing: false,
            favorite: registry
                .projects
                .iter()
                .find(|record| record.id == id)
                .map(|record| record.favorite)
                .unwrap_or(false),
            thumbnail: meta.thumbnail,
            sprite_count: Some(count_sprites(&project)),
        })
    }

    /// 重命名。
    ///
    /// @param id - 项目 ID。
    /// @param name - 新名字。
    /// @returns 更新后的摘要。
    pub fn rename(&self, id: &str, name: &str) -> Result<ProjectSummary, ProjectError> {
        let name = validate_name(name)?;
        let dir = self.project_dir(id)?;
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        meta.name = name.clone();
        meta.updated_at = now_iso();
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        let mut registry = self.load_registry()?;
        if let Some(record) = registry.projects.iter_mut().find(|record| record.id == id) {
            record.name = name.clone();
            record.updated_at = meta.updated_at.clone();
        }
        self.save_registry(&registry)?;
        Ok(ProjectSummary {
            id: id.to_string(),
            name,
            updated_at: meta.updated_at,
            location: "sandbox".to_string(),
            missing: false,
            favorite: false,
            thumbnail: meta.thumbnail,
            sprite_count: read_json::<Value>(&dir.join(PROJECT_FILE))
                .ok()
                .map(|project| count_sprites(&project)),
        })
    }

    /// 复制项目。
    ///
    /// 副本 `remix_of` 指向源项目，源项目 `remix_count` 加一：详情页的
    /// "改编"统计与改编树由这条链接驱动（作品详情页约定）。
    ///
    /// @param id - 源项目 ID。
    /// @param new_name - 新项目名。
    /// @returns 新项目摘要。
    pub fn duplicate(&self, id: &str, new_name: &str) -> Result<ProjectSummary, ProjectError> {
        let bundle = self.read(id)?;
        let summary = self.create(new_name, bundle.project.clone())?;
        let new_dir = self.project_dir(&summary.id)?;
        for name in self.list_assets(id)? {
            let bytes = self.read_asset(id, &name)?;
            self.write_asset(&summary.id, &name, &bytes)?;
        }
        // 保留源项目的封面、作者与说明；改编链接只在副本上登记。
        let mut meta = bundle.meta;
        meta.project_id = summary.id.clone();
        meta.name = summary.name.clone();
        meta.created_at = now_iso();
        meta.updated_at = meta.created_at.clone();
        meta.liked = false;
        meta.views = 0;
        meta.remix_count = 0;
        meta.remix_of = Some(id.to_string());
        write_json_atomic(&new_dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        // 源项目的改编计数 +1（不动 updated_at：这是元数据变化，不是内容更新）。
        let mut source_meta: ProjectMeta = read_json(&self.project_dir(id)?.join(META_FILE))?;
        source_meta.remix_count += 1;
        write_json_atomic(
            &self.project_dir(id)?.join(META_FILE),
            &serde_json::to_value(&source_meta)?,
        )?;
        Ok(summary)
    }

    /// 点赞 / 取消点赞（详情页操作行；状态存 `tesslo.json`）。
    ///
    /// @param id - 项目 ID。
    /// @param liked - 是否点赞。
    /// @returns 更新后的元数据。
    pub fn set_liked(&self, id: &str, liked: bool) -> Result<ProjectMeta, ProjectError> {
        let dir = self.project_dir(id)?;
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        meta.liked = liked;
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        Ok(meta)
    }

    /// 记一次浏览（每次进详情页调用；计数存 `tesslo.json`）。
    ///
    /// @param id - 项目 ID。
    /// @returns 更新后的元数据（含新的浏览计数）。
    pub fn record_view(&self, id: &str) -> Result<ProjectMeta, ProjectError> {
        let dir = self.project_dir(id)?;
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        meta.views = meta.views.saturating_add(1);
        write_json_atomic(&dir.join(META_FILE), &serde_json::to_value(&meta)?)?;
        Ok(meta)
    }

    /// 删除项目（连同快照与素材）。
    ///
    /// @param id - 项目 ID。
    pub fn delete(&self, id: &str) -> Result<(), ProjectError> {
        let dir = self.project_dir(id)?;
        if !dir.is_dir() {
            return Err(ProjectError::NotFound(id.to_string()));
        }
        fs::remove_dir_all(&dir)?;
        let mut registry = self.load_registry()?;
        registry.projects.retain(|record| record.id != id);
        self.save_registry(&registry)?;
        Ok(())
    }

    /// 收藏 / 取消收藏。
    ///
    /// @param id - 项目 ID。
    /// @param favorite - 是否收藏。
    /// @returns 更新后的摘要。
    pub fn set_favorite(&self, id: &str, favorite: bool) -> Result<ProjectSummary, ProjectError> {
        let dir = self.project_dir(id)?;
        if !dir.is_dir() {
            return Err(ProjectError::NotFound(id.to_string()));
        }
        let mut registry = self.load_registry()?;
        let Some(record) = registry.projects.iter_mut().find(|record| record.id == id) else {
            return Err(ProjectError::NotFound(id.to_string()));
        };
        record.favorite = favorite;
        // 摘要里的封面来自 tesslo.json，不能硬编码 None（与 list 同一约定）。
        let thumbnail = read_json::<ProjectMeta>(&dir.join(META_FILE))
            .ok()
            .and_then(|meta| meta.thumbnail);
        let summary = ProjectSummary {
            id: record.id.clone(),
            name: record.name.clone(),
            updated_at: record.updated_at.clone(),
            location: "sandbox".to_string(),
            missing: !dir.join(PROJECT_FILE).is_file(),
            favorite,
            thumbnail,
            sprite_count: read_json::<Value>(&dir.join(PROJECT_FILE))
                .ok()
                .map(|project| count_sprites(&project)),
        };
        self.save_registry(&registry)?;
        Ok(summary)
    }

    /// 列出一个项目的素材名。
    ///
    /// @param id - 项目 ID。
    /// @returns 素材名列表。
    pub fn list_assets(&self, id: &str) -> Result<Vec<String>, ProjectError> {
        let dir = self.project_dir(id)?.join(ASSETS_DIR);
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(ProjectError::Io(error)),
        };
        let mut names = Vec::new();
        for entry in entries {
            let entry = entry?;
            if !entry.file_type()?.is_file() {
                continue;
            }
            let Some(name) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if is_valid_name(&name) {
                names.push(name);
            }
        }
        names.sort();
        Ok(names)
    }

    /// 读取素材。
    ///
    /// @param id - 项目 ID。
    /// @param name - 素材名。
    /// @returns 字节。
    pub fn read_asset(&self, id: &str, name: &str) -> Result<Vec<u8>, ProjectError> {
        if !is_valid_name(name) {
            return Err(ProjectError::InvalidAsset(name.to_string()));
        }
        let path = self.project_dir(id)?.join(ASSETS_DIR).join(name);
        Ok(fs::read(path)?)
    }

    /// 写入素材。
    ///
    /// @param id - 项目 ID。
    /// @param name - 素材名。
    /// @param bytes - 字节。
    pub fn write_asset(&self, id: &str, name: &str, bytes: &[u8]) -> Result<(), ProjectError> {
        if !is_valid_name(name) {
            return Err(ProjectError::InvalidAsset(name.to_string()));
        }
        let dir = self.project_dir(id)?.join(ASSETS_DIR);
        fs::create_dir_all(&dir)?;
        write_bytes_atomic(&dir.join(name), bytes)?;
        Ok(())
    }

    /// 拍一份快照（保存前调用；保留最近 `SNAPSHOT_KEEP` 份）。
    ///
    /// @param id - 项目 ID。
    pub fn snapshot(&self, id: &str) -> Result<(), ProjectError> {
        let dir = self.project_dir(id)?;
        let source = dir.join(PROJECT_FILE);
        if !source.is_file() {
            return Ok(());
        }
        let snapshots = dir.join(SNAPSHOTS_DIR);
        fs::create_dir_all(&snapshots)?;
        let snapshot_id = next_snapshot_id();
        let target = snapshots.join(&snapshot_id);
        fs::create_dir_all(&target)?;
        let mut meta: ProjectMeta = read_json(&dir.join(META_FILE))?;
        meta.updated_at = now_iso();
        write_json_atomic(&target.join(META_FILE), &serde_json::to_value(&meta)?)?;
        fs::copy(&source, target.join(PROJECT_FILE))?;
        let mut ids: Vec<String> = fs::read_dir(&snapshots)?
            .filter_map(Result::ok)
            .filter(|entry| entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false))
            .filter_map(|entry| entry.file_name().to_str().map(str::to_owned))
            .collect();
        ids.sort();
        while ids.len() > SNAPSHOT_KEEP {
            let oldest = ids.remove(0);
            let _ = fs::remove_dir_all(snapshots.join(oldest));
        }
        Ok(())
    }

    /// 列出快照（新的在前）。
    ///
    /// @param id - 项目 ID。
    /// @returns 快照列表。
    pub fn list_snapshots(&self, id: &str) -> Result<Vec<ProjectSnapshot>, ProjectError> {
        let dir = self.project_dir(id)?.join(SNAPSHOTS_DIR);
        let entries = match fs::read_dir(&dir) {
            Ok(entries) => entries,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(ProjectError::Io(error)),
        };
        let mut snapshots = Vec::new();
        for entry in entries {
            let entry = entry?;
            if !entry.file_type()?.is_dir() {
                continue;
            }
            let Some(snapshot_id) = entry.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            let meta: ProjectMeta = match read_json(&entry.path().join(META_FILE)) {
                Ok(meta) => meta,
                Err(_) => continue,
            };
            snapshots.push(ProjectSnapshot {
                id: snapshot_id,
                updated_at: meta.updated_at,
            });
        }
        snapshots.sort_by(|left, right| right.id.cmp(&left.id));
        Ok(snapshots)
    }

    /// 读取快照的工程 JSON。
    ///
    /// @param id - 项目 ID。
    /// @param snapshot_id - 快照 ID。
    /// @returns 快照里的 `project.json`。
    pub fn read_snapshot(&self, id: &str, snapshot_id: &str) -> Result<Value, ProjectError> {
        if !is_safe_component(snapshot_id) {
            return Err(ProjectError::SnapshotNotFound(snapshot_id.to_string()));
        }
        let path = self
            .project_dir(id)?
            .join(SNAPSHOTS_DIR)
            .join(snapshot_id)
            .join(PROJECT_FILE);
        if !path.is_file() {
            return Err(ProjectError::SnapshotNotFound(snapshot_id.to_string()));
        }
        read_json(&path)
    }

    /// 项目目录路径（校验 ID，防逃逸）。
    ///
    /// @param id - 项目 ID。
    /// @returns 目录路径。
    fn project_dir(&self, id: &str) -> Result<PathBuf, ProjectError> {
        if !is_safe_component(id) {
            return Err(ProjectError::InvalidId(id.to_string()));
        }
        Ok(self.root.join(id))
    }

    /// 读注册表；文件缺失时视为空库。
    ///
    /// @returns 注册表。
    fn load_registry(&self) -> Result<Registry, ProjectError> {
        let path = self.root.join(REGISTRY_FILE);
        if !path.is_file() {
            return Ok(Registry::default());
        }
        read_json(&path)
    }

    /// 原子写注册表。
    ///
    /// @param registry - 注册表。
    fn save_registry(&self, registry: &Registry) -> Result<(), ProjectError> {
        fs::create_dir_all(&self.root)?;
        write_json_atomic(
            &self.root.join(REGISTRY_FILE),
            &serde_json::to_value(registry)?,
        )
    }
}

/// 校验项目 ID / 快照 ID 是单层安全目录名。
///
/// @param value - 目录名。
/// @returns 合法时为 true。
fn is_safe_component(value: &str) -> bool {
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
fn validate_name(name: &str) -> Result<String, ProjectError> {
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
fn count_sprites(project: &Value) -> u32 {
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
fn is_zero_u32(value: &u32) -> bool {
    *value == 0
}

/// 生成项目 ID。
///
/// @returns `p-<毫秒>-<序号>`。
fn next_id() -> String {
    let millis = unix_ms();
    let sequence = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("p-{millis}-{sequence}")
}

/// 生成快照目录名（按字典序即时间序）。
///
/// @returns 目录名。
fn next_snapshot_id() -> String {
    let millis = unix_ms();
    let sequence = COUNTER.fetch_add(1, Ordering::Relaxed);
    format!("s-{millis:013}-{sequence:04}")
}

/// 进程内自增序号。
static COUNTER: AtomicU64 = AtomicU64::new(0);

/// 当前 Unix 毫秒。
///
/// @returns 毫秒。
fn unix_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_millis() as u64)
        .unwrap_or(0)
}

/// 当前时间的 ISO 8601 字符串（UTC，毫秒精度）。
///
/// @returns 形如 `2026-11-30T12:34:56.789Z`。
fn now_iso() -> String {
    iso_from_unix_ms(unix_ms() as i64)
}

/// Unix 毫秒 → ISO 8601（UTC）。
///
/// @param millis - Unix 毫秒。
/// @returns ISO 字符串。
fn iso_from_unix_ms(millis: i64) -> String {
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
fn civil_from_days(days: i64) -> (i64, i64, i64) {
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
fn read_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Result<T, ProjectError> {
    let text = fs::read_to_string(path)?;
    Ok(serde_json::from_str(&text)?)
}

/// 原子写 JSON（同目录临时文件 + rename）。
///
/// @param path - 目标文件。
/// @param value - JSON 值。
fn write_json_atomic(path: &Path, value: &Value) -> Result<(), ProjectError> {
    let text = serde_json::to_string_pretty(value)?;
    write_bytes_atomic(path, text.as_bytes())
}

/// 原子写字节。
///
/// @param path - 目标文件。
/// @param bytes - 字节。
fn write_bytes_atomic(path: &Path, bytes: &[u8]) -> Result<(), ProjectError> {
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

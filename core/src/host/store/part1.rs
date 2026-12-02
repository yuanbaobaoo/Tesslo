//! 由 `mod.rs` 拆分出来。

use super::*;

/// `tesslo.json` 当前格式版本（与 `packages/formats` 的
/// `TESS_FORMAT_VERSION` 对齐）。
pub const FORMAT_VERSION: u32 = 1;

/// 注册表文件名。
pub const REGISTRY_FILE: &str = "library.json";

/// 项目元数据文件名。
pub const META_FILE: &str = "tesslo.json";

/// 工程文件名。
pub const PROJECT_FILE: &str = "project.json";

/// 素材目录。
pub const ASSETS_DIR: &str = "assets";

/// 快照目录。
pub const SNAPSHOTS_DIR: &str = "snapshots";

/// 快照保留数量。
pub const SNAPSHOT_KEEP: usize = 10;

/// 项目名长度上限。
pub const MAX_NAME_LEN: usize = 120;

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
    Asset(#[from] crate::host::assets::AssetError),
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
pub struct Record {
    /// 项目 ID。
    pub id: String,
    /// 项目名（缓存）。
    pub name: String,
    /// 更新时间（缓存）。
    pub updated_at: String,
    /// 是否收藏。
    #[serde(default)]
    pub favorite: bool,
}

/// 注册表文件。
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Registry {
    /// 项目记录。
    #[serde(default)]
    pub projects: Vec<Record>,
}

/// 一个目录根下的项目库。
#[derive(Debug, Clone)]
pub struct ProjectStore {
    /// 库根目录。
    pub root: PathBuf,
}

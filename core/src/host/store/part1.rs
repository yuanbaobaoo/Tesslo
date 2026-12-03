//! 由 `mod.rs` 拆分出来。

use super::*;
use std::fmt;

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

/// 旧版单文件工作区扩展名（relink 识别用；本 crate 无 zip 能力，不认领）。
pub const LEGACY_TESS_EXT: &str = ".tess";

/// 新建项目未指定名称时的默认名（与 master 文案一致）。
pub const DEFAULT_PROJECT_NAME: &str = "我的作品";

/// 项目名长度上限。
pub const MAX_NAME_LEN: usize = 120;

/// 项目存储位置（与 master 的 `location` 字段同名同值）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProjectLocation {
    /// 库内沙箱目录（`<库根>/<id>/`）。
    #[default]
    Sandbox,
    /// 用户自定义外部目录（路径登记在注册表 `dir` 字段）。
    External,
}

impl ProjectLocation {
    /// 稳定文本（序列化与 UI 展示共用，不得改名）。
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Sandbox => "sandbox",
            Self::External => "external",
        }
    }
}

/// 项目库稳定错误码（与 master 同名；宿主层文本化为 `[码] 文本`，
/// UI 层按码映射文案，码值是协议字段不得改名）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ProjectErrorCode {
    /// 外部目录授权失效 / 无权限操作（清空目录失败等）。
    NoAuth,
    /// 项目目录缺失（被删 / 移动 / 无可认领工作区 → relink 流程）。
    DirMissing,
    /// 自定义目录必须为空目录。
    DirNotEmpty,
    /// 用户在系统选择器里取消（不是错误，UI 不提示）。
    Cancelled,
    /// 读写失败（目录不可读 / 磁盘满 / 解析失败）。
    Io,
    /// 参数非法（ID / 项目名 / 素材名）。
    Invalid,
    /// 当前实现不支持该能力（旧 `.tess` 认领等）。
    Unsupported,
    /// `project.json` 含未解决的 Git 冲突标记（拒绝加载）。
    ConflictMarkers,
    /// 目录已被另一个作品登记（register_existing / relink 共用）。
    DirInUse,
    /// 目录里的作品身份与记录不一致（relink 应改走「打开已有目录」）。
    ProjectMismatch,
}

impl ProjectErrorCode {
    /// 稳定码文本。
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NoAuth => "E_NO_AUTH",
            Self::DirMissing => "E_DIR_MISSING",
            Self::DirNotEmpty => "E_DIR_NOT_EMPTY",
            Self::Cancelled => "E_CANCELLED",
            Self::Io => "E_IO",
            Self::Invalid => "E_INVALID",
            Self::Unsupported => "E_UNSUPPORTED",
            Self::ConflictMarkers => "E_CONFLICT_MARKERS",
            Self::DirInUse => "E_DIR_IN_USE",
            Self::ProjectMismatch => "E_PROJECT_MISMATCH",
        }
    }
}

impl fmt::Display for ProjectErrorCode {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(self.as_str())
    }
}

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
    /// 带稳定错误码的业务失败（自定义目录 / relink / 删除分流）。
    #[error("{message}")]
    Coded {
        /// 稳定错误码。
        code: ProjectErrorCode,
        /// 中文诊断信息。
        message: String,
    },
}

impl ProjectError {
    /// 归一到稳定错误码（宿主层文本化与 UI 文案映射的唯一入口）。
    pub fn code(&self) -> ProjectErrorCode {
        match self {
            Self::InvalidId(_) | Self::InvalidName(_) | Self::InvalidAsset(_) => {
                ProjectErrorCode::Invalid
            }
            Self::NotFound(_) => ProjectErrorCode::DirMissing,
            Self::Json(_) | Self::Asset(_) | Self::Io(_) => ProjectErrorCode::Io,
            Self::Coded { code, .. } => *code,
        }
    }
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
    /// 存储位置（序列化为 `sandbox` / `external`）。
    pub location: ProjectLocation,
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

/// 单个文件的磁盘指纹（mtime + 大小；文件缺失时两者皆空）。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileStamp {
    /// 修改时间（Unix 毫秒）；文件缺失时缺省。
    pub mtime_ms: Option<u64>,
    /// 文件字节数；文件缺失时缺省。
    pub size: Option<u64>,
}

/// 作品文件的磁盘指纹：外部改动检测的比对基线。
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectFileStat {
    /// `project.json` 的指纹。
    pub project: FileStamp,
    /// `tesslo.json` 的指纹。
    pub meta: FileStamp,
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
    /// 存储位置（旧记录缺省 sandbox）。
    #[serde(default)]
    pub location: ProjectLocation,
    /// 外部目录路径（location = external 时有效；旧记录缺省）。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub dir: Option<String>,
    /// 创建时间缓存（missing 后 relink 保留身份用；旧记录缺省空字符串）。
    #[serde(default)]
    pub created_at: String,
    /// 是否已保存过工作区（external 的 missing 判定用；旧记录缺省 false）。
    #[serde(default)]
    pub saved_once: bool,
    /// 用户显式标记「由 Git 管理」（作品目录自身无 `.git`，仓库在上级目录）。
    #[serde(default)]
    pub git_managed: bool,
}

/// 注册表文件。
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Registry {
    /// 项目记录。
    #[serde(default)]
    pub projects: Vec<Record>,
}

/// 新建项目的位置选项。
#[derive(Clone, Copy, Debug, Default)]
pub struct CreateOptions<'a> {
    /// 自定义外部目录（绝对路径）；`None` = 库内沙箱。目录必须存在且为空。
    pub custom_dir: Option<&'a Path>,
}

/// 删除项目的模式（沙箱 / 外部目录的行为分流）。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum DeleteMode {
    /// 只删登记：沙箱保留目录，外部保留目录与内容。
    KeepDir,
    /// 沙箱删除整个目录；外部清空目录内容但保留文件夹本身。
    RemoveContents,
}

/// 一个目录根下的项目库。
#[derive(Debug, Clone)]
pub struct ProjectStore {
    /// 库根目录。
    pub root: PathBuf,
}

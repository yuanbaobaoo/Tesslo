//! 宿主能力：项目库、素材寻址与 Scratch Link 协议。
//!
//! 唯一做文件/网络 IO 的部分，只在原生构建里编译（wasm32 不包含本模块）。
//!
//! 布局与现有宿主一致（`docs/archive/p1-works.md` v5）：
//!
//! ```text
//! <root>/
//! ├─ library.json              # 注册表（列表页的缓存）
//! └─ <id>/
//!    ├─ tesslo.json            # 项目元数据
//!    ├─ project.json           # 纯净 Scratch 工程
//!    └─ assets/<md5.ext>       # 内容寻址素材
//! ```
//!
//! 项目库只做文件与元数据，不解析/校验 `project.json` 的积木语义；
//! 编解码在 `packages/runtime/src/formats`，运行语义在引擎模块。

pub mod assets;
pub mod git;
pub mod git_merge;
pub mod git_merge_validate;
pub mod git_ops;
pub mod git_parse;
pub mod link;

mod store;

pub use git::GitInfo;
pub use store::{
    CreateOptions, DeleteMode, FORMAT_VERSION, FileStamp, ProjectBundle, ProjectError,
    ProjectErrorCode, ProjectFileStat, ProjectLocation, ProjectMeta, ProjectStore, ProjectSummary,
    RegisterExistingOutcome, empty_project,
};

//! 项目库：目录即工程、注册表、快照与素材工作区。
//!
//! 布局与现有宿主一致（`docs/plans/P1-works.md` v5）：
//!
//! ```text
//! <root>/
//! ├─ library.json              # 注册表（列表页的缓存）
//! └─ <id>/
//!    ├─ tesslo.json            # 项目元数据
//!    ├─ project.json           # 纯净 Scratch 工程
//!    ├─ assets/<md5.ext>       # 内容寻址素材
//!    └─ snapshots/<id>/        # 保存前的快照（保留最近若干份）
//! ```
//!
//! 本 crate 只做文件与元数据，不解析/校验 `project.json` 的积木语义；
//! 编解码在 `packages/formats`，运行语义在 `packages/core`。

mod store;

pub use store::{
    FORMAT_VERSION, ProjectBundle, ProjectError, ProjectMeta, ProjectSnapshot, ProjectStore,
    ProjectSummary, empty_project,
};

//! 宿主能力：项目库、素材寻址与 Scratch Link 协议。
//!
//! 唯一做文件/网络 IO 的部分，只在原生构建里编译（wasm32 不包含本模块）。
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
//! 项目库只做文件与元数据，不解析/校验 `project.json` 的积木语义；
//! 编解码在 `packages/runtime/src/formats`，运行语义在引擎模块。

pub mod assets;
pub mod link;

mod store;

pub use store::{
    FORMAT_VERSION, ProjectBundle, ProjectError, ProjectMeta, ProjectSnapshot, ProjectStore,
    ProjectSummary, empty_project,
};

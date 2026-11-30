//! Tesslo 自研运行引擎（核心）。
//!
//! 边界（`docs/plans/P3-engine.md` §技术设计：自研运行引擎）：
//! - 语义靠**移植**：原语与 `Cast` 逐条对照 scratch-vm，差分测试守。
//! - 执行靠**自研**：项目模型、线程、调度、编译执行体都在这里。
//! - 表现留在 JS：渲染、积木编辑器、扩展本体由宿主回调驱动。
//!
//! 本 crate 不依赖 JS 运行时，可原生编译（CLI / `cargo test`）与
//! wasm32 编译（ArkWeb）。

#![deny(unsafe_op_in_unsafe_fn)]

pub mod compiler;
pub mod frame;
pub mod model;
pub mod primitives;
pub mod scheduler;
pub mod value;

pub use scheduler::runtime::{ExtensionHost, OnePassClock, Runtime, TickClock};

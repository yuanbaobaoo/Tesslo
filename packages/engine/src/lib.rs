//! Tesslo 运行引擎：模型 / 调度 / 原语 / 编译 / 渲染 / 积木 / 画板 / SVG /
//! 音频，以及对外唯一的 wasm ABI 出口。
//!
//! 边界（`docs/plans/P3-engine.md`）：语义靠移植（逐条对照 scratch-vm，差分
//! 测试守），执行靠自研（模型、线程、调度、编译执行体）；表现留在宿主。
//! 本 crate 不做文件 IO，也不依赖 JS 运行时：原生可 `cargo test`，wasm32 以
//! `cdylib` 产出页面直载的核心。

#![deny(unsafe_op_in_unsafe_fn)]

pub mod abi;
pub mod audio;
pub mod blocks;
pub mod compiler;
pub mod frame;
pub mod model;
pub mod paint;
pub mod primitives;
pub mod render;
pub mod scheduler;
pub mod svg;
pub mod value;

pub use scheduler::runtime::{ExtensionHost, OnePassClock, Runtime, TickClock};

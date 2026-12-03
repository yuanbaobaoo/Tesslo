//! 引擎语义：项目模型、调度、原语、编译、帧协议、渲染与各类出口。
//!
//! 这一层不碰文件与网络，wasm32 与原生都能编译；宿主能力在同级 `host` 模块，
//! 只在原生构建里存在。
pub mod audio;
pub mod blocks;
pub mod compiler;
pub mod frame;
pub mod model;
pub mod music;
pub mod paint;
pub mod primitives;
pub mod render;
pub mod scheduler;
pub mod svg;
pub mod value;

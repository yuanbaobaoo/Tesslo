//! 素材库：Scratch 的内容寻址（`md5.ext`）、读写与多根查找。
//!
//! 素材名只由内容决定：扩展名保留原文件类型，主干是 32 位小写 md5。
//! 库内文件按平铺目录存放（`<root>/<md5>.<ext>`），与官方 `md5.ext`
//! 约定一致；项目工作区的 `assets/` 也使用同一命名。
//!
//! 边界：本 crate 只做字节与命名，不解析 SVG / 图片 / 音频；渲染器与
//! 音频模块各自消费字节。

mod name;
mod store;

pub use name::{is_valid_name, md5_hex, name_for};
pub use store::{AssetError, AssetRoots, AssetStore};

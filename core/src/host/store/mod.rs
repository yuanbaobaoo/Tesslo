//! 项目库实现：注册表、目录工作区、快照与素材。
//!
//! 所有写操作先落临时文件再 `rename`，中途崩溃不会留下半截 JSON；
//! 保存前的旧版本会进 `snapshots/`，只保留最近若干份。

pub(crate) use std::fs;
pub(crate) use std::io;
pub(crate) use std::path::{Path, PathBuf};
pub(crate) use std::sync::atomic::{AtomicU64, Ordering};

pub(crate) use crate::host::assets::is_valid_name;
pub(crate) use serde::{Deserialize, Serialize};
pub(crate) use serde_json::{Value, json};

mod part1;
mod part2;
mod part3;
pub use part1::*;

// part2 只有内部条目，不需要再导出
pub use part3::*;

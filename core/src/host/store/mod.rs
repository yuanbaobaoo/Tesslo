//! 项目库实现：注册表、目录工作区与素材。
//!
//! 所有写操作先落临时文件再 `rename`，中途崩溃不会留下半截 JSON；
//! 保存只写 `tesslo.json` / `project.json` / `assets/`，历史版本归用户自己的 Git。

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
mod part4;
mod relink_legacy;
mod zip_store;

#[cfg(test)]
mod relink_legacy_test;
#[cfg(test)]
mod zip_store_test;
pub use part1::*;

// part2 只有内部条目，不需要再导出
pub use part3::*;
pub use part4::RegisterExistingOutcome;

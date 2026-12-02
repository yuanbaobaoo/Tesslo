//! `project.json` → 运行时模型。
//!
//! 边界原则（.agent/rust-rules.md 5.4）：`serde` 的 typed DTO 只接结构固定的字段；
//! `inputs` / `fields` / 变量值是异构结构，允许在这一层用
//! `serde_json::Value`，转换完就不再进业务层。

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use indexmap::IndexMap;
use serde::Deserialize;
use serde_json::Value as JsonValue;
use thiserror::Error;

use crate::engine::model::blocks::{Block, BlockContainer, Field, Input, Mutation};
use crate::engine::model::target::{Costume, Globals, ScratchList, Sound, Target, Variable};
use crate::engine::value::Value;

/// 加载失败的原因。
#[derive(Debug, Error)]
pub enum LoadError {
    /// JSON 本身不合法或结构与 DTO 不符。
    #[error("project.json 解析失败：{0}")]
    Json(#[from] serde_json::Error),
    /// 没有 `targets`。
    #[error("project.json 缺少 targets")]
    MissingTargets,
    /// 没有舞台。
    #[error("缺少舞台（isStage 为 true 的目标）")]
    MissingStage,
    /// 目标 ID 重复。
    #[error("重复的目标 ID：{0}")]
    DuplicateTarget(String),
}

/// 一个可运行的项目。
#[derive(Clone, Debug)]
pub struct Project {
    /// 全部目标（按 `project.json` 顺序，舞台通常在前）。
    pub targets: Vec<Target>,
    /// 广播：ID → 名称（舞台的 `broadcasts`）。
    pub broadcasts: HashMap<String, String>,
    /// 作品启用的扩展 ID（如 `pen`）。
    pub extensions: Vec<String>,
}

mod build;
mod dto;

#[cfg(test)]
mod tests;

impl Project {
    /// 从 `project.json` 文本解析。
    ///
    /// @param text - JSON 文本。
    /// @returns 项目；结构不合法时为错误。
    pub fn from_json_str(text: &str) -> Result<Self, LoadError> {
        let root: JsonValue = serde_json::from_str(text)?;
        Self::from_json(&root)
    }

    /// 从已解析的 JSON 解析。
    ///
    /// @param root - JSON 根。
    /// @returns 项目；结构不合法时为错误。
    pub fn from_json(root: &JsonValue) -> Result<Self, LoadError> {
        let dto: ProjectDto = serde_json::from_value(root.clone())?;
        let targets = dto.targets.ok_or(LoadError::MissingTargets)?;
        // 舞台的变量 / 列表是全局的：先抽出来，再由全部目标共享。
        let mut globals = Globals::default();
        for target_dto in &targets {
            if target_dto.is_stage {
                parse_variables(&target_dto.variables, &mut globals.variables);
                parse_lists(&target_dto.lists, &mut globals.lists);
            }
        }
        let globals = Rc::new(RefCell::new(globals));
        let mut result: Vec<Target> = Vec::with_capacity(targets.len());
        let mut seen: Vec<String> = Vec::with_capacity(targets.len());
        let mut broadcasts: HashMap<String, String> = HashMap::new();
        for (index, target_dto) in targets.into_iter().enumerate() {
            if target_dto.is_stage {
                broadcasts.extend(target_dto.broadcasts.clone());
            }
            let is_stage = target_dto.is_stage;
            let target = build_target(target_dto, index, &globals, is_stage);
            if seen.iter().any(|id| id == &target.id) {
                return Err(LoadError::DuplicateTarget(target.id.clone()));
            }
            seen.push(target.id.clone());
            result.push(target);
        }
        if !result.iter().any(|target| target.is_stage) {
            return Err(LoadError::MissingStage);
        }
        Ok(Self {
            targets: result,
            broadcasts,
            extensions: dto.extensions,
        })
    }

    /// 按 ID 取目标。
    ///
    /// @param id - 目标 ID。
    /// @returns 目标；不存在为 `None`。
    pub fn target(&self, id: &str) -> Option<&Target> {
        self.targets.iter().find(|target| target.id == id)
    }

    /// 按 ID 取可变目标。
    ///
    /// @param id - 目标 ID。
    /// @returns 目标；不存在为 `None`。
    pub fn target_mut(&mut self, id: &str) -> Option<&mut Target> {
        self.targets.iter_mut().find(|target| target.id == id)
    }
}

// ==================== DTO ====================

pub(crate) use build::*;
pub(crate) use dto::*;

//! 积木容器：`project.json` 里 `blocks` 的运行时视图。
//!
//! 只保留执行需要的东西：opcode、后继、输入、字段、是否顶层。位置信息
//! 与注释不参与执行，解析时丢弃。

use std::collections::HashMap;

use crate::engine::value::Value;

/// 输入来源：字面量、被引用的积木，或空。
#[derive(Clone, Debug, PartialEq)]
pub enum Input {
    /// 直接给出的值（数字、字符串、变量引用等已解析成值）。
    Lit(Value),
    /// 指向另一个积木（通常是报告器）。
    Block(String),
    /// 变量引用（`[12, name, id]`），求值时才取值。
    Variable(String),
    /// 空输入。
    Empty,
}

/// 积木字段（下拉菜单、变量名等）。
#[derive(Clone, Debug, PartialEq)]
pub struct Field {
    /// 字段显示值。
    pub value: String,
    /// 下拉项 ID（变量 / 广播有，普通菜单为 `None`）。
    pub id: Option<String>,
}

/// 自定义积木的签名（`procedures_prototype` / `procedures_call` 的 mutation）。
#[derive(Clone, Debug, PartialEq)]
pub struct Mutation {
    /// 过程码（含 `%s` / `%b` 占位）。
    pub proccode: String,
    /// 参数 ID（与调用方输入名一致）。
    pub argument_ids: Vec<String>,
    /// 参数名（`argument_reporter` 的字段值）。
    pub argument_names: Vec<String>,
    /// 是否"运行时不刷新屏幕"。
    pub warp: bool,
}

/// 单个积木。
#[derive(Clone, Debug)]
pub struct Block {
    /// 积木类型（`motion_movesteps` 等）。
    pub opcode: String,
    /// 下一个积木。
    pub next: Option<String>,
    /// 输入。
    pub inputs: HashMap<String, Input>,
    /// 字段。
    pub fields: HashMap<String, Field>,
    /// 是否为脚本顶层（帽子或孤立积木）。
    pub top_level: bool,
    /// 是否影子块（菜单、原始值）。
    pub shadow: bool,
    /// 自定义积木签名；普通积木为 `None`。
    pub mutation: Option<Mutation>,
}

/// 一个角色的全部积木。
///
/// `order` 记录 `project.json` 里的插入顺序：线程启动顺序与官方一致
/// （官方 `getScripts` 按积木插入序），差分测试依赖这一点。
#[derive(Clone, Debug, Default)]
pub struct BlockContainer {
    /// 以积木 ID 为键。
    pub blocks: HashMap<String, Block>,
    /// 插入顺序（仅顶层积木参与脚本顺序，但全部记录以便调试）。
    pub order: Vec<String>,
}

impl BlockContainer {
    /// 按 ID 取积木。
    ///
    /// @param id - 积木 ID。
    /// @returns 积木；不存在为 `None`。
    pub fn get(&self, id: &str) -> Option<&Block> {
        self.blocks.get(id)
    }

    /// 插入一块积木，并记录插入顺序。
    ///
    /// @param id - 积木 ID。
    /// @param block - 积木。
    pub fn insert(&mut self, id: String, block: Block) {
        if !self.blocks.contains_key(&id) {
            self.order.push(id.clone());
        }
        self.blocks.insert(id, block);
    }

    /// 列出所有顶层积木（按插入顺序）。
    ///
    /// @returns 顶层积木的 ID 列表。
    pub fn top_level(&self) -> Vec<&str> {
        self.order
            .iter()
            .filter(|id| {
                self.blocks
                    .get(id.as_str())
                    .map(|block| block.top_level)
                    .unwrap_or(false)
            })
            .map(String::as_str)
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn top_level_keeps_insertion_order() {
        let mut container = BlockContainer::default();
        for id in ["b", "a"] {
            container.insert(
                id.to_string(),
                Block {
                    opcode: "event_whenflagclicked".to_string(),
                    next: None,
                    inputs: HashMap::new(),
                    fields: HashMap::new(),
                    top_level: true,
                    shadow: false,
                    mutation: None,
                },
            );
        }
        assert_eq!(container.top_level(), vec!["b", "a"]);
    }
}

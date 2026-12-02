//! 积木 JSON → 中间结构：脚本表、输入值、字面量文本。

use super::*;

/// 输入解析后的值。
pub(crate) enum InputValue {
    /// 字面量文本与类型（4 数字 / 10 文本）。
    Literal(String, u32),
    /// 引用另一个积木（影子菜单或报告器）。
    Block(String),
    /// 没有输入。
    Empty,
}

/// 一个积木的解析结果。
pub(crate) struct ParsedBlock {
    /// opcode。
    pub(crate) opcode: String,
    /// 下一个积木。
    pub(crate) next: Option<String>,
    /// 输入。
    pub(crate) inputs: HashMap<String, InputValue>,
    /// 字段文本。
    pub(crate) fields: HashMap<String, String>,
    /// 是否影子块。
    pub(crate) shadow: bool,
}

/// 解析 `project.json` 的 `blocks` 对象。
pub(crate) fn parse_blocks(root: &Value) -> HashMap<String, ParsedBlock> {
    let mut blocks = HashMap::new();
    let Some(map) = root.as_object() else {
        return blocks;
    };
    for (id, value) in map {
        let Some(object) = value.as_object() else {
            continue;
        };
        let opcode = object
            .get("opcode")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string();
        let next = object
            .get("next")
            .and_then(Value::as_str)
            .map(str::to_string);
        let mut inputs = HashMap::new();
        if let Some(raw_inputs) = object.get("inputs").and_then(Value::as_object) {
            for (name, raw) in raw_inputs {
                inputs.insert(name.clone(), parse_input(raw));
            }
        }
        let mut fields = HashMap::new();
        if let Some(raw_fields) = object.get("fields").and_then(Value::as_object) {
            for (name, raw) in raw_fields {
                fields.insert(name.clone(), parse_field(raw));
            }
        }
        let shadow = object
            .get("shadow")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        blocks.insert(
            id.clone(),
            ParsedBlock {
                opcode,
                next,
                inputs,
                fields,
                shadow,
            },
        );
    }
    blocks
}

/// 解析输入数组：`[1, [4, "10"]]` / `[2, "id"]` / `[3, "id", [10, ""]]`。
pub(crate) fn parse_input(raw: &Value) -> InputValue {
    let Some(items) = raw.as_array() else {
        return InputValue::Empty;
    };
    match items.get(1) {
        Some(Value::String(id)) => InputValue::Block(id.clone()),
        Some(Value::Array(literal)) => {
            let text = literal.get(1).map(literal_text).unwrap_or_default();
            let type_code = literal.first().and_then(Value::as_u64).unwrap_or(10) as u32;
            InputValue::Literal(text, type_code)
        }
        _ => InputValue::Empty,
    }
}

/// 字面量值 → 文本。
pub(crate) fn literal_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Number(number) => number.to_string(),
        Value::Bool(value) => value.to_string(),
        _ => String::new(),
    }
}

/// 字段值 → 文本（字段是 `[value, id?]` 或直接字符串）。
pub(crate) fn parse_field(raw: &Value) -> String {
    match raw {
        Value::Array(items) => items.first().map(literal_text).unwrap_or_default(),
        other => literal_text(other),
    }
}

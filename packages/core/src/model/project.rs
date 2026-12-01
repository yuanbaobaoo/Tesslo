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

use crate::model::blocks::{Block, BlockContainer, Field, Input, Mutation};
use crate::model::target::{Costume, Globals, ScratchList, Sound, Target, Variable};
use crate::value::Value;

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

/// `project.json` 顶层。
#[derive(Debug, Deserialize)]
struct ProjectDto {
    targets: Option<Vec<TargetDto>>,
    #[serde(default)]
    extensions: Vec<String>,
}

/// 单个目标。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TargetDto {
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    is_stage: bool,
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
    #[serde(default = "default_direction")]
    direction: f64,
    #[serde(default = "default_size")]
    size: f64,
    #[serde(default = "default_true")]
    visible: bool,
    #[serde(default)]
    current_costume: usize,
    #[serde(default = "default_volume")]
    volume: f64,
    #[serde(default)]
    layer_order: usize,
    #[serde(default)]
    rotation_style: String,
    #[serde(default)]
    variables: HashMap<String, JsonValue>,
    #[serde(default)]
    lists: HashMap<String, JsonValue>,
    #[serde(default)]
    broadcasts: HashMap<String, String>,
    #[serde(default)]
    blocks: IndexMap<String, BlockDto>,
    #[serde(default)]
    costumes: Vec<CostumeDto>,
    #[serde(default)]
    sounds: Vec<SoundDto>,
}

/// 声音：`md5ext` 可能缺省，用 `assetId` + `dataFormat` 拼。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SoundDto {
    #[serde(default)]
    name: String,
    #[serde(default)]
    asset_id: String,
    #[serde(default)]
    data_format: String,
    #[serde(default)]
    md5ext: String,
    #[serde(default = "default_rate")]
    rate: f64,
    #[serde(default)]
    sample_count: f64,
}

/// 造型：`md5ext` 可能缺省，用 `assetId` + `dataFormat` 拼。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CostumeDto {
    #[serde(default)]
    name: String,
    #[serde(default)]
    asset_id: String,
    #[serde(default)]
    data_format: String,
    #[serde(default)]
    md5ext: String,
    #[serde(default)]
    rotation_center_x: f64,
    #[serde(default)]
    rotation_center_y: f64,
    #[serde(default = "default_resolution")]
    bitmap_resolution: f64,
    #[serde(default)]
    width: f64,
    #[serde(default)]
    height: f64,
}

/// 单个积木。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BlockDto {
    #[serde(default)]
    opcode: String,
    #[serde(default)]
    next: Option<String>,
    #[serde(default)]
    inputs: HashMap<String, JsonValue>,
    #[serde(default)]
    fields: HashMap<String, JsonValue>,
    #[serde(default)]
    top_level: bool,
    #[serde(default)]
    shadow: bool,
    #[serde(default)]
    mutation: Option<MutationDto>,
}

/// 自定义积木签名的 DTO：字段是字符串化的 JSON 数组。
#[derive(Debug, Deserialize)]
struct MutationDto {
    #[serde(default)]
    proccode: String,
    #[serde(default)]
    argumentids: String,
    #[serde(default)]
    argumentnames: String,
    #[serde(default)]
    warp: JsonValue,
}

// ==================== 转换 ====================

/// DTO → 运行时目标。
///
/// `.sb3` 的 `targets[]` 没有 `id` 字段（官方在加载时生成），所以这里
/// 用名字做稳定标识；名字也为空时退回序号。
fn build_target(
    dto: TargetDto,
    index: usize,
    globals: &Rc<RefCell<Globals>>,
    is_stage: bool,
) -> Target {
    let id = if dto.id.is_empty() {
        if dto.name.is_empty() {
            format!("target_{index}")
        } else {
            dto.name.clone()
        }
    } else {
        dto.id
    };
    let mut target = Target::new(id, dto.name, is_stage);
    target.source_id = target.id.clone();
    target.globals = Rc::clone(globals);
    target.x = dto.x;
    target.y = dto.y;
    target.direction = dto.direction;
    target.size = dto.size;
    target.visible = dto.visible;
    target.current_costume = dto.current_costume;
    target.volume = dto.volume;
    target.layer_order = dto.layer_order;
    // 舞台的变量就是全局变量，已在上面抽走，不再放进目标本地表。
    if !is_stage {
        parse_variables(&dto.variables, &mut target.variables);
        parse_lists(&dto.lists, &mut target.lists);
    }
    target.blocks = build_blocks(dto.blocks);
    target.costumes = dto.costumes.iter().map(build_costume).collect();
    target.sounds = dto.sounds.iter().map(build_sound).collect();
    if !dto.rotation_style.is_empty() {
        target.set_rotation_style(&dto.rotation_style);
    }
    target
}

/// 变量表：`{id: [name, value]}`。
fn parse_variables(raw: &HashMap<String, JsonValue>, out: &mut HashMap<String, Variable>) {
    for (id, entry) in raw {
        let Some(items) = entry.as_array() else {
            continue;
        };
        let name = items
            .first()
            .and_then(JsonValue::as_str)
            .unwrap_or_default()
            .to_string();
        let value = items.get(1).map(json_to_value).unwrap_or(Value::Num(0.0));
        out.insert(id.clone(), Variable { name, value });
    }
}

/// 列表表：`{id: [name, [values]]}`。
fn parse_lists(raw: &HashMap<String, JsonValue>, out: &mut HashMap<String, ScratchList>) {
    for (id, entry) in raw {
        let Some(items) = entry.as_array() else {
            continue;
        };
        let name = items
            .first()
            .and_then(JsonValue::as_str)
            .unwrap_or_default()
            .to_string();
        let value = items
            .get(1)
            .and_then(JsonValue::as_array)
            .map(|values| values.iter().map(json_to_value).collect())
            .unwrap_or_default();
        out.insert(id.clone(), ScratchList { name, value });
    }
}

/// 积木表。
fn build_blocks(raw: IndexMap<String, BlockDto>) -> BlockContainer {
    let mut container = BlockContainer::default();
    for (id, dto) in raw {
        if dto.opcode.is_empty() {
            continue;
        }
        let mut inputs: HashMap<String, Input> = HashMap::new();
        for (name, value) in &dto.inputs {
            inputs.insert(name.clone(), parse_input(value));
        }
        let mut fields: HashMap<String, Field> = HashMap::new();
        for (name, value) in &dto.fields {
            if let Some(items) = value.as_array() {
                let field_value = items
                    .first()
                    .and_then(JsonValue::as_str)
                    .unwrap_or_default()
                    .to_string();
                let field_id = items.get(1).and_then(JsonValue::as_str).map(str::to_string);
                fields.insert(
                    name.clone(),
                    Field {
                        value: field_value,
                        id: field_id,
                    },
                );
            }
        }
        container.insert(
            id,
            Block {
                opcode: dto.opcode,
                next: dto.next,
                inputs,
                fields,
                top_level: dto.top_level,
                shadow: dto.shadow,
                mutation: dto.mutation.as_ref().map(parse_mutation),
            },
        );
    }
    container
}

/// mutation DTO → 运行时签名。
fn parse_mutation(dto: &MutationDto) -> Mutation {
    Mutation {
        proccode: dto.proccode.clone(),
        argument_ids: parse_string_array(&dto.argumentids),
        argument_names: parse_string_array(&dto.argumentnames),
        warp: match &dto.warp {
            JsonValue::Bool(flag) => *flag,
            JsonValue::String(text) => text == "true",
            _ => false,
        },
    }
}

/// 解析字符串化的 JSON 数组（坏数据按空数组处理）。
fn parse_string_array(raw: &str) -> Vec<String> {
    serde_json::from_str::<Vec<JsonValue>>(raw)
        .map(|items| {
            items
                .iter()
                .filter_map(JsonValue::as_str)
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

/// 无 `rate` 时的默认采样率。
fn default_rate() -> f64 {
    48_000.0
}

/// 声音 DTO → 运行时声音。
fn build_sound(dto: &SoundDto) -> Sound {
    let md5ext = if dto.md5ext.is_empty() {
        format!("{}.{}", dto.asset_id, dto.data_format)
    } else {
        dto.md5ext.clone()
    };
    Sound {
        name: dto.name.clone(),
        md5ext,
        rate: dto.rate,
        sample_count: dto.sample_count,
    }
}

/// 位图分辨率默认值（Scratch 的 SVG 与 1x 位图都是 1）。
fn default_resolution() -> f64 {
    1.0
}

/// 造型 DTO → 运行时造型。
fn build_costume(dto: &CostumeDto) -> Costume {
    let md5ext = if dto.md5ext.is_empty() {
        format!("{}.{}", dto.asset_id, dto.data_format)
    } else {
        dto.md5ext.clone()
    };
    Costume {
        name: dto.name.clone(),
        md5ext,
        rotation_center_x: dto.rotation_center_x,
        rotation_center_y: dto.rotation_center_y,
        bitmap_resolution: dto.bitmap_resolution,
        width: dto.width,
        height: dto.height,
    }
}

/// 输入：`[1, [4, "10"]]` / `[3, "blockId", [4, "0"]]` / `[2, "blockId"]`。
fn parse_input(value: &JsonValue) -> Input {
    let Some(items) = value.as_array() else {
        return Input::Empty;
    };
    // 12 = 变量输入：`[12, 名字, ID]`，第二项是字符串但不能当积木 ID。
    if items.first().and_then(JsonValue::as_f64) == Some(12.0)
        && let Some(id) = items.get(2).and_then(JsonValue::as_str)
    {
        return Input::Variable(id.to_string());
    }
    let Some(payload) = items.get(1) else {
        return Input::Empty;
    };
    match payload {
        JsonValue::String(id) => Input::Block(id.clone()),
        JsonValue::Array(primitive) => parse_primitive(primitive),
        JsonValue::Null => Input::Empty,
        other => Input::Lit(json_to_value(other)),
    }
}

/// 输入里的原始值数组。
fn parse_primitive(items: &[JsonValue]) -> Input {
    let Some(kind) = items.first().and_then(JsonValue::as_f64) else {
        return Input::Empty;
    };
    match kind as i64 {
        // 4..8：数字（math_number / positive / whole / integer / angle）。
        4..=8 => Input::Lit(Value::Num(number_of(items.get(1), 0.0))),
        // 9：颜色，按字符串保留。
        9 => Input::Lit(Value::Str(
            items
                .get(1)
                .and_then(JsonValue::as_str)
                .unwrap_or("#000000")
                .to_string(),
        )),
        // 10：文本；11：广播名。
        10 | 11 => Input::Lit(Value::Str(
            items
                .get(1)
                .and_then(JsonValue::as_str)
                .unwrap_or_default()
                .to_string(),
        )),
        // 12：变量，保留 ID，求值时取值。
        12 => match items.get(2).and_then(JsonValue::as_str) {
            Some(id) => Input::Variable(id.to_string()),
            None => Input::Empty,
        },
        _ => Input::Empty,
    }
}

/// JSON → 运行时值。
fn json_to_value(value: &JsonValue) -> Value {
    match value {
        JsonValue::Number(number) => Value::Num(number.as_f64().unwrap_or(0.0)),
        JsonValue::String(text) => Value::Str(text.clone()),
        JsonValue::Bool(flag) => Value::Bool(*flag),
        _ => Value::Num(0.0),
    }
}

/// JSON 数字或数字字符串。
fn number_of(value: Option<&JsonValue>, fallback: f64) -> f64 {
    match value {
        Some(JsonValue::Number(number)) => number.as_f64().unwrap_or(fallback),
        Some(JsonValue::String(text)) => text.parse::<f64>().unwrap_or(fallback),
        _ => fallback,
    }
}

fn default_direction() -> f64 {
    90.0
}

fn default_size() -> f64 {
    100.0
}

fn default_volume() -> f64 {
    100.0
}

fn default_true() -> bool {
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::blocks::Input;

    const MINIMAL: &str = r#"{
      "targets": [
        {
          "isStage": true, "name": "Stage", "id": "stage",
          "variables": {"v1": ["计数", 0]},
          "lists": {}, "broadcasts": {"b1": "开始"}, "blocks": {},
          "currentCostume": 0, "volume": 100, "layerOrder": 0
        },
        {
          "isStage": false, "name": "Sprite1", "id": "sprite1",
          "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
          "currentCostume": 0, "volume": 100, "layerOrder": 1,
          "blocks": {
            "hat": {"opcode": "event_whenflagclicked", "next": "move",
                    "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
            "move": {"opcode": "motion_movesteps", "next": null, "parent": "hat",
                     "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
          }
        }
      ]
    }"#;

    #[test]
    fn parses_targets_variables_blocks() {
        let project = Project::from_json_str(MINIMAL).expect("应当解析成功");
        assert_eq!(project.targets.len(), 2);
        assert_eq!(
            project.broadcasts.get("b1").map(String::as_str),
            Some("开始")
        );
        let stage = project.target("stage").expect("舞台");
        // 舞台变量是全局变量：放在共享表里，通过 lookup 读取。
        assert_eq!(stage.lookup_variable("v1"), Some(Value::Num(0.0)));
        assert_eq!(
            stage
                .globals
                .borrow()
                .variables
                .get("v1")
                .map(|v| v.name.as_str()),
            Some("计数")
        );
        let sprite = project.target("sprite1").expect("角色");
        let block = sprite.blocks.get("move").expect("积木");
        assert_eq!(block.opcode, "motion_movesteps");
        assert_eq!(
            block.inputs.get("STEPS"),
            Some(&Input::Lit(Value::Num(10.0)))
        );
    }

    #[test]
    fn rejects_project_without_stage() {
        let error = Project::from_json_str("{\"targets\": []}").expect_err("应当失败");
        assert!(matches!(error, LoadError::MissingStage));
    }

    #[test]
    fn rejects_duplicate_target_ids() {
        let json = r#"{"targets": [
            {"isStage": true, "name": "Stage", "id": "same"},
            {"isStage": false, "name": "A", "id": "same"}
        ]}"#;
        let error = Project::from_json_str(json).expect_err("应当失败");
        assert!(matches!(error, LoadError::DuplicateTarget(id) if id == "same"));
    }
}

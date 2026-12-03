//! DTO → 运行时模型：变量、积木、造型、声音、输入值。

use super::*;

/// DTO → 运行时目标。
///
/// `.sb3` 的 `targets[]` 没有 `id` 字段（官方在加载时生成），所以这里
/// 用名字做稳定标识；名字也为空时退回序号。
pub(crate) fn build_target(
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
    target.tempo = dto.tempo;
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
pub(crate) fn parse_variables(
    raw: &HashMap<String, JsonValue>,
    out: &mut HashMap<String, Variable>,
) {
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
pub(crate) fn parse_lists(
    raw: &HashMap<String, JsonValue>,
    out: &mut HashMap<String, ScratchList>,
) {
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
        out.insert(
            id.clone(),
            ScratchList {
                name,
                value,
                // 加载即脏：工程加载后的首帧是全量快照，列表随帧交给宿主。
                dirty: true,
            },
        );
    }
}

/// 积木表。
pub(crate) fn build_blocks(raw: IndexMap<String, BlockDto>) -> BlockContainer {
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
                // 官方把字段值序列化成 `[value, id?]`，value 多为字符串，但
                // 音符影子块（`"NOTE": [60]`）存的是数字；统一走 `to_string_value`
                // 避免 `as_str` 把数字字段读成空串（音符 0）。
                let field_value = items
                    .first()
                    .map(json_to_value)
                    .map(|value| value.to_string_value())
                    .unwrap_or_default();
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
pub(crate) fn parse_mutation(dto: &MutationDto) -> Mutation {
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
pub(crate) fn parse_string_array(raw: &str) -> Vec<String> {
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
pub(crate) fn default_rate() -> f64 {
    48_000.0
}

/// 声音 DTO → 运行时声音。
pub(crate) fn build_sound(dto: &SoundDto) -> Sound {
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
pub(crate) fn default_resolution() -> f64 {
    1.0
}

/// 造型 DTO → 运行时造型。
pub(crate) fn build_costume(dto: &CostumeDto) -> Costume {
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
pub(crate) fn parse_input(value: &JsonValue) -> Input {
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
pub(crate) fn parse_primitive(items: &[JsonValue]) -> Input {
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
pub(crate) fn json_to_value(value: &JsonValue) -> Value {
    match value {
        JsonValue::Number(number) => Value::Num(number.as_f64().unwrap_or(0.0)),
        JsonValue::String(text) => Value::Str(text.clone()),
        JsonValue::Bool(flag) => Value::Bool(*flag),
        _ => Value::Num(0.0),
    }
}

/// JSON 数字或数字字符串。
pub(crate) fn number_of(value: Option<&JsonValue>, fallback: f64) -> f64 {
    match value {
        Some(JsonValue::Number(number)) => number.as_f64().unwrap_or(fallback),
        Some(JsonValue::String(text)) => text.parse::<f64>().unwrap_or(fallback),
        _ => fallback,
    }
}

pub(crate) fn default_direction() -> f64 {
    90.0
}

pub(crate) fn default_size() -> f64 {
    100.0
}

pub(crate) fn default_volume() -> f64 {
    100.0
}

/// 舞台 tempo 缺省值（官方 `DEFAULT_TEMPO`，60 bpm）。
pub(crate) fn default_tempo() -> f64 {
    crate::engine::music::DEFAULT_TEMPO
}

pub(crate) fn default_true() -> bool {
    true
}

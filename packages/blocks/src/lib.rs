//! 积木布局：把工程里的积木 JSON 排成可绘制的显示列表。
//!
//! 这一版只做**只读工作区**需要的几何：脚本按 `(x, y)` 摆放、普通堆叠、
//! C 形块的嵌套与底栏、槽位里的字面量/菜单/报告器文本。拖拽、吸附、
//! 影子块拆装与完整 146 种积木的文案在后续迭代补。
//!
//! 输出与渲染器一样是平台无关的显示列表：Vue 只按元素绘制，不参与排版。

use std::collections::HashMap;

use serde_json::Value;

/// 普通积木行高。
const ROW_HEIGHT: f64 = 40.0;
/// C 形块底栏高度。
const C_FOOTER: f64 = 16.0;
/// C 形块左竖梁宽（循环体的缩进距离）。
const BEAM_WIDTH: f64 = 16.0;
/// 左右内边距。
const PADDING: f64 = 12.0;
/// 槽位水平间距。
const SLOT_GAP: f64 = 6.0;
/// 槽位高度。
const SLOT_HEIGHT: f64 = 24.0;
/// 字号。
const FONT_SIZE: f64 = 14.0;
/// 空 C 形块的最小循环体高度。
const EMPTY_BODY: f64 = 24.0;

/// 布局错误。
#[derive(Debug, thiserror::Error)]
pub enum BlockError {
    /// JSON 结构错误。
    #[error("积木 JSON 解析失败：{0}")]
    Json(#[from] serde_json::Error),
}

/// 显示元素类别。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ElementKind {
    /// 积木本体（圆角矩形）。
    Block,
    /// 文本。
    Text,
    /// 输入槽位（胶囊）。
    Slot,
    /// 可接下一段脚本的连接点（块的底部）。
    NextConnector,
    /// C 形块嘴部的连接点（空循环体时）。
    SubstackConnector,
    /// 开放 C 形块的竖梁收尾（左竖梁延伸到循环体底部，圆角收尾）。
    COpenFoot,
}

/// 一条显示元素。
#[derive(Clone, Debug, PartialEq)]
pub struct Element {
    /// 类别。
    pub kind: ElementKind,
    /// 左上角 X。
    pub x: f64,
    /// 左上角 Y。
    pub y: f64,
    /// 宽。
    pub w: f64,
    /// 高。
    pub h: f64,
    /// 填充色（`0xRRGGBBAA`）；文本元素为 0。
    pub fill: u32,
    /// 文本颜色（`0xRRGGBBAA`）。
    pub text_color: u32,
    /// 字号。
    pub font_size: f64,
    /// 文本。
    pub text: String,
    /// 所属脚本的顶层块 ID（拖拽整段脚本用；文本/槽位可能为空）。
    pub script_id: String,
    /// 元素归属的积木 ID（选择/删除用；连接点为所属积木）。
    pub block_id: String,
    /// 槽位对应的输入名（仅槽位元素）。
    pub input: String,
    /// 槽位类型：literal / menu / reporter（仅槽位元素）。
    pub input_kind: String,
    /// 字面量类型（4 数字 / 10 文本，仅字面量槽位）。
    pub input_type: u32,
    /// 槽位里子积木的 ID（报告器/菜单；字面量为空）。
    pub input_block_id: String,
}

/// 积木形状。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Shape {
    /// 帽子块（圆顶）。
    Hat,
    /// 普通堆叠块。
    Stack,
    /// C 形块（带 SUBSTACK，有全宽底栏 + 底部凸起）。
    C,
    /// 开放 C 形块（只有 SUBSTACK、没有 next：如 `control_forever`。
    /// 左竖梁延伸到循环体底部圆角收尾，无底栏、无底部凸起）。
    COpen,
    /// 报告器（只作为槽位内文本显示）。
    Reporter,
}

/// 一个 opcode 的显示规格。
struct Spec {
    /// 文案；`{}` 依次被槽位替换，槽位文本由 `slots` 决定。
    template: &'static str,
    /// 槽位（输入名）顺序。
    slots: &'static [&'static str],
    /// 形状。
    shape: Shape,
    /// 类别色。
    color: u32,
}

/// 按 opcode 取规格；未知积木回退成"opcode 文本"堆叠块。
fn spec_of(opcode: &str) -> Spec {
    let (template, slots, shape, color) = match opcode {
        "event_whenflagclicked" => ("当 ⚑ 被点击", &[][..], Shape::Hat, 0xFFBF00FF),
        "event_whenkeypressed" => ("当按下 {} 键", &["KEY_OPTION"][..], Shape::Hat, 0xFFBF00FF),
        "event_whenthisspriteclicked" => ("当角色被点击", &[][..], Shape::Hat, 0xFFBF00FF),
        "event_broadcastreceived" | "event_whenbroadcastreceived" => (
            "当接收到 {}",
            &["BROADCAST_OPTION"][..],
            Shape::Hat,
            0xFFBF00FF,
        ),
        "motion_movesteps" => ("移动 {} 步", &["STEPS"][..], Shape::Stack, 0x4C97FFFF),
        "motion_turnright" => ("右转 {} 度", &["DEGREES"][..], Shape::Stack, 0x4C97FFFF),
        "motion_turnleft" => ("左转 {} 度", &["DEGREES"][..], Shape::Stack, 0x4C97FFFF),
        "motion_gotoxy" => (
            "移到 x: {} y: {}",
            &["X", "Y"][..],
            Shape::Stack,
            0x4C97FFFF,
        ),
        "motion_pointindirection" => ("面向 {} 方向", &["DIRECTION"][..], Shape::Stack, 0x4C97FFFF),
        "motion_ifonedgebounce" => ("碰到边缘就反弹", &[][..], Shape::Stack, 0x4C97FFFF),
        "motion_xposition" => ("x 坐标", &[][..], Shape::Reporter, 0x4C97FFFF),
        "motion_yposition" => ("y 坐标", &[][..], Shape::Reporter, 0x4C97FFFF),
        "looks_say" => ("说 {}", &["MESSAGE"][..], Shape::Stack, 0x9966FFFF),
        "looks_sayforsecs" => (
            "说 {} {} 秒",
            // 官方 sb3 的文本输入名是 TEXT；旧 Tesslo 工程是 MESSAGE，由 slot_input 回退。
            &["TEXT", "SECS"][..],
            Shape::Stack,
            0x9966FFFF,
        ),
        "looks_nextcostume" => ("下一个造型", &[][..], Shape::Stack, 0x9966FFFF),
        "looks_show" => ("显示", &[][..], Shape::Stack, 0x9966FFFF),
        "looks_hide" => ("隐藏", &[][..], Shape::Stack, 0x9966FFFF),
        "sound_playuntildone" => (
            "播放声音 {} 等待播完",
            &["SOUND_MENU"][..],
            Shape::Stack,
            0xCF63CFFF,
        ),
        "sound_play" => ("播放声音 {}", &["SOUND_MENU"][..], Shape::Stack, 0xCF63CFFF),
        "control_wait" => ("等待 {} 秒", &["DURATION"][..], Shape::Stack, 0xFFAB19FF),
        "control_forever" => ("重复执行", &[][..], Shape::COpen, 0xFFAB19FF),
        "control_repeat" => ("重复执行 {} 次", &["TIMES"][..], Shape::C, 0xFFAB19FF),
        "control_repeat_until" => ("重复执行直到 {}", &["CONDITION"][..], Shape::C, 0xFFAB19FF),
        "control_if" => ("如果 {} 那么", &["CONDITION"][..], Shape::C, 0xFFAB19FF),
        "control_if_else" => ("如果 {} 那么", &["CONDITION"][..], Shape::C, 0xFFAB19FF),
        "control_wait_until" => ("等待直到 {}", &["CONDITION"][..], Shape::Stack, 0xFFAB19FF),
        "control_stop" => ("停止 {}", &["STOP_OPTION"][..], Shape::Stack, 0xFFAB19FF),
        "control_while" => ("重复执行直到不成立", &[][..], Shape::C, 0xFFAB19FF),
        "control_for_each" => (
            "对 {} 重复 {} 次",
            &["VARIABLE", "VALUE"][..],
            Shape::C,
            0xFFAB19FF,
        ),
        "control_all_at_once" => ("运行一次", &[][..], Shape::C, 0xFFAB19FF),
        "control_incr_counter" => ("计数器加一", &[][..], Shape::Stack, 0xFFAB19FF),
        "control_clear_counter" => ("清零计数器", &[][..], Shape::Stack, 0xFFAB19FF),
        "control_get_counter" => ("计数器", &[][..], Shape::Reporter, 0xFFAB19FF),
        "data_setvariableto" => (
            "将 {} 设为 {}",
            &["VARIABLE", "VALUE"][..],
            Shape::Stack,
            0xFF8C1AFF,
        ),
        "data_changevariableby" => (
            "将 {} 增加 {}",
            &["VARIABLE", "VALUE"][..],
            Shape::Stack,
            0xFF8C1AFF,
        ),
        "data_showvariable" => ("显示变量 {}", &["VARIABLE"][..], Shape::Stack, 0xFF8C1AFF),
        "data_hidevariable" => ("隐藏变量 {}", &["VARIABLE"][..], Shape::Stack, 0xFF8C1AFF),
        "data_variable" => ("{}", &["VARIABLE"][..], Shape::Reporter, 0xFF8C1AFF),
        "operator_add" => (
            "{} + {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_subtract" => (
            "{} - {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_multiply" => (
            "{} * {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_divide" => (
            "{} / {}",
            &["NUM1", "NUM2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_gt" => (
            "{} > {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_lt" => (
            "{} < {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_equals" => (
            "{} = {}",
            &["OPERAND1", "OPERAND2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_random" => (
            "随机数 {} 到 {}",
            &["FROM", "TO"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "operator_join" => (
            "连接 {} {}",
            &["STRING1", "STRING2"][..],
            Shape::Reporter,
            0x59C059FF,
        ),
        "sensing_timer" => ("计时器", &[][..], Shape::Reporter, 0x5CB1D6FF),
        "sensing_answer" => ("回答", &[][..], Shape::Reporter, 0x5CB1D6FF),
        "sensing_askandwait" => (
            "询问 {} 并等待",
            &["QUESTION"][..],
            Shape::Stack,
            0x5CB1D6FF,
        ),
        "sensing_mousex" => ("鼠标的 x 坐标", &[][..], Shape::Reporter, 0x5CB1D6FF),
        "procedures_call" => ("调用自定义积木", &[][..], Shape::Stack, 0xFF6680FF),
        "pen_clear" => ("全部擦除", &[][..], Shape::Stack, 0x0FBD8CFF),
        "pen_penDown" => ("落笔", &[][..], Shape::Stack, 0x0FBD8CFF),
        "pen_penUp" => ("抬笔", &[][..], Shape::Stack, 0x0FBD8CFF),
        "pen_setPenColorToColor" => (
            "将笔的颜色设为 {}",
            &["COLOR"][..],
            Shape::Stack,
            0x0FBD8CFF,
        ),
        "pen_setPenSizeTo" => ("将笔的粗细设为 {}", &["SIZE"][..], Shape::Stack, 0x0FBD8CFF),
        "pen_changePenSizeBy" => ("将笔的粗细增加 {}", &["SIZE"][..], Shape::Stack, 0x0FBD8CFF),
        "pen_changePenColorParamBy" => (
            "将笔的 {} 增加 {}",
            &["COLOR_PARAM", "VALUE"][..],
            Shape::Stack,
            0x0FBD8CFF,
        ),
        "pen_setPenColorParamTo" => (
            "将笔的 {} 设为 {}",
            &["COLOR_PARAM", "VALUE"][..],
            Shape::Stack,
            0x0FBD8CFF,
        ),
        _ => ("未知积木", &[][..], Shape::Stack, 0x7F8C9BFF),
    };
    Spec {
        template,
        slots,
        shape,
        color,
    }
}

/// 输入解析后的值。
enum InputValue {
    /// 字面量文本与类型（4 数字 / 10 文本）。
    Literal(String, u32),
    /// 引用另一个积木（影子菜单或报告器）。
    Block(String),
    /// 没有输入。
    Empty,
}

/// 一个积木的解析结果。
struct ParsedBlock {
    /// opcode。
    opcode: String,
    /// 下一个积木。
    next: Option<String>,
    /// 输入。
    inputs: HashMap<String, InputValue>,
    /// 字段文本。
    fields: HashMap<String, String>,
    /// 是否影子块。
    shadow: bool,
}

/// 解析 `project.json` 的 `blocks` 对象。
fn parse_blocks(root: &Value) -> HashMap<String, ParsedBlock> {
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
fn parse_input(raw: &Value) -> InputValue {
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
fn literal_text(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Number(number) => number.to_string(),
        Value::Bool(value) => value.to_string(),
        _ => String::new(),
    }
}

/// 字段值 → 文本（字段是 `[value, id?]` 或直接字符串）。
fn parse_field(raw: &Value) -> String {
    match raw {
        Value::Array(items) => items.first().map(literal_text).unwrap_or_default(),
        other => literal_text(other),
    }
}

/// 文本宽度估算：CJK 按 1 个字号，ASCII 按 0.6 个字号。
fn text_width(text: &str) -> f64 {
    text.chars()
        .map(|ch| if ch.is_ascii() { 0.6 } else { 1.0 })
        .sum::<f64>()
        * FONT_SIZE
}

/// 槽位里显示的文本：字面量、菜单字段或报告器文案。
fn reporter_text(id: &str, blocks: &HashMap<String, ParsedBlock>, depth: usize) -> String {
    if depth > 2 {
        return String::new();
    }
    let Some(block) = blocks.get(id) else {
        return String::new();
    };
    let spec = spec_of(&block.opcode);
    if spec.shape != Shape::Reporter {
        return spec.template.to_string();
    }
    let mut text = String::new();
    for (index, part) in spec.template.split("{}").enumerate() {
        text.push_str(part);
        let Some(name) = spec.slots.get(index) else {
            continue;
        };
        let value = match block.inputs.get(*name) {
            Some(InputValue::Literal(value, _)) => value.clone(),
            Some(InputValue::Block(child)) => reporter_text(child, blocks, depth + 1),
            _ => block.fields.get(*name).cloned().unwrap_or_default(),
        };
        text.push_str(&value);
    }
    text
}

fn slot_text(id: &str, blocks: &HashMap<String, ParsedBlock>) -> String {
    let Some(block) = blocks.get(id) else {
        return String::new();
    };
    if block.shadow || block.opcode.ends_with("_menu") {
        return block
            .fields
            .values()
            .next()
            .cloned()
            .unwrap_or_else(|| block.opcode.clone());
    }
    let spec = spec_of(&block.opcode);
    spec.template.to_string()
}

/// 读积木输入：`looks_sayforsecs` 的文本输入官方名是 `TEXT`，旧 Tesslo 工程
/// 存的是 `MESSAGE`，读不到 `TEXT` 时按 `MESSAGE` 回退，否则旧工程会显示空槽。
fn slot_input<'a>(block: &'a ParsedBlock, name: &str) -> Option<&'a InputValue> {
    if name == "TEXT" {
        return block
            .inputs
            .get(name)
            .or_else(|| block.inputs.get("MESSAGE"));
    }
    block.inputs.get(name)
}

/// 一侧槽位的布局结果。
struct SlotLayout {
    /// 槽位文本。
    text: String,
    /// 槽位宽。
    width: f64,
    /// 输入类型。
    kind: &'static str,
    /// 字面量类型。
    type_code: u32,
    /// 子积木 ID。
    child_id: String,
}

/// 构建所有脚本的显示列表。
///
/// @param root - 目标 JSON 里的 `blocks` 对象。
/// @returns 显示元素（按绘制顺序）。
pub fn layout(root: &Value) -> Result<Vec<Element>, BlockError> {
    let blocks = parse_blocks(root);
    let mut elements = Vec::new();
    let mut scripts: Vec<(&String, &Value)> = root
        .as_object()
        .map(|map| map.iter().collect())
        .unwrap_or_default();
    scripts.sort_by(|left, right| {
        let left_y = left.1.get("y").and_then(Value::as_f64).unwrap_or(0.0);
        let right_y = right.1.get("y").and_then(Value::as_f64).unwrap_or(0.0);
        left_y
            .partial_cmp(&right_y)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    for (id, value) in scripts {
        let top_level = value
            .get("topLevel")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        if !top_level {
            continue;
        }
        let x = value.get("x").and_then(Value::as_f64).unwrap_or(0.0);
        let y = value.get("y").and_then(Value::as_f64).unwrap_or(0.0);
        layout_stack(id, &blocks, x, y, &mut elements, id);
    }
    Ok(elements)
}

/// 排一条积木链。
///
/// @returns 链条高度。
fn layout_stack(
    start: &str,
    blocks: &HashMap<String, ParsedBlock>,
    x: f64,
    y: f64,
    out: &mut Vec<Element>,
    script_id: &str,
) -> f64 {
    let mut current = Some(start.to_string());
    let mut cursor_y = y;
    let mut total = 0.0;
    while let Some(id) = current {
        let Some(block) = blocks.get(&id) else {
            break;
        };
        let height = layout_block(&id, block, blocks, x, cursor_y, out, script_id);
        cursor_y += height;
        total += height;
        current = block.next.clone();
    }
    total
}

/// 排一个积木（含 C 形块嵌套）。
///
/// @returns 该积木的总高度。
fn layout_block(
    id: &str,
    block: &ParsedBlock,
    blocks: &HashMap<String, ParsedBlock>,
    x: f64,
    y: f64,
    out: &mut Vec<Element>,
    script_id: &str,
) -> f64 {
    let spec = spec_of(&block.opcode);
    // 解析槽位文本与宽度。
    let mut slots: Vec<SlotLayout> = Vec::new();
    for name in spec.slots {
        let (text, kind, type_code, child_id) = match slot_input(block, name) {
            Some(InputValue::Literal(text, code)) => {
                (text.clone(), "literal", *code, String::new())
            }
            Some(InputValue::Block(child)) => {
                let menu = blocks
                    .get(child)
                    .is_some_and(|menu| menu.shadow || menu.opcode.ends_with("_menu"));
                if menu {
                    (slot_text(child, blocks), "menu", 0, child.clone())
                } else {
                    (
                        reporter_text(child, blocks, 0),
                        "reporter",
                        0,
                        child.clone(),
                    )
                }
            }
            _ => (
                block.fields.get(*name).cloned().unwrap_or_default(),
                "literal",
                10,
                String::new(),
            ),
        };
        let width = (text_width(&text) + 16.0).max(28.0);
        slots.push(SlotLayout {
            text,
            width,
            kind,
            type_code,
            child_id,
        });
    }
    // 文案宽度：模板去掉 `{}` 后的文本。
    let literal_part = spec.template.replace("{}", "");
    let text_part_width = text_width(&literal_part);
    let slots_width: f64 = slots.iter().map(|slot| slot.width + SLOT_GAP).sum();
    let mut width = (PADDING * 2.0 + text_part_width + slots_width).max(80.0);
    let is_c = spec.shape == Shape::C;
    let is_c_open = spec.shape == Shape::COpen;
    // 开放 C 形（重复执行）同样排循环体，只是不画全宽底栏。
    let has_substack = is_c || is_c_open;
    // 空循环体也要画底栏，否则 C 形块看起来是断的。
    let footer = if is_c { C_FOOTER } else { 0.0 };
    // 先排循环体，拿到高度再画底栏。
    let body_height = if has_substack {
        let body = match block.inputs.get("SUBSTACK") {
            Some(InputValue::Block(child)) => layout_stack(
                child,
                blocks,
                x + BEAM_WIDTH,
                y + ROW_HEIGHT,
                out,
                script_id,
            ),
            _ => 0.0,
        };
        if body <= 0.0 { EMPTY_BODY } else { body }
    } else {
        0.0
    };
    // C 形块的头部/底栏要覆盖循环体宽度，否则循环体伸出框外。
    if has_substack {
        let body_right = out
            .iter()
            .filter(|element| {
                element.y >= y + ROW_HEIGHT && element.y < y + ROW_HEIGHT + body_height
            })
            .map(|element| element.x + element.w)
            .fold(0.0_f64, f64::max);
        width = width.max(body_right - x);
    }
    let total_height = ROW_HEIGHT + body_height + footer;
    // 积木本体（后画会盖住循环体顶部，所以先画本体再画循环体不成立；
    // 这里先画循环体，再画头/底栏，保证层级正确）。
    out.push(Element {
        kind: ElementKind::Block,
        x,
        y,
        w: width,
        h: ROW_HEIGHT,
        fill: spec.color,
        text_color: 0,
        font_size: FONT_SIZE,
        text: String::new(),
        script_id: script_id.to_string(),
        block_id: id.to_string(),
        input: String::new(),
        input_kind: String::new(),
        input_type: 0,
        input_block_id: String::new(),
    });
    // 文本与槽位。
    let cursor_x = x + PADDING;
    let mut text_cursor = 0.0;
    let template = spec.template;
    for (index, part) in template.split("{}").enumerate() {
        if !part.is_empty() {
            out.push(Element {
                kind: ElementKind::Text,
                x: cursor_x + text_cursor,
                y: y + 11.0,
                w: 0.0,
                h: 0.0,
                fill: 0,
                text_color: 0xFFFFFFFF,
                font_size: FONT_SIZE,
                text: part.to_string(),
                script_id: script_id.to_string(),
                block_id: id.to_string(),
                input: String::new(),
                input_kind: String::new(),
                input_type: 0,
                input_block_id: String::new(),
            });
            text_cursor += text_width(part);
        }
        if index < slots.len() {
            let slot = &slots[index];
            let slot_x = cursor_x + text_cursor;
            out.push(Element {
                kind: ElementKind::Slot,
                x: slot_x,
                y: y + (ROW_HEIGHT - SLOT_HEIGHT) / 2.0,
                w: slot.width,
                h: SLOT_HEIGHT,
                fill: darken(spec.color),
                text_color: 0xFFFFFFFF,
                font_size: FONT_SIZE - 1.0,
                text: slot.text.clone(),
                script_id: script_id.to_string(),
                block_id: id.to_string(),
                input: spec.slots[index].to_string(),
                input_kind: slot.kind.to_string(),
                input_type: slot.type_code,
                input_block_id: slot.child_id.clone(),
            });
            text_cursor += slot.width + SLOT_GAP;
        }
    }
    if is_c {
        let footer_y = y + ROW_HEIGHT + body_height;
        out.push(Element {
            kind: ElementKind::Block,
            x,
            y: footer_y,
            w: width,
            h: footer,
            fill: spec.color,
            text_color: 0,
            font_size: FONT_SIZE,
            text: String::new(),
            script_id: script_id.to_string(),
            block_id: id.to_string(),
            input: String::new(),
            input_kind: String::new(),
            input_type: 0,
            input_block_id: String::new(),
        });
    }
    if is_c_open {
        // 开放 C 形：左竖梁延伸到循环体底部，圆角收尾（无底栏、无底部凸起）。
        out.push(Element {
            kind: ElementKind::COpenFoot,
            x,
            y: y + ROW_HEIGHT,
            w: BEAM_WIDTH,
            h: body_height,
            fill: spec.color,
            text_color: 0,
            font_size: FONT_SIZE,
            text: String::new(),
            script_id: script_id.to_string(),
            block_id: id.to_string(),
            input: String::new(),
            input_kind: String::new(),
            input_type: 0,
            input_block_id: String::new(),
        });
    }
    if has_substack && !block.inputs.contains_key("SUBSTACK") {
        // 空循环体：嘴部可以接一段脚本。
        out.push(Element {
            kind: ElementKind::SubstackConnector,
            x: x + BEAM_WIDTH,
            y: y + ROW_HEIGHT,
            w: 0.0,
            h: 0.0,
            fill: 0,
            text_color: 0,
            font_size: 0.0,
            text: id.to_string(),
            script_id: script_id.to_string(),
            block_id: id.to_string(),
            input: String::new(),
            input_kind: String::new(),
            input_type: 0,
            input_block_id: String::new(),
        });
    }
    // 脚本末尾：可以再接一段（拖到此处 = 追加）。开放 C 形没有
    // nextStatement，底部不能接脚本，所以不产出尾部连接点。
    if block.next.is_none() && !is_c_open {
        out.push(Element {
            kind: ElementKind::NextConnector,
            x,
            y: y + total_height,
            w: 0.0,
            h: 0.0,
            fill: 0,
            text_color: 0,
            font_size: 0.0,
            text: id.to_string(),
            script_id: script_id.to_string(),
            block_id: id.to_string(),
            input: String::new(),
            input_kind: String::new(),
            input_type: 0,
            input_block_id: String::new(),
        });
    }
    total_height
}

/// 把颜色压暗到输入槽的底色。
fn darken(color: u32) -> u32 {
    let r = ((color >> 24) & 0xFF) * 70 / 100;
    let g = ((color >> 16) & 0xFF) * 70 / 100;
    let b = ((color >> 8) & 0xFF) * 70 / 100;
    (r << 24) | (g << 16) | (b << 8) | 0xFF
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// 取所有文本元素。
    fn texts(elements: &[Element]) -> Vec<String> {
        elements
            .iter()
            .filter(|element| element.kind == ElementKind::Text)
            .map(|element| element.text.clone())
            .collect()
    }

    #[test]
    fn lays_out_top_level_stack() {
        let blocks = json!({
            "hat": {"opcode": "event_whenflagclicked", "next": "move", "topLevel": true,
                     "x": 40, "y": 20, "inputs": {}, "fields": {}},
            "move": {"opcode": "motion_movesteps", "next": "bounce",
                      "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}},
            "bounce": {"opcode": "motion_ifonedgebounce", "next": null,
                        "inputs": {}, "fields": {}}
        });
        let elements = layout(&blocks).expect("布局");
        let text = texts(&elements);
        assert!(text.iter().any(|item| item.contains("⚑")));
        assert!(text.iter().any(|item| item.trim() == "移动"));
        assert!(text.iter().any(|item| item == "碰到边缘就反弹"));
        let slots: Vec<&str> = elements
            .iter()
            .filter(|element| element.kind == ElementKind::Slot)
            .map(|element| element.text.as_str())
            .collect();
        assert_eq!(slots, vec!["10"]);
        let slot = elements
            .iter()
            .find(|element| element.kind == ElementKind::Slot)
            .expect("槽位");
        assert_eq!(slot.input, "STEPS");
        assert_eq!(slot.input_kind, "literal");
        assert_eq!(slot.input_type, 4);
        assert_eq!(slot.block_id, "move");
        // 三块纵向排列，各 40 高。
        let heights: Vec<f64> = elements
            .iter()
            .filter(|element| element.kind == ElementKind::Block)
            .map(|element| element.h)
            .collect();
        assert_eq!(heights, vec![40.0, 40.0, 40.0]);
        // 整段脚本共享顶层块 ID，供拖拽。
        let scripts: Vec<&str> = elements
            .iter()
            .map(|element| element.script_id.as_str())
            .collect();
        assert!(scripts.iter().all(|id| *id == "hat"));
    }

    #[test]
    fn lays_out_nested_c_block() {
        let blocks = json!({
            "hat": {"opcode": "event_whenflagclicked", "next": "repeat", "topLevel": true,
                     "x": 0, "y": 0, "inputs": {}, "fields": {}},
            "repeat": {"opcode": "control_repeat", "next": null,
                        "inputs": {"TIMES": [1, [4, "10"]], "SUBSTACK": [2, "move"]},
                        "fields": {}},
            "move": {"opcode": "motion_movesteps", "next": null,
                      "inputs": {"STEPS": [1, [4, "5"]]}, "fields": {}}
        });
        let elements = layout(&blocks).expect("布局");
        // 帽子 + C 头 + 底栏 + 循环体里的移动 = 4 个块元素。
        let block_count = elements
            .iter()
            .filter(|element| element.kind == ElementKind::Block)
            .count();
        assert_eq!(block_count, 4);
        let footer = elements
            .iter()
            .find(|element| element.kind == ElementKind::Block && element.h == C_FOOTER)
            .expect("C 形底栏");
        assert!(footer.y > 40.0);
        // C 头在 40，循环体从 80 开始并缩进 16。
        let nested = elements
            .iter()
            .find(|element| element.kind == ElementKind::Block && element.y == 80.0)
            .expect("循环体");
        assert_eq!(nested.x, 16.0);
    }

    #[test]
    fn forever_is_open_c_without_footer() {
        let blocks = json!({
            "forever": {"opcode": "control_forever", "next": null, "topLevel": true,
                         "x": 0, "y": 0,
                         "inputs": {"SUBSTACK": [2, "move"]}, "fields": {}},
            "move": {"opcode": "motion_movesteps", "next": null,
                      "inputs": {"STEPS": [1, [4, "5"]]}, "fields": {}}
        });
        let elements = layout(&blocks).expect("布局");
        // 没有全宽底栏：不存在高度为 C_FOOTER 的块元素。
        assert!(
            !elements
                .iter()
                .any(|element| element.kind == ElementKind::Block && element.h == C_FOOTER),
            "重复执行不该有全宽底栏"
        );
        // 竖梁收尾：宽度等于竖梁宽，从头部底下延伸到循环体底部。
        let foot = elements
            .iter()
            .find(|element| element.kind == ElementKind::COpenFoot)
            .expect("开放 C 形竖梁收尾");
        assert_eq!(foot.w, BEAM_WIDTH);
        assert_eq!(foot.y, ROW_HEIGHT);
        assert_eq!(foot.h, ROW_HEIGHT, "竖梁应盖住一层循环体");
        // 重复执行没有 nextStatement：它自己底部没有连接点
        // （循环体末块仍可以继续接脚本）。
        assert!(
            !elements
                .iter()
                .any(|element| element.kind == ElementKind::NextConnector
                    && element.block_id == "forever"),
            "重复执行底部不该有接口"
        );
    }

    #[test]
    fn forever_and_repeat_place_body_alike() {
        let make_blocks = |opcode: &str| {
            json!({
                "top": {"opcode": opcode, "next": null, "topLevel": true,
                         "x": 0, "y": 0,
                         "inputs": {"TIMES": [1, [4, "10"]], "SUBSTACK": [2, "move"]},
                         "fields": {}},
                "move": {"opcode": "motion_movesteps", "next": null,
                          "inputs": {"STEPS": [1, [4, "5"]]}, "fields": {}}
            })
        };
        let forever = layout(&make_blocks("control_forever")).expect("布局");
        let repeat = layout(&make_blocks("control_repeat")).expect("布局");
        fn body_of(elements: &[Element]) -> &Element {
            elements
                .iter()
                .find(|element| element.kind == ElementKind::Block && element.y == ROW_HEIGHT)
                .expect("循环体子块")
        }
        // 两种 C 形块的循环体子块定位一致。
        assert_eq!(body_of(&forever).x, body_of(&repeat).x);
        assert_eq!(body_of(&forever).y, body_of(&repeat).y);
        // 重复执行仍有全宽底栏，宽度与头部一致。
        let footer = repeat
            .iter()
            .find(|element| element.kind == ElementKind::Block && element.h == C_FOOTER)
            .expect("重复执行应有底栏");
        let head = repeat
            .iter()
            .find(|element| element.kind == ElementKind::Block && element.y == 0.0)
            .expect("头部");
        assert_eq!(footer.w, head.w);
    }

    #[test]
    fn menu_shadow_contributes_its_field_text() {
        let blocks = json!({
            "hat": {"opcode": "event_whenflagclicked", "next": "play", "topLevel": true,
                     "x": 0, "y": 0, "inputs": {}, "fields": {}},
            "play": {"opcode": "sound_playuntildone", "next": null,
                      "inputs": {"SOUND_MENU": [1, "menu"]}, "fields": {}},
            "menu": {"opcode": "sound_sounds_menu", "next": null, "inputs": {},
                      "fields": {"SOUND_MENU": ["Meow", null]}, "shadow": true}
        });
        let elements = layout(&blocks).expect("布局");
        let slots: Vec<&str> = elements
            .iter()
            .filter(|element| element.kind == ElementKind::Slot)
            .map(|element| element.text.as_str())
            .collect();
        assert_eq!(slots, vec!["Meow"]);
    }

    #[test]
    fn say_for_secs_reads_official_and_legacy_text_names() {
        // 官方 sb3 用 TEXT，旧 Tesslo 工程是 MESSAGE：两种输入名都要能定位到槽位。
        for input_name in ["TEXT", "MESSAGE"] {
            let blocks = json!({
                "hat": {"opcode": "event_whenflagclicked", "next": "say", "topLevel": true,
                         "x": 0, "y": 0, "inputs": {}, "fields": {}},
                "say": {"opcode": "looks_sayforsecs", "next": null,
                         "inputs": {(input_name): [1, [10, "你好"]],
                                    "SECS": [1, [4, "2"]]},
                         "fields": {}}
            });
            let elements = layout(&blocks).expect("布局");
            let slots: Vec<(&str, &str)> = elements
                .iter()
                .filter(|element| element.kind == ElementKind::Slot && element.block_id == "say")
                .map(|element| (element.input.as_str(), element.text.as_str()))
                .collect();
            assert_eq!(
                slots,
                vec![("TEXT", "你好"), ("SECS", "2")],
                "{input_name} 输入名应当都能定位到槽位"
            );
        }
    }

    #[test]
    fn empty_forever_keeps_mouth_but_no_footer_or_tail() {
        let blocks = json!({
            "forever": {"opcode": "control_forever", "next": null, "topLevel": true,
                         "x": 40, "y": 60, "inputs": {}, "fields": {}}
        });
        let elements = layout(&blocks).expect("布局");
        // 空循环体仍留嘴部，可以接一段脚本。
        let mouth = elements
            .iter()
            .find(|element| element.kind == ElementKind::SubstackConnector)
            .expect("嘴部连接点");
        assert_eq!(mouth.x, 40.0 + BEAM_WIDTH);
        assert_eq!(mouth.y, 100.0);
        assert_eq!(mouth.text, "forever");
        // 竖梁只到空循环体底部，没有底栏，也没有尾部连接点。
        let foot = elements
            .iter()
            .find(|element| element.kind == ElementKind::COpenFoot)
            .expect("开放 C 形竖梁收尾");
        assert_eq!(foot.h, EMPTY_BODY);
        assert!(foot.y + foot.h < 60.0 + ROW_HEIGHT + EMPTY_BODY + C_FOOTER);
        assert!(
            !elements
                .iter()
                .any(|element| element.kind == ElementKind::NextConnector),
            "重复执行底部不该有接口"
        );
    }

    #[test]
    fn empty_repeat_exposes_mouth_and_tail_connectors() {
        let blocks = json!({
            "repeat": {"opcode": "control_repeat", "next": null, "topLevel": true,
                        "x": 40, "y": 60,
                        "inputs": {"TIMES": [1, [4, "10"]]}, "fields": {}}
        });
        let elements = layout(&blocks).expect("布局");
        let mouth = elements
            .iter()
            .find(|element| element.kind == ElementKind::SubstackConnector)
            .expect("嘴部连接点");
        assert_eq!(mouth.x, 40.0 + BEAM_WIDTH);
        assert_eq!(mouth.y, 100.0);
        assert_eq!(mouth.text, "repeat");
        let tail = elements
            .iter()
            .find(|element| element.kind == ElementKind::NextConnector)
            .expect("尾部连接点");
        assert_eq!(tail.y, 60.0 + 40.0 + EMPTY_BODY + C_FOOTER);
        assert_eq!(tail.text, "repeat");
    }

    #[test]
    fn tail_connector_follows_last_stack_block() {
        let blocks = json!({
            "a": {"opcode": "motion_movesteps", "next": "b", "topLevel": true,
                   "x": 0, "y": 0, "inputs": {"STEPS": [1, [4, "1"]]}, "fields": {}},
            "b": {"opcode": "looks_show", "next": null, "inputs": {}, "fields": {}}
        });
        let elements = layout(&blocks).expect("布局");
        let connector = elements
            .iter()
            .find(|element| element.kind == ElementKind::NextConnector)
            .expect("尾部连接点");
        assert_eq!(connector.text, "b");
        assert_eq!(connector.y, 80.0);
    }

    #[test]
    fn nested_reporter_renders_its_own_slots() {
        let blocks = json!({
            "move": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                     "x": 0, "y": 0, "inputs": {"STEPS": [3, "add", [4, "0"]]}, "fields": {}},
            "add": {"opcode": "operator_add", "next": null,
                    "inputs": {"NUM1": [1, [4, "2"]], "NUM2": [1, [4, "3"]]}, "fields": {}}
        });
        let elements = layout(&blocks).expect("布局");
        let slot = elements
            .iter()
            .find(|element| element.kind == ElementKind::Slot)
            .expect("槽位");
        assert_eq!(slot.text, "2 + 3");
        assert_eq!(slot.input_kind, "reporter");
        assert_eq!(slot.input_block_id, "add");
    }

    #[test]
    fn ignores_non_top_level_blocks_and_reports_unknown() {
        let blocks = json!({
            "loose": {"opcode": "motion_movesteps", "next": null, "inputs": {}, "fields": {}},
            "hat": {"opcode": "something_custom", "next": null, "topLevel": true,
                     "x": 0, "y": 0, "inputs": {}, "fields": {}}
        });
        let elements = layout(&blocks).expect("布局");
        let block_count = elements
            .iter()
            .filter(|element| element.kind == ElementKind::Block)
            .count();
        assert_eq!(block_count, 1);
        assert!(texts(&elements).iter().any(|item| item == "未知积木"));
    }
}

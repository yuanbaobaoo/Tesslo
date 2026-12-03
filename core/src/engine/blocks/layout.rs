//! 几何排版：把中间结构排成显示列表。

use super::*;

/// 文本宽度估算：CJK 按 1 个字号，ASCII 按 0.56 个字号（16px 内在字号下的
/// Helvetica 近似，见审计 §2.2）。
pub(crate) fn text_width(text: &str) -> f64 {
    text.chars()
        .map(|ch| if ch.is_ascii() { 0.56 } else { 1.0 })
        .sum::<f64>()
        * FONT_SIZE
}

/// 一行文本（hanging 基线）的 y：行顶 + 行高一半 − 0.44×字号。
/// 浏览器里 hanging 基线在字母基线上方约 0.8em、大写高约 0.72em，
/// 因此字形视觉中心 ≈ y + 0.44×字号，对齐行中即得此式。
pub(crate) fn text_top(row_top: f64, row_height: f64) -> f64 {
    row_top + row_height / 2.0 - 0.44 * FONT_SIZE
}

/// 一行里槽位的 y 与高：数字/文本/菜单槽统一 32，在行内垂直居中。
pub(crate) fn slot_rect(row_top: f64, row_height: f64) -> (f64, f64) {
    (row_top + (row_height - SLOT_HEIGHT) / 2.0, SLOT_HEIGHT)
}

/// 槽位里显示的文本：字面量、菜单字段或报告器文案。
pub(crate) fn reporter_text(
    id: &str,
    blocks: &HashMap<String, ParsedBlock>,
    depth: usize,
    locale: Locale,
) -> String {
    if depth > 2 {
        return String::new();
    }
    let Some(block) = blocks.get(id) else {
        return String::new();
    };
    let spec = spec_of_block(block, locale);
    if spec.shape != Shape::Reporter && spec.shape != Shape::Boolean {
        return spec.template.to_string();
    }
    let mut text = String::new();
    for (index, part) in spec.template.split("{}").enumerate() {
        text.push_str(part);
        let Some(name) = spec.slots.get(index) else {
            continue;
        };
        let value = match block.inputs.get(name.as_str()) {
            Some(InputValue::Literal(value, _)) => value.clone(),
            Some(InputValue::Block(child)) => reporter_text(child, blocks, depth + 1, locale),
            _ => block
                .fields
                .get(name.as_str())
                .map(|value| field_label(name, value, locale).to_string())
                .unwrap_or_default(),
        };
        text.push_str(&value);
    }
    text
}

/// 自定义积木原型 → 定义块里显示的文案：过程码字面量 + 参数名。
///
/// @param block - `procedures_prototype`。
/// @returns 如「加法 x y」。
pub(crate) fn prototype_text(block: &ParsedBlock) -> String {
    let Some(mutation) = &block.mutation else {
        return String::new();
    };
    let mut text = String::new();
    let mut rest = mutation.proccode.as_str();
    let mut argument = 0;
    while let Some(position) = rest.find('%') {
        text.push_str(&rest[..position]);
        let tail = &rest[position..];
        let placeholder = if tail.starts_with("%s") || tail.starts_with("%b") {
            Some(&tail[2..])
        } else {
            None
        };
        match placeholder {
            Some(after) => {
                if let Some(name) = mutation.argument_names.get(argument) {
                    text.push_str(name);
                }
                argument += 1;
                rest = after;
            }
            None => {
                text.push('%');
                rest = &tail[1..];
            }
        }
    }
    text.push_str(rest);
    text
}

pub(crate) fn slot_text(id: &str, blocks: &HashMap<String, ParsedBlock>, locale: Locale) -> String {
    let Some(block) = blocks.get(id) else {
        return String::new();
    };
    // 原型块没有字段，显示文案来自 mutation。
    if block.opcode == "procedures_prototype" {
        return prototype_text(block);
    }
    if block.shadow || block.opcode.ends_with("_menu") {
        let Some((name, value)) = block.fields.iter().next() else {
            return block.opcode.clone();
        };
        return field_label(name, value, locale).to_string();
    }
    let spec = spec_of_block(block, locale);
    spec.template.to_string()
}

/// 读积木输入：`looks_sayforsecs` 的文本输入官方名是 `TEXT`，旧 Tesslo 工程
/// 存的是 `MESSAGE`，读不到 `TEXT` 时按 `MESSAGE` 回退，否则旧工程会显示空槽。
pub(crate) fn slot_input<'a>(block: &'a ParsedBlock, name: &str) -> Option<&'a InputValue> {
    if name == "TEXT" {
        return block
            .inputs
            .get(name)
            .or_else(|| block.inputs.get("MESSAGE"));
    }
    block.inputs.get(name)
}

/// 一侧槽位的布局结果。
pub(crate) struct SlotLayout {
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
/// @param locale - 文案语言（几何不随语言变，只有模板与菜单文案不同）。
/// @returns 显示元素（按绘制顺序）。
pub fn layout(root: &Value, locale: Locale) -> Result<Vec<Element>, BlockError> {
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
        layout_stack(id, &blocks, x, y, &mut elements, id, locale);
    }
    Ok(elements)
}

/// 排一条积木链。
///
/// @returns 链条高度。
pub(crate) fn layout_stack(
    start: &str,
    blocks: &HashMap<String, ParsedBlock>,
    x: f64,
    y: f64,
    out: &mut Vec<Element>,
    script_id: &str,
    locale: Locale,
) -> f64 {
    let mut current = Some(start.to_string());
    let mut cursor_y = y;
    let mut total = 0.0;
    while let Some(id) = current {
        let Some(block) = blocks.get(&id) else {
            break;
        };
        let height = layout_block(&id, block, blocks, x, cursor_y, out, script_id, locale);
        cursor_y += height;
        total += height;
        current = block.next.clone();
    }
    total
}

/// 排一个积木（含 C 形块嵌套）。
///
/// @returns 该积木的总高度。
#[allow(clippy::too_many_arguments)]
pub(crate) fn layout_block(
    id: &str,
    block: &ParsedBlock,
    blocks: &HashMap<String, ParsedBlock>,
    x: f64,
    y: f64,
    out: &mut Vec<Element>,
    script_id: &str,
    locale: Locale,
) -> f64 {
    let spec = spec_of_block(block, locale);
    // 解析槽位文本与宽度。
    let mut slots: Vec<SlotLayout> = Vec::new();
    for name in &spec.slots {
        let (text, kind, type_code, child_id) = match slot_input(block, name) {
            Some(InputValue::Literal(text, code)) => {
                (text.clone(), "literal", *code, String::new())
            }
            Some(InputValue::Block(child)) => {
                let menu = blocks
                    .get(child)
                    .is_some_and(|menu| menu.shadow || menu.opcode.ends_with("_menu"));
                if menu {
                    (slot_text(child, blocks, locale), "menu", 0, child.clone())
                } else {
                    (
                        reporter_text(child, blocks, 0, locale),
                        "reporter",
                        0,
                        child.clone(),
                    )
                }
            }
            _ => (
                block
                    .fields
                    .get(name.as_str())
                    .map(|value| field_label(name, value, locale).to_string())
                    .unwrap_or_default(),
                "literal",
                10,
                String::new(),
            ),
        };
        let width = if type_code == 9 {
            COLOR_SLOT_WIDTH
        } else if kind == "menu" {
            // 菜单槽右侧要画白色 ▾ 箭头，预留箭头宽度。
            text_width(&text) + PADDING + MENU_ARROW_WIDTH
        } else {
            // 槽内文本左右各留 zelos `FIELD_BORDER_RECT_X_PADDING`（8）；
            // 最小宽按真机「0」槽 ≈28 内在单位。
            (text_width(&text) + 16.0).max(28.0)
        };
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
    // 音乐/画笔扩展块左侧有图标：先给图标区预留宽度，文本与槽位整体右移。
    let icon_reserve = if spec.icon.is_some() {
        ICON_RESERVED
    } else {
        0.0
    };
    let mut width =
        (PADDING * 2.0 + icon_reserve + text_part_width + slots_width).max(BLOCK_MIN_WIDTH);
    let is_c = spec.shape == Shape::C;
    let is_c_else = spec.shape == Shape::CElse;
    let is_c_open = spec.shape == Shape::COpen;
    // 本体高度：帽子块在行高之上有帽区；报告器/布尔块用更矮的圆头高度；
    // 带图标的扩展块行高由图标撑到 58（真机图 16 ≈39.5 CSS ÷ 0.675）。
    let hat_extra = if spec.shape == Shape::Hat {
        HAT_HEIGHT
    } else {
        0.0
    };
    let block_height = if spec.shape == Shape::Reporter || spec.shape == Shape::Boolean {
        REPORTER_HEIGHT
    } else if spec.icon.is_some() {
        ICON_ROW_HEIGHT + hat_extra
    } else {
        ROW_HEIGHT + hat_extra
    };
    // 开放 C 形（重复执行）同样排循环体，只是不画全宽底栏。
    let has_substack = is_c || is_c_else || is_c_open;
    let has_else = is_c_else;
    // 空循环体也要画底栏，否则 C 形块看起来是断的。
    let footer = if is_c || is_c_else { C_FOOTER } else { 0.0 };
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
                locale,
            ),
            _ => 0.0,
        };
        if body <= 0.0 { EMPTY_BODY } else { body }
    } else {
        0.0
    };
    // 双分支 C 形：「否则」栏固定一行，第二分支从它下面开始。
    let else_row_height = if has_else { ROW_HEIGHT } else { 0.0 };
    let else_body_height = if has_else {
        let else_y = y + ROW_HEIGHT + body_height + else_row_height;
        let body = match block.inputs.get("SUBSTACK2") {
            Some(InputValue::Block(child)) => layout_stack(
                child,
                blocks,
                x + BEAM_WIDTH,
                else_y,
                out,
                script_id,
                locale,
            ),
            _ => 0.0,
        };
        if body <= 0.0 { EMPTY_BODY } else { body }
    } else {
        0.0
    };
    // C 形块的头部/底栏要覆盖循环体宽度，否则循环体伸出框外。
    if has_substack {
        let body_bottom = y + ROW_HEIGHT + body_height + else_row_height + else_body_height;
        let body_right = out
            .iter()
            .filter(|element| element.y >= y + ROW_HEIGHT && element.y < body_bottom)
            .map(|element| element.x + element.w)
            .fold(0.0_f64, f64::max);
        width = width.max(body_right - x);
    }
    let total_height = block_height + body_height + else_row_height + else_body_height + footer;
    // 积木本体（后画会盖住循环体顶部，所以先画本体再画循环体不成立；
    // 这里先画循环体，再画头/底栏，保证层级正确）。
    out.push(Element {
        kind: ElementKind::Block,
        x,
        y,
        w: width,
        h: block_height,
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
        icon: spec
            .icon
            .map(|icon| icon.as_str().to_string())
            .unwrap_or_default(),
    });
    // 文本与槽位：带图标时从图标区之后开始；帽子块的行从帽下开始。
    let row_top = y + hat_extra;
    let row_height = if hat_extra > 0.0 {
        ROW_HEIGHT
    } else {
        block_height
    };
    let cursor_x = x + PADDING + icon_reserve;
    let mut text_cursor = 0.0;
    let template = &spec.template;
    for (index, part) in template.split("{}").enumerate() {
        if !part.is_empty() {
            out.push(Element {
                kind: ElementKind::Text,
                x: cursor_x + text_cursor,
                y: text_top(row_top, row_height),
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
                icon: String::new(),
            });
            text_cursor += text_width(part);
        }
        if index < slots.len() {
            let slot = &slots[index];
            let slot_x = cursor_x + text_cursor;
            let (slot_y, slot_height) = slot_rect(row_top, row_height);
            out.push(Element {
                kind: ElementKind::Slot,
                x: slot_x,
                y: slot_y,
                w: slot.width,
                h: slot_height,
                fill: darken(spec.color),
                text_color: 0xFFFFFFFF,
                font_size: FONT_SIZE,
                text: slot.text.clone(),
                script_id: script_id.to_string(),
                block_id: id.to_string(),
                input: spec.slots[index].to_string(),
                input_kind: slot.kind.to_string(),
                input_type: slot.type_code,
                input_block_id: slot.child_id.clone(),
                icon: String::new(),
            });
            text_cursor += slot.width + SLOT_GAP;
        }
    }
    if is_c_else {
        // 「否则」栏：全宽横条，文字单独绘制；第二分支挂在它下面。
        let else_label = match locale {
            Locale::ZhCn => "否则",
            Locale::En => "else",
        };
        let else_y = y + ROW_HEIGHT + body_height;
        out.push(Element {
            kind: ElementKind::ElseRow,
            x,
            y: else_y,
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
            icon: String::new(),
        });
        out.push(Element {
            kind: ElementKind::Text,
            x: x + PADDING,
            y: text_top(else_y, ROW_HEIGHT),
            w: 0.0,
            h: 0.0,
            fill: 0,
            text_color: 0xFFFFFFFF,
            font_size: FONT_SIZE,
            text: else_label.to_string(),
            script_id: script_id.to_string(),
            block_id: id.to_string(),
            input: String::new(),
            input_kind: String::new(),
            input_type: 0,
            input_block_id: String::new(),
            icon: String::new(),
        });
    }
    if is_c || is_c_else {
        let footer_y = y + ROW_HEIGHT + body_height + else_row_height + else_body_height;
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
            icon: String::new(),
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
            icon: String::new(),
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
            icon: String::new(),
        });
    }
    if has_else && !block.inputs.contains_key("SUBSTACK2") {
        // 「否则」分支为空：第二段脚本接口。
        out.push(Element {
            kind: ElementKind::SubstackConnector,
            x: x + BEAM_WIDTH,
            y: y + ROW_HEIGHT + body_height + else_row_height,
            w: 0.0,
            h: 0.0,
            fill: 0,
            text_color: 0,
            font_size: 0.0,
            text: id.to_string(),
            script_id: script_id.to_string(),
            block_id: id.to_string(),
            input: "SUBSTACK2".to_string(),
            input_kind: String::new(),
            input_type: 0,
            input_block_id: String::new(),
            icon: String::new(),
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
            icon: String::new(),
        });
    }
    total_height
}

/// 把颜色压暗到输入槽的底色。
pub(crate) fn darken(color: u32) -> u32 {
    let r = ((color >> 24) & 0xFF) * 70 / 100;
    let g = ((color >> 16) & 0xFF) * 70 / 100;
    let b = ((color >> 8) & 0xFF) * 70 / 100;
    (r << 24) | (g << 16) | (b << 8) | 0xFF
}

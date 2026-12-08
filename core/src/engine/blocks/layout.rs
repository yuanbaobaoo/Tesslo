//! 几何排版：把中间结构排成显示列表。

use super::*;

/// 文本宽度：优先用浏览器实测的 advance 宽，查不到时退回按字形估算。
///
/// 上游口径：`core/utils/dom.ts` 的 `getTextWidth()` 取元素的实际计算样式
/// （master CSS 胜出后的 `.blocklyText`：字重 500、字号 12pt = 16px、字族
/// `"Helvetica Neue", Helvetica, sans-serif`），交给 canvas `measureText`
/// 量 advance 宽并缓存。前端按同一参数实测后经宽度表传入
/// （见 `apps/ui/src/editor/text-metrics.ts`）。
///
/// 退回的估算沿用旧口径：CJK 按 1 个字号、ASCII 按 0.56 个字号
/// （16px 内在字号下的 Helvetica 近似，见审计 §2.2）。
pub(crate) fn text_width(text: &str, metrics: &TextMetrics) -> f64 {
    if let Some(width) = metrics.get(text) {
        return *width;
    }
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

/// 图片字段（上游 `field_image`）在行内的纵向位置。
///
/// 上游 `FieldImage` 上报的字段高 = 图像高 + `Y_PADDING`(=1)
/// （`core/field_image.ts`），绘制时字段顶 = 行中线 − 字段高 / 2
/// （`core/renderers/common/drawer.ts`），图像画在字段顶部 ⇒ 图像顶 =
/// 行中线 − (图像高 + 1) / 2。
///
/// @param row_top - 所在行的顶。
/// @param row_height - 所在行的高。
/// @param image_size - 图像本身的边长（不含字段的下内边距）。
/// @returns 图像元素的顶。
fn image_field_top(row_top: f64, row_height: f64, image_size: f64) -> f64 {
    row_top + row_height / 2.0 - (image_size + IMAGE_FIELD_Y_PADDING) / 2.0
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
    let mut slot_index = 0usize;
    // 多行报告器按行序拼接行内文字（上游没有「报告器文本」这个概念，
    // 这里只是槽位里显示嵌套报告器时的兜底文案）。
    for row in template::template_rows(&spec.template) {
        for part in row {
            match part {
                template::TemplatePart::Text(label) => text.push_str(&label),
                template::TemplatePart::Slot => {
                    let Some(name) = spec.slots.get(slot_index) else {
                        continue;
                    };
                    slot_index += 1;
                    let value = match block.inputs.get(name.as_str()) {
                        Some(InputValue::Literal(value, _)) => value.clone(),
                        Some(InputValue::Block(child)) => {
                            reporter_text(child, blocks, depth + 1, locale)
                        }
                        _ => block
                            .fields
                            .get(name.as_str())
                            .map(|value| field_label(name, value, locale).to_string())
                            .unwrap_or_default(),
                    };
                    text.push_str(&value);
                }
                // 图片字段不是文字，渲染时另画。
                template::TemplatePart::Image(_) => {}
            }
        }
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

/// 槽位里显示的文本：原型块取 mutation，菜单影子块取菜单项，其余按积木规格。
///
/// @param id - 槽内子块 ID。
/// @param blocks - 全部积木。
/// @param locale - 文案语言。
/// @returns 槽位显示文本。
pub(crate) fn slot_text(id: &str, blocks: &HashMap<String, ParsedBlock>, locale: Locale) -> String {
    let Some(block) = blocks.get(id) else {
        return String::new();
    };
    // 原型块没有字段，显示文案来自 mutation。
    if block.opcode == "procedures_prototype" {
        return prototype_text(block);
    }
    // 菜单影子块：文案是它自己的菜单项字段（上游菜单项值 → 官方文案）。
    if is_menu_shadow(&block.opcode) {
        let Some((name, value)) = block.fields.iter().next() else {
            return block.opcode.clone();
        };
        return field_label(name, value, locale).to_string();
    }
    // 其余（报告器、自制积木的参数报告器等）按积木规格的模板渲染。
    reporter_text(id, blocks, 0, locale)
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

/// 报告器嵌套的最大层数：防止工程数据里的环导致递归不收敛。
const MAX_REPORTER_DEPTH: usize = 4;

/// 报告器 / 布尔块的各输入行高（不含底部凸舌；这两类块没有 next 连接点）。
///
/// 上游 zelos 的行结构：顶行 `max(TOP_ROW_MIN_HEIGHT 4, 元素高 0)` = 4，
/// 间隔行 0，输入行 `max(哑输入下限, 行内元素高)`，底行 4。
/// 哑输入下限：普通块 `DUMMY_INPUT_MIN_HEIGHT` = 32、影子块
/// `DUMMY_INPUT_SHADOW_MIN_HEIGHT` = 24（影子块整块高 4 + 24 + 4 = 32）。
/// 内联输入接了子积木时元素高 = 子积木总高（zelos
/// `InlineInput.height = connectedBlockHeight`），所以布尔块里塞一个
/// 40 高的报告器时输入行 40、整块 48。
///
/// 多行报告器（上游 `isMultiRow`）按模板的行边界逐行给高度：上游
/// `shouldStartNewRow_()` 让每个值输入 / 哑输入都另起一行，行间间隔是
/// `MEDIUM_PADDING` = 8（见 `REPORTER_ROW_SPACER_HEIGHT`）。
///
/// @param block - 报告器或布尔块。
/// @param blocks - 全部积木。
/// @param locale - 文案语言。
/// @param depth - 当前嵌套层数。
/// @returns 各输入行高（按行序）。
pub(crate) fn reporter_row_heights(
    block: &ParsedBlock,
    blocks: &HashMap<String, ParsedBlock>,
    locale: Locale,
    depth: usize,
) -> Vec<f64> {
    let spec = spec_of_block(block, locale);
    let row_min = if block.shadow {
        SHADOW_INPUT_ROW_MIN_HEIGHT
    } else {
        REPORTER_INPUT_ROW_MIN_HEIGHT
    };
    let rows = template::template_rows(&spec.template);
    let mut heights = vec![row_min; rows.len()];
    if depth < MAX_REPORTER_DEPTH {
        for (index, name) in spec.slots.iter().enumerate() {
            let Some(InputValue::Block(child)) = slot_input(block, name) else {
                continue;
            };
            let Some(child_block) = blocks.get(child) else {
                continue;
            };
            // 菜单影子块在本仓是「行内字段」（layout_block 里 kind = "menu"），
            // 不是嵌套积木：它按固定槽高画在行内，不参与行高计算。
            // 不排除它时，菜单影子块会因 opcode 未登记而回退成堆叠块（48 高），
            // 把带菜单的报告器/布尔块整块撑到 56 高（正式版同类块是 40 高）。
            // 只排除**上游菜单影子块**：参数报告器等影子块是真正的嵌套积木，
            // 要参与行高计算。
            if is_menu_shadow(&child_block.opcode) {
                continue;
            }
            let row = slot_row_of(&rows, index);
            heights[row] =
                heights[row].max(child_block_height(child_block, blocks, locale, depth + 1));
        }
    }
    heights
}

/// 报告器 / 布尔块的总高（不含底部凸舌）。
///
/// 上游：顶行 4 + 顶行间隔 0 + 各输入行 + 行间间隔 8 + 尾间隔 0 + 底行 4。
///
/// @param row_heights - 各输入行高（按行序）。
/// @returns 块的总高。
fn reporter_total_height(row_heights: &[f64]) -> f64 {
    let mut height = REPORTER_TOP_ROW_HEIGHT + REPORTER_BOTTOM_ROW_HEIGHT;
    for (index, row_height) in row_heights.iter().enumerate() {
        height += row_height;
        if index + 1 < row_heights.len() {
            height += REPORTER_ROW_SPACER_HEIGHT;
        }
    }
    height
}

/// 报告器 / 布尔块的总高（不含底部凸舌）。
///
/// @param block - 报告器或布尔块。
/// @param blocks - 全部积木。
/// @param locale - 文案语言。
/// @param depth - 当前嵌套层数。
/// @returns 块的总高。
pub(crate) fn reporter_height(
    block: &ParsedBlock,
    blocks: &HashMap<String, ParsedBlock>,
    locale: Locale,
    depth: usize,
) -> f64 {
    reporter_total_height(&reporter_row_heights(block, blocks, locale, depth))
}

/// 槽位落在模板的第几行。
///
/// 上游按输入切行，字段跟着它所属的输入走，所以槽位随所在行一起换行。
///
/// @param rows - 模板的行。
/// @param slot_index - 槽位下标。
/// @returns 行号（槽位不存在时返回 0）。
fn slot_row_of(rows: &[Vec<template::TemplatePart>], slot_index: usize) -> usize {
    let mut seen = 0usize;
    for (row_index, parts) in rows.iter().enumerate() {
        for part in parts {
            if matches!(part, template::TemplatePart::Slot) {
                if seen == slot_index {
                    return row_index;
                }
                seen += 1;
            }
        }
    }
    0
}

/// 槽内子积木（报告器/布尔）的高度：
/// 报告器与布尔按上式算，其余形状退回普通行高。
///
/// @param block - 槽内子积木。
/// @param blocks - 全部积木。
/// @param locale - 文案语言。
/// @param depth - 当前嵌套层数。
/// @returns 子积木的总高。
fn child_block_height(
    block: &ParsedBlock,
    blocks: &HashMap<String, ParsedBlock>,
    locale: Locale,
    depth: usize,
) -> f64 {
    let spec = spec_of_block(block, locale);
    match spec.shape {
        Shape::Reporter | Shape::Boolean => reporter_height(block, blocks, locale, depth),
        _ => ROW_HEIGHT,
    }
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
    /// 槽位内形（上游 getNegativeSpacing_() 的内形判定）。
    inner: width::SlotInner,
}

/// 一行里的元素（按上游行内元素顺序）。
///
/// 上游一行里的元素是：扩展块图标、标签字段、内联输入槽、图片字段；
/// 相邻元素之间的间距恒为 MEDIUM_PADDING = 8。
enum RowPart {
    /// 文本标签（上游 field_label）。
    Text {
        /// 标签文字（上游已 trim()，不含首尾空格）。
        text: String,
        /// 文字宽。
        width: f64,
    },
    /// 槽位。
    Slot {
        /// 槽位下标（对应 slots）。
        index: usize,
    },
    /// 图片字段（上游 field_image，如运动方向图标）。
    Image {
        /// 图片标识（前端按它找资源）。
        id: String,
        /// 边长。
        size: f64,
    },
    /// 扩展块左侧图标（上游 field_image 40 × 40）。
    Icon {
        /// 边长。
        size: f64,
    },
    /// 扩展块图标右侧的竖直分隔线（上游 field_vertical_separator）。
    IconSeparator {
        /// 分隔线宽。
        width: f64,
    },
}

/// 构建所有脚本的显示列表。
///
/// @param root - 目标 JSON 里的 `blocks` 对象。
/// @param locale - 文案语言（几何不随语言变，只有模板与菜单文案不同）。
/// @returns 显示元素（按绘制顺序）。
/// 排布一个目标的积木（没有实测文字宽度，文本宽度按字形估算）。
///
/// @param root - 目标 JSON 里的 `blocks` 对象。
/// @param locale - 文案语言。
/// @returns 显示元素。
pub fn layout(root: &Value, locale: Locale) -> Result<Vec<Element>, BlockError> {
    layout_with_metrics(root, locale, &TextMetrics::new())
}

/// 排布一个目标的积木，按实测文字宽度排版。
///
/// @param root - 目标 JSON 里的 `blocks` 对象。
/// @param locale - 文案语言。
/// @param metrics - 文本实测宽度表（文本 → advance 宽）。
/// @returns 显示元素。
pub fn layout_with_metrics(
    root: &Value,
    locale: Locale,
    metrics: &TextMetrics,
) -> Result<Vec<Element>, BlockError> {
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
        layout_stack(id, &blocks, x, y, &mut elements, id, locale, metrics);
    }
    Ok(elements)
}

/// 排一条积木链。
///
/// @returns 链条高度。
#[allow(clippy::too_many_arguments)]
pub(crate) fn layout_stack(
    start: &str,
    blocks: &HashMap<String, ParsedBlock>,
    x: f64,
    y: f64,
    out: &mut Vec<Element>,
    script_id: &str,
    locale: Locale,
    metrics: &TextMetrics,
) -> f64 {
    let mut current = Some(start.to_string());
    let mut cursor_y = y;
    let mut total = 0.0;
    while let Some(id) = current {
        let Some(block) = blocks.get(&id) else {
            break;
        };
        let height = layout_block(
            &id, block, blocks, x, cursor_y, out, script_id, locale, metrics,
        );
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
    metrics: &TextMetrics,
) -> f64 {
    let spec = spec_of_block(block, locale);
    // 槽位与行内元素：上游一行的元素顺序 = 图标 → 标签 → 槽位 → 图片字段，
    // 相邻元素间距恒为 MEDIUM_PADDING = 8，文字按上游 trim。
    let slots = collect_slots(block, &spec, blocks, locale, metrics, 0);
    let rows = row_parts(&spec, &slots, metrics);
    let is_c = spec.shape == Shape::C;
    let is_c_else = spec.shape == Shape::CElse;
    // 上游 `shape_end` 的 C 形块（`control_forever`）：有全宽底栏，但没有 next
    // 连接点 ⇒ 底部平齐、无凸榫。
    let is_c_end = spec.shape == Shape::CEnd;
    let is_c_open = spec.shape == Shape::COpen;
    // C 形块尾部图片字段（上游 `args2` 的 `field_image`）：落在底栏内的
    // 一条独立哑输入行上（行顶 = 腔底沿 + 4、行高 24，见 `C_TAIL_ROW_*`），
    // 右对齐。
    let tail_image = super::spec::c_block_tail_image(&block.opcode);
    // 本体高度：帽子块在行高之上有帽区（上游口径的**总高增量**）；
    // 报告器/布尔块按内容算（顶行 + 输入行 + 底行）；
    // 带图标的扩展块行高由图标撑到 56（图标 40 + 行内上下留白 16）。
    let hat_extra = match spec.shape {
        Shape::Hat => HAT_HEIGHT,
        Shape::BowlerHat => BOWLER_HAT_HEIGHT,
        _ => 0.0,
    };
    let block_height = if spec.shape == Shape::Reporter || spec.shape == Shape::Boolean {
        reporter_height(block, blocks, locale, 0)
    } else if spec.icon.is_some() {
        ICON_ROW_HEIGHT + hat_extra
    } else if spec.shape == Shape::BowlerHat {
        // 礼帽块：帽 20 + 头部行 32 + 可见底栏 16 = 68，与上游 master 的
        // 「帽 → 头部行 → 间隔 → 底行」行结构逐段对应（总高与旧口径一致）。
        BOWLER_HAT_HEIGHT + BOWLER_ROW_HEIGHT + BOWLER_FOOTER
    } else {
        ROW_HEIGHT + hat_extra
    };
    // 块宽与行内容左偏移（上游模型，见 width.rs）：
    // 堆叠块 = 行首 8 + 内容 + 行尾 8；报告器/布尔块 = 内容 + 两端留白
    // （留白 = 输出形状宽 − 上游的负间距回收量）。
    let geometry = block_geometry(&spec, &rows, &slots, block_height);
    let mut width = geometry.width;
    // C 形块家族（普通 C、双分支 C、结束 C）都排循环体；只有开放 C 形
    // （`Shape::COpen`，当前无使用者）不画全宽底栏。
    let has_substack = is_c || is_c_else || is_c_end || is_c_open;
    let has_else = is_c_else;
    // 空循环体也要画底栏，否则 C 形块看起来是断的。
    // 底栏厚恒为 32（间隔 8 + 底行 24）：上游的尾部图片行就是这条底行，
    // 它只给底行放内容，不新增行、不改变底栏厚度。
    let footer = if is_c || is_c_else || is_c_end {
        C_FOOTER
    } else {
        0.0
    };
    // 先排循环体，拿到高度再画底栏。
    let substack = match block.inputs.get("SUBSTACK") {
        Some(InputValue::Block(child)) => Some(child.clone()),
        _ => None,
    };
    let body_height = if has_substack {
        let body = match substack.as_deref() {
            Some(child) => layout_stack(
                child,
                blocks,
                x + BEAM_WIDTH,
                y + ROW_HEIGHT,
                out,
                script_id,
                locale,
                metrics,
            ),
            None => 0.0,
        };
        if body <= 0.0 {
            EMPTY_BODY
        } else {
            // 内腔底沿比子块链底沿高 8：末块的凸舌正好填进嘴部凹口
            // （zelos `STATEMENT_BOTTOM_SPACER` = −`NOTCH_HEIGHT` = −8）。
            body + STATEMENT_BOTTOM_SPACER
        }
    } else {
        0.0
    };
    // 双分支 C 形：「否则」栏高度 = 上游两个 statement 之间的间隔行高
    // （`ELSE_ROW_HEIGHT` = 32），第二分支从它下面开始。
    let else_row_height = if has_else { ELSE_ROW_HEIGHT } else { 0.0 };
    let else_row_y = y + ROW_HEIGHT + body_height;
    let substack2 = match block.inputs.get("SUBSTACK2") {
        Some(InputValue::Block(child)) => Some(child.clone()),
        _ => None,
    };
    let else_body_height = if has_else {
        let body = match substack2.as_deref() {
            Some(child) => layout_stack(
                child,
                blocks,
                x + BEAM_WIDTH,
                else_row_y + else_row_height,
                out,
                script_id,
                locale,
                metrics,
            ),
            None => 0.0,
        };
        if body <= 0.0 {
            EMPTY_BODY
        } else {
            // 第二分支的内腔底沿同样比子块链底沿高 8。
            body + STATEMENT_BOTTOM_SPACER
        }
    } else {
        0.0
    };
    // 有 statement input 的块，块路径宽不小于 160（zelos
    // `STATEMENT_INPUT_SPACER_MIN_WIDTH`，来自间隔行的宽度）；
    // 子块更宽时子块可以伸出块路径（上游 `widthWithChildren`），
    // 不会把块路径撑宽。
    if has_substack {
        width = width.max(STATEMENT_SPACER_MIN_WIDTH);
    }
    let total_height = block_height + body_height + else_row_height + else_body_height + footer;
    // C 形块的内腔：左竖梁右侧的空腔，嘴部凹口与内腔子块的顶凹口对齐。
    let mut cavities: Vec<Cavity> = Vec::new();
    if is_c || is_c_else || is_c_end {
        cavities.push(Cavity {
            x: x + BEAM_WIDTH,
            y: y + block_height,
            w: width - BEAM_WIDTH,
            h: body_height,
            bottom_notch: cavity_bottom_notch(blocks, substack.as_ref(), locale),
        });
    }
    if is_c_else {
        cavities.push(Cavity {
            x: x + BEAM_WIDTH,
            y: else_row_y + else_row_height,
            w: width - BEAM_WIDTH,
            h: else_body_height,
            bottom_notch: cavity_bottom_notch(blocks, substack2.as_ref(), locale),
        });
    }
    // 「否则」栏先入列：C 形路径把这一栏整段填满并描边，放在它前面才不会盖掉外轮廓。
    if is_c_else {
        out.push(Element {
            kind: ElementKind::ElseRow,
            x,
            y: else_row_y,
            w: width,
            h: ELSE_ROW_HEIGHT,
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
            shape: String::new(),
            cavities: Vec::new(),
        });
    }
    // 积木本体：C 形块是一条连续路径（顶行 → 右侧 → 底栏 → 内腔 → 回到顶行），
    // 其余形状是本体矩形（后画会盖住循环体顶部，所以先画循环体再画本体）。
    out.push(Element {
        kind: ElementKind::Block,
        x,
        y,
        w: width,
        h: if is_c || is_c_else || is_c_end {
            total_height
        } else {
            block_height
        },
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
        // 结束 C 形（`Shape::CEnd`）与普通 C 形是同一条连续路径，只是底部
        // 不画凸榫 ⇒ 用独立形状名透给前端。
        shape: if is_c || is_c_else {
            SHAPE_C.to_string()
        } else {
            spec.shape.outline_name().to_string()
        },
        cavities,
    });
    // 每一行的（顶 y、行高）：报告器 / 布尔块按上游行结构逐行排（多行时
    // 行间有 MEDIUM_PADDING = 8 的间隔），其余形状只有一行。
    let row_boxes = row_boxes(
        spec.shape,
        block,
        blocks,
        locale,
        y,
        hat_extra,
        block_height,
    );
    for (row_index, row) in rows.iter().enumerate() {
        let (row_top, row_height) = row_boxes[row_index];
        // 行内容按上游顺序摆放：相邻元素之间恒留 MEDIUM_PADDING = 8。
        let mut cursor_x = x + geometry.content_x;
        for part in row {
            match part {
                RowPart::Text { text, width } => {
                    out.push(Element {
                        kind: ElementKind::Text,
                        x: cursor_x,
                        y: text_top(row_top, row_height),
                        w: 0.0,
                        h: 0.0,
                        fill: 0,
                        text_color: 0xFFFFFFFF,
                        font_size: FONT_SIZE,
                        text: text.clone(),
                        script_id: script_id.to_string(),
                        block_id: id.to_string(),
                        input: String::new(),
                        input_kind: String::new(),
                        input_type: 0,
                        input_block_id: String::new(),
                        icon: String::new(),
                        shape: String::new(),
                        cavities: Vec::new(),
                    });
                    cursor_x += width + width::ELEMENT_GAP;
                }
                RowPart::Slot { index } => {
                    let slot = &slots[*index];
                    let (slot_y, slot_height) = slot_rect(row_top, row_height);
                    out.push(Element {
                        kind: ElementKind::Slot,
                        x: cursor_x,
                        y: slot_y,
                        w: slot.width,
                        h: slot_height,
                        fill: darken(spec.color),
                        text_color: 0xFFFFFFFF,
                        font_size: FONT_SIZE,
                        text: slot.text.clone(),
                        script_id: script_id.to_string(),
                        block_id: id.to_string(),
                        input: spec.slots[*index].to_string(),
                        input_kind: slot.kind.to_string(),
                        input_type: slot.type_code,
                        input_block_id: slot.child_id.clone(),
                        icon: String::new(),
                        shape: String::new(),
                        cavities: Vec::new(),
                    });
                    cursor_x += slot.width + width::ELEMENT_GAP;
                }
                RowPart::Image { id: image_id, size } => {
                    // 图片字段（上游 field_image）：图像顶 = 行中线 − (图像高 + 字段
                    // 下内边距 1) / 2，资源由前端按 id 找。
                    out.push(Element {
                        kind: ElementKind::ImageField,
                        x: cursor_x,
                        y: image_field_top(row_top, row_height, *size),
                        w: *size,
                        h: *size,
                        fill: 0,
                        text_color: 0xFFFFFFFF,
                        font_size: FONT_SIZE,
                        text: image_id.clone(),
                        script_id: script_id.to_string(),
                        block_id: id.to_string(),
                        input: String::new(),
                        input_kind: String::new(),
                        input_type: 0,
                        input_block_id: String::new(),
                        icon: String::new(),
                        shape: String::new(),
                        cavities: Vec::new(),
                    });
                    cursor_x += size + width::ELEMENT_GAP;
                }
                RowPart::Icon { size } => {
                    // 图标与分隔线由积木本体元素携带（前端按块左缘绘制），这里只占位。
                    cursor_x += size + width::ELEMENT_GAP;
                }
                RowPart::IconSeparator {
                    width: separator_width,
                } => {
                    cursor_x += separator_width + width::ELEMENT_GAP;
                }
            }
        }
    }
    // C 形块尾部图片字段（上游 `args2`）：图片 24 × 24 右对齐，落在可见
    // 底栏内的一条哑输入行上。该行是「非首行 + 行内只有单个 `FieldImage`」
    // ⇒ 上游 zelos `finalizeVerticalAlignment_()` 把它的上下间隔行各收紧
    // `SMALL_PADDING` = 4、行高收紧 `MEDIUM_PADDING` = 8 ⇒ 行顶 = 腔底沿 + 4、
    // 行高 24。图像顶再按上游 `FieldImage.Y_PADDING` = 1 上移 0.5 ⇒ 图像顶 =
    // 腔底沿 + 3.5、图像底 = 块底沿 − 4.5。块高与底栏厚（32）都不变。
    // 开放 C 形（`Shape::COpen`，当前无使用者）在本仓没有底栏 ⇒ 没有底行
    // 可放这个图片，不画。
    if let Some(image_id) = tail_image.filter(|_| is_c || is_c_else || is_c_end) {
        let tail_row_top = y + block_height + body_height + C_TAIL_ROW_TOP_OFFSET;
        out.push(Element {
            kind: ElementKind::ImageField,
            x: x + width - C_TAIL_RIGHT_PADDING - width::IMAGE_FIELD_SIZE,
            y: image_field_top(tail_row_top, C_TAIL_ROW_HEIGHT, width::IMAGE_FIELD_SIZE),
            w: width::IMAGE_FIELD_SIZE,
            h: width::IMAGE_FIELD_SIZE,
            fill: 0,
            text_color: 0xFFFFFFFF,
            font_size: FONT_SIZE,
            text: image_id.to_string(),
            script_id: script_id.to_string(),
            block_id: id.to_string(),
            input: String::new(),
            input_kind: String::new(),
            input_type: 0,
            input_block_id: String::new(),
            icon: String::new(),
            shape: String::new(),
            cavities: Vec::new(),
        });
    }
    if is_c_else {
        // 「否则」栏：全宽横条，文字单独绘制；第二分支挂在它下面。
        let else_label = match locale {
            Locale::ZhCn => "否则",
            Locale::En => "else",
        };
        out.push(Element {
            kind: ElementKind::Text,
            x: x + width::STACK_ROW_PADDING,
            y: text_top(else_row_y, ELSE_ROW_HEIGHT),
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
            shape: String::new(),
            cavities: Vec::new(),
        });
    }
    if is_c_open {
        // 开放 C 形：左竖梁延伸到循环体底部，圆角收尾（无底栏、无底部凸起）。
        // 竖梁只盖内腔：尾部图片不撑高竖梁（开放 C 形没有底行可放它）。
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
            shape: SHAPE_C_OPEN_FOOT.to_string(),
            cavities: Vec::new(),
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
            shape: String::new(),
            cavities: Vec::new(),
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
            shape: String::new(),
            cavities: Vec::new(),
        });
    }
    // 脚本末尾：可以再接一段（拖到此处 = 追加）。
    // 「有没有 next **连接能力**」与「是不是链尾」是两件事：上游
    // `shape_end` 的块（`control_forever` / `control_delete_this_clone` /
    // 默认状态的 `control_stop`）无论是不是链尾都不能接下一块，故按形状判定，
    // 不按链尾特例。
    if block.next.is_none() && spec.shape.has_next_connection() {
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
            shape: String::new(),
            cavities: Vec::new(),
        });
    }
    total_height
}

/// 收集一个积木的全部槽位（文本、外观类别、宽度与内形）。
///
/// 槽宽按上游口径：
/// - 颜色槽是上游的 `colour_picker` 影子块（纯色内接框 + 白描边）；
/// - 字段型下拉 = 文字 + 边框矩形左右各 8 + 箭头区 20；
/// - 菜单影子块 = 文字 + 箭头区 20 + 影子块两侧各 12；
/// - 纯文字 getter = 文字本身；
/// - 接了子块 = 子块宽（上游 `InlineInput` 用子块宽）；
/// - 字面量 = 上游对应的影子块宽（数字 / 文本影子块是整块字段的报告器）；
/// - 空槽 = 上游空内联输入宽（16 + 2 × 16 = 48）。
///
/// @param block - 积木。
/// @param spec - 积木规格。
/// @param blocks - 全部积木。
/// @param locale - 文案语言。
/// @param metrics - 文本实测宽度表。
/// @param depth - 递归层数。
/// @returns 槽位布局。
fn collect_slots(
    block: &ParsedBlock,
    spec: &Spec,
    blocks: &HashMap<String, ParsedBlock>,
    locale: Locale,
    metrics: &TextMetrics,
    depth: usize,
) -> Vec<SlotLayout> {
    let mut slots: Vec<SlotLayout> = Vec::new();
    for name in &spec.slots {
        let (text, kind, type_code, child_id, has_value, inner) = match slot_input(block, name) {
            Some(InputValue::Literal(text, code)) => {
                // 颜色字面量（inputType 9）是独立的外观类别：纯色内接框 + 白描边。
                let kind = if *code == 9 { "colour" } else { "literal" };
                // 数字字面量的空值**保持空串**：master 的
                // `ScratchFieldNumber extends Blockly.FieldTextInput`，
                // `doClassValidation_` 是 `return ${newValue}`，空串不折成 0。
                // 上游 toolbox 给 ＋ / − 等运算块挂的是空的 `<field name="NUM"/>`
                // 影子，正式版调色板里这些槽是**空的白色椭圆**（设备实测）。
                let text = text.clone();
                // 字面量在上游对应一个影子块（数字 / 文本），影子块是圆头报告器。
                let inner = width::SlotInner::Child {
                    shape: Some(width::InnerShape::Round),
                };
                (text.clone(), kind, *code, String::new(), true, inner)
            }
            Some(InputValue::Block(child)) => {
                // 只有上游的菜单影子块才是「行内字段」（菜单型下拉）；
                // 参数报告器、原型块等影子块按嵌套积木处理。
                let menu = blocks
                    .get(child)
                    .is_some_and(|menu| is_menu_shadow(&menu.opcode));
                let inner = child_slot_inner(child, blocks, locale);
                let text = slot_text(child, blocks, locale);
                if menu {
                    (text, "menu", 0, child.clone(), true, inner)
                } else {
                    (text, "reporter", 0, child.clone(), true, inner)
                }
            }
            _ => {
                let text = block
                    .fields
                    .get(name.as_str())
                    .map(|value| field_label(name, value, locale).to_string())
                    .unwrap_or_default();
                // 字段外观按 (opcode, field) 分类（上游字段类型见 field_class.rs）：
                // - dropdown：字段型下拉（块主色底 + tertiary 描边 + 白字白箭头）；
                // - menu：上游是菜单影子块（secondary 底胶囊 + tertiary 描边 + 白箭头）；
                // - getter：上游是纯文字 getter（无底色、无描边、无箭头）。
                // 只有工程里真的带这个字段才按字段画；调色板里没给输入的占位槽
                // （如「如果 <条件> 那么」的空条件槽）仍按字面量槽处理。
                let has_field = block.fields.contains_key(name.as_str());
                let kind = if !has_field {
                    "literal"
                } else {
                    match classify_field(&block.opcode, name) {
                        Some(FieldClass::Dropdown) => "dropdown",
                        Some(FieldClass::Menu) => "menu",
                        Some(FieldClass::Getter) => "getter",
                        None => "literal",
                    }
                };
                // 空槽：内形 = 连接点形状（Boolean 检查 ⇒ 六边形，其余圆头）。
                let inner = width::SlotInner::Empty {
                    boolean_check: is_boolean_input(&block.opcode, name),
                };
                (text, kind, 10, String::new(), has_field, inner)
            }
        };
        // 角度影子块（`math_angle`）的字段不是 `FieldTextInput`，上游两端留白
        // 与数字 / 文本影子块不同（见 `width::angle_shadow_block_width`）。
        let is_angle = toolbox_shadow::is_angle_shadow(&block.opcode, name);
        let width = slot_width(
            &text, kind, type_code, &child_id, has_value, is_angle, blocks, locale, metrics, depth,
        );
        slots.push(SlotLayout {
            text,
            width,
            kind,
            type_code,
            child_id,
            inner,
        });
    }
    slots
}

/// 槽位宽（上游口径，见 collect_slots 的注释）。
///
/// @param text - 槽位文本。
/// @param kind - 槽位外观类别。
/// @param type_code - 字面量类型。
/// @param child_id - 槽内子块 ID。
/// @param has_value - 槽位是否带值。
/// @param is_angle - 槽位的影子块是不是角度字段（`math_angle`）。
/// @param blocks - 全部积木。
/// @param locale - 文案语言。
/// @param metrics - 文本实测宽度表。
/// @param depth - 递归层数。
/// @returns 槽宽。
#[allow(clippy::too_many_arguments)]
fn slot_width(
    text: &str,
    kind: &str,
    type_code: u32,
    child_id: &str,
    has_value: bool,
    is_angle: bool,
    blocks: &HashMap<String, ParsedBlock>,
    locale: Locale,
    metrics: &TextMetrics,
    depth: usize,
) -> f64 {
    let label_width = text_width(text, metrics);
    if type_code == 9 {
        return COLOR_SLOT_WIDTH;
    }
    match kind {
        // 字段型下拉：边框矩形左右各留 FIELD_BORDER_PADDING，右侧加箭头区。
        "dropdown" => label_width + FIELD_BORDER_PADDING * 2.0 + DROPDOWN_ARROW_AREA,
        // 菜单影子块：字段宽（文字 + 箭头区）+ 影子块两侧各 12。
        "menu" => width::menu_shadow_width(label_width + DROPDOWN_ARROW_AREA),
        // 纯文字 getter：只有文字本身，没有胶囊也没有箭头。
        "getter" => label_width,
        // 接了子块：槽宽 = 子块宽。
        "reporter" => child_block_width(child_id, blocks, locale, metrics, depth),
        // 字面量：上游对应一个影子块（数字 / 文本），块宽 = 文字宽 + 22，下限 40；
        // 角度影子块（`math_angle`）的字段不是 `FieldTextInput`，上游走字段基表
        // （两端各 12）⇒ 文字宽 + 24。
        _ if has_value => {
            if is_angle {
                width::angle_shadow_block_width(label_width)
            } else {
                width::shadow_block_width(label_width)
            }
        }
        // 空槽：上游空内联输入 = 16 + 2 × 16 = 48。
        _ => width::empty_inline_input_width(),
    }
}

/// 槽内子块的内形：按子块的输出形状判定。
///
/// 上游 `getNegativeSpacing_()` 取子块的 `outputShapeType`；不是报告器的
/// 子块没有输出形状（上游拿不到内形 ⇒ 不回收）。
///
/// @param child - 子块 ID。
/// @param blocks - 全部积木。
/// @param locale - 文案语言。
/// @returns 内形。
fn child_slot_inner(
    child: &str,
    blocks: &HashMap<String, ParsedBlock>,
    locale: Locale,
) -> width::SlotInner {
    let Some(block) = blocks.get(child) else {
        return width::SlotInner::Child { shape: None };
    };
    let shape = if is_menu_shadow(&block.opcode) {
        // 菜单影子块在上游是圆头报告器。
        Some(width::InnerShape::Round)
    } else {
        match spec_of_block(block, locale).shape {
            Shape::Reporter => Some(width::InnerShape::Round),
            Shape::Boolean => Some(width::InnerShape::Hexagonal),
            _ => None,
        }
    };
    width::SlotInner::Child { shape }
}

/// 子积木的块宽（上游模型）。
///
/// @param id - 子块 ID。
/// @param blocks - 全部积木。
/// @param locale - 文案语言。
/// @param metrics - 文本实测宽度表。
/// @param depth - 递归层数。
/// @returns 块宽。
fn child_block_width(
    id: &str,
    blocks: &HashMap<String, ParsedBlock>,
    locale: Locale,
    metrics: &TextMetrics,
    depth: usize,
) -> f64 {
    if depth > MAX_REPORTER_DEPTH {
        return 0.0;
    }
    let Some(block) = blocks.get(id) else {
        return 0.0;
    };
    let spec = spec_of_block(block, locale);
    let slots = collect_slots(block, &spec, blocks, locale, metrics, depth);
    let rows = row_parts(&spec, &slots, metrics);
    let block_height = match spec.shape {
        Shape::Reporter | Shape::Boolean => reporter_height(block, blocks, locale, depth),
        _ => ROW_HEIGHT,
    };
    block_geometry(&spec, &rows, &slots, block_height).width
}

/// 按模板顺序拼出各行的行内元素。
///
/// 扩展块的图标与分隔线排在首行行首（上游 `createRows_()`：图标总是第一行
/// 最前），随后是模板拆出的文字 / 槽位 / 图片字段。模板里的换行就是行边界
/// （上游的行结构，见 `template.rs` 的说明）。
///
/// @param spec - 积木规格。
/// @param slots - 槽位。
/// @param metrics - 文本实测宽度表。
/// @returns 每行的行内元素。
fn row_parts(spec: &Spec, slots: &[SlotLayout], metrics: &TextMetrics) -> Vec<Vec<RowPart>> {
    let mut rows: Vec<Vec<RowPart>> = Vec::new();
    let mut slot_index = 0usize;
    for (row_index, parts) in template::template_rows(&spec.template).iter().enumerate() {
        let mut row: Vec<RowPart> = Vec::new();
        if row_index == 0 && spec.icon.is_some() {
            row.push(RowPart::Icon { size: ICON_SIZE });
            row.push(RowPart::IconSeparator {
                width: ICON_SEPARATOR,
            });
        }
        for part in parts {
            match part {
                template::TemplatePart::Text(text) => {
                    let width = text_width(text, metrics);
                    row.push(RowPart::Text {
                        text: text.clone(),
                        width,
                    });
                }
                template::TemplatePart::Slot => {
                    if slot_index < slots.len() {
                        row.push(RowPart::Slot { index: slot_index });
                        slot_index += 1;
                    }
                }
                template::TemplatePart::Image(image_id) => {
                    row.push(RowPart::Image {
                        id: image_id.clone(),
                        size: width::IMAGE_FIELD_SIZE,
                    });
                }
            }
        }
        rows.push(row);
    }
    rows
}

/// 每一行的（顶 y、行高）。
///
/// 报告器 / 布尔块按上游行结构逐行排：顶行 4 + 顶行间隔 0 + 各输入行 +
/// 行间间隔 8 + 尾间隔 0 + 底行 4。其余形状只有一行：堆叠块整块高、
/// 帽块从帽下开始、礼帽块头部行高 32。
///
/// @param shape - 积木形状。
/// @param block - 积木。
/// @param blocks - 全部积木。
/// @param locale - 文案语言。
/// @param y - 块顶 y。
/// @param hat_extra - 帽区抬高。
/// @param block_height - 块高。
/// @returns 每行的（顶 y、行高）。
#[allow(clippy::too_many_arguments)]
fn row_boxes(
    shape: Shape,
    block: &ParsedBlock,
    blocks: &HashMap<String, ParsedBlock>,
    locale: Locale,
    y: f64,
    hat_extra: f64,
    block_height: f64,
) -> Vec<(f64, f64)> {
    match shape {
        Shape::Reporter | Shape::Boolean => {
            let heights = reporter_row_heights(block, blocks, locale, 0);
            let mut top = y + REPORTER_TOP_ROW_HEIGHT;
            let mut boxes = Vec::with_capacity(heights.len());
            for (index, height) in heights.iter().enumerate() {
                boxes.push((top, *height));
                top += height;
                if index + 1 < heights.len() {
                    top += REPORTER_ROW_SPACER_HEIGHT;
                }
            }
            boxes
        }
        Shape::BowlerHat => vec![(y + hat_extra, BOWLER_ROW_HEIGHT)],
        _ if hat_extra > 0.0 => vec![(y + hat_extra, ROW_HEIGHT)],
        _ => vec![(y, block_height)],
    }
}

/// 块的几何：块宽与行内容左偏移。
struct BlockGeometry {
    /// 块宽。
    width: f64,
    /// 行内容左偏移（相对块左缘）。
    content_x: f64,
}

/// 算块宽与行内容左偏移（上游模型）。
///
/// 堆叠块（含帽块、礼帽块、C 形块的文字行）：行首 8 + 内容 + 行尾 8。
/// 报告器 / 布尔块：两端尖角各占一个输出形状宽，按上游的负间距回收后，
/// 两端实际留白 = 输出形状宽 − 回收量；多行报告器走上游的多行回收分支
/// （`width::reporter_geometry` 的 `input_rows`）。
///
/// 块宽 = 各行内容宽的**最大值**（上游 `computeBounds_()` 取各行宽的最大值），
/// 不是各行元素之和。
///
/// @param spec - 积木规格。
/// @param rows - 各行的行内元素。
/// @param slots - 槽位。
/// @param block_height - 块高（报告器 / 布尔用）。
/// @returns 块宽与行内容左偏移。
fn block_geometry(
    spec: &Spec,
    rows: &[Vec<RowPart>],
    slots: &[SlotLayout],
    block_height: f64,
) -> BlockGeometry {
    let mut content = 0.0_f64;
    for row in rows {
        content = content.max(row_content_width(row, slots));
    }
    match spec.shape {
        Shape::Reporter | Shape::Boolean => {
            let outer = if spec.shape == Shape::Boolean {
                width::OutputShape::Hexagonal
            } else {
                width::OutputShape::Round
            };
            let cw = width::output_shape_width(block_height);
            let left = rows
                .first()
                .and_then(|row| row.first())
                .map_or(width::EdgeShape::Label, |part| edge_of(part, slots));
            let right = rows
                .last()
                .and_then(|row| row.last())
                .map_or(width::EdgeShape::Label, |part| edge_of(part, slots));
            let (block_width, inset_left, _) =
                width::reporter_geometry(outer, content, cw, left, right, rows.len());
            BlockGeometry {
                width: block_width,
                content_x: inset_left,
            }
        }
        // 礼帽块：上游 master 把块宽覆写成「头部宽 + MEDIUM_PADDING」。
        Shape::BowlerHat => BlockGeometry {
            width: BOWLER_SIDE_PADDING * 2.0 + content,
            content_x: BOWLER_SIDE_PADDING,
        },
        _ => BlockGeometry {
            width: width::STACK_ROW_PADDING * 2.0 + content,
            content_x: width::STACK_ROW_PADDING,
        },
    }
}

/// 行首 / 行尾元素的类别。
///
/// @param part - 行内元素。
/// @param slots - 槽位。
/// @returns 元素类别。
fn edge_of(part: &RowPart, slots: &[SlotLayout]) -> width::EdgeShape {
    match part {
        RowPart::Text { .. } => width::EdgeShape::Label,
        RowPart::Slot { index } => {
            let slot = &slots[*index];
            match slot.kind {
                // 字段型下拉与纯文字 getter 在上游是**字段**，不是内联输入。
                "dropdown" | "getter" => width::EdgeShape::Label,
                _ => width::EdgeShape::Slot(slot.inner),
            }
        }
        // 图片字段与扩展块图标在上游是字段。
        RowPart::Image { .. } | RowPart::Icon { .. } | RowPart::IconSeparator { .. } => {
            width::EdgeShape::Label
        }
    }
}

/// 行内容宽：元素宽之和 + 相邻元素间距。
///
/// @param parts - 行内元素。
/// @param slots - 槽位。
/// @returns 内容宽。
fn row_content_width(parts: &[RowPart], slots: &[SlotLayout]) -> f64 {
    if parts.is_empty() {
        return 0.0;
    }
    let sum: f64 = parts.iter().map(|part| part_width(part, slots)).sum();
    sum + width::ELEMENT_GAP * (parts.len() as f64 - 1.0)
}

/// 一个行内元素的宽。
///
/// @param part - 行内元素。
/// @param slots - 槽位。
/// @returns 元素宽。
fn part_width(part: &RowPart, slots: &[SlotLayout]) -> f64 {
    match part {
        RowPart::Text { width, .. } => *width,
        RowPart::Slot { index } => slots[*index].width,
        RowPart::Image { size, .. } => *size,
        RowPart::Icon { size } => *size,
        RowPart::IconSeparator { width } => *width,
    }
}

/// 内腔下沿要不要挖嘴部凹口。
///
/// 上游 zelos 的 `StatementInput`（`core/renderers/zelos/measurables/inputs.ts`）
/// 沿子块链走到最后一块，只有末块**没有** next 连接时才把
/// `connectedBottomNextConnection` 置真；`drawStatementInput_`
/// （`core/renderers/zelos/drawer.ts`）在该标志为真时**不**画嘴部凹口
/// （`input.connectedBottomNextConnection ? '' : (input.shape as Notch).pathLeft`）。
/// 换算成可观察的行为：
///
/// | 内腔 | 末块有 next 连接 | 挖凹口 |
/// |---|---|---|
/// | 空 | — | 挖 |
/// | 非空 | 有 | 挖 |
/// | 非空 | 无 | 不挖 |
///
/// 凹口是「此处还能接下一块」的视觉可供性：末块还能接就挖，接不了就不挖；
/// 空内腔当然还能接，也挖。
///
/// @param blocks - 全部积木。
/// @param start - 内腔子块链的首块；空内腔传 None。
/// @param locale - 文案语言（取积木形状用）。
/// @returns 该挖时返回 true。
fn cavity_bottom_notch(
    blocks: &HashMap<String, ParsedBlock>,
    start: Option<&String>,
    locale: Locale,
) -> bool {
    let Some(start) = start else {
        return true;
    };
    let Some(last) = last_block_of_chain(blocks, start) else {
        return true;
    };
    spec_of_block(last, locale).shape.has_next_connection()
}

// 沿子块链走到最后一块（上游 `getNextBlock()` 循环）：上游的链路一定完整，
// 本仓遇到断链（next 指向的块不存在）时停在最后一块能找到的位置。
fn last_block_of_chain<'a>(
    blocks: &'a HashMap<String, ParsedBlock>,
    start: &str,
) -> Option<&'a ParsedBlock> {
    let mut current = Some(start.to_string());
    let mut last: Option<&ParsedBlock> = None;
    while let Some(id) = current {
        let Some(block) = blocks.get(&id) else {
            break;
        };
        last = Some(block);
        current = block.next.clone();
    }
    last
}

/// 把颜色压暗到输入槽的底色。
pub(crate) fn darken(color: u32) -> u32 {
    let r = ((color >> 24) & 0xFF) * 70 / 100;
    let g = ((color >> 16) & 0xFF) * 70 / 100;
    let b = ((color >> 8) & 0xFF) * 70 / 100;
    (r << 24) | (g << 16) | (b << 8) | 0xFF
}

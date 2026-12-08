//! 模板解析：把积木模板拆成行内的元素序列（文本 / 槽位 / 图片字段）与行。
//!
//! 模板里的 `{}` 依次对应积木的输入槽；`{{图标名}}` 是图片字段——上游
//! 消息模板里的 `field_image` 参数（如 master
//! `scratch-blocks/src/blocks/motion.ts` 的 `rotate-right.svg`，24 × 24）。
//!
//! 模板里的**换行是行边界**：本仓按上游算出来的行结构把模板切段。上游的
//! 行结构由三条规则决定（blockly 12.5.1 + master scratch-blocks 源码）：
//! 1. `core/block.ts` 的 `interpolate()`：消息按**占位符顺序**拆成元素，字段
//!    （标签 / 下拉 / 变量）先攒在栈上，撞上下一个输入才挂到那个输入上；
//!    消息末尾若不是输入，再补一个哑输入（`input_dummy`）来承载尾部字段；
//! 2. `core/block.ts` 的 `getInputsInline()`：块没显式 `setInputsInline(true)`
//!    时按启发式判定——两个相邻哑输入 ⇒ 不内联；值输入后跟哑输入 ⇒ 内联；
//!    存在 `input_end_row` ⇒ 内联；否则不内联；
//! 3. `core/renderers/zelos/info.ts` 的 `shouldStartNewRow_()`：不内联时
//!    （`isMultiRow`）每个值输入 / 哑输入都另起一行——**只有存在第二个输入
//!    才会真的分行**，单输入的块即便不内联也仍是一行。
//!
//! master scratch-blocks 的 `shape_statement` / `shape_hat` / `shape_end` /
//! `output_number` / `output_string` / `output_boolean` 扩展都会显式
//! `setInputsInline(true)`，所以启发式只对少数块生效。
//!
//! 上游 `core/block.ts` 的 `stringToFieldJson()` 会把消息分片 `trim()`,
//! 裁空后**不生成字段**——所以本仓的模板分片同样裁首尾空格，裁掉的空隙
//! 由行内元素间距（`MEDIUM_PADDING` = 8）承担，而不是留在文字里。

/// 槽位占位符。
const SLOT_MARKER: &str = "{}";
/// 图片字段占位符的起止标记。
const IMAGE_MARKER_START: &str = "{{";
/// 图片字段占位符的结束标记。
const IMAGE_MARKER_END: &str = "}}";
/// 行分隔符：模板里的换行表示上游的一行边界。
const ROW_SEPARATOR: char = '\n';

/// 模板的一段。
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum TemplatePart {
    /// 文本分片（已裁首尾空格；空分片不会出现）。
    Text(String),
    /// 槽位（按出现顺序对应规格里的槽位表）。
    Slot,
    /// 图片字段（上游 `field_image`）。
    Image(String),
}

/// 把模板拆成行；每行是一串行内元素。
///
/// @param template - 积木模板。
/// @returns 按行分组的行内元素。
pub(crate) fn template_rows(template: &str) -> Vec<Vec<TemplatePart>> {
    template.split(ROW_SEPARATOR).map(segment_parts).collect()
}

/// 把一段（不含换行的）模板拆成行内元素序列。
///
/// @param segment - 模板的一段。
/// @returns 行内元素序列。
fn segment_parts(segment: &str) -> Vec<TemplatePart> {
    let mut parts: Vec<TemplatePart> = Vec::new();
    let mut rest = segment;
    loop {
        // 图片字段先判：它的标记里虽然不含 "{}"，但固定顺序更安全。
        if let Some(start) = rest.find(IMAGE_MARKER_START) {
            let (before, after) = rest.split_at(start);
            let after = &after[IMAGE_MARKER_START.len()..];
            let Some(end) = after.find(IMAGE_MARKER_END) else {
                // 标记没闭合：整段按普通文字处理，别把后面的槽位吞掉。
                push_text(&mut parts, rest);
                return parts;
            };
            push_text(&mut parts, before);
            parts.push(TemplatePart::Image(after[..end].to_string()));
            rest = &after[end + IMAGE_MARKER_END.len()..];
            continue;
        }
        if let Some(position) = rest.find(SLOT_MARKER) {
            let (before, after) = rest.split_at(position);
            push_text(&mut parts, before);
            parts.push(TemplatePart::Slot);
            rest = &after[SLOT_MARKER.len()..];
            continue;
        }
        push_text(&mut parts, rest);
        return parts;
    }
}

/// 追加一段文字：裁首尾空格，裁空则不成段（上游不生成空标签字段）。
///
/// @param parts - 已解析的模板片段。
/// @param text - 原始文字分片。
fn push_text(parts: &mut Vec<TemplatePart>, text: &str) {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return;
    }
    parts.push(TemplatePart::Text(trimmed.to_string()));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_slots_and_trims_text() {
        let rows = template_rows("移动 {} 步");
        assert_eq!(rows.len(), 1, "单行模板只有一行");
        assert_eq!(
            rows[0],
            vec![
                TemplatePart::Text("移动".to_string()),
                TemplatePart::Slot,
                TemplatePart::Text("步".to_string()),
            ]
        );
    }

    #[test]
    fn drops_empty_text_parts() {
        let rows = template_rows("{} + {}");
        assert_eq!(
            rows[0],
            vec![
                TemplatePart::Slot,
                TemplatePart::Text("+".to_string()),
                TemplatePart::Slot,
            ]
        );
    }

    #[test]
    fn reads_image_fields() {
        let rows = template_rows("右转 {{rotate-right}} {} 度");
        assert_eq!(
            rows[0],
            vec![
                TemplatePart::Text("右转".to_string()),
                TemplatePart::Image("rotate-right".to_string()),
                TemplatePart::Slot,
                TemplatePart::Text("度".to_string()),
            ]
        );
    }

    #[test]
    fn keeps_unclosed_marker_as_text() {
        let rows = template_rows("右转 {{rotate-right");
        assert_eq!(
            rows[0],
            vec![TemplatePart::Text("右转 {{rotate-right".to_string())]
        );
    }

    #[test]
    fn newline_splits_rows() {
        let rows = template_rows("{} 的第 {}\n项");
        assert_eq!(rows.len(), 2, "换行切成两行");
        assert_eq!(
            rows[0],
            vec![
                TemplatePart::Slot,
                TemplatePart::Text("的第".to_string()),
                TemplatePart::Slot
            ]
        );
        assert_eq!(rows[1], vec![TemplatePart::Text("项".to_string())]);
    }
}

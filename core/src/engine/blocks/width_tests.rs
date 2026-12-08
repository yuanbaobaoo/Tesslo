//! 宽度模型测试：逐条覆盖上游宽度规则。
//!
//! 期望值按上游模型手算（数字来自 width.rs 的常量），并与批次 2c-C 的
//! 真机实测对照：正式版内在宽见 build/ui-1to1/fix-batch2c-upstream/ 的
//! 07-quantitative-table.md。

use super::layout::text_width;
use super::*;
use serde_json::json;

/// 估算口径下的文字宽（无实测宽度表时按字形估算）。
fn estimated(text: &str) -> f64 {
    text_width(text, &TextMetrics::new())
}

/// 取积木本体元素。
fn body_of<'a>(elements: &'a [Element], block_id: &str) -> &'a Element {
    elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == block_id)
        .expect("积木本体")
}

/// 取积木的槽位元素。
fn slot_of<'a>(elements: &'a [Element], block_id: &str) -> &'a Element {
    elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot && element.block_id == block_id)
        .expect("槽位")
}

/// 取积木的文字元素（按绘制顺序）。
fn texts_of(elements: &[Element], block_id: &str) -> Vec<String> {
    elements
        .iter()
        .filter(|element| element.kind == ElementKind::Text && element.block_id == block_id)
        .map(|element| element.text.clone())
        .collect()
}

#[test]
fn stack_block_keeps_eight_padding_on_both_ends() {
    // 上游：行首 8 + 文字「移动」32 + 间距 8 + 数字槽 40 + 间距 8 + 文字「步」16
    // + 行尾 8 = 120（正式版实测 119.90）。
    let blocks = json!({
        "move": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = body_of(&elements, "move");
    assert_eq!(body.w, 120.0, "堆叠块宽应为 120");
    let slot = slot_of(&elements, "move");
    assert_eq!(slot.x, 48.0, "槽位应从 8 + 32 + 8 处开始");
    assert_eq!(slot.w, 40.0, "数字影子槽宽应为 40");
}

#[test]
fn labels_are_trimmed_and_gaps_come_from_element_spacing() {
    // 上游 stringToFieldJson() 裁掉消息分片的首尾空格，标签之间的空隙
    // 由 MEDIUM_PADDING = 8 承担。
    let blocks = json!({
        "move": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    assert_eq!(texts_of(&elements, "move"), vec!["移动", "步"]);
    let slot = slot_of(&elements, "move");
    // 文字宽与槽位起点之差就是行首留白加行内元素间距。
    let expected = width::STACK_ROW_PADDING + estimated("移动") + width::ELEMENT_GAP;
    assert!((slot.x - expected).abs() < 1e-9);
}

#[test]
fn empty_boolean_slots_keep_hexagonal_edges() {
    // 「与」：两个空的六边形槽（各 48 = 16 + 2 × 16）+ 间距 8 × 2 + 文字「与」16
    // = 128 内容；外形六边形 + 内形六边形 ⇒ 每端回收 8 ⇒ 块宽 144
    // （正式版实测 143.42）。
    let blocks = json!({
        "and": {"opcode": "operator_and", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = body_of(&elements, "and");
    assert_eq!(body.w, 144.0, "布尔块宽应为 144");
    let slots: Vec<&Element> = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Slot && element.block_id == "and")
        .collect();
    assert_eq!(slots.len(), 2);
    assert_eq!(slots[0].w, 48.0, "空内联输入宽应为 48");
    assert_eq!(slots[1].w, 48.0, "空内联输入宽应为 48");
    // 行内容从块左缘 + 8 起（两端回收后的留白）。
    assert_eq!(slots[0].x, 8.0, "行内容应从 8 处开始");
}

#[test]
fn round_slots_in_boolean_block_keep_the_tips_outside() {
    // 「50 > 50」：两个数字影子槽（各 40）+ 间距 8 × 2 + 文字「>」≈8.96
    // = 104.96 内容；外形六边形 + 内形圆形 ⇒ 不回收（尖角完全外凸）
    // ⇒ 每端留白 = 尖角宽 20 ⇒ 块宽 144.96（正式版实测 144.98）。
    let blocks = json!({
        "gt": {"opcode": "operator_gt", "next": null, "topLevel": true,
               "x": 0, "y": 0,
               "inputs": {"OPERAND1": [1, [4, "50"]], "OPERAND2": [1, [4, "50"]]},
               "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = body_of(&elements, "gt");
    let expected = 40.0 + 8.0 + estimated(">") + 8.0 + 40.0 + 20.0 + 20.0;
    assert!((body.w - expected).abs() < 1e-9, "布尔块宽应为 {expected}");
    let slots: Vec<&Element> = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Slot && element.block_id == "gt")
        .collect();
    assert_eq!(slots[0].x, 20.0, "行内容应从尖角宽 20 处开始");
}

#[test]
fn round_reporter_keeps_twelve_inside_the_caps() {
    // 「方向」：圆头报告器，行首/行尾都是标签 ⇒ 每端留白 = 基表 12
    // ⇒ 块宽 = 文字 32 + 24 = 56。
    let blocks = json!({
        "dir": {"opcode": "motion_direction", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = body_of(&elements, "dir");
    assert!((body.w - (estimated("方向") + 24.0)).abs() < 1e-9);
}

#[test]
fn number_slot_width_follows_shadow_block_model() {
    // 数字影子块 = 整块字段的报告器：宽 = 文字 + 22，下限 40。
    let blocks = json!({
        "short": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}},
        "long": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                 "x": 0, "y": 100, "inputs": {"STEPS": [1, [4, "0.25"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let short = slot_of(&elements, "short");
    let long = slot_of(&elements, "long");
    assert_eq!(short.w, 40.0, "两位数字影子槽宽应为下限 40");
    assert!((long.w - (estimated("0.25") + 22.0)).abs() < 1e-9);
}

#[test]
fn turn_direction_reserves_a_twenty_four_image_field() {
    // 上游「右转 ↻ 15 度」：行首 8 + 「右转」32 + 间距 8 + 图标 24 + 间距 8
    // + 数字槽 40 + 间距 8 + 「度」16 + 行尾 8 = 152（正式版实测 152.04）。
    let blocks = json!({
        "turn": {"opcode": "motion_turnright", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {"DEGREES": [1, [4, "15"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = body_of(&elements, "turn");
    let expected = 8.0
        + estimated("右转")
        + width::ELEMENT_GAP
        + width::IMAGE_FIELD_SIZE
        + width::ELEMENT_GAP
        + 40.0
        + width::ELEMENT_GAP
        + estimated("度")
        + 8.0;
    assert!((body.w - expected).abs() < 1e-9, "右转块宽应为 {expected}");
    let image = elements
        .iter()
        .find(|element| element.kind == ElementKind::ImageField)
        .expect("图片字段");
    assert_eq!(image.w, 24.0);
    assert_eq!(image.h, 24.0);
    assert_eq!(image.text, "rotate-right", "图片字段应带资源标识");
    assert_eq!(texts_of(&elements, "turn"), vec!["右转", "度"]);
}

#[test]
fn c_block_statement_row_indents_by_sixteen() {
    // C 形块 statement 行的行首间距 = STATEMENT_INPUT_PADDING_LEFT = 16
    // （内腔左竖梁），行尾 0（内腔子块可以伸出块路径）。
    let blocks = json!({
        "repeat": {"opcode": "control_repeat", "next": null, "topLevel": true,
                   "x": 0, "y": 0, "inputs": {"TIMES": [1, [4, "10"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = body_of(&elements, "repeat");
    assert_eq!(body.cavities.len(), 1);
    assert_eq!(body.cavities[0].x - body.x, 16.0, "内腔应缩进 16");
    assert_eq!(
        body.cavities[0].w,
        body.w - 16.0,
        "内腔右沿与块右沿齐平（行尾 0）"
    );
}

#[test]
fn reporter_min_width_splits_the_negative_spacing() {
    // 上游：回收后不足最小宽（8 + 2 × cw）时，把回收量在两端对半摊开。
    let (block_width, left, right) = width::reporter_geometry(
        width::OutputShape::Round,
        4.0,
        20.0,
        width::EdgeShape::Label,
        width::EdgeShape::Label,
        1,
    );
    assert_eq!(block_width, 48.0, "最小宽应为 8 + 2 × 20");
    assert_eq!(left, right, "两端留白应相等");
    // 夹到最小宽时上游把回收量对半摊开：内容在最小宽里居中
    // （(48 − 4) / 2 = 22）。
    assert!((left - 22.0).abs() < 1e-9, "两端各留 22");
}

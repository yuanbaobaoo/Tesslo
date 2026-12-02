//! 布局测试。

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

//! 布局测试。

use std::collections::HashMap;

use super::layout::text_width;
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
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let text = texts(&elements);
    assert!(text.iter().any(|item| item.contains("🏳")));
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
    // 三块纵向排列：帽子块 76（56 行高 + 20 帽高），普通块各 56。
    let heights: Vec<f64> = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Block)
        .map(|element| element.h)
        .collect();
    assert_eq!(
        heights,
        vec![ROW_HEIGHT + HAT_HEIGHT, ROW_HEIGHT, ROW_HEIGHT]
    );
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
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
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
    assert!(footer.y > ROW_HEIGHT);
    // C 头在帽块（行高 + 帽高）之下，循环体从再下一行开始并缩进一个竖梁宽。
    let nested = elements
        .iter()
        .find(|element| {
            element.kind == ElementKind::Block && element.y == ROW_HEIGHT + HAT_HEIGHT + ROW_HEIGHT
        })
        .expect("循环体");
    assert_eq!(nested.x, BEAM_WIDTH);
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
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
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
    let forever = layout(&make_blocks("control_forever"), Locale::ZhCn).expect("布局");
    let repeat = layout(&make_blocks("control_repeat"), Locale::ZhCn).expect("布局");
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
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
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
        let elements = layout(&blocks, Locale::ZhCn).expect("布局");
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
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    // 空循环体仍留嘴部，可以接一段脚本。
    let mouth = elements
        .iter()
        .find(|element| element.kind == ElementKind::SubstackConnector)
        .expect("嘴部连接点");
    assert_eq!(mouth.x, 40.0 + BEAM_WIDTH);
    assert_eq!(mouth.y, 60.0 + ROW_HEIGHT);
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
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let mouth = elements
        .iter()
        .find(|element| element.kind == ElementKind::SubstackConnector)
        .expect("嘴部连接点");
    assert_eq!(mouth.x, 40.0 + BEAM_WIDTH);
    assert_eq!(mouth.y, 60.0 + ROW_HEIGHT);
    assert_eq!(mouth.text, "repeat");
    let tail = elements
        .iter()
        .find(|element| element.kind == ElementKind::NextConnector)
        .expect("尾部连接点");
    assert_eq!(tail.y, 60.0 + ROW_HEIGHT + EMPTY_BODY + C_FOOTER);
    assert_eq!(tail.text, "repeat");
}

#[test]
fn tail_connector_follows_last_stack_block() {
    let blocks = json!({
        "a": {"opcode": "motion_movesteps", "next": "b", "topLevel": true,
               "x": 0, "y": 0, "inputs": {"STEPS": [1, [4, "1"]]}, "fields": {}},
        "b": {"opcode": "looks_show", "next": null, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let connector = elements
        .iter()
        .find(|element| element.kind == ElementKind::NextConnector)
        .expect("尾部连接点");
    assert_eq!(connector.text, "b");
    assert_eq!(connector.y, ROW_HEIGHT * 2.0);
}

#[test]
fn nested_reporter_renders_its_own_slots() {
    let blocks = json!({
        "move": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {"STEPS": [3, "add", [4, "0"]]}, "fields": {}},
        "add": {"opcode": "operator_add", "next": null,
                "inputs": {"NUM1": [1, [4, "2"]], "NUM2": [1, [4, "3"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot)
        .expect("槽位");
    assert_eq!(slot.text, "2 + 3");
    assert_eq!(slot.input_kind, "reporter");
    assert_eq!(slot.input_block_id, "add");
}

#[test]
fn if_else_renders_else_row_and_second_substack() {
    let blocks = json!({
        "ifelse": {"opcode": "control_if_else", "next": null, "topLevel": true,
                    "x": 0, "y": 0,
                    "inputs": {"SUBSTACK": [2, "first"], "SUBSTACK2": [2, "second"]},
                    "fields": {}},
        "first": {"opcode": "looks_show", "next": null, "inputs": {}, "fields": {}},
        "second": {"opcode": "looks_hide", "next": null, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let else_row = elements
        .iter()
        .find(|element| element.kind == ElementKind::ElseRow)
        .expect("否则栏");
    assert_eq!(else_row.y, ROW_HEIGHT * 2.0, "第一分支占满头部之下一行");
    assert!(texts(&elements).iter().any(|text| text == "否则"));
    let second = elements
        .iter()
        .find(|element| {
            element.kind == ElementKind::Block
                && element.text.is_empty()
                && element.y == ROW_HEIGHT * 3.0
        })
        .expect("第二分支");
    assert_eq!(second.x, BEAM_WIDTH);
    // 头部 56 + 第一分支 56 + 否则栏 56 + 第二分支 56 + 底栏 22.4。
    let tail = elements
        .iter()
        .find(|element| element.kind == ElementKind::NextConnector && element.block_id == "ifelse")
        .expect("尾部连接点");
    assert_eq!(tail.y, ROW_HEIGHT * 4.0 + C_FOOTER);
}

#[test]
fn dropdown_fields_show_official_zh_cn_labels() {
    let blocks = json!({
        "style": {"opcode": "motion_setrotationstyle", "next": null, "topLevel": true,
                   "x": 0, "y": 0, "inputs": {}, "fields": {"STYLE": ["left-right", null]}},
        "goto": {"opcode": "motion_goto", "next": null, "topLevel": true,
                  "x": 0, "y": 60, "inputs": {"TO": [1, "gotoMenu"]}, "fields": {}},
        "gotoMenu": {"opcode": "motion_goto_menu", "next": null,
                      "inputs": {}, "fields": {"TO": ["_random_", null]}, "shadow": true}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let slots: Vec<&str> = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Slot)
        .map(|element| element.text.as_str())
        .collect();
    assert_eq!(slots, vec!["左右翻转", "随机位置"]);
}

#[test]
fn ignores_non_top_level_blocks_and_reports_unknown() {
    let blocks = json!({
        "loose": {"opcode": "motion_movesteps", "next": null, "inputs": {}, "fields": {}},
        "hat": {"opcode": "something_custom", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let block_count = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Block)
        .count();
    assert_eq!(block_count, 1);
    assert!(texts(&elements).iter().any(|item| item == "未知积木"));
}

#[test]
fn lays_out_list_blocks_in_official_slot_order() {
    let blocks = json!({
        "add": {"opcode": "data_addtolist", "next": "insert", "topLevel": true,
                 "x": 0, "y": 0,
                 "inputs": {"ITEM": [1, [10, "东西"]]},
                 "fields": {"LIST": ["清单", "list-1"]}},
        "insert": {"opcode": "data_insertatlist", "next": null,
                    "inputs": {"INDEX": [1, [4, "1"]], "ITEM": [1, [10, "东西"]]},
                    "fields": {"LIST": ["清单", "list-1"]}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let text = texts(&elements);
    assert!(text.iter().any(|item| item.trim() == "将"));
    assert!(text.iter().any(|item| item.trim() == "加入"));
    assert!(text.iter().any(|item| item.trim() == "在"));
    assert!(text.iter().any(|item| item.trim() == "项前插入"));
    let slots: Vec<(&str, &str)> = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Slot)
        .map(|element| (element.block_id.as_str(), element.text.as_str()))
        .collect();
    assert_eq!(
        slots,
        vec![
            ("add", "东西"),
            ("add", "清单"),
            ("insert", "清单"),
            ("insert", "1"),
            ("insert", "东西")
        ]
    );
}

#[test]
fn lays_out_procedure_definition_and_call_from_mutation() {
    let blocks = json!({
        "def": {"opcode": "procedures_definition", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {"custom_block": [1, "proto"]}, "fields": {}},
        "proto": {"opcode": "procedures_prototype", "next": null, "parent": "def",
                   "inputs": {}, "fields": {}, "shadow": true,
                   "mutation": {"tagName": "mutation", "children": [],
                                 "proccode": "加法 %s %b",
                                 "argumentids": "[\"a\",\"b\"]",
                                 "argumentnames": "[\"x\",\"条件\"]",
                                 "argumentdefaults": "[\"\",\"false\"]",
                                 "warp": "false"}},
        "call": {"opcode": "procedures_call", "next": null, "topLevel": true,
                  "x": 0, "y": 80,
                  "inputs": {"a": [1, [4, "3"]], "b": [1, [10, ""]]}, "fields": {},
                  "mutation": {"tagName": "mutation", "children": [],
                                "proccode": "加法 %s %b",
                                "argumentids": "[\"a\",\"b\"]",
                                "argumentnames": "[\"x\",\"条件\"]",
                                "argumentdefaults": "[\"\",\"false\"]",
                                "warp": "false"}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let text = texts(&elements);
    assert!(text.iter().any(|item| item.trim() == "定义"));
    let definition_slots: Vec<&str> = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Slot && element.block_id == "def")
        .map(|element| element.text.as_str())
        .collect();
    assert_eq!(definition_slots, vec!["加法 x 条件"]);
    assert!(text.iter().any(|item| item.trim() == "加法"));
    let call_slots: Vec<&str> = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Slot && element.block_id == "call")
        .map(|element| element.text.as_str())
        .collect();
    assert_eq!(call_slots, vec!["3", ""]);
}

#[test]
fn boolean_reporters_are_distinct_from_round_ones() {
    assert_eq!(
        spec_of("argument_reporter_boolean", Locale::ZhCn).shape,
        Shape::Boolean
    );
    assert_eq!(
        spec_of("argument_reporter_string_number", Locale::ZhCn).shape,
        Shape::Reporter
    );
    assert_eq!(
        spec_of("data_listcontainsitem", Locale::ZhCn).shape,
        Shape::Boolean
    );
}

#[test]
fn reporter_and_hat_blocks_use_their_own_heights() {
    let blocks = json!({
        "var": {"opcode": "data_variable", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {},
                 "fields": {"VARIABLE": ["我的变量", "var-1"]}},
        "hat": {"opcode": "event_whenflagclicked", "next": null, "topLevel": true,
                 "x": 0, "y": 100, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body_of = |id: &str| {
        elements
            .iter()
            .find(|element| element.kind == ElementKind::Block && element.block_id == id)
            .expect("积木本体")
    };
    // 圆头报告器用独立高度（真机 ≈25 CSS ÷ 0.675），不再顶满行高。
    assert_eq!(body_of("var").h, REPORTER_HEIGHT);
    // 帽子块在行高之上多占一个帽高，链式后续块从帽下开始。
    assert_eq!(body_of("hat").h, ROW_HEIGHT + HAT_HEIGHT);
}

#[test]
fn music_blocks_have_official_zh_cn_specs() {
    // 7 个可见积木 + 2 个隐藏 midi 变体都有规格（导入旧工程要显示）。
    let drum = spec_of("music_playDrumForBeats", Locale::ZhCn);
    assert_eq!(drum.template, "击打 {} {} 拍");
    assert_eq!(drum.slots, vec!["DRUM", "BEATS"]);
    assert_eq!(
        spec_of("music_midiPlayDrumForBeats", Locale::ZhCn).template,
        drum.template
    );
    assert_eq!(
        spec_of("music_restForBeats", Locale::ZhCn).template,
        "休止 {} 拍"
    );
    assert_eq!(
        spec_of("music_playNoteForBeats", Locale::ZhCn).template,
        "演奏音符 {} {} 拍"
    );
    assert_eq!(
        spec_of("music_setInstrument", Locale::ZhCn).template,
        "将乐器设为 {}"
    );
    assert_eq!(
        spec_of("music_midiSetInstrument", Locale::ZhCn).template,
        "将乐器设为 {}"
    );
    assert_eq!(
        spec_of("music_setTempo", Locale::ZhCn).template,
        "将演奏速度设定为 {}"
    );
    assert_eq!(
        spec_of("music_changeTempo", Locale::ZhCn).template,
        "将演奏速度增加 {}"
    );
    let tempo = spec_of("music_getTempo", Locale::ZhCn);
    assert_eq!(tempo.template, "演奏速度");
    assert_eq!(tempo.shape, Shape::Reporter);
}

#[test]
fn music_menu_fields_show_official_zh_cn_labels() {
    let blocks = json!({
        "drum": {"opcode": "music_playDrumForBeats", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {"DRUM": [1, "drumMenu"],
                  "BEATS": [1, [4, "0.25"]]}, "fields": {}},
        "drumMenu": {"opcode": "music_menu_DRUM", "next": null,
                      "inputs": {}, "fields": {"DRUM": ["1", null]}, "shadow": true},
        "inst": {"opcode": "music_setInstrument", "next": null, "topLevel": true,
                  "x": 0, "y": 60, "inputs": {"INSTRUMENT": [1, "instMenu"]}, "fields": {}},
        "instMenu": {"opcode": "music_menu_INSTRUMENT", "next": null,
                      "inputs": {}, "fields": {"INSTRUMENT": ["21", null]}, "shadow": true}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let slots: Vec<&str> = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Slot)
        .map(|element| element.text.as_str())
        .collect();
    assert_eq!(slots, vec!["(1) 小军鼓", "0.25", "(21) 合成柔音"]);
}

#[test]
fn music_and_pen_specs_carry_icons_but_core_blocks_do_not() {
    // 音乐 7 个可见积木 + 2 个隐藏 midi 变体都带音符图标。
    for opcode in [
        "music_playDrumForBeats",
        "music_midiPlayDrumForBeats",
        "music_restForBeats",
        "music_playNoteForBeats",
        "music_setInstrument",
        "music_midiSetInstrument",
        "music_setTempo",
        "music_changeTempo",
        "music_getTempo",
    ] {
        assert_eq!(
            spec_of(opcode, Locale::ZhCn).icon,
            Some(BlockIcon::Music),
            "{opcode} 应带音乐图标"
        );
    }
    // 画笔全部积木带画笔图标。
    for opcode in [
        "pen_clear",
        "pen_stamp",
        "pen_penDown",
        "pen_penUp",
        "pen_setPenColorToColor",
        "pen_setPenSizeTo",
        "pen_changePenSizeBy",
        "pen_setPenShadeToNumber",
        "pen_changePenShadeBy",
        "pen_setPenHueToNumber",
        "pen_changePenHueBy",
        "pen_changePenColorParamBy",
        "pen_setPenColorParamTo",
    ] {
        assert_eq!(
            spec_of(opcode, Locale::ZhCn).icon,
            Some(BlockIcon::Pen),
            "{opcode} 应带画笔图标"
        );
    }
    // 核心类别积木不带图标。
    for opcode in [
        "motion_movesteps",
        "looks_show",
        "sound_play",
        "control_repeat",
        "operator_add",
        "data_setvariableto",
    ] {
        assert_eq!(
            spec_of(opcode, Locale::ZhCn).icon,
            None,
            "{opcode} 不应带图标"
        );
    }
}

#[test]
fn icon_blocks_reserve_icon_room_before_text() {
    let blocks = json!({
        "rest": {"opcode": "music_restForBeats", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {"BEATS": [1, [4, "0.25"]]}, "fields": {}},
        "move": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                  "x": 0, "y": 60, "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let block_of = |id: &str| {
        elements
            .iter()
            .find(|element| element.kind == ElementKind::Block && element.block_id == id)
            .expect("积木本体")
    };
    // 无图标的移动块：文本从 PADDING 开始。
    let plain = block_of("move");
    assert_eq!(plain.icon, "", "运动块不应带图标");
    let plain_slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot && element.block_id == "move")
        .expect("移动块槽位");
    // 模板按 `{}` 切分后前段含尾空格（“移动 ”），槽位跟在整段文本之后。
    assert_eq!(plain_slot.x, PADDING + text_width("移动 "));
    // 带图标的休止块：图标名写进本体元素，宽度比同文案的无图标块
    // 多一个图标区，文本与槽位从图标区之后开始。
    let rest = block_of("rest");
    assert_eq!(rest.icon, "music");
    // 宽度 = 内边距 ×2 + 图标区 + 文案（`{}` 挖空后两侧空格保留）+ 槽位 + 间距。
    // 浮点累加顺序与表达式不同，按 1e-9 容差比较。
    let icon_width = text_width("休止  拍") + SLOT_GAP + (text_width("0.25") + 16.0).max(28.0);
    assert!(
        (rest.w - (PADDING * 2.0 + ICON_RESERVED + icon_width)).abs() < 1e-9,
        "休止块宽度应等于内边距、图标区、文案与槽位之和"
    );
    let rest_slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot && element.block_id == "rest")
        .expect("休止块槽位");
    assert_eq!(
        rest_slot.x,
        PADDING + ICON_RESERVED + text_width("休止 "),
        "带图标块的槽位应从图标区之后开始"
    );
}

// ==================== 英文文案（BLOCK-L10N） ====================

/// 拼接一个积木的可见文本（文本元素与槽位文本按绘制顺序）。
fn joined_text(elements: &[Element], block_id: &str) -> String {
    elements
        .iter()
        .filter(|element| {
            element.block_id == block_id
                && (element.kind == ElementKind::Text || element.kind == ElementKind::Slot)
        })
        .map(|element| element.text.as_str())
        .collect()
}

/// 造监视器字段表。
fn params(pairs: &[(&str, &str)]) -> HashMap<String, String> {
    pairs
        .iter()
        .map(|(name, value)| (name.to_string(), value.to_string()))
        .collect()
}

#[test]
fn en_and_zh_specs_keep_matching_slice_and_slot_counts() {
    for opcode in ALL_OPCODES {
        let zh = spec_of(opcode, Locale::ZhCn);
        let en = spec_of(opcode, Locale::En);
        // en 分片数 == zh-cn 分片数（split("{}") 的段数 = 分片数）。
        assert_eq!(
            zh.template.split("{}").count(),
            en.template.split("{}").count(),
            "{opcode} 中英文分片数不一致"
        );
        // 输入/字段数一致，且每个占位符恰好对应一个槽位。
        assert_eq!(zh.slots.len(), en.slots.len(), "{opcode} 输入/字段数不一致");
        assert_eq!(
            zh.slots.len() + 1,
            zh.template.split("{}").count(),
            "{opcode} zh 模板占位符与槽位数不匹配"
        );
        assert_eq!(
            en.slots.len() + 1,
            en.template.split("{}").count(),
            "{opcode} en 模板占位符与槽位数不匹配"
        );
        // 同一组槽名（每个 %n 恰好出现一次）；顺序可随官方 ICU 显示序不同。
        let mut zh_names = zh.slots.clone();
        let mut en_names = en.slots.clone();
        zh_names.sort();
        en_names.sort();
        assert_eq!(zh_names, en_names, "{opcode} 槽名集合不一致");
    }
}

#[test]
fn en_table_covers_every_supported_opcode() {
    for opcode in ALL_OPCODES {
        assert!(
            super::spec_en::en_spec(opcode).is_some(),
            "{opcode} 缺英文文案表项"
        );
    }
}

#[test]
fn en_slot_order_follows_official_icu_order() {
    // 英文 ICU 槽序与 zh-cn 不同的积木（源：master en.json + scratch-vm 实参顺序）。
    let reordered: &[(&str, &[&str])] = &[
        ("data_deleteoflist", &["INDEX", "LIST"]),
        ("data_insertatlist", &["ITEM", "INDEX", "LIST"]),
        ("data_replaceitemoflist", &["INDEX", "LIST", "ITEM"]),
        ("data_itemoflist", &["INDEX", "LIST"]),
        ("data_itemnumoflist", &["ITEM", "LIST"]),
        ("operator_letter_of", &["LETTER", "STRING"]),
        ("sensing_of", &["PROPERTY", "OBJECT"]),
    ];
    for (opcode, expected) in reordered {
        let en = spec_of(opcode, Locale::En);
        let actual: Vec<&str> = en.slots.iter().map(String::as_str).collect();
        assert_eq!(&actual, expected, "{opcode} 英文槽序应与官方 ICU 一致");
    }
}

#[test]
fn lays_out_english_display_lists() {
    let blocks = json!({
        "move": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}},
        "point": {"opcode": "motion_pointindirection", "next": null, "topLevel": true,
                   "x": 0, "y": 60, "inputs": {"DIRECTION": [1, [8, "90"]]}, "fields": {}},
        "if": {"opcode": "control_if", "next": null, "topLevel": true, "x": 0, "y": 120,
                "inputs": {"CONDITION": [3, "gt", [10, "x"], [4, "0"]]}, "fields": {}},
        "gt": {"opcode": "operator_gt", "next": null,
                "inputs": {"OPERAND1": [1, [10, "x"]], "OPERAND2": [1, [4, "0"]]}, "fields": {}},
        "ifelse": {"opcode": "control_if_else", "next": null, "topLevel": true,
                    "x": 0, "y": 180, "inputs": {}, "fields": {}},
        "key": {"opcode": "event_whenkeypressed", "next": null, "topLevel": true,
                 "x": 0, "y": 400, "inputs": {},
                 "fields": {"KEY_OPTION": ["space", null]}},
        "style": {"opcode": "motion_setrotationstyle", "next": null, "topLevel": true,
                   "x": 0, "y": 460, "inputs": {},
                   "fields": {"STYLE": ["left-right", null]}},
        "of": {"opcode": "sensing_of", "next": null, "topLevel": true, "x": 0, "y": 520,
                "inputs": {},
                "fields": {"PROPERTY": ["x position", null], "OBJECT": ["_stage_", null]}},
        "del": {"opcode": "data_deleteoflist", "next": null, "topLevel": true,
                 "x": 0, "y": 580, "inputs": {"INDEX": [1, [4, "1"]]},
                 "fields": {"LIST": ["清单", "list-1"]}},
        "say": {"opcode": "looks_sayforsecs", "next": null, "topLevel": true,
                 "x": 0, "y": 640,
                 "inputs": {"TEXT": [1, [10, "你好"]], "SECS": [1, [4, "2"]]}, "fields": {}},
        "drum": {"opcode": "music_playDrumForBeats", "next": null, "topLevel": true,
                  "x": 0, "y": 700, "inputs": {"DRUM": [1, "drumMenu"],
                  "BEATS": [1, [4, "0.25"]]}, "fields": {}},
        "drumMenu": {"opcode": "music_menu_DRUM", "next": null, "inputs": {},
                      "fields": {"DRUM": ["1", null]}, "shadow": true}
    });
    let elements = layout(&blocks, Locale::En).expect("布局");
    assert_eq!(joined_text(&elements, "move"), "move 10 steps");
    assert_eq!(joined_text(&elements, "point"), "point in direction 90");
    assert_eq!(joined_text(&elements, "if"), "if x > 0 then");
    // 双分支 C 形块的「否则」栏在英文下是 else。
    assert!(texts(&elements).iter().any(|text| text == "else"));
    assert_eq!(joined_text(&elements, "key"), "when space key pressed");
    assert_eq!(
        joined_text(&elements, "style"),
        "set rotation style left-right"
    );
    assert_eq!(joined_text(&elements, "of"), "x position of Stage");
    // data_deleteoflist 英文是 INDEX 在前（官方 ICU 序）。
    assert_eq!(joined_text(&elements, "del"), "delete 1 of 清单");
    assert_eq!(joined_text(&elements, "say"), "say 你好 for 2 seconds");
    assert_eq!(
        joined_text(&elements, "drum"),
        "play drum (1) Snare Drum for 0.25 beats"
    );
}

#[test]
fn dropdown_fields_use_official_english_labels() {
    assert_eq!(
        field_label("STYLE", "don't rotate", Locale::En),
        "don't rotate"
    );
    assert_eq!(
        field_label("KEY_OPTION", "left arrow", Locale::En),
        "left arrow"
    );
    assert_eq!(field_label("CURRENTMENU", "YEAR", Locale::En), "year");
    assert_eq!(field_label("TO", "_random_", Locale::En), "random position");
    assert_eq!(
        field_label("TOWARDS", "_mouse_", Locale::En),
        "mouse-pointer"
    );
    assert_eq!(field_label("OBJECT", "_stage_", Locale::En), "Stage");
    assert_eq!(field_label("DRUM", "1", Locale::En), "(1) Snare Drum");
    assert_eq!(
        field_label("INSTRUMENT", "21", Locale::En),
        "(21) Synth Pad"
    );
    assert_eq!(field_label("EFFECT", "ghost", Locale::En), "ghost");
    assert_eq!(field_label("STOP_OPTION", "all", Locale::En), "all");
    // 未收录的用户数据原样返回。
    assert_eq!(
        field_label("BACKDROP", "backdrop1", Locale::En),
        "backdrop1"
    );
}

#[test]
fn monitor_labels_use_official_names_per_locale() {
    assert_eq!(
        monitor_label("motion_xposition", &params(&[]), Locale::ZhCn),
        "x 坐标"
    );
    assert_eq!(
        monitor_label("motion_xposition", &params(&[]), Locale::En),
        "x position"
    );
    assert_eq!(
        monitor_label(
            "sensing_current",
            &params(&[("CURRENTMENU", "YEAR")]),
            Locale::En
        ),
        "year"
    );
    assert_eq!(
        monitor_label(
            "looks_costumenumbername",
            &params(&[("NUMBER_NAME", "name")]),
            Locale::En
        ),
        "costume name"
    );
    assert_eq!(
        monitor_label("music_getTempo", &params(&[]), Locale::En),
        "tempo"
    );
    // 变量 / 列表监视器的名字是用户数据，直接透传。
    assert_eq!(
        monitor_label(
            "data_variable",
            &params(&[("VARIABLE", "分数")]),
            Locale::En
        ),
        "分数"
    );
    // 表外报告器按积木规格文案兜底（槽位用字段参数填，经 field_label 映射）。
    assert_eq!(
        monitor_label(
            "sensing_of",
            &params(&[("PROPERTY", "volume"), ("OBJECT", "_stage_")]),
            Locale::En
        ),
        "volume of Stage"
    );
    assert_eq!(
        monitor_label(
            "sensing_of",
            &params(&[("PROPERTY", "volume"), ("OBJECT", "_stage_")]),
            Locale::ZhCn
        ),
        "舞台 的 音量"
    );
}

#[test]
fn categories_cover_all_with_locale_names() {
    let zh = categories(Locale::ZhCn);
    let en = categories(Locale::En);
    assert_eq!(zh.len(), CATEGORY_NAMES.len());
    assert_eq!(en.len(), zh.len());
    assert_eq!(zh[0], ("motion", "运动"));
    assert_eq!(en[0], ("motion", "Motion"));
    assert_eq!(en[9], ("my-blocks", "My Blocks"));
    assert!(
        en.iter()
            .any(|(id, name)| *id == "music" && *name == "Music")
    );
    assert!(
        zh.iter()
            .any(|(id, name)| *id == "lists" && *name == "列表")
    );
}

#[test]
fn locale_parses_abi_strings_with_zh_cn_fallback() {
    assert_eq!(Locale::parse("en"), Locale::En);
    assert_eq!(Locale::parse("en-US"), Locale::En);
    assert_eq!(Locale::parse("zh-cn"), Locale::ZhCn);
    assert_eq!(Locale::parse(""), Locale::ZhCn);
    assert_eq!(Locale::parse("fr"), Locale::ZhCn);
    assert_eq!(Locale::En.as_str(), "en");
    assert_eq!(Locale::ZhCn.as_str(), "zh-cn");
}

use super::field_options::field_options;

#[test]
fn field_options_cover_static_menus() {
    // 官方键位菜单：space、up/down/right/left arrow、any + a–z + 0–9，共 42 项。
    let keys = field_options("KEY_OPTION");
    assert_eq!(keys.len(), 42);
    assert_eq!(
        keys[..6],
        [
            "space",
            "up arrow",
            "down arrow",
            "right arrow",
            "left arrow",
            "any"
        ]
    );
    assert_eq!(keys[6], "a");
    assert_eq!(keys[31], "z");
    assert_eq!(keys[32], "0");
    assert_eq!(keys[41], "9");
    // 各静态字段项数与首尾（官方 scratch-blocks 下拉定义）。
    assert_eq!(field_options("EFFECT").len(), 9);
    assert_eq!(field_options("STYLE").len(), 3);
    assert_eq!(field_options("STOP_OPTION").len(), 3);
    assert_eq!(field_options("CURRENTMENU").len(), 7);
    assert_eq!(field_options("DRAG_MODE").len(), 2);
    // 官方序：响度在前、计时器在后。
    assert_eq!(field_options("WHENGREATERTHANMENU"), ["LOUDNESS", "TIMER"]);
    let operator = field_options("OPERATOR");
    assert_eq!(operator.len(), 14);
    assert_eq!(operator[0], "abs");
    assert_eq!(operator[13], "10 ^");
    // PROPERTY 官方全集 = 角色 7 项 + 舞台 backdrop 两项（官方现值 backdrop #）。
    assert_eq!(
        field_options("PROPERTY"),
        [
            "x position",
            "y position",
            "direction",
            "costume #",
            "costume name",
            "size",
            "volume",
            "backdrop #",
            "backdrop name"
        ]
    );
    assert_eq!(field_options("NUMBER_NAME"), ["number", "name"]);
    assert_eq!(field_options("TOUCHINGOBJECTMENU"), ["_mouse_", "_edge_"]);
    // 任务清单用名 TOUCH_OBJECT_TOUCHING 与官方字段同表。
    assert_eq!(
        field_options("TOUCH_OBJECT_TOUCHING"),
        field_options("TOUCHINGOBJECTMENU")
    );
    assert_eq!(field_options("DISTANCETOMENU"), ["_mouse_"]);
    assert_eq!(field_options("CLONE_OPTION"), ["_myself_"]);
    assert_eq!(field_options("OBJECT"), ["_stage_"]);
    assert_eq!(field_options("TO"), ["_mouse_", "_random_"]);
    assert_eq!(field_options("TOWARDS"), ["_mouse_", "_random_"]);
    assert_eq!(field_options("COSTUME"), ["next costume"]);
    assert_eq!(
        field_options("BACKDROP"),
        ["next backdrop", "random backdrop"]
    );
    assert_eq!(
        field_options("COLOR_PARAM"),
        ["color", "saturation", "brightness", "transparency"]
    );
    // 未知字段与空字段都返回空。
    assert!(field_options("WHATEVER").is_empty());
    assert!(field_options("").is_empty());
}

#[test]
fn field_options_menu_labels_and_values_match_across_locales() {
    let fields = [
        "KEY_OPTION",
        "EFFECT",
        "STYLE",
        "FRONT_BACK",
        "FORWARD_BACKWARD",
        "STOP_OPTION",
        "CURRENTMENU",
        "DRAG_MODE",
        "WHENGREATERTHANMENU",
        "OPERATOR",
        "PROPERTY",
        "NUMBER_NAME",
        "TOUCHINGOBJECTMENU",
        "DISTANCETOMENU",
        "CLONE_OPTION",
        "OBJECT",
        "TO",
        "TOWARDS",
        "COSTUME",
        "BACKDROP",
        "COLOR_PARAM",
        "WHATEVER",
    ];
    for field in fields {
        let zh = field_options_menu(field, Locale::ZhCn);
        let en = field_options_menu(field, Locale::En);
        let zh_items: Vec<serde_json::Value> = serde_json::from_str(&zh).expect("zh JSON");
        let en_items: Vec<serde_json::Value> = serde_json::from_str(&en).expect("en JSON");
        // zh/en 项数一致且 value 序列一致（只有 label 随语言）。
        assert_eq!(zh_items.len(), en_items.len(), "{field} 中英项数不一致");
        let value_of =
            |item: &serde_json::Value| item["value"].as_str().expect("value").to_string();
        let zh_values: Vec<String> = zh_items.iter().map(value_of).collect();
        let en_values: Vec<String> = en_items.iter().map(value_of).collect();
        assert_eq!(zh_values, en_values, "{field} 中英 value 序列不一致");
        for item in &zh_items {
            assert!(item["label"].is_string(), "{field} 每项都应有字符串 label");
        }
    }
    // 抽查双语标签：键位首尾、比较运算符、画笔参数、PROPERTY 官方现值。
    let zh_keys: Vec<serde_json::Value> =
        serde_json::from_str(&field_options_menu("KEY_OPTION", Locale::ZhCn)).expect("zh JSON");
    assert_eq!(zh_keys[0]["label"], "空格");
    assert_eq!(zh_keys[5]["label"], "任意");
    assert_eq!(zh_keys[6]["label"], "a");
    assert_eq!(zh_keys[41]["label"], "9");
    let en_keys: Vec<serde_json::Value> =
        serde_json::from_str(&field_options_menu("KEY_OPTION", Locale::En)).expect("en JSON");
    assert_eq!(en_keys[0]["label"], "space");
    assert_eq!(en_keys[5]["label"], "any");
    let en_effects: Vec<serde_json::Value> =
        serde_json::from_str(&field_options_menu("EFFECT", Locale::En)).expect("en JSON");
    assert_eq!(
        en_effects[8],
        serde_json::json!({"value": "pan", "label": "pan left/right"})
    );
    let zh_great: Vec<serde_json::Value> =
        serde_json::from_str(&field_options_menu("WHENGREATERTHANMENU", Locale::ZhCn))
            .expect("zh JSON");
    assert_eq!(zh_great[1]["label"], "计时器");
    let zh_pen: Vec<serde_json::Value> =
        serde_json::from_str(&field_options_menu("COLOR_PARAM", Locale::ZhCn)).expect("zh JSON");
    assert_eq!(zh_pen[0]["label"], "颜色");
    assert_eq!(zh_pen[3]["label"], "透明度");
    let zh_property: Vec<serde_json::Value> =
        serde_json::from_str(&field_options_menu("PROPERTY", Locale::ZhCn)).expect("zh JSON");
    assert_eq!(zh_property[7]["label"], "背景编号");
    let en_property: Vec<serde_json::Value> =
        serde_json::from_str(&field_options_menu("PROPERTY", Locale::En)).expect("en JSON");
    assert_eq!(en_property[7]["label"], "backdrop #");
    // 未知字段输出空数组 JSON。
    assert_eq!(field_options_menu("WHATEVER", Locale::ZhCn), "[]");
}

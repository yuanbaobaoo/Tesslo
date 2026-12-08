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
    // 上游帽块的绿旗是 24 × 24 的图片字段（master `blocks/event.ts` 的 `args0`：
    // `field_image` green-flag.svg），不是文字。
    let flag = elements
        .iter()
        .find(|element| element.kind == ElementKind::ImageField)
        .expect("绿旗图片字段");
    assert_eq!(flag.text, "green-flag");
    assert_eq!(flag.w, width::IMAGE_FIELD_SIZE);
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
    // 帽子 + C 形（一条连续路径）+ 循环体里的移动 = 3 个块元素。
    let block_count = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Block)
        .count();
    assert_eq!(block_count, 3);
    // C 形块是一条连续路径：高度覆盖顶行 + 内腔 + 底栏，并带一个内腔。
    let c_block = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
        .expect("C 形块");
    assert_eq!(c_block.y, ROW_HEIGHT + HAT_HEIGHT, "C 形块在帽块之下");
    // 内腔高 = 子块链高 − 8（末块凸舌填进嘴部凹口），底部是底栏 32
    // （间隔 8 + 底行 24）：尾部图片落在底行内，不新增行、不改底栏厚度。
    assert_eq!(
        c_block.h,
        ROW_HEIGHT + ROW_HEIGHT + STATEMENT_BOTTOM_SPACER + C_FOOTER
    );
    assert_eq!(c_block.cavities.len(), 1);
    assert_eq!(c_block.cavities[0].x, BEAM_WIDTH, "内腔左缘是竖梁右侧");
    assert_eq!(c_block.cavities[0].y, ROW_HEIGHT + HAT_HEIGHT + ROW_HEIGHT);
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
fn empty_cavity_keeps_bottom_notch() {
    let blocks = json!({
        "repeat": {"opcode": "control_repeat", "next": null, "topLevel": true,
                    "x": 0, "y": 0,
                    "inputs": {"TIMES": [1, [4, "10"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let c_block = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
        .expect("C 形块");
    // 空内腔还能接下一块（上游 connectedBottomNextConnection 保持 false）。
    assert!(c_block.cavities[0].bottom_notch, "空内腔要挖嘴部凹口");
}

#[test]
fn cavity_with_stackable_last_block_keeps_bottom_notch() {
    // 内腔里一串「移动 10 步」：末块是堆叠块，底部还有 next 连接点，
    // 说明末块之下还能接下一块 → 挖嘴部凹口。
    let blocks = json!({
        "repeat": {"opcode": "control_repeat", "next": null, "topLevel": true,
                    "x": 0, "y": 0,
                    "inputs": {"TIMES": [1, [4, "10"]], "SUBSTACK": [2, "move1"]},
                    "fields": {}},
        "move1": {"opcode": "motion_movesteps", "next": "move2",
                  "inputs": {"STEPS": [1, [4, "5"]]}, "fields": {}},
        "move2": {"opcode": "motion_movesteps", "next": null,
                  "inputs": {"STEPS": [1, [4, "5"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let c_block = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
        .expect("C 形块");
    assert!(
        c_block.cavities[0].bottom_notch,
        "内腔末块还能接下一块时要挖嘴部凹口"
    );
}

#[test]
fn cavity_with_open_c_last_block_drops_bottom_notch() {
    // 内腔里放「重复执行」（开放 C 形，底部没有 next 连接点）：
    // 末块之下接不了下一块 → 不挖嘴部凹口。
    let blocks = json!({
        "repeat": {"opcode": "control_repeat", "next": null, "topLevel": true,
                    "x": 0, "y": 0,
                    "inputs": {"TIMES": [1, [4, "10"]], "SUBSTACK": [2, "forever"]},
                    "fields": {}},
        "forever": {"opcode": "control_forever", "next": null,
                    "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let c_block = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
        .expect("C 形块");
    assert!(
        !c_block.cavities[0].bottom_notch,
        "内腔末块没有 next 连接点时不挖嘴部凹口"
    );
}

#[test]
fn forever_has_footer_without_next_connector() {
    let blocks = json!({
        "forever": {"opcode": "control_forever", "next": null, "topLevel": true,
                     "x": 0, "y": 0,
                     "inputs": {"SUBSTACK": [2, "move"]}, "fields": {}},
        "move": {"opcode": "motion_movesteps", "next": null,
                  "inputs": {"STEPS": [1, [4, "5"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    // 上游 master `control.ts` 的 `control_forever` 用 `shape_end`：
    // 有全宽底栏（尾部图片就在底行里），但没有 next 连接点 ⇒ 底部无凸榫。
    let forever = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "forever")
        .expect("重复执行");
    assert_eq!(forever.shape, SHAPE_C_END);
    // 元素高 = 顶臂 48 + 内腔（子块链高 − 8）+ 底栏 32。
    assert_eq!(
        forever.h,
        ROW_HEIGHT + ROW_HEIGHT + STATEMENT_BOTTOM_SPACER + C_FOOTER
    );
    // 有内腔（底栏在循环体之下）。
    assert_eq!(forever.cavities.len(), 1);
    assert_eq!(
        forever.cavities[0].h,
        ROW_HEIGHT + STATEMENT_BOTTOM_SPACER,
        "内腔高 = 子块链高 − 8"
    );
    // ↻ 图标落在可见底栏内的一条哑输入行上（上游 zelos
    // `finalizeVerticalAlignment_()` 收紧后的行顶 = 腔底沿 + 4、行高 24），
    // 图像顶 = 行中线 − (图像高 + `FieldImage.Y_PADDING` 1) / 2 ⇒ 距腔底沿
    // 3.5、距块底沿 4.5，右对齐。
    let icon = elements
        .iter()
        .find(|element| element.kind == ElementKind::ImageField && element.block_id == "forever")
        .expect("尾部图片");
    assert_eq!(icon.text, "repeat");
    assert_eq!(
        icon.y - forever.cavities[0].y - forever.cavities[0].h,
        3.5,
        "尾部图标顶离内腔底沿 3.5 内在"
    );
    assert_eq!(
        icon.y + icon.h,
        forever.y + forever.h - 4.5,
        "尾部图标底离块底沿 4.5 内在"
    );
    assert_eq!(icon.h, width::IMAGE_FIELD_SIZE);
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
    // 重复执行 10 次是 C 形：一条带内腔的连续路径。
    let c_block = repeat
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
        .expect("重复执行应是 C 形");
    assert_eq!(c_block.cavities.len(), 1);
    assert_eq!(c_block.cavities[0].w, c_block.w - BEAM_WIDTH);
    // 重复执行（forever）是「结束 C 形」：同样是带内腔的连续路径，
    // 但没有 next 连接点 ⇒ 底部不画凸榫，形状名单独一个。
    let forever_block = forever
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "top")
        .expect("重复执行块");
    assert_eq!(forever_block.shape, SHAPE_C_END);
    assert_eq!(forever_block.cavities.len(), 1);
    assert_eq!(forever_block.cavities[0].w, forever_block.w - BEAM_WIDTH);
}

#[test]
fn outlines_follow_block_spec() {
    let blocks = json!({
        "hat": {"opcode": "event_whenflagclicked", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {}, "fields": {}},
        "def": {"opcode": "procedures_definition", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {}, "fields": {}},
        "bool": {"opcode": "operator_gt", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {}, "fields": {}},
        "num": {"opcode": "operator_add", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let shape_of = |id: &str| {
        elements
            .iter()
            .find(|element| element.kind == ElementKind::Block && element.block_id == id)
            .map(|element| element.shape.clone())
            .expect("积木本体")
    };
    assert_eq!(shape_of("hat"), SHAPE_HAT);
    // 自制积木定义块是圆顶礼帽（上游 `shape_bowler_hat`），不是事件块的 cap 帽。
    assert_eq!(shape_of("def"), SHAPE_BOWLER_HAT);
    assert_eq!(shape_of("bool"), SHAPE_BOOLEAN);
    assert_eq!(shape_of("num"), SHAPE_REPORTER);
}

#[test]
fn if_else_has_two_cavities() {
    let blocks = json!({
        "ifelse": {"opcode": "control_if_else", "next": null, "topLevel": true,
                   "x": 0, "y": 0, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let c_block = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
        .expect("C 形块");
    assert_eq!(c_block.cavities.len(), 2, "如果否则块有两个内腔");
    // 两个内腔之间隔着「否则」栏。
    assert!(c_block.cavities[1].y > c_block.cavities[0].y);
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
fn empty_forever_keeps_mouth_and_footer_without_tail_connector() {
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
    // 空循环体也有底栏（上游 `shape_end` 的 C 形块结构不变）：
    // 元素高 = 顶臂 48 + 空内腔 24 + 底栏 32 = 104。
    let forever = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "forever")
        .expect("重复执行块");
    assert_eq!(forever.shape, SHAPE_C_END);
    assert_eq!(forever.h, ROW_HEIGHT + EMPTY_BODY + C_FOOTER);
    assert_eq!(forever.cavities[0].h, EMPTY_BODY);
    // 没有 next 连接点：底部不能接脚本。
    assert!(
        !elements
            .iter()
            .any(|element| element.kind == ElementKind::NextConnector
                && element.block_id == "forever"),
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

/// 「结束块」系列（上游 `shape_end`）：底部平齐、没有凸榫、没有 next 连接点。
#[test]
fn delete_this_clone_has_no_next_connector() {
    let blocks = json!({
        "clone": {"opcode": "control_delete_this_clone", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let clone = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "clone")
        .expect("删除此克隆体");
    // 上游 master `control.ts` 的 `control_delete_this_clone` 用 `shape_end`：
    // 轮廓是「结束堆叠块」⇒ 底部平齐、不画凸榫。
    assert_eq!(clone.shape, SHAPE_STACK_END);
    // 无论是不是链尾，底部都不能接下一块。
    assert!(
        !elements
            .iter()
            .any(|element| element.kind == ElementKind::NextConnector),
        "删除此克隆体底部不该有接口"
    );
}

#[test]
fn control_stop_next_connector_follows_dropdown() {
    let make_blocks = |option: &str| {
        json!({
            "stop": {"opcode": "control_stop", "next": null, "topLevel": true,
                     "x": 0, "y": 0, "inputs": {},
                     "fields": {"STOP_OPTION": [option, null]}}
        })
    };
    // 默认（全部脚本）：上游 `control_stop` 没有 next 连接点 ⇒ 底部平齐、无凸榫。
    let all = layout(&make_blocks("all"), Locale::ZhCn).expect("布局");
    let stop = all
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "stop")
        .expect("停止块");
    assert_eq!(stop.shape, SHAPE_STACK_END);
    assert!(
        !all.iter()
            .any(|element| element.kind == ElementKind::NextConnector),
        "停止（全部脚本）底部不该有接口"
    );
    // 这个脚本：同样没有 next 连接点。
    let this_script = layout(&make_blocks("this script"), Locale::ZhCn).expect("布局");
    assert!(
        !this_script
            .iter()
            .any(|element| element.kind == ElementKind::NextConnector),
        "停止（这个脚本）底部不该有接口"
    );
    // 该角色的其他脚本：上游 validator 里 `setNextStatement(option ===
    // OTHER_SCRIPTS)` ⇒ 有 next 连接点、底部带凸榫。
    let other = layout(&make_blocks("other scripts in sprite"), Locale::ZhCn).expect("布局");
    let stop = other
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "stop")
        .expect("停止块");
    assert_eq!(stop.shape, SHAPE_STACK);
    assert!(
        other
            .iter()
            .any(|element| element.kind == ElementKind::NextConnector
                && element.block_id == "stop"),
        "停止（该角色的其他脚本）底部该有接口"
    );
}

#[test]
fn repeat_keeps_footer_height_104() {
    let blocks = json!({
        "repeat": {"opcode": "control_repeat", "next": null, "topLevel": true,
                    "x": 0, "y": 0,
                    "inputs": {"TIMES": [1, [4, "10"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let repeat = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "repeat")
        .expect("重复执行 10 次");
    // 顶臂 48 + 空内腔 24 + 底栏 32 = 104（2d-3b 定的不回归基线）。
    assert_eq!(repeat.h, ROW_HEIGHT + EMPTY_BODY + C_FOOTER);
    assert_eq!(repeat.h, 104.0);
    assert_eq!(repeat.shape, SHAPE_C);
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
    // 上游的标签按 trim 裁掉空格，间隙由行内元素间距承担。
    assert_eq!(slot.text, "2+3");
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
    // 「否则」栏紧跟第一分支的内腔（子块链高 − 8）。
    assert_eq!(
        else_row.y,
        ROW_HEIGHT * 2.0 + STATEMENT_BOTTOM_SPACER,
        "否则栏紧跟第一分支内腔下沿"
    );
    assert!(texts(&elements).iter().any(|text| text == "否则"));
    let second = elements
        .iter()
        .find(|element| {
            element.kind == ElementKind::Block
                && element.text.is_empty()
                && element.y == ROW_HEIGHT * 2.0 + STATEMENT_BOTTOM_SPACER + ELSE_ROW_HEIGHT
        })
        .expect("第二分支");
    assert_eq!(second.x, BEAM_WIDTH);
    // 头部 + 第一分支内腔（链高 − 8）+ 否则栏 + 第二分支内腔（链高 − 8）+ 底栏。
    let tail = elements
        .iter()
        .find(|element| element.kind == ElementKind::NextConnector && element.block_id == "ifelse")
        .expect("尾部连接点");
    assert_eq!(
        tail.y,
        ROW_HEIGHT * 3.0 + STATEMENT_BOTTOM_SPACER * 2.0 + ELSE_ROW_HEIGHT + C_FOOTER
    );
}

#[test]
fn else_row_is_one_normal_row_high() {
    // 上游 zelos：两个 statement input 之间的间隔行 =
    // `getSpacerRowHeight_()` 在 `followsStatement && precedesStatement` 时返回
    // `max(max(NOTCH_HEIGHT 8, INSIDE_CORNERS.rightHeight 4), DUMMY_INPUT_MIN_HEIGHT 32)`
    // = 32；正式版实测两分支间距 32.98 内在。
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
    assert_eq!(else_row.h, 32.0, "「否则」栏高应为 32");
    // 第一分支内腔底沿 → 第二分支内腔顶沿 = 「否则」栏高。
    let c_block = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
        .expect("C 形块");
    assert_eq!(c_block.cavities.len(), 2, "两个内腔");
    let gap = c_block.cavities[1].y - (c_block.cavities[0].y + c_block.cavities[0].h);
    assert_eq!(gap, ELSE_ROW_HEIGHT, "两分支内腔之间应隔一个普通行高");
}

#[test]
fn bowler_hat_block_follows_upstream_row_structure() {
    // 上游 master 礼帽块：帽 20 + 间隔 0 + 头部行 + 间隔 8 + 底行 8，
    // 本仓头部行放「定义 {原型}」，行高 = 槽位高 32，总高 = 20 + 32 + 16 = 68。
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
                                 "warp": "false"}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "def")
        .expect("定义块本体");
    assert_eq!(body.shape, SHAPE_BOWLER_HAT);
    assert_eq!(body.h, 68.0, "礼帽块总高应为 68");
    let slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot && element.block_id == "def")
        .expect("定义块槽位");
    // 头部行紧贴帽底：帽高 20。
    assert_eq!(slot.y, BOWLER_HAT_HEIGHT, "头部行顶应距帽顶 20");
    // 可见底栏厚 = 头部行底沿 → 块底沿 = 16（间隔 8 + 底行 8）。
    assert_eq!(body.h - (slot.y + slot.h), 16.0, "可见底栏厚应为 16");
    // 宽度 = 头部宽（文案 + 槽位）+ 两侧各 8（上游 `MEDIUM_PADDING`）。
    let head_width = text_width("定义", &TextMetrics::new()) + width::ELEMENT_GAP + slot.w;
    assert!(
        (body.w - (BOWLER_SIDE_PADDING * 2.0 + head_width)).abs() < 1e-9,
        "礼帽块宽度应等于头部宽加两侧留白"
    );
}

#[test]
fn icon_block_height_follows_row_padding() {
    // 带图标块：图标 40 + 行内上下留白 16（顶行 8 + 尾间隔 4 + 底行 4）= 56。
    let blocks = json!({
        "rest": {"opcode": "music_restForBeats", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {"BEATS": [1, [4, "0.25"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block)
        .expect("积木本体");
    assert_eq!(body.h, ICON_ROW_HEIGHT, "带图标块块高应为 56");
    assert_eq!(ICON_ROW_HEIGHT, 56.0);
}

#[test]
fn menu_shadow_input_does_not_inflate_reporter_height() {
    // 菜单影子块在本仓是「行内字段」（layout_block 里 kind = "menu"），
    // 不是嵌套积木：它按固定槽高画在行内，不参与行高计算。
    // 不排除它时，菜单影子块因 opcode 未登记而回退成堆叠块（48 高），
    // 会把「碰到 鼠标指针 ?」这类块整块撑到 56 高（正式版同类块是 40 高）。
    let blocks = json!({
        "touching": {"opcode": "sensing_touchingobject", "next": null, "topLevel": true,
                     "x": 0, "y": 0, "inputs": {"TOUCHINGOBJECTMENU": [1, "menu"]}, "fields": {}},
        "menu": {"opcode": "sensing_touchingobjectmenu", "next": null, "parent": "touching",
                 "inputs": {}, "fields": {"TOUCHINGOBJECTMENU": ["_mouse_", null]}, "shadow": true}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "touching")
        .expect("积木本体");
    assert_eq!(
        body.h,
        REPORTER_TOP_ROW_HEIGHT + REPORTER_INPUT_ROW_MIN_HEIGHT + REPORTER_BOTTOM_ROW_HEIGHT,
        "带菜单的报告器/布尔块总高应为 40"
    );
}

#[test]
fn reporter_min_width_counts_the_dynamic_shape_twice() {
    // 上游 zelos `finalizeHorizontalAlignment_()`：
    // `minBlockWidth = MIN_BLOCK_WIDTH + outputConnection.width × 2`，而
    // `finalizeOutputConnection_()` 先把动态形状（圆头 / 六边形）的
    // `outputConnection.width` 置成 `min(块高 / 2, 48)`，故报告器 / 布尔的
    // 最小宽 = 8 + 2 × min(高 / 2, 48)（高 40 → 48），两端圆头正好落在宽内。
    let blocks = json!({
        "num": {"opcode": "argument_reporter_string_number", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {}, "fields": {}},
        "bool": {"opcode": "argument_reporter_boolean", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let width_of = |id: &str| {
        elements
            .iter()
            .find(|element| element.kind == ElementKind::Block && element.block_id == id)
            .expect("积木本体")
            .w
    };
    // 形状宽 = min(高 40 / 2, 48) = 20 → 最小宽 = 8 + 20 × 2 = 48。
    let shape_width = 40.0 / 2.0;
    let min_width = width::MIN_BLOCK_WIDTH + shape_width * 2.0;
    assert_eq!(min_width, 48.0, "最小宽 = 8 + 2 × min(高 / 2, 48)");
    // 端部半径只由高度决定（上游 @@makeRounded@@ / @@makeHexagonal@@），块宽必须
    // 不小于两端直径，端部才不会退化。
    assert!(width_of("num") >= min_width, "报告器宽不应小于最小宽 48");
    assert!(width_of("bool") >= min_width, "布尔宽不应小于最小宽 48");
    assert!(
        width_of("num") >= shape_width * 2.0,
        "报告器宽应不小于两端直径"
    );
    assert!(
        width_of("bool") >= shape_width * 2.0,
        "布尔宽应不小于两端直径"
    );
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
fn distinguishes_menu_slots_from_field_dropdowns() {
    let blocks = json!({
        "style": {"opcode": "motion_setrotationstyle", "next": null, "topLevel": true,
                   "x": 0, "y": 0, "inputs": {}, "fields": {"STYLE": ["left-right", null]}},
        "goto": {"opcode": "motion_goto", "next": null, "topLevel": true,
                  "x": 0, "y": 60, "inputs": {"TO": [1, "gotoMenu"]}, "fields": {}},
        "gotoMenu": {"opcode": "motion_goto_menu", "next": null,
                      "inputs": {}, "fields": {"TO": ["_random_", null]}, "shadow": true},
        "move": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                  "x": 0, "y": 120, "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let kinds: Vec<&str> = elements
        .iter()
        .filter(|element| element.kind == ElementKind::Slot)
        .map(|element| element.input_kind.as_str())
        .collect();
    // 字段型下拉（fields 里的菜单字段）、菜单影子块、字面量输入三者分得开。
    assert_eq!(kinds, vec!["dropdown", "menu", "literal"]);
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
    // 圆头报告器按内容算高：顶行 4 + 输入行 32 + 底行 4 = 40（正式版实测 40.4）。
    assert_eq!(body_of("var").h, 40.0);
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
    // 无图标的移动块：行首留白 8，文字按上游裁剪（“移动”），槽位跟在文字之后。
    let plain = block_of("move");
    assert_eq!(plain.icon, "", "运动块不应带图标");
    let plain_slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot && element.block_id == "move")
        .expect("移动块槽位");
    assert_eq!(
        plain_slot.x,
        width::STACK_ROW_PADDING + text_width("移动", &TextMetrics::new()) + width::ELEMENT_GAP
    );
    // 带图标的休止块：图标名写进本体元素；图标区 = 图标 40 + 元素间距 8 +
    // 分隔线 1 + 元素间距 8 = 57，文本与槽位从图标区之后开始。
    let rest = block_of("rest");
    assert_eq!(rest.icon, "music");
    let icon_reserved = ICON_SIZE + width::ELEMENT_GAP + ICON_SEPARATOR + width::ELEMENT_GAP;
    let content = text_width("休止", &TextMetrics::new())
        + width::ELEMENT_GAP
        + width::shadow_block_width(text_width("0.25", &TextMetrics::new()))
        + width::ELEMENT_GAP
        + text_width("拍", &TextMetrics::new());
    assert!(
        (rest.w - (width::STACK_ROW_PADDING * 2.0 + icon_reserved + content)).abs() < 1e-9,
        "休止块宽度应等于行首行尾留白、图标区、文案与槽位之和"
    );
    let rest_slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot && element.block_id == "rest")
        .expect("休止块槽位");
    assert_eq!(
        rest_slot.x,
        width::STACK_ROW_PADDING
            + icon_reserved
            + text_width("休止", &TextMetrics::new())
            + width::ELEMENT_GAP,
        "带图标块的槽位应从图标区之后开始"
    );
}

#[test]
fn block_heights_follow_upstream_row_structure() {
    // 堆叠块：顶行 8 + 间隔 0 + 输入行 32 + 间隔 4 + 底行 4 = 48（上游 zelos 行高之和）。
    let blocks = json!({
        "move": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block)
        .expect("积木本体");
    assert_eq!(body.h, 48.0, "堆叠块块体高应为 48");
    // 报告器 / 布尔块：顶行 4 + 输入行 32 + 底行 4 = 40。
    let blocks = json!({
        "num": {"opcode": "operator_add", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {}, "fields": {}},
        "bool": {"opcode": "operator_gt", "next": null, "topLevel": true,
                 "x": 0, "y": 0, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let height_of = |id: &str| {
        elements
            .iter()
            .find(|element| element.kind == ElementKind::Block && element.block_id == id)
            .expect("积木本体")
            .h
    };
    assert_eq!(height_of("num"), 40.0, "报告器块高应为 40");
    assert_eq!(height_of("bool"), 40.0, "布尔块块高应为 40");
}

#[test]
fn boolean_with_nested_reporter_grows_to_48() {
    // 布尔块里嵌一个 40 高的报告器：内联输入高 = 子积木总高（zelos
    // `InlineInput.height = connectedBlockHeight`），输入行 40 → 整块 4 + 40 + 4 = 48。
    let blocks = json!({
        "bool": {"opcode": "operator_gt", "next": null, "topLevel": true,
                 "x": 0, "y": 0,
                 "inputs": {"OPERAND1": [3, "add"], "OPERAND2": [3, "num"]},
                 "fields": {}},
        "add": {"opcode": "operator_add", "next": null,
                "inputs": {"NUM1": [1, [4, "2"]], "NUM2": [1, [4, "3"]]}, "fields": {}},
        "num": {"opcode": "motion_xposition", "next": null, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "bool")
        .expect("布尔块");
    assert_eq!(body.h, 48.0, "内嵌报告器的布尔块高应为 48");
}

#[test]
fn c_block_keeps_upstream_arm_and_cavity_heights() {
    // 空 C 形：头臂 48 + 空腔 24 + 可见底栏 32（间隔 8 + 底行 24）= 104。
    // 上游 control_repeat 的行结构：顶行 8 + 间隔 0 + 输入行 32 + 间隔 8
    // + statement 行 24 + 间隔 8 + 底行 24 —— 尾部 repeat.svg 的哑输入行
    // 就是这条底行（只给它放内容），不新增行、不改变底栏厚度。
    // 没有 repeat.svg 的 C 形块（如 control_if）同高：正式版实测两者都是
    // 143 设备 px（元素高 104）。
    let blocks = json!({
        "repeat": {"opcode": "control_repeat", "next": null, "topLevel": true,
                    "x": 0, "y": 0,
                    "inputs": {"TIMES": [1, [4, "10"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let c_block = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
        .expect("C 形块");
    assert_eq!(c_block.h, 104.0, "空 C 形块总高应为 104");
    assert_eq!(c_block.cavities[0].y, 48.0, "内腔顶在头臂之下");
    assert_eq!(c_block.cavities[0].h, 24.0, "空腔高应为 24");
    // 有 statement input 的块路径宽 ≥ 160，内腔宽 = 块宽 − 竖梁 16 ≥ 144。
    assert!(c_block.w >= 160.0, "C 形块宽应不小于 160");
    assert_eq!(c_block.cavities[0].w, c_block.w - BEAM_WIDTH);
    assert!(c_block.cavities[0].w >= 144.0, "内腔宽应不小于 144");
}

#[test]
fn c_cavity_with_children_is_eight_shorter_than_the_chain() {
    // 内腔高 = 子块链高 − 8（zelos `STATEMENT_BOTTOM_SPACER` = −`NOTCH_HEIGHT`）。
    let blocks = json!({
        "repeat": {"opcode": "control_repeat", "next": null, "topLevel": true,
                    "x": 0, "y": 0,
                    "inputs": {"TIMES": [1, [4, "10"]], "SUBSTACK": [2, "move"]},
                    "fields": {}},
        "move": {"opcode": "motion_movesteps", "next": null,
                  "inputs": {"STEPS": [1, [4, "5"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let c_block = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
        .expect("C 形块");
    assert_eq!(c_block.cavities[0].h, 48.0 - 8.0, "内腔高应为子块链高减 8");
}

#[test]
fn hat_block_grows_by_sixteen_and_a_half() {
    // 帽块总高 = 堆叠块 48 + 增量 16.5 = 64.5（上游：帽顶行 20.5 + 顶行间隔 4
    // − 堆叠块顶行 8 − 顶行间隔 0）。正式版实测帽块总高 72.5（含底部凸舌 8）。
    let blocks = json!({
        "hat": {"opcode": "event_whenflagclicked", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let body = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block)
        .expect("积木本体");
    assert_eq!(body.h, 64.5, "帽块块体高应为 64.5");
}

#[test]
fn icon_blocks_start_text_at_row_padding_plus_fifty_seven() {
    // 图标 40 + 元素间距 8 + 分隔线 1 + 元素间距 8 = 57；文本起点 = 行首留白 8 + 57 = 65。
    let blocks = json!({
        "rest": {"opcode": "music_restForBeats", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {"BEATS": [1, [4, "0.25"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let text = elements
        .iter()
        .find(|element| element.kind == ElementKind::Text)
        .expect("文本元素");
    assert_eq!(text.x, 65.0, "带图标块的文本起点应为 65");
}

// ==================== 英文文案（BLOCK-L10N） ====================

/// 拼接一个积木的可见文本（文本元素与槽位文本按绘制顺序）。
fn joined_text(elements: &[Element], block_id: &str) -> String {
    // 上游的标签按 trim 裁掉空格，行内元素之间的空隙是几何间距而不是文字，
    // 所以这里按「一个元素一段」拼接，段间补一个空格还原可读文本。
    elements
        .iter()
        .filter(|element| {
            element.block_id == block_id
                && (element.kind == ElementKind::Text || element.kind == ElementKind::Slot)
        })
        .map(|element| element.text.as_str())
        .collect::<Vec<_>>()
        .join(" ")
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
    // 嵌套报告器的文字是各标签的拼接（上游标签本身不带空格）。
    assert_eq!(joined_text(&elements, "if"), "if x>0 then");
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

#[test]
fn field_slots_are_classified_by_opcode_and_field() {
    // 上游同一个字段名在不同块上的类型并不相同：VARIABLE 在 data_variable 是
    // field_variable_getter（纯文字），在 data_setvariableto 是 field_variable
    // （字段型下拉）；BACKDROP 在帽子块是 field_dropdown，在 looks_switchbackdropto
    // 是「输入槽 + 菜单影子块」。
    let blocks = json!({
        "getter": {"opcode": "data_variable", "next": null, "topLevel": true,
                   "x": 0, "y": 0, "inputs": {}, "fields": {"VARIABLE": ["score", null]}},
        "listGetter": {"opcode": "data_listcontents", "next": null, "topLevel": true,
                       "x": 0, "y": 60, "inputs": {}, "fields": {"LIST": ["items", null]}},
        "setter": {"opcode": "data_setvariableto", "next": null, "topLevel": true,
                   "x": 0, "y": 120, "inputs": {"VALUE": [1, [4, "0"]]},
                   "fields": {"VARIABLE": ["score", null]}},
        "listSetter": {"opcode": "data_showlist", "next": null, "topLevel": true,
                       "x": 0, "y": 180, "inputs": {}, "fields": {"LIST": ["items", null]}},
        "argument": {"opcode": "argument_reporter_string_number", "next": null, "topLevel": true,
                     "x": 0, "y": 240, "inputs": {}, "fields": {"VALUE": ["x", null]}},
        "hat": {"opcode": "event_whenbackdropswitchesto", "next": null, "topLevel": true,
                "x": 0, "y": 300, "inputs": {}, "fields": {"BACKDROP": ["bg1", null]}},
        "backdrop": {"opcode": "looks_switchbackdropto", "next": null, "topLevel": true,
                     "x": 0, "y": 360, "inputs": {}, "fields": {"BACKDROP": ["bg1", null]}},
        "of": {"opcode": "sensing_of", "next": null, "topLevel": true,
               "x": 0, "y": 420, "inputs": {},
               "fields": {"OBJECT": ["_stage_", null], "PROPERTY": ["x position", null]}},
        "key": {"opcode": "sensing_keypressed", "next": null, "topLevel": true,
                "x": 0, "y": 480, "inputs": {}, "fields": {"KEY_OPTION": ["space", null]}},
        "note": {"opcode": "music_playNoteForBeats", "next": null, "topLevel": true,
                 "x": 0, "y": 540, "inputs": {"BEATS": [1, [4, "0.25"]]},
                 "fields": {"NOTE": ["60", null]}},
        "letter": {"opcode": "operator_letter_of", "next": null, "topLevel": true,
                   "x": 0, "y": 600, "inputs": {"STRING": [1, [10, "a"]]},
                   "fields": {"LETTER": ["1", null]}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let kind_of = |block_id: &str| {
        elements
            .iter()
            .find(|element| element.kind == ElementKind::Slot && element.block_id == block_id)
            .expect("槽位")
            .input_kind
            .clone()
    };
    let kind_of_input = |block_id: &str, input: &str| {
        elements
            .iter()
            .find(|element| {
                element.kind == ElementKind::Slot
                    && element.block_id == block_id
                    && element.input == input
            })
            .expect("槽位")
            .input_kind
            .clone()
    };
    assert_eq!(kind_of("getter"), "getter", "变量 getter 是纯文字");
    assert_eq!(kind_of("listGetter"), "getter", "列表 getter 是纯文字");
    assert_eq!(kind_of("setter"), "dropdown", "变量字段是字段型下拉");
    assert_eq!(kind_of("listSetter"), "dropdown", "列表字段是字段型下拉");
    assert_eq!(kind_of("argument"), "getter", "参数报告器是纯文字");
    assert_eq!(kind_of("hat"), "dropdown", "帽子块的背景字段是字段型下拉");
    assert_eq!(kind_of("backdrop"), "menu", "换成背景块的背景字段是菜单");
    assert_eq!(
        kind_of_input("of", "OBJECT"),
        "menu",
        "对象字段上游是菜单影子块"
    );
    assert_eq!(
        kind_of_input("of", "PROPERTY"),
        "dropdown",
        "属性字段是字段型下拉"
    );
    assert_eq!(kind_of("key"), "menu", "按键字段上游是菜单影子块");
    assert_eq!(kind_of("note"), "literal", "音符字段上游是文本输入");
    assert_eq!(kind_of("letter"), "literal", "字符序号字段上游是输入槽");
}

#[test]
fn colour_slots_use_their_own_kind_and_width() {
    // 颜色字面量（inputType 9）是独立的外观类别：纯色内接框 + 白描边。
    // 宽度取正式版实测：纯色内接框 39 内在 + 白描边 1 内在 = 路径宽 40 内在。
    let blocks = json!({
        "pen": {"opcode": "pen_setPenColorToColor", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {"COLOR": [1, [9, "#ff0000"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot && element.block_id == "pen")
        .expect("颜色槽");
    assert_eq!(slot.input_kind, "colour");
    assert_eq!(slot.input_type, 9);
    assert_eq!(slot.w, COLOR_SLOT_WIDTH);
    assert_eq!(slot.w, 40.0, "颜色槽路径宽 = 纯色 39 + 白描边 1");
    assert_eq!(
        slot.h, SLOT_HEIGHT,
        "颜色槽高与普通槽位一致（正式版实测 32）"
    );
    // 正式版实测：颜色槽在承载块内垂直居中（上下留白相等）。
    let block = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.block_id == "pen")
        .expect("积木本体");
    let top_gap = slot.y - block.y;
    let bottom_gap = block.y + block.h - (slot.y + slot.h);
    assert!((top_gap - bottom_gap).abs() < 1e-6, "颜色槽在块内居中");
}

#[test]
fn dropdown_and_menu_slots_use_upstream_widths() {
    // 字段型下拉 = 文字 + 边框内边距 8×2 + 箭头区 20（上游 textWidth + 36）；
    // 菜单影子块 = 文字 + 箭头区 20 + 影子块两侧各 12（上游 textWidth + 44）。
    let blocks = json!({
        "style": {"opcode": "motion_setrotationstyle", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {}, "fields": {"STYLE": ["left-right", null]}},
        "goto": {"opcode": "motion_goto", "next": null, "topLevel": true,
                 "x": 0, "y": 60, "inputs": {"TO": [1, "gotoMenu"]}, "fields": {}},
        "gotoMenu": {"opcode": "motion_goto_menu", "next": null,
                     "inputs": {}, "fields": {"TO": ["_random_", null]}, "shadow": true}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let width_of = |block_id: &str| {
        elements
            .iter()
            .find(|element| element.kind == ElementKind::Slot && element.block_id == block_id)
            .expect("槽位")
            .w
    };
    let style_text = text_width("左右翻转", &TextMetrics::new());
    assert!((width_of("style") - (style_text + 36.0)).abs() < 1e-6);
    let menu_text = text_width("随机位置", &TextMetrics::new());
    assert!((width_of("goto") - (menu_text + 44.0)).abs() < 1e-6);
}

#[test]
fn text_width_prefers_measured_advance_width() {
    let mut metrics = TextMetrics::new();
    metrics.insert("移动 ".to_string(), 100.0);
    // 表里有的文本用浏览器实测的 advance 宽。
    assert_eq!(text_width("移动 ", &metrics), 100.0);
    // 表里没有的退回按字形估算（2 个 CJK × 1.0 + 1 个空格 × 0.56，字号 16）。
    assert_eq!(text_width("移动 ", &TextMetrics::new()), 40.96);
}

#[test]
fn menu_shadow_opcodes_stay_menu_slots() {
    // 上游菜单影子块仍然是「行内字段」：菜单型外观 + 白 ▾ 箭头。
    let blocks = json!({
        "goto": {"opcode": "motion_goto", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {"TO": [1, "menu"]}, "fields": {}},
        "menu": {"opcode": "motion_goto_menu", "next": null, "parent": "goto",
                 "inputs": {}, "fields": {"TO": ["_random_", null]}, "shadow": true}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot)
        .expect("菜单槽位");
    assert_eq!(slot.input_kind, "menu");
    assert_eq!(slot.text, "随机位置");
}

#[test]
fn argument_reporter_shadow_is_not_a_menu_slot() {
    // 自制积木的参数报告器是影子块，但不是菜单：槽位不能画成菜单外观，
    // 显示文案是参数名（VALUE 字段）。
    let blocks = json!({
        "call": {"opcode": "procedures_call", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {"a": [1, "arg"]}, "fields": {},
                  "mutation": {"tagName": "mutation", "children": [],
                                "proccode": "加法 %s",
                                "argumentids": "[\"a\"]",
                                "argumentnames": "[\"x\"]",
                                "argumentdefaults": "[]",
                                "warp": "false"}},
        "arg": {"opcode": "argument_reporter_string_number", "next": null, "parent": "call",
                "inputs": {}, "fields": {"VALUE": ["x", null]}, "shadow": true}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot)
        .expect("参数槽位");
    assert_eq!(slot.input_kind, "reporter", "参数报告器不是菜单");
    assert_eq!(slot.text, "x", "参数槽显示参数名");
}

#[test]
fn procedure_prototype_is_not_a_menu_slot() {
    // 礼帽块里的原型槽是原型块（影子），不是菜单：不能画成菜单外观，
    // 显示文案来自 mutation（过程码 + 参数名）。
    let blocks = json!({
        "def": {"opcode": "procedures_definition", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {"custom_block": [1, "proto"]}, "fields": {}},
        "proto": {"opcode": "procedures_prototype", "next": null, "parent": "def",
                   "inputs": {}, "fields": {}, "shadow": true,
                   "mutation": {"tagName": "mutation", "children": [],
                                 "proccode": "加法 %s",
                                 "argumentids": "[\"a\"]",
                                 "argumentnames": "[\"x\"]",
                                 "argumentdefaults": "[]",
                                 "warp": "false"}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot)
        .expect("原型槽位");
    assert_ne!(slot.input_kind, "menu", "原型槽不是菜单");
    assert_eq!(slot.text, "加法 x");
}

#[test]
fn numeric_shadow_block_is_not_a_menu_slot() {
    // 数字影子块（工程里带块 id 的输入）不是菜单：按嵌套积木处理。
    let blocks = json!({
        "move": {"opcode": "motion_movesteps", "next": null, "topLevel": true,
                  "x": 0, "y": 0, "inputs": {"STEPS": [1, "num"]}, "fields": {}},
        "num": {"opcode": "math_number", "next": null, "parent": "move",
                "inputs": {"NUM": [1, [4, "10"]]}, "fields": {}, "shadow": true}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let slot = elements
        .iter()
        .find(|element| element.kind == ElementKind::Slot)
        .expect("数字槽位");
    assert_ne!(slot.input_kind, "menu", "数字影子块不是菜单");
}

/// 积木模板的行结构：每行是若干片段（文本 / 槽位名 / 图片 id）。
///
/// @param opcode - 积木 opcode。
/// @param locale - 文案语言。
/// @returns 每行的片段。
fn template_rows_of(opcode: &str, locale: Locale) -> Vec<Vec<String>> {
    let spec = spec_of(opcode, locale);
    let mut slot_index = 0usize;
    template::template_rows(&spec.template)
        .iter()
        .map(|row| {
            row.iter()
                .map(|part| match part {
                    template::TemplatePart::Text(text) => text.clone(),
                    template::TemplatePart::Slot => {
                        let name = spec.slots.get(slot_index).cloned().unwrap_or_default();
                        slot_index += 1;
                        name
                    }
                    template::TemplatePart::Image(id) => id.clone(),
                })
                .collect()
        })
        .collect()
}

#[test]
fn upstream_reporters_follow_the_get_inputs_inline_heuristic() {
    // 上游行结构（blockly 12.5.1 `core/block.ts` 的 `interpolate()` 与
    // `getInputsInline()`，master `scratch-blocks/src/blocks/vertical_extensions.ts`）：
    // - `interpolate()` 按**消息顺序**建输入表：字段先攒在栈上，撞上下一个
    //   输入才挂到那个输入上；消息末尾若不是输入，再补一个哑输入。
    // - `getInputsInline()` 的启发式：两个相邻哑输入 ⇒ 不内联；值输入后跟
    //   哑输入 ⇒ 内联；存在 `input_end_row` ⇒ 内联；否则不内联。
    // - master 的 `shape_statement` / `shape_hat` / `shape_end` /
    //   `output_number` / `output_string` / `output_boolean` 扩展都显式
    //   `setInputsInline(true)`，所以启发式只对下面三块生效。
    // 三块在两种语言下都是**一行**：
    // - `sensing_of`：zh 消息 "%2 的 %1" ⇒ inputList = [值输入(OBJECT),
    //   哑输入(的 + PROPERTY)] ⇒ 值输入后跟哑输入 ⇒ 内联 ⇒ 一行；
    //   en 消息 "%1 of %2" ⇒ inputList = [值输入(OBJECT + PROPERTY + of)]
    //   （末尾已是输入，不补哑输入）⇒ 只有一个输入 ⇒ 一行。
    // - `data_itemoflist`：inputList = [值输入(INDEX), 哑输入(尾部字段)] ⇒
    //   值输入后跟哑输入 ⇒ 内联 ⇒ 一行。
    // - `data_itemnumoflist`：同 `data_itemoflist` ⇒ 一行。
    let cases: &[(&str, Locale, &[&[&str]])] = &[
        ("sensing_of", Locale::ZhCn, &[&["OBJECT", "的", "PROPERTY"]]),
        ("sensing_of", Locale::En, &[&["PROPERTY", "of", "OBJECT"]]),
        (
            "data_itemoflist",
            Locale::ZhCn,
            &[&["LIST", "的第", "INDEX", "项"]],
        ),
        (
            "data_itemoflist",
            Locale::En,
            &[&["item", "INDEX", "of", "LIST"]],
        ),
        (
            "data_itemnumoflist",
            Locale::ZhCn,
            &[&["LIST", "中第一个", "ITEM", "的编号"]],
        ),
        (
            "data_itemnumoflist",
            Locale::En,
            &[&["item # of", "ITEM", "in", "LIST"]],
        ),
    ];
    for (opcode, locale, expected) in cases {
        assert_eq!(
            template_rows_of(opcode, *locale),
            *expected,
            "{opcode} 的行结构应与上游一致"
        );
    }
}

#[test]
fn upstream_reporters_put_every_slot_in_one_row() {
    // 三块（sensing_of / data_itemoflist / data_itemnumoflist）在 zh 与 en
    // 下都是一行：所有槽位共用同一行 ⇒ 槽位的 y 相同，块高 40。
    let cases: &[(&str, &str, &str)] = &[
        ("sensing_of", "OBJECT", "PROPERTY"),
        ("data_itemoflist", "INDEX", "LIST"),
        ("data_itemnumoflist", "ITEM", "LIST"),
    ];
    for &(opcode, first, second) in cases {
        let blocks = json!({
            "b": {"opcode": opcode, "next": null, "topLevel": true, "x": 0, "y": 0,
                   "inputs": {},
                   "fields": {"PROPERTY": ["x position", null], "OBJECT": ["_stage_", null],
                              "LIST": ["UITEST-list", null]}}
        });
        for locale in [Locale::ZhCn, Locale::En] {
            let elements = layout(&blocks, locale).expect("布局");
            let slot_y = |name: &str| {
                elements
                    .iter()
                    .find(|element| element.kind == ElementKind::Slot && element.input == name)
                    .expect("槽位")
                    .y
            };
            let block = elements
                .iter()
                .find(|element| element.kind == ElementKind::Block)
                .expect("积木本体");
            assert_eq!(
                slot_y(first),
                slot_y(second),
                "{opcode} 的两个槽位应在同一行"
            );
            assert_eq!(block.h, 40.0, "{opcode} 是单行报告器，块高应为 40");
        }
    }
}

#[test]
fn multi_row_round_reporter_uses_the_round_padding_branch() {
    // 上游 `getNegativeSpacing_()` 的多行分支：负间距 = `connectionWidth −
    // roundPadding`，两端留白 = `roundPadding`，与首尾是什么元素无关。
    // `roundPadding = cw × (1 − sin(acos((cw − SMALL_PADDING) / cw)))`。
    // 分支的触发条件是**输入行数 > 1**（zelos 的 inputRows.length），
    // 与 `getInputsInline()` 无关。
    let cw = 40.0;
    let inset = width::multi_row_round_inset(cw);
    assert!(
        (inset - 22.564_405).abs() < 1e-3,
        "cw = 40 时 roundPadding 应约 22.564，实际 {inset}"
    );
    // 两行报告器（输入行数 = 2）走多行分支：两端留白 = roundPadding。
    let (block_width, left, right) = width::reporter_geometry(
        width::OutputShape::Round,
        100.0,
        cw,
        width::EdgeShape::Label,
        width::EdgeShape::Label,
        2,
    );
    assert!(
        (left - inset).abs() < 1e-9,
        "多行分支的左留白应是 roundPadding"
    );
    assert!(
        (right - inset).abs() < 1e-9,
        "多行分支的右留白应是 roundPadding"
    );
    assert!(
        (block_width - (100.0 + cw * 2.0 - 2.0 * (cw - inset))).abs() < 1e-9,
        "多行分支的块宽 = 内容 + 2 × cw − 2 × 负间距"
    );
    // 单行报告器（输入行数 = 1）走按元素类型回收的分支：两端留白 = 字段基表。
    let (single_width, single_left, _) = width::reporter_geometry(
        width::OutputShape::Round,
        100.0,
        cw,
        width::EdgeShape::Label,
        width::EdgeShape::Label,
        1,
    );
    assert_eq!(single_left, 12.0, "单行分支的左留白应是字段基表 12");
    // 单行分支的两端留白 12 < 多行分支的 roundPadding 22.56 ⇒ 回收掉的负间距
    // 更多 ⇒ 块宽更窄。
    assert!(
        single_width < block_width,
        "单行分支的块宽应小于多行分支（两端留白更小、回收更多）"
    );
}

#[test]
fn c_blocks_carry_the_repeat_icon_in_the_bottom_row() {
    // 上游 master `scratch-blocks/src/blocks/control.ts` 的四个循环块在 `args2`
    // 里带 24 × 24 的 `repeat.svg`（`flip_rtl: true` + `lastDummyAlign2:
    // 'RIGHT'`）；它在 `message2` 里 ⇒ 图标落在 statement 之后的哑输入上，
    // 而那条哑输入行**就是底行**（上游 `getSpacerRowHeight_()` 的
    // `followsStatement` 间隔 8 + `BOTTOM_ROW_AFTER_STATEMENT_MIN_HEIGHT` 24
    // = 可见底栏 32）⇒ 图标在底行内、右对齐，不新增行、不改变底栏厚度。
    let blocks = json!({
        "repeat": {"opcode": "control_repeat", "next": null, "topLevel": true,
                    "x": 0, "y": 0,
                    "inputs": {"TIMES": [1, [4, "10"]]}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let icon = elements
        .iter()
        .find(|element| element.kind == ElementKind::ImageField)
        .expect("repeat 图标");
    assert_eq!(icon.text, "repeat");
    assert_eq!(icon.w, width::IMAGE_FIELD_SIZE);
    assert_eq!(icon.h, width::IMAGE_FIELD_SIZE);
    let c_block = elements
        .iter()
        .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
        .expect("C 形块");
    // 图标在可见底栏（腔底沿 → 块底沿，32）内的一条哑输入行上：行顶 =
    // 腔底沿 + 4、行高 24（上游 zelos `finalizeVerticalAlignment_()` 把间隔行
    // 收紧 `SMALL_PADDING` = 4、行高收紧 `MEDIUM_PADDING` = 8），图像顶 =
    // 行中线 − (图像高 + `FieldImage.Y_PADDING` 1) / 2 ⇒ 距腔底沿 3.5、距
    // 块底沿 4.5。正式版真机实测（build/ui-1to1/fix-batch2d2b 的正式版控制
    // 分类 PNG）：块体高 104，↻ 图标的墨迹离底栏上沿约 2.7 内在、离块底约
    // 5.1 内在（整数像素框测量，±1 设备 px ≈ ±0.78 内在）。
    let cavity = &c_block.cavities[0];
    assert_eq!(
        icon.y,
        cavity.y + cavity.h + 3.5,
        "空循环体的 ↻ 图标顶离腔底沿 3.5 内在"
    );
    assert_eq!(icon.y, 75.5, "空循环体的 ↻ 图标上沿在块体 +75.5 内在");
    assert_eq!(
        icon.y + icon.h,
        c_block.y + c_block.h - 4.5,
        "图标下沿离块底沿 4.5 内在"
    );
    // 右对齐：右缘离块右缘 8（上游行尾的 `MEDIUM_PADDING`）。
    assert_eq!(icon.x + icon.w, c_block.w - C_TAIL_RIGHT_PADDING);
}

#[test]
fn tail_image_does_not_change_c_block_height() {
    // 正式版 v1.1.2 真机实测（build/ui-1to1/fix-batch2b/formal-screen-control.png）：
    // 「重复执行 10 次」（带 ↻ 图标）与「如果 <> 那么」（无图标）等高 ——
    // 都是 143 设备 px（1 内在 = 1.2825 设备 px ⇒ 111.5 内在 pathBBoxH 112、
    // 元素高 104），底栏都是 32 厚 ⇒ 尾部图片落在底行内，不新增行、
    // 不改变底栏厚度。
    let empty_c = |opcode: &str| {
        json!({
            "top": {"opcode": opcode, "next": null, "topLevel": true,
                    "x": 0, "y": 0, "inputs": {}, "fields": {}}
        })
    };
    let repeat = layout(&empty_c("control_repeat"), Locale::ZhCn).expect("布局");
    let if_block = layout(&empty_c("control_if"), Locale::ZhCn).expect("布局");
    let height_of = |elements: &[Element]| {
        elements
            .iter()
            .find(|element| element.kind == ElementKind::Block && element.shape == SHAPE_C)
            .expect("C 形块")
            .h
    };
    // 空内腔：顶臂 48 + 内腔 24 + 底栏 32 = 104。
    assert_eq!(height_of(&repeat), ROW_HEIGHT + EMPTY_BODY + C_FOOTER);
    assert_eq!(height_of(&repeat), 104.0);
    // 有尾部图标的「重复执行」与无图标的「如果」等高。
    assert_eq!(height_of(&repeat), height_of(&if_block));
}

#[test]
fn hat_block_carries_the_green_flag_image() {
    // 上游 master `scratch-blocks/src/blocks/event.ts` 的 `event_whenflagclicked`
    // 在 `args0` 里带 24 × 24 的 `green-flag.svg`（`alt: 'flag'`），与帽区
    // 文字同一行。
    let blocks = json!({
        "hat": {"opcode": "event_whenflagclicked", "next": null, "topLevel": true,
                "x": 0, "y": 0, "inputs": {}, "fields": {}}
    });
    let elements = layout(&blocks, Locale::ZhCn).expect("布局");
    let flag = elements
        .iter()
        .find(|element| element.kind == ElementKind::ImageField)
        .expect("绿旗图片字段");
    assert_eq!(flag.text, "green-flag");
    assert_eq!(flag.w, width::IMAGE_FIELD_SIZE);
    // 绿旗在帽区文字行内（y 与文字行同高）。
    let text = elements
        .iter()
        .find(|element| element.kind == ElementKind::Text)
        .expect("文字");
    assert!(flag.y < text.y + 24.0, "绿旗应与帽区文字同一行");
}

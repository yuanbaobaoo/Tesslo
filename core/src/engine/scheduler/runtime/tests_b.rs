//! runtime 测试（克隆、精灵、声音与感知）

use super::tests_common::PROJECT;
use super::*;

#[test]
pub(crate) fn say_for_secs_sets_and_clears_bubble() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "say",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "say": {"opcode": "looks_sayforsecs", "next": null, "parent": "hat",
                        "inputs": {"TEXT": [1, [10, "hi"]], "SECS": [1, [4, "0.1"]]},
                        "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, true, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    assert_eq!(runtime.target("sprite1").expect("角色").say, "hi");
    runtime.set_now(50.0);
    runtime.tick();
    assert_eq!(runtime.target("sprite1").expect("角色").say, "hi");
    runtime.set_now(200.0);
    runtime.tick();
    assert_eq!(runtime.target("sprite1").expect("角色").say, "");
}

#[test]
pub(crate) fn say_for_secs_accepts_editor_message_input() {
    // 编辑器自建作品用内部输入名 MESSAGE（sb3 导入路径用 TEXT）。
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "say",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "say": {"opcode": "looks_sayforsecs", "next": null, "parent": "hat",
                        "inputs": {"MESSAGE": [1, [10, "你好"]], "SECS": [1, [4, "0.1"]]},
                        "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, true, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    assert_eq!(runtime.target("sprite1").expect("角色").say, "你好");
}

#[test]
pub(crate) fn key_press_starts_matching_and_any_hats() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"a": ["a", 0], "any": ["any", 0]},
             "blocks": {
               "hatA": {"opcode": "event_whenkeypressed", "next": "addA",
                         "parent": null, "inputs": {},
                         "fields": {"KEY_OPTION": ["a", null]}, "topLevel": true},
               "addA": {"opcode": "data_changevariableby", "next": null, "parent": "hatA",
                         "inputs": {"VALUE": [1, [4, "1"]]}, "fields": {"VARIABLE": ["a", "a"]}},
               "hatAny": {"opcode": "event_whenkeypressed", "next": "addAny",
                           "parent": null, "inputs": {},
                           "fields": {"KEY_OPTION": ["any", null]}, "topLevel": true},
               "addAny": {"opcode": "data_changevariableby", "next": null, "parent": "hatAny",
                           "inputs": {"VALUE": [1, [4, "10"]]}, "fields": {"VARIABLE": ["any", "any"]}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();

    runtime.key_press("a");
    runtime.tick();
    assert_eq!(
        runtime
            .target("sprite1")
            .expect("角色")
            .lookup_variable("a"),
        Some(Value::Num(1.0))
    );
    assert_eq!(
        runtime
            .target("sprite1")
            .expect("角色")
            .lookup_variable("any"),
        Some(Value::Num(10.0))
    );

    // 别的键只触发 any。
    runtime.key_press("space");
    runtime.tick();
    assert_eq!(
        runtime
            .target("sprite1")
            .expect("角色")
            .lookup_variable("a"),
        Some(Value::Num(1.0))
    );
    assert_eq!(
        runtime
            .target("sprite1")
            .expect("角色")
            .lookup_variable("any"),
        Some(Value::Num(20.0))
    );
}

#[test]
pub(crate) fn click_starts_only_the_clicked_targets_script() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "variables": {"clicks": ["clicks", 0]}, "blocks": {
               "stageHat": {"opcode": "event_whenstageclicked", "next": "stageAdd",
                             "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "stageAdd": {"opcode": "data_changevariableby", "next": null,
                             "parent": "stageHat", "inputs": {"VALUE": [1, [4, "1"]]},
                             "fields": {"VARIABLE": ["clicks", "clicks"]}}
             }, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"hits": ["hits", 0]},
             "blocks": {
               "spriteHat": {"opcode": "event_whenthisspriteclicked", "next": "spriteAdd",
                              "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "spriteAdd": {"opcode": "data_changevariableby", "next": null,
                              "parent": "spriteHat", "inputs": {"VALUE": [1, [4, "2"]]},
                              "fields": {"VARIABLE": ["hits", "hits"]}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();

    runtime.click("sprite1");
    runtime.tick();
    assert_eq!(
        runtime
            .target("sprite1")
            .expect("角色")
            .lookup_variable("hits"),
        Some(Value::Num(2.0)),
        "点角色应当只启动角色的点击帽子"
    );
    assert_eq!(
        runtime
            .target("stage")
            .expect("舞台")
            .lookup_variable("clicks"),
        Some(Value::Num(0.0)),
        "舞台帽子不该被角色点击触发"
    );

    runtime.click("stage");
    runtime.tick();
    assert_eq!(
        runtime
            .target("stage")
            .expect("舞台")
            .lookup_variable("clicks"),
        Some(Value::Num(1.0)),
        "点舞台应当启动舞台帽子"
    );
    assert_eq!(
        runtime
            .target("sprite1")
            .expect("角色")
            .lookup_variable("hits"),
        Some(Value::Num(2.0)),
        "角色帽子不该被舞台点击触发"
    );

    // 不存在的目标：什么也不发生。
    assert!(runtime.click("nope").is_empty());
}

#[test]
pub(crate) fn repeated_broadcast_restarts_instead_of_double_running() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "broadcasts": {"b1": "go"}, "blocks": {}, "currentCostume": 0,
             "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"v": ["v", 0]},
             "blocks": {
               "send1": {"opcode": "event_whenflagclicked", "next": "b1",
                          "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "b1": {"opcode": "event_broadcast", "next": null, "parent": "send1",
                       "inputs": {"BROADCAST_INPUT": [1, [11, "go", "b1"]]}, "fields": {}},
               "send2": {"opcode": "event_whenflagclicked", "next": "b2",
                          "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "b2": {"opcode": "event_broadcast", "next": null, "parent": "send2",
                       "inputs": {"BROADCAST_INPUT": [1, [11, "go", "b1"]]}, "fields": {}},
               "recv": {"opcode": "event_whenbroadcastreceived", "next": "change",
                         "parent": null, "inputs": {},
                         "fields": {"BROADCAST_OPTION": ["go", "b1"]}, "topLevel": true},
               "change": {"opcode": "data_changevariableby", "next": null, "parent": "recv",
                           "inputs": {"VALUE": [1, [4, "3"]]}, "fields": {"VARIABLE": ["v", "v"]}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    assert_eq!(
        runtime
            .target("sprite1")
            .expect("角色")
            .lookup_variable("v"),
        Some(Value::Num(3.0)),
        "同一拍两次广播只应让接收脚本跑一次（重启而不是并行）"
    );
}

#[test]
pub(crate) fn broadcast_reaches_clones_too() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "broadcasts": {"b1": "go"}, "blocks": {}, "currentCostume": 0,
             "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat1": {"opcode": "event_whenflagclicked", "next": "clone",
                         "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "clone": {"opcode": "control_create_clone_of", "next": "send",
                          "parent": "hat1", "inputs": {"CLONE_OPTION": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "control_create_clone_of_menu", "next": null,
                         "parent": "clone", "inputs": {}, "fields": {"CLONE_OPTION": ["_myself_", null]},
                         "shadow": true},
               "send": {"opcode": "event_broadcast", "next": null, "parent": "clone",
                         "inputs": {"BROADCAST_INPUT": [1, [11, "go", "b1"]]}, "fields": {}},
               "recv": {"opcode": "event_whenbroadcastreceived", "next": "move",
                         "parent": null, "inputs": {},
                         "fields": {"BROADCAST_OPTION": ["go", "b1"]}, "topLevel": true},
               "move": {"opcode": "motion_changexby", "next": null, "parent": "recv",
                         "inputs": {"DX": [1, [4, "5"]]}, "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    let original = runtime.target("sprite1").expect("原角色");
    assert_eq!(original.x, 5.0, "原角色应当收到广播");
    let clone = runtime
        .targets
        .iter()
        .find(|target| target.is_clone)
        .expect("应当有克隆体");
    assert_eq!(clone.x, 5.0, "克隆体也应当收到广播");
}

#[test]
pub(crate) fn backdrop_switch_targets_stage_costumes() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "costumes": [
               {"name": "bg1", "md5ext": "bg1.svg", "rotationCenterX": 0, "rotationCenterY": 0},
               {"name": "bg2", "md5ext": "bg2.svg", "rotationCenterX": 0, "rotationCenterY": 0}
             ],
             "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "costumes": [
               {"name": "c1", "md5ext": "c1.svg", "rotationCenterX": 0, "rotationCenterY": 0}
             ],
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "switch",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "switch": {"opcode": "looks_switchbackdropto", "next": "next",
                           "parent": "hat", "inputs": {"BACKDROP": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "looks_backdrops", "next": null, "parent": "switch",
                         "inputs": {}, "fields": {"BACKDROP": ["bg2", null]}, "shadow": true},
               "next": {"opcode": "looks_nextbackdrop", "next": null, "parent": "switch",
                         "inputs": {}, "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    // 先切到 bg2（下标 1），再 next 回到 bg1（下标 0）。
    assert_eq!(runtime.target("stage").expect("舞台").current_costume, 0);
}

#[test]
pub(crate) fn edge_hat_fires_once_when_timer_exceeds() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whengreaterthan", "next": "move",
                        "parent": null,
                        "inputs": {"WHENGREATERTHANMENU": [1, "menu"],
                                   "VALUE": [1, [4, "0.1"]]},
                        "fields": {}, "topLevel": true},
               "menu": {"opcode": "event_whengreaterthanmenu", "next": null,
                         "parent": "hat",
                         "inputs": {}, "fields": {"WHENGREATERTHANMENU": ["TIMER", null]},
                         "shadow": true},
               "move": {"opcode": "motion_changexby", "next": null, "parent": "hat",
                         "inputs": {"DX": [1, [4, "10"]]}, "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    let step = runtime.step_time_ms;
    for tick in 0..10 {
        runtime.set_now(tick as f64 * step);
        runtime.tick();
        if tick == 8 {
            assert_eq!(runtime.target("sprite1").expect("角色").x, 10.0);
        }
    }
    // 只触发一次（上升沿），不会每拍都加。
    assert_eq!(runtime.target("sprite1").expect("角色").x, 10.0);
}

#[test]
pub(crate) fn wait_takes_a_second_of_ticks() {
    let json = PROJECT.replace(
        r#""move": {"opcode": "motion_movesteps", "next": null, "parent": "hat",
                     "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}"#,
        r#""move": {"opcode": "control_wait", "next": null, "parent": "hat",
                     "inputs": {"DURATION": [1, [4, "1"]]}, "fields": {}}"#,
    );
    let project = Project::from_json_str(&json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    let step = runtime.step_time_ms;
    // 第 1 拍：进入等待并让出；之后 60 拍后（1000ms）继续到结束。
    for tick in 0..70 {
        runtime.set_now(tick as f64 * step);
        runtime.tick();
    }
    assert!(runtime.threads.is_empty(), "等待应在约 60 拍后结束");
}
#[test]
pub(crate) fn legacy_control_while_for_each_counters_and_all_at_once() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "variables": {"v": ["v", 0], "f": ["f", 0], "c": ["c", 0]},
             "lists": {}, "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "variables": {}, "lists": {}, "x": 0, "y": 0, "direction": 90,
             "size": 100, "visible": true, "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "while", "parent": null,
                        "inputs": {}, "fields": {}, "topLevel": true},
               "while": {"opcode": "control_while", "next": "foreach", "parent": "hat",
                          "inputs": {"CONDITION": [2, "lt"], "SUBSTACK": [2, "incv"]}, "fields": {}},
               "lt": {"opcode": "operator_lt", "next": null, "parent": "while",
                       "inputs": {"OPERAND1": [3, "varv", [10, ""]], "OPERAND2": [1, [4, "3"]]}, "fields": {}},
               "varv": {"opcode": "data_variable", "next": null, "parent": "lt",
                         "inputs": {}, "fields": {"VARIABLE": ["v", "v"]}},
               "incv": {"opcode": "data_changevariableby", "next": null, "parent": "while",
                         "inputs": {"VALUE": [1, [4, "1"]]}, "fields": {"VARIABLE": ["v", "v"]}},
               "foreach": {"opcode": "control_for_each", "next": "inc1", "parent": "while",
                            "inputs": {"VALUE": [1, [4, "3"]]}, "fields": {"VARIABLE": ["f", "f"]}},
               "inc1": {"opcode": "control_incr_counter", "next": "inc2", "parent": "foreach",
                         "inputs": {}, "fields": {}},
               "inc2": {"opcode": "control_incr_counter", "next": "setc", "parent": "inc1",
                         "inputs": {}, "fields": {}},
               "setc": {"opcode": "data_setvariableto", "next": "all", "parent": "inc2",
                         "inputs": {"VALUE": [3, "getc", [10, ""]]}, "fields": {"VARIABLE": ["c", "c"]}},
               "getc": {"opcode": "control_get_counter", "next": null, "parent": "setc",
                         "inputs": {}, "fields": {}},
               "all": {"opcode": "control_all_at_once", "next": null, "parent": "setc",
                        "inputs": {"SUBSTACK": [2, "incv10"]}, "fields": {}},
               "incv10": {"opcode": "data_changevariableby", "next": null, "parent": "all",
                           "inputs": {"VALUE": [1, [4, "10"]]}, "fields": {"VARIABLE": ["v", "v"]}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    for step in 0..30 {
        runtime.set_now(f64::from(step) * (1000.0 / 60.0));
        runtime.tick();
    }
    let stage = runtime.target("stage").expect("舞台");
    assert_eq!(
        stage.lookup_variable("v").map(|value| value.to_number()),
        Some(13.0)
    );
    assert_eq!(
        stage.lookup_variable("f").map(|value| value.to_number()),
        Some(3.0)
    );
    assert_eq!(
        stage.lookup_variable("c").map(|value| value.to_number()),
        Some(2.0)
    );
}
#[test]
pub(crate) fn pen_extension_emits_stroke_commands() {
    let json = r#"{
          "extensions": ["pen"],
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "variables": {},
             "lists": {}, "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1", "variables": {},
             "lists": {}, "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "down", "parent": null,
                        "inputs": {}, "fields": {}, "topLevel": true},
               "down": {"opcode": "pen_penDown", "next": "move", "parent": "hat",
                         "inputs": {}, "fields": {}},
               "move": {"opcode": "motion_movesteps", "next": null, "parent": "down",
                         "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    assert!(runtime.flags.pen_enabled);
    assert!(
        !runtime.flags.pen_commands.is_empty(),
        "落笔移动后应产生画笔命令"
    );
}

#[test]
pub(crate) fn pen_stamp_emits_one_command_per_call_and_clear_clears_the_layer() {
    let json = r#"{
          "extensions": ["pen"],
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "variables": {},
             "lists": {}, "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1", "variables": {},
             "lists": {}, "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "costumes": [{"name": "a", "md5ext": "a.svg", "rotationCenterX": 50,
                            "rotationCenterY": 50, "bitmapResolution": 1}],
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "stamp", "parent": null,
                        "inputs": {}, "fields": {}, "topLevel": true},
               "stamp": {"opcode": "pen_stamp", "next": null, "parent": "hat",
                          "inputs": {}, "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, true, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    assert_eq!(runtime.flags.pen_commands.len(), 1, "盖章一拍只产一条命令");
    assert_eq!(
        runtime.flags.pen_commands[0].kind,
        crate::engine::primitives::PenCommandKind::Stamp
    );
    // 图章画进宿主画笔层后跨拍保留；下一拍核心不再重复产出命令。
    runtime.tick();
    assert!(runtime.flags.pen_commands.is_empty(), "下一拍不应重复盖章");

    let clear_json = json.replace(
        "\"stamp\": {\"opcode\": \"pen_stamp\", \"next\": null",
        "\"stamp\": {\"opcode\": \"pen_stamp\", \"next\": \"clear\"",
    );
    let clear_json = clear_json.replace(
        "\"stamp\": {\"opcode\": \"pen_stamp\", \"next\": \"clear\", \"parent\": \"hat\",\n                          \"inputs\": {}, \"fields\": {}}",
        "\"stamp\": {\"opcode\": \"pen_stamp\", \"next\": \"clear\", \"parent\": \"hat\",\n                          \"inputs\": {}, \"fields\": {}},\n               \"clear\": {\"opcode\": \"pen_clear\", \"next\": null, \"parent\": \"stamp\",\n                          \"inputs\": {}, \"fields\": {}}",
    );
    let project = Project::from_json_str(&clear_json).expect("清空项目应当可解析");
    let mut runtime = Runtime::new(project, true, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    // 全部擦除：宿主按 Clear 命令清整层，图章随层消失（不再有独立快照表）。
    assert_eq!(runtime.flags.pen_commands.len(), 2);
    assert_eq!(
        runtime.flags.pen_commands[0].kind,
        crate::engine::primitives::PenCommandKind::Stamp
    );
    assert_eq!(
        runtime.flags.pen_commands[1].kind,
        crate::engine::primitives::PenCommandKind::Clear
    );
}

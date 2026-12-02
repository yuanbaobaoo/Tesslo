//! runtime 测试（基础执行与事件）

use super::tests_common::PROJECT;
use super::*;

pub(crate) fn runtime() -> Runtime {
    let project = Project::from_json_str(PROJECT).expect("项目应当可解析");
    Runtime::new(project, false, Box::new(OnePassClock::default()))
}

#[test]
pub(crate) fn green_flag_runs_move_once_per_tick_until_done() {
    let mut runtime = runtime();
    runtime.green_flag();
    assert_eq!(runtime.threads.len(), 1);
    runtime.tick();
    let sprite = runtime.target("sprite1").expect("角色");
    assert_eq!(sprite.x, 10.0);
    assert!(runtime.threads.is_empty(), "脚本应在第一拍结束");
}

#[test]
pub(crate) fn broadcast_starts_only_matching_hat_and_ignores_case() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "goHat": {"opcode": "event_whenbroadcastreceived", "next": "move",
                          "parent": null, "inputs": {},
                          "fields": {"BROADCAST_OPTION": ["go", "b1"]},
                          "topLevel": true},
               "stopHat": {"opcode": "event_whenbroadcastreceived", "next": "move2",
                            "parent": null, "inputs": {},
                            "fields": {"BROADCAST_OPTION": ["stop", "b2"]},
                            "topLevel": true},
               "move": {"opcode": "motion_changexby", "next": null, "parent": "goHat",
                         "inputs": {"DX": [1, [4, "1"]]}, "fields": {}},
               "move2": {"opcode": "motion_changexby", "next": null, "parent": "stopHat",
                          "inputs": {"DX": [1, [4, "100"]]}, "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    let ids = runtime.start_hats("event_whenbroadcastreceived", Some("GO"));
    assert_eq!(ids.len(), 1, "只有 go 帽子应当被启动");
    runtime.tick();
    let sprite = runtime.target("sprite1").expect("角色");
    assert_eq!(sprite.x, 1.0);
}

#[test]
pub(crate) fn glide_interpolates_over_ticks_then_lands() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "glide",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "glide": {"opcode": "motion_glidesecstoxy", "next": "after",
                          "parent": "hat",
                          "inputs": {"SECS": [1, [4, "0.1"]],
                                     "X": [1, [4, "100"]],
                                     "Y": [1, [4, "50"]]},
                          "fields": {}},
               "after": {"opcode": "motion_changexby", "next": null, "parent": "glide",
                          "inputs": {"DX": [1, [4, "1"]]}, "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    let step = 1000.0 / 60.0;
    // 第 0 拍只记录起点并让出，不移动。
    runtime.set_now(0.0);
    runtime.tick();
    assert_eq!(runtime.target("sprite1").expect("角色").x, 0.0);
    // 第 1 拍按 16.7/100 的比例插值。
    runtime.set_now(step);
    runtime.tick();
    let x = runtime.target("sprite1").expect("角色").x;
    assert!(
        (x - 16.666_666_666_7).abs() < 1e-6,
        "插值 X 应当约为 16.67，实际 {x}"
    );
    // 走完 0.1 秒后落到终点，并继续执行下一块。
    for tick in 2..=8 {
        runtime.set_now(tick as f64 * step);
        runtime.tick();
    }
    let target = runtime.target("sprite1").expect("角色");
    assert_eq!(target.x, 101.0, "滑行结束后应当落在 100 再 +1");
    assert_eq!(target.y, 50.0);
}

#[test]
pub(crate) fn point_towards_uses_target_position() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "point",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "point": {"opcode": "motion_pointtowards", "next": null, "parent": "hat",
                          "inputs": {"TOWARDS": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "motion_pointtowards_menu", "next": null, "parent": "point",
                         "inputs": {}, "fields": {"TOWARDS": ["Sprite2", null]}, "shadow": true}
             }},
            {"isStage": false, "name": "Sprite2", "id": "sprite2",
             "x": 42, "y": 42, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 2, "blocks": {}}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    let direction = runtime.target("sprite1").expect("角色").direction;
    assert!(
        (direction - 45.0).abs() < 1e-9,
        "应当面向 45 度，实际 {direction}"
    );
}

#[test]
pub(crate) fn attribute_of_reads_positions_names_and_variables() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "variables": {"g": ["舞台变量", 9]}, "currentCostume": 0,
             "costumes": [{"name": "bg1", "md5ext": "bg1.svg", "rotationCenterX": 0, "rotationCenterY": 0}],
             "blocks": {}, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 12, "y": -3, "direction": 45, "size": 70, "visible": true,
             "currentCostume": 1, "volume": 80, "layerOrder": 1,
             "costumes": [
               {"name": "c1", "md5ext": "c1.svg", "rotationCenterX": 0, "rotationCenterY": 0},
               {"name": "c2", "md5ext": "c2.svg", "rotationCenterX": 0, "rotationCenterY": 0}
             ],
             "variables": {"v": ["本地", 5]}, "blocks": {}}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    assert_eq!(
        runtime.attribute_of("x position", "Sprite1").to_number(),
        12.0
    );
    assert_eq!(
        runtime.attribute_of("direction", "Sprite1").to_number(),
        45.0
    );
    assert_eq!(runtime.attribute_of("size", "Sprite1").to_number(), 70.0);
    assert_eq!(
        runtime
            .attribute_of("costume name", "Sprite1")
            .to_string_value(),
        "c2"
    );
    assert_eq!(
        runtime.attribute_of("costume #", "Sprite1").to_number(),
        2.0
    );
    assert_eq!(runtime.attribute_of("本地", "Sprite1").to_number(), 5.0);
    assert_eq!(
        runtime
            .attribute_of("backdrop name", "_stage_")
            .to_string_value(),
        "bg1"
    );
    assert_eq!(runtime.attribute_of("舞台变量", "_stage_").to_number(), 9.0);
    // 目标不存在时给 0。
    assert_eq!(runtime.attribute_of("x position", "Nope").to_number(), 0.0);
}

#[test]
pub(crate) fn unknown_opcode_is_dispatched_to_extension_host() {
    struct DoubleHost;
    impl ExtensionHost for DoubleHost {
        fn call(&mut self, opcode: &str, args: &Args, _target: &Target) -> Option<Value> {
            if opcode == "fake_double" {
                return Some(Value::Num(args.get("N").to_number() * 2.0));
            }
            None
        }
    }
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"v": ["v", 0]},
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "set",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "set": {"opcode": "data_setvariableto", "next": null, "parent": "hat",
                        "inputs": {"VALUE": [3, "call"]}, "fields": {"VARIABLE": ["v", "v"]}},
               "call": {"opcode": "fake_double", "next": null, "parent": "set",
                         "inputs": {"N": [1, [4, "21"]]}, "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.set_extension_host(Box::new(DoubleHost));
    runtime.green_flag();
    runtime.tick();
    assert_eq!(
        runtime
            .target("sprite1")
            .expect("角色")
            .lookup_variable("v"),
        Some(Value::Num(42.0)),
        "未知 opcode 应当交给扩展宿主"
    );
}

#[test]
pub(crate) fn unknown_opcode_without_host_yields_zero() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"v": ["v", 0]},
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "set",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "set": {"opcode": "data_setvariableto", "next": null, "parent": "hat",
                        "inputs": {"VALUE": [3, "call"]}, "fields": {"VARIABLE": ["v", "v"]}},
               "call": {"opcode": "no_such_block", "next": null, "parent": "set",
                         "inputs": {}, "fields": {}}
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
        Some(Value::Num(0.0))
    );
}

#[test]
pub(crate) fn ask_waits_and_resumes_after_answer() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"v": ["v", ""]},
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "ask",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "ask": {"opcode": "sensing_askandwait", "next": "set",
                        "parent": "hat", "inputs": {"QUESTION": [1, [10, "名字？"]]}, "fields": {}},
               "set": {"opcode": "data_setvariableto", "next": null, "parent": "ask",
                        "inputs": {"VALUE": [3, "rep"]}, "fields": {"VARIABLE": ["v", "v"]}},
               "rep": {"opcode": "sensing_answer", "next": null, "parent": "set",
                        "inputs": {}, "fields": {}}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    assert_eq!(runtime.flags.question.as_deref(), Some("名字？"));
    assert_eq!(
        runtime
            .target("sprite1")
            .expect("角色")
            .lookup_variable("v"),
        Some(Value::str("")),
        "没有回答前不该往下走"
    );
    runtime.set_answer("小明".to_string());
    runtime.tick();
    assert_eq!(runtime.flags.question, None);
    assert_eq!(
        runtime
            .target("sprite1")
            .expect("角色")
            .lookup_variable("v"),
        Some(Value::str("小明"))
    );
}

#[test]
pub(crate) fn clone_is_inserted_behind_its_parent() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "clone",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "clone": {"opcode": "control_create_clone_of", "next": null,
                          "parent": "hat", "inputs": {"CLONE_OPTION": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "control_create_clone_of_menu", "next": null,
                         "parent": "clone", "inputs": {}, "fields": {"CLONE_OPTION": ["_myself_", null]},
                         "shadow": true}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    let order = runtime.exec_order().to_vec();
    assert_eq!(order.len(), 3, "克隆体应当进入执行顺序：{order:?}");
    assert_eq!(order[0], "stage");
    // 官方 goBehindOther：克隆体占源角色的位置，源角色上移。
    assert!(
        order[1].starts_with("clone-"),
        "克隆体在源角色身后：{order:?}"
    );
    assert_eq!(order[2], "sprite1");
    assert_eq!(runtime.layer_of("sprite1"), Some(2));
}

#[test]
pub(crate) fn goto_moves_to_named_sprite() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "goto",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "goto": {"opcode": "motion_goto", "next": null, "parent": "hat",
                         "inputs": {"TO": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "motion_goto_menu", "next": null, "parent": "goto",
                         "inputs": {}, "fields": {"TO": ["Sprite2", null]}, "shadow": true}
             }},
            {"isStage": false, "name": "Sprite2", "id": "sprite2",
             "x": 42, "y": -17, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 2, "blocks": {}}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    let sprite = runtime.target("sprite1").expect("角色");
    assert_eq!(sprite.x, 42.0);
    assert_eq!(sprite.y, -17.0);
}

#[test]
pub(crate) fn play_sound_emits_command_and_waits() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "sounds": [{"name": "Meow", "md5ext": "m.wav", "rate": 48000,
                          "sampleCount": 48000}],
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "play",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "play": {"opcode": "sound_playuntildone", "next": null, "parent": "hat",
                         "inputs": {"SOUND_MENU": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "sound_sounds_menu", "next": null, "parent": "play",
                         "inputs": {}, "fields": {"SOUND_MENU": ["Meow", null]},
                         "shadow": true}
             }}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.set_now(0.0);
    runtime.tick();
    assert_eq!(runtime.flags.sound_commands.len(), 1);
    let command = &runtime.flags.sound_commands[0];
    assert_eq!(command.md5ext, "m.wav");
    assert_eq!(command.volume, 100.0);
    runtime.set_now(500.0);
    runtime.tick();
    assert!(runtime.threads.iter().any(|thread| !thread.done));
    runtime.set_now(1200.0);
    runtime.tick();
    assert!(!runtime.threads.iter().any(|thread| !thread.done));
}

#[test]
pub(crate) fn touching_uses_costume_bounds() {
    let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "costumes": [{"name": "c", "md5ext": "a.svg", "rotationCenterX": 50,
                            "rotationCenterY": 50, "bitmapResolution": 1, "dataFormat": "svg"}],
             "blocks": {}},
            {"isStage": false, "name": "Sprite2", "id": "sprite2",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 2,
             "costumes": [{"name": "c", "md5ext": "a.svg", "rotationCenterX": 50,
                            "rotationCenterY": 50, "bitmapResolution": 1, "dataFormat": "svg"}],
             "blocks": {}}
          ]
        }"#;
    let project = Project::from_json_str(json).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, true, Box::new(OnePassClock::default()));
    runtime.set_costume_size("a.svg", 100.0, 100.0);
    runtime.flags.mouse_x = 0.0;
    runtime.flags.mouse_y = 0.0;
    assert!(runtime.is_touching("sprite1", "_mouse_"));
    assert!(runtime.is_touching("sprite1", "Sprite2"));
    runtime.flags.mouse_x = 200.0;
    assert!(!runtime.is_touching("sprite1", "_mouse_"));
    assert!(!runtime.is_touching("sprite1", "_edge_"));
    if let Some(sprite) = runtime.targets.iter_mut().find(|t| t.id == "sprite1") {
        sprite.set_xy(200.0, 0.0);
    }
    assert!(runtime.is_touching("sprite1", "_edge_"));
}

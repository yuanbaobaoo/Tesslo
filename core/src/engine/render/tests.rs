//! 渲染器测试：显示列表顺序、变换、命中测试与图章不入显示列表。

use super::*;
use crate::engine::model::project::Project;
use crate::engine::model::target::ROTATION_ALL_AROUND;
use crate::engine::scheduler::OnePassClock;

/// 两角色 + 舞台的测试工程。
const PROJECT: &str = r#"{
  "targets": [
    {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
     "currentCostume": 0, "volume": 100, "layerOrder": 0,
     "costumes": [{"name": "bg", "md5ext": "bg.svg", "rotationCenterX": 240,
                    "rotationCenterY": 180, "bitmapResolution": 1}]},
    {"isStage": false, "name": "Back", "id": "back",
     "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
     "currentCostume": 0, "volume": 100, "layerOrder": 1,
     "costumes": [{"name": "a", "md5ext": "a.svg", "rotationCenterX": 50,
                    "rotationCenterY": 50, "bitmapResolution": 1}],
     "blocks": {}},
    {"isStage": false, "name": "Front", "id": "front",
     "x": 100, "y": 0, "direction": 90, "size": 100, "visible": true,
     "currentCostume": 0, "volume": 100, "layerOrder": 2,
     "costumes": [{"name": "a", "md5ext": "a.svg", "rotationCenterX": 50,
                    "rotationCenterY": 50, "bitmapResolution": 1}],
     "blocks": {}}
  ]
}"#;

/// 构造皮肤表。
fn skins() -> SkinRegistry {
    let mut registry = SkinRegistry::default();
    registry.register(
        "bg.svg",
        SkinInfo {
            id: 2,
            width: 480.0,
            height: 360.0,
            rotation_x: 240.0,
            rotation_y: 180.0,
            resolution: 1.0,
        },
    );
    registry.register(
        "a.svg",
        SkinInfo {
            id: 1,
            width: 100.0,
            height: 100.0,
            rotation_x: 50.0,
            rotation_y: 50.0,
            resolution: 1.0,
        },
    );
    registry
}

/// 构造运行时。
fn runtime() -> Runtime {
    let project = Project::from_json_str(PROJECT).expect("项目应当可解析");
    let mut runtime = Runtime::new(project, true, Box::new(OnePassClock::default()));
    runtime.green_flag();
    runtime.tick();
    runtime
}

#[test]
fn ops_are_stage_first_then_exec_order() {
    let runtime = runtime();
    let ops = Renderer::build(&runtime, &skins());
    assert_eq!(ops.len(), 3);
    assert!(ops[0].is_stage);
    assert_eq!(ops[0].skin, 2);
    assert_eq!(ops[1].target_id, "back");
    assert_eq!(ops[2].target_id, "front");
}

#[test]
fn sprite_transform_follows_rotation_style() {
    let mut runtime = runtime();
    if let Some(front) = runtime
        .targets
        .iter_mut()
        .find(|target| target.id == "front")
    {
        front.direction = 0.0;
    }
    let ops = Renderer::build(&runtime, &skins());
    let front = ops.iter().find(|op| op.target_id == "front").expect("角色");
    assert!((front.angle + std::f64::consts::FRAC_PI_2).abs() < 1e-9);
    assert_eq!(front.scale_x, 1.0);

    if let Some(front) = runtime
        .targets
        .iter_mut()
        .find(|target| target.id == "front")
    {
        front.rotation_style = ROTATION_LEFT_RIGHT.to_string();
        front.direction = -90.0;
    }
    let ops = Renderer::build(&runtime, &skins());
    let front = ops.iter().find(|op| op.target_id == "front").expect("角色");
    assert_eq!(front.angle, 0.0);
    assert_eq!(front.scale_x, -1.0);
}

#[test]
fn ghost_and_brightness_reach_the_op() {
    let mut runtime = runtime();
    if let Some(front) = runtime
        .targets
        .iter_mut()
        .find(|target| target.id == "front")
    {
        front.effects.insert("ghost".to_string(), 25.0);
        front.effects.insert("brightness".to_string(), 40.0);
    }
    let ops = Renderer::build(&runtime, &skins());
    let front = ops.iter().find(|op| op.target_id == "front").expect("角色");
    assert!((front.alpha - 0.75).abs() < 1e-9);
    assert_eq!(front.brightness, 40.0);
}

#[test]
fn hidden_and_unregistered_are_skipped() {
    let mut runtime = runtime();
    if let Some(front) = runtime
        .targets
        .iter_mut()
        .find(|target| target.id == "front")
    {
        front.visible = false;
    }
    let ops = Renderer::build(&runtime, &skins());
    assert!(!ops.iter().any(|op| op.target_id == "front"));
    let empty = SkinRegistry::default();
    assert!(Renderer::build(&runtime, &empty).is_empty());
}

#[test]
fn hit_test_prefers_frontmost_sprite_and_falls_back_to_stage() {
    let runtime = runtime();
    let registry = skins();
    assert_eq!(
        Renderer::hit_test(&runtime, &registry, 100.0, 0.0),
        Some("front".to_string())
    );
    assert_eq!(
        Renderer::hit_test(&runtime, &registry, 0.0, 0.0),
        Some("back".to_string())
    );
    assert_eq!(
        Renderer::hit_test(&runtime, &registry, 400.0, 300.0),
        Some("stage".to_string())
    );
}

#[test]
fn stamps_never_appear_in_the_display_list() {
    // 帧 v12 起，图章走画笔命令段由宿主栅格化进画笔层；显示列表里
    // 不再有图章项（历史实现会把 `pen-stamp:` 前缀的合成项插在舞台
    // 与角色之间）。
    let mut runtime = runtime();
    runtime
        .flags
        .pen_commands
        .push(crate::engine::primitives::PenCommand {
            kind: crate::engine::primitives::PenCommandKind::Stamp,
            target_id: "front".to_string(),
            x1: 10.0,
            y1: 20.0,
            x2: 0.0,
            y2: 0.0,
            diameter: 0.0,
            color: [0.0; 4],
            costume_md5: "a.svg".to_string(),
            direction: 90.0,
            size: 50.0,
            rotation_style: ROTATION_ALL_AROUND.to_string(),
            ghost: 25.0,
            brightness: 40.0,
        });
    let ops = Renderer::build(&runtime, &skins());
    assert_eq!(ops.len(), 3, "舞台 + 两个角色，没有图章项");
    assert!(ops.iter().all(|op| !op.target_id.starts_with("pen-stamp:")));
    assert!(ops[0].is_stage);
    assert_eq!(ops[1].target_id, "back");
    assert_eq!(ops[2].target_id, "front");
}

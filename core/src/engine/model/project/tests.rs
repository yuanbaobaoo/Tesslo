//! 工程解析测试。

use super::*;

use crate::engine::model::blocks::Input;

const MINIMAL: &str = r#"{
      "targets": [
        {
          "isStage": true, "name": "Stage", "id": "stage",
          "variables": {"v1": ["计数", 0]},
          "lists": {}, "broadcasts": {"b1": "开始"}, "blocks": {},
          "currentCostume": 0, "volume": 100, "layerOrder": 0
        },
        {
          "isStage": false, "name": "Sprite1", "id": "sprite1",
          "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
          "currentCostume": 0, "volume": 100, "layerOrder": 1,
          "blocks": {
            "hat": {"opcode": "event_whenflagclicked", "next": "move",
                    "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
            "move": {"opcode": "motion_movesteps", "next": null, "parent": "hat",
                     "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
          }
        }
      ]
    }"#;

#[test]
fn parses_targets_variables_blocks() {
    let project = Project::from_json_str(MINIMAL).expect("应当解析成功");
    assert_eq!(project.targets.len(), 2);
    assert_eq!(
        project.broadcasts.get("b1").map(String::as_str),
        Some("开始")
    );
    let stage = project.target("stage").expect("舞台");
    // 舞台变量是全局变量：放在共享表里，通过 lookup 读取。
    assert_eq!(stage.lookup_variable("v1"), Some(Value::Num(0.0)));
    assert_eq!(
        stage
            .globals
            .borrow()
            .variables
            .get("v1")
            .map(|v| v.name.as_str()),
        Some("计数")
    );
    let sprite = project.target("sprite1").expect("角色");
    let block = sprite.blocks.get("move").expect("积木");
    assert_eq!(block.opcode, "motion_movesteps");
    assert_eq!(
        block.inputs.get("STEPS"),
        Some(&Input::Lit(Value::Num(10.0)))
    );
}

#[test]
fn rejects_project_without_stage() {
    let error = Project::from_json_str("{\"targets\": []}").expect_err("应当失败");
    assert!(matches!(error, LoadError::MissingStage));
}

#[test]
fn rejects_duplicate_target_ids() {
    let json = r#"{"targets": [
            {"isStage": true, "name": "Stage", "id": "same"},
            {"isStage": false, "name": "A", "id": "same"}
        ]}"#;
    let error = Project::from_json_str(json).expect_err("应当失败");
    assert!(matches!(error, LoadError::DuplicateTarget(id) if id == "same"));
}

#[test]
fn numeric_field_values_become_strings() {
    // 官方音符影子块把字段值序列化成数字（`"NOTE": [60]`）；
    // 数字 / 布尔也要按 `to_string_value` 读成 "60" / "true"，
    // 不能被 `as_str` 读成空串。
    let json = r#"{
      "targets": [
        {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
         "currentCostume": 0, "volume": 100, "layerOrder": 0},
        {"isStage": false, "name": "Sprite1", "id": "sprite1", "blocks": {
          "note": {"opcode": "note", "next": null, "inputs": {},
                   "fields": {"NOTE": [60], "FLAG": [true]}, "shadow": true}
        }}
      ]
    }"#;
    let project = Project::from_json_str(json).expect("应当解析成功");
    let target = project.target("sprite1").expect("角色");
    let block = target.blocks.get("note").expect("积木");
    assert_eq!(
        block.fields.get("NOTE").map(|field| field.value.as_str()),
        Some("60"),
        "数字字段值应转成字符串"
    );
    assert_eq!(
        block.fields.get("FLAG").map(|field| field.value.as_str()),
        Some("true")
    );
}

#[test]
fn stage_tempo_defaults_and_loads() {
    // 缺省 60；官方把 tempo 存在舞台目标上。
    let project = Project::from_json_str(MINIMAL).expect("应当解析成功");
    let stage = project.target("stage").expect("舞台");
    assert!((stage.tempo - crate::engine::music::DEFAULT_TEMPO).abs() < 1e-9);

    let json = r#"{
      "targets": [
        {"isStage": true, "name": "Stage", "id": "stage", "tempo": 90,
         "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0}
      ]
    }"#;
    let project = Project::from_json_str(json).expect("应当解析成功");
    let stage = project.target("stage").expect("舞台");
    assert!((stage.tempo - 90.0).abs() < 1e-9);
}

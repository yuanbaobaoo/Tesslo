//! runtime 测试共用的工程夹具。

pub(crate) const PROJECT: &str = r#"{
      "targets": [
        {
          "isStage": true, "name": "Stage", "id": "stage",
          "variables": {"v1": ["计数", 0]}, "lists": {},
          "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0
        },
        {
          "isStage": false, "name": "Sprite1", "id": "sprite1",
          "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
          "blocks": {
            "hat": {"opcode": "event_whenflagclicked", "next": "move",
                    "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
            "move": {"opcode": "motion_movesteps", "next": null, "parent": "hat",
                     "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
          }
        }
      ]
    }"#;

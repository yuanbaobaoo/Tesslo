//! 合并结果的结构校验（方案 §9.2「结果先结构校验再落盘」）。
//!
//! `validate_project` 与 `project_read` 的加载口径同一来源（JSON 可解析、无
//! 行首冲突标记由 store 层保证），这里只做合并可能破坏的积木集合结构检查：
//! `next` / `parent` / 输入引用的积木存在、顶层栈一致、C 形积木的子栈输入
//! 完整、无环，外加角色名唯一、恰好一个舞台。返回可直接展示的中文错误列表；
//! 列表非空时调用方必须拒绝落盘。

use std::collections::{BTreeMap, BTreeSet};

use serde_json::Value;

/// C 形积木的 opcode：子栈输入必须完整。
const C_BLOCK_OPCODES: [&str; 6] = [
    "control_forever",
    "control_repeat",
    "control_if",
    "control_if_else",
    "control_repeat_until",
    "control_wait_until",
];

/// 子栈输入名。
const SUBSTACK_INPUTS: [&str; 2] = ["SUBSTACK", "SUBSTACK2"];

/// 校验合并后的工程 JSON，返回可展示的错误列表（空 = 通过）。
///
/// @param value - 合并产出的 `project.json`。
/// @returns 错误列表；每条是中文短句，供 `E_MERGE_INVALID` 直接展示。
pub fn validate_project(value: &Value) -> Vec<String> {
    let mut errors = Vec::new();
    let Some(object) = value.as_object() else {
        errors.push("project.json 顶层不是对象".to_string());
        return errors;
    };
    let Some(targets) = object.get("targets").and_then(Value::as_array) else {
        errors.push("project.json 缺少 targets 数组".to_string());
        return errors;
    };
    if targets.is_empty() {
        errors.push("工程里没有任何角色或舞台".to_string());
        return errors;
    }
    let stage_count = targets
        .iter()
        .filter(|target| target.get("isStage").and_then(Value::as_bool) == Some(true))
        .count();
    if stage_count != 1 {
        errors.push(format!("工程必须恰好有一个舞台（当前 {stage_count} 个）"));
    }

    // 角色名必须非空且唯一（「两份都留」的改名在 apply_choices 里保证）。
    let mut names: BTreeSet<String> = BTreeSet::new();
    for (index, target) in targets.iter().enumerate() {
        let name = target
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim()
            .to_string();
        if name.is_empty() {
            errors.push(format!("第 {} 个角色缺少名字", index + 1));
            continue;
        }
        if !names.insert(name.clone()) {
            errors.push(format!("角色名重复：{name}"));
        }
        validate_target(&name, target, &mut errors);
    }
    errors
}

/// 校验单个角色的积木集合与注释引用。
///
/// 供 `validate_project` 与合并器复用：合并产物在角色级先过一遍，
/// 结构非法的角色直接判冲突，不产出结果。
pub(crate) fn validate_target(name: &str, target: &Value, errors: &mut Vec<String>) {
    let empty_map = serde_json::Map::new();
    let blocks = target
        .get("blocks")
        .and_then(Value::as_object)
        .unwrap_or(&empty_map);
    let comments = target
        .get("comments")
        .and_then(Value::as_object)
        .unwrap_or(&empty_map);

    // 引用完整性：next / parent / 输入引用的积木必须存在。
    let mut graph: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    let mut parents_of: BTreeMap<&str, Option<&str>> = BTreeMap::new();
    let mut referenced_by: BTreeMap<&str, &str> = BTreeMap::new();
    for (id, block) in blocks {
        let opcode = block
            .get("opcode")
            .and_then(Value::as_str)
            .unwrap_or_default();
        if opcode.is_empty() {
            errors.push(format!("角色「{name}」的积木 {id} 缺少 opcode"));
            continue;
        }
        let mut edges: Vec<&str> = Vec::new();
        let next = block.get("next").and_then(Value::as_str);
        if let Some(next_id) = next {
            if !blocks.contains_key(next_id) {
                errors.push(format!(
                    "角色「{name}」的积木 {id} 的下一个积木 {next_id} 不存在"
                ));
            } else {
                edges.push(next_id);
            }
        }
        let parent = block.get("parent").and_then(Value::as_str);
        parents_of.insert(id.as_str(), parent);
        if let Some(parent_id) = parent {
            if !blocks.contains_key(parent_id) {
                errors.push(format!(
                    "角色「{name}」的积木 {id} 的父积木 {parent_id} 不存在"
                ));
            } else {
                referenced_by.insert(id.as_str(), parent_id);
            }
        }
        let Some(inputs) = block.get("inputs").and_then(Value::as_object) else {
            graph.insert(id.as_str(), edges);
            continue;
        };
        for (input_name, input) in inputs {
            let Some(parts) = input.as_array() else {
                continue;
            };
            for slot in parts.iter().skip(1).take(2) {
                let Some(reference) = slot.as_str() else {
                    continue;
                };
                if !blocks.contains_key(reference) {
                    errors.push(format!(
                        "角色「{name}」的积木 {id} 的输入 {input_name} 引用了不存在的积木 {reference}"
                    ));
                    continue;
                }
                edges.push(reference);
            }
        }
        // C 形积木的子栈输入必须完整（子栈存在且引用已有积木在上方检查）。
        if C_BLOCK_OPCODES.contains(&opcode) {
            let mut missing: Vec<&str> = Vec::new();
            for substack in SUBSTACK_INPUTS {
                if !inputs.contains_key(substack) {
                    missing.push(substack);
                }
            }
            if !missing.is_empty() {
                errors.push(format!(
                    "角色「{name}」的积木 {id}（{opcode}）缺少子栈输入 {}",
                    missing.join(" / ")
                ));
            }
        }
        graph.insert(id.as_str(), edges);
    }

    // 连接一致性：父积木的 next 或某个输入必须引用到这个积木。
    for (id, parent_id) in &referenced_by {
        let Some(parent) = blocks.get(*parent_id) else {
            continue;
        };
        let next_match = parent.get("next").and_then(Value::as_str) == Some(*id);
        let input_match = parent
            .get("inputs")
            .and_then(Value::as_object)
            .map(|inputs| {
                inputs.values().any(|input| {
                    input
                        .as_array()
                        .map(|parts| {
                            parts
                                .iter()
                                .skip(1)
                                .take(2)
                                .filter_map(Value::as_str)
                                .any(|slot| slot == *id)
                        })
                        .unwrap_or(false)
                })
            })
            .unwrap_or(false);
        if !next_match && !input_match {
            errors.push(format!(
                "角色「{name}」的积木 {id} 与父积木 {parent_id} 的连接不一致"
            ));
        }
    }

    // 顶层栈一致：非影子积木要么挂在父积木下，要么是顶层（parent 缺失且没被引用）。
    for (id, block) in blocks {
        let is_shadow = block.get("shadow").and_then(Value::as_bool) == Some(true);
        let parent = parents_of.get(id.as_str()).copied().flatten();
        let top_level = block.get("topLevel").and_then(Value::as_bool) == Some(true);
        if top_level && parent.is_some() {
            errors.push(format!("角色「{name}」的积木 {id} 既是顶层又有父积木"));
        }
        if is_shadow || parent.is_some() {
            continue;
        }
        if !referenced_by.contains_key(id.as_str()) && !top_level {
            errors.push(format!(
                "角色「{name}」的积木 {id} 既不在任何脚本里，也不是顶层积木"
            ));
        }
    }

    // 无环：next + 输入引用构成的有向图里做染色 DFS。
    detect_cycles(name, &graph, errors);

    // 注释引用的积木必须存在（blockId 为 null 的画布注释跳过）。
    for (comment_id, comment) in comments {
        if let Some(block_id) = comment.get("blockId").and_then(Value::as_str)
            && !block_id.is_empty()
            && !blocks.contains_key(block_id)
        {
            errors.push(format!(
                "角色「{name}」的注释 {comment_id} 引用了不存在的积木 {block_id}"
            ));
        }
    }
}

/// 染色 DFS 检测有向图的环（白 / 灰 / 黑三色，栈内复访即环）。
fn detect_cycles(name: &str, graph: &BTreeMap<&str, Vec<&str>>, errors: &mut Vec<String>) {
    const WHITE: u8 = 0;
    const GRAY: u8 = 1;
    const BLACK: u8 = 2;
    let mut colors: BTreeMap<&str, u8> = graph.keys().map(|key| (*key, WHITE)).collect();
    for start in graph.keys() {
        if colors.get(start).copied().unwrap_or(BLACK) != WHITE {
            continue;
        }
        let mut stack: Vec<(&str, usize)> = vec![(start, 0)];
        colors.insert(start, GRAY);
        while let Some((node, edge_index)) = stack.pop() {
            let edges = graph.get(node).map(Vec::as_slice).unwrap_or(&[]);
            if edge_index < edges.len() {
                // 回到同一节点继续下一条边（保持灰色的祖先链）。
                stack.push((node, edge_index + 1));
                let next = edges[edge_index];
                let color = colors.get(next).copied().unwrap_or(BLACK);
                if color == GRAY {
                    errors.push(format!("角色「{name}」的积木引用形成了环"));
                    return;
                }
                if color == WHITE {
                    colors.insert(next, GRAY);
                    stack.push((next, 0));
                }
            } else {
                colors.insert(node, BLACK);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// 构造一个带单条脚本的最小工程。
    fn project_with_targets(targets: Value) -> Value {
        json!({"targets": targets, "monitors": [], "extensions": [], "meta": {}})
    }

    /// 事件头 + 一条运动积木的合法脚本（含 topLevel / next / parent）。
    fn valid_script() -> Value {
        json!([
            {
                "isStage": true,
                "name": "Stage",
                "variables": {},
                "lists": {},
                "broadcasts": {},
                "blocks": {},
                "comments": {},
                "costumes": [],
                "sounds": []
            },
            {
                "isStage": false,
                "name": "Cat",
                "variables": {},
                "lists": {},
                "broadcasts": {},
                "comments": {},
                "costumes": [],
                "sounds": [],
                "blocks": {
                    "a": {
                        "opcode": "event_whenflagclicked",
                        "next": "b",
                        "parent": null,
                        "inputs": {},
                        "topLevel": true,
                        "x": 0,
                        "y": 0
                    },
                    "b": {
                        "opcode": "motion_movesteps",
                        "next": null,
                        "parent": "a",
                        "inputs": {"STEPS": [1, [4, "10"]]}
                    }
                }
            }
        ])
    }

    #[test]
    fn accepts_valid_project() {
        let errors = validate_project(&project_with_targets(valid_script()));
        assert!(errors.is_empty(), "{errors:?}");
    }

    #[test]
    fn rejects_missing_or_duplicate_stage_and_names() {
        let no_stage = json!([{"isStage": false, "name": "A", "blocks": {}}]);
        let errors = validate_project(&project_with_targets(no_stage));
        assert!(errors.iter().any(|error| error.contains("舞台")));

        let two_stages = json!([
            {"isStage": true, "name": "S1", "blocks": {}},
            {"isStage": true, "name": "S2", "blocks": {}}
        ]);
        let errors = validate_project(&project_with_targets(two_stages));
        assert!(errors.iter().any(|error| error.contains("舞台")));

        let duplicates = json!([
            {"isStage": true, "name": "S", "blocks": {}},
            {"isStage": false, "name": "Cat", "blocks": {}},
            {"isStage": false, "name": "Cat", "blocks": {}}
        ]);
        let errors = validate_project(&project_with_targets(duplicates));
        assert!(errors.iter().any(|error| error.contains("角色名重复")));
    }

    #[test]
    fn rejects_dangling_next_and_parent() {
        let mut targets = valid_script();
        targets[1]["blocks"]["a"]["next"] = json!("missing");
        let errors = validate_project(&project_with_targets(targets));
        assert!(errors.iter().any(|error| error.contains("下一个积木")));

        let mut targets = valid_script();
        targets[1]["blocks"]["b"]["parent"] = json!("ghost");
        let errors = validate_project(&project_with_targets(targets));
        assert!(errors.iter().any(|error| error.contains("父积木")));
    }

    #[test]
    fn rejects_dangling_input_reference() {
        let mut targets = valid_script();
        targets[1]["blocks"]["b"]["inputs"]["STEPS"] = json!([3, "ghost", [4, "10"]]);
        let errors = validate_project(&project_with_targets(targets));
        assert!(
            errors
                .iter()
                .any(|error| error.contains("引用了不存在的积木"))
        );
    }

    #[test]
    fn rejects_incomplete_c_block_substack() {
        let mut targets = valid_script();
        targets[1]["blocks"]["c"] = json!({
            "opcode": "control_repeat",
            "next": null,
            "parent": "b",
            "inputs": {"TIMES": [1, [6, "10"]]}
        });
        let errors = validate_project(&project_with_targets(targets));
        assert!(errors.iter().any(|error| error.contains("缺少子栈输入")));
    }

    #[test]
    fn rejects_broken_parent_link() {
        // b 的 parent 指向 c，但 c 的 next/inputs 都没有引用 b。
        let mut targets = valid_script();
        targets[1]["blocks"]["c"] = json!({
            "opcode": "motion_movesteps",
            "next": null,
            "parent": null,
            "inputs": {}
        });
        targets[1]["blocks"]["b"]["parent"] = json!("c");
        let errors = validate_project(&project_with_targets(targets));
        assert!(errors.iter().any(|error| error.contains("连接不一致")));
    }

    #[test]
    fn rejects_orphan_block_without_parent_or_top_level() {
        let mut targets = valid_script();
        targets[1]["blocks"]["c"] = json!({
            "opcode": "motion_movesteps",
            "next": null,
            "parent": null,
            "inputs": {}
        });
        let errors = validate_project(&project_with_targets(targets));
        assert!(errors.iter().any(|error| error.contains("顶层积木")));
    }

    #[test]
    fn rejects_cycles() {
        let mut targets = valid_script();
        targets[1]["blocks"]["a"]["next"] = json!("b");
        targets[1]["blocks"]["b"]["next"] = json!("a");
        let errors = validate_project(&project_with_targets(targets));
        assert!(errors.iter().any(|error| error.contains("环")));

        // 输入引用也能成环：b 的输入指回 a。
        let mut targets = valid_script();
        targets[1]["blocks"]["b"]["inputs"]["STEPS"] = json!([3, "a", [4, "10"]]);
        let errors = validate_project(&project_with_targets(targets));
        assert!(errors.iter().any(|error| error.contains("环")));
    }

    #[test]
    fn rejects_missing_comment_target() {
        let mut targets = valid_script();
        targets[1]["comments"]["c1"] = json!({
            "blockId": "ghost",
            "x": 0,
            "y": 0,
            "text": "hello"
        });
        let errors = validate_project(&project_with_targets(targets));
        assert!(errors.iter().any(|error| error.contains("注释")));
    }

    #[test]
    fn rejects_non_object_top_level() {
        assert!(
            validate_project(&json!("nope"))
                .iter()
                .any(|error| error.contains("顶层"))
        );
        assert!(
            validate_project(&json!({"monitors": []}))
                .iter()
                .any(|error| error.contains("targets"))
        );
    }
}

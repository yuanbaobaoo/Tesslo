//! `project.json` 的积木级三方合并（方案 §9.2「积木级合并」，纯函数部分）。
//!
//! 输入是 Git 冲突的三个阶段文本解析出的 JSON（基线 / 我的 / 对方），输出按
//! 角色粒度的合并结果：自动合并成功（带说明）或需要孩子裁决的冲突。本模块
//! 不执行 git、不碰文件系统，便于表驱动单测；落盘前的结构校验在
//! `git_merge_validate`，执行层在 `git_ops`。
//!
//! 口径：
//! - 角色按名字配对（角色没有稳定 ID，这是取巧的取舍）；舞台固定与舞台配对，
//!   不看名字。
//! - 积木按 ID 三方合并；积木「改过」= 积木对象语义内容（opcode / inputs /
//!   fields / mutation / next / parent / topLevel / x / y / shadow / 关联注释）
//!   的深比较。
//! - 任何积木冲突 → 整个角色冲突（冲突粒度 = 角色）。
//! - 变量 / 列表按 ID 三方合并（并集：一边删、另一边没改 → 删；一边删、
//!   另一边改 → 冲突）；广播按 ID 并集；造型 / 声音按素材 md5ext 并集，
//!   保持我的顺序、追加对方新增。
//! - 角色其余属性逐字段三方合并；两边改成不同取我的并记说明。
//! - 「两份都留」把对方那份作为新角色追加，名字取不重名的后缀；舞台不能复制。

use std::collections::{BTreeMap, BTreeSet};

use serde::Serialize;
use serde_json::{Map, Value};

/// 角色对象里由合并器单独处理的键（不参与逐字段三方合并）。
pub(crate) const TARGET_MANAGED_KEYS: [&str; 7] = [
    "blocks",
    "comments",
    "variables",
    "lists",
    "broadcasts",
    "costumes",
    "sounds",
];

/// 「两份都留」追加副本时的名字后缀起点（与作品库导入的去重后缀一致）。
const DUPLICATE_NAME_START: usize = 2;

/// 角色合并的状态。
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum TargetMergeStatus {
    /// 自动合并成功，无需裁决。
    Merged,
    /// 需要孩子在合并对话框里裁决。
    Conflict,
}

/// 自动合并的说明（数量汇总；前端本地化成句子）。
#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeNote {
    /// 我这边新增的积木数。
    pub blocks_added_mine: u32,
    /// 对方新增的积木数。
    pub blocks_added_theirs: u32,
    /// 双方共同删除的积木数。
    pub blocks_removed: u32,
    /// 对方新增的造型 / 声音数。
    pub assets_added_theirs: u32,
    /// 对方新增的变量 / 列表 / 广播数。
    pub data_added_theirs: u32,
    /// 两边都改且不同、按口径保留我方取值的属性名。
    pub props_kept_ours: Vec<String>,
}

/// 单个角色的合并结果（自动合并或冲突三版本）。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TargetMerge {
    /// 角色名（裁决定位键；两边同名才配对；舞台用配对时的名字）。
    pub name: String,
    /// 是否舞台（舞台不能复制，「两份都留」不可用）。
    pub is_stage: bool,
    /// 合并状态。
    pub status: TargetMergeStatus,
    /// 自动合并后的角色对象（status = merged 时给出）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub merged: Option<Value>,
    /// 自动合并说明（status = merged 时给出）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<MergeNote>,
    /// 基线版本（status = conflict 时给出；一侧缺失为 null）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base: Option<Value>,
    /// 我的版本（status = conflict 时给出；缺失 = 我这边删了角色）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ours: Option<Value>,
    /// 对方版本（status = conflict 时给出；缺失 = 对方删了角色）。
    #[serde(skip_serializing_if = "Option::is_none")]
    pub theirs: Option<Value>,
}

/// 整个工程的三方合并结果。
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectMerge {
    /// 按我的工程里角色顺序排列（我的有而对方没有的也在列；对方独有追加在后）。
    pub targets: Vec<TargetMerge>,
    /// 是否存在待裁决冲突。
    pub has_conflicts: bool,
    /// 我的工程原样（最终工程的骨架来源；不进序列化）。
    #[serde(skip)]
    pub ours_project: Option<Value>,
}

/// 孩子对冲突角色的裁决。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TargetChoice {
    /// 保留我的（我这边删了角色时 = 维持删除）。
    KeepOurs,
    /// 用对方（对方删了角色时 = 维持删除）。
    KeepTheirs,
    /// 两份都留（把对方那份作为新角色追加；舞台不可用）。
    KeepBoth,
}

impl TargetChoice {
    /// 解析裁决文本（UI 传 `"ours"` / `"theirs"` / `"both"`）。
    ///
    /// @param raw - 裁决文本。
    /// @returns 裁决；未知文本返回错误。
    pub fn parse(raw: &str) -> Result<Self, &'static str> {
        match raw {
            "ours" => Ok(Self::KeepOurs),
            "theirs" => Ok(Self::KeepTheirs),
            "both" => Ok(Self::KeepBoth),
            _ => Err("裁决只能是 ours / theirs / both"),
        }
    }
}

/// 三方合并 `project.json`。
///
/// @param base - 共同祖先版本（缺失 = 双方各自新增）。
/// @param ours - 我的版本。
/// @param theirs - 对方版本。
/// @returns 按角色粒度的合并结果；`ours` / `theirs` 缺失或不是对象时返回错误。
pub fn merge_projects(
    base: Option<&Value>,
    ours: Option<&Value>,
    theirs: Option<&Value>,
) -> Result<ProjectMerge, String> {
    let ours = require_project(ours, "我的")?;
    let theirs = require_project(theirs, "对方")?;
    let base = match base {
        Some(value) if value.is_object() => Some(value),
        _ => None,
    };
    let ours_stage = stage_of(ours);
    let theirs_stage = stage_of(theirs);
    let ours_targets = as_targets(ours);
    let theirs_targets = as_targets(theirs);
    let base_targets: &[Value] = base.map(as_targets).unwrap_or(&[]);

    let mut targets = Vec::new();
    // 舞台固定与舞台配对：三边按 isStage 识别，名字不参与配对。
    if let Some(entry) = pair_entry(base_targets, ours_stage, theirs_stage) {
        targets.push(entry);
    }

    // 角色按名字配对；顺序：我的在前，对方独有追加在后。
    let mut seen = BTreeSet::new();
    if let Some(stage) = ours_stage {
        seen.insert(stage_name(stage));
    }
    for ours_sprite in sprites(ours_targets) {
        let name = sprite_name(ours_sprite);
        let theirs_sprite = sprites(theirs_targets)
            .into_iter()
            .find(|candidate| sprite_name(candidate) == name);
        let base_sprite = base_targets
            .iter()
            .find(|candidate| sprite_name(candidate) == name);
        seen.insert(name.clone());
        if let Some(entry) = merge_pair(&name, base_sprite, Some(ours_sprite), theirs_sprite) {
            targets.push(entry);
        }
    }
    for theirs_sprite in sprites(theirs_targets) {
        let name = sprite_name(theirs_sprite);
        if seen.contains(name.as_str()) {
            continue;
        }
        let base_sprite = base_targets
            .iter()
            .find(|candidate| sprite_name(candidate) == name);
        if let Some(entry) = merge_pair(&name, base_sprite, None, Some(theirs_sprite)) {
            targets.push(entry);
        }
    }

    let has_conflicts = targets
        .iter()
        .any(|target| target.status == TargetMergeStatus::Conflict);
    Ok(ProjectMerge {
        targets,
        has_conflicts,
        ours_project: Some(ours.clone()),
    })
}

/// 按孩子的裁决产出最终工程。
///
/// @param merge - 三方合并结果。
/// @param choices - 角色名 → 裁决；每个冲突角色都必须有裁决。
/// @returns 最终 `project.json`（以我的版本为骨架）；裁决缺失或非法时返回错误文本。
pub fn apply_choices(
    merge: &ProjectMerge,
    choices: &BTreeMap<String, TargetChoice>,
) -> Result<Value, String> {
    // 骨架取我的工程原样（角色表在下面整体重建）。
    let mut output = merge
        .ours_project
        .clone()
        .ok_or_else(|| "没有可用的工程版本".to_string())?;
    let mut names: Vec<String> = merge
        .targets
        .iter()
        .filter_map(|target| {
            target
                .ours
                .as_ref()
                .or(target.theirs.as_ref())
                .map(|value| target_name(value, &target.name))
        })
        .collect();

    let mut assembled: Vec<Value> = Vec::new();
    for target in &merge.targets {
        match target.status {
            TargetMergeStatus::Merged => {
                if let Some(merged) = &target.merged {
                    assembled.push(merged.clone());
                }
            }
            TargetMergeStatus::Conflict => {
                let choice = choices
                    .get(&target.name)
                    .copied()
                    .ok_or_else(|| format!("还有未裁决的冲突：{}", target.name))?;
                append_resolved(target, choice, &mut assembled, &mut names)?;
            }
        }
    }
    if let Some(object) = output.as_object_mut() {
        object.insert("targets".to_string(), Value::Array(assembled));
    }
    Ok(output)
}

/// 裁决一个冲突角色并放进结果列表。
fn append_resolved(
    target: &TargetMerge,
    choice: TargetChoice,
    assembled: &mut Vec<Value>,
    names: &mut Vec<String>,
) -> Result<(), String> {
    match choice {
        TargetChoice::KeepOurs => {
            if let Some(ours) = &target.ours {
                assembled.push(ours.clone());
            }
            // 我的版本缺失 = 我这边删了角色：维持删除，不追加。
        }
        TargetChoice::KeepTheirs => {
            if let Some(theirs) = &target.theirs {
                assembled.push(theirs.clone());
            }
        }
        TargetChoice::KeepBoth => {
            // 舞台不能复制；我这边删了角色时「两份都留」无从谈起。
            if target.is_stage {
                return Err(format!("舞台「{}」不能两份都留", target.name));
            }
            let ours = target
                .ours
                .as_ref()
                .ok_or_else(|| format!("角色「{}」我的版本已删除，不能两份都留", target.name))?;
            let theirs = target
                .theirs
                .as_ref()
                .ok_or_else(|| format!("角色「{}」对方版本已删除，不能两份都留", target.name))?;
            assembled.push(ours.clone());
            let mut copy = theirs.clone();
            let unique = unique_name(&target.name, names);
            if let Some(object) = copy.as_object_mut() {
                object.insert("name".to_string(), Value::String(unique.clone()));
            }
            names.push(unique);
            assembled.push(copy);
        }
    }
    Ok(())
}

/// 生成不重名的副本名：`名字 (2)`、`名字 (3)`……
fn unique_name(base: &str, used: &[String]) -> String {
    let mut suffix = DUPLICATE_NAME_START;
    loop {
        let candidate = format!("{base} ({suffix})");
        if !used.contains(&candidate) {
            return candidate;
        }
        suffix += 1;
    }
}

/// 合并一对配对好的角色（任一侧可为 None = 该边没有这个角色）。
///
/// 双方一致删除（基线有、两边都没有 / 基线没改的一边删了）返回 `None`：
/// 不产生合并条目，最终工程里也没有这个角色。
fn merge_pair(
    name: &str,
    base: Option<&Value>,
    ours: Option<&Value>,
    theirs: Option<&Value>,
) -> Option<TargetMerge> {
    let is_stage = ours
        .map(is_stage_target)
        .or_else(|| theirs.map(is_stage_target))
        .unwrap_or(false);
    let conflict = |ours: Option<&Value>, theirs: Option<&Value>| {
        Some(TargetMerge {
            name: name.to_string(),
            is_stage,
            status: TargetMergeStatus::Conflict,
            merged: None,
            note: None,
            base: base.cloned(),
            ours: ours.cloned(),
            theirs: theirs.cloned(),
        })
    };
    // 采用整边结果前先做结构校验：不合法（悬空 next / 环等）一律判角色冲突，
    // 不产出会让结构校验在落盘时失败的结果。
    let finish =
        |value: &Value, ours: Option<&Value>, theirs: Option<&Value>| -> Option<TargetMerge> {
            let mut errors = Vec::new();
            crate::host::git_merge_validate::validate_target(name, value, &mut errors);
            if errors.is_empty() {
                Some(merged_target(name, is_stage, value, MergeNote::default()))
            } else {
                conflict(ours, theirs)
            }
        };
    match (ours, theirs) {
        // 对方删了角色：我没改 = 一致删除（不产生条目）；我改过 = 冲突。
        (Some(ours), None) => match base {
            Some(base) if deep_equal(base, ours) => None,
            Some(_) => conflict(Some(ours), None),
            None => finish(ours, Some(ours), None),
        },
        // 我删了角色：对方没改 = 一致删除；对方改过 = 冲突；对方独有 = 保留。
        (None, Some(theirs)) => match base {
            Some(base) if deep_equal(base, theirs) => None,
            Some(_) => conflict(None, Some(theirs)),
            None => finish(theirs, None, Some(theirs)),
        },
        (Some(ours), Some(theirs)) => {
            if deep_equal(ours, theirs) {
                return finish(ours, Some(ours), Some(theirs));
            }
            match base {
                None => conflict(Some(ours), Some(theirs)),
                Some(base) if deep_equal(base, ours) => finish(theirs, Some(ours), Some(theirs)),
                Some(base) if deep_equal(base, theirs) => finish(ours, Some(ours), Some(theirs)),
                Some(base) => Some(merge_target_objects(name, is_stage, base, ours, theirs)),
            }
        }
        (None, None) => None,
    }
}

/// 三个版本都在时的角色级三方合并（积木按 ID、数据按 ID、素材并集、属性逐字段）。
fn merge_target_objects(
    name: &str,
    is_stage: bool,
    base: &Value,
    ours: &Value,
    theirs: &Value,
) -> TargetMerge {
    let conflict = || TargetMerge {
        name: name.to_string(),
        is_stage,
        status: TargetMergeStatus::Conflict,
        merged: None,
        note: None,
        base: Some(base.clone()),
        ours: Some(ours.clone()),
        theirs: Some(theirs.clone()),
    };
    let (Some(base_object), Some(ours_object), Some(theirs_object)) =
        (base.as_object(), ours.as_object(), theirs.as_object())
    else {
        return conflict();
    };

    // 积木：按 ID 三方合并；任何积木冲突 → 整个角色冲突。
    let comments_base = comments_by_block(base_object);
    let comments_ours = comments_by_block(ours_object);
    let comments_theirs = comments_by_block(theirs_object);
    let blocks = merge_blocks(
        object_of(base_object, "blocks"),
        object_of(ours_object, "blocks"),
        object_of(theirs_object, "blocks"),
        &comments_base,
        &comments_ours,
        &comments_theirs,
    );
    let Some(blocks) = blocks else {
        return conflict();
    };

    // 注释 / 变量 / 列表：按 ID 三方合并（字典口径）；广播并集。
    let mut merged = ours.clone();
    let Some(merged_object) = merged.as_object_mut() else {
        return conflict();
    };
    let mut note = MergeNote::default();
    for key in ["comments", "variables", "lists"] {
        let merged_dict = match merge_dict(
            object_of(base_object, key),
            object_of(ours_object, key),
            object_of(theirs_object, key),
        ) {
            Some(dict) => dict,
            None => return conflict(),
        };
        merged_object.insert(key.to_string(), Value::Object(merged_dict));
    }
    merged_object.insert(
        "broadcasts".to_string(),
        Value::Object(union_dicts(
            object_of(base_object, "broadcasts"),
            object_of(ours_object, "broadcasts"),
            object_of(theirs_object, "broadcasts"),
        )),
    );

    // 造型 / 声音：按素材 md5ext（缺省退回名字）并集，保持我的顺序、追加对方新增。
    let mut assets_added_theirs = 0u32;
    for key in ["costumes", "sounds"] {
        let union = union_assets(
            array_of(base_object, key),
            array_of(ours_object, key),
            array_of(theirs_object, key),
            &mut assets_added_theirs,
        );
        merged_object.insert(key.to_string(), Value::Array(union));
    }
    note.assets_added_theirs = assets_added_theirs;

    // 数据新增计数（变量 / 列表 / 广播里对方独有的键）。
    note.data_added_theirs = union_key_count(
        object_of(ours_object, "variables"),
        object_of(ours_object, "lists"),
        object_of(ours_object, "broadcasts"),
        object_of(theirs_object, "variables"),
        object_of(theirs_object, "lists"),
        object_of(theirs_object, "broadcasts"),
    );

    // 积木增删计数。
    let (blocks_base, blocks_ours, blocks_theirs) = (
        object_of(base_object, "blocks"),
        object_of(ours_object, "blocks"),
        object_of(theirs_object, "blocks"),
    );
    note.blocks_added_mine = keys_added(blocks_ours, blocks_base);
    note.blocks_added_theirs = keys_added(blocks_theirs, blocks_base);
    note.blocks_removed = keys_removed_by_both(blocks_base, blocks_ours, blocks_theirs);

    // 其余属性逐字段三方：一边改取之；两边改成不同取我的并记说明。
    let mut props_kept_ours = Vec::new();
    let mut seen_keys: BTreeSet<&String> = BTreeSet::new();
    for object in [base_object, ours_object, theirs_object] {
        for key in object.keys() {
            seen_keys.insert(key);
        }
    }
    for key in seen_keys {
        if TARGET_MANAGED_KEYS.contains(&key.as_str())
            || key.as_str() == "name"
            || key.as_str() == "isStage"
        {
            continue;
        }
        let base_value = base_object.get(key);
        let ours_value = ours_object.get(key);
        let theirs_value = theirs_object.get(key);
        let resolved = resolve_value(base_value, ours_value, theirs_value);
        match resolved.kind {
            ResolvedKind::Ours => {}
            ResolvedKind::Theirs => match resolved.value {
                Some(value) => {
                    merged_object.insert(key.clone(), value);
                }
                // 对方删掉的属性跟着删。
                None => {
                    merged_object.remove(key);
                }
            },
            ResolvedKind::BothChanged => {
                props_kept_ours.push(key.clone());
            }
        }
    }
    note.props_kept_ours = props_kept_ours;

    merged_object.insert("blocks".to_string(), Value::Object(blocks));
    // 结构校验前置：合并后的积木集合不合法（悬空 next / 子栈缺失 / 环等）
    // 直接判角色冲突，不产出结果（先结构校验再落盘的第一道闸）。
    let mut structural_errors = Vec::new();
    crate::host::git_merge_validate::validate_target(name, &merged, &mut structural_errors);
    if !structural_errors.is_empty() {
        return conflict();
    }
    merged_target(name, is_stage, &merged, note)
}

/// 自动合并成功的角色。
fn merged_target(name: &str, is_stage: bool, merged: &Value, note: MergeNote) -> TargetMerge {
    TargetMerge {
        name: name.to_string(),
        is_stage,
        status: TargetMergeStatus::Merged,
        merged: Some(merged.clone()),
        note: Some(note),
        base: None,
        ours: None,
        theirs: None,
    }
}

/// 积木三方合并：任何积木冲突返回 None（整个角色判冲突）。
fn merge_blocks(
    base: Option<&Map<String, Value>>,
    ours: Option<&Map<String, Value>>,
    theirs: Option<&Map<String, Value>>,
    comments_base: &BTreeMap<String, Value>,
    comments_ours: &BTreeMap<String, Value>,
    comments_theirs: &BTreeMap<String, Value>,
) -> Option<Map<String, Value>> {
    let base = base?;
    let ours = ours?;
    let theirs = theirs?;
    let mut merged = Map::new();
    let mut keys = BTreeSet::new();
    for object in [base, ours, theirs] {
        for key in object.keys() {
            keys.insert(key.clone());
        }
    }
    for key in &keys {
        let base_value = semantic_block(base.get(key), comments_base, key);
        let ours_value = semantic_block(ours.get(key), comments_ours, key);
        let theirs_value = semantic_block(theirs.get(key), comments_theirs, key);
        let resolved = resolve_value(
            base_value.as_ref(),
            ours_value.as_ref(),
            theirs_value.as_ref(),
        );
        match resolved.kind {
            ResolvedKind::Ours => {
                if let Some(value) = ours.get(key) {
                    merged.insert(key.clone(), value.clone());
                }
            }
            ResolvedKind::Theirs => {
                if let Some(value) = theirs.get(key) {
                    merged.insert(key.clone(), value.clone());
                }
            }
            // 两边改成不一样：积木冲突升级为角色冲突。
            ResolvedKind::BothChanged => return None,
        }
    }
    Some(merged)
}

/// 字典三方合并（变量 / 列表 / 注释）：删除 / 修改按同一套深比较；冲突返回 None。
fn merge_dict(
    base: Option<&Map<String, Value>>,
    ours: Option<&Map<String, Value>>,
    theirs: Option<&Map<String, Value>>,
) -> Option<Map<String, Value>> {
    let empty = Map::new();
    let base = base.unwrap_or(&empty);
    let ours = ours.unwrap_or(&empty);
    let theirs = theirs.unwrap_or(&empty);
    let mut merged = Map::new();
    let mut keys = BTreeSet::new();
    for object in [base, ours, theirs] {
        for key in object.keys() {
            keys.insert(key.clone());
        }
    }
    for key in &keys {
        let resolved = resolve_value(base.get(key), ours.get(key), theirs.get(key));
        match resolved.kind {
            ResolvedKind::Ours => {
                if let Some(value) = ours.get(key) {
                    merged.insert(key.clone(), value.clone());
                }
            }
            ResolvedKind::Theirs => {
                if let Some(value) = theirs.get(key) {
                    merged.insert(key.clone(), value.clone());
                }
            }
            ResolvedKind::BothChanged => return None,
        }
    }
    Some(merged)
}

/// 广播并集：我的键值全保留，对方独有的键值追加。
fn union_dicts(
    base: Option<&Map<String, Value>>,
    ours: Option<&Map<String, Value>>,
    theirs: Option<&Map<String, Value>>,
) -> Map<String, Value> {
    let empty = Map::new();
    let ours = ours.unwrap_or(&empty);
    let mut merged = ours.clone();
    let theirs = theirs.unwrap_or(&empty);
    for (key, value) in theirs {
        if !merged.contains_key(key) {
            merged.insert(key.clone(), value.clone());
        }
    }
    let _ = base;
    merged
}

/// 造型 / 声音并集：键 = md5ext（缺省退回名字）；我的顺序在前，对方新增追加。
fn union_assets(
    base: Option<&Vec<Value>>,
    ours: Option<&Vec<Value>>,
    theirs: Option<&Vec<Value>>,
    added_theirs: &mut u32,
) -> Vec<Value> {
    let empty: Vec<Value> = Vec::new();
    let ours = ours.unwrap_or(&empty);
    let theirs = theirs.unwrap_or(&empty);
    let mut merged = ours.to_vec();
    let known: BTreeSet<String> = ours
        .iter()
        .chain(base.unwrap_or(&empty).iter())
        .map(asset_key)
        .collect();
    for entry in theirs {
        let key = asset_key(entry);
        if !known.contains(&key) {
            merged.push(entry.clone());
            *added_theirs += 1;
        }
    }
    merged
}

/// 素材去重键：md5ext 优先，缺省退回名字，再退回 assetId。
fn asset_key(entry: &Value) -> String {
    for key in ["md5ext", "name", "assetId"] {
        if let Some(text) = entry.get(key).and_then(Value::as_str) {
            return text.to_string();
        }
    }
    String::new()
}

/// 统计 theirs 相对 ours 新增的数据键数（变量 + 列表 + 广播）。
#[allow(clippy::too_many_arguments)]
fn union_key_count(
    ours_variables: Option<&Map<String, Value>>,
    ours_lists: Option<&Map<String, Value>>,
    ours_broadcasts: Option<&Map<String, Value>>,
    theirs_variables: Option<&Map<String, Value>>,
    theirs_lists: Option<&Map<String, Value>>,
    theirs_broadcasts: Option<&Map<String, Value>>,
) -> u32 {
    let empty = Map::new();
    let ours_keys: BTreeSet<&String> = [
        ours_variables.unwrap_or(&empty),
        ours_lists.unwrap_or(&empty),
        ours_broadcasts.unwrap_or(&empty),
    ]
    .into_iter()
    .flat_map(Map::keys)
    .collect();
    [
        theirs_variables.unwrap_or(&empty),
        theirs_lists.unwrap_or(&empty),
        theirs_broadcasts.unwrap_or(&empty),
    ]
    .into_iter()
    .flat_map(Map::keys)
    .filter(|key| !ours_keys.contains(*key))
    .count() as u32
}

/// 我这边相对基线新增的键数。
fn keys_added(mine: Option<&Map<String, Value>>, base: Option<&Map<String, Value>>) -> u32 {
    let empty = Map::new();
    let base = base.unwrap_or(&empty);
    mine.unwrap_or(&empty)
        .keys()
        .filter(|key| !base.contains_key(*key))
        .count() as u32
}

/// 基线有、两边都没有（双方共同删除）的键数。
fn keys_removed_by_both(
    base: Option<&Map<String, Value>>,
    ours: Option<&Map<String, Value>>,
    theirs: Option<&Map<String, Value>>,
) -> u32 {
    let empty = Map::new();
    let base = base.unwrap_or(&empty);
    let ours = ours.unwrap_or(&empty);
    let theirs = theirs.unwrap_or(&empty);
    base.keys()
        .filter(|key| !ours.contains_key(*key) && !theirs.contains_key(*key))
        .count() as u32
}

/// 单键三方合并的裁决结果。
struct ResolvedValue {
    /// 裁决：保留我的 / 用对方 / 两边都改（冲突或取我的）。
    kind: ResolvedKind,
    /// 采用的值（删除时为 None）。
    value: Option<Value>,
}

/// 单键裁决的类型。
enum ResolvedKind {
    /// 一边没改取另一边；或两边改成一样。
    Ours,
    /// 采用对方的值（删除时为 None）。
    Theirs,
    /// 两边都改且不同：字典里是冲突；属性里按口径取我的。
    BothChanged,
}

/// 三方深比较一个键：返回保留我的 / 用对方 / 两边都改。
fn resolve_value(
    base: Option<&Value>,
    ours: Option<&Value>,
    theirs: Option<&Value>,
) -> ResolvedValue {
    let mine_changed = !deep_equal_opt(base, ours);
    let theirs_changed = !deep_equal_opt(base, theirs);
    if deep_equal_opt(ours, theirs) {
        // 两边一致（都改的一样 / 都没改 / 都删了）：取之。
        return ResolvedValue {
            kind: ResolvedKind::Ours,
            value: ours.cloned(),
        };
    }
    if !mine_changed {
        return ResolvedValue {
            kind: ResolvedKind::Theirs,
            value: theirs.cloned(),
        };
    }
    if !theirs_changed {
        return ResolvedValue {
            kind: ResolvedKind::Ours,
            value: ours.cloned(),
        };
    }
    ResolvedValue {
        kind: ResolvedKind::BothChanged,
        value: ours.cloned(),
    }
}

/// 语义相等（None 参与比较）。
fn deep_equal_opt(left: Option<&Value>, right: Option<&Value>) -> bool {
    match (left, right) {
        (None, None) => true,
        (Some(left), Some(right)) => deep_equal(left, right),
        _ => false,
    }
}

/// 深比较两个 JSON 值（serde_json 的 Value 实现了 PartialEq，递归语义等价）。
fn deep_equal(left: &Value, right: &Value) -> bool {
    left == right
}

/// 取积木对象并挂上关联注释，构成「语义内容」用于深比较。
fn semantic_block(
    block: Option<&Value>,
    comments: &BTreeMap<String, Value>,
    key: &str,
) -> Option<Value> {
    let block = block?;
    let mut combined = Map::new();
    combined.insert("block".to_string(), block.clone());
    if let Some(comment) = comments.get(key) {
        combined.insert("comment".to_string(), comment.clone());
    }
    Some(Value::Object(combined))
}

/// 建立积木 ID → 关联注释的映射（注释 blockId 指向的积木）。
fn comments_by_block(target: &Map<String, Value>) -> BTreeMap<String, Value> {
    let mut map = BTreeMap::new();
    if let Some(comments) = target.get("comments").and_then(Value::as_object) {
        for comment in comments.values() {
            if let Some(block_id) = comment.get("blockId").and_then(Value::as_str) {
                map.insert(block_id.to_string(), comment.clone());
            }
        }
    }
    map
}

/// 校验并取出工程对象。
fn require_project<'a>(value: Option<&'a Value>, side: &str) -> Result<&'a Value, String> {
    match value {
        Some(value) if value.is_object() => Ok(value),
        Some(_) => Err(format!("{side}版本不是对象")),
        None => Err(format!("缺少{side}版本")),
    }
}

/// 工程的 targets 数组（缺失按空处理）。
fn as_targets(project: &Value) -> &[Value] {
    project
        .get("targets")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
        .unwrap_or(&[])
}

/// 工程里的舞台（第一个 isStage = true 的 target）。
fn stage_of(project: &Value) -> Option<&Value> {
    as_targets(project)
        .iter()
        .find(|target| is_stage_target(target))
}

/// 角色列表（isStage 非 true 的 target）。
fn sprites(targets: &[Value]) -> Vec<&Value> {
    targets
        .iter()
        .filter(|target| !is_stage_target(target))
        .collect()
}

/// target 是否舞台。
fn is_stage_target(target: &Value) -> bool {
    target.get("isStage").and_then(Value::as_bool) == Some(true)
}

/// 舞台配对键：取展示名（缺失时用占位，保证 Option 配对稳定）。
fn stage_name(target: &Value) -> String {
    target_name(target, "Stage")
}

/// target 的展示名（缺失时退回占位名）。
fn target_name(target: &Value, fallback: &str) -> String {
    target
        .get("name")
        .and_then(Value::as_str)
        .map(str::to_string)
        .unwrap_or_else(|| fallback.to_string())
}

/// 角色的名字（缺失时占位，保证配对稳定）。
fn sprite_name(target: &Value) -> String {
    target_name(target, "")
}

/// 舞台的三方配对条目（两边都缺失 = 不产生条目）。
fn pair_entry(
    base_targets: &[Value],
    ours: Option<&Value>,
    theirs: Option<&Value>,
) -> Option<TargetMerge> {
    if ours.is_none() && theirs.is_none() {
        return None;
    }
    let name = ours
        .map(target_name_with_default)
        .or_else(|| theirs.map(target_name_with_default))?;
    let base_stage = base_targets
        .iter()
        .find(|candidate| is_stage_target(candidate));
    merge_pair(&name, base_stage, ours, theirs)
}

/// target 的名字（舞台缺名时回退 Stage）。
fn target_name_with_default(target: &Value) -> String {
    target_name(target, "Stage")
}

/// 读 target 里的对象字段（缺失或类型不符按空对象）。
fn object_of<'a>(target: &'a Map<String, Value>, key: &str) -> Option<&'a Map<String, Value>> {
    target.get(key).and_then(Value::as_object)
}

/// 读 target 里的数组字段（缺失或类型不符按空数组）。
fn array_of<'a>(target: &'a Map<String, Value>, key: &str) -> Option<&'a Vec<Value>> {
    target.get(key).and_then(Value::as_array)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// 最小舞台。
    fn stage(name: &str) -> Value {
        json!({
            "isStage": true,
            "name": name,
            "variables": {},
            "lists": {},
            "broadcasts": {},
            "blocks": {},
            "comments": {},
            "costumes": [],
            "sounds": []
        })
    }

    /// 最小角色。
    fn sprite(name: &str) -> Value {
        json!({
            "isStage": false,
            "name": name,
            "variables": {},
            "lists": {},
            "broadcasts": {},
            "blocks": {},
            "comments": {},
            "costumes": [],
            "sounds": [],
            "x": 0,
            "y": 0,
            "size": 100,
            "direction": 90
        })
    }

    /// 组装工程。
    fn project(targets: Vec<Value>) -> Value {
        json!({"targets": targets, "monitors": [], "extensions": [], "meta": {}})
    }

    /// 在角色的积木表里放一块积木（parent / next 由调用方补）。
    fn with_block(target: &mut Value, id: &str, block: Value) {
        target["blocks"][id] = block;
    }

    /// 事件头积木（顶层）。
    fn hat_block(next: Option<&str>) -> Value {
        json!({
            "opcode": "event_whenflagclicked",
            "next": next,
            "parent": null,
            "inputs": {},
            "fields": {},
            "topLevel": true,
            "x": 10,
            "y": 20
        })
    }

    /// 运动积木（可挂在链上）。
    fn step_block(parent: &str, next: Option<&str>, steps: i64) -> Value {
        json!({
            "opcode": "motion_movesteps",
            "next": next,
            "parent": parent,
            "inputs": {"STEPS": [1, [4, steps.to_string()]]},
            "fields": {}
        })
    }

    /// 从合并结果里取角色的合并状态。
    fn status_of(merge: &ProjectMerge, name: &str) -> TargetMergeStatus {
        merge
            .targets
            .iter()
            .find(|target| target.name == name)
            .unwrap_or_else(|| panic!("缺少角色 {name}"))
            .status
    }

    /// 从合并结果里取自动合并的角色对象。
    fn merged_of<'a>(merge: &'a ProjectMerge, name: &str) -> &'a Value {
        merge
            .targets
            .iter()
            .find(|target| target.name == name)
            .unwrap_or_else(|| panic!("缺少角色 {name}"))
            .merged
            .as_ref()
            .expect("应为自动合并")
    }

    /// 取最终工程里某个角色的 blocks。
    fn final_blocks(final_project: &Value, name: &str) -> Map<String, Value> {
        final_project["targets"]
            .as_array()
            .expect("targets")
            .iter()
            .find(|target| target.get("name").and_then(Value::as_str) == Some(name))
            .expect("目标角色")["blocks"]
            .as_object()
            .expect("blocks")
            .clone()
    }

    #[test]
    fn block_added_on_both_sides_identical_merges() {
        // 增/增（同内容）：合并出一份。
        let mut ours = sprite("Cat");
        with_block(&mut ours, "a", hat_block(None));
        let mut theirs = sprite("Cat");
        with_block(&mut theirs, "a", hat_block(None));
        let merge = merge_projects(
            None,
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        assert!(merged_of(&merge, "Cat")["blocks"].get("a").is_some());
    }

    #[test]
    fn block_added_on_both_sides_differently_conflicts() {
        // 增/增（内容不同）：整个角色冲突。
        let mut ours = sprite("Cat");
        with_block(&mut ours, "a", hat_block(None));
        let mut theirs = sprite("Cat");
        with_block(&mut theirs, "a", step_block("a", None, 10));
        let merge = merge_projects(
            None,
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Conflict);
    }

    #[test]
    fn block_changed_on_one_side_only_takes_the_change() {
        // 改/未改：取改的一边（步数 10 → 20）。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(Some("b")));
        with_block(&mut base, "b", step_block("a", None, 10));
        let ours = base.clone();
        let mut theirs = base.clone();
        theirs["blocks"]["b"]["inputs"]["STEPS"] = json!([1, [4, "20"]]);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        assert_eq!(
            merged_of(&merge, "Cat")["blocks"]["b"]["inputs"]["STEPS"][1][1],
            json!("20")
        );
    }

    #[test]
    fn block_changed_identically_on_both_sides_merges() {
        // 同改：取共同的新值。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(None));
        let mut ours = base.clone();
        ours["blocks"]["a"]["x"] = json!(100);
        let theirs = ours.clone();
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        assert_eq!(merged_of(&merge, "Cat")["blocks"]["a"]["x"], json!(100));
    }

    #[test]
    fn block_changed_differently_on_both_sides_conflicts() {
        // 异改：角色冲突，三版本都带出来。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(None));
        let mut ours = base.clone();
        ours["blocks"]["a"]["x"] = json!(100);
        let mut theirs = base.clone();
        theirs["blocks"]["a"]["x"] = json!(200);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Conflict);
        let entry = &merge.targets[1];
        assert_eq!(
            entry.base.as_ref().expect("base")["blocks"]["a"]["x"],
            json!(10)
        );
        assert_eq!(
            entry.ours.as_ref().expect("ours")["blocks"]["a"]["x"],
            json!(100)
        );
        assert_eq!(
            entry.theirs.as_ref().expect("theirs")["blocks"]["a"]["x"],
            json!(200)
        );
    }

    #[test]
    fn block_deleted_on_one_side_untouched_on_other_drops() {
        // 删/未改：积木丢弃，其余保留。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(Some("b")));
        with_block(&mut base, "b", step_block("a", None, 10));
        let mut ours = base.clone();
        // 我的这边删掉 b：a 的 next 断开（顶层独立）。
        ours["blocks"].as_object_mut().expect("blocks").remove("b");
        ours["blocks"]["a"]["next"] = Value::Null;
        let theirs = base.clone();
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        assert!(merged_of(&merge, "Cat")["blocks"].get("b").is_none());
    }

    #[test]
    fn block_deleted_on_one_side_modified_on_other_conflicts() {
        // 删/改：角色冲突。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(Some("b")));
        with_block(&mut base, "b", step_block("a", None, 10));
        let mut ours = base.clone();
        ours["blocks"].as_object_mut().expect("blocks").remove("b");
        ours["blocks"]["a"]["next"] = Value::Null;
        let mut theirs = base.clone();
        theirs["blocks"]["b"]["inputs"]["STEPS"] = json!([1, [4, "30"]]);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Conflict);
    }

    #[test]
    fn block_moved_on_one_side_takes_the_position() {
        // 移动（只改 x / y）：取移动的一边。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(None));
        let mut ours = base.clone();
        ours["blocks"]["a"]["x"] = json!(500);
        ours["blocks"]["a"]["y"] = json!(300);
        let theirs = base.clone();
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        assert_eq!(merged_of(&merge, "Cat")["blocks"]["a"]["x"], json!(500));
    }

    #[test]
    fn attached_comment_change_counts_as_block_change() {
        // 关联注释改动 = 积木语义改动：一边改注释、另一边没动 → 取注释改动。
        let comment = |text: &str| json!({"blockId": "a", "x": 0, "y": 0, "width": 100, "height": 50, "minimized": false, "text": text});
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(None));
        base["comments"]["c1"] = comment("旧");
        let mut ours = base.clone();
        ours["comments"]["c1"] = comment("我的新注释");
        let theirs = base.clone();
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        assert_eq!(
            merged_of(&merge, "Cat")["comments"]["c1"]["text"],
            json!("我的新注释")
        );
    }

    #[test]
    fn dangling_next_in_merge_result_conflicts() {
        // 悬空 next：合并产物结构非法 → 角色冲突。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(Some("b")));
        with_block(&mut base, "b", step_block("a", None, 10));
        let mut ours = base.clone();
        // 我的这边删了 b 但忘了断开 a 的 next（外部编辑器可能的产物）。
        ours["blocks"].as_object_mut().expect("blocks").remove("b");
        let theirs = base.clone();
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Conflict);
    }

    #[test]
    fn cycle_introduced_by_merge_conflicts() {
        // 环：对方把链改成了环（a.next=b、b.next=a）→ 冲突。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(Some("b")));
        with_block(&mut base, "b", step_block("a", None, 10));
        let ours = base.clone();
        let mut theirs = base.clone();
        theirs["blocks"]["b"]["next"] = json!("a");
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Conflict);
    }

    #[test]
    fn variables_and_lists_merge_by_id_with_delete_rules() {
        // 变量 / 列表：并集 + 一边删另一边没改 → 删；一边删另一边改 → 冲突。
        let var = |name: &str, value: i64| json!([name, value]);
        let mut base = sprite("Cat");
        base["variables"]["v1"] = var("血量", 3);
        let mut ours = base.clone();
        ours["variables"]["v2"] = var("金币", 0);
        let mut theirs = base.clone();
        theirs["variables"]["v3"] = var("时间", 0);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base.clone()])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        let merged = merged_of(&merge, "Cat");
        assert!(merged["variables"].get("v1").is_some());
        assert!(merged["variables"].get("v2").is_some());
        assert!(merged["variables"].get("v3").is_some());

        // 一边删、另一边改 → 冲突。
        let mut ours = base.clone();
        ours["variables"]
            .as_object_mut()
            .expect("vars")
            .remove("v1");
        let mut theirs = base.clone();
        theirs["variables"]["v1"] = var("血量", 99);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base.clone()])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Conflict);

        // 一边删、另一边没改 → 删。
        let mut ours = base.clone();
        ours["variables"]
            .as_object_mut()
            .expect("vars")
            .remove("v1");
        let theirs = base.clone();
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        assert!(merged_of(&merge, "Cat")["variables"].get("v1").is_none());
    }

    #[test]
    fn broadcasts_union_and_assets_union_keep_ours_order() {
        // 广播并集；造型 / 声音按 md5ext 并集，我的顺序在前、对方新增追加。
        let costume = |name: &str, md5: &str| json!({"assetId": md5, "name": name, "md5ext": format!("{md5}.svg"), "dataFormat": "svg"});
        let mut base = sprite("Cat");
        base["costumes"] = json!([costume("造型1", "aaa")]);
        base["sounds"] = json!([]);
        base["broadcasts"]["bm1"] = json!("消息1");
        let mut ours = base.clone();
        ours["costumes"] = json!([costume("造型1", "aaa"), costume("我的造型", "bbb")]);
        ours["broadcasts"]["bm2"] = json!("我的消息");
        let mut theirs = base.clone();
        theirs["costumes"] = json!([costume("造型1", "aaa"), costume("对方造型", "ccc")]);
        theirs["sounds"] = json!([
            json!({"assetId": "ddd", "name": "喵", "md5ext": "ddd.wav", "dataFormat": "wav"})
        ]);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        let merged = merged_of(&merge, "Cat");
        let md5s: Vec<String> = merged["costumes"]
            .as_array()
            .expect("costumes")
            .iter()
            .map(|entry| entry["md5ext"].as_str().expect("md5ext").to_string())
            .collect();
        assert_eq!(md5s, vec!["aaa.svg", "bbb.svg", "ccc.svg"]);
        assert_eq!(merged["sounds"].as_array().expect("sounds").len(), 1);
        assert!(merged["broadcasts"].get("bm1").is_some());
        assert!(merged["broadcasts"].get("bm2").is_some());
    }

    #[test]
    fn props_conflict_keeps_ours_and_records_note() {
        // 属性两边改成不同：取我的并记说明。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(None));
        let mut ours = base.clone();
        ours["x"] = json!(5);
        let mut theirs = base.clone();
        theirs["x"] = json!(9);
        theirs["direction"] = json!(-90);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        let merged = merged_of(&merge, "Cat");
        assert_eq!(merged["x"], json!(5));
        // 对方单独改的 direction 取对方。
        assert_eq!(merged["direction"], json!(-90));
        let note = merge.targets[1].note.as_ref().expect("note");
        assert!(note.props_kept_ours.contains(&"x".to_string()));
    }

    #[test]
    fn sprite_only_on_one_side_survives_and_both_deleted_drops() {
        // 只在一边出现 → 保留；两边都删 → 不产生条目。
        let mut ours = sprite("我的角色");
        with_block(&mut ours, "a", hat_block(None));
        let mut theirs = sprite("对方角色");
        with_block(&mut theirs, "b", hat_block(None));
        let merge = merge_projects(
            None,
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "我的角色"), TargetMergeStatus::Merged);
        assert_eq!(status_of(&merge, "对方角色"), TargetMergeStatus::Merged);
        assert!(!merge.has_conflicts);

        // 两边都删（基线有、两边都没有）→ 不出现。
        let mut base = sprite("被删角色");
        with_block(&mut base, "a", hat_block(None));
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), sprite("Cat")])),
            Some(&project(vec![stage("Stage"), sprite("Cat")])),
        )
        .expect("合并");
        assert!(merge.targets.iter().all(|target| target.name != "被删角色"));
    }

    #[test]
    fn deleted_on_one_side_modified_on_other_conflicts_at_target_level() {
        // 角色级删改冲突：我删了角色、对方改了角色。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(None));
        let mut theirs = base.clone();
        theirs["x"] = json!(42);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), sprite("其他")])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        let entry = merge
            .targets
            .iter()
            .find(|target| target.name == "Cat")
            .expect("冲突条目");
        assert_eq!(entry.status, TargetMergeStatus::Conflict);
        assert!(entry.ours.is_none());
        assert!(entry.theirs.is_some());
    }

    #[test]
    fn apply_choices_keep_both_renames_uniquely() {
        // 两份都留：对方副本改名不重复，最终工程两个角色都在。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(None));
        let mut ours = base.clone();
        ours["blocks"]["a"]["x"] = json!(100);
        let mut theirs = base.clone();
        theirs["blocks"]["a"]["x"] = json!(200);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert!(merge.has_conflicts);
        let mut choices = BTreeMap::new();
        choices.insert("Cat".to_string(), TargetChoice::KeepBoth);
        let final_project = apply_choices(&merge, &choices).expect("裁决");
        let names: Vec<String> = final_project["targets"]
            .as_array()
            .expect("targets")
            .iter()
            .map(|target| target["name"].as_str().expect("name").to_string())
            .collect();
        assert_eq!(names, vec!["Stage", "Cat", "Cat (2)"]);
        let blocks = final_blocks(&final_project, "Cat (2)");
        assert!(blocks.contains_key("a"));
        assert_eq!(final_blocks(&final_project, "Cat (2)")["a"], blocks["a"]);
    }

    #[test]
    fn apply_choices_keep_ours_when_ours_deleted_drops_target() {
        // 我这边删了角色、对方改了：保留我的 = 维持删除，最终工程没有这个角色。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(None));
        let mut theirs = base.clone();
        theirs["x"] = json!(42);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), sprite("其他")])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        let mut choices = BTreeMap::new();
        choices.insert("Cat".to_string(), TargetChoice::KeepOurs);
        let final_project = apply_choices(&merge, &choices).expect("裁决");
        let names: Vec<&str> = final_project["targets"]
            .as_array()
            .expect("targets")
            .iter()
            .filter_map(|target| target["name"].as_str())
            .collect();
        assert!(!names.contains(&"Cat"));
    }

    #[test]
    fn apply_choices_missing_choice_fails() {
        // 冲突角色缺裁决：拒绝产出。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(None));
        let mut ours = base.clone();
        ours["blocks"]["a"]["x"] = json!(100);
        let mut theirs = base.clone();
        theirs["blocks"]["a"]["x"] = json!(200);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours])),
            Some(&project(vec![stage("Stage"), theirs])),
        )
        .expect("合并");
        assert!(merge.has_conflicts);
        assert!(apply_choices(&merge, &BTreeMap::new()).is_err());
    }

    #[test]
    fn stage_conflict_rejects_keep_both() {
        // 舞台冲突只能两项：「两份都留」被拒绝。
        let mut base = stage("Stage");
        base["variables"]["v1"] = json!(["计数", 0]);
        let mut ours = base.clone();
        ours["variables"]["v1"] = json!(["计数", 1]);
        let mut theirs = base.clone();
        theirs["variables"]["v1"] = json!(["计数", 2]);
        let merge = merge_projects(
            Some(&project(vec![base.clone()])),
            Some(&project(vec![ours])),
            Some(&project(vec![theirs])),
        )
        .expect("合并");
        assert!(merge.has_conflicts);
        let entry = &merge.targets[0];
        assert!(entry.is_stage);
        assert_eq!(entry.status, TargetMergeStatus::Conflict);
        let mut choices = BTreeMap::new();
        choices.insert("Stage".to_string(), TargetChoice::KeepBoth);
        let error = apply_choices(&merge, &choices).expect_err("舞台不能两份都留");
        assert!(error.contains("不能两份都留"), "{error}");
        // 前两项可用。
        let mut choices = BTreeMap::new();
        choices.insert("Stage".to_string(), TargetChoice::KeepTheirs);
        let final_project = apply_choices(&merge, &choices).expect("用对方");
        assert_eq!(
            final_project["targets"][0]["variables"]["v1"],
            json!(["计数", 2])
        );
    }

    #[test]
    fn merged_project_passes_validation() {
        // 自动合并产物必须过结构校验（与 project_read 同一口径的积木检查）。
        let mut base = sprite("Cat");
        with_block(&mut base, "a", hat_block(Some("b")));
        with_block(&mut base, "b", step_block("a", None, 10));
        let mut ours = base.clone();
        // 我这边接了第三块。
        with_block(&mut ours, "c", step_block("b", None, 5));
        ours["blocks"]["b"]["next"] = json!("c");
        // 对方改了另一块积木的步数（不同积木，互不冲突）。
        let mut theirs = base.clone();
        theirs["blocks"]["a"]["x"] = json!(999);
        let merge = merge_projects(
            Some(&project(vec![stage("Stage"), base])),
            Some(&project(vec![stage("Stage"), ours.clone()])),
            Some(&project(vec![stage("Stage"), theirs.clone()])),
        )
        .expect("合并");
        assert_eq!(status_of(&merge, "Cat"), TargetMergeStatus::Merged);
        let final_project = apply_choices(&merge, &BTreeMap::new()).expect("无冲突直接产出");
        assert!(crate::host::git_merge_validate::validate_project(&final_project).is_empty());
    }
}

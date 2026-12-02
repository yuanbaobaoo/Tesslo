//! 二进制帧协议 v1：核心 → 宿主的状态快照。
//!
//! 为什么不用 JSON：每拍都要取帧，JSON 序列化/解析会把 60Hz 的预算吃掉；
//! 定长头部 + 顺序写入的字节流可以让宿主用 `DataView` 直接读。
//!
//! 布局（全部小端）：
//! ```text
//! u32 magic        "TFSM" = 0x4D534654
//! u32 version      协议版本，当前 1
//! u32 threadCount  仍在运行的线程数
//! u32 targetCount  目标数（含克隆体，顺序即官方 runtime.targets）
//! 每个目标：
//!   f64 x, f64 y, f64 direction, f64 size
//!   u32 packed      bit0 可见 / bit1 克隆体 / bit2 舞台 / bit16..23 造型
//!   u16 idLen   + id(UTF-8)
//!   u16 nameLen + name(UTF-8)
//!   u16 sayLen  + say(UTF-8)
//!   u16 costumeLen + costumeMd5(UTF-8)
//!   u32 layer
//!   u32 rotationStyle
//!   u32 penFlags (bit0 初始化 / bit1 落笔) + f64 size/color/saturation/brightness/transparency
//!   u32 effectCount + 每项(u16 name + f64 value)
//! 帧尾：u32 commandCount + 每项(u32 kind + id + 4×f64 坐标 + f64 粗细 + 4×f64 RGBA)
//! 再往后：u32 threadCount + 每项(u64 id + targetId + glowBlock + u32 flags)
//!   u32 variableCount
//!     每个变量：u16 idLen + id + u16 nameLen + name + u16 valueLen + value
//! ```
//! 字段只增不删；新增字段必须升 version，解码侧先校验 magic/version。

use crate::engine::scheduler::Runtime;

/// 帧魔数（小端写入后是 "TFSM"）。
pub const FRAME_MAGIC: u32 = 0x4D53_4654;

/// 当前协议版本。
///
/// v2（2026-11-30）：`packed` 增加 bit2「是否舞台」，供宿主区分目标类型。
/// v3（2026-11-30）：目标追加 `costumeMd5`，宿主据此解析皮肤。
/// v4（2026-11-30）：目标追加七项图形效果（名字 + f64）。
/// v5（2026-11-30）：目标追加执行顺序下标 `layer`（舞台为 0）。
/// v6（2026-11-30）：目标追加旋转风格（0 任意 / 1 左右 / 2 不旋转）。
/// v7（2026-11-30）：目标追加画笔状态（是否初始化 + 五项数值）。
/// v8（2026-11-30）：帧尾追加本拍画笔命令（点 / 线段 / 清空）。
/// v9（2026-11-30）：帧尾追加运行中的线程（目标、正在执行的块、是否结束）。
/// v10（2026-11-30）：帧尾追加本拍声音命令（播放 / 停止全部）。
pub const FRAME_VERSION: u32 = 10;

/// 可见标记。
const FLAG_VISIBLE: u32 = 1;

/// 克隆体标记。
const FLAG_CLONE: u32 = 1 << 1;

/// 舞台标记。
const FLAG_STAGE: u32 = 1 << 2;

/// 序列化运行时状态为一帧。
///
/// @param runtime - 运行时。
/// @returns 字节。
pub fn encode_frame(runtime: &Runtime) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::with_capacity(256 + runtime.targets.len() * 96);
    push_u32(&mut out, FRAME_MAGIC);
    push_u32(&mut out, FRAME_VERSION);
    push_u32(&mut out, runtime.threads.len() as u32);
    push_u32(&mut out, runtime.targets.len() as u32);
    for target in &runtime.targets {
        push_f64(&mut out, target.x);
        push_f64(&mut out, target.y);
        push_f64(&mut out, target.direction);
        push_f64(&mut out, target.size);
        let mut packed = 0u32;
        if target.visible {
            packed |= FLAG_VISIBLE;
        }
        if target.is_clone {
            packed |= FLAG_CLONE;
        }
        if target.is_stage {
            packed |= FLAG_STAGE;
        }
        packed |= ((target.current_costume as u32) & 0xff) << 16;
        push_u32(&mut out, packed);
        push_str(&mut out, &target.id);
        push_str(&mut out, &target.name);
        push_str(&mut out, &target.say);
        let costume_md5 = target
            .current_costume()
            .map(|costume| costume.md5ext.clone())
            .unwrap_or_default();
        push_str(&mut out, &costume_md5);
        // 舞台的变量是全局的：对外仍按"舞台拥有"呈现。
        let (variables, list_count) = if target.is_stage {
            let globals = target.globals.borrow();
            (
                globals
                    .variables
                    .iter()
                    .map(|(id, variable)| {
                        (
                            id.clone(),
                            variable.name.clone(),
                            variable.value.to_string_value(),
                        )
                    })
                    .collect::<Vec<_>>(),
                globals.lists.len(),
            )
        } else {
            (
                target
                    .variables
                    .iter()
                    .map(|(id, variable)| {
                        (
                            id.clone(),
                            variable.name.clone(),
                            variable.value.to_string_value(),
                        )
                    })
                    .collect::<Vec<_>>(),
                target.lists.len(),
            )
        };
        push_u32(&mut out, variables.len() as u32);
        for (id, name, value) in &variables {
            push_str(&mut out, id);
            push_str(&mut out, name);
            push_str(&mut out, value);
        }
        // 列表只给数量：完整的列表内容在 R4 后半段按需加。
        push_u32(&mut out, list_count as u32);
        push_u32(&mut out, runtime.layer_of(&target.id).unwrap_or(0) as u32);
        push_u32(&mut out, rotation_style_code(&target.rotation_style));
        let mut pen_flags = 0u32;
        if target.pen.is_some() {
            pen_flags |= 1;
        }
        if target.pen.as_ref().map(|pen| pen.down).unwrap_or(false) {
            pen_flags |= 1 << 1;
        }
        push_u32(&mut out, pen_flags);
        let pen = target.pen.clone().unwrap_or_default();
        push_f64(&mut out, pen.size);
        push_f64(&mut out, pen.color);
        push_f64(&mut out, pen.saturation);
        push_f64(&mut out, pen.brightness);
        push_f64(&mut out, pen.transparency);
        push_u32(
            &mut out,
            crate::engine::model::target::EFFECT_NAMES.len() as u32,
        );
        for name in crate::engine::model::target::EFFECT_NAMES {
            push_str(&mut out, name);
            push_f64(&mut out, target.effects.get(name).copied().unwrap_or(0.0));
        }
    }
    // 帧尾：本拍的画笔命令（宿主按顺序画到画笔皮肤上）。
    let commands = &runtime.flags.pen_commands;
    push_u32(&mut out, commands.len() as u32);
    for command in commands {
        let kind = match command.kind {
            crate::engine::primitives::PenCommandKind::Dot => 0u32,
            crate::engine::primitives::PenCommandKind::Line => 1,
            crate::engine::primitives::PenCommandKind::Clear => 2,
        };
        push_u32(&mut out, kind);
        push_str(&mut out, &command.target_id);
        push_f64(&mut out, command.x1);
        push_f64(&mut out, command.y1);
        push_f64(&mut out, command.x2);
        push_f64(&mut out, command.y2);
        push_f64(&mut out, command.diameter);
        for channel in command.color {
            push_f64(&mut out, channel);
        }
    }
    // 帧尾：运行中的线程（代码视图的"当前块"高亮与脚本发光用）。
    push_u32(&mut out, runtime.threads.len() as u32);
    for thread in &runtime.threads {
        push_u64(&mut out, thread.id);
        push_str(&mut out, &thread.target_id);
        push_str(&mut out, &thread.last_block);
        push_u32(&mut out, if thread.done { 1 } else { 0 });
    }
    // 帧尾：本拍声音命令（宿主音频引擎按顺序执行）。
    let sounds = &runtime.flags.sound_commands;
    push_u32(&mut out, sounds.len() as u32);
    for command in sounds {
        let kind = match command.kind {
            crate::engine::primitives::SoundCommandKind::Play => 0u32,
            crate::engine::primitives::SoundCommandKind::StopAll => 1,
        };
        push_u32(&mut out, kind);
        push_str(&mut out, &command.target_id);
        push_str(&mut out, &command.sound_name);
        push_str(&mut out, &command.md5ext);
        push_f64(&mut out, command.volume);
        push_f64(&mut out, command.pitch);
        push_f64(&mut out, command.pan);
    }
    out
}

/// 旋转风格 → 协议里的数字。
///
/// @param style - 官方字符串。
/// @returns 0 任意 / 1 左右 / 2 不旋转。
fn rotation_style_code(style: &str) -> u32 {
    match style {
        "left-right" => 1,
        "don't rotate" => 2,
        _ => 0,
    }
}

/// 写入 u64。
fn push_u64(out: &mut Vec<u8>, value: u64) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// 写入 u32。
fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// 写入 f64。
fn push_f64(out: &mut Vec<u8>, value: f64) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// 写入 u16 长度 + UTF-8 字节（超长截断，协议上限 65535）。
fn push_str(out: &mut Vec<u8>, text: &str) {
    let bytes = text.as_bytes();
    let len = bytes.len().min(u16::MAX as usize);
    out.extend_from_slice(&(len as u16).to_le_bytes());
    out.extend_from_slice(&bytes[..len]);
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::model::project::Project;
    use crate::engine::scheduler::OnePassClock;

    const PROJECT: &str = r#"{
      "targets": [
        {"isStage": true, "name": "Stage", "id": "stage",
         "variables": {"v1": ["全局", 7]}, "lists": {},
         "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
        {"isStage": false, "name": "Sprite1", "id": "sprite1",
         "x": 1.5, "y": -2.5, "direction": 45, "size": 80, "visible": true,
         "currentCostume": 1, "volume": 100, "layerOrder": 1, "blocks": {}}
      ]
    }"#;

    #[test]
    fn frame_header_and_target_layout() {
        let project = Project::from_json_str(PROJECT).expect("项目");
        let runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        let bytes = encode_frame(&runtime);
        assert_eq!(
            u32::from_le_bytes(bytes[0..4].try_into().unwrap()),
            FRAME_MAGIC
        );
        assert_eq!(
            u32::from_le_bytes(bytes[4..8].try_into().unwrap()),
            FRAME_VERSION
        );
        assert_eq!(u32::from_le_bytes(bytes[12..16].try_into().unwrap()), 2);
        // 第一个目标的 x 在头部 16 字节之后。
        assert_eq!(f64::from_le_bytes(bytes[16..24].try_into().unwrap()), 0.0);
    }
}

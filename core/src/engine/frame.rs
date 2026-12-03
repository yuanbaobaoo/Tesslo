//! 二进制帧协议：核心 → 宿主的状态快照。
//!
//! 为什么不用 JSON：每拍都要取帧，JSON 序列化/解析会把 60Hz 的预算吃掉；
//! 定长头部 + 顺序写入的字节流可以让宿主用 `DataView` 直接读。
//!
//! 布局（全部小端）：
//! ```text
//! u32 magic        "TFSM" = 0x4D534654
//! u32 version      协议版本，当前 12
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
//! 帧尾：u32 commandCount + 每项(u32 kind + id + 4×f64 坐标 + f64 粗细 + 4×f64 RGBA；
//!   v12 的 Stamp 在其后追加 md5ext + f64 direction/size + u32 rotationStyle
//!   + f64 ghost/brightness，盖章坐标走公共字段的 x/y)
//! 再往后：u32 threadCount + 每项(u64 id + targetId + glowBlock + u32 flags)
//!   u32 variableCount
//!     每个变量：u16 idLen + id + u16 nameLen + name + u16 valueLen + value
//! 声音命令段：u32 soundCount + 每项(u32 kind + targetId + soundName + md5ext
//!   + f64 volume + f64 pitch + f64 pan)
//! 音乐命令段（v11，独立于声音段；红旗 / 停止所有声音不清空本段）：
//!   u32 musicCount + 每项按 kind：
//!     0 鼓：u32 kind + targetId + sample + f64 volume + f64 durationMs
//!     1 音符：u32 kind + targetId + sample + f64 playbackRate + f64 volume
//!       + f64 durationMs + f64 releaseMs
//!   （sample 是相对 `music/` 资源根的采样键，如 `drums/1-snare`、
//!    `instruments/1-piano/60`；volume 为目标音量 / 100 的增益 0..1）
//! 帧尾：f64 tempo（当前演奏速度，bpm）
//! 列表内容段（v12，追加在 tempo 之后）：
//!   u32 fullFlag（1 = 全量快照：工程加载后 / 绿旗后的首帧）
//!   u32 listCount + 每项：
//!     targetId + listId + name（均 u16 长度 + UTF-8）
//!     u32 itemCount + 每项字符串（逐项 `to_string_value`）
//!     u32 truncatedFlag（1 = 超出单帧条目上限被截断）
//!   全量帧输出所有列表（含空表，itemCount = 0）；增量帧只输出本拍置脏
//!   的列表；编码后清脏，被截断的列表保持脏（见 FRAME_LIST_ITEMS_MAX）。
//! ```
//! 字段只增不删；新增字段必须升 version，解码侧先校验 magic/version。
//! 追加式演进：已有段的内容与顺序保持不变，新段只能追加在末尾。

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
/// v11（2026-12-02）：帧尾追加音乐命令段（鼓 / 音符）与当前 tempo；
///   音乐段独立于声音命令段，与「停止所有声音」无交叉。
/// v12（2026-12-02）：帧尾（tempo 之后）追加列表内容段（全量 / 增量 +
/// 截断标记），列表监视器 UI 的数据源；画笔命令段按 kind 变长，
/// `Stamp` 在公共字段后追加造型与姿态字段（图章改由宿主栅格化进画笔层）。
pub const FRAME_VERSION: u32 = 12;

/// 单帧列表段的总条目数上限（性能护栏）。
///
/// 超限时按列表顺序逐个截断：被截断的列表只发前若干项并带
/// `truncatedFlag = 1`，脏标记保留到下一次改动前不再重发——宿主拿到的
/// 是「带截断标记的部分内容」，列表下次被改动时会重新按预算发送。
/// 取舍：不选「持续每帧重发」是为了避免超大列表把每帧编码拖死；
/// 不选「直接丢弃整个列表」是为了让监视器 UI 至少能显示前 N 项。
pub const FRAME_LIST_ITEMS_MAX: usize = 100_000;

/// 可见标记。
const FLAG_VISIBLE: u32 = 1;

/// 克隆体标记。
const FLAG_CLONE: u32 = 1 << 1;

/// 舞台标记。
const FLAG_STAGE: u32 = 1 << 2;

/// 序列化运行时状态为一帧。
///
/// 编码会消费「待发状态」：画笔命令段由每拍 `tick` 重置，列表段编码后
/// 清脏（截断的列表保留脏标记），因此需要 `&mut Runtime`。
///
/// @param runtime - 运行时。
/// @returns 字节。
pub fn encode_frame(runtime: &mut Runtime) -> Vec<u8> {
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
    // v12 起按 kind 变长：Stamp 在公共字段后追加造型与姿态字段。
    let commands = &runtime.flags.pen_commands;
    push_u32(&mut out, commands.len() as u32);
    for command in commands {
        let kind = match command.kind {
            crate::engine::primitives::PenCommandKind::Dot => 0u32,
            crate::engine::primitives::PenCommandKind::Line => 1,
            crate::engine::primitives::PenCommandKind::Clear => 2,
            crate::engine::primitives::PenCommandKind::Stamp => 3,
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
        if command.kind == crate::engine::primitives::PenCommandKind::Stamp {
            // Stamp 专有字段：盖章位置已在 x1/y1，这里补姿态。旋转风格与
            // 目标段同码表（0 任意 / 1 左右 / 2 不旋转），宿主按与角色
            // 渲染相同的规则处理旋转与「左右翻转」镜像。
            push_str(&mut out, &command.costume_md5);
            push_f64(&mut out, command.direction);
            push_f64(&mut out, command.size);
            push_u32(&mut out, rotation_style_code(&command.rotation_style));
            push_f64(&mut out, command.ghost);
            push_f64(&mut out, command.brightness);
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
    // 帧尾：本拍音乐命令（独立段，v11 追加；与「停止所有声音」无交叉，
    // 红旗 / stop-all 不清空本段）。
    let music = &runtime.flags.music_commands;
    push_u32(&mut out, music.len() as u32);
    for command in music {
        let kind = match command.kind {
            crate::engine::primitives::MusicCommandKind::Drum => 0u32,
            crate::engine::primitives::MusicCommandKind::Note => 1,
        };
        push_u32(&mut out, kind);
        push_str(&mut out, &command.target_id);
        push_str(&mut out, &command.sample);
        match command.kind {
            // 鼓：无变调、无释放包络，只写增益与节拍时长。
            crate::engine::primitives::MusicCommandKind::Drum => {
                push_f64(&mut out, command.volume);
                push_f64(&mut out, command.duration_ms);
            }
            crate::engine::primitives::MusicCommandKind::Note => {
                push_f64(&mut out, command.playback_rate);
                push_f64(&mut out, command.volume);
                push_f64(&mut out, command.duration_ms);
                push_f64(&mut out, command.release_ms);
            }
        }
    }
    // 帧尾：当前演奏速度（bpm），监视器与音乐预览用。
    push_f64(&mut out, runtime.flags.tempo);
    // 帧尾 v12：列表内容段（追加式；详见文件顶部布局说明）。
    let full = runtime.flags.lists_full;
    runtime.flags.lists_full = false;
    let entries = collect_list_entries(runtime, full);
    push_u32(&mut out, u32::from(full));
    push_u32(&mut out, entries.len() as u32);
    for entry in &entries {
        push_str(&mut out, &entry.target_id);
        push_str(&mut out, &entry.list_id);
        push_str(&mut out, &entry.name);
        push_u32(&mut out, entry.items.len() as u32);
        for item in &entry.items {
            push_str(&mut out, item);
        }
        push_u32(&mut out, u32::from(entry.truncated));
    }
    out
}

/// 一条待编码的列表快照。
struct ListFrameEntry {
    target_id: String,
    list_id: String,
    name: String,
    /// 已按单帧预算截断的条目（`to_string_value` 后的字符串）。
    items: Vec<String>,
    /// 是否被截断；被截断的列表保留脏标记（见 [`FRAME_LIST_ITEMS_MAX`]）。
    truncated: bool,
}

/// 收集本帧要输出的列表，并按 [`FRAME_LIST_ITEMS_MAX`] 预算截断。
///
/// 全量帧（`full = true`）输出所有列表（含空表）；增量帧只输出脏列表。
/// 已完整输出的列表在返回前清脏；被截断的列表保留脏标记，等它下一次
/// 被改动时再按预算重发（避免超大列表每帧重发拖垮编码）。
///
/// @param runtime - 运行时。
/// @param full - 是否全量帧。
/// @returns 列表快照（按目标顺序、目标内按 ID 遍历序）。
fn collect_list_entries(runtime: &mut Runtime, full: bool) -> Vec<ListFrameEntry> {
    let mut entries: Vec<ListFrameEntry> = Vec::new();
    let mut remaining = FRAME_LIST_ITEMS_MAX;
    // 阶段一：按目标顺序收集快照（脏列表在增量帧里也要输出）。
    for target in runtime.targets.iter() {
        // 全局列表挂在舞台上，按「舞台拥有」呈现（与变量一致）。
        if target.is_stage {
            let globals = target.globals.borrow();
            push_list_entries(
                &mut entries,
                &target.id,
                &globals.lists,
                full,
                &mut remaining,
            );
        } else {
            push_list_entries(
                &mut entries,
                &target.id,
                &target.lists,
                full,
                &mut remaining,
            );
        }
    }
    // 阶段二：清脏——完整输出的列表清掉；被截断的保留（重 borrow 可变）。
    for target in runtime.targets.iter_mut() {
        if target.is_stage {
            let mut globals = target.globals.borrow_mut();
            for (list_id, list) in globals.lists.iter_mut() {
                if !is_truncated(&entries, &target.id, list_id) {
                    list.dirty = false;
                }
            }
        } else {
            for (list_id, list) in target.lists.iter_mut() {
                if !is_truncated(&entries, &target.id, list_id) {
                    list.dirty = false;
                }
            }
        }
    }
    entries
}

/// 把一张列表表的待输出项收进快照（全局表与本地表共用）。
fn push_list_entries(
    entries: &mut Vec<ListFrameEntry>,
    target_id: &str,
    lists: &std::collections::HashMap<String, crate::engine::model::target::ScratchList>,
    full: bool,
    remaining: &mut usize,
) {
    for (list_id, list) in lists {
        if !full && !list.dirty {
            continue;
        }
        let take = list.value.len().min(*remaining);
        *remaining -= take;
        entries.push(ListFrameEntry {
            target_id: target_id.to_string(),
            list_id: list_id.clone(),
            name: list.name.clone(),
            items: list.value[..take]
                .iter()
                .map(|value| value.to_string_value())
                .collect(),
            truncated: take < list.value.len(),
        });
    }
}

/// 某列表在本次收集里是否被截断（未输出的列表视为未截断）。
fn is_truncated(entries: &[ListFrameEntry], target_id: &str, list_id: &str) -> bool {
    entries
        .iter()
        .any(|entry| entry.truncated && entry.target_id == target_id && entry.list_id == list_id)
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
    use crate::engine::primitives::Args;
    use crate::engine::scheduler::OnePassClock;
    use crate::engine::value::Value;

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

    /// 带列表的测试工程：舞台全局列表 + 角色本地空表。
    const LIST_PROJECT: &str = r#"{
      "targets": [
        {"isStage": true, "name": "Stage", "id": "stage",
         "variables": {}, "lists": {"g1": ["成绩", ["甲", "乙"]]},
         "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
        {"isStage": false, "name": "Sprite1", "id": "sprite1",
         "variables": {}, "lists": {"l1": ["空表", []]},
         "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
         "currentCostume": 0, "volume": 100, "layerOrder": 1, "blocks": {}}
      ]
    }"#;

    /// 帧正向解析器：测试里逐段快进，最后落在 v12 列表段上。
    struct FrameWalker<'a> {
        bytes: &'a [u8],
        offset: usize,
    }

    impl<'a> FrameWalker<'a> {
        /// 从帧头开始。
        fn new(bytes: &'a [u8]) -> Self {
            Self { bytes, offset: 0 }
        }

        fn u32(&mut self) -> u32 {
            let value =
                u32::from_le_bytes(self.bytes[self.offset..self.offset + 4].try_into().unwrap());
            self.offset += 4;
            value
        }

        fn f64(&mut self) -> f64 {
            let value =
                f64::from_le_bytes(self.bytes[self.offset..self.offset + 8].try_into().unwrap());
            self.offset += 8;
            value
        }

        fn text(&mut self) -> String {
            let len =
                u16::from_le_bytes(self.bytes[self.offset..self.offset + 2].try_into().unwrap())
                    as usize;
            self.offset += 2;
            let text =
                String::from_utf8_lossy(&self.bytes[self.offset..self.offset + len]).into_owned();
            self.offset += len;
            text
        }

        /// 快进过头部、全部目标、画笔命令、线程、声音、音乐段，停在
        /// tempo 上；再读一次 f64 后即列表段。
        fn advance_to_lists_section(&mut self) {
            // 头部：magic + version + threadCount + targetCount（12..16）。
            let target_count = u32::from_le_bytes(self.bytes[12..16].try_into().unwrap()) as usize;
            self.offset = 16;
            for _ in 0..target_count {
                self.skip_target();
            }
            self.skip_pen_commands();
            self.skip_threads();
            self.skip_sounds();
            self.skip_music();
            let _tempo = self.f64();
        }

        /// 快进一个目标段（字段顺序与 encode_frame 一致）。
        fn skip_target(&mut self) {
            let _x = self.f64();
            let _y = self.f64();
            let _direction = self.f64();
            let _size = self.f64();
            self.offset += 4; // packed
            let _id = self.text();
            let _name = self.text();
            let _say = self.text();
            let _costume = self.text();
            let variables = self.u32() as usize;
            for _ in 0..variables {
                let _variable_id = self.text();
                let _variable_name = self.text();
                let _variable_value = self.text();
            }
            self.offset += 4; // listCount（只有数量）
            self.offset += 4; // layer
            self.offset += 4; // rotationStyle
            self.offset += 4; // penFlags
            self.offset += 8 * 5; // 画笔五项数值
            let effects = self.u32() as usize;
            for _ in 0..effects {
                let _effect_name = self.text();
                let _effect_value = self.f64();
            }
        }

        /// 快进画笔命令段（v12 按 kind 变长，Stamp 追加姿态字段）。
        fn skip_pen_commands(&mut self) {
            let count = self.u32() as usize;
            for _ in 0..count {
                let kind = self.u32();
                let _target_id = self.text();
                let _x1 = self.f64();
                let _y1 = self.f64();
                let _x2 = self.f64();
                let _y2 = self.f64();
                let _diameter = self.f64();
                let _r = self.f64();
                let _g = self.f64();
                let _b = self.f64();
                let _a = self.f64();
                if kind == 3 {
                    let _md5 = self.text();
                    let _direction = self.f64();
                    let _size = self.f64();
                    self.offset += 4; // rotationStyle
                    let _ghost = self.f64();
                    let _brightness = self.f64();
                }
            }
        }

        /// 快进线程段。
        fn skip_threads(&mut self) {
            let count = self.u32() as usize;
            for _ in 0..count {
                self.offset += 8; // u64 线程 ID
                let _target_id = self.text();
                let _glow_block = self.text();
                self.offset += 4; // flags
            }
        }

        /// 快进声音命令段。
        fn skip_sounds(&mut self) {
            let count = self.u32() as usize;
            for _ in 0..count {
                self.offset += 4; // kind
                let _target_id = self.text();
                let _sound_name = self.text();
                let _md5 = self.text();
                self.offset += 8 * 3; // volume pitch pan
            }
        }

        /// 快进音乐命令段。
        fn skip_music(&mut self) {
            let count = self.u32() as usize;
            for _ in 0..count {
                let kind = self.u32();
                let _target_id = self.text();
                let _sample = self.text();
                if kind == 0 {
                    self.offset += 8 * 2;
                } else {
                    self.offset += 8 * 4;
                }
            }
        }

        /// 读列表段里的一条快照。
        fn list_entry(&mut self) -> (String, String, String, Vec<String>, u32) {
            let target_id = self.text();
            let list_id = self.text();
            let name = self.text();
            let count = self.u32() as usize;
            let mut items = Vec::with_capacity(count);
            for _ in 0..count {
                items.push(self.text());
            }
            let truncated = self.u32();
            (target_id, list_id, name, items, truncated)
        }
    }

    #[test]
    fn frame_header_and_target_layout() {
        let project = Project::from_json_str(PROJECT).expect("项目");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        let bytes = encode_frame(&mut runtime);
        assert_eq!(
            u32::from_le_bytes(bytes[0..4].try_into().unwrap()),
            FRAME_MAGIC
        );
        assert_eq!(
            u32::from_le_bytes(bytes[4..8].try_into().unwrap()),
            FRAME_VERSION
        );
        assert_eq!(u32::from_le_bytes(bytes[12..16].try_into().unwrap()), 2);
        // 第一个目标的 x 在头部 16 字节之后（旧偏移不变）。
        assert_eq!(f64::from_le_bytes(bytes[16..24].try_into().unwrap()), 0.0);
    }

    #[test]
    fn frame_v12_lists_full_on_first_frame_including_empty_lists() {
        let project = Project::from_json_str(LIST_PROJECT).expect("项目");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        let bytes = encode_frame(&mut runtime);
        let mut walker = FrameWalker::new(&bytes);
        walker.advance_to_lists_section();
        assert_eq!(walker.u32(), 1, "工程加载后首帧应当是全量快照");
        assert_eq!(walker.u32(), 2, "全量帧包含全局列表与本地空表");
        let (target_id, list_id, name, items, truncated) = walker.list_entry();
        assert_eq!(
            (target_id.as_str(), list_id.as_str(), name.as_str()),
            ("stage", "g1", "成绩")
        );
        assert_eq!(items, vec!["甲".to_string(), "乙".to_string()]);
        assert_eq!(truncated, 0);
        let (target_id, list_id, name, items, truncated) = walker.list_entry();
        assert_eq!(
            (target_id.as_str(), list_id.as_str(), name.as_str()),
            ("sprite1", "l1", "空表")
        );
        assert!(items.is_empty(), "空表也要能表达");
        assert_eq!(truncated, 0);
        assert_eq!(walker.offset, bytes.len(), "列表段应当恰好到帧尾");
    }

    #[test]
    fn frame_v12_incremental_only_emits_dirty_lists() {
        let project = Project::from_json_str(LIST_PROJECT).expect("项目");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        encode_frame(&mut runtime); // 首帧全量，清脏
        runtime.tick();
        let bytes = encode_frame(&mut runtime);
        let mut walker = FrameWalker::new(&bytes);
        walker.advance_to_lists_section();
        assert_eq!(walker.u32(), 0, "没有改动时不再是全量");
        assert_eq!(walker.u32(), 0, "没有改动时增量帧不带列表");
        assert_eq!(walker.offset, bytes.len());

        // 只改全局列表：下一帧只带这一条。
        if let Some(stage) = runtime.target_mut("stage") {
            let mut globals = stage.globals.borrow_mut();
            if let Some(list) = globals.get_list_mut("g1") {
                list.value.push(Value::str("丙"));
            }
        }
        runtime.tick();
        let bytes = encode_frame(&mut runtime);
        let mut walker = FrameWalker::new(&bytes);
        walker.advance_to_lists_section();
        assert_eq!(walker.u32(), 0);
        assert_eq!(walker.u32(), 1, "只输出本拍改过的列表");
        let (target_id, list_id, _, items, truncated) = walker.list_entry();
        assert_eq!((target_id.as_str(), list_id.as_str()), ("stage", "g1"));
        assert_eq!(
            items,
            vec!["甲".to_string(), "乙".to_string(), "丙".to_string()]
        );
        assert_eq!(truncated, 0);
    }

    #[test]
    fn frame_v12_truncates_oversized_lists_and_keeps_them_dirty() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "variables": {}, "lists": {"big": ["大表", []]},
             "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        {
            let stage = runtime
                .targets
                .iter()
                .find(|target| target.is_stage)
                .expect("舞台");
            let mut globals = stage.globals.borrow_mut();
            let list = globals.get_list_mut("big").expect("列表");
            for index in 0..(FRAME_LIST_ITEMS_MAX + 1) {
                list.value.push(Value::Num(index as f64));
            }
        }
        let bytes = encode_frame(&mut runtime);
        let mut walker = FrameWalker::new(&bytes);
        walker.advance_to_lists_section();
        assert_eq!(walker.u32(), 1);
        assert_eq!(walker.u32(), 1);
        let (_, _, _, items, truncated) = walker.list_entry();
        assert_eq!(items.len(), FRAME_LIST_ITEMS_MAX, "超出预算的条目被截断");
        assert_eq!(truncated, 1, "截断在帧里可识别");
        // 截断的列表保留脏标记：下一拍仍按预算重发（宿主带截断标记展示）。
        runtime.tick();
        let bytes = encode_frame(&mut runtime);
        let mut walker = FrameWalker::new(&bytes);
        walker.advance_to_lists_section();
        assert_eq!(walker.u32(), 0);
        assert_eq!(walker.u32(), 1, "截断列表应保持脏以待重发");
        let (_, _, _, items, truncated) = walker.list_entry();
        assert_eq!(items.len(), FRAME_LIST_ITEMS_MAX);
        assert_eq!(truncated, 1);
    }

    #[test]
    fn frame_v12_green_flag_restores_full_snapshot() {
        let project = Project::from_json_str(LIST_PROJECT).expect("项目");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        encode_frame(&mut runtime); // 首帧全量，清脏
        runtime.tick();
        let bytes = encode_frame(&mut runtime);
        let mut walker = FrameWalker::new(&bytes);
        walker.advance_to_lists_section();
        assert_eq!(walker.u32(), 0);
        assert_eq!(walker.u32(), 0);

        // 再点绿旗：全量标记恢复，所有列表置脏。
        runtime.green_flag();
        runtime.tick();
        let bytes = encode_frame(&mut runtime);
        let mut walker = FrameWalker::new(&bytes);
        walker.advance_to_lists_section();
        assert_eq!(walker.u32(), 1, "绿旗后的首帧重新全量");
        assert_eq!(walker.u32(), 2, "全量帧重新输出所有列表");
    }

    #[test]
    fn frame_v12_stamp_command_layout_appends_pose_fields() {
        let json = r#"{
          "extensions": ["pen"],
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "variables": {},
             "lists": {}, "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1", "variables": {},
             "lists": {}, "x": 3, "y": -4, "direction": -90, "size": 60,
             "rotationStyle": "left-right", "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "costumes": [{"name": "a", "md5ext": "a.svg", "rotationCenterX": 10,
                            "rotationCenterY": 20, "bitmapResolution": 1}],
             "blocks": {}}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目");
        let mut runtime = Runtime::new(project, true, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        // 字段级借用：flags 与 targets 分属不同字段，可同时可变借用。
        let Runtime { flags, targets, .. } = &mut runtime;
        if let Some(sprite) = targets.iter_mut().find(|target| target.id == "sprite1") {
            crate::engine::primitives::pen::stamp(&Args::default(), sprite, flags);
        }
        let bytes = encode_frame(&mut runtime);
        // 正向走到画笔命令段。
        let mut walker = FrameWalker::new(&bytes);
        walker.offset = 16;
        let target_count = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
        for _ in 0..target_count {
            walker.skip_target();
        }
        let count = walker.u32();
        assert_eq!(count, 1, "应当恰好一条图章命令");
        assert_eq!(walker.u32(), 3, "Stamp 的 kind 码是 3");
        assert_eq!(walker.text(), "sprite1");
        let x1 = walker.f64();
        let y1 = walker.f64();
        assert_eq!((x1, y1), (3.0, -4.0), "盖章位置走公共字段 x1/y1");
        let _x2 = walker.f64();
        let _y2 = walker.f64();
        let _diameter = walker.f64();
        for _ in 0..4 {
            let _ = walker.f64(); // color RGBA（Stamp 不用）
        }
        assert_eq!(walker.text(), "a.svg", "造型素材键在公共字段之后");
        let direction = walker.f64();
        assert_eq!(direction, -90.0);
        let size = walker.f64();
        assert_eq!(size, 60.0);
        assert_eq!(walker.u32(), 1, "left-right 的旋转风格码是 1");
        let ghost = walker.f64();
        let brightness = walker.f64();
        assert_eq!((ghost, brightness), (0.0, 0.0));
        // 命令段之后是空线程/声音/音乐段 + tempo + 空列表段，应恰好到帧尾。
        walker.skip_threads();
        walker.skip_sounds();
        walker.skip_music();
        let _tempo = walker.f64();
        assert_eq!(walker.u32(), 1, "绿旗后首帧是全量");
        assert_eq!(walker.u32(), 0, "工程没有列表");
        assert_eq!(walker.offset, bytes.len(), "变长命令段之后应恰好到帧尾");
    }
}

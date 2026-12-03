//! 查询与辅助：画笔轨迹、声音、碰撞、坐标、滑行、属性、表达式求值。

use super::*;

/// 编辑器预览时长（毫秒）：master `_playNoteForPicker` 传给 `_playNote` 的
/// `0.25` 是**秒**（`durationSec` 形参），不随 tempo 换算。
const PREVIEW_DURATION_MS: f64 = 250.0;

/// 乐器下拉预览用的音高（中央 C）：官方没有乐器预览，取最常见的基准音。
const PREVIEW_NOTE: f64 = 60.0;

/// 预览 kind：用当前目标乐器奏音符（钢琴键盘）。
const PREVIEW_KIND_NOTE: u32 = 0;
/// 预览 kind：击打指定号鼓。
const PREVIEW_KIND_DRUM: u32 = 1;
/// 预览 kind：用指定号乐器奏预览音符。
const PREVIEW_KIND_INSTRUMENT: u32 = 2;

impl Runtime {
    /// 比较各目标当前位置与上次记录：落笔且有位移时产出一条线段命令。
    pub(crate) fn record_pen_moves(&mut self) {
        if !self.flags.pen_enabled {
            return;
        }
        let snapshot: Vec<(
            String,
            f64,
            f64,
            Option<crate::engine::model::target::PenState>,
        )> = self
            .targets
            .iter()
            .map(|target| (target.id.clone(), target.x, target.y, target.pen.clone()))
            .collect();
        for (id, x, y, pen) in snapshot {
            if let Some((previous_x, previous_y)) = self.last_positions.get(&id).copied()
                && let Some(pen) = pen
                && pen.down
                && (previous_x != x || previous_y != y)
            {
                self.flags.pen_commands.push(PenCommand::stroke(
                    PenCommandKind::Line,
                    &id,
                    previous_x,
                    previous_y,
                    x,
                    y,
                    &pen,
                ));
            }
            self.last_positions.insert(id, (x, y));
        }
    }

    /// 产出一条播放声音命令。
    ///
    /// @param target_id - 发起播放的目标。
    /// @param name - 声音名或 1 基序号。
    /// @returns 播放时长（毫秒）；声音不存在为 0。
    pub(crate) fn start_sound(&mut self, target_id: &str, name: &str) -> f64 {
        let Some(target) = self.target(target_id) else {
            return 0.0;
        };
        let Some(index) = target.sound_index(name) else {
            return 0.0;
        };
        let Some(sound) = target.sounds.get(index) else {
            return 0.0;
        };
        let pitch = target.sound_effects.get("pitch").copied().unwrap_or(0.0);
        let pan = target.sound_effects.get("pan").copied().unwrap_or(0.0);
        let ratio = 2f64.powf((pitch / 10.0) / 12.0);
        let duration = if sound.rate > 0.0 {
            sound.sample_count / sound.rate * 1000.0 / ratio
        } else {
            0.0
        };
        self.flags.sound_commands.push(SoundCommand {
            kind: SoundCommandKind::Play,
            target_id: target_id.to_string(),
            sound_name: sound.name.clone(),
            md5ext: sound.md5ext.clone(),
            volume: target.volume,
            pitch,
            pan,
        });
        duration
    }

    /// 产出一条击打鼓命令（官方 `_playDrumNum`）：无变调、无释放包络。
    ///
    /// @param target_id - 发起播放的目标。
    /// @param drum_index - 0 基鼓下标。
    /// @param duration_ms - 积木的节拍时长（毫秒）；鼓采样按自然长度播完。
    pub(crate) fn play_drum(&mut self, target_id: &str, drum_index: usize, duration_ms: f64) {
        let Some(target) = self.target(target_id) else {
            return;
        };
        let command = build_drum_command(target_id, target.volume / 100.0, drum_index, duration_ms);
        self.flags.music_commands.push(command);
    }

    /// 产出一条演奏音符命令（官方 `_playNote`）：当前乐器选样 + 变调 +
    /// 释放包络时长。
    ///
    /// @param target_id - 发起播放的目标。
    /// @param note - 已夹取的音高（MIDI 号）。
    /// @param duration_ms - 发声时长（毫秒，不含释放）。
    pub(crate) fn play_note(&mut self, target_id: &str, note: f64, duration_ms: f64) {
        let Some(target) = self.target(target_id) else {
            return;
        };
        let command = build_note_command(
            target_id,
            target.volume / 100.0,
            target.music_instrument,
            note,
            duration_ms,
        );
        self.flags.music_commands.push(command);
    }

    /// 编辑器预览：产出一条 music 命令，但**不进入**帧命令队列。
    ///
    /// 语义对齐 master 的字段预览：钢琴键盘走 `_playNoteForPicker` →
    /// `_playNote(util, note, 0.25)`，`0.25` 是**秒**，不随 tempo 换算；鼓与
    /// 乐器下拉在官方 GUI 没有预览，时长沿用同一个 250 毫秒（鼓本就按采样
    /// 自然长度播完，`durationMs` 只是协议上的占位）。
    ///
    /// @param target_id - 预览发起的目标（决定音量与 kind 0 的乐器）。
    /// @param kind - 0 用当前乐器奏音符 / 1 击鼓 / 2 用指定乐器奏预览音符。
    /// @param value - 音符号（kind 0）或鼓 / 乐器 1 基序号（kind 1 / 2）。
    /// @returns 命令；扩展未启用、目标不存在或 kind 非法为 `None`。
    pub(crate) fn music_preview_command(
        &self,
        target_id: &str,
        kind: u32,
        value: f64,
    ) -> Option<MusicCommand> {
        if !self.flags.music_enabled {
            return None;
        }
        let target = self.target(target_id)?;
        let volume = target.volume / 100.0;
        match kind {
            // 音高与积木入口同口径夹取（官方钢琴选器自身限域，这里是边界）。
            PREVIEW_KIND_NOTE => Some(build_note_command(
                target_id,
                volume,
                target.music_instrument,
                music::clamp_note(value),
                PREVIEW_DURATION_MS,
            )),
            // 菜单值归一走 drum_index / instrument_index：越界环绕与积木一致。
            PREVIEW_KIND_DRUM => Some(build_drum_command(
                target_id,
                volume,
                music::drum_index(value),
                PREVIEW_DURATION_MS,
            )),
            PREVIEW_KIND_INSTRUMENT => Some(build_note_command(
                target_id,
                volume,
                music::instrument_index(value),
                PREVIEW_NOTE,
                PREVIEW_DURATION_MS,
            )),
            _ => None,
        }
    }

    /// 是否碰到某个目标（按外接框近似；官方按像素形状）。
    ///
    /// @param target_id - 发起判定的目标。
    /// @param name - `_edge_` / `_mouse_` / 角色名。
    /// @returns 判定结果；目标没有造型尺寸时恒假。
    pub(crate) fn is_touching(&self, target_id: &str, name: &str) -> bool {
        let Some(bounds) = self.target(target_id).and_then(Target::visual_bounds) else {
            return false;
        };
        match name {
            "_edge_" => {
                bounds.left < -240.0
                    || bounds.right > 240.0
                    || bounds.top > 180.0
                    || bounds.bottom < -180.0
            }
            "_mouse_" => {
                self.flags.mouse_x >= bounds.left
                    && self.flags.mouse_x <= bounds.right
                    && self.flags.mouse_y >= bounds.bottom
                    && self.flags.mouse_y <= bounds.top
            }
            _ => {
                let Some(other) = self
                    .targets
                    .iter()
                    .find(|target| !target.is_stage && target.name == name)
                    .and_then(Target::visual_bounds)
                else {
                    return false;
                };
                bounds.left <= other.right
                    && bounds.right >= other.left
                    && bounds.bottom <= other.top
                    && bounds.top >= other.bottom
            }
        }
    }

    /// 按菜单名解析目标坐标：`_mouse_` 取注入的鼠标位置，其余按角色名。
    ///
    /// @param name - 目标名。
    /// @returns 坐标；找不到为 `None`。
    pub(crate) fn position_of(&mut self, name: &str) -> Option<(f64, f64)> {
        if name == "_mouse_" {
            return Some((self.flags.mouse_x, self.flags.mouse_y));
        }
        if name == "_random_" {
            // 官方：舞台尺寸内取整（`Math.round(stageWidth * (random - 0.5))`）。
            let x = (STAGE_WIDTH * (self.flags.next_random() - 0.5)).round();
            let y = (STAGE_HEIGHT * (self.flags.next_random() - 0.5)).round();
            return Some((x, y));
        }
        if name.starts_with('_') {
            return None;
        }
        self.targets
            .iter()
            .find(|target| target.name == name)
            .map(|target| (target.x, target.y))
    }

    /// 宿主登记造型尺寸（渲染器解码图片后回填）。
    ///
    /// @param md5ext - 素材键。
    /// @param width - 物理像素宽。
    /// @param height - 物理像素高。
    pub fn set_costume_size(&mut self, md5ext: &str, width: f64, height: f64) {
        for target in &mut self.targets {
            for costume in &mut target.costumes {
                if costume.md5ext == md5ext {
                    costume.width = width;
                    costume.height = height;
                }
            }
        }
    }

    /// 推进一步滑行：首拍记状态并让出，中途插值，到时落点并前进。
    ///
    /// @param index - 线程下标。
    /// @param duration_ms - 总时长（毫秒）。
    /// @param end_x - 终点 X。
    /// @param end_y - 终点 Y。
    pub(crate) fn run_glide(&mut self, index: usize, duration_ms: f64, end_x: f64, end_y: f64) {
        let now = self.flags.now_ms;
        let pc = self.threads[index].pc;
        let target_id = self.threads[index].target_id.clone();
        let existing = self.threads[index]
            .glide
            .as_ref()
            .filter(|glide| glide.pc == pc)
            .cloned();
        match existing {
            Some(glide) => {
                let elapsed = now - glide.start_ms;
                if elapsed < glide.duration_ms {
                    let frac = (elapsed / glide.duration_ms).clamp(0.0, 1.0);
                    let position_x = glide.start_x + frac * (glide.end_x - glide.start_x);
                    let position_y = glide.start_y + frac * (glide.end_y - glide.start_y);
                    if let Some(target) = self.targets.iter_mut().find(|t| t.id == target_id) {
                        target.set_xy(position_x, position_y);
                    }
                    self.threads[index].yielded = true;
                } else {
                    if let Some(target) = self.targets.iter_mut().find(|t| t.id == target_id) {
                        target.set_xy(glide.end_x, glide.end_y);
                    }
                    self.threads[index].glide = None;
                    self.threads[index].pc += 1;
                }
            }
            None => {
                if duration_ms <= 0.0 {
                    if let Some(target) = self.targets.iter_mut().find(|t| t.id == target_id) {
                        target.set_xy(end_x, end_y);
                    }
                    self.threads[index].pc += 1;
                } else {
                    let (start_x, start_y) = self
                        .target(&target_id)
                        .map(|target| (target.x, target.y))
                        .unwrap_or((0.0, 0.0));
                    self.threads[index].glide = Some(GlideState {
                        pc,
                        start_ms: now,
                        start_x,
                        start_y,
                        end_x,
                        end_y,
                        duration_ms,
                    });
                    self.threads[index].yielded = true;
                }
            }
        }
    }

    /// 官方 `sensing_of` 的属性读取。
    ///
    /// @param property - 属性名（`x position` / `backdrop #` / 变量名…）。
    /// @param object - 目标名；`_stage_` 表示舞台。
    /// @returns 属性值；目标不存在或属性未知为 0。
    pub(crate) fn attribute_of(&self, property: &str, object: &str) -> Value {
        let target = if object == "_stage_" {
            self.targets.iter().find(|target| target.is_stage)
        } else {
            self.targets.iter().find(|target| target.name == object)
        };
        let Some(target) = target else {
            return Value::Num(0.0);
        };
        if target.is_stage {
            match property {
                "background #" | "backdrop #" => {
                    return Value::Num(target.current_costume as f64 + 1.0);
                }
                "backdrop name" => {
                    return target
                        .current_costume()
                        .map(|costume| Value::Str(costume.name.clone()))
                        .unwrap_or_else(|| Value::Num(0.0));
                }
                "volume" => return Value::Num(target.volume),
                _ => {}
            }
        } else {
            match property {
                "x position" => return Value::Num(target.x),
                "y position" => return Value::Num(target.y),
                "direction" => return Value::Num(target.direction),
                "costume #" => return Value::Num(target.current_costume as f64 + 1.0),
                "costume name" => {
                    return target
                        .current_costume()
                        .map(|costume| Value::Str(costume.name.clone()))
                        .unwrap_or_else(|| Value::Num(0.0));
                }
                "size" => return Value::Num(target.size),
                "volume" => return Value::Num(target.volume),
                _ => {}
            }
        }
        target
            .lookup_variable_by_name(property)
            .unwrap_or(Value::Num(0.0))
    }

    /// 求值一组实参。
    pub(crate) fn eval_args(
        &mut self,
        args: &[(String, Expr)],
        target_id: &str,
    ) -> Vec<(String, Value)> {
        let mut out = Vec::with_capacity(args.len());
        for (name, expr) in args {
            let value = self.eval(expr, target_id);
            out.push((name.clone(), value));
        }
        out
    }

    /// 求值表达式。
    pub(crate) fn eval(&mut self, expr: &Expr, target_id: &str) -> Value {
        match expr {
            Expr::Lit(value) => value.clone(),
            Expr::Param(name) => {
                // 官方只在"最近一个有参数表的帧"里找：找到即返回，找不到给空串。
                if let Some(frame) = self
                    .threads
                    .get(self.active_thread)
                    .and_then(|thread| thread.call_stack.last())
                {
                    return frame
                        .params
                        .get(name)
                        .cloned()
                        .unwrap_or_else(|| Value::str(""));
                }
                Value::str("")
            }
            Expr::Var(id) => self
                .target(target_id)
                .and_then(|target| target.lookup_variable(id))
                .unwrap_or(Value::Num(0.0)),
            Expr::DistanceTo { to } => {
                let name = self.eval(to, target_id).to_string_value();
                let (target_x, target_y) = self.position_of(&name).unwrap_or((0.0, 0.0));
                match self.target(target_id) {
                    Some(target) if target.is_stage => Value::Num(10000.0),
                    Some(target) => {
                        let dx = target.x - target_x;
                        let dy = target.y - target_y;
                        Value::Num((dx * dx + dy * dy).sqrt())
                    }
                    None => Value::Num(0.0),
                }
            }
            Expr::TouchingObject { object } => {
                let name = self.eval(object, target_id).to_string_value();
                Value::Bool(self.is_touching(target_id, &name))
            }
            Expr::Of { property, object } => {
                let property = self.eval(property, target_id).to_string_value();
                let object = self.eval(object, target_id).to_string_value();
                self.attribute_of(&property, &object)
            }
            Expr::Call { op, args, .. } => {
                let values = self.eval_args(args, target_id);
                let call_args = Args::new(values);
                let (value, unknown) = {
                    let Runtime { targets, flags, .. } = self;
                    match targets.iter_mut().find(|target| target.id == target_id) {
                        Some(target) => {
                            let value = primitives::call(op, &call_args, target, flags);
                            (value, flags.unknown_opcode.take().is_some())
                        }
                        None => (Value::Num(0.0), false),
                    }
                };
                if unknown {
                    self.call_extension(op, &call_args, target_id)
                        .unwrap_or(value)
                } else {
                    value
                }
            }
        }
    }
}

/// 构造一条击打鼓命令（官方 `_playDrumNum`）：采样键 `drums/<file>`，
/// 倍速恒 1，无释放包络；鼓按采样自然长度播完。
///
/// @param target_id - 发起播放的目标。
/// @param volume - 音量增益（目标音量 / 100）。
/// @param drum_index - 0 基鼓下标。
/// @param duration_ms - 积木的节拍时长（毫秒），协议占位。
fn build_drum_command(
    target_id: &str,
    volume: f64,
    drum_index: usize,
    duration_ms: f64,
) -> MusicCommand {
    MusicCommand {
        kind: MusicCommandKind::Drum,
        target_id: target_id.to_string(),
        sample: format!("drums/{}", music::DRUMS[drum_index].file_name),
        playback_rate: 1.0,
        volume,
        duration_ms,
        release_ms: 0.0,
    }
}

/// 构造一条演奏音符命令（官方 `_playNote`）：按乐器选样 + 变调比 +
/// 释放包络时长。
///
/// @param target_id - 发起播放的目标。
/// @param volume - 音量增益（目标音量 / 100）。
/// @param instrument_index - 0 基乐器下标。
/// @param note - 音高（MIDI 号）。
/// @param duration_ms - 发声时长（毫秒，不含释放）。
fn build_note_command(
    target_id: &str,
    volume: f64,
    instrument_index: usize,
    note: f64,
    duration_ms: f64,
) -> MusicCommand {
    let instrument = &music::INSTRUMENTS[instrument_index];
    let sample_index = music::sample_index_for_note(note, instrument.samples);
    let sample_note = instrument.samples[sample_index];
    MusicCommand {
        kind: MusicCommandKind::Note,
        target_id: target_id.to_string(),
        sample: format!("instruments/{}/{}", instrument.dir, sample_note),
        playback_rate: music::playback_rate(note, f64::from(sample_note)),
        volume,
        duration_ms,
        release_ms: instrument.release_seconds() * 1000.0,
    }
}

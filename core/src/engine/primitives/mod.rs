//! 原语：叶子行为，逐条移植 scratch-vm `src/blocks/scratch3_*.js`。
//!
//! 原语不关心"怎么走到这块积木"：调用方给实参、目标与端上状态，原语只
//! 做这一块积木的事。控制流（repeat / forever / if）不在这里，它们在
//! `compiler` 里展开成指令。

pub mod color;
pub mod data;
pub mod looks;
pub mod motion;
pub mod music;
pub mod pen;
pub mod sensing;
pub mod sound;

use crate::engine::model::target::Target;
use crate::engine::value::Value;

/// 一次原语调用的实参。
#[derive(Clone, Debug, Default)]
pub struct Args {
    entries: Vec<(String, Value)>,
}

impl Args {
    /// 构造实参表。
    ///
    /// @param entries - (名字, 值) 列表。
    /// @returns 实参表。
    pub fn new(entries: Vec<(String, Value)>) -> Self {
        Self { entries }
    }

    /// 遍历实参（扩展宿主编码用）。
    ///
    /// @returns (名字, 值) 切片。
    pub fn entries(&self) -> &[(String, Value)] {
        &self.entries
    }

    /// 取实参；缺失时按 Scratch 惯例给 0。
    ///
    /// @param name - 实参名。
    /// @returns 值。
    pub fn get(&self, name: &str) -> Value {
        self.entries
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.clone())
            .unwrap_or(Value::Num(0.0))
    }
}

/// 声音命令的类别。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SoundCommandKind {
    /// 播放一个声音。
    Play,
    /// 停止全部声音。
    StopAll,
}

/// 一条声音命令：核心只产出命令，播放由宿主音频引擎完成。
#[derive(Clone, Debug)]
pub struct SoundCommand {
    /// 类别。
    pub kind: SoundCommandKind,
    /// 发起播放的目标。
    pub target_id: String,
    /// 声音名。
    pub sound_name: String,
    /// 素材键。
    pub md5ext: String,
    /// 音量（0..100）。
    pub volume: f64,
    /// 音高效果（-360..360）。
    pub pitch: f64,
    /// 声像效果（-100..100）。
    pub pan: f64,
}

/// 画笔绘制命令的类别。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PenCommandKind {
    /// 点。
    Dot,
    /// 线段。
    Line,
    /// 清空。
    Clear,
    /// 图章：把目标当前造型的姿态交宿主栅格化进画笔层（帧 v12）。
    ///
    /// 官方 `penStamp` 直接把 drawable 画进画笔皮肤，图章与笔迹同层、
    /// 按调用顺序合成；核心没有皮肤像素，改为携带姿态由宿主还原。
    Stamp,
}

/// 一条音乐命令的类别。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum MusicCommandKind {
    /// 击打一面鼓（无变调、无释放包络）。
    Drum,
    /// 用当前乐器演奏一个音符（带变调与释放包络）。
    Note,
}

/// 一条音乐命令：核心只产出命令，采样播放由宿主音频引擎完成。
///
/// 与 [`SoundCommand`] 独立：music 不参与「停止所有声音」与红旗停止。
#[derive(Clone, Debug)]
pub struct MusicCommand {
    /// 类别。
    pub kind: MusicCommandKind,
    /// 发起播放的目标。
    pub target_id: String,
    /// 采样键（相对 `music/` 资源根，如 `drums/1-snare`、`instruments/1-piano/60`）。
    pub sample: String,
    /// 变调比（`playbackRate`）；鼓恒为 1。
    pub playback_rate: f64,
    /// 音量增益 0..1（目标音量 / 100）。
    pub volume: f64,
    /// 发声时长（毫秒，不含释放包络）。
    pub duration_ms: f64,
    /// 释放包络时长（毫秒）；鼓为 0。
    pub release_ms: f64,
}

/// 一条画笔绘制命令：核心只产出命令，真正画由宿主渲染器完成。
///
/// `Stamp` 之外的类别只用公共字段；`Stamp` 复用 `target_id` 与 `x1`/`y1`
/// 携带盖章位置，其余公共字段写 0，姿态字段见各自文档。
#[derive(Clone, Debug, PartialEq)]
pub struct PenCommand {
    /// 类别。
    pub kind: PenCommandKind,
    /// 出笔的目标。
    pub target_id: String,
    /// 起点；`Stamp` 时为盖章的舞台坐标 X / Y。
    pub x1: f64,
    /// 起点。
    pub y1: f64,
    /// 终点。
    pub x2: f64,
    /// 终点。
    pub y2: f64,
    /// 笔迹粗细。
    pub diameter: f64,
    /// RGBA（0..1）。
    pub color: [f64; 4],
    /// `Stamp` 专有：盖章时的造型素材键；其余类别为空串。
    pub costume_md5: String,
    /// `Stamp` 专有：盖章时的方向（度）。
    pub direction: f64,
    /// `Stamp` 专有：盖章时的大小（百分比）。
    pub size: f64,
    /// `Stamp` 专有：盖章时的旋转风格（官方字符串）；宿主据此按与角色
    /// 渲染相同的规则处理旋转与「左右翻转」镜像。
    pub rotation_style: String,
    /// `Stamp` 专有：盖章时的 ghost 效果（0..100，透明度）。
    pub ghost: f64,
    /// `Stamp` 专有：盖章时的 brightness 效果（-100..100）。
    ///
    /// 其余图形特效（fisheye / whirl 等）官方的画笔层只拷贝最终像素、
    /// 本实现的显示列表本就只携带这两项，因此图章保持同样的字段集，
    /// 不额外进图章（已知偏差，见 master-parity §5）。
    pub brightness: f64,
}

impl PenCommand {
    /// 构造一条线段 / 点命令（点用同一个起点终点）。
    ///
    /// @param kind - 类别。
    /// @param target_id - 目标 ID。
    /// @param x1 - 起点 X。
    /// @param y1 - 起点 Y。
    /// @param x2 - 终点 X。
    /// @param y2 - 终点 Y。
    /// @param pen - 画笔状态（提供粗细与颜色）。
    /// @returns 命令。
    pub fn stroke(
        kind: PenCommandKind,
        target_id: &str,
        x1: f64,
        y1: f64,
        x2: f64,
        y2: f64,
        pen: &crate::engine::model::target::PenState,
    ) -> Self {
        Self {
            kind,
            target_id: target_id.to_string(),
            x1,
            y1,
            x2,
            y2,
            diameter: pen.size,
            color: pen_color4f(pen),
            costume_md5: String::new(),
            direction: 0.0,
            size: 0.0,
            rotation_style: String::new(),
            ghost: 0.0,
            brightness: 0.0,
        }
    }

    /// 构造一条图章命令：在调用瞬间抓取目标的姿态快照。
    ///
    /// 快照独立于目标之后的变化（移动、换造型、改特效），与官方
    /// `penStamp` 拷贝 drawable 当前渲染结果的时机一致。隐藏的目标也
    /// 盖章（官方 `ignoreVisibility: true`），由调用方判断。
    ///
    /// @param target - 发起盖章的角色。
    /// @returns 命令；舞台或没有造型时为 `None`。
    pub fn stamp(target: &crate::engine::model::target::Target) -> Option<Self> {
        if target.is_stage {
            return None;
        }
        let costume_md5 = target.current_costume()?.md5ext.clone();
        Some(Self {
            kind: PenCommandKind::Stamp,
            target_id: target.id.clone(),
            x1: target.x,
            y1: target.y,
            x2: 0.0,
            y2: 0.0,
            diameter: 0.0,
            color: [0.0, 0.0, 0.0, 0.0],
            costume_md5,
            direction: target.direction,
            size: target.size,
            rotation_style: target.rotation_style.clone(),
            ghost: target.effects.get("ghost").copied().unwrap_or(0.0),
            brightness: target.effects.get("brightness").copied().unwrap_or(0.0),
        })
    }
}

/// 画笔状态 → RGBA（官方 `_updatePenColor`：HSV 转 RGB，透明度取反）。
///
/// @param pen - 画笔状态。
/// @returns `[r, g, b, a]`，各分量 0..1。
pub fn pen_color4f(pen: &crate::engine::model::target::PenState) -> [f64; 4] {
    let rgb = hsv_to_rgb(
        pen.color * 360.0 / 100.0,
        pen.saturation / 100.0,
        pen.brightness / 100.0,
    );
    [
        rgb.0 as f64 / 255.0,
        rgb.1 as f64 / 255.0,
        rgb.2 as f64 / 255.0,
        (100.0 - pen.transparency) / 100.0,
    ]
}

/// HSV → RGB（逐行移植官方 `Color.hsvToRgb`，含向下取整）。
///
/// @param h - 色相（度）。
/// @param s - 饱和度 0..1。
/// @param v - 亮度 0..1。
/// @returns `(r, g, b)`，各分量 0..255。
pub(crate) fn hsv_to_rgb(h: f64, s: f64, v: f64) -> (u8, u8, u8) {
    let mut h = h % 360.0;
    if h < 0.0 {
        h += 360.0;
    }
    let s = s.clamp(0.0, 1.0);
    let v = v.clamp(0.0, 1.0);
    let i = (h / 60.0).floor();
    let f = h / 60.0 - i;
    let p = v * (1.0 - s);
    let q = v * (1.0 - s * f);
    let t = v * (1.0 - s * (1.0 - f));
    let (r, g, b) = match i as i64 {
        1 => (q, v, p),
        2 => (p, v, t),
        3 => (p, q, v),
        4 => (t, p, v),
        5 => (v, p, q),
        _ => (v, t, p),
    };
    (
        (r * 255.0).floor() as u8,
        (g * 255.0).floor() as u8,
        (b * 255.0).floor() as u8,
    )
}

/// 端上状态：重绘请求、是否有渲染器、当前时刻。
/// 颜色侦测回调：目标、颜色 1、颜色 2（单色为 0）、容差。
pub type ColorProbe = fn(&crate::engine::model::target::Target, u32, u32, u8) -> bool;

#[derive(Clone, Debug)]
pub struct Flags {
    /// 本拍是否已有重绘请求。
    pub redraw_requested: bool,
    /// 是否接入了渲染器（未接入时视觉类积木不请求重绘，与官方一致）。
    pub has_renderer: bool,
    /// 作品是否启用了画笔扩展。
    pub pen_enabled: bool,
    /// 作品是否启用了音乐扩展。
    pub music_enabled: bool,
    /// 当前演奏速度（bpm）；运行期状态，初值取舞台的 `Target.tempo`，
    /// 不回写项目 JSON（与变量的运行期值一致）。
    pub tempo: f64,
    /// 当前时刻（毫秒），由调度器注入。
    pub now_ms: f64,
    /// 最近一次未实现的原语（诊断用）。
    pub unknown_opcode: Option<String>,
    /// 项目计时器起点（毫秒）；绿旗时重置。
    pub timer_start_ms: f64,
    /// 本拍产生的画笔命令（帧里带给宿主）。
    pub pen_commands: Vec<PenCommand>,
    /// 下一帧是否为全量列表快照（帧 v12）。
    ///
    /// 工程加载（新运行时）与绿旗时置 `true`：宿主侧可能还没有列表内容
    /// （或刚被重置），全量输出所有列表（含空表）；编码后由帧编码器清掉。
    pub lists_full: bool,
    /// 宿主颜色侦测（touching color / color is touching color）。
    pub color_probe: Option<ColorProbe>,
    /// 最近一次回答（`sensing_answer`）。
    pub answer: String,
    /// 正在等待回答的问题；没有为 `None`。
    pub question: Option<String>,
    /// 宿主是否已经给出回答（下一拍恢复线程）。
    pub answer_ready: bool,
    /// 鼠标在舞台上的 X（默认原点，与官方无输入时一致）。
    pub mouse_x: f64,
    /// 鼠标在舞台上的 Y。
    pub mouse_y: f64,
    /// 鼠标是否按下。
    pub mouse_down: bool,
    /// 宿主注入的麦克风响度（0–100）；-1 表示未接线（无麦克风）。
    pub loudness: f64,
    /// 本地时区相对 UTC 的偏移（分钟，东八区为 480）。
    pub timezone_offset_min: i32,
    /// 随机源状态；由宿主可选用 `tesslo_seed_random` 覆盖。
    pub random_state: u64,
    /// 本拍产生的声音命令（帧里带给宿主）。
    pub sound_commands: Vec<SoundCommand>,
    /// 本拍产生的音乐命令（帧里带给宿主；独立段，不随「停止所有声音」清空）。
    pub music_commands: Vec<MusicCommand>,
    /// Scratch 2 计数器（`control_*_counter`）。
    pub counter: f64,
}

impl Default for Flags {
    fn default() -> Self {
        Self {
            redraw_requested: false,
            pen_enabled: false,
            music_enabled: false,
            tempo: crate::engine::music::DEFAULT_TEMPO,
            has_renderer: true,
            now_ms: 0.0,
            unknown_opcode: None,
            timer_start_ms: 0.0,
            pen_commands: Vec::new(),
            lists_full: true,
            color_probe: None,
            answer: String::new(),
            question: None,
            answer_ready: false,
            mouse_x: 0.0,
            mouse_y: 0.0,
            mouse_down: false,
            loudness: -1.0,
            timezone_offset_min: 0,
            random_state: 0x9E37_79B9_7F4A_7C15,
            sound_commands: Vec::new(),
            music_commands: Vec::new(),
            counter: 0.0,
        }
    }
}

impl Flags {
    /// 取一个 [0, 1) 的随机数（xorshift64*）。
    ///
    /// @returns 伪随机数。
    pub fn next_random(&mut self) -> f64 {
        let mut state = self.random_state.max(1);
        state ^= state >> 12;
        state ^= state << 25;
        state ^= state >> 27;
        self.random_state = state;
        let value = state.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 11;
        value as f64 / (1u64 << 53) as f64
    }
}

/// 执行一个叶子原语。
///
/// @param op - opcode（如 `motion_movesteps`）。
/// @param args - 实参。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 原语返回值；无返回值的积木为 0。
pub fn call(op: &str, args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    match op {
        // 运动
        "motion_movesteps" => motion::move_steps(args, target, flags),
        "motion_turnright" => motion::turn_right(args, target, flags),
        "motion_turnleft" => motion::turn_left(args, target, flags),
        "motion_gotoxy" => motion::go_to_xy(args, target, flags),
        "motion_ifonedgebounce" => motion::if_on_edge_bounce(args, target, flags),
        "motion_changexby" => motion::change_x_by(args, target, flags),
        "motion_setx" => motion::set_x(args, target, flags),
        "motion_changeyby" => motion::change_y_by(args, target, flags),
        "motion_sety" => motion::set_y(args, target, flags),
        "motion_pointindirection" => motion::point_in_direction(args, target, flags),
        "motion_setrotationstyle" => motion::set_rotation_style(args, target, flags),
        "motion_align_scene"
        | "motion_scroll_right"
        | "motion_scroll_up"
        | "motion_xscroll"
        | "motion_yscroll" => Value::Num(0.0),
        "motion_xposition" => Value::Num(target.x),
        "motion_yposition" => Value::Num(target.y),
        "motion_direction" => Value::Num(target.direction),

        // 外观
        "looks_say" => looks::say(args, target, flags),
        "looks_think" => looks::think(args, target, flags),
        "looks_switchcostumeto" => looks::switch_costume(args, target, flags),
        "looks_nextcostume" => looks::next_costume(args, target, flags),
        "looks_show" => looks::show(args, target, flags),
        "looks_hide" => looks::hide(args, target, flags),
        "looks_setsizeto" => looks::set_size(args, target, flags),
        "looks_changesizeby" => looks::change_size(args, target, flags),
        "looks_costumenumbername" => looks::costume_number_name(args, target),
        "looks_seteffectto" => looks::set_effect(args, target, flags),
        "looks_changeeffectby" => looks::change_effect(args, target, flags),
        "looks_cleargraphiceffects" => looks::clear_effects(args, target, flags),
        "looks_size" => looks::get_size(args, target),
        "looks_backdropnumbername" => looks::backdrop_number_name(args, target),
        // Scratch 1.4 遗留积木：官方与 master 均为 no-op，保持一致。
        "looks_setstretchto" | "looks_changestretchby" | "looks_hideallsprites" => Value::Num(0.0),
        "pen_penDown" => pen::pen_down(args, target, flags),
        "pen_penUp" => pen::pen_up(args, target, flags),
        "pen_clear" => pen::pen_clear(args, target, flags),
        "pen_stamp" => pen::stamp(args, target, flags),
        "pen_setPenSizeTo" => pen::set_pen_size(args, target, flags),
        "pen_changePenSizeBy" => pen::change_pen_size(args, target, flags),
        "pen_setPenColorToColor" => pen::set_pen_color_to_color(args, target, flags),
        "pen_setPenColorParamTo" => pen::set_pen_color_param(args, target, flags),
        "pen_changePenColorParamBy" => pen::change_pen_color_param(args, target, flags),
        "pen_setPenShadeToNumber" => pen::set_pen_shade_to_number(args, target, flags),
        "pen_changePenShadeBy" => pen::change_pen_shade_by(args, target, flags),
        "pen_setPenHueToNumber" => pen::set_pen_hue_to_number(args, target, flags),
        "pen_changePenHueBy" => pen::change_pen_hue_by(args, target, flags),

        // 音乐（扩展门控在各原语内判断，未启用时按未知积木语义 no-op）
        "music_setInstrument" => music::set_instrument(args, target, flags),
        "music_midiSetInstrument" => music::midi_set_instrument(args, target, flags),
        "music_setTempo" => music::set_tempo(args, target, flags),
        "music_changeTempo" => music::change_tempo(args, target, flags),
        "music_getTempo" => music::get_tempo(args, target, flags),
        // 菜单块兜底：返回字段值（与 sound_sounds_menu 一致，非 shadow 也不落到宿主）。
        "music_menu_DRUM" => Value::Str(args.get("DRUM").to_string_value()),
        "music_menu_INSTRUMENT" => Value::Str(args.get("INSTRUMENT").to_string_value()),

        // 数据
        "data_setvariableto" => data::set_variable_to(args, target),
        "data_changevariableby" => data::change_variable_by(args, target),
        "data_variable" => data::variable_value(args, target),
        // 监视器显隐：R0 不建模监视器，按官方"无副作用"处理。
        "data_showvariable" | "data_hidevariable" => Value::Num(0.0),
        "data_showlist" | "data_hidelist" => Value::Num(0.0),
        "data_addtolist" => data::list_add(args, target),
        "data_deleteoflist" => data::list_delete(args, target),
        "data_deletealloflist" => data::list_delete_all(args, target),
        "data_insertatlist" => data::list_insert(args, target),
        "data_replaceitemoflist" => data::list_replace(args, target),
        "data_itemoflist" => data::list_item(args, target),
        "data_itemnumoflist" => data::list_item_num(args, target),
        "data_lengthoflist" => data::list_length(args, target),
        "data_listcontents" => data::list_contents(args, target),
        "data_listcontainsitem" => data::list_contains(args, target),
        "operator_random" => data::random(args, flags),

        // 侦测
        "sensing_current" => sensing::current(args, target, flags),
        "sensing_dayssince2000" => sensing::days_since_2000(args, target, flags),
        "sensing_loudness" => sensing::loudness(args, target, flags),
        "sensing_loud" => sensing::loud(args, target, flags),
        "sensing_online" => Value::Bool(false),
        "sensing_userid" => Value::Num(0.0),
        "sensing_setdragmode" => sensing::set_drag_mode(args, target),
        "sound_sounds_menu" => Value::Str(args.get("SOUND_MENU").to_string_value()),
        "sound_beats_menu" => Value::Str(args.get("BEATS").to_string_value()),
        "sound_effects_menu" => Value::Str(args.get("EFFECT").to_string_value()),
        "sound_seteffectto" => sound::set_effect(args, target),
        "sound_changeeffectby" => sound::change_effect(args, target),
        "sound_cleareffects" => sound::clear_effects(args, target),
        "sound_volume" => sound::volume(args, target),
        "sound_setvolumeto" => sound::set_volume(args, target),
        "sound_changevolumeby" => sound::change_volume(args, target),
        "sensing_timer" => sensing::timer(args, target, flags),
        "sensing_touchingcolor" => sensing::touching_color(args, target, flags),
        "sensing_coloristouchingcolor" => sensing::color_is_touching_color(args, target, flags),
        "sensing_resettimer" => sensing::reset_timer(args, target, flags),
        "sensing_username" => sensing::username(args, target, flags),
        "sensing_answer" => sensing::answer(args, target, flags),
        "sensing_mousex" => sensing::mouse_x(args, target, flags),
        "sensing_mousey" => sensing::mouse_y(args, target, flags),
        "sensing_mousedown" => sensing::mouse_down(args, target, flags),
        "sensing_keypressed" => sensing::key_pressed(args, target, flags),
        "event_whengreaterthan" => sensing::when_greater_than(args, target, flags),
        // 触碰判定需要渲染器形状，headless 下恒假（与官方无渲染器时一致）。
        "event_whentouchingobject" => Value::Bool(false),

        // 运算
        "operator_add" | "operators_add" => data::add(args),
        "operator_subtract" | "operators_subtract" => data::subtract(args),
        "operator_multiply" | "operators_multiply" => data::multiply(args),
        "operator_divide" | "operators_divide" => data::divide(args),
        "operator_lt" | "operators_lt" => data::less_than(args),
        "operator_gt" | "operators_gt" => data::greater_than(args),
        "operator_equals" | "operators_equals" => data::equals(args),
        "operator_and" | "operators_and" => data::and(args),
        "operator_or" | "operators_or" => data::or(args),
        "operator_not" | "operators_not" => data::not(args),
        "operator_join" | "operators_join" => data::join(args),
        "operator_mod" | "operators_mod" => data::modulo(args),
        "operator_round" | "operators_round" => data::round(args),
        "operator_mathop" | "operators_mathop" => data::mathop(args),
        "operator_letter_of" | "operators_letter_of" => data::letter_of(args),
        "operator_length" | "operators_length" => data::length_of(args),
        "operator_contains" | "operators_contains" => data::contains(args),

        "control_get_counter" => Value::Num(flags.counter),
        "control_incr_counter" => {
            flags.counter += 1.0;
            Value::Num(flags.counter)
        }
        "control_clear_counter" => {
            flags.counter = 0.0;
            Value::Num(0.0)
        }

        other => {
            flags.unknown_opcode = Some(other.to_string());
            Value::Num(0.0)
        }
    }
}

/// 视觉类积木的重绘语义：只有接了渲染器且目标可见时才请求重绘。
///
/// 与 scratch-vm `RenderedTarget.setXY` / `setDirection` 的无渲染器分支
/// 保持一致——差分测试两侧都不接渲染器时，行为必须相同。
///
/// @param target - 目标。
/// @param flags - 端上状态。
pub(crate) fn request_redraw_if_visible(target: &Target, flags: &mut Flags) {
    if flags.has_renderer && target.visible {
        flags.redraw_requested = true;
    }
}

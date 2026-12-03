//! 由 `mod.rs` 拆分出来。

use super::*;

/// 表达式：只在求值时用，不单独计步。
#[derive(Clone, Debug)]
pub enum Expr {
    /// 字面量。
    Lit(Value),
    /// 变量引用。
    Var(String),
    /// 自定义积木参数（按参数名在线程调用栈里查）。
    Param(String),
    /// `sensing_distanceto`：到某目标的距离（需要运行时按名字找目标）。
    DistanceTo {
        /// 目标名表达式。
        to: Box<Expr>,
    },
    /// `sensing_touchingobject`：是否碰到目标（需要运行时按名字找目标）。
    TouchingObject {
        /// 目标名表达式（`_mouse_` / `_edge_` / 角色名）。
        object: Box<Expr>,
    },
    /// `sensing_of`：读取某目标的属性（需要运行时按名字找目标）。
    Of {
        /// 属性名表达式。
        property: Box<Expr>,
        /// 目标名表达式（`_stage_` 表示舞台）。
        object: Box<Expr>,
    },
    /// 报告器积木。
    Call {
        /// opcode。
        op: String,
        /// 实参。
        args: Vec<(String, Expr)>,
        /// 源块 ID。
        block: String,
    },
}

/// 指令。
#[derive(Clone, Debug)]
pub enum Instr {
    /// 执行一个叶子原语（一步）。
    Call {
        /// opcode。
        op: String,
        /// 实参。
        args: Vec<(String, Expr)>,
        /// 源块 ID（发光用）。
        block: String,
    },
    /// 条件为假时跳转。
    JumpIfFalse {
        /// 条件。
        cond: Expr,
        /// 目标下标。
        target: usize,
    },
    /// 条件为真时跳转。
    JumpIfTrue {
        /// 条件。
        cond: Expr,
        /// 目标下标。
        target: usize,
    },
    /// 无条件跳转。
    Jump(usize),
    /// 压入重复计数。
    RepeatBegin {
        /// 次数。
        times: Expr,
    },
    /// 检查并消耗一次重复计数；为 0 时弹栈并跳转。
    RepeatCheck {
        /// 退出目标。
        exit: usize,
    },
    /// 开始 `for each`：压入 (0, 上限)。
    ForEachBegin {
        /// 循环上限。
        value: Expr,
    },
    /// 推进 `for each`：写变量并继续，或弹栈跳转。
    ForEachNext {
        /// 变量 ID。
        variable: String,
        /// 退出目标。
        exit: usize,
    },
    /// 让出到下一拍（warp 内可能被延迟）。
    Yield,
    /// 等到条件为真（每拍检查一次）。
    WaitUntil {
        /// 条件。
        cond: Expr,
    },
    /// 等待若干秒（线程内计时器）。
    Wait {
        /// 秒数。
        secs: Expr,
        /// 源块 ID。
        block: String,
    },
    /// 创建克隆体。
    CreateClone {
        /// `_myself_` / 角色名 / `_random_`。
        option: Expr,
    },
    /// 切换背景（作用于舞台）。
    SwitchBackdrop {
        /// 背景名或下标。
        menu: Expr,
    },
    /// 切换背景并等待背景切换帽子结束。
    SwitchBackdropAndWait {
        /// 背景名或下标。
        menu: Expr,
    },
    /// 说 / 思考若干秒（气泡到点后自动清除）。
    SayForSecs {
        /// 文本。
        text: Expr,
        /// 秒数。
        secs: Expr,
        /// 是否"思考"样式。
        think: bool,
    },
    /// 下一个背景（作用于舞台）。
    NextBackdrop,
    /// 滑行到坐标（跨拍：每拍按时间比例插值）。
    Glide {
        /// 时长（秒）。
        secs: Expr,
        /// 终点 X。
        x: Expr,
        /// 终点 Y。
        y: Expr,
    },
    /// 滑行到某目标（先按名字解析坐标，再走滑行状态机）。
    GlideTo {
        /// 时长（秒）。
        secs: Expr,
        /// 目标名（`_mouse_` / 角色名）。
        to: Expr,
    },
    /// 移到某目标（按名字查坐标；`_mouse_` / `_random_` 特殊处理）。
    GoTo {
        /// 目标名（`_mouse_` / `_random_` / 角色名）。
        to: Expr,
    },
    /// 面向某目标（按名字查坐标）。
    PointTowards {
        /// 目标名（`_mouse_` / 角色名）。
        towards: Expr,
    },
    /// 移到最前 / 最后（`looks_gotofrontback`）。
    GoToFrontBack {
        /// 是否移到最前。
        front: bool,
    },
    /// 前移 / 后移若干层（`looks_goforwardbackward`）。
    GoForwardBackward {
        /// 是否前移。
        forward: bool,
        /// 层数。
        layers: Expr,
    },
    /// 询问并等待回答（`sensing_askandwait`）。
    Ask {
        /// 问题文本。
        question: Expr,
        /// 源块 ID（代码视图高亮用）。
        block: String,
    },
    /// 删除当前克隆体。
    DeleteThisClone,
    /// 播放声音（`wait` 为真时等播放结束）。
    PlaySound {
        /// 声音名或 1 基序号。
        sound: Expr,
        /// 是否等待播放结束。
        wait: bool,
    },
    /// 停止全部声音。
    StopAllSounds,
    /// 广播（不等待接收者）。
    Broadcast {
        /// 广播名。
        name: Expr,
    },
    /// 广播并等待接收线程结束。
    BroadcastAndWait {
        /// 广播名。
        name: Expr,
    },
    /// 调用自定义积木：压帧并跳到过程体。
    CallProcedure {
        /// 过程码。
        proccode: String,
        /// 实参（按参数 ID）。
        args: Vec<(String, Expr)>,
        /// 源块 ID。
        block: String,
    },
    /// 过程体结束：返回调用点。
    Return,
    /// 停止该角色的其他脚本。
    StopOtherScripts,
    /// 停止全部。
    StopAll,
    /// 击打鼓若干拍（`music_playDrumForBeats` / `music_midiPlayDrumForBeats`）。
    ///
    /// 与 [`Instr::Wait`] 同构的首访 / 续访语义；beats 为 0 时仍发声并
    /// 多占一拍（首访让出，下一拍才完成）。
    MusicDrum {
        /// 鼓菜单值（1 基）或 MIDI 鼓号。
        drum: Expr,
        /// `drum` 是否为 MIDI 鼓号。
        midi: bool,
        /// 拍数。
        beats: Expr,
        /// 源块 ID（发光用）。
        block: String,
    },
    /// 休止若干拍（`music_restForBeats`）：不发声，只按拍等待；
    /// beats 为 0 时首访也让出一次（与官方 `util.yield()` 一致）。
    MusicRest {
        /// 拍数。
        beats: Expr,
        /// 源块 ID。
        block: String,
    },
    /// 演奏音符若干拍（`music_playNoteForBeats`）；beats 为 0 时
    /// 无声且当拍完成（官方 `playNoteForBeats` 的 0 拍分支）。
    MusicNote {
        /// 音高（MIDI 号）。
        note: Expr,
        /// 拍数。
        beats: Expr,
        /// 源块 ID。
        block: String,
    },
    /// 脚本结束。
    End,
}

/// 可启动的帽子入口。
#[derive(Clone, Debug)]
pub struct Entry {
    /// 帽子块 ID。
    pub hat_id: String,
    /// 帽子 opcode。
    pub hat_opcode: String,
    /// 匹配值（广播名等）。
    pub hat_match: Option<String>,
    /// 边沿触发帽子的谓词表达式（每拍求值）。
    pub predicate: Option<Expr>,
    /// 指令下标。
    pub start: usize,
}

/// 自定义积木定义。
#[derive(Clone, Debug)]
pub struct Routine {
    /// 过程体入口下标。
    pub start: usize,
    /// 是否"运行时不刷新屏幕"。
    pub warp: bool,
    /// 参数 ID（调用方输入名）。
    pub argument_ids: Vec<String>,
    /// 参数名（`argument_reporter` 的字段值）。
    pub argument_names: Vec<String>,
}

/// 一个目标的编译结果。
#[derive(Clone, Debug)]
pub struct Program {
    /// 所属目标 ID。
    pub target_id: String,
    /// 指令。
    pub code: Vec<Instr>,
    /// 帽子入口。
    pub entries: Vec<Entry>,
    /// 过程：proccode → 定义。
    pub routines: HashMap<String, Routine>,
}

/// 编译一个目标。
///
/// @param target - 目标。
/// @returns 代码空间（入口 + 过程体共用一段指令）。
pub fn compile(target: &Target) -> Program {
    let mut compiler = Compiler {
        blocks: &target.blocks,
        code: Vec::new(),
        entries: Vec::new(),
        routines: HashMap::new(),
    };
    compiler.emit_entries();
    compiler.emit_routines();
    Program {
        target_id: target.id.clone(),
        code: compiler.code,
        entries: compiler.entries,
        routines: compiler.routines,
    }
}

// ==================== 内部实现 ====================

pub struct Compiler<'a> {
    pub blocks: &'a BlockContainer,
    pub code: Vec<Instr>,
    pub entries: Vec<Entry>,
    pub routines: HashMap<String, Routine>,
}

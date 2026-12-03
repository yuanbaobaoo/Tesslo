//! 调度器：节拍、线程、让出、等待。
//!
//! 结构对齐 scratch-vm 的 `Runtime._step` + `Sequencer.stepThreads`：
//! 一拍里先清线程、再推进所有线程；推进预算 75% × 节拍；有重绘请求就
//! 结束本轮；非 warp 循环每轮末尾让出。
//!
//! 与官方的一处**有意差异**：官方把"已让出的线程"在同一拍里再推进一遍
//! （直到预算耗尽），我们只把它标记为本拍不再推进、并结束本轮。状态等价，
//! 但省掉了空转。

use std::collections::HashMap;
use std::rc::Rc;

use crate::engine::compiler::{Expr, Instr, Program, compile};
use crate::engine::model::project::Project;
use crate::engine::model::target::Target;
use crate::engine::music;
use crate::engine::primitives::{
    self, Args, Flags, MusicCommand, MusicCommandKind, PenCommand, PenCommandKind, SoundCommand,
    SoundCommandKind,
};
use crate::engine::value::Value;

/// 克隆体上限，与官方 `Runtime.MAX_CLONES` 一致。
const MAX_CLONES: usize = 300;

/// 舞台宽（与官方 `STAGE_WIDTH` 一致）。
const STAGE_WIDTH: f64 = 480.0;
/// 舞台高（与官方 `STAGE_HEIGHT` 一致）。
const STAGE_HEIGHT: f64 = 360.0;

/// warp 模式的单次运行上限（毫秒），与官方 `Sequencer.WARP_TIME` 一致。
const WARP_TIME_MS: f64 = 500.0;

/// 一次自定义积木调用的栈帧。
#[derive(Clone, Debug)]
pub struct CallFrame {
    /// 返回地址（调用指令的下一条）。
    pub return_pc: usize,
    /// 参数：参数名 → 值。
    pub params: HashMap<String, Value>,
    /// 该过程是否 warp。
    pub warp: bool,
}

/// 线程推进结果。
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum StepOutcome {
    /// 让出（下一拍继续）。
    Yielded,
    /// 结束。
    Done,
}

/// 线程推进预算时钟；由宿主注入，测试用固定实现。
pub trait TickClock {
    /// 开始计一拍。
    fn start(&mut self);
    /// 本拍已用毫秒。
    fn elapsed_ms(&mut self) -> f64;
}

/// 单拍一轮的时钟：第一次查询返回 0，之后返回无穷大。
///
/// 差分测试与 trace 用它，保证"一拍只跑一轮线程"，与官方在测试里被
/// 替换掉的 `sequencer.timer` 同构。
#[derive(Debug, Default)]
pub struct OnePassClock {
    calls: u32,
}

impl TickClock for OnePassClock {
    fn start(&mut self) {
        self.calls = 0;
    }

    fn elapsed_ms(&mut self) -> f64 {
        self.calls += 1;
        if self.calls == 1 { 0.0 } else { f64::INFINITY }
    }
}

/// 官方帽子元数据：同一脚本已在运行时是"重启"还是"忽略"。
///
/// @param hat_opcode - 帽子 opcode。
/// @returns 是否重启已有线程。
fn restart_existing_threads(hat_opcode: &str) -> bool {
    matches!(
        hat_opcode,
        "event_whenflagclicked"
            | "event_whenthisspriteclicked"
            | "event_whenstageclicked"
            | "event_whenbackdropswitchesto"
            | "event_whenbroadcastreceived"
    )
}

/// 初始执行顺序：与官方一致，按项目里的目标顺序（舞台在最前）。
///
/// @param project - 已解析的项目。
/// @returns 目标 ID 列表。
fn project_target_ids(project: &Project) -> Vec<String> {
    project
        .targets
        .iter()
        .map(|target| target.id.clone())
        .collect()
}

/// 扩展宿主：核心遇到未实现的 opcode 时回调宿主（官方 ABI 的分发口）。
///
/// 扩展本体（JS）留在宿主侧；核心只负责把 opcode、实参与目标交出去，
/// 拿到返回值后继续执行。
pub trait ExtensionHost {
    /// 执行一个扩展积木。
    ///
    /// @param opcode - 积木 opcode。
    /// @param args - 实参（菜单字段也在内）。
    /// @param target - 执行它的目标。
    /// @returns 返回值；宿主不认识该 opcode 时返回 `None`。
    fn call(&mut self, opcode: &str, args: &Args, target: &Target) -> Option<Value>;
}

/// 滑行（`glide ... secs to`）的跨拍状态：同一个积木在完成前会被反复调用。
#[derive(Clone, Debug)]
pub struct GlideState {
    /// 指令下标（同一个积木再次执行时复用它）。
    pub pc: usize,
    /// 起始时刻。
    pub start_ms: f64,
    /// 起点坐标。
    pub start_x: f64,
    /// 起点坐标。
    pub start_y: f64,
    /// 终点坐标。
    pub end_x: f64,
    /// 终点坐标。
    pub end_y: f64,
    /// 总时长（毫秒）。
    pub duration_ms: f64,
}

/// 一条运行中的线程。
#[derive(Debug)]
pub struct Thread {
    /// 线程 ID（广播并等待要按 ID 追踪接收线程）。
    pub id: u64,
    /// 所属目标 ID。
    pub target_id: String,
    /// 所属目标的代码空间。
    pub program: Rc<Program>,
    /// 起这条线程的帽子块 ID（边沿帽子判重用）。
    pub hat_id: String,
    /// 程序计数器。
    pub pc: usize,
    /// 是否结束。
    pub done: bool,
    /// 本拍是否已让出。
    pub yielded: bool,
    /// 循环计数栈。
    pub loops: Vec<f64>,
    /// `for each` 循环帧（当前值、上限）。
    pub foreach: Vec<(f64, f64)>,
    /// 等待开始时刻（毫秒）；不在等待中为 `None`。
    pub wait_start: Option<f64>,
    /// 最近执行的块 ID（发光用）。
    pub last_block: String,
    /// 「广播并等待」是否已经启动过接收线程。
    pub waiting_started: bool,
    /// 被等待的线程 ID。
    pub waiting_ids: Vec<u64>,
    /// 自定义积木调用栈。
    pub call_stack: Vec<CallFrame>,
    /// warp 计时起点（毫秒）；不在 warp 中为 `None`。
    pub warp_start: Option<f64>,
    /// 正在进行的滑行。
    pub glide: Option<GlideState>,
    /// 是否卡在「询问并等待」上。
    pub waiting_answer: bool,
    /// 计时气泡的原始文本（到点后只在内容未变时清除）。
    pub wait_text: Option<String>,
    /// 本线程正在等待的声音时长（毫秒）。
    pub wait_duration_ms: Option<f64>,
}

/// 运行引擎。
pub struct Runtime {
    /// 项目（保留广播表等静态信息）。
    pub project: Project,
    /// 运行中的目标（含克隆体；克隆体按创建顺序追加）。
    pub targets: Vec<Target>,
    /// 当前克隆体数量。
    clone_count: usize,
    /// 预编译好的代码空间（每个原角色一个）。
    programs: Vec<Rc<Program>>,
    /// 下一个线程 ID。
    next_thread_id: u64,
    /// 线程。
    pub threads: Vec<Thread>,
    /// 端上状态。
    pub flags: Flags,
    /// 一拍长度（毫秒）。
    pub step_time_ms: f64,
    /// turbo 模式（忽略重绘让出）。
    pub turbo: bool,
    now_ms: f64,
    clock: Box<dyn TickClock>,
    steps: u64,
    /// 当前正在推进的线程下标（求值时读参数用）。
    active_thread: usize,
    /// 执行顺序（官方 `executableTargets`）：舞台在前，靠后的先启动帽子。
    exec_order: Vec<String>,
    /// 上一拍/上一条指令后各目标的位置（画笔轨迹用）。
    last_positions: HashMap<String, (f64, f64)>,
    /// 扩展宿主（未注册时未知 opcode 一律返回 0）。
    extension_host: Option<Box<dyn ExtensionHost>>,
}

impl Runtime {
    /// 原地更新角色位置（拖动落点用，不重启线程）。
    ///
    /// @param id - 目标 ID。
    /// @param x - 新 X。
    /// @param y - 新 Y。
    /// @returns 找到并更新时为 true。
    pub fn set_target_position(&mut self, id: &str, x: f64, y: f64) -> bool {
        if let Some(target) = self
            .targets
            .iter_mut()
            .find(|target| target.id == id && !target.is_stage)
        {
            target.x = x;
            target.y = y;
            true
        } else {
            false
        }
    }

    /// 原地更新角色属性（不重启线程）。
    ///
    /// @param id - 目标 ID。
    /// @param field - `x`/`y`/`size`/`direction`/`visible`。
    /// @param value - 新值。
    /// @returns 找到并更新时为 true。
    pub fn set_target_property(&mut self, id: &str, field: &str, value: f64) -> bool {
        let Some(target) = self.targets.iter_mut().find(|target| target.id == id) else {
            return false;
        };
        if target.is_stage && field != "costume" {
            return false;
        }
        match field {
            "x" => target.x = value,
            "y" => target.y = value,
            "size" => target.size = value.clamp(1.0, 1000.0),
            "direction" => target.direction = value.rem_euclid(360.0),
            "visible" => target.visible = value != 0.0,
            "costume" => {
                let index = value.max(0.0) as usize;
                target.current_costume = index.min(target.costumes.len().saturating_sub(1));
            }
            _ => return false,
        }
        true
    }

    /// 设置变量值（监视器滑杆等宿主交互）。
    ///
    /// @param id - 变量 ID。
    /// @param value - 新数值。
    /// @returns 找到并更新时为 true。
    pub fn set_variable_value(&mut self, id: &str, value: f64) -> bool {
        for target in &mut self.targets {
            if target.set_variable(id, crate::engine::value::Value::Num(value)) {
                return true;
            }
        }
        false
    }

    /// 原地更新角色旋转方式（不重启线程）。
    ///
    /// @param id - 目标 ID。
    /// @param style - `all around` / `left-right` / `don't rotate`。
    /// @returns 找到并更新时为 true。
    pub fn set_target_rotation_style(&mut self, id: &str, style: &str) -> bool {
        let Some(target) = self.targets.iter_mut().find(|target| target.id == id) else {
            return false;
        };
        if target.is_stage {
            return false;
        }
        match style {
            "all around" | "left-right" | "don't rotate" => {
                target.set_rotation_style(style);
                true
            }
            _ => false,
        }
    }

    /// 构造运行时。
    ///
    /// @param project - 已解析的项目。
    /// @param has_renderer - 是否接入渲染器。
    /// @param clock - 预算时钟。
    /// @returns 运行时。
    pub fn new(project: Project, has_renderer: bool, clock: Box<dyn TickClock>) -> Self {
        let programs: Vec<Rc<Program>> = project
            .targets
            .iter()
            .map(|target| Rc::new(compile(target)))
            .collect();
        let exec_order = project_target_ids(&project);
        let pen_enabled = project
            .extensions
            .iter()
            .any(|extension| extension == "pen");
        let music_enabled = project
            .extensions
            .iter()
            .any(|extension| extension == "music");
        // 运行期 tempo 初值取舞台（官方 `getTempo` 读 `stage.tempo`）。
        let tempo = project
            .targets
            .iter()
            .find(|target| target.is_stage)
            .map(|target| target.tempo)
            .unwrap_or(crate::engine::music::DEFAULT_TEMPO);
        Self {
            targets: project.targets.clone(),
            clone_count: 0,
            project,
            programs,
            next_thread_id: 0,
            threads: Vec::new(),
            step_time_ms: 1000.0 / 60.0,
            turbo: false,
            now_ms: 0.0,
            clock,
            steps: 0,
            active_thread: 0,
            exec_order,
            last_positions: HashMap::new(),
            extension_host: None,
            flags: Flags {
                has_renderer,
                pen_enabled,
                music_enabled,
                tempo,
                ..Flags::default()
            },
        }
    }

    /// 执行顺序快照（官方 `executableTargets`）。
    ///
    /// @returns 目标 ID 列表（舞台在首位）。
    pub fn exec_order(&self) -> &[String] {
        &self.exec_order
    }

    /// 目标在当前执行顺序中的位置。
    ///
    /// @param id - 目标 ID。
    /// @returns 下标；不在其中为 `None`。
    pub fn layer_of(&self, id: &str) -> Option<usize> {
        self.exec_order.iter().position(|target| target == id)
    }
}

mod clone;
mod hats;
mod lists;
mod queries;
mod step;
mod threads;

pub use lists::ListEditError;

#[cfg(test)]
mod tests_a;
#[cfg(test)]
mod tests_b;
#[cfg(test)]
mod tests_common;
#[cfg(test)]
mod tests_music;

impl std::fmt::Debug for Runtime {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Runtime")
            .field("targets", &self.project.targets.len())
            .field("threads", &self.threads.len())
            .field("now_ms", &self.now_ms)
            .finish()
    }
}

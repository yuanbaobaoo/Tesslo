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

use crate::compiler::{Expr, Instr, Program, compile};
use crate::model::project::Project;
use crate::model::target::Target;
use crate::primitives::{
    self, Args, Flags, PenCommand, PenCommandKind, SoundCommand, SoundCommandKind,
};
use crate::value::Value;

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
            if target.set_variable(id, crate::value::Value::Num(value)) {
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

    /// 官方 `moveExecutable`：在执行顺序里移动 delta 位（自动夹在范围内）。
    ///
    /// @param id - 目标 ID。
    /// @param delta - 位移（可为 ±∞）。
    fn move_executable(&mut self, id: &str, delta: f64) {
        let Some(old_index) = self.exec_order.iter().position(|target| target == id) else {
            return;
        };
        self.exec_order.remove(old_index);
        let mut new_index = old_index as f64 + delta;
        if new_index > self.exec_order.len() as f64 {
            new_index = self.exec_order.len() as f64;
        }
        let mut index = if new_index <= 0.0 {
            let stage_first = self
                .exec_order
                .first()
                .map(|first| {
                    self.target(first)
                        .map(|target| target.is_stage)
                        .unwrap_or(false)
                })
                .unwrap_or(false);
            if stage_first { 1 } else { 0 }
        } else {
            new_index as usize
        };
        if index > self.exec_order.len() {
            index = self.exec_order.len();
        }
        self.exec_order.insert(index, id.to_string());
    }

    /// 官方 `setExecutablePosition`：移到指定下标（越界会被夹住）。
    ///
    /// @param id - 目标 ID。
    /// @param index - 目标下标。
    fn move_executable_to(&mut self, id: &str, index: usize) {
        if let Some(current) = self.exec_order.iter().position(|target| target == id) {
            self.move_executable(id, index as f64 - current as f64);
        }
    }

    /// 官方 `goToFront`：移到执行顺序末尾（最先启动帽子）。
    ///
    /// @param id - 目标 ID。
    pub fn go_to_front(&mut self, id: &str) {
        self.move_executable(id, f64::INFINITY);
    }

    /// 官方 `goToBack`：移到执行顺序最前（舞台之后）。
    ///
    /// @param id - 目标 ID。
    pub fn go_to_back(&mut self, id: &str) {
        self.move_executable(id, f64::NEG_INFINITY);
    }

    /// 官方 `goForwardLayers` / `goBackwardLayers`。
    ///
    /// @param id - 目标 ID。
    /// @param layers - 层数（正数向前，负数向后）。
    pub fn move_layers(&mut self, id: &str, layers: f64) {
        self.move_executable(id, layers.trunc());
    }

    /// 按 ID 取目标。
    ///
    /// @param id - 目标 ID。
    /// @returns 目标；不存在为 `None`。
    pub fn target(&self, id: &str) -> Option<&Target> {
        self.targets.iter().find(|target| target.id == id)
    }

    /// 按 ID 取可变目标。
    ///
    /// @param id - 目标 ID。
    /// @returns 目标；不存在为 `None`。
    pub fn target_mut(&mut self, id: &str) -> Option<&mut Target> {
        self.targets.iter_mut().find(|target| target.id == id)
    }

    /// 已执行的原语调用数（一步 = 一次原语调用）。
    ///
    /// @returns 步数。
    pub fn steps_executed(&self) -> u64 {
        self.steps
    }

    /// 设定当前时刻（毫秒）。
    ///
    /// @param now_ms - 时刻。
    pub fn set_now(&mut self, now_ms: f64) {
        self.now_ms = now_ms;
    }

    /// 当前时刻。
    ///
    /// @returns 毫秒。
    pub fn now(&self) -> f64 {
        self.now_ms
    }

    /// 推进一拍的时间。
    ///
    /// @param ms - 毫秒。
    pub fn advance(&mut self, ms: f64) {
        self.now_ms += ms;
    }

    /// 注册扩展宿主。
    ///
    /// @param host - 宿主实现。
    pub fn set_extension_host(&mut self, host: Box<dyn ExtensionHost>) {
        self.extension_host = Some(host);
    }

    /// 交给扩展宿主执行；没有宿主或宿主不认识时返回 `None`。
    ///
    /// @param opcode - 积木 opcode。
    /// @param args - 实参。
    /// @param target_id - 执行目标。
    /// @returns 返回值。
    fn call_extension(&mut self, opcode: &str, args: &Args, target_id: &str) -> Option<Value> {
        let host = self.extension_host.as_mut()?;
        let target = self.targets.iter().find(|target| target.id == target_id)?;
        host.call(opcode, args, target)
    }

    /// 宿主给出回答：唤醒等待「询问并等待」的线程（下一拍继续）。
    ///
    /// @param text - 回答文本。
    /// 当前正在等待回答的问题。
    ///
    /// @returns 问题文本；没有等待时为 None。
    pub fn ask_question(&self) -> Option<String> {
        self.flags.question.clone()
    }

    pub fn set_answer(&mut self, text: String) {
        self.flags.answer = text;
        self.flags.answer_ready = true;
    }

    /// 停止全部：清线程、销毁克隆体、清边沿帽子记忆（官方 `stopAll`）。
    pub fn stop_all(&mut self) {
        self.threads.clear();
        self.targets.retain(|target| !target.is_clone);
        let alive: Vec<String> = self
            .targets
            .iter()
            .map(|target| target.id.clone())
            .collect();
        self.exec_order.retain(|id| alive.contains(id));
        self.clone_count = 0;
        for target in &mut self.targets {
            target.edge_values.clear();
        }
    }

    /// 开关 turbo 模式（忽略重绘让出）。
    ///
    /// @param on - 是否开启。
    pub fn set_turbo(&mut self, on: bool) {
        self.turbo = on;
    }

    /// 绿旗：清空线程、重置计时器，并为"当绿旗被点击"脚本建立线程。
    pub fn green_flag(&mut self) {
        self.stop_all();
        self.flags.timer_start_ms = self.now_ms;
        self.flags.pen_commands.clear();
        self.flags.sound_commands.clear();
        self.last_positions.clear();
        for target in &self.targets {
            self.last_positions
                .insert(target.id.clone(), (target.x, target.y));
        }
        // 与官方一致：帽子按执行顺序的**反向**启动（层序靠前的先跑）。
        self.start_hats("event_whenflagclicked", None);
    }

    /// 以指定目标启动脚本（克隆体启动时用）。
    ///
    /// @param script - 脚本。
    /// @param target_id - 运行该脚本的目标 ID。
    /// @returns 线程 ID。
    fn spawn_in(
        &mut self,
        program: Rc<Program>,
        start: usize,
        target_id: String,
        hat_id: String,
    ) -> u64 {
        let id = self.next_thread_id;
        self.next_thread_id += 1;
        self.threads.push(Thread {
            id,
            target_id,
            program,
            hat_id,
            pc: start,
            done: false,
            yielded: false,
            loops: Vec::new(),
            foreach: Vec::new(),
            wait_start: None,
            last_block: String::new(),
            waiting_started: false,
            waiting_ids: Vec::new(),
            call_stack: Vec::new(),
            warp_start: None,
            glide: None,
            waiting_answer: false,
            wait_text: None,
            wait_duration_ms: None,
        });
        id
    }

    /// 创建克隆体（官方 `makeClone` + `startHats('control_start_as_clone')`）。
    ///
    /// @param executor_id - 执行克隆积木的目标 ID。
    /// @param option - `_myself_` / 角色名 / `_random_`。
    /// @returns 新克隆体的 ID；未创建为 `None`。
    fn create_clone(&mut self, executor_id: &str, option: &str) -> Option<String> {
        if self.clone_count >= MAX_CLONES {
            return None;
        }
        let parent_index = match option {
            "_myself_" => self
                .targets
                .iter()
                .position(|target| target.id == executor_id),
            "_random_" => self
                .targets
                .iter()
                .position(|target| !target.is_stage && !target.is_clone),
            name => self
                .targets
                .iter()
                .position(|target| !target.is_stage && target.name == name),
        }?;
        let parent = self.targets.get(parent_index)?;
        if parent.is_stage {
            return None;
        }
        let target_id = format!("clone-{}", self.next_thread_id);
        let source_id = if parent.is_clone {
            parent.source_id.clone()
        } else {
            parent.id.clone()
        };
        let clone = parent.clone_for(target_id.clone());
        let parent_id = parent.id.clone();
        self.exec_order.push(target_id.clone());
        self.targets.push(clone);
        self.clone_count += 1;
        // 官方 `createClone` 会 `goBehindOther(cloneTarget)`：克隆体占源角色原来
        // 的位置，源角色上移一位（所以源角色反而先执行）。
        if let Some(parent_index) = self.layer_of(&parent_id) {
            self.move_executable_to(&target_id, parent_index);
        }
        if let Some(clone) = self.target(&target_id) {
            self.last_positions
                .insert(target_id.clone(), (clone.x, clone.y));
        }
        let entries: Vec<(Rc<Program>, usize)> = self
            .programs
            .iter()
            .filter(|program| program.target_id == source_id)
            .flat_map(|program| {
                program
                    .entries
                    .iter()
                    .filter(|entry| entry.hat_opcode == "control_start_as_clone")
                    .map(move |entry| (Rc::clone(program), entry.start))
            })
            .collect();
        for (program, start) in entries {
            let hat_id = program
                .entries
                .iter()
                .find(|entry| entry.start == start)
                .map(|entry| entry.hat_id.clone())
                .unwrap_or_default();
            self.spawn_in(program, start, target_id.clone(), hat_id);
        }
        Some(target_id)
    }

    /// 删除克隆体及其线程。
    ///
    /// @param target_id - 目标 ID。
    fn delete_clone(&mut self, target_id: &str) {
        let Some(index) = self
            .targets
            .iter()
            .position(|target| target.id == target_id && target.is_clone)
        else {
            return;
        };
        self.targets.remove(index);
        self.exec_order.retain(|id| id != target_id);
        self.clone_count = self.clone_count.saturating_sub(1);
        for thread in &mut self.threads {
            if thread.target_id == target_id {
                thread.done = true;
            }
        }
    }

    /// 启动匹配帽子 opcode（与匹配值）的脚本。
    ///
    /// @param hat_opcode - 帽子 opcode。
    /// @param hat_match - 匹配值（广播名等）。
    /// @returns 新线程的 ID 列表。
    pub fn start_hats(&mut self, hat_opcode: &str, hat_match: Option<&str>) -> Vec<u64> {
        self.start_hats_filtered(hat_opcode, hat_match, None)
    }

    /// 官方 `startHats(opcode, fields, target)` 的点击版本：只在该目标上启动。
    ///
    /// @param target_id - 被点击的目标。
    /// @returns 新线程 ID。
    pub fn click(&mut self, target_id: &str) -> Vec<u64> {
        // 允许传 ID 或名字（宿主命中测试后通常只有其一）。
        let resolved = if self.target(target_id).is_some() {
            Some(target_id.to_string())
        } else {
            self.targets
                .iter()
                .find(|target| target.name == target_id)
                .map(|target| target.id.clone())
        };
        let Some(target_id) = resolved else {
            return Vec::new();
        };
        let target_id = target_id.as_str();
        let is_stage = self
            .target(target_id)
            .map(|target| target.is_stage)
            .unwrap_or(false);
        let hat = if is_stage {
            "event_whenstageclicked"
        } else {
            "event_whenthisspriteclicked"
        };
        self.start_hats_filtered(hat, None, Some(target_id))
    }

    /// 注入一次按键：先启动匹配该键的帽子，再启动 `any` 帽子（官方顺序）。
    ///
    /// @param key - 已归一化的 Scratch 键名（`space` / `left` / `a` …）。
    /// @returns 新线程 ID。
    pub fn key_press(&mut self, key: &str) -> Vec<u64> {
        let mut ids = self.start_hats("event_whenkeypressed", Some(key));
        ids.extend(self.start_hats("event_whenkeypressed", Some("any")));
        ids
    }

    /// 启动帽子：可按目标过滤。
    ///
    /// @param hat_opcode - 帽子 opcode。
    /// @param hat_match - 匹配值。
    /// @param only_target - 只在这个目标上启动。
    /// @returns 新线程 ID。
    fn start_hats_filtered(
        &mut self,
        hat_opcode: &str,
        hat_match: Option<&str>,
        only_target: Option<&str>,
    ) -> Vec<u64> {
        // 官方两侧都转大写再比：广播匹配大小写不敏感。
        let expected = hat_match.map(str::to_uppercase);
        // 官方 `allScriptsByOpcodeDo` 从 executableTargets 末尾往前启动，
        // 所以层序靠前的先跑；克隆体也在执行顺序里。
        let target_ids: Vec<String> = self
            .exec_order
            .iter()
            .rev()
            .filter(|id| only_target.is_none_or(|wanted| *id == wanted))
            .cloned()
            .collect();
        let mut ids: Vec<u64> = Vec::new();
        for target_id in target_ids {
            let source_id = self
                .target(&target_id)
                .map(|target| target.source_id.clone())
                .filter(|source| !source.is_empty())
                .unwrap_or_else(|| target_id.clone());
            let entries: Vec<(Rc<Program>, usize)> = self
                .programs
                .iter()
                .filter(|program| program.target_id == source_id || program.target_id == target_id)
                .flat_map(|program| {
                    program
                        .entries
                        .iter()
                        .filter(|entry| {
                            entry.hat_opcode == hat_opcode
                                && match &expected {
                                    Some(wanted) => {
                                        entry.hat_match.as_deref().map(str::to_uppercase).as_deref()
                                            == Some(wanted.as_str())
                                    }
                                    None => true,
                                }
                        })
                        .map(move |entry| (Rc::clone(program), entry.start))
                })
                .collect();
            for (program, start) in entries {
                let hat_id = program
                    .entries
                    .iter()
                    .find(|entry| entry.start == start)
                    .map(|entry| entry.hat_id.clone())
                    .unwrap_or_default();
                // 官方语义：同名帽子已有线程在跑时，要么重启、要么忽略，
                // 不会并行两条（广播连发两次时尤其明显）。
                if let Some(position) = self.threads.iter().position(|thread| {
                    thread.target_id == target_id && thread.hat_id == hat_id && !thread.done
                }) {
                    if restart_existing_threads(hat_opcode) {
                        let thread = &mut self.threads[position];
                        thread.program = Rc::clone(&program);
                        thread.pc = start;
                        thread.done = false;
                        thread.yielded = false;
                        thread.loops.clear();
                        thread.call_stack.clear();
                        thread.wait_start = None;
                        thread.waiting_started = false;
                        thread.waiting_ids.clear();
                        thread.glide = None;
                        thread.warp_start = None;
                        thread.last_block.clear();
                        thread.waiting_answer = false;
                        ids.push(thread.id);
                    }
                    continue;
                }
                ids.push(self.spawn_in(program, start, target_id.clone(), hat_id));
            }
        }
        ids
    }

    /// 推进一拍。
    pub fn tick(&mut self) {
        self.flags.now_ms = self.now_ms;
        self.flags.redraw_requested = false;
        self.flags.pen_commands.clear();
        self.flags.sound_commands.clear();
        for thread in &mut self.threads {
            thread.yielded = false;
        }
        // 官方在 `stepThreads` 里才更新 `currentMSecs`，所以边沿帽子看到的是
        // **上一拍**的时刻；线程体内的计时类积木看到的才是本拍时刻。
        self.flags.now_ms = (self.now_ms - self.step_time_ms).max(0.0);
        self.run_edge_hats();
        self.flags.now_ms = self.now_ms;
        self.step_threads();
        let alive: Vec<String> = self
            .targets
            .iter()
            .map(|target| target.id.clone())
            .collect();
        self.threads
            .retain(|thread| !thread.done && alive.contains(&thread.target_id));
    }

    /// 边沿触发帽子：每拍求值一次谓词，只有"假 → 真"才起线程。
    fn run_edge_hats(&mut self) {
        let mut edge_entries: Vec<(Rc<Program>, usize)> = Vec::new();
        for program in &self.programs {
            for (index, entry) in program.entries.iter().enumerate() {
                if entry.predicate.is_some() {
                    edge_entries.push((Rc::clone(program), index));
                }
            }
        }
        for (program, entry_index) in edge_entries {
            let entry = program.entries.get(entry_index).cloned();
            let Some(entry) = entry else { continue };
            let source_id = program.target_id.clone();
            // 帽子跑在原角色及其克隆体上。
            let target_ids: Vec<String> = self
                .targets
                .iter()
                .filter(|target| target.id == source_id || target.source_id == source_id)
                .map(|target| target.id.clone())
                .collect();
            for target_id in target_ids {
                let running = self.threads.iter().any(|thread| {
                    thread.target_id == target_id && thread.hat_id == entry.hat_id && !thread.done
                });
                if running {
                    continue;
                }
                let Some(predicate) = &entry.predicate else {
                    continue;
                };
                // 边沿谓词不在线程里求值：清掉活动线程，避免读到别的帧参数。
                self.active_thread = usize::MAX;
                let value = self.eval(predicate, &target_id);
                let new_value = value.to_boolean();
                let old = self
                    .target(&target_id)
                    .and_then(|target| target.edge_values.get(&entry.hat_id).cloned());
                let activated = match old {
                    Some(previous) => !previous.to_boolean() && new_value,
                    None => new_value,
                };
                if let Some(target) = self.target_mut(&target_id) {
                    target
                        .edge_values
                        .insert(entry.hat_id.clone(), Value::Bool(new_value));
                }
                if activated {
                    self.spawn_in(
                        Rc::clone(&program),
                        entry.start,
                        target_id,
                        entry.hat_id.clone(),
                    );
                }
            }
        }
    }

    /// 推进所有线程，直到预算耗尽或请求重绘。
    fn step_threads(&mut self) {
        let work_time = 0.75 * self.step_time_ms;
        self.clock.start();
        let mut active = usize::MAX;
        while !self.threads.is_empty()
            && active > 0
            && self.clock.elapsed_ms() < work_time
            && (self.turbo || !self.flags.redraw_requested)
        {
            active = 0;
            let mut progressed = false;
            let mut index = 0;
            // 用活长度：广播可能在推进过程中追加线程，官方同一轮会一并推进。
            while index < self.threads.len() {
                if !self.threads[index].done && self.step_thread(index) {
                    progressed = true;
                }
                if !self.threads[index].done {
                    active += 1;
                }
                index += 1;
            }
            if !progressed {
                // 全部线程都在等待（等待积木），本轮没有可做的事。
                break;
            }
        }
    }

    /// 推进一条线程到让出点或结束。
    ///
    /// @param index - 线程下标。
    /// @returns 是否执行了至少一条指令。
    fn step_thread(&mut self, index: usize) -> bool {
        self.active_thread = index;
        let mut progressed = false;
        loop {
            if self.threads[index].done || self.threads[index].yielded {
                return progressed;
            }
            let (program, pc, target_id) = {
                let thread = &self.threads[index];
                (thread.program.clone(), thread.pc, thread.target_id.clone())
            };
            let Some(instr) = program.code.get(pc).cloned() else {
                self.threads[index].done = true;
                return progressed;
            };
            match instr {
                Instr::Call { op, args, block } => {
                    let values = self.eval_args(&args, &target_id);
                    let call_args = Args::new(values);
                    let unknown = {
                        let Runtime { targets, flags, .. } = self;
                        match targets.iter_mut().find(|target| target.id == target_id) {
                            Some(target) => {
                                primitives::call(&op, &call_args, target, flags);
                                flags.unknown_opcode.take().is_some()
                            }
                            None => false,
                        }
                    };
                    if unknown {
                        // 未实现的 opcode：交给扩展宿主（官方扩展积木走这条路）。
                        self.call_extension(&op, &call_args, &target_id);
                    }
                    self.steps += 1;
                    self.threads[index].last_block = block;
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::JumpIfFalse { cond, target } => {
                    let value = self.eval(&cond, &target_id);
                    self.threads[index].pc = if value.to_boolean() {
                        self.threads[index].pc + 1
                    } else {
                        target
                    };
                    progressed = true;
                }
                Instr::JumpIfTrue { cond, target } => {
                    let value = self.eval(&cond, &target_id);
                    self.threads[index].pc = if value.to_boolean() {
                        target
                    } else {
                        self.threads[index].pc + 1
                    };
                    progressed = true;
                }
                Instr::Jump(target) => {
                    self.threads[index].pc = target;
                }
                Instr::RepeatBegin { times } => {
                    let value = self.eval(&times, &target_id).to_number();
                    self.threads[index].loops.push(value);
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::RepeatCheck { exit } => {
                    let thread = &mut self.threads[index];
                    match thread.loops.last_mut() {
                        Some(counter) if *counter > 0.0 => {
                            *counter -= 1.0;
                            thread.pc += 1;
                        }
                        _ => {
                            thread.loops.pop();
                            thread.pc = exit;
                        }
                    }
                    progressed = true;
                }
                Instr::ForEachBegin { value } => {
                    let limit = self.eval(&value, &target_id).to_number();
                    self.threads[index].foreach.push((0.0, limit));
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::ForEachNext { variable, exit } => {
                    let thread = &mut self.threads[index];
                    let advance = match thread.foreach.last_mut() {
                        Some((current, limit)) if *current < *limit => {
                            *current += 1.0;
                            Some(*current)
                        }
                        _ => None,
                    };
                    match advance {
                        Some(current) => {
                            thread.pc += 1;
                            if let Some(target) = self.target_mut(&target_id) {
                                target.set_variable(&variable, Value::Num(current));
                            }
                        }
                        None => {
                            thread.foreach.pop();
                            thread.pc = exit;
                        }
                    }
                    progressed = true;
                }
                Instr::Yield => {
                    let now = self.flags.now_ms;
                    let warp = self.threads[index]
                        .call_stack
                        .iter()
                        .any(|frame| frame.warp);
                    if warp {
                        let start = self.threads[index].warp_start.unwrap_or(now);
                        self.threads[index].warp_start = Some(start);
                        if now - start <= WARP_TIME_MS {
                            // warp 内循环不让出，继续跑。
                            self.threads[index].pc += 1;
                            progressed = true;
                            continue;
                        }
                        // 超过 500ms：让出一次并重新计时。
                        self.threads[index].warp_start = Some(now);
                        self.threads[index].pc += 1;
                        self.threads[index].yielded = true;
                        return true;
                    }
                    self.threads[index].pc += 1;
                    self.threads[index].yielded = true;
                    return true;
                }
                Instr::CreateClone { option } => {
                    let value = self.eval(&option, &target_id).to_string_value();
                    self.create_clone(&target_id, &value);
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::Ask { question, block } => {
                    let text = self.eval(&question, &target_id).to_string_value();
                    self.threads[index].last_block = block.clone();
                    if !self.threads[index].waiting_answer {
                        self.threads[index].waiting_answer = true;
                        self.flags.question = Some(text);
                        self.flags.answer_ready = false;
                    } else if self.flags.answer_ready {
                        self.flags.answer_ready = false;
                        self.flags.question = None;
                        self.threads[index].waiting_answer = false;
                        self.threads[index].pc += 1;
                    }
                    // 没有回答：保持让出，下一拍再看。
                    if self.threads[index].waiting_answer {
                        self.threads[index].yielded = true;
                    }
                    progressed = true;
                }
                Instr::GoToFrontBack { front } => {
                    let is_stage = self
                        .target(&target_id)
                        .map(|target| target.is_stage)
                        .unwrap_or(true);
                    if !is_stage {
                        if front {
                            self.go_to_front(&target_id);
                        } else {
                            self.go_to_back(&target_id);
                        }
                    }
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::GoForwardBackward { forward, layers } => {
                    let is_stage = self
                        .target(&target_id)
                        .map(|target| target.is_stage)
                        .unwrap_or(true);
                    if !is_stage {
                        let layers = self.eval(&layers, &target_id).to_number();
                        let delta = if forward { layers } else { -layers };
                        self.move_layers(&target_id, delta);
                    }
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::Glide { secs, x, y } => {
                    let secs = self.eval(&secs, &target_id).to_number();
                    let end_x = self.eval(&x, &target_id).to_number();
                    let end_y = self.eval(&y, &target_id).to_number();
                    self.run_glide(index, secs.max(0.0) * 1000.0, end_x, end_y);
                    progressed = true;
                }
                Instr::GlideTo { secs, to } => {
                    let secs = self.eval(&secs, &target_id).to_number();
                    let name = self.eval(&to, &target_id).to_string_value();
                    if let Some((end_x, end_y)) = self.position_of(&name) {
                        self.run_glide(index, secs.max(0.0) * 1000.0, end_x, end_y);
                    } else {
                        // 目标不存在（或 `_random_`）：官方直接返回，积木完成。
                        self.threads[index].pc += 1;
                    }
                    progressed = true;
                }
                Instr::GoTo { to } => {
                    let name = self.eval(&to, &target_id).to_string_value();
                    if let Some((target_x, target_y)) = self.position_of(&name)
                        && let Some(target) = self.targets.iter_mut().find(|t| t.id == target_id)
                    {
                        target.set_xy(target_x, target_y);
                    }
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::PointTowards { towards } => {
                    let name = self.eval(&towards, &target_id).to_string_value();
                    if name == "_random_" {
                        let direction = (self.flags.next_random() * 360.0).round() - 180.0;
                        if let Some(target) = self.targets.iter_mut().find(|t| t.id == target_id) {
                            target.set_direction(direction);
                        }
                        self.threads[index].pc += 1;
                        progressed = true;
                        continue;
                    }
                    if let Some((target_x, target_y)) = self.position_of(&name)
                        && let Some(target) = self.targets.iter_mut().find(|t| t.id == target_id)
                    {
                        let dx = target_x - target.x;
                        let dy = target_y - target.y;
                        let direction = 90.0 - dy.atan2(dx).to_degrees();
                        target.set_direction(direction);
                    }
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::PlaySound { sound, wait } => {
                    let now = self.flags.now_ms;
                    if wait {
                        match self.threads[index].wait_start {
                            None => {
                                let name = self.eval(&sound, &target_id).to_string_value();
                                let duration = self.start_sound(&target_id, &name);
                                if duration <= 0.0 {
                                    self.threads[index].pc += 1;
                                    progressed = true;
                                } else {
                                    self.threads[index].wait_start = Some(now);
                                    self.threads[index].wait_duration_ms = Some(duration);
                                    self.threads[index].yielded = true;
                                    return true;
                                }
                            }
                            Some(started) => {
                                let duration = self.threads[index].wait_duration_ms.unwrap_or(0.0);
                                if now - started < duration {
                                    self.threads[index].yielded = true;
                                    return progressed;
                                }
                                self.threads[index].wait_start = None;
                                self.threads[index].wait_duration_ms = None;
                                self.threads[index].pc += 1;
                                progressed = true;
                            }
                        }
                    } else {
                        let name = self.eval(&sound, &target_id).to_string_value();
                        self.start_sound(&target_id, &name);
                        self.threads[index].pc += 1;
                        progressed = true;
                    }
                }
                Instr::StopAllSounds => {
                    self.flags.sound_commands.push(SoundCommand {
                        kind: SoundCommandKind::StopAll,
                        target_id: String::new(),
                        sound_name: String::new(),
                        md5ext: String::new(),
                        volume: 0.0,
                        pitch: 0.0,
                        pan: 0.0,
                    });
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::SayForSecs { text, secs, think } => {
                    let now = self.flags.now_ms;
                    let duration_ms = (self.eval(&secs, &target_id).to_number() * 1000.0).max(0.0);
                    let message = self.eval(&text, &target_id).to_string_value();
                    match self.threads[index].wait_start {
                        None => {
                            if let Some(target) =
                                self.targets.iter_mut().find(|t| t.id == target_id)
                            {
                                target.say = message.clone();
                                target.say_think = think;
                            }
                            self.threads[index].wait_start = Some(now);
                            self.threads[index].wait_text = Some(message);
                            self.flags.redraw_requested = true;
                            self.threads[index].yielded = true;
                            return true;
                        }
                        Some(started) => {
                            if now - started < duration_ms {
                                self.threads[index].yielded = true;
                                return progressed;
                            }
                            let wait_text = self.threads[index].wait_text.take();
                            if let Some(target) =
                                self.targets.iter_mut().find(|t| t.id == target_id)
                                && wait_text.as_deref() == Some(target.say.as_str())
                            {
                                target.say.clear();
                                self.flags.redraw_requested = true;
                            }
                            self.threads[index].wait_start = None;
                            self.threads[index].pc += 1;
                            progressed = true;
                        }
                    }
                }
                Instr::SwitchBackdropAndWait { menu } => {
                    if !self.threads[index].waiting_started {
                        let value = self.eval(&menu, &target_id);
                        let mut new_backdrop: Option<String> = None;
                        if let Some(stage_index) =
                            self.targets.iter().position(|target| target.is_stage)
                            && let Some(stage) = self.targets.get_mut(stage_index)
                        {
                            primitives::looks::resolve_costume(&value, stage);
                            new_backdrop =
                                stage.current_costume().map(|costume| costume.name.clone());
                        }
                        let ids = match new_backdrop {
                            Some(name) => {
                                self.start_hats("event_whenbackdropswitchesto", Some(&name))
                            }
                            None => Vec::new(),
                        };
                        self.threads[index].waiting_started = true;
                        self.threads[index].waiting_ids = ids;
                    }
                    let waiting = self.threads[index].waiting_ids.iter().any(|id| {
                        self.threads
                            .iter()
                            .any(|thread| thread.id == *id && !thread.done)
                    });
                    if waiting {
                        self.threads[index].yielded = true;
                        return progressed;
                    }
                    self.threads[index].waiting_started = false;
                    self.threads[index].waiting_ids.clear();
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::SwitchBackdrop { menu } => {
                    let value = self.eval(&menu, &target_id);
                    let mut new_backdrop: Option<String> = None;
                    if let Some(stage_index) =
                        self.targets.iter().position(|target| target.is_stage)
                        && let Some(stage) = self.targets.get_mut(stage_index)
                    {
                        primitives::looks::resolve_costume(&value, stage);
                        new_backdrop = stage.current_costume().map(|costume| costume.name.clone());
                    }
                    if let Some(name) = new_backdrop {
                        // 官方 `_setBackdrop` 末尾总会启动背景切换帽子。
                        self.start_hats("event_whenbackdropswitchesto", Some(&name));
                    }
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::NextBackdrop => {
                    let mut new_backdrop: Option<String> = None;
                    if let Some(stage_index) =
                        self.targets.iter().position(|target| target.is_stage)
                        && let Some(stage) = self.targets.get_mut(stage_index)
                    {
                        // 官方 nextBackdrop 用 0 基下标直接 +1。
                        let next = stage.current_costume as f64 + 1.0;
                        stage.set_costume(next);
                        new_backdrop = stage.current_costume().map(|costume| costume.name.clone());
                    }
                    if let Some(name) = new_backdrop {
                        self.start_hats("event_whenbackdropswitchesto", Some(&name));
                    }
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::DeleteThisClone => {
                    self.delete_clone(&target_id);
                    self.threads[index].done = true;
                    return progressed;
                }
                Instr::Broadcast { name } => {
                    let value = self.eval(&name, &target_id).to_string_value();
                    let ids = self.start_hats("event_whenbroadcastreceived", Some(&value));
                    eprintln!("DEBUG broadcast {value:?} started {}", ids.len());
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::BroadcastAndWait { name } => {
                    let (started, waiting) = {
                        let thread = &self.threads[index];
                        (thread.waiting_started, thread.waiting_ids.clone())
                    };
                    if !started {
                        let value = self.eval(&name, &target_id).to_string_value();
                        let ids = self.start_hats("event_whenbroadcastreceived", Some(&value));
                        let thread = &mut self.threads[index];
                        thread.waiting_started = true;
                        thread.waiting_ids = ids;
                        if thread.waiting_ids.is_empty() {
                            thread.pc += 1;
                            progressed = true;
                        } else {
                            thread.yielded = true;
                            return progressed;
                        }
                    } else {
                        let alive = waiting.iter().any(|id| {
                            self.threads
                                .iter()
                                .any(|thread| thread.id == *id && !thread.done)
                        });
                        if alive {
                            self.threads[index].yielded = true;
                            return progressed;
                        }
                        let thread = &mut self.threads[index];
                        thread.waiting_started = false;
                        thread.waiting_ids.clear();
                        thread.pc += 1;
                        progressed = true;
                    }
                }
                Instr::WaitUntil { cond } => {
                    let value = self.eval(&cond, &target_id);
                    if value.to_boolean() {
                        self.threads[index].pc += 1;
                        progressed = true;
                    } else {
                        // 与官方一致：条件不成立就每拍让出一次，不请求重绘。
                        self.threads[index].yielded = true;
                        return progressed;
                    }
                }
                Instr::Wait { secs, block } => {
                    let duration = self.eval(&secs, &target_id).to_number();
                    let now = self.flags.now_ms;
                    match self.threads[index].wait_start {
                        None => {
                            // 首次进入：起计时并请求一次重绘，与官方一致。
                            self.threads[index].wait_start = Some(now);
                            self.threads[index].last_block = block;
                            self.flags.redraw_requested = true;
                            self.threads[index].yielded = true;
                            return true;
                        }
                        Some(started) => {
                            if now - started < (duration * 1000.0).max(0.0) {
                                self.threads[index].yielded = true;
                                return progressed;
                            }
                            self.threads[index].wait_start = None;
                            self.threads[index].pc += 1;
                            progressed = true;
                        }
                    }
                }
                Instr::CallProcedure {
                    proccode,
                    args,
                    block,
                } => {
                    let Some(routine) = program.routines.get(&proccode).cloned() else {
                        // 找不到定义：按官方语义静默跳过。
                        self.threads[index].pc += 1;
                        progressed = true;
                        continue;
                    };
                    let values = self.eval_args(&args, &target_id);
                    let mut params: HashMap<String, Value> = HashMap::new();
                    for (position, argument_id) in routine.argument_ids.iter().enumerate() {
                        if let Some((_, value)) =
                            values.iter().find(|(name, _)| name == argument_id)
                            && let Some(name) = routine.argument_names.get(position)
                        {
                            params.insert(name.clone(), value.clone());
                        }
                    }
                    let warp = routine.warp;
                    let return_pc = self.threads[index].pc + 1;
                    self.threads[index].call_stack.push(CallFrame {
                        return_pc,
                        params,
                        warp,
                    });
                    if warp && self.threads[index].warp_start.is_none() {
                        self.threads[index].warp_start = Some(self.flags.now_ms);
                    }
                    self.threads[index].pc = routine.start;
                    self.threads[index].last_block = block;
                    progressed = true;
                }
                Instr::Return => match self.threads[index].call_stack.pop() {
                    Some(frame) => {
                        self.threads[index].pc = frame.return_pc;
                        if frame.warp
                            && !self.threads[index]
                                .call_stack
                                .iter()
                                .any(|frame| frame.warp)
                        {
                            self.threads[index].warp_start = None;
                        }
                        progressed = true;
                    }
                    None => {
                        self.threads[index].done = true;
                        return progressed;
                    }
                },
                Instr::StopOtherScripts => {
                    let current = self.threads[index].id;
                    for thread in &mut self.threads {
                        if thread.target_id == target_id && thread.id != current {
                            thread.done = true;
                        }
                    }
                    self.threads[index].pc += 1;
                    progressed = true;
                }
                Instr::StopAll => {
                    for thread in &mut self.threads {
                        thread.done = true;
                    }
                    return true;
                }
                Instr::End => {
                    self.threads[index].done = true;
                    return progressed;
                }
            }
            self.record_pen_moves();
        }
    }

    /// 比较各目标当前位置与上次记录：落笔且有位移时产出一条线段命令。
    fn record_pen_moves(&mut self) {
        if !self.flags.pen_enabled {
            return;
        }
        let snapshot: Vec<(String, f64, f64, Option<crate::model::target::PenState>)> = self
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
    fn start_sound(&mut self, target_id: &str, name: &str) -> f64 {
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

    /// 是否碰到某个目标（按外接框近似；官方按像素形状）。
    ///
    /// @param target_id - 发起判定的目标。
    /// @param name - `_edge_` / `_mouse_` / 角色名。
    /// @returns 判定结果；目标没有造型尺寸时恒假。
    fn is_touching(&self, target_id: &str, name: &str) -> bool {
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
    fn position_of(&mut self, name: &str) -> Option<(f64, f64)> {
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
    fn run_glide(&mut self, index: usize, duration_ms: f64, end_x: f64, end_y: f64) {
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
    fn attribute_of(&self, property: &str, object: &str) -> Value {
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
    fn eval_args(&mut self, args: &[(String, Expr)], target_id: &str) -> Vec<(String, Value)> {
        let mut out = Vec::with_capacity(args.len());
        for (name, expr) in args {
            let value = self.eval(expr, target_id);
            out.push((name.clone(), value));
        }
        out
    }

    /// 求值表达式。
    fn eval(&mut self, expr: &Expr, target_id: &str) -> Value {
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

impl std::fmt::Debug for Runtime {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Runtime")
            .field("targets", &self.project.targets.len())
            .field("threads", &self.threads.len())
            .field("now_ms", &self.now_ms)
            .finish()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PROJECT: &str = r#"{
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

    fn runtime() -> Runtime {
        let project = Project::from_json_str(PROJECT).expect("项目应当可解析");
        Runtime::new(project, false, Box::new(OnePassClock::default()))
    }

    #[test]
    fn green_flag_runs_move_once_per_tick_until_done() {
        let mut runtime = runtime();
        runtime.green_flag();
        assert_eq!(runtime.threads.len(), 1);
        runtime.tick();
        let sprite = runtime.target("sprite1").expect("角色");
        assert_eq!(sprite.x, 10.0);
        assert!(runtime.threads.is_empty(), "脚本应在第一拍结束");
    }

    #[test]
    fn broadcast_starts_only_matching_hat_and_ignores_case() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "goHat": {"opcode": "event_whenbroadcastreceived", "next": "move",
                          "parent": null, "inputs": {},
                          "fields": {"BROADCAST_OPTION": ["go", "b1"]},
                          "topLevel": true},
               "stopHat": {"opcode": "event_whenbroadcastreceived", "next": "move2",
                            "parent": null, "inputs": {},
                            "fields": {"BROADCAST_OPTION": ["stop", "b2"]},
                            "topLevel": true},
               "move": {"opcode": "motion_changexby", "next": null, "parent": "goHat",
                         "inputs": {"DX": [1, [4, "1"]]}, "fields": {}},
               "move2": {"opcode": "motion_changexby", "next": null, "parent": "stopHat",
                          "inputs": {"DX": [1, [4, "100"]]}, "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        let ids = runtime.start_hats("event_whenbroadcastreceived", Some("GO"));
        assert_eq!(ids.len(), 1, "只有 go 帽子应当被启动");
        runtime.tick();
        let sprite = runtime.target("sprite1").expect("角色");
        assert_eq!(sprite.x, 1.0);
    }

    #[test]
    fn glide_interpolates_over_ticks_then_lands() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "glide",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "glide": {"opcode": "motion_glidesecstoxy", "next": "after",
                          "parent": "hat",
                          "inputs": {"SECS": [1, [4, "0.1"]],
                                     "X": [1, [4, "100"]],
                                     "Y": [1, [4, "50"]]},
                          "fields": {}},
               "after": {"opcode": "motion_changexby", "next": null, "parent": "glide",
                          "inputs": {"DX": [1, [4, "1"]]}, "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        let step = 1000.0 / 60.0;
        // 第 0 拍只记录起点并让出，不移动。
        runtime.set_now(0.0);
        runtime.tick();
        assert_eq!(runtime.target("sprite1").expect("角色").x, 0.0);
        // 第 1 拍按 16.7/100 的比例插值。
        runtime.set_now(step);
        runtime.tick();
        let x = runtime.target("sprite1").expect("角色").x;
        assert!(
            (x - 16.666_666_666_7).abs() < 1e-6,
            "插值 X 应当约为 16.67，实际 {x}"
        );
        // 走完 0.1 秒后落到终点，并继续执行下一块。
        for tick in 2..=8 {
            runtime.set_now(tick as f64 * step);
            runtime.tick();
        }
        let target = runtime.target("sprite1").expect("角色");
        assert_eq!(target.x, 101.0, "滑行结束后应当落在 100 再 +1");
        assert_eq!(target.y, 50.0);
    }

    #[test]
    fn point_towards_uses_target_position() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "point",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "point": {"opcode": "motion_pointtowards", "next": null, "parent": "hat",
                          "inputs": {"TOWARDS": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "motion_pointtowards_menu", "next": null, "parent": "point",
                         "inputs": {}, "fields": {"TOWARDS": ["Sprite2", null]}, "shadow": true}
             }},
            {"isStage": false, "name": "Sprite2", "id": "sprite2",
             "x": 42, "y": 42, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 2, "blocks": {}}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        let direction = runtime.target("sprite1").expect("角色").direction;
        assert!(
            (direction - 45.0).abs() < 1e-9,
            "应当面向 45 度，实际 {direction}"
        );
    }

    #[test]
    fn attribute_of_reads_positions_names_and_variables() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "variables": {"g": ["舞台变量", 9]}, "currentCostume": 0,
             "costumes": [{"name": "bg1", "md5ext": "bg1.svg", "rotationCenterX": 0, "rotationCenterY": 0}],
             "blocks": {}, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 12, "y": -3, "direction": 45, "size": 70, "visible": true,
             "currentCostume": 1, "volume": 80, "layerOrder": 1,
             "costumes": [
               {"name": "c1", "md5ext": "c1.svg", "rotationCenterX": 0, "rotationCenterY": 0},
               {"name": "c2", "md5ext": "c2.svg", "rotationCenterX": 0, "rotationCenterY": 0}
             ],
             "variables": {"v": ["本地", 5]}, "blocks": {}}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        assert_eq!(
            runtime.attribute_of("x position", "Sprite1").to_number(),
            12.0
        );
        assert_eq!(
            runtime.attribute_of("direction", "Sprite1").to_number(),
            45.0
        );
        assert_eq!(runtime.attribute_of("size", "Sprite1").to_number(), 70.0);
        assert_eq!(
            runtime
                .attribute_of("costume name", "Sprite1")
                .to_string_value(),
            "c2"
        );
        assert_eq!(
            runtime.attribute_of("costume #", "Sprite1").to_number(),
            2.0
        );
        assert_eq!(runtime.attribute_of("本地", "Sprite1").to_number(), 5.0);
        assert_eq!(
            runtime
                .attribute_of("backdrop name", "_stage_")
                .to_string_value(),
            "bg1"
        );
        assert_eq!(runtime.attribute_of("舞台变量", "_stage_").to_number(), 9.0);
        // 目标不存在时给 0。
        assert_eq!(runtime.attribute_of("x position", "Nope").to_number(), 0.0);
    }

    #[test]
    fn unknown_opcode_is_dispatched_to_extension_host() {
        struct DoubleHost;
        impl ExtensionHost for DoubleHost {
            fn call(&mut self, opcode: &str, args: &Args, _target: &Target) -> Option<Value> {
                if opcode == "fake_double" {
                    return Some(Value::Num(args.get("N").to_number() * 2.0));
                }
                None
            }
        }
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"v": ["v", 0]},
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "set",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "set": {"opcode": "data_setvariableto", "next": null, "parent": "hat",
                        "inputs": {"VALUE": [3, "call"]}, "fields": {"VARIABLE": ["v", "v"]}},
               "call": {"opcode": "fake_double", "next": null, "parent": "set",
                         "inputs": {"N": [1, [4, "21"]]}, "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.set_extension_host(Box::new(DoubleHost));
        runtime.green_flag();
        runtime.tick();
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("v"),
            Some(Value::Num(42.0)),
            "未知 opcode 应当交给扩展宿主"
        );
    }

    #[test]
    fn unknown_opcode_without_host_yields_zero() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"v": ["v", 0]},
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "set",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "set": {"opcode": "data_setvariableto", "next": null, "parent": "hat",
                        "inputs": {"VALUE": [3, "call"]}, "fields": {"VARIABLE": ["v", "v"]}},
               "call": {"opcode": "no_such_block", "next": null, "parent": "set",
                         "inputs": {}, "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("v"),
            Some(Value::Num(0.0))
        );
    }

    #[test]
    fn ask_waits_and_resumes_after_answer() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"v": ["v", ""]},
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "ask",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "ask": {"opcode": "sensing_askandwait", "next": "set",
                        "parent": "hat", "inputs": {"QUESTION": [1, [10, "名字？"]]}, "fields": {}},
               "set": {"opcode": "data_setvariableto", "next": null, "parent": "ask",
                        "inputs": {"VALUE": [3, "rep"]}, "fields": {"VARIABLE": ["v", "v"]}},
               "rep": {"opcode": "sensing_answer", "next": null, "parent": "set",
                        "inputs": {}, "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        assert_eq!(runtime.flags.question.as_deref(), Some("名字？"));
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("v"),
            Some(Value::str("")),
            "没有回答前不该往下走"
        );
        runtime.set_answer("小明".to_string());
        runtime.tick();
        assert_eq!(runtime.flags.question, None);
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("v"),
            Some(Value::str("小明"))
        );
    }

    #[test]
    fn clone_is_inserted_behind_its_parent() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "clone",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "clone": {"opcode": "control_create_clone_of", "next": null,
                          "parent": "hat", "inputs": {"CLONE_OPTION": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "control_create_clone_of_menu", "next": null,
                         "parent": "clone", "inputs": {}, "fields": {"CLONE_OPTION": ["_myself_", null]},
                         "shadow": true}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        let order = runtime.exec_order().to_vec();
        assert_eq!(order.len(), 3, "克隆体应当进入执行顺序：{order:?}");
        assert_eq!(order[0], "stage");
        // 官方 goBehindOther：克隆体占源角色的位置，源角色上移。
        assert!(
            order[1].starts_with("clone-"),
            "克隆体在源角色身后：{order:?}"
        );
        assert_eq!(order[2], "sprite1");
        assert_eq!(runtime.layer_of("sprite1"), Some(2));
    }

    #[test]
    fn goto_moves_to_named_sprite() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "goto",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "goto": {"opcode": "motion_goto", "next": null, "parent": "hat",
                         "inputs": {"TO": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "motion_goto_menu", "next": null, "parent": "goto",
                         "inputs": {}, "fields": {"TO": ["Sprite2", null]}, "shadow": true}
             }},
            {"isStage": false, "name": "Sprite2", "id": "sprite2",
             "x": 42, "y": -17, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 2, "blocks": {}}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        let sprite = runtime.target("sprite1").expect("角色");
        assert_eq!(sprite.x, 42.0);
        assert_eq!(sprite.y, -17.0);
    }

    #[test]
    fn play_sound_emits_command_and_waits() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "sounds": [{"name": "Meow", "md5ext": "m.wav", "rate": 48000,
                          "sampleCount": 48000}],
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "play",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "play": {"opcode": "sound_playuntildone", "next": null, "parent": "hat",
                         "inputs": {"SOUND_MENU": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "sound_sounds_menu", "next": null, "parent": "play",
                         "inputs": {}, "fields": {"SOUND_MENU": ["Meow", null]},
                         "shadow": true}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.set_now(0.0);
        runtime.tick();
        assert_eq!(runtime.flags.sound_commands.len(), 1);
        let command = &runtime.flags.sound_commands[0];
        assert_eq!(command.md5ext, "m.wav");
        assert_eq!(command.volume, 100.0);
        runtime.set_now(500.0);
        runtime.tick();
        assert!(runtime.threads.iter().any(|thread| !thread.done));
        runtime.set_now(1200.0);
        runtime.tick();
        assert!(!runtime.threads.iter().any(|thread| !thread.done));
    }

    #[test]
    fn touching_uses_costume_bounds() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "costumes": [{"name": "c", "md5ext": "a.svg", "rotationCenterX": 50,
                            "rotationCenterY": 50, "bitmapResolution": 1, "dataFormat": "svg"}],
             "blocks": {}},
            {"isStage": false, "name": "Sprite2", "id": "sprite2",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 2,
             "costumes": [{"name": "c", "md5ext": "a.svg", "rotationCenterX": 50,
                            "rotationCenterY": 50, "bitmapResolution": 1, "dataFormat": "svg"}],
             "blocks": {}}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, true, Box::new(OnePassClock::default()));
        runtime.set_costume_size("a.svg", 100.0, 100.0);
        runtime.flags.mouse_x = 0.0;
        runtime.flags.mouse_y = 0.0;
        assert!(runtime.is_touching("sprite1", "_mouse_"));
        assert!(runtime.is_touching("sprite1", "Sprite2"));
        runtime.flags.mouse_x = 200.0;
        assert!(!runtime.is_touching("sprite1", "_mouse_"));
        assert!(!runtime.is_touching("sprite1", "_edge_"));
        if let Some(sprite) = runtime.targets.iter_mut().find(|t| t.id == "sprite1") {
            sprite.set_xy(200.0, 0.0);
        }
        assert!(runtime.is_touching("sprite1", "_edge_"));
    }

    #[test]
    fn say_for_secs_sets_and_clears_bubble() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "say",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "say": {"opcode": "looks_sayforsecs", "next": null, "parent": "hat",
                        "inputs": {"TEXT": [1, [10, "hi"]], "SECS": [1, [4, "0.1"]]},
                        "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, true, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.set_now(0.0);
        runtime.tick();
        assert_eq!(runtime.target("sprite1").expect("角色").say, "hi");
        runtime.set_now(50.0);
        runtime.tick();
        assert_eq!(runtime.target("sprite1").expect("角色").say, "hi");
        runtime.set_now(200.0);
        runtime.tick();
        assert_eq!(runtime.target("sprite1").expect("角色").say, "");
    }

    #[test]
    fn say_for_secs_accepts_editor_message_input() {
        // 编辑器自建作品用内部输入名 MESSAGE（sb3 导入路径用 TEXT）。
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "say",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "say": {"opcode": "looks_sayforsecs", "next": null, "parent": "hat",
                        "inputs": {"MESSAGE": [1, [10, "你好"]], "SECS": [1, [4, "0.1"]]},
                        "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, true, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.set_now(0.0);
        runtime.tick();
        assert_eq!(runtime.target("sprite1").expect("角色").say, "你好");
    }

    #[test]
    fn key_press_starts_matching_and_any_hats() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"a": ["a", 0], "any": ["any", 0]},
             "blocks": {
               "hatA": {"opcode": "event_whenkeypressed", "next": "addA",
                         "parent": null, "inputs": {},
                         "fields": {"KEY_OPTION": ["a", null]}, "topLevel": true},
               "addA": {"opcode": "data_changevariableby", "next": null, "parent": "hatA",
                         "inputs": {"VALUE": [1, [4, "1"]]}, "fields": {"VARIABLE": ["a", "a"]}},
               "hatAny": {"opcode": "event_whenkeypressed", "next": "addAny",
                           "parent": null, "inputs": {},
                           "fields": {"KEY_OPTION": ["any", null]}, "topLevel": true},
               "addAny": {"opcode": "data_changevariableby", "next": null, "parent": "hatAny",
                           "inputs": {"VALUE": [1, [4, "10"]]}, "fields": {"VARIABLE": ["any", "any"]}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();

        runtime.key_press("a");
        runtime.tick();
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("a"),
            Some(Value::Num(1.0))
        );
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("any"),
            Some(Value::Num(10.0))
        );

        // 别的键只触发 any。
        runtime.key_press("space");
        runtime.tick();
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("a"),
            Some(Value::Num(1.0))
        );
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("any"),
            Some(Value::Num(20.0))
        );
    }

    #[test]
    fn click_starts_only_the_clicked_targets_script() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "variables": {"clicks": ["clicks", 0]}, "blocks": {
               "stageHat": {"opcode": "event_whenstageclicked", "next": "stageAdd",
                             "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "stageAdd": {"opcode": "data_changevariableby", "next": null,
                             "parent": "stageHat", "inputs": {"VALUE": [1, [4, "1"]]},
                             "fields": {"VARIABLE": ["clicks", "clicks"]}}
             }, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"hits": ["hits", 0]},
             "blocks": {
               "spriteHat": {"opcode": "event_whenthisspriteclicked", "next": "spriteAdd",
                              "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "spriteAdd": {"opcode": "data_changevariableby", "next": null,
                              "parent": "spriteHat", "inputs": {"VALUE": [1, [4, "2"]]},
                              "fields": {"VARIABLE": ["hits", "hits"]}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();

        runtime.click("sprite1");
        runtime.tick();
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("hits"),
            Some(Value::Num(2.0)),
            "点角色应当只启动角色的点击帽子"
        );
        assert_eq!(
            runtime
                .target("stage")
                .expect("舞台")
                .lookup_variable("clicks"),
            Some(Value::Num(0.0)),
            "舞台帽子不该被角色点击触发"
        );

        runtime.click("stage");
        runtime.tick();
        assert_eq!(
            runtime
                .target("stage")
                .expect("舞台")
                .lookup_variable("clicks"),
            Some(Value::Num(1.0)),
            "点舞台应当启动舞台帽子"
        );
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("hits"),
            Some(Value::Num(2.0)),
            "角色帽子不该被舞台点击触发"
        );

        // 不存在的目标：什么也不发生。
        assert!(runtime.click("nope").is_empty());
    }

    #[test]
    fn repeated_broadcast_restarts_instead_of_double_running() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "broadcasts": {"b1": "go"}, "blocks": {}, "currentCostume": 0,
             "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "variables": {"v": ["v", 0]},
             "blocks": {
               "send1": {"opcode": "event_whenflagclicked", "next": "b1",
                          "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "b1": {"opcode": "event_broadcast", "next": null, "parent": "send1",
                       "inputs": {"BROADCAST_INPUT": [1, [11, "go", "b1"]]}, "fields": {}},
               "send2": {"opcode": "event_whenflagclicked", "next": "b2",
                          "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "b2": {"opcode": "event_broadcast", "next": null, "parent": "send2",
                       "inputs": {"BROADCAST_INPUT": [1, [11, "go", "b1"]]}, "fields": {}},
               "recv": {"opcode": "event_whenbroadcastreceived", "next": "change",
                         "parent": null, "inputs": {},
                         "fields": {"BROADCAST_OPTION": ["go", "b1"]}, "topLevel": true},
               "change": {"opcode": "data_changevariableby", "next": null, "parent": "recv",
                           "inputs": {"VALUE": [1, [4, "3"]]}, "fields": {"VARIABLE": ["v", "v"]}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        assert_eq!(
            runtime
                .target("sprite1")
                .expect("角色")
                .lookup_variable("v"),
            Some(Value::Num(3.0)),
            "同一拍两次广播只应让接收脚本跑一次（重启而不是并行）"
        );
    }

    #[test]
    fn broadcast_reaches_clones_too() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "broadcasts": {"b1": "go"}, "blocks": {}, "currentCostume": 0,
             "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat1": {"opcode": "event_whenflagclicked", "next": "clone",
                         "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "clone": {"opcode": "control_create_clone_of", "next": "send",
                          "parent": "hat1", "inputs": {"CLONE_OPTION": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "control_create_clone_of_menu", "next": null,
                         "parent": "clone", "inputs": {}, "fields": {"CLONE_OPTION": ["_myself_", null]},
                         "shadow": true},
               "send": {"opcode": "event_broadcast", "next": null, "parent": "clone",
                         "inputs": {"BROADCAST_INPUT": [1, [11, "go", "b1"]]}, "fields": {}},
               "recv": {"opcode": "event_whenbroadcastreceived", "next": "move",
                         "parent": null, "inputs": {},
                         "fields": {"BROADCAST_OPTION": ["go", "b1"]}, "topLevel": true},
               "move": {"opcode": "motion_changexby", "next": null, "parent": "recv",
                         "inputs": {"DX": [1, [4, "5"]]}, "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        let original = runtime.target("sprite1").expect("原角色");
        assert_eq!(original.x, 5.0, "原角色应当收到广播");
        let clone = runtime
            .targets
            .iter()
            .find(|target| target.is_clone)
            .expect("应当有克隆体");
        assert_eq!(clone.x, 5.0, "克隆体也应当收到广播");
    }

    #[test]
    fn backdrop_switch_targets_stage_costumes() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "costumes": [
               {"name": "bg1", "md5ext": "bg1.svg", "rotationCenterX": 0, "rotationCenterY": 0},
               {"name": "bg2", "md5ext": "bg2.svg", "rotationCenterX": 0, "rotationCenterY": 0}
             ],
             "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "costumes": [
               {"name": "c1", "md5ext": "c1.svg", "rotationCenterX": 0, "rotationCenterY": 0}
             ],
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "switch",
                        "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
               "switch": {"opcode": "looks_switchbackdropto", "next": "next",
                           "parent": "hat", "inputs": {"BACKDROP": [1, "menu"]}, "fields": {}},
               "menu": {"opcode": "looks_backdrops", "next": null, "parent": "switch",
                         "inputs": {}, "fields": {"BACKDROP": ["bg2", null]}, "shadow": true},
               "next": {"opcode": "looks_nextbackdrop", "next": null, "parent": "switch",
                         "inputs": {}, "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        // 先切到 bg2（下标 1），再 next 回到 bg1（下标 0）。
        assert_eq!(runtime.target("stage").expect("舞台").current_costume, 0);
    }

    #[test]
    fn edge_hat_fires_once_when_timer_exceeds() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
             "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whengreaterthan", "next": "move",
                        "parent": null,
                        "inputs": {"WHENGREATERTHANMENU": [1, "menu"],
                                   "VALUE": [1, [4, "0.1"]]},
                        "fields": {}, "topLevel": true},
               "menu": {"opcode": "event_whengreaterthanmenu", "next": null,
                         "parent": "hat",
                         "inputs": {}, "fields": {"WHENGREATERTHANMENU": ["TIMER", null]},
                         "shadow": true},
               "move": {"opcode": "motion_changexby", "next": null, "parent": "hat",
                         "inputs": {"DX": [1, [4, "10"]]}, "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        let step = runtime.step_time_ms;
        for tick in 0..10 {
            runtime.set_now(tick as f64 * step);
            runtime.tick();
            if tick == 8 {
                assert_eq!(runtime.target("sprite1").expect("角色").x, 10.0);
            }
        }
        // 只触发一次（上升沿），不会每拍都加。
        assert_eq!(runtime.target("sprite1").expect("角色").x, 10.0);
    }

    #[test]
    fn wait_takes_a_second_of_ticks() {
        let json = PROJECT.replace(
            r#""move": {"opcode": "motion_movesteps", "next": null, "parent": "hat",
                     "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}"#,
            r#""move": {"opcode": "control_wait", "next": null, "parent": "hat",
                     "inputs": {"DURATION": [1, [4, "1"]]}, "fields": {}}"#,
        );
        let project = Project::from_json_str(&json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        let step = runtime.step_time_ms;
        // 第 1 拍：进入等待并让出；之后 60 拍后（1000ms）继续到结束。
        for tick in 0..70 {
            runtime.set_now(tick as f64 * step);
            runtime.tick();
        }
        assert!(runtime.threads.is_empty(), "等待应在约 60 拍后结束");
    }
    #[test]
    fn legacy_control_while_for_each_counters_and_all_at_once() {
        let json = r#"{
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage",
             "variables": {"v": ["v", 0], "f": ["f", 0], "c": ["c", 0]},
             "lists": {}, "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1",
             "variables": {}, "lists": {}, "x": 0, "y": 0, "direction": 90,
             "size": 100, "visible": true, "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "while", "parent": null,
                        "inputs": {}, "fields": {}, "topLevel": true},
               "while": {"opcode": "control_while", "next": "foreach", "parent": "hat",
                          "inputs": {"CONDITION": [2, "lt"], "SUBSTACK": [2, "incv"]}, "fields": {}},
               "lt": {"opcode": "operator_lt", "next": null, "parent": "while",
                       "inputs": {"OPERAND1": [3, "varv", [10, ""]], "OPERAND2": [1, [4, "3"]]}, "fields": {}},
               "varv": {"opcode": "data_variable", "next": null, "parent": "lt",
                         "inputs": {}, "fields": {"VARIABLE": ["v", "v"]}},
               "incv": {"opcode": "data_changevariableby", "next": null, "parent": "while",
                         "inputs": {"VALUE": [1, [4, "1"]]}, "fields": {"VARIABLE": ["v", "v"]}},
               "foreach": {"opcode": "control_for_each", "next": "inc1", "parent": "while",
                            "inputs": {"VALUE": [1, [4, "3"]]}, "fields": {"VARIABLE": ["f", "f"]}},
               "inc1": {"opcode": "control_incr_counter", "next": "inc2", "parent": "foreach",
                         "inputs": {}, "fields": {}},
               "inc2": {"opcode": "control_incr_counter", "next": "setc", "parent": "inc1",
                         "inputs": {}, "fields": {}},
               "setc": {"opcode": "data_setvariableto", "next": "all", "parent": "inc2",
                         "inputs": {"VALUE": [3, "getc", [10, ""]]}, "fields": {"VARIABLE": ["c", "c"]}},
               "getc": {"opcode": "control_get_counter", "next": null, "parent": "setc",
                         "inputs": {}, "fields": {}},
               "all": {"opcode": "control_all_at_once", "next": null, "parent": "setc",
                        "inputs": {"SUBSTACK": [2, "incv10"]}, "fields": {}},
               "incv10": {"opcode": "data_changevariableby", "next": null, "parent": "all",
                           "inputs": {"VALUE": [1, [4, "10"]]}, "fields": {"VARIABLE": ["v", "v"]}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        for step in 0..30 {
            runtime.set_now(f64::from(step) * (1000.0 / 60.0));
            runtime.tick();
        }
        let stage = runtime.target("stage").expect("舞台");
        assert_eq!(
            stage.lookup_variable("v").map(|value| value.to_number()),
            Some(13.0)
        );
        assert_eq!(
            stage.lookup_variable("f").map(|value| value.to_number()),
            Some(3.0)
        );
        assert_eq!(
            stage.lookup_variable("c").map(|value| value.to_number()),
            Some(2.0)
        );
    }
    #[test]
    fn pen_extension_emits_stroke_commands() {
        let json = r#"{
          "extensions": ["pen"],
          "targets": [
            {"isStage": true, "name": "Stage", "id": "stage", "variables": {},
             "lists": {}, "blocks": {}, "currentCostume": 0, "volume": 100, "layerOrder": 0},
            {"isStage": false, "name": "Sprite1", "id": "sprite1", "variables": {},
             "lists": {}, "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
             "currentCostume": 0, "volume": 100, "layerOrder": 1,
             "blocks": {
               "hat": {"opcode": "event_whenflagclicked", "next": "down", "parent": null,
                        "inputs": {}, "fields": {}, "topLevel": true},
               "down": {"opcode": "pen_penDown", "next": "move", "parent": "hat",
                         "inputs": {}, "fields": {}},
               "move": {"opcode": "motion_movesteps", "next": null, "parent": "down",
                         "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
             }}
          ]
        }"#;
        let project = Project::from_json_str(json).expect("项目应当可解析");
        let mut runtime = Runtime::new(project, false, Box::new(OnePassClock::default()));
        runtime.green_flag();
        runtime.tick();
        assert!(runtime.flags.pen_enabled);
        assert!(
            !runtime.flags.pen_commands.is_empty(),
            "落笔移动后应产生画笔命令"
        );
    }
}

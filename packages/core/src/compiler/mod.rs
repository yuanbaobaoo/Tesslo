//! 积木 → IR → 执行体。
//!
//! 每个目标编译成一个**代码空间**（`Program`）：帽子脚本是入口，自定义
//! 积木定义是过程体，二者共享同一段指令，调用用 `CallProcedure` / `Return`
//! 走线程内的调用栈。
//!
//! 让出点对齐官方 sequencer：
//! - 非 warp 的循环，每轮末尾让出一拍；warp 内只有超过 500ms 才让出；
//! - `等待` 由调度器计时，不阻塞；
//! - 其余积木连续执行，直到遇到让出点。

use std::collections::HashMap;

use crate::model::blocks::{Block, BlockContainer, Input};
use crate::model::target::Target;
use crate::value::Value;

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

struct Compiler<'a> {
    blocks: &'a BlockContainer,
    code: Vec<Instr>,
    entries: Vec<Entry>,
    routines: HashMap<String, Routine>,
}

impl Compiler<'_> {
    /// 展开全部可启动的帽子脚本。
    fn emit_entries(&mut self) {
        for hat_id in self.blocks.top_level() {
            let Some(hat) = self.blocks.get(hat_id) else {
                continue;
            };
            let hat_match = match hat.opcode.as_str() {
                "event_whenflagclicked" => None,
                "event_whenbroadcastreceived" => hat
                    .fields
                    .get("BROADCAST_OPTION")
                    .map(|field| field.value.clone()),
                "control_start_as_clone" => None,
                "event_whengreaterthan" | "event_whentouchingobject" => None,
                "event_whenbackdropswitchesto" => {
                    hat.fields.get("BACKDROP").map(|field| field.value.clone())
                }
                "event_whenthisspriteclicked" | "event_whenstageclicked" => None,
                "event_whenkeypressed" => hat
                    .fields
                    .get("KEY_OPTION")
                    .map(|field| field.value.clone()),
                _ => continue,
            };
            // 边沿触发帽子：谓词就是帽子块本身的原语。
            let predicate = if hat.opcode == "event_whengreaterthan"
                || hat.opcode == "event_whentouchingobject"
            {
                Some(Expr::Call {
                    op: hat.opcode.clone(),
                    args: self.args_of(hat),
                    block: hat_id.to_string(),
                })
            } else {
                None
            };
            let start = self.code.len();
            self.emit_sequence(hat.next.as_deref());
            self.code.push(Instr::End);
            self.entries.push(Entry {
                hat_id: hat_id.to_string(),
                hat_opcode: hat.opcode.clone(),
                hat_match,
                predicate,
                start,
            });
        }
    }

    /// 展开自定义积木定义。
    fn emit_routines(&mut self) {
        let definitions: Vec<String> = self
            .blocks
            .top_level()
            .into_iter()
            .filter(|id| {
                self.blocks
                    .get(id)
                    .map(|block| block.opcode == "procedures_definition")
                    .unwrap_or(false)
            })
            .map(str::to_string)
            .collect();
        for definition_id in definitions {
            let Some(definition) = self.blocks.get(&definition_id) else {
                continue;
            };
            let Some(prototype_id) = input_block_id(definition, "custom_block") else {
                continue;
            };
            let Some(prototype) = self.blocks.get(&prototype_id) else {
                continue;
            };
            let Some(mutation) = &prototype.mutation else {
                continue;
            };
            let start = self.code.len();
            self.emit_sequence(definition.next.as_deref());
            self.code.push(Instr::Return);
            self.routines.insert(
                mutation.proccode.clone(),
                Routine {
                    start,
                    warp: mutation.warp,
                    argument_ids: mutation.argument_ids.clone(),
                    argument_names: mutation.argument_names.clone(),
                },
            );
        }
    }

    /// 顺序展开一条积木链。
    fn emit_sequence(&mut self, start: Option<&str>) {
        let mut cursor = start.map(str::to_string);
        while let Some(id) = cursor {
            let Some(block) = self.blocks.get(&id) else {
                break;
            };
            self.emit_block(&id, block);
            cursor = block.next.clone();
        }
    }

    /// 展开单块积木。
    fn emit_block(&mut self, id: &str, block: &Block) {
        match block.opcode.as_str() {
            "control_if" => {
                let cond = self.expr_of_input(block, "CONDITION");
                let patch = self.code.len();
                self.code.push(Instr::JumpIfFalse { cond, target: 0 });
                if let Some(body) = input_block_id(block, "SUBSTACK") {
                    self.emit_sequence(Some(&body));
                }
                let end = self.code.len();
                self.patch_jump(patch, end);
            }
            "control_if_else" => {
                let cond = self.expr_of_input(block, "CONDITION");
                let patch = self.code.len();
                self.code.push(Instr::JumpIfFalse { cond, target: 0 });
                if let Some(body) = input_block_id(block, "SUBSTACK") {
                    self.emit_sequence(Some(&body));
                }
                let jump_end = self.code.len();
                self.code.push(Instr::Jump(0));
                let else_at = self.code.len();
                self.patch_jump(patch, else_at);
                if let Some(body) = input_block_id(block, "SUBSTACK2") {
                    self.emit_sequence(Some(&body));
                }
                let end = self.code.len();
                self.patch_jump(jump_end, end);
            }
            "control_repeat" => {
                let times = self.expr_of_input(block, "TIMES");
                self.code.push(Instr::RepeatBegin { times });
                let check = self.code.len();
                self.code.push(Instr::RepeatCheck { exit: 0 });
                if let Some(body) = input_block_id(block, "SUBSTACK") {
                    self.emit_sequence(Some(&body));
                }
                self.code.push(Instr::Yield);
                self.code.push(Instr::Jump(check));
                let end = self.code.len();
                if let Some(Instr::RepeatCheck { exit }) = self.code.get_mut(check) {
                    *exit = end;
                }
            }
            "control_while" => {
                // 条件为真时循环；每轮让出一拍。
                let start = self.code.len();
                let cond = self.expr_of_input(block, "CONDITION");
                let patch = self.code.len();
                self.code.push(Instr::JumpIfFalse { cond, target: 0 });
                if let Some(body) = input_block_id(block, "SUBSTACK") {
                    self.emit_sequence(Some(&body));
                }
                self.code.push(Instr::Yield);
                self.code.push(Instr::Jump(start));
                let end = self.code.len();
                self.patch_jump(patch, end);
            }
            "control_for_each" => {
                let value = self.expr_of_input(block, "VALUE");
                let variable = block
                    .fields
                    .get("VARIABLE")
                    .and_then(|field| field.id.clone())
                    .unwrap_or_default();
                self.code.push(Instr::ForEachBegin { value });
                let check = self.code.len();
                self.code.push(Instr::ForEachNext { variable, exit: 0 });
                if let Some(body) = input_block_id(block, "SUBSTACK") {
                    self.emit_sequence(Some(&body));
                }
                self.code.push(Instr::Yield);
                self.code.push(Instr::Jump(check));
                let end = self.code.len();
                if let Some(Instr::ForEachNext { exit, .. }) = self.code.get_mut(check) {
                    *exit = end;
                }
            }
            "control_all_at_once" => {
                // Scratch 2 兼容：等价于把循环体直接跑一遍（不 warp）。
                if let Some(body) = input_block_id(block, "SUBSTACK") {
                    self.emit_sequence(Some(&body));
                }
            }
            "control_forever" => {
                // 无限循环：只有"循环体 + 让出 + 跳回"，不压计数帧。
                let start = self.code.len();
                if let Some(body) = input_block_id(block, "SUBSTACK") {
                    self.emit_sequence(Some(&body));
                }
                self.code.push(Instr::Yield);
                self.code.push(Instr::Jump(start));
            }
            "control_repeat_until" => {
                let start = self.code.len();
                let cond = self.expr_of_input(block, "CONDITION");
                let patch = self.code.len();
                self.code.push(Instr::JumpIfTrue { cond, target: 0 });
                if let Some(body) = input_block_id(block, "SUBSTACK") {
                    self.emit_sequence(Some(&body));
                }
                self.code.push(Instr::Yield);
                self.code.push(Instr::Jump(start));
                let end = self.code.len();
                self.patch_jump(patch, end);
            }
            "control_wait_until" => {
                let cond = self.expr_of_input(block, "CONDITION");
                self.code.push(Instr::WaitUntil { cond });
            }
            "control_wait" => {
                let secs = self.expr_of_input(block, "DURATION");
                self.code.push(Instr::Wait {
                    secs,
                    block: id.to_string(),
                });
            }
            "control_stop" => {
                let option = block
                    .fields
                    .get("STOP_OPTION")
                    .map(|field| field.value.as_str())
                    .unwrap_or("all");
                if option == "all" {
                    self.code.push(Instr::StopAll);
                }
                if option == "this script" {
                    self.code.push(Instr::End);
                }
                if option == "other scripts in sprite" || option == "other scripts in stage" {
                    self.code.push(Instr::StopOtherScripts);
                }
            }
            "control_create_clone_of" => {
                let option = self
                    .menu_value(block, "CLONE_OPTION")
                    .map(|value| Expr::Lit(Value::Str(value)))
                    .unwrap_or(Expr::Lit(Value::str("_myself_")));
                self.code.push(Instr::CreateClone { option });
            }
            "sensing_askandwait" => {
                self.code.push(Instr::Ask {
                    question: self.expr_of_input(block, "QUESTION"),
                    block: id.to_string(),
                });
            }
            "looks_gotofrontback" => {
                let front = block
                    .fields
                    .get("FRONT_BACK")
                    .map(|field| field.value == "front")
                    .unwrap_or(false);
                self.code.push(Instr::GoToFrontBack { front });
            }
            // 官方 opcode 是 `looks_goforwardbackwardlayers`（不是 ...backward）。
            "looks_goforwardbackwardlayers" => {
                let forward = block
                    .fields
                    .get("FORWARD_BACKWARD")
                    .map(|field| field.value == "forward")
                    .unwrap_or(false);
                self.code.push(Instr::GoForwardBackward {
                    forward,
                    layers: self.expr_of_input(block, "NUM"),
                });
            }
            "motion_glidesecstoxy" => {
                self.code.push(Instr::Glide {
                    secs: self.expr_of_input(block, "SECS"),
                    x: self.expr_of_input(block, "X"),
                    y: self.expr_of_input(block, "Y"),
                });
            }
            "motion_goto" => {
                self.code.push(Instr::GoTo {
                    to: self.expr_of_input(block, "TO"),
                });
            }
            "motion_pointtowards" => {
                self.code.push(Instr::PointTowards {
                    towards: self.expr_of_input(block, "TOWARDS"),
                });
            }
            "motion_glideto" => {
                self.code.push(Instr::GlideTo {
                    secs: self.expr_of_input(block, "SECS"),
                    to: self.expr_of_input(block, "TO"),
                });
            }
            "sound_play" => {
                self.code.push(Instr::PlaySound {
                    sound: self.expr_of_input(block, "SOUND_MENU"),
                    wait: false,
                });
            }
            "sound_playuntildone" => {
                self.code.push(Instr::PlaySound {
                    sound: self.expr_of_input(block, "SOUND_MENU"),
                    wait: true,
                });
            }
            "sound_stopallsounds" => {
                self.code.push(Instr::StopAllSounds);
            }
            "looks_sayforsecs" | "looks_thinkforsecs" => {
                // sb3 官方格式的输入名是 TEXT；编辑器自建作品沿用内部名 MESSAGE。
                let text = if block.inputs.contains_key("TEXT") {
                    self.expr_of_input(block, "TEXT")
                } else {
                    self.expr_of_input(block, "MESSAGE")
                };
                self.code.push(Instr::SayForSecs {
                    text,
                    secs: self.expr_of_input(block, "SECS"),
                    think: block.opcode == "looks_thinkforsecs",
                });
            }
            "looks_switchbackdroptoandwait" => {
                let menu = self.expr_of_input(block, "BACKDROP");
                self.code.push(Instr::SwitchBackdropAndWait { menu });
            }
            "looks_switchbackdropto" => {
                let menu = self.expr_of_input(block, "BACKDROP");
                self.code.push(Instr::SwitchBackdrop { menu });
            }
            "looks_nextbackdrop" => {
                self.code.push(Instr::NextBackdrop);
            }
            "control_delete_this_clone" => {
                self.code.push(Instr::DeleteThisClone);
            }
            "event_broadcast" => {
                let name = self.expr_of_input(block, "BROADCAST_INPUT");
                self.code.push(Instr::Broadcast { name });
            }
            "event_broadcastandwait" => {
                let name = self.expr_of_input(block, "BROADCAST_INPUT");
                self.code.push(Instr::BroadcastAndWait { name });
            }
            "procedures_call" => {
                let Some(mutation) = &block.mutation else {
                    return;
                };
                let args = mutation
                    .argument_ids
                    .iter()
                    .filter_map(|argument_id| {
                        block
                            .inputs
                            .get(argument_id)
                            .map(|input| (argument_id.clone(), self.expr_of(input)))
                    })
                    .collect();
                self.code.push(Instr::CallProcedure {
                    proccode: mutation.proccode.clone(),
                    args,
                    block: id.to_string(),
                });
            }
            _ => {
                self.code.push(Instr::Call {
                    op: block.opcode.clone(),
                    args: self.args_of(block),
                    block: id.to_string(),
                });
            }
        }
    }

    /// 把积木的输入与字段转成实参表达式。
    fn args_of(&self, block: &Block) -> Vec<(String, Expr)> {
        let mut args: Vec<(String, Expr)> = Vec::new();
        for (name, input) in &block.inputs {
            args.push((name.clone(), self.expr_of(input)));
        }
        for (name, field) in &block.fields {
            args.push((name.clone(), Expr::Lit(Value::Str(field.value.clone()))));
            if let Some(field_id) = &field.id {
                args.push((
                    format!("{name}_ID"),
                    Expr::Lit(Value::Str(field_id.clone())),
                ));
            }
        }
        args
    }

    /// 输入 → 表达式。
    fn expr_of_input(&self, block: &Block, name: &str) -> Expr {
        match block.inputs.get(name) {
            Some(input) => self.expr_of(input),
            None => Expr::Lit(Value::Num(0.0)),
        }
    }

    /// 输入值 → 表达式。
    fn expr_of(&self, input: &Input) -> Expr {
        match input {
            Input::Lit(value) => Expr::Lit(value.clone()),
            Input::Variable(id) => Expr::Var(id.clone()),
            Input::Block(id) => self.expr_of_block(id),
            Input::Empty => Expr::Lit(Value::Num(0.0)),
        }
    }

    /// 报告器积木 → 表达式。
    fn expr_of_block(&self, id: &str) -> Expr {
        let Some(block) = self.blocks.get(id) else {
            return Expr::Lit(Value::Num(0.0));
        };
        // 菜单块是影子块：官方命名不统一（`looks_costume`、
        // `control_create_clone_of_menu`、`event_whengreaterthanmenu` 都有），
        // 按"shadow + 有字段"识别，取第一个字段当字面量。
        if block.shadow && !block.fields.is_empty() {
            return block
                .fields
                .values()
                .next()
                .map(|field| Expr::Lit(Value::Str(field.value.clone())))
                .unwrap_or(Expr::Lit(Value::Num(0.0)));
        }
        // 参数报告器不是原语：直接读取调用栈里的参数。
        if block.opcode == "argument_reporter_string_number"
            || block.opcode == "argument_reporter_boolean"
        {
            let name = block
                .fields
                .get("VALUE")
                .map(|field| field.value.clone())
                .unwrap_or_default();
            return Expr::Param(name);
        }
        if block.opcode == "sensing_touchingobject" {
            return Expr::TouchingObject {
                object: Box::new(self.expr_of_input(block, "TOUCHINGOBJECTMENU")),
            };
        }
        if block.opcode == "sensing_distanceto" {
            return Expr::DistanceTo {
                to: Box::new(self.expr_of_input(block, "DISTANCETOMENU")),
            };
        }
        // 侦测「属性 of 目标」：属性与目标都要在运行时求值。
        if block.opcode == "sensing_of" {
            // PROPERTY 是下拉**字段**，OBJECT 是菜单**输入**。
            let property = block
                .fields
                .get("PROPERTY")
                .map(|field| Expr::Lit(Value::Str(field.value.clone())))
                .unwrap_or(Expr::Lit(Value::Str(String::new())));
            return Expr::Of {
                property: Box::new(property),
                object: Box::new(self.expr_of_input(block, "OBJECT")),
            };
        }
        Expr::Call {
            op: block.opcode.clone(),
            args: self.args_of(block),
            block: id.to_string(),
        }
    }

    /// 取下拉菜单的值：菜单块（如 `control_create_clone_of_menu`）的字段。
    ///
    /// @param block - 使用菜单的积木。
    /// @param name - 输入名。
    /// @returns 菜单值；缺省为 `None`。
    fn menu_value(&self, block: &Block, name: &str) -> Option<String> {
        match block.inputs.get(name) {
            Some(Input::Block(id)) => {
                let menu = self.blocks.get(id)?;
                menu.fields
                    .get("CLONE_OPTION")
                    .or_else(|| menu.fields.values().next())
                    .map(|field| field.value.clone())
            }
            Some(Input::Lit(Value::Str(text))) => Some(text.clone()),
            _ => None,
        }
    }

    /// 回填跳转目标。
    fn patch_jump(&mut self, index: usize, target: usize) {
        match self.code.get_mut(index) {
            Some(Instr::JumpIfFalse { target: slot, .. })
            | Some(Instr::JumpIfTrue { target: slot, .. })
            | Some(Instr::Jump(slot)) => *slot = target,
            _ => {}
        }
    }
}

/// 取分支输入指向的积木 ID。
fn input_block_id(block: &Block, name: &str) -> Option<String> {
    match block.inputs.get(name) {
        Some(Input::Block(id)) => Some(id.clone()),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::blocks::Mutation;
    use std::collections::HashMap;

    fn block(opcode: &str, next: Option<&str>, inputs: Vec<(&str, Input)>) -> Block {
        let mut map = HashMap::new();
        for (name, input) in inputs {
            map.insert(name.to_string(), input);
        }
        Block {
            opcode: opcode.to_string(),
            next: next.map(str::to_string),
            inputs: map,
            fields: HashMap::new(),
            top_level: false,
            shadow: false,
            mutation: None,
        }
    }

    fn target() -> Target {
        Target::new("s", "Sprite1", false)
    }

    #[test]
    fn compiles_move_then_end() {
        let mut target = target();
        target.blocks.insert(
            "hat".to_string(),
            Block {
                opcode: "event_whenflagclicked".to_string(),
                next: Some("move".to_string()),
                inputs: HashMap::new(),
                fields: HashMap::new(),
                top_level: true,
                shadow: false,
                mutation: None,
            },
        );
        target.blocks.insert(
            "move".to_string(),
            block(
                "motion_movesteps",
                None,
                vec![("STEPS", Input::Lit(Value::Num(10.0)))],
            ),
        );
        let program = compile(&target);
        assert_eq!(program.entries.len(), 1);
        assert_eq!(program.entries[0].hat_opcode, "event_whenflagclicked");
        assert!(matches!(program.code[0], Instr::Call { .. }));
        assert!(matches!(program.code[1], Instr::End));
    }

    #[test]
    fn repeat_emits_begin_check_yield_jump() {
        let mut target = target();
        target.blocks.insert(
            "hat".to_string(),
            Block {
                opcode: "event_whenflagclicked".to_string(),
                next: Some("repeat".to_string()),
                inputs: HashMap::new(),
                fields: HashMap::new(),
                top_level: true,
                shadow: false,
                mutation: None,
            },
        );
        target.blocks.insert(
            "repeat".to_string(),
            block(
                "control_repeat",
                None,
                vec![
                    ("TIMES", Input::Lit(Value::Num(3.0))),
                    ("SUBSTACK", Input::Block("move".to_string())),
                ],
            ),
        );
        target.blocks.insert(
            "move".to_string(),
            block(
                "motion_movesteps",
                None,
                vec![("STEPS", Input::Lit(Value::Num(1.0)))],
            ),
        );
        let program = compile(&target);
        let code = &program.code;
        assert!(matches!(code[0], Instr::RepeatBegin { .. }));
        assert!(matches!(code[1], Instr::RepeatCheck { .. }));
        assert!(matches!(code[2], Instr::Call { .. }));
        assert!(matches!(code[3], Instr::Yield));
        assert!(matches!(code[4], Instr::Jump(1)));
    }

    #[test]
    fn compiles_procedure_definition_and_call() {
        let mut target = target();
        target.blocks.insert(
            "hat".to_string(),
            Block {
                opcode: "event_whenflagclicked".to_string(),
                next: Some("call".to_string()),
                inputs: HashMap::new(),
                fields: HashMap::new(),
                top_level: true,
                shadow: false,
                mutation: None,
            },
        );
        let mut call = block(
            "procedures_call",
            None,
            vec![("arg1", Input::Lit(Value::Num(5.0)))],
        );
        call.mutation = Some(Mutation {
            proccode: "do %s".to_string(),
            argument_ids: vec!["arg1".to_string()],
            argument_names: vec!["x".to_string()],
            warp: true,
        });
        target.blocks.insert("call".to_string(), call);

        let mut definition = block(
            "procedures_definition",
            Some("move"),
            vec![("custom_block", Input::Block("proto".to_string()))],
        );
        definition.top_level = true;
        target.blocks.insert("definition".to_string(), definition);
        let mut prototype = block("procedures_prototype", None, vec![]);
        prototype.mutation = Some(Mutation {
            proccode: "do %s".to_string(),
            argument_ids: vec!["arg1".to_string()],
            argument_names: vec!["x".to_string()],
            warp: true,
        });
        target.blocks.insert("proto".to_string(), prototype);
        target.blocks.insert(
            "move".to_string(),
            block(
                "motion_movesteps",
                None,
                vec![("STEPS", Input::Lit(Value::Num(1.0)))],
            ),
        );

        let program = compile(&target);
        assert!(program.routines.contains_key("do %s"));
        let routine = program.routines.get("do %s").expect("过程");
        assert!(routine.warp);
        assert!(matches!(
            program.code[0],
            Instr::CallProcedure { ref proccode, .. } if proccode == "do %s"
        ));
        assert!(matches!(program.code[routine.start + 1], Instr::Return));
    }
}

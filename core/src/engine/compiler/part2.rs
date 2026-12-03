//! 由 `mod.rs` 拆分出来。

use super::*;

impl Compiler<'_> {
    /// 展开全部可启动的帽子脚本。
    pub fn emit_entries(&mut self) {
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
    pub fn emit_routines(&mut self) {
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
    pub fn emit_sequence(&mut self, start: Option<&str>) {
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
    pub fn emit_block(&mut self, id: &str, block: &Block) {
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
            // 音乐扩展：发声类积木带等待语义，走专用指令。
            "music_playDrumForBeats" | "music_midiPlayDrumForBeats" => {
                self.code.push(Instr::MusicDrum {
                    drum: self.expr_of_input(block, "DRUM"),
                    midi: block.opcode == "music_midiPlayDrumForBeats",
                    beats: self.expr_of_input(block, "BEATS"),
                    block: id.to_string(),
                });
            }
            "music_restForBeats" => {
                self.code.push(Instr::MusicRest {
                    beats: self.expr_of_input(block, "BEATS"),
                    block: id.to_string(),
                });
            }
            "music_playNoteForBeats" => {
                self.code.push(Instr::MusicNote {
                    note: self.expr_of_input(block, "NOTE"),
                    beats: self.expr_of_input(block, "BEATS"),
                    block: id.to_string(),
                });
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
    pub fn args_of(&self, block: &Block) -> Vec<(String, Expr)> {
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
    pub fn expr_of_input(&self, block: &Block, name: &str) -> Expr {
        match block.inputs.get(name) {
            Some(input) => self.expr_of(input),
            None => Expr::Lit(Value::Num(0.0)),
        }
    }

    /// 输入值 → 表达式。
    pub fn expr_of(&self, input: &Input) -> Expr {
        match input {
            Input::Lit(value) => Expr::Lit(value.clone()),
            Input::Variable(id) => Expr::Var(id.clone()),
            Input::Block(id) => self.expr_of_block(id),
            Input::Empty => Expr::Lit(Value::Num(0.0)),
        }
    }

    /// 报告器积木 → 表达式。
    pub fn expr_of_block(&self, id: &str) -> Expr {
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
    pub fn menu_value(&self, block: &Block, name: &str) -> Option<String> {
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
    pub fn patch_jump(&mut self, index: usize, target: usize) {
        match self.code.get_mut(index) {
            Some(Instr::JumpIfFalse { target: slot, .. })
            | Some(Instr::JumpIfTrue { target: slot, .. })
            | Some(Instr::Jump(slot)) => *slot = target,
            _ => {}
        }
    }
}

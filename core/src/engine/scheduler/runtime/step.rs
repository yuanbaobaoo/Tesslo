//! 单线程执行体：逐条 opcode 推进。

use super::*;

impl Runtime {
    /// 推进一条线程到让出点或结束。
    ///
    /// @param index - 线程下标。
    /// @returns 是否执行了至少一条指令。
    pub(crate) fn step_thread(&mut self, index: usize) -> bool {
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
                Instr::MusicDrum {
                    drum,
                    midi,
                    beats,
                    block,
                } => {
                    // 扩展未启用：按未知积木处理（语句 no-op）。
                    if !self.flags.music_enabled {
                        self.threads[index].pc += 1;
                        progressed = true;
                        continue;
                    }
                    let now = self.flags.now_ms;
                    match self.threads[index].wait_start {
                        None => {
                            // 首访：夹取输入、发一次鼓命令，起拍计时并让出
                            // （与 Wait 同构）。0 拍也发声，下一拍才完成。
                            let drum_value = self.eval(&drum, &target_id).to_number();
                            let beats =
                                music::clamp_beats(self.eval(&beats, &target_id).to_number());
                            let drum_index = if midi {
                                music::midi_drum_index(drum_value)
                            } else {
                                music::drum_index(drum_value)
                            };
                            let duration_ms = music::beats_to_ms(beats, self.flags.tempo);
                            self.play_drum(&target_id, drum_index, duration_ms);
                            self.threads[index].wait_start = Some(now);
                            self.threads[index].wait_duration_ms = Some(duration_ms);
                            self.threads[index].last_block = block;
                            self.flags.redraw_requested = true;
                            self.threads[index].yielded = true;
                            return true;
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
                }
                Instr::MusicRest { beats, block } => {
                    if !self.flags.music_enabled {
                        self.threads[index].pc += 1;
                        progressed = true;
                        continue;
                    }
                    let now = self.flags.now_ms;
                    match self.threads[index].wait_start {
                        None => {
                            // 首访：不发声，只按拍计时；0 拍也让出一次
                            // （官方 restForBeats 无条件 `_startStackTimer`）。
                            let beats =
                                music::clamp_beats(self.eval(&beats, &target_id).to_number());
                            let duration_ms = music::beats_to_ms(beats, self.flags.tempo);
                            self.threads[index].wait_start = Some(now);
                            self.threads[index].wait_duration_ms = Some(duration_ms);
                            self.threads[index].last_block = block;
                            self.flags.redraw_requested = true;
                            self.threads[index].yielded = true;
                            return true;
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
                }
                Instr::MusicNote { note, beats, block } => {
                    if !self.flags.music_enabled {
                        self.threads[index].pc += 1;
                        progressed = true;
                        continue;
                    }
                    let now = self.flags.now_ms;
                    match self.threads[index].wait_start {
                        None => {
                            let note = music::clamp_note(self.eval(&note, &target_id).to_number());
                            let beats =
                                music::clamp_beats(self.eval(&beats, &target_id).to_number());
                            // 官方 0 拍分支：无声、不让出、当拍完成。
                            if beats == 0.0 {
                                self.threads[index].pc += 1;
                                progressed = true;
                                continue;
                            }
                            let duration_ms = music::beats_to_ms(beats, self.flags.tempo);
                            self.play_note(&target_id, note, duration_ms);
                            self.threads[index].wait_start = Some(now);
                            self.threads[index].wait_duration_ms = Some(duration_ms);
                            self.threads[index].last_block = block;
                            self.flags.redraw_requested = true;
                            self.threads[index].yielded = true;
                            return true;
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
}

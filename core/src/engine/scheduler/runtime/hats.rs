//! 帽子积木触发与每拍线程推进。

use super::*;

impl Runtime {
    /// 启动帽子：可按目标过滤。
    ///
    /// @param hat_opcode - 帽子 opcode。
    /// @param hat_match - 匹配值。
    /// @param only_target - 只在这个目标上启动。
    /// @returns 新线程 ID。
    pub(crate) fn start_hats_filtered(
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
        self.flags.music_commands.clear();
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
    pub(crate) fn run_edge_hats(&mut self) {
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
    pub(crate) fn step_threads(&mut self) {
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
}

//! 线程与执行栈：移动执行体、调用扩展、派生线程。

use super::*;

impl Runtime {
    /// 官方 `moveExecutable`：在执行顺序里移动 delta 位（自动夹在范围内）。
    ///
    /// @param id - 目标 ID。
    /// @param delta - 位移（可为 ±∞）。
    pub(crate) fn move_executable(&mut self, id: &str, delta: f64) {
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
    pub(crate) fn move_executable_to(&mut self, id: &str, index: usize) {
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
    pub(crate) fn call_extension(
        &mut self,
        opcode: &str,
        args: &Args,
        target_id: &str,
    ) -> Option<Value> {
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
    ///
    /// 帧协议 v12：绿旗后的首帧是全量列表快照（所有列表置脏 +
    /// `lists_full`），宿主据此重建监视器数据。
    pub fn green_flag(&mut self) {
        self.stop_all();
        self.flags.timer_start_ms = self.now_ms;
        self.flags.pen_commands.clear();
        self.flags.sound_commands.clear();
        self.flags.music_commands.clear();
        self.flags.lists_full = true;
        self.last_positions.clear();
        for target in &self.targets {
            self.last_positions
                .insert(target.id.clone(), (target.x, target.y));
        }
        // 全局列表共享一份，置脏一次即可；本地列表逐目标置脏。
        if let Some(stage) = self.targets.iter().find(|target| target.is_stage) {
            let mut globals = stage.globals.borrow_mut();
            for list in globals.lists.values_mut() {
                list.dirty = true;
            }
        }
        for target in &mut self.targets {
            for list in target.lists.values_mut() {
                list.dirty = true;
            }
        }
        // 与官方一致：帽子按执行顺序的**反向**启动（层序靠前的先跑）。
        self.start_hats("event_whenflagclicked", None);
    }

    /// 以指定目标启动脚本（克隆体启动时用）。
    ///
    /// @param script - 脚本。
    /// @param target_id - 运行该脚本的目标 ID。
    /// @returns 线程 ID。
    pub(crate) fn spawn_in(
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
}

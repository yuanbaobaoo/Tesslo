//! 克隆体的创建与删除。

use super::*;

impl Runtime {
    /// 创建克隆体（官方 `makeClone` + `startHats('control_start_as_clone')`）。
    ///
    /// @param executor_id - 执行克隆积木的目标 ID。
    /// @param option - `_myself_` / 角色名 / `_random_`。
    /// @returns 新克隆体的 ID；未创建为 `None`。
    pub(crate) fn create_clone(&mut self, executor_id: &str, option: &str) -> Option<String> {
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
    pub(crate) fn delete_clone(&mut self, target_id: &str) {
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
}

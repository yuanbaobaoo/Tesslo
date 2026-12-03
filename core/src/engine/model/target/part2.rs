//! 由 `mod.rs` 拆分出来。

use super::*;

impl Target {
    /// 创建一个空目标（供测试与增量构造）。
    ///
    /// @param id - 目标 ID。
    /// @param name - 名称。
    /// @param is_stage - 是否舞台。
    /// @returns 目标。
    pub fn new(id: impl Into<String>, name: impl Into<String>, is_stage: bool) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            is_stage,
            x: 0.0,
            y: 0.0,
            direction: 90.0,
            size: 100.0,
            visible: true,
            current_costume: 0,
            volume: 100.0,
            tempo: crate::engine::music::DEFAULT_TEMPO,
            music_instrument: 0,
            layer_order: 0,
            is_clone: false,
            draggable: false,
            source_id: String::new(),
            globals: Rc::new(RefCell::new(Globals::default())),
            edge_values: HashMap::new(),
            costumes: Vec::new(),
            sounds: Vec::new(),
            sound_effects: SOUND_EFFECT_NAMES
                .iter()
                .map(|name| ((*name).to_string(), 0.0))
                .collect(),
            effects: EFFECT_NAMES
                .iter()
                .map(|name| ((*name).to_string(), 0.0))
                .collect(),
            rotation_style: ROTATION_ALL_AROUND.to_string(),
            pen: None,
            say: String::new(),
            say_think: false,
            variables: HashMap::new(),
            lists: HashMap::new(),
            blocks: BlockContainer::default(),
        }
    }

    /// 设置坐标（舞台忽略，与官方一致）。
    ///
    /// @param x - 新 X。
    /// @param y - 新 Y。
    pub fn set_xy(&mut self, x: f64, y: f64) {
        if self.is_stage {
            return;
        }
        self.x = x;
        self.y = y;
    }

    /// 设置方向：忽略非有限值，按 `wrapClamp(-179, 180)` 归一。
    ///
    /// @param direction - 新方向（度）。
    pub fn set_direction(&mut self, direction: f64) {
        if self.is_stage || !direction.is_finite() {
            return;
        }
        self.direction = wrap_clamp(direction, -179.0, 180.0);
    }

    /// 设置造型（官方 `setCostume`）：四舍五入、非有限值归 0、按造型数 wrap。
    ///
    /// @param index - 造型下标（0 基）。
    pub fn set_costume(&mut self, index: f64) {
        let mut index = index.round();
        if !index.is_finite() {
            index = 0.0;
        }
        let count = self.costumes.len() as f64;
        self.current_costume = if count <= 0.0 {
            0
        } else {
            wrap_clamp(index, 0.0, count - 1.0) as usize
        };
    }

    /// 当前造型在舞台坐标里的外接框。
    ///
    /// 与官方 `renderer.getBounds` 的差异：官方按像素贴图算紧致包围盒，
    /// 这里按造型矩形 + 旋转计算（近似）。宿主没提供造型尺寸时返回
    /// `None`，与官方"没有渲染器就没有 bounds"一致。
    ///
    /// @returns 外接框；不可用时为 `None`。
    pub fn visual_bounds(&self) -> Option<Bounds> {
        let costume = self.current_costume()?;
        if costume.width <= 0.0 || costume.height <= 0.0 {
            return None;
        }
        let resolution = if costume.bitmap_resolution > 0.0 {
            costume.bitmap_resolution
        } else {
            1.0
        };
        let width = costume.width / resolution;
        let height = costume.height / resolution;
        let scale = self.size / 100.0;
        let angle = match self.rotation_style.as_str() {
            ROTATION_LEFT_RIGHT | ROTATION_NONE => 0.0,
            _ => (90.0 - self.direction).to_radians(),
        };
        let flip = if self.rotation_style == ROTATION_LEFT_RIGHT && self.direction < 0.0 {
            -1.0
        } else {
            1.0
        };
        let corners = [
            (-costume.rotation_center_x, -costume.rotation_center_y),
            (
                width - costume.rotation_center_x,
                -costume.rotation_center_y,
            ),
            (
                width - costume.rotation_center_x,
                height - costume.rotation_center_y,
            ),
            (
                -costume.rotation_center_x,
                height - costume.rotation_center_y,
            ),
        ];
        let cos = angle.cos();
        let sin = angle.sin();
        let mut bounds = Bounds {
            left: f64::INFINITY,
            right: f64::NEG_INFINITY,
            top: f64::NEG_INFINITY,
            bottom: f64::INFINITY,
        };
        for (x, y) in corners {
            let local_x = x * flip * scale;
            let local_y = y * scale;
            let world_x = self.x + local_x * cos - local_y * sin;
            let world_y = self.y + local_x * sin + local_y * cos;
            bounds.left = bounds.left.min(world_x);
            bounds.right = bounds.right.max(world_x);
            bounds.top = bounds.top.max(world_y);
            bounds.bottom = bounds.bottom.min(world_y);
        }
        Some(bounds)
    }

    /// 按名字找造型下标。
    ///
    /// @param name - 造型名。
    /// @returns 下标；找不到为 `None`。
    pub fn costume_index_by_name(&self, name: &str) -> Option<usize> {
        self.costumes
            .iter()
            .position(|costume| costume.name == name)
    }

    /// 设置可见（舞台忽略）。
    ///
    /// @param visible - 是否可见。
    pub fn set_visible(&mut self, visible: bool) {
        if self.is_stage {
            return;
        }
        self.visible = visible;
    }

    /// 设置大小：与官方一致，只有接了渲染器才真正改（无渲染器时不生效）。
    ///
    /// @param size - 百分比。
    /// @param has_renderer - 是否接了渲染器。
    pub fn set_size(&mut self, size: f64, has_renderer: bool) {
        if self.is_stage || !has_renderer {
            return;
        }
        self.size = size;
    }

    /// 设置旋转风格：只接受官方三种取值，其余忽略。
    ///
    /// @param style - 风格字符串。
    pub fn set_rotation_style(&mut self, style: &str) {
        if style == ROTATION_ALL_AROUND || style == ROTATION_LEFT_RIGHT || style == ROTATION_NONE {
            self.rotation_style = style.to_string();
        }
    }

    /// 设置图形效果：名字必须已存在（与官方一致），未知名字忽略。
    ///
    /// @param name - 效果名（小写）。
    /// @param value - 值（调用方负责 clamp）。
    pub fn set_effect(&mut self, name: &str, value: f64) {
        if let Some(slot) = self.effects.get_mut(name) {
            *slot = value;
        }
    }

    /// 清空图形效果。
    pub fn clear_effects(&mut self) {
        for value in self.effects.values_mut() {
            *value = 0.0;
        }
    }

    /// 当前造型。
    ///
    /// @returns 造型；没有造型为 `None`。
    pub fn current_costume(&self) -> Option<&Costume> {
        self.costumes.get(self.current_costume)
    }

    /// 按名字或 1 基序号找声音下标（官方 `_getSoundIndex`）。
    ///
    /// @param name_or_index - 声音名或数字。
    /// @returns 下标；找不到为 `None`。
    pub fn sound_index(&self, name_or_index: &str) -> Option<usize> {
        if let Some(index) = self
            .sounds
            .iter()
            .position(|sound| sound.name == name_or_index)
        {
            return Some(index);
        }
        let count = self.sounds.len();
        if count == 0 {
            return None;
        }
        let parsed = name_or_index.trim().parse::<i64>().ok()?;
        let index = (parsed - 1).rem_euclid(count as i64);
        Some(index as usize)
    }

    /// 按 ID 读变量：先本地，再全局。
    ///
    /// @param id - 变量 ID。
    /// @returns 值；不存在为 `None`。
    pub fn get_variable(&self, id: &str) -> Option<&Value> {
        // 借用检查：本地命中直接返回；否则从共享全局表读。
        if self.variables.contains_key(id) {
            return self.variables.get(id).map(|variable| &variable.value);
        }
        // 需要在全局表里取引用，但 RefCell 不能返回借用；调用方多用
        // `variable_value`（返回值拷贝），这里保持 API 一致用克隆路径。
        None
    }

    /// 按 ID 读变量值（含全局回退），返回值拷贝。
    ///
    /// @param id - 变量 ID。
    /// @returns 值；不存在为 `None`。
    pub fn lookup_variable(&self, id: &str) -> Option<Value> {
        if let Some(variable) = self.variables.get(id) {
            return Some(variable.value.clone());
        }
        let globals = self.globals.borrow();
        globals
            .get_variable(id)
            .map(|variable| variable.value.clone())
    }

    /// 按名字读变量（官方 `lookupVariableByNameAndType`）：本地优先，再全局。
    ///
    /// @param name - 变量名。
    /// @returns 变量值。
    pub fn lookup_variable_by_name(&self, name: &str) -> Option<Value> {
        if let Some(variable) = self
            .variables
            .values()
            .find(|variable| variable.name == name)
        {
            return Some(variable.value.clone());
        }
        let globals = self.globals.borrow();
        globals
            .variables
            .values()
            .find(|variable| variable.name == name)
            .map(|variable| variable.value.clone())
    }

    /// 按 ID 读列表。
    ///
    /// @param id - 列表 ID。
    /// @returns 列表；不存在为 `None`。
    pub fn get_list(&self, id: &str) -> Option<&ScratchList> {
        self.lists.get(id)
    }

    /// 按 ID 取可变列表；取到即视为要改动，置脏（帧协议据此决定增量输出）。
    ///
    /// 本地没有时返回 `None`；全局列表的修改走 `Globals`，由调用方区分。
    ///
    /// @param id - 列表 ID。
    /// @returns 列表；不存在为 `None`。
    pub fn get_list_mut(&mut self, id: &str) -> Option<&mut ScratchList> {
        let list = self.lists.get_mut(id)?;
        list.dirty = true;
        Some(list)
    }

    /// 按 ID 写变量：先本地，再全局。
    ///
    /// @param id - 变量 ID。
    /// @param value - 新值。
    /// @returns 是否写入。
    pub fn set_variable(&mut self, id: &str, value: Value) -> bool {
        if let Some(variable) = self.variables.get_mut(id) {
            variable.value = value;
            return true;
        }
        if let Some(variable) = self.globals.borrow_mut().get_variable_mut(id) {
            variable.value = value;
            return true;
        }
        false
    }

    /// 克隆一个目标（官方 `RenderedTarget.makeClone`）：复制属性与本地
    /// 变量 / 列表，克隆体共享同一张全局表。
    ///
    /// @param target_id - 新目标 ID。
    /// @returns 克隆体。
    pub fn clone_for(&self, target_id: String) -> Target {
        let mut clone = Target::new(target_id, self.name.clone(), false);
        clone.x = self.x;
        clone.y = self.y;
        clone.direction = self.direction;
        clone.size = self.size;
        clone.visible = self.visible;
        clone.current_costume = self.current_costume;
        clone.volume = self.volume;
        // 官方克隆体继承当前乐器与 tempo（tempo 全局同步，乐器逐目标）。
        clone.tempo = self.tempo;
        clone.music_instrument = self.music_instrument;
        clone.layer_order = self.layer_order;
        clone.say = self.say.clone();
        clone.is_clone = true;
        clone.source_id = if self.is_clone {
            self.source_id.clone()
        } else {
            self.id.clone()
        };
        clone.globals = Rc::clone(&self.globals);
        clone.edge_values = self.edge_values.clone();
        clone.costumes = self.costumes.clone();
        clone.effects = self.effects.clone();
        clone.rotation_style = self.rotation_style.clone();
        clone.pen = self.pen.clone();
        clone.variables = self
            .variables
            .iter()
            .map(|(id, variable)| {
                (
                    id.clone(),
                    Variable {
                        name: variable.name.clone(),
                        value: variable.value.clone(),
                    },
                )
            })
            .collect();
        clone.lists = self
            .lists
            .iter()
            .map(|(id, list)| {
                (
                    id.clone(),
                    ScratchList {
                        name: list.name.clone(),
                        value: list.value.clone(),
                        // 克隆体是新目标：宿主还没见过它的列表，必须进下一帧。
                        dirty: true,
                    },
                )
            })
            .collect();
        clone
    }
}

/// `MathUtil.wrapClamp` 的移植。
///
/// @param n - 待归一的值。
/// @param min - 下限（含）。
/// @param max - 上限（含）。
/// @returns 归一后的值。
pub fn wrap_clamp(n: f64, min: f64, max: f64) -> f64 {
    let range = (max - min) + 1.0;
    n - ((n - min) / range).floor() * range
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn direction_wraps_like_scratch() {
        assert_eq!(wrap_clamp(180.0, -179.0, 180.0), 180.0);
        assert_eq!(wrap_clamp(-180.0, -179.0, 180.0), 180.0);
        assert_eq!(wrap_clamp(181.0, -179.0, 180.0), -179.0);
        assert_eq!(wrap_clamp(0.0, -179.0, 180.0), 0.0);
    }

    #[test]
    fn stage_ignores_position() {
        let mut stage = Target::new("stage", "Stage", true);
        stage.set_xy(10.0, 10.0);
        assert_eq!(stage.x, 0.0);
    }

    #[test]
    fn cloned_local_lists_start_dirty() {
        let mut sprite = Target::new("s", "Sprite1", false);
        sprite.lists.insert(
            "l1".to_string(),
            ScratchList {
                name: "表".to_string(),
                value: vec![],
                dirty: false,
            },
        );
        let clone = sprite.clone_for("clone-1".to_string());
        assert!(
            clone.lists["l1"].dirty,
            "克隆体是新目标，宿主还没见过它的列表"
        );
    }
}

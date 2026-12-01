//! 目标（舞台 / 角色）的运行时状态。
//!
//! 坐标、方向、尺寸等字段的取值与钳制规则对齐 scratch-vm 的
//! `RenderedTarget`（无渲染器时的分支）：`setXY` 不额外钳制，方向按
//! `wrapClamp(n, -179, 180)` 归一。

use std::cell::RefCell;
use std::collections::HashMap;
use std::rc::Rc;

use crate::model::blocks::BlockContainer;
use crate::value::Value;

/// 全局变量与列表（舞台持有，所有目标共享）。
#[derive(Clone, Debug, Default)]
pub struct Globals {
    /// 全局变量：ID → 变量。
    pub variables: HashMap<String, Variable>,
    /// 全局列表：ID → 列表。
    pub lists: HashMap<String, ScratchList>,
}

impl Globals {
    /// 取变量。
    ///
    /// @param id - 变量 ID。
    /// @returns 变量；不存在为 `None`。
    pub fn get_variable(&self, id: &str) -> Option<&Variable> {
        self.variables.get(id)
    }

    /// 取可变变量。
    ///
    /// @param id - 变量 ID。
    /// @returns 变量；不存在为 `None`。
    pub fn get_variable_mut(&mut self, id: &str) -> Option<&mut Variable> {
        self.variables.get_mut(id)
    }

    /// 取可变列表。
    ///
    /// @param id - 列表 ID。
    /// @returns 列表；不存在为 `None`。
    pub fn get_list_mut(&mut self, id: &str) -> Option<&mut ScratchList> {
        self.lists.get_mut(id)
    }

    /// 取列表。
    ///
    /// @param id - 列表 ID。
    /// @returns 列表；不存在为 `None`。
    pub fn get_list(&self, id: &str) -> Option<&ScratchList> {
        self.lists.get(id)
    }
}

/// 变量：ID → 名称 + 值。
#[derive(Clone, Debug)]
pub struct Variable {
    /// 变量名（界面上显示的名字）。
    pub name: String,
    /// 当前值。
    pub value: Value,
}

/// 图形效果名（顺序固定，帧输出与渲染都按它来）。
pub const EFFECT_NAMES: [&str; 7] = [
    "color",
    "fisheye",
    "whirl",
    "pixelate",
    "mosaic",
    "brightness",
    "ghost",
];

/// 旋转风格（与官方的三个字符串一致）。
pub const ROTATION_ALL_AROUND: &str = "all around";
/// 左右翻转。
pub const ROTATION_LEFT_RIGHT: &str = "left-right";
/// 不旋转。
pub const ROTATION_NONE: &str = "don't rotate";

/// 画笔状态（与官方 `Scratch.pen` 自定义状态一致）。
#[derive(Clone, Debug, PartialEq)]
pub struct PenState {
    /// 是否落笔。
    pub down: bool,
    /// 色相 0..100。
    pub color: f64,
    /// 饱和度 0..100。
    pub saturation: f64,
    /// 亮度 0..100。
    pub brightness: f64,
    /// 透明度 0..100。
    pub transparency: f64,
    /// 笔迹粗细（1..1200）。
    pub size: f64,
}

impl Default for PenState {
    fn default() -> Self {
        Self {
            down: false,
            color: 66.66,
            saturation: 100.0,
            brightness: 100.0,
            transparency: 0.0,
            size: 1.0,
        }
    }
}

/// 造型（渲染需要的字段）。
#[derive(Clone, Debug, PartialEq)]
pub struct Costume {
    /// 造型名。
    pub name: String,
    /// 素材键（`<md5>.<ext>`）；宿主据此解析皮肤。
    pub md5ext: String,
    /// 旋转中心 X。
    pub rotation_center_x: f64,
    /// 旋转中心 Y。
    pub rotation_center_y: f64,
    /// 位图分辨率（SVG 与默认位图为 1）。
    pub bitmap_resolution: f64,
    /// 造型宽（物理像素；0 表示宿主尚未提供）。
    pub width: f64,
    /// 造型高（物理像素）。
    pub height: f64,
}

/// 舞台坐标里的外接框。
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    /// 左边界。
    pub left: f64,
    /// 右边界。
    pub right: f64,
    /// 上边界。
    pub top: f64,
    /// 下边界。
    pub bottom: f64,
}

/// 声音（播放需要的字段）。
#[derive(Clone, Debug)]
pub struct Sound {
    /// 声音名。
    pub name: String,
    /// 素材键（`<md5>.<ext>`）。
    pub md5ext: String,
    /// 采样率（Hz）。
    pub rate: f64,
    /// 采样点数。
    pub sample_count: f64,
}

/// 声音效果名（官方只有 pitch / pan）。
pub const SOUND_EFFECT_NAMES: [&str; 2] = ["pitch", "pan"];

/// 列表。
#[derive(Clone, Debug)]
pub struct ScratchList {
    /// 列表名。
    pub name: String,
    /// 元素。
    pub value: Vec<Value>,
}

/// 一个角色或舞台。
#[derive(Clone, Debug)]
pub struct Target {
    /// 目标 ID（`.sb3` 里 `targets[].id` 的稳定标识）。
    pub id: String,
    /// 名称。
    pub name: String,
    /// 是否舞台。
    pub is_stage: bool,
    /// X 坐标。
    pub x: f64,
    /// Y 坐标。
    pub y: f64,
    /// 方向（度）。
    pub direction: f64,
    /// 大小（百分比）。
    pub size: f64,
    /// 是否可见。
    pub visible: bool,
    /// 当前造型下标。
    pub current_costume: usize,
    /// 音量（0–100）。
    pub volume: f64,
    /// 图层顺序。
    pub layer_order: usize,
    /// 是否克隆体。
    pub is_clone: bool,
    /// 是否可拖拽（`sensing_setdragmode`）。
    pub draggable: bool,
    /// 克隆体的来源目标 ID（原角色）；非克隆体为自身 ID。
    pub source_id: String,
    /// 共享的全局变量表。
    pub globals: Rc<RefCell<Globals>>,
    /// 边沿触发帽子的上一次取值：帽子块 ID → 值。
    pub edge_values: HashMap<String, Value>,
    /// 造型表（顺序与 `current_costume` 对应）。
    pub costumes: Vec<Costume>,
    /// 声音表。
    pub sounds: Vec<Sound>,
    /// 声音效果（pitch / pan，默认 0）。
    pub sound_effects: HashMap<String, f64>,
    /// 图形效果（七项，默认全 0）。
    pub effects: HashMap<String, f64>,
    /// 旋转风格。
    pub rotation_style: String,
    /// 画笔状态；用第一次画笔积木时才创建（与官方惰性初始化一致）。
    pub pen: Option<PenState>,
    /// 当前说话气泡内容（空串表示没有气泡）。
    pub say: String,
    /// 气泡是否"思考"样式（`looks_think`）。
    pub say_think: bool,
    /// 变量：ID → 变量。
    pub variables: HashMap<String, Variable>,
    /// 列表：ID → 列表。
    pub lists: HashMap<String, ScratchList>,
    /// 积木。
    pub blocks: BlockContainer,
}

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

    /// 按 ID 取可变列表。
    ///
    /// 本地没有时返回 `None`；全局列表的修改走 `Globals`，由调用方区分。
    ///
    /// @param id - 列表 ID。
    /// @returns 列表；不存在为 `None`。
    pub fn get_list_mut(&mut self, id: &str) -> Option<&mut ScratchList> {
        self.lists.get_mut(id)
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
}

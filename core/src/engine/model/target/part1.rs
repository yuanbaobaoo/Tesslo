//! 由 `mod.rs` 拆分出来。

use super::*;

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

    /// 取可变列表；取到即视为要改动，置脏（帧协议据此决定增量输出）。
    ///
    /// @param id - 列表 ID。
    /// @returns 列表；不存在为 `None`。
    pub fn get_list_mut(&mut self, id: &str) -> Option<&mut ScratchList> {
        let list = self.lists.get_mut(id)?;
        list.dirty = true;
        Some(list)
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
    /// Scratch 2 遗留的 shade（0..200 环绕），只供色度积木使用。
    ///
    /// 官方注释说明 shade 无法从 HSV 精确反推，因此必须单独保存。
    pub shade: f64,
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
            shade: 50.0,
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
    /// 自上次编码帧以来是否被改过（帧 v12：只有脏列表进增量帧；
    /// 新建 / 加载 / 克隆时为 `true`，编码后由帧编码器清掉）。
    pub dirty: bool,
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
    /// 演奏速度（bpm）；官方存舞台目标上，随项目 JSON 序列化。
    pub tempo: f64,
    /// 音乐扩展当前乐器（0 基下标）；运行期状态，不进项目 JSON。
    pub music_instrument: usize,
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

//! 渲染器：drawable 账本、图层顺序、绘制变换与命中测试。
//!
//! 核心只产出运行时状态；渲染决策（谁先画、旋转多少、翻不翻、透明度）
//! 都在这里。输出是平台无关的**显示列表**：宿主按序把 `skin` 画到画布/
//! GPU 上，不参与几何计算。WebGL 后端（S1 后半段）与当前的 Canvas2D
//! 后端消费同一份列表。

use std::collections::HashMap;

use crate::engine::model::target::{ROTATION_LEFT_RIGHT, ROTATION_NONE, Target};
use crate::engine::scheduler::Runtime;

/// 舞台逻辑宽。
pub const STAGE_WIDTH: f64 = 480.0;
/// 舞台逻辑高。
pub const STAGE_HEIGHT: f64 = 360.0;

/// 宿主登记过的皮肤几何（像素与旋转中心）。
#[derive(Clone, Debug, PartialEq)]
pub struct SkinInfo {
    /// 宿主侧皮肤 ID（纹理/图片句柄）。
    pub id: u32,
    /// 物理像素宽。
    pub width: f64,
    /// 物理像素高。
    pub height: f64,
    /// 旋转中心 X（造型逻辑单位）。
    pub rotation_x: f64,
    /// 旋转中心 Y（造型逻辑单位）。
    pub rotation_y: f64,
    /// 位图分辨率（SVG 为 1）。
    pub resolution: f64,
}

/// 素材键 → 皮肤几何。
#[derive(Debug, Default)]
pub struct SkinRegistry {
    /// 按 `md5ext` 查皮肤。
    skins: HashMap<String, SkinInfo>,
}

impl SkinRegistry {
    /// 登记一个皮肤（重复登记以最新为准）。
    ///
    /// @param md5ext - 素材键。
    /// @param skin - 皮肤几何。
    pub fn register(&mut self, md5ext: &str, skin: SkinInfo) {
        self.skins.insert(md5ext.to_string(), skin);
    }

    /// 按素材键取皮肤。
    ///
    /// @param md5ext - 素材键。
    /// @returns 皮肤；未登记为 `None`。
    pub fn get(&self, md5ext: &str) -> Option<&SkinInfo> {
        self.skins.get(md5ext)
    }

    /// 清空。
    pub fn clear(&mut self) {
        self.skins.clear();
    }

    /// 已登记数量。
    ///
    /// @returns 数量。
    pub fn len(&self) -> usize {
        self.skins.len()
    }

    /// 是否为空。
    ///
    /// @returns 为空时为 true。
    pub fn is_empty(&self) -> bool {
        self.skins.is_empty()
    }
}

/// 一条绘制指令。
#[derive(Clone, Debug, PartialEq)]
pub struct RenderOp {
    /// 目标 ID（命中测试与点击帽子用）；画笔层内容（含图章）不进显示列表。
    pub target_id: String,
    /// 皮肤 ID。
    pub skin: u32,
    /// 是否舞台背景（拉伸到 480×360）。
    pub is_stage: bool,
    /// 舞台坐标 X。
    pub x: f64,
    /// 舞台坐标 Y。
    pub y: f64,
    /// 旋转角（弧度，屏幕坐标：正为顺时针）。
    pub angle: f64,
    /// 水平缩放（左右翻转时为负）。
    pub scale_x: f64,
    /// 垂直缩放。
    pub scale_y: f64,
    /// 透明度 0..1。
    pub alpha: f64,
    /// 亮度 -100..100。
    pub brightness: f64,
}

/// 渲染器：从运行时状态生成显示列表。
#[derive(Debug, Default, Clone, Copy)]
pub struct Renderer;

impl Renderer {
    /// 生成一帧显示列表：舞台在前，角色按执行顺序从后往前。
    ///
    /// 画笔层（笔迹与图章）由宿主按帧里的画笔命令维护，不进显示列表
    /// （帧 v12 起，图章也走画笔命令段的 `Stamp`）。
    ///
    /// @param runtime - 运行时。
    /// @param skins - 皮肤表。
    /// @returns 绘制指令列表。
    pub fn build(runtime: &Runtime, skins: &SkinRegistry) -> Vec<RenderOp> {
        let mut ops = Vec::with_capacity(runtime.targets.len());
        if let Some(stage) = runtime.targets.iter().find(|target| target.is_stage)
            && let Some(op) = stage_op(stage, skins)
        {
            ops.push(op);
        }
        let mut sprites: Vec<(usize, &Target)> = runtime
            .targets
            .iter()
            .filter(|target| !target.is_stage)
            .map(|target| (runtime.layer_of(&target.id).unwrap_or(0), target))
            .collect();
        sprites.sort_by_key(|(layer, _)| *layer);
        for (_, target) in sprites {
            if let Some(op) = sprite_op(target, skins) {
                ops.push(op);
            }
        }
        ops
    }

    /// 命中测试：返回最靠前、包含该舞台坐标的目标 ID。
    ///
    /// 与官方 `renderer.drawableTouching` 的差异：官方按像素透明度，
    /// 这里按造型矩形（近似）；渲染器接入像素缓冲后再收紧。
    ///
    /// @param runtime - 运行时。
    /// @param skins - 皮肤表。
    /// @param x - 舞台坐标 X。
    /// @param y - 舞台坐标 Y。
    /// @returns 目标 ID；未命中为 `None`。
    pub fn hit_test(runtime: &Runtime, skins: &SkinRegistry, x: f64, y: f64) -> Option<String> {
        let mut sprites: Vec<(usize, &Target)> = runtime
            .targets
            .iter()
            .filter(|target| !target.is_stage && target.visible)
            .map(|target| (runtime.layer_of(&target.id).unwrap_or(0), target))
            .collect();
        sprites.sort_by_key(|(layer, _)| std::cmp::Reverse(*layer));
        for (_, target) in sprites {
            let Some(skin) = current_skin(target, skins) else {
                continue;
            };
            let angle = render_angle(target);
            let flip = flip_x(target);
            let scale = target.size / 100.0;
            let dx = x - target.x;
            let dy = y - target.y;
            let cos = (-angle).cos();
            let sin = (-angle).sin();
            let local_x = (dx * cos - dy * sin) / scale.max(f64::EPSILON) * flip;
            let local_y = (dx * sin + dy * cos) / scale.max(f64::EPSILON);
            let resolution = resolution_of(skin);
            let width = skin.width / resolution;
            let height = skin.height / resolution;
            if local_x >= -skin.rotation_x
                && local_x <= width - skin.rotation_x
                && local_y >= -skin.rotation_y
                && local_y <= height - skin.rotation_y
            {
                return Some(target.id.clone());
            }
        }
        runtime
            .targets
            .iter()
            .find(|target| target.is_stage)
            .map(|stage| stage.id.clone())
    }
}

/// 舞台背景指令：按舞台尺寸拉伸。
///
/// @param target - 舞台。
/// @param skins - 皮肤表。
/// @returns 指令；没有皮肤或不可见为 `None`。
fn stage_op(target: &Target, skins: &SkinRegistry) -> Option<RenderOp> {
    if !target.visible {
        return None;
    }
    let md5ext = target.current_costume()?.md5ext.as_str();
    let skin = skins.get(md5ext)?;
    Some(RenderOp {
        target_id: target.id.clone(),
        skin: skin.id,
        is_stage: true,
        x: 0.0,
        y: 0.0,
        angle: 0.0,
        scale_x: 1.0,
        scale_y: 1.0,
        alpha: alpha_of(target),
        brightness: brightness_of(target),
    })
}

/// 角色指令。
///
/// @param target - 角色。
/// @param skins - 皮肤表。
/// @returns 指令；不可见或没有皮肤为 `None`。
fn sprite_op(target: &Target, skins: &SkinRegistry) -> Option<RenderOp> {
    if !target.visible {
        return None;
    }
    let md5ext = target.current_costume()?.md5ext.as_str();
    let skin = skins.get(md5ext)?;
    let scale = target.size / 100.0;
    Some(RenderOp {
        target_id: target.id.clone(),
        skin: skin.id,
        is_stage: false,
        x: target.x,
        y: target.y,
        angle: render_angle(target),
        scale_x: flip_x(target) * scale,
        scale_y: scale,
        alpha: alpha_of(target),
        brightness: brightness_of(target),
    })
}

/// 当前造型对应的皮肤。
///
/// @param target - 目标。
/// @param skins - 皮肤表。
/// @returns 皮肤；没有造型或未登记为 `None`。
fn current_skin<'a>(target: &Target, skins: &'a SkinRegistry) -> Option<&'a SkinInfo> {
    skins.get(target.current_costume()?.md5ext.as_str())
}

/// 绘制旋转角（屏幕坐标，正为顺时针）。
///
/// @param target - 目标。
/// @returns 弧度。
fn render_angle(target: &Target) -> f64 {
    angle_for(&target.rotation_style, target.direction)
}

/// 按旋转风格与方向计算绘制角。
///
/// @param rotation_style - 官方旋转风格字符串。
/// @param direction - 方向（度）。
/// @returns 弧度。
fn angle_for(rotation_style: &str, direction: f64) -> f64 {
    match rotation_style {
        ROTATION_LEFT_RIGHT | ROTATION_NONE => 0.0,
        _ => (direction - 90.0).to_radians(),
    }
}

/// 水平翻转系数。
///
/// @param target - 目标。
/// @returns 1 或 -1。
fn flip_x(target: &Target) -> f64 {
    flip_for(&target.rotation_style, target.direction)
}

/// 按旋转风格与方向计算水平翻转。
///
/// @param rotation_style - 官方旋转风格字符串。
/// @param direction - 方向（度）。
/// @returns 1 或 -1。
fn flip_for(rotation_style: &str, direction: f64) -> f64 {
    if rotation_style == ROTATION_LEFT_RIGHT && direction < 0.0 {
        -1.0
    } else {
        1.0
    }
}

/// 透明度（ghost 0..100）。
///
/// @param target - 目标。
/// @returns 0..1。
fn alpha_of(target: &Target) -> f64 {
    let ghost = target.effects.get("ghost").copied().unwrap_or(0.0);
    1.0 - ghost.clamp(0.0, 100.0) / 100.0
}

/// 亮度效果（-100..100）。
///
/// @param target - 目标。
/// @returns 亮度。
fn brightness_of(target: &Target) -> f64 {
    target.effects.get("brightness").copied().unwrap_or(0.0)
}

/// 皮肤位图分辨率（非法值按 1）。
///
/// @param skin - 皮肤。
/// @returns 分辨率。
fn resolution_of(skin: &SkinInfo) -> f64 {
    if skin.resolution > 0.0 {
        skin.resolution
    } else {
        1.0
    }
}

#[cfg(test)]
mod tests;

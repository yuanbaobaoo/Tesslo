//! 运动类原语：对应 `scratch-vm/src/blocks/scratch3_motion.js`。

use crate::engine::model::target::{Bounds, Target};
use crate::engine::primitives::{Args, Flags, request_redraw_if_visible};
use crate::engine::value::Value;

/// 移动 N 步：沿当前方向前进（`moveSteps`）。
///
/// @param args - `STEPS`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn move_steps(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let steps = args.get("STEPS").to_number();
    // 官方：radians = degToRad(90 - direction)。
    let radians = (90.0 - target.direction).to_radians();
    let dx = steps * radians.cos();
    let dy = steps * radians.sin();
    let x = target.x + dx;
    let y = target.y + dy;
    target.set_xy(x, y);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 右转（`turnRight`）。
///
/// @param args - `DEGREES`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn turn_right(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let degrees = args.get("DEGREES").to_number();
    let direction = target.direction + degrees;
    target.set_direction(direction);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 左转（`turnLeft`）。
///
/// @param args - `DEGREES`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn turn_left(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let degrees = args.get("DEGREES").to_number();
    let direction = target.direction - degrees;
    target.set_direction(direction);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 移到坐标（`goToXY`）。
///
/// @param args - `X` / `Y`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn go_to_xy(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let x = args.get("X").to_number();
    let y = args.get("Y").to_number();
    target.set_xy(x, y);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// X 增加（`changeX`）。
///
/// @param args - `DX`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn change_x_by(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let dx = args.get("DX").to_number();
    let x = target.x + dx;
    let y = target.y;
    target.set_xy(x, y);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 设定 X（`setX`）。
///
/// @param args - `X`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_x(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let x = args.get("X").to_number();
    let y = target.y;
    target.set_xy(x, y);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// Y 增加（`changeY`）。
///
/// @param args - `DY`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn change_y_by(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let dy = args.get("DY").to_number();
    let x = target.x;
    let y = target.y + dy;
    target.set_xy(x, y);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 设定 Y（`setY`）。
///
/// @param args - `Y`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_y(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let x = target.x;
    let y = args.get("Y").to_number();
    target.set_xy(x, y);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 面向方向（`pointInDirection`）。
///
/// @param args - `DIRECTION`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn point_in_direction(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let direction = args.get("DIRECTION").to_number();
    target.set_direction(direction);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 设置旋转风格（`motion_setrotationstyle`）。
///
/// @param args - `STYLE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_rotation_style(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    let style = args.get("STYLE").to_string_value();
    target.set_rotation_style(&style);
    if flags.has_renderer && target.visible {
        flags.redraw_requested = true;
    }
    Value::Num(0.0)
}

/// 碰到边缘就反弹（`motion_ifonedgebounce`）。
///
/// 依赖造型尺寸算外接框；没有渲染器或宿主还没给尺寸时是空操作，
/// 与官方 `getBounds()` 返回 null 的行为一致。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn if_on_edge_bounce(_args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if !flags.has_renderer {
        return Value::Num(0.0);
    }
    let Some(bounds) = target.visual_bounds() else {
        return Value::Num(0.0);
    };
    let stage_width = 480.0;
    let stage_height = 360.0;
    let dist_left = (stage_width / 2.0 + bounds.left).max(0.0);
    let dist_top = (stage_height / 2.0 - bounds.top).max(0.0);
    let dist_right = (stage_width / 2.0 - bounds.right).max(0.0);
    let dist_bottom = (stage_height / 2.0 + bounds.bottom).max(0.0);
    let mut nearest = "";
    let mut min_dist = f64::INFINITY;
    for (edge, distance) in [
        ("left", dist_left),
        ("top", dist_top),
        ("right", dist_right),
        ("bottom", dist_bottom),
    ] {
        if distance < min_dist {
            min_dist = distance;
            nearest = edge;
        }
    }
    if min_dist > 0.0 {
        return Value::Num(0.0);
    }
    let radians = (90.0 - target.direction).to_radians();
    let mut dx = radians.cos();
    let mut dy = -radians.sin();
    match nearest {
        "left" => dx = dx.abs().max(0.2),
        "top" => dy = dy.abs().max(0.2),
        "right" => dx = -dx.abs().max(0.2),
        _ => dy = -dy.abs().max(0.2),
    }
    target.set_direction(dy.atan2(dx).to_degrees() + 90.0);
    // 官方在 `setDirection` 之后才 `keepInFence`，bounds 按新方向重算。
    let Some(bounds) = target.visual_bounds() else {
        return Value::Num(0.0);
    };
    let (new_x, new_y) = keep_in_fence(target, bounds, target.x, target.y);
    target.set_xy(new_x, new_y);
    request_redraw_if_visible(target, flags);
    Value::Num(0.0)
}

/// 把位置钳制到舞台内（官方 `keepInFence`）。
///
/// @param target - 当前目标（当前位置）。
/// @param bounds - 当前外接框。
/// @param new_x - 候选 X。
/// @param new_y - 候选 Y。
/// @returns 钳制后的坐标。
fn keep_in_fence(target: &Target, bounds: Bounds, new_x: f64, new_y: f64) -> (f64, f64) {
    let dx_total = new_x - target.x;
    let dy_total = new_y - target.y;
    let left = bounds.left + dx_total;
    let right = bounds.right + dx_total;
    let top = bounds.top + dy_total;
    let bottom = bounds.bottom + dy_total;
    let mut dx = 0.0;
    let mut dy = 0.0;
    if left < -240.0 {
        dx += -240.0 - left;
    }
    if right > 240.0 {
        dx += 240.0 - right;
    }
    if top > 180.0 {
        dy += 180.0 - top;
    }
    if bottom < -180.0 {
        dy += -180.0 - bottom;
    }
    (new_x + dx, new_y + dy)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target_at(direction: f64) -> Target {
        let mut target = Target::new("s", "Sprite1", false);
        target.direction = direction;
        target
    }

    fn args(pairs: &[(&str, f64)]) -> Args {
        Args::new(
            pairs
                .iter()
                .map(|(name, value)| ((*name).to_string(), Value::Num(*value)))
                .collect(),
        )
    }

    #[test]
    fn move_steps_goes_along_direction() {
        let mut target = target_at(90.0);
        let mut flags = Flags::default();
        move_steps(&args(&[("STEPS", 10.0)]), &mut target, &mut flags);
        assert_eq!(target.x, 10.0);
        assert!((target.y - 0.0).abs() < 1e-9);
        assert!(flags.redraw_requested);
    }

    #[test]
    fn move_steps_is_silent_without_renderer() {
        let mut target = target_at(90.0);
        let mut flags = Flags {
            has_renderer: false,
            ..Flags::default()
        };
        move_steps(&args(&[("STEPS", 10.0)]), &mut target, &mut flags);
        assert_eq!(target.x, 10.0);
        assert!(!flags.redraw_requested);
    }

    #[test]
    fn turn_right_wraps_direction() {
        let mut target = target_at(180.0);
        let mut flags = Flags::default();
        turn_right(&args(&[("DEGREES", 10.0)]), &mut target, &mut flags);
        assert_eq!(target.direction, -170.0);
    }
}

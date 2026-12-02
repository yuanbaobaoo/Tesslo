//! 画笔扩展原语：对应 `scratch-vm/src/extensions/scratch3_pen/index.js`。
//!
//! 状态挂在目标上、惰性初始化（第一次用画笔积木才创建），与官方的
//! `_getPenState` 一致。真正的落笔轨迹由渲染器画，核心只维护状态。

use crate::engine::model::target::{PenState, Target};
use crate::engine::primitives::{Args, Flags, PenCommand, PenCommandKind};
use crate::engine::value::Value;

/// 笔迹粗细范围（官方 `PEN_SIZE_RANGE`）。
const PEN_SIZE_MIN: f64 = 1.0;
/// 笔迹粗细范围。
const PEN_SIZE_MAX: f64 = 1200.0;

/// 取画笔状态；没有就按默认值创建。
///
/// @param target - 当前目标。
/// @returns 画笔状态（可变）。
fn pen_state(target: &mut Target) -> &mut PenState {
    target.pen.get_or_insert_with(PenState::default)
}

/// 落笔（`pen_penDown`）。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn pen_down(_args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        let id = target.id.clone();
        let (x, y) = (target.x, target.y);
        let state = pen_state(target);
        state.down = true;
        let state = state.clone();
        // 官方落笔时在当前位置点一个点。
        flags.pen_commands.push(PenCommand::stroke(
            PenCommandKind::Dot,
            &id,
            x,
            y,
            x,
            y,
            &state,
        ));
    }
    Value::Num(0.0)
}

/// 抬笔（`pen_penUp`）。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn pen_up(_args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        pen_state(target).down = false;
    }
    Value::Num(0.0)
}

/// 清除画布（`pen_clear`）：核心无画布，状态不变。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn pen_clear(_args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        // 官方 `clear` 不碰目标画笔状态：没有画过笔的目标仍然没有状态。
        flags.pen_commands.push(PenCommand {
            kind: PenCommandKind::Clear,
            target_id: target.id.clone(),
            x1: 0.0,
            y1: 0.0,
            x2: 0.0,
            y2: 0.0,
            diameter: 0.0,
            color: [0.0, 0.0, 0.0, 0.0],
        });
    }
    Value::Num(0.0)
}

/// 设定粗细（`pen_setPenSizeTo`）：夹在 1..1200。
///
/// @param args - `SIZE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_pen_size(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        let size = args
            .get("SIZE")
            .to_number()
            .clamp(PEN_SIZE_MIN, PEN_SIZE_MAX);
        pen_state(target).size = size;
    }
    Value::Num(0.0)
}

/// 增减粗细（`pen_changePenSizeBy`）。
///
/// @param args - `SIZE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn change_pen_size(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        let change = args.get("SIZE").to_number();
        let current = pen_state(target).size;
        pen_state(target).size = (current + change).clamp(PEN_SIZE_MIN, PEN_SIZE_MAX);
    }
    Value::Num(0.0)
}

/// 把颜色设为指定值（`pen_setPenColorToColor`）。
///
/// 官方把 `#rrggbb` 转成 HSV，再写入画笔状态。
///
/// @param args - `COLOR`（`#rrggbb` 或 0xRRGGBB）。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_pen_color_to_color(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        let text = args.get("COLOR").to_string_value();
        if let Some((r, g, b)) = parse_rgb(&text) {
            let (hue, saturation, brightness) = rgb_to_hsv(r, g, b);
            let state = pen_state(target);
            state.color = hue * 100.0;
            state.saturation = saturation * 100.0;
            state.brightness = brightness * 100.0;
            state.transparency = 0.0;
        }
    }
    Value::Num(0.0)
}

/// 解析 `#rrggbb` / `0xRRGGBB` / 十进制整数颜色。
fn parse_rgb(text: &str) -> Option<(f64, f64, f64)> {
    let trimmed = text.trim();
    let hex = trimmed
        .strip_prefix('#')
        .or_else(|| trimmed.strip_prefix("0x"))
        .or_else(|| trimmed.strip_prefix("0X"));
    if let Some(hex) = hex {
        if hex.len() == 6 && hex.chars().all(|c| c.is_ascii_hexdigit()) {
            let value = u32::from_str_radix(hex, 16).ok()?;
            return Some((
                (value >> 16) as f64,
                ((value >> 8) & 0xff) as f64,
                (value & 0xff) as f64,
            ));
        }
        return None;
    }
    let value: f64 = trimmed.parse().ok()?;
    if !value.is_finite() || value < 0.0 {
        return None;
    }
    let value = value as u32;
    Some((
        (value >> 16) as f64,
        ((value >> 8) & 0xff) as f64,
        (value & 0xff) as f64,
    ))
}

/// RGB（0..255）→ HSV（h 0..1，s 0..1，v 0..1）。
fn rgb_to_hsv(r: f64, g: f64, b: f64) -> (f64, f64, f64) {
    let r = r / 255.0;
    let g = g / 255.0;
    let b = b / 255.0;
    let max = r.max(g).max(b);
    let min = r.min(g).min(b);
    let delta = max - min;
    let hue = if delta == 0.0 {
        0.0
    } else if max == r {
        ((g - b) / delta).rem_euclid(6.0) / 6.0
    } else if max == g {
        (((b - r) / delta) + 2.0) / 6.0
    } else {
        (((r - g) / delta) + 4.0) / 6.0
    };
    let saturation = if max == 0.0 { 0.0 } else { delta / max };
    (hue, saturation, max)
}

/// 设定颜色参数（`pen_setPenColorParamTo`）。
///
/// @param args - `COLOR_PARAM` / `VALUE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_pen_color_param(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        let param = args.get("COLOR_PARAM").to_string_value();
        let value = args.get("VALUE").to_number();
        apply_color_param(target, &param, value, false);
    }
    Value::Num(0.0)
}

/// 增减颜色参数（`pen_changePenColorParamBy`）。
///
/// @param args - `COLOR_PARAM` / `VALUE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn change_pen_color_param(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        let param = args.get("COLOR_PARAM").to_string_value();
        let value = args.get("VALUE").to_number();
        apply_color_param(target, &param, value, true);
    }
    Value::Num(0.0)
}

/// 写入颜色参数：色相按 0..100 环绕，其余夹在 0..100。
///
/// @param target - 当前目标。
/// @param param - 参数名（`color` / `saturation` / `brightness` / `transparency`）。
/// @param value - 新值或增量。
/// @param change - `true` 表示增量。
fn apply_color_param(target: &mut Target, param: &str, value: f64, change: bool) {
    let state = pen_state(target);
    match param {
        "color" => {
            let current = if change { state.color } else { 0.0 };
            state.color = wrap_clamp(value + current, 0.0, 100.0);
        }
        "saturation" => {
            let current = if change { state.saturation } else { 0.0 };
            state.saturation = (value + current).clamp(0.0, 100.0);
        }
        "brightness" => {
            let current = if change { state.brightness } else { 0.0 };
            state.brightness = (value + current).clamp(0.0, 100.0);
        }
        "transparency" => {
            let current = if change { state.transparency } else { 0.0 };
            state.transparency = (value + current).clamp(0.0, 100.0);
        }
        _ => {}
    }
}

/// 与官方 `MathUtil.wrapClamp` 一致：把值环绕到 [min, max]。
///
/// @param value - 原值。
/// @param min - 下界。
/// @param max - 上界。
/// @returns 环绕后的值。
fn wrap_clamp(value: f64, min: f64, max: f64) -> f64 {
    let range = max - min + 1.0;
    if !value.is_finite() || range <= 0.0 {
        return min;
    }
    let mut result = (value - min).rem_euclid(range);
    if result < 0.0 {
        result += range;
    }
    min + result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::engine::model::target::{PenState, Target};

    fn pen_target() -> Target {
        Target::new("s", "Sprite1", false)
    }

    #[test]
    fn default_pen_color_is_pure_blue() {
        // 官方 DEFAULT_PEN_STATE 的 color4f 就是 [0, 0, 1, 1]。
        let state = PenState::default();
        let color = crate::engine::primitives::pen_color4f(&state);
        assert!((color[0] - 0.0).abs() < 1e-9);
        assert!((color[1] - 0.0).abs() < 1e-9);
        assert!((color[2] - 1.0).abs() < 1e-9);
        assert!((color[3] - 1.0).abs() < 1e-9);
    }

    #[test]
    fn transparency_maps_to_alpha() {
        let state = PenState {
            transparency: 25.0,
            ..PenState::default()
        };
        assert!((crate::engine::primitives::pen_color4f(&state)[3] - 0.75).abs() < 1e-9);
    }

    #[test]
    fn pen_down_emits_dot_and_clear_emits_command() {
        let mut target = pen_target();
        let mut flags = Flags {
            pen_enabled: true,
            ..Flags::default()
        };
        pen_down(&Args::default(), &mut target, &mut flags);
        assert_eq!(flags.pen_commands.len(), 1);
        assert_eq!(
            flags.pen_commands[0].kind,
            PenCommandKind::Dot,
            "落笔应当在当前位置画点"
        );
        assert_eq!(flags.pen_commands[0].diameter, 1.0);
        pen_clear(&Args::default(), &mut target, &mut flags);
        assert_eq!(flags.pen_commands[1].kind, PenCommandKind::Clear);
        // 未启用扩展时不产生任何命令。
        let mut disabled = Flags::default();
        pen_down(&Args::default(), &mut target, &mut disabled);
        assert!(disabled.pen_commands.is_empty());
    }

    #[test]
    fn set_color_to_red_writes_hsv_and_dot() {
        let mut target = pen_target();
        let mut flags = Flags {
            pen_enabled: true,
            ..Flags::default()
        };
        set_pen_color_to_color(
            &Args::new(vec![("COLOR".to_string(), Value::str("#ff0000"))]),
            &mut target,
            &mut flags,
        );
        let state = target.pen.as_ref().expect("画笔状态");
        assert!((state.color - 0.0).abs() < 1e-6);
        assert!((state.saturation - 100.0).abs() < 1e-6);
        assert!((state.brightness - 100.0).abs() < 1e-6);
        pen_down(&Args::default(), &mut target, &mut flags);
        let color = flags.pen_commands[0].color;
        assert!((color[0] - 1.0).abs() < 1e-6);
        assert!((color[1] - 0.0).abs() < 1e-6);
        assert!((color[2] - 0.0).abs() < 1e-6);
    }

    #[test]
    fn size_clamps_and_color_hue_wraps() {
        let mut target = pen_target();
        let mut flags = Flags {
            pen_enabled: true,
            ..Flags::default()
        };
        set_pen_size(
            &Args::new(vec![("SIZE".to_string(), Value::Num(5000.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.pen.as_ref().expect("画笔状态").size, 1200.0);
        set_pen_color_param(
            &Args::new(vec![
                ("COLOR_PARAM".to_string(), Value::str("color")),
                ("VALUE".to_string(), Value::Num(150.0)),
            ]),
            &mut target,
            &mut flags,
        );
        // 官方 wrapClamp 的范围是 max-min+1=101，所以 150 环绕到 49。
        assert!((target.pen.as_ref().expect("画笔状态").color - 49.0).abs() < 1e-9);
    }
}

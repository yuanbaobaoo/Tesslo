//! Scratch 2 遗留画笔积木：色度（shade）与色相（hue）。
//!
//! 逐行移植官方 `scratch3_pen/index.js` 的 `setPenShadeToNumber` /
//! `changePenShadeBy` / `setPenHueToNumber` / `changePenHueBy`，包括
//! shade 无法从 HSV 反推、必须单独保存 `_shade` 的行为。

use crate::engine::model::target::{PenState, Target};
use crate::engine::primitives::{Args, Flags, hsv_to_rgb};
use crate::engine::value::Value;

use super::{apply_color_param, pen_state, rgb_to_hsv};

/// 设定遗留色度（`pen_setPenShadeToNumber`）。
///
/// shade 按 0..200 环绕：负数加 200，超过 100 时用 `200 - shade` 参与
/// 混色，因此 0 与 200 等价。
///
/// @param args - `SHADE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_pen_shade_to_number(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        let value = finite_number(&args.get("SHADE"));
        let state = pen_state(target);
        state.shade = wrap_shade(value);
        legacy_update_pen_color(state);
    }
    Value::Num(0.0)
}

/// 增减遗留色度（`pen_changePenShadeBy`）。
///
/// 官方用保存的 `_shade`（而不是 HSV 的 brightness）做增量，避免
/// 反复换算造成漂移。
///
/// @param args - `SHADE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn change_pen_shade_by(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        let change = finite_number(&args.get("SHADE"));
        let state = pen_state(target);
        let shade = wrap_shade(state.shade + change);
        state.shade = shade;
        legacy_update_pen_color(state);
    }
    Value::Num(0.0)
}

/// 设定遗留色相（`pen_setPenHueToNumber`）。
///
/// Scratch 2 的 hue 是 Scratch 3 color 的两倍；设置后还会把透明度清零。
///
/// @param args - `HUE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_pen_hue_to_number(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        let hue = finite_number(&args.get("HUE"));
        apply_color_param(target, "color", hue / 2.0, false);
        apply_color_param(target, "transparency", 0.0, false);
        legacy_update_pen_color(pen_state(target));
    }
    Value::Num(0.0)
}

/// 增减遗留色相（`pen_changePenHueBy`）。
///
/// 与设置不同，增减不重置透明度。
///
/// @param args - `HUE`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn change_pen_hue_by(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.pen_enabled {
        let hue = finite_number(&args.get("HUE"));
        apply_color_param(target, "color", hue / 2.0, true);
        legacy_update_pen_color(pen_state(target));
    }
    Value::Num(0.0)
}

/// 非有限值归零，避免 Infinity / NaN 污染画笔状态。
///
/// 官方 `Cast.toNumber` 只把 NaN 归零；Infinity 会继续参与 `% 200`。
/// 这里统一归零是刻意的防御，正常工程不会传入非有限值。
fn finite_number(value: &Value) -> f64 {
    let number = value.to_number();
    if number.is_finite() { number } else { 0.0 }
}

/// 官方 shade 环绕：`value % 200`，负数加 200。
fn wrap_shade(value: f64) -> f64 {
    let mut shade = value % 200.0;
    if shade < 0.0 {
        shade += 200.0;
    }
    shade
}

/// 官方 `_legacyUpdatePenColor`：用 shade 混黑/白，再写回 HSV。
///
/// 先把 hue 当成纯色（s=1, v=1）转 RGB；shade < 50 向黑混，>= 50 向白混；
/// 最后把混出的 RGB 转回 HSV。由于取整与混色不可逆，必须同时保留 shade。
fn legacy_update_pen_color(state: &mut PenState) {
    let (red, green, blue) = hsv_to_rgb(state.color * 360.0 / 100.0, 1.0, 1.0);
    let shade = if state.shade > 100.0 {
        200.0 - state.shade
    } else {
        state.shade
    };
    let (red, green, blue) = if shade < 50.0 {
        mix_rgb(
            (0.0, 0.0, 0.0),
            (f64::from(red), f64::from(green), f64::from(blue)),
            (10.0 + shade) / 60.0,
        )
    } else {
        mix_rgb(
            (f64::from(red), f64::from(green), f64::from(blue)),
            (255.0, 255.0, 255.0),
            (shade - 50.0) / 60.0,
        )
    };
    let (hue, saturation, brightness) = rgb_to_hsv(red, green, blue);
    state.color = 100.0 * hue;
    state.saturation = 100.0 * saturation;
    state.brightness = 100.0 * brightness;
}

/// 官方 `Color.mixRgb`：按比例线性混合两个 RGB。
fn mix_rgb(rgb0: (f64, f64, f64), rgb1: (f64, f64, f64), fraction1: f64) -> (f64, f64, f64) {
    if fraction1 <= 0.0 {
        return rgb0;
    }
    if fraction1 >= 1.0 {
        return rgb1;
    }
    let fraction0 = 1.0 - fraction1;
    (
        fraction0 * rgb0.0 + fraction1 * rgb1.0,
        fraction0 * rgb0.1 + fraction1 * rgb1.1,
        fraction0 * rgb0.2 + fraction1 * rgb1.2,
    )
}

//! 声音类原语：音量与菜单（对应 `scratch3_sound.js` 的音量部分）。
//!
//! 播放、音效与调度属于 `packages/audio-engine`（S4）；核心侧先保证
//! 状态类积木（音量、菜单）与官方一致，避免引擎宿主接管前这些积木
//! 被当成未知 opcode。

use crate::engine::model::target::{SOUND_EFFECT_NAMES, Target};
use crate::engine::primitives::Args;
use crate::engine::value::Value;

/// 音量（`sound_volume`）。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @returns 0..100。
pub fn volume(_args: &Args, target: &Target) -> Value {
    Value::Num(target.volume)
}

/// 设为音量（`sound_setvolumeto`）：钳制到 0..100。
///
/// @param args - `VOLUME`。
/// @param target - 当前目标。
/// @returns 写入后的音量。
pub fn set_volume(args: &Args, target: &mut Target) -> Value {
    target.volume = args.get("VOLUME").to_number().clamp(0.0, 100.0);
    Value::Num(target.volume)
}

/// 增加音量（`sound_changevolumeby`）：在旧值上相加后钳制。
///
/// @param args - `VOLUME`。
/// @param target - 当前目标。
/// @returns 写入后的音量。
pub fn change_volume(args: &Args, target: &mut Target) -> Value {
    target.volume = (target.volume + args.get("VOLUME").to_number()).clamp(0.0, 100.0);
    Value::Num(target.volume)
}

/// 音高效果范围（官方 `EFFECT_RANGE`）。
const PITCH_RANGE: (f64, f64) = (-360.0, 360.0);
/// 声像效果范围。
const PAN_RANGE: (f64, f64) = (-100.0, 100.0);

/// 设置声音效果（`sound_seteffectto`）。
///
/// @param args - `EFFECT` / `VALUE`。
/// @param target - 当前目标。
/// @returns 0。
pub fn set_effect(args: &Args, target: &mut Target) -> Value {
    update_effect(args, target, false);
    Value::Num(0.0)
}

/// 增加声音效果（`sound_changeeffectby`）。
///
/// @param args - `EFFECT` / `VALUE`。
/// @param target - 当前目标。
/// @returns 0。
pub fn change_effect(args: &Args, target: &mut Target) -> Value {
    update_effect(args, target, true);
    Value::Num(0.0)
}

/// 清除声音效果（`sound_cleareffects`）。
///
/// @param _args - 无。
/// @param target - 当前目标。
/// @returns 0。
pub fn clear_effects(_args: &Args, target: &mut Target) -> Value {
    for name in SOUND_EFFECT_NAMES {
        target.sound_effects.insert(name.to_string(), 0.0);
    }
    Value::Num(0.0)
}

/// 设置/增加一个效果并按官方范围钳制；未知效果名忽略。
///
/// @param args - `EFFECT` / `VALUE`。
/// @param target - 当前目标。
/// @param change - true 表示在旧值上增加。
fn update_effect(args: &Args, target: &mut Target, change: bool) {
    let effect = args.get("EFFECT").to_string_value().to_lowercase();
    let range = match effect.as_str() {
        "pitch" => PITCH_RANGE,
        "pan" => PAN_RANGE,
        _ => return,
    };
    let value = args.get("VALUE").to_number();
    let current = target.sound_effects.get(&effect).copied().unwrap_or(0.0);
    let next = if change { current + value } else { value };
    target
        .sound_effects
        .insert(effect, next.clamp(range.0, range.1));
}

#[cfg(test)]
mod tests {
    use super::*;

    /// 构造实参表。
    fn args(entries: Vec<(&str, Value)>) -> Args {
        Args::new(
            entries
                .into_iter()
                .map(|(name, value)| (name.to_string(), value))
                .collect(),
        )
    }

    #[test]
    fn sound_effects_are_clamped_and_cleared() {
        let mut target = Target::new("s", "Sprite1", false);
        set_effect(
            &args(vec![
                ("EFFECT", Value::str("PITCH")),
                ("VALUE", Value::Num(9999.0)),
            ]),
            &mut target,
        );
        assert_eq!(target.sound_effects.get("pitch"), Some(&360.0));
        change_effect(
            &args(vec![
                ("EFFECT", Value::str("pan")),
                ("VALUE", Value::Num(-30.0)),
            ]),
            &mut target,
        );
        assert_eq!(target.sound_effects.get("pan"), Some(&-30.0));
        clear_effects(&Args::default(), &mut target);
        assert_eq!(target.sound_effects.get("pitch"), Some(&0.0));
        assert_eq!(target.sound_effects.get("pan"), Some(&0.0));
    }

    #[test]
    fn volume_is_clamped() {
        let mut target = Target::new("s", "Sprite1", false);
        assert_eq!(
            set_volume(&args(vec![("VOLUME", Value::Num(150.0))]), &mut target),
            Value::Num(100.0)
        );
        assert_eq!(
            change_volume(&args(vec![("VOLUME", Value::Num(-30.0))]), &mut target),
            Value::Num(70.0)
        );
        assert_eq!(volume(&Args::default(), &target), Value::Num(70.0));
    }
}

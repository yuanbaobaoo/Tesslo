//! 声音类原语：音量与菜单（对应 `scratch3_sound.js` 的音量部分）。
//!
//! 播放、音效与调度属于 `packages/audio-engine`（S4）；核心侧先保证
//! 状态类积木（音量、菜单）与官方一致，避免引擎宿主接管前这些积木
//! 被当成未知 opcode。

use crate::model::target::Target;
use crate::primitives::Args;
use crate::value::Value;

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

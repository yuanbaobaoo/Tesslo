//! 音乐扩展原语：乐器与 tempo（对应 `scratch3_music/index.js` 的状态部分）。
//!
//! 发声类积木（鼓 / 音符 / 休止）带等待语义，走 `compiler` 的专用指令；
//! 这里只做无副作用的即时积木。全部按 `flags.music_enabled` 门控：官方
//! 「扩展未加载则积木不存在」，未启用时语句 no-op、报告器 0。

use crate::engine::model::target::Target;
use crate::engine::music;
use crate::engine::primitives::{Args, Flags};
use crate::engine::value::Value;

/// 设置乐器（`music_setInstrument`）：菜单值（1 基）归一后写入当前目标。
///
/// @param args - `INSTRUMENT`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_instrument(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.music_enabled {
        let value = args.get("INSTRUMENT").to_number();
        target.music_instrument = music::instrument_index(value);
    }
    Value::Num(0.0)
}

/// 按 MIDI 乐器号设置乐器（`music_midiSetInstrument`）：非法号回退
/// 合成柔音（0 基 20），语义见 [`music::midi_instrument_index`]。
///
/// @param args - `INSTRUMENT`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn midi_set_instrument(args: &Args, target: &mut Target, flags: &mut Flags) -> Value {
    if flags.music_enabled {
        let value = args.get("INSTRUMENT").to_number();
        target.music_instrument = music::midi_instrument_index(value);
    }
    Value::Num(0.0)
}

/// 设定演奏速度（`music_setTempo`）：夹 20..=500，只写运行期 tempo。
///
/// @param args - `TEMPO`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn set_tempo(args: &Args, _target: &mut Target, flags: &mut Flags) -> Value {
    if flags.music_enabled {
        flags.tempo = music::clamp_tempo(args.get("TEMPO").to_number());
    }
    Value::Num(0.0)
}

/// 增减演奏速度（`music_changeTempo`）：`tempo + 增量` 后再夹 20..=500。
///
/// @param args - `TEMPO`。
/// @param target - 当前目标。
/// @param flags - 端上状态。
/// @returns 0。
pub fn change_tempo(args: &Args, _target: &mut Target, flags: &mut Flags) -> Value {
    if flags.music_enabled {
        let change = args.get("TEMPO").to_number();
        flags.tempo = music::clamp_tempo(change + flags.tempo);
    }
    Value::Num(0.0)
}

/// 演奏速度（`music_getTempo`）：读运行期 tempo。
///
/// @param _args - 无。
/// @param _target - 当前目标。
/// @param flags - 端上状态。
/// @returns tempo（bpm）；扩展未启用时为 0。
pub fn get_tempo(_args: &Args, _target: &Target, flags: &Flags) -> Value {
    if flags.music_enabled {
        Value::Num(flags.tempo)
    } else {
        Value::Num(0.0)
    }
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

    /// 开启音乐扩展的端上状态。
    fn flags() -> Flags {
        Flags {
            music_enabled: true,
            ..Flags::default()
        }
    }

    #[test]
    fn instrument_menu_wraps_and_writes_target() {
        let mut target = Target::new("s", "Sprite1", false);
        let mut flags = flags();
        set_instrument(
            &args(vec![("INSTRUMENT", Value::Num(1.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.music_instrument, 0);
        // 0 环绕到末项（合成柔音）。
        set_instrument(
            &args(vec![("INSTRUMENT", Value::Num(0.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.music_instrument, 20);
        // 22 环绕回首项。
        set_instrument(
            &args(vec![("INSTRUMENT", Value::Num(22.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.music_instrument, 0);
        // MIDI 乐器：8 号 → 吉他（0 基 3）；非法号回退 20。
        midi_set_instrument(
            &args(vec![("INSTRUMENT", Value::Num(8.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.music_instrument, 3);
        midi_set_instrument(
            &args(vec![("INSTRUMENT", Value::Num(0.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.music_instrument, 20);
    }

    #[test]
    fn tempo_is_clamped_and_reported() {
        let mut target = Target::new("s", "Sprite1", false);
        let mut flags = flags();
        set_tempo(
            &args(vec![("TEMPO", Value::Num(120.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(flags.tempo, 120.0);
        set_tempo(
            &args(vec![("TEMPO", Value::Num(10.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(flags.tempo, 20.0);
        set_tempo(
            &args(vec![("TEMPO", Value::Num(1000.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(flags.tempo, 500.0);
        // 增量在当前值上叠加后再夹取。
        set_tempo(
            &args(vec![("TEMPO", Value::Num(60.0))]),
            &mut target,
            &mut flags,
        );
        change_tempo(
            &args(vec![("TEMPO", Value::Num(-45.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(flags.tempo, 20.0);
        change_tempo(
            &args(vec![("TEMPO", Value::Num(600.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(flags.tempo, 500.0);
        assert_eq!(
            get_tempo(&Args::default(), &target, &flags),
            Value::Num(500.0)
        );
    }

    #[test]
    fn primitives_are_noop_without_music_extension() {
        let mut target = Target::new("s", "Sprite1", false);
        let mut flags = Flags::default();
        assert_eq!(
            set_tempo(
                &args(vec![("TEMPO", Value::Num(200.0))]),
                &mut target,
                &mut flags
            ),
            Value::Num(0.0)
        );
        assert_eq!(flags.tempo, music::DEFAULT_TEMPO);
        set_instrument(
            &args(vec![("INSTRUMENT", Value::Num(5.0))]),
            &mut target,
            &mut flags,
        );
        assert_eq!(target.music_instrument, 0);
        // 报告器按未知积木语义返回 0。
        assert_eq!(
            get_tempo(&Args::default(), &target, &flags),
            Value::Num(0.0)
        );
    }
}

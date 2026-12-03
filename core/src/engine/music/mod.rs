//! 音乐扩展（`music`）的乐理表与纯函数。
//!
//! 与 scratch-vm `scratch3_music/index.js` 对齐：鼓 / 乐器表、MIDI 映射、
//! 菜单值归一、note / beats / tempo 夹取、采样选择与变调比、拍长换算。
//! 只含常量与纯函数，不依赖调度器与原语；发声、等待与音频命令由后续模块接。

mod midi;

pub use midi::{MIDI_DRUMS, MIDI_INSTRUMENTS, midi_drum_index, midi_instrument_index};

/// note 允许的最小值（`MIDI_NOTE_RANGE.min`）。
pub const NOTE_MIN: f64 = 0.0;

/// note 允许的最大值（`MIDI_NOTE_RANGE.max`）。
pub const NOTE_MAX: f64 = 130.0;

/// beats 允许的最小值（`BEAT_RANGE.min`）。
pub const BEATS_MIN: f64 = 0.0;

/// beats 允许的最大值（`BEAT_RANGE.max`）。
pub const BEATS_MAX: f64 = 100.0;

/// tempo 允许的最小值，单位 bpm（`TEMPO_RANGE.min`）。
pub const TEMPO_MIN: f64 = 20.0;

/// tempo 允许的最大值，单位 bpm（`TEMPO_RANGE.max`）。
pub const TEMPO_MAX: f64 = 500.0;

/// master 未定义 `releaseTime` 时的释放包络时长，单位秒。
pub const DEFAULT_RELEASE_TIME: f64 = 0.01;

/// 舞台缺省 tempo，单位 bpm（`getTempo` 取不到舞台状态时的返回值）。
pub const DEFAULT_TEMPO: f64 = 60.0;

/// 并发发声上限（`CONCURRENCY_LIMIT`）。
///
/// master 在发起播放前判定 `在播计数 > MAX_VOICES` 则跳过发声
/// （即第 32 个起不再发声，线程仍正常等待）。
pub const MAX_VOICES: usize = 30;

/// 鼓条目。
pub struct Drum {
    /// 菜单显示名（master 的 formatMessage 默认文案，未本地化）。
    pub name: &'static str,
    /// 采样文件名（不含扩展名，位于 `drums/` 下）。
    pub file_name: &'static str,
}

/// 乐器条目。
pub struct Instrument {
    /// 采样目录名（位于 `instruments/` 下）。
    pub dir: &'static str,
    /// 释放包络时长，单位秒；`None` 表示 master 未定义，按 [`DEFAULT_RELEASE_TIME`]。
    pub release_time: Option<f64>,
    /// 各采样的 MIDI 音高（升序），`instruments/<dir>/` 下逐个对应。
    pub samples: &'static [u8],
}

impl Instrument {
    /// 释放包络时长，单位秒；master 未定义 `releaseTime` 时为 [`DEFAULT_RELEASE_TIME`]。
    pub fn release_seconds(&self) -> f64 {
        self.release_time.unwrap_or(DEFAULT_RELEASE_TIME)
    }
}

/// 鼓表，18 项，与 master `DRUM_INFO` 逐条对应（下标即 0 基鼓号）。
pub const DRUMS: [Drum; 18] = [
    Drum {
        name: "(1) Snare Drum",
        file_name: "1-snare",
    },
    Drum {
        name: "(2) Bass Drum",
        file_name: "2-bass-drum",
    },
    Drum {
        name: "(3) Side Stick",
        file_name: "3-side-stick",
    },
    Drum {
        name: "(4) Crash Cymbal",
        file_name: "4-crash-cymbal",
    },
    Drum {
        name: "(5) Open Hi-Hat",
        file_name: "5-open-hi-hat",
    },
    Drum {
        name: "(6) Closed Hi-Hat",
        file_name: "6-closed-hi-hat",
    },
    Drum {
        name: "(7) Tambourine",
        file_name: "7-tambourine",
    },
    Drum {
        name: "(8) Hand Clap",
        file_name: "8-hand-clap",
    },
    Drum {
        name: "(9) Claves",
        file_name: "9-claves",
    },
    Drum {
        name: "(10) Wood Block",
        file_name: "10-wood-block",
    },
    Drum {
        name: "(11) Cowbell",
        file_name: "11-cowbell",
    },
    Drum {
        name: "(12) Triangle",
        file_name: "12-triangle",
    },
    Drum {
        name: "(13) Bongo",
        file_name: "13-bongo",
    },
    Drum {
        name: "(14) Conga",
        file_name: "14-conga",
    },
    Drum {
        name: "(15) Cabasa",
        file_name: "15-cabasa",
    },
    Drum {
        name: "(16) Guiro",
        file_name: "16-guiro",
    },
    Drum {
        name: "(17) Vibraslap",
        file_name: "17-vibraslap",
    },
    Drum {
        name: "(18) Cuica",
        file_name: "18-cuica",
    },
];

/// 乐器表，21 项，与 master `INSTRUMENT_INFO` 逐条对应（下标即 0 基乐器号）。
pub const INSTRUMENTS: [Instrument; 21] = [
    Instrument {
        dir: "1-piano",
        release_time: Some(0.5),
        samples: &[24, 36, 48, 60, 72, 84, 96, 108],
    },
    Instrument {
        dir: "2-electric-piano",
        release_time: Some(0.5),
        samples: &[60],
    },
    Instrument {
        dir: "3-organ",
        release_time: Some(0.5),
        samples: &[60],
    },
    Instrument {
        dir: "4-guitar",
        release_time: Some(0.5),
        samples: &[60],
    },
    Instrument {
        dir: "5-electric-guitar",
        release_time: Some(0.5),
        samples: &[60],
    },
    Instrument {
        dir: "6-bass",
        release_time: Some(0.25),
        samples: &[36, 48],
    },
    Instrument {
        dir: "7-pizzicato",
        release_time: Some(0.25),
        samples: &[60],
    },
    Instrument {
        dir: "8-cello",
        release_time: Some(0.1),
        samples: &[36, 48, 60],
    },
    // master 未定义 releaseTime 的乐器：9..=14 与 19。
    Instrument {
        dir: "9-trombone",
        release_time: None,
        samples: &[36, 48, 60],
    },
    Instrument {
        dir: "10-clarinet",
        release_time: None,
        samples: &[48, 60],
    },
    Instrument {
        dir: "11-saxophone",
        release_time: None,
        samples: &[36, 60, 84],
    },
    Instrument {
        dir: "12-flute",
        release_time: None,
        samples: &[60, 72],
    },
    Instrument {
        dir: "13-wooden-flute",
        release_time: None,
        samples: &[60, 72],
    },
    Instrument {
        dir: "14-bassoon",
        release_time: None,
        samples: &[36, 48, 60],
    },
    Instrument {
        dir: "15-choir",
        release_time: Some(0.25),
        samples: &[48, 60, 72],
    },
    Instrument {
        dir: "16-vibraphone",
        release_time: Some(0.5),
        samples: &[60, 72],
    },
    Instrument {
        dir: "17-music-box",
        release_time: Some(0.25),
        samples: &[60],
    },
    Instrument {
        dir: "18-steel-drum",
        release_time: Some(0.5),
        samples: &[60],
    },
    Instrument {
        dir: "19-marimba",
        release_time: None,
        samples: &[60],
    },
    Instrument {
        dir: "20-synth-lead",
        release_time: Some(0.1),
        samples: &[60],
    },
    Instrument {
        dir: "21-synth-pad",
        release_time: Some(0.25),
        samples: &[60],
    },
];

/// `MathUtil.wrapClamp` 的移植：把值环绕到 `[min, max]`。
///
/// @param n - 待环绕的值。
/// @param min - 下限（含）。
/// @param max - 上限（含）。
/// @returns 环绕后的值。
pub fn wrap_clamp(n: f64, min: f64, max: f64) -> f64 {
    let range = (max - min) + 1.0;
    n - ((n - min) / range).floor() * range
}

/// `MathUtil.clamp` 的移植：先按 `Cast.toNumber` 语义把 NaN 归 0，再夹到 `[min, max]`。
fn clamp_number(value: f64, min: f64, max: f64) -> f64 {
    let n = if value.is_nan() { 0.0 } else { value };
    n.clamp(min, max)
}

/// JS `Math.round` 的移植：`.5` 向 +∞ 取整。
///
/// Rust 的 `f64::round` 是远离零取整，负半数（如 -0.5）与 JS 结果不同；
/// 用"下取整 + 小数比较"实现，避免 `(x + 0.5).floor()` 在
/// `0.49999999999999994` 这类边界上被浮点进位带偏。
fn js_round(value: f64) -> f64 {
    let floored = value.floor();
    if value - floored >= 0.5 {
        floored + 1.0
    } else {
        floored
    }
}

/// note 夹取：非法值（NaN）按 0 参与夹取，越界夹到 `0..=130`。
///
/// @param note - 积木的 NOTE 原值（已转 `f64`）。
/// @returns 夹取后的 note。
pub fn clamp_note(note: f64) -> f64 {
    clamp_number(note, NOTE_MIN, NOTE_MAX)
}

/// beats 夹取：非法值（NaN）按 0 参与夹取，越界夹到 `0..=100`。
///
/// @param beats - 积木的 BEATS 原值（已转 `f64`）。
/// @returns 夹取后的 beats。
pub fn clamp_beats(beats: f64) -> f64 {
    clamp_number(beats, BEATS_MIN, BEATS_MAX)
}

/// tempo 夹取：非法值（NaN）按 0 参与夹取，越界夹到 `20..=500`。
///
/// @param tempo - tempo 原值（已转 `f64`）。
/// @returns 夹取后的 tempo。
pub fn clamp_tempo(tempo: f64) -> f64 {
    clamp_number(tempo, TEMPO_MIN, TEMPO_MAX)
}

/// 鼓菜单值归一（`playDrumForBeats`）：先按 `Cast.toNumber` 把 NaN 归 0，
/// 再 round 后 `wrapClamp(v - 1, 0, 17)`。
///
/// @param value - 积木的 DRUM 菜单原值（1 基，已转 `f64`）。
/// @returns 0 基鼓下标。
pub fn drum_index(value: f64) -> usize {
    let n = if value.is_nan() { 0.0 } else { value };
    wrap_clamp(js_round(n) - 1.0, 0.0, DRUMS.len() as f64 - 1.0) as usize
}

/// 乐器菜单值归一（`setInstrument`）：先按 `Cast.toNumber` 把 NaN 归 0，
/// 再 round 后 `wrapClamp(v - 1, 0, 20)`。
///
/// @param value - 积木的 INSTRUMENT 菜单原值（1 基，已转 `f64`）。
/// @returns 0 基乐器下标。
pub fn instrument_index(value: f64) -> usize {
    let n = if value.is_nan() { 0.0 } else { value };
    wrap_clamp(js_round(n) - 1.0, 0.0, INSTRUMENTS.len() as f64 - 1.0) as usize
}

/// 为 note 选择乐器采样：从后往前找第一个 `note >= samples[i]` 的下标；
/// note 低于全部采样时取 0（`_selectSampleIndexForNote`）。
///
/// @param note - 目标音高。
/// @param samples - 乐器采样的音高数组（升序）。
/// @returns 选中的采样下标。
pub fn sample_index_for_note(note: f64, samples: &[u8]) -> usize {
    for (index, sample) in samples.iter().enumerate().rev() {
        if note >= *sample as f64 {
            return index;
        }
    }
    0
}

/// 变调比（`_ratioForPitchInterval`）：`2^((note - sample_note) / 12)`。
///
/// @param note - 目标音高。
/// @param sample_note - 被播放采样的音高。
/// @returns `AudioBufferSourceNode.playbackRate` 用的倍率。
pub fn playback_rate(note: f64, sample_note: f64) -> f64 {
    2.0_f64.powf((note - sample_note) / 12.0)
}

/// 拍长换算（`_beatsToSec` 的毫秒版）：`60000 / tempo * beats`。
///
/// @param beats - 拍数。
/// @param tempo - 当前 tempo，单位 bpm。
/// @returns 毫秒时长。
pub fn beats_to_ms(beats: f64, tempo: f64) -> f64 {
    60000.0 / tempo * beats
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wrap_clamp_matches_master_examples() {
        // master math-util 注释里的三例。
        assert_eq!(wrap_clamp(7.0, 1.0, 5.0), 2.0);
        assert_eq!(wrap_clamp(0.0, 1.0, 5.0), 5.0);
        assert_eq!(wrap_clamp(-11.0, -10.0, 6.0), 6.0);
    }

    #[test]
    fn drum_menu_value_wraps_like_scratch() {
        assert_eq!(drum_index(1.0), 0);
        // 0 归一后 -1，环绕到末项。
        assert_eq!(drum_index(0.0), 17);
        // -1 归一后 -2，wrapClamp(-2, 0, 17) 落到 16。
        assert_eq!(drum_index(-1.0), 16);
        // 18 是末项本身。
        assert_eq!(drum_index(18.0), 17);
        // 19 环绕回首项；22 环绕到 3。
        assert_eq!(drum_index(19.0), 0);
        assert_eq!(drum_index(22.0), 3);
        // 小数先 round：0.5 → 1 → 0。
        assert_eq!(drum_index(0.5), 0);
        // NaN 按 Cast.toNumber 归 0，再环绕到末项。
        assert_eq!(drum_index(f64::NAN), 17);
    }

    #[test]
    fn instrument_menu_value_wraps_like_scratch() {
        assert_eq!(instrument_index(1.0), 0);
        assert_eq!(instrument_index(0.0), 20);
        // -1 归一后 -2，wrapClamp(-2, 0, 20) 落到 19。
        assert_eq!(instrument_index(-1.0), 19);
        assert_eq!(instrument_index(21.0), 20);
        // 22 环绕回首项。
        assert_eq!(instrument_index(22.0), 0);
        assert_eq!(instrument_index(f64::NAN), 20);
    }

    #[test]
    fn midi_maps_sample_values_and_fallbacks() {
        // MIDI 鼓：35 号底鼓、60 号、81 号。
        assert_eq!(midi_drum_index(35.0), 1);
        assert_eq!(midi_drum_index(60.0), 12);
        assert_eq!(midi_drum_index(81.0), 11);
        // 鼓越界 / NaN 回退 0 基下标 2。
        assert_eq!(midi_drum_index(34.0), 2);
        assert_eq!(midi_drum_index(82.0), 2);
        assert_eq!(midi_drum_index(f64::NAN), 2);
        // MIDI 乐器：1 号原声钢琴、24 号风琴、128 号。
        assert_eq!(midi_instrument_index(1.0), 0);
        assert_eq!(midi_instrument_index(24.0), 2);
        assert_eq!(midi_instrument_index(128.0), 20);
        // 乐器越界 / NaN 回退 0 基下标 20。
        assert_eq!(midi_instrument_index(0.0), 20);
        assert_eq!(midi_instrument_index(129.0), 20);
        assert_eq!(midi_instrument_index(f64::NAN), 20);
    }

    #[test]
    fn note_beats_tempo_clamps() {
        assert_eq!(clamp_note(-5.0), 0.0);
        assert_eq!(clamp_note(60.0), 60.0);
        assert_eq!(clamp_note(f64::INFINITY), 130.0);
        assert_eq!(clamp_note(f64::NEG_INFINITY), 0.0);
        assert_eq!(clamp_note(f64::NAN), 0.0);
        assert_eq!(clamp_beats(-1.0), 0.0);
        assert_eq!(clamp_beats(0.25), 0.25);
        assert_eq!(clamp_beats(150.0), 100.0);
        assert_eq!(clamp_beats(f64::NAN), 0.0);
        assert_eq!(clamp_tempo(10.0), 20.0);
        assert_eq!(clamp_tempo(60.0), 60.0);
        assert_eq!(clamp_tempo(1000.0), 500.0);
        // NaN → 0 → 低于下限，夹到 20。
        assert_eq!(clamp_tempo(f64::NAN), 20.0);
    }

    #[test]
    fn sample_selection_picks_closest_below() {
        let samples = INSTRUMENTS[0].samples; // 钢琴 [24, 36, 48, 60, 72, 84, 96, 108]
        // 低于最低采样取 0。
        assert_eq!(sample_index_for_note(10.0, samples), 0);
        // 等于最低采样取 0。
        assert_eq!(sample_index_for_note(24.0, samples), 0);
        // 落在中间：50 落在 48 与 60 之间，取 48 的下标。
        assert_eq!(sample_index_for_note(50.0, samples), 2);
        // 高于最高采样取末项。
        assert_eq!(sample_index_for_note(130.0, samples), 7);
    }

    #[test]
    fn playback_rate_doubles_per_octave() {
        assert_eq!(playback_rate(60.0, 60.0), 1.0);
        assert_eq!(playback_rate(72.0, 60.0), 2.0);
        assert_eq!(playback_rate(48.0, 60.0), 0.5);
    }

    #[test]
    fn beats_to_ms_converts_with_tempo() {
        assert_eq!(beats_to_ms(1.0, 60.0), 1000.0);
        assert_eq!(beats_to_ms(0.25, 120.0), 125.0);
    }

    #[test]
    fn js_round_matches_javascript() {
        assert_eq!(js_round(2.5), 3.0);
        assert_eq!(js_round(-0.5), 0.0);
        assert_eq!(js_round(-1.5), -1.0);
        // JS Math.round(0.49999999999999994) 是 0，而 (x + 0.5).floor() 会得 1。
        assert_eq!(js_round(0.49999999999999994), 0.0);
    }

    #[test]
    fn release_time_defaults_to_10ms_when_undefined() {
        assert_eq!(INSTRUMENTS[0].release_seconds(), 0.5);
        // 长号（master 未定义 releaseTime）。
        assert_eq!(INSTRUMENTS[8].release_seconds(), DEFAULT_RELEASE_TIME);
        assert_eq!(INSTRUMENTS[18].release_seconds(), DEFAULT_RELEASE_TIME);
    }

    #[test]
    fn tables_keep_master_shape() {
        assert_eq!(DRUMS.len(), 18);
        assert_eq!(INSTRUMENTS.len(), 21);
        assert_eq!(MIDI_INSTRUMENTS.len(), 128);
        assert_eq!(MIDI_DRUMS.len(), 47);
        // 鼓文件名唯一，乐器目录唯一。
        for drum in &DRUMS {
            assert!(
                DRUMS
                    .iter()
                    .filter(|d| d.file_name == drum.file_name)
                    .count()
                    == 1
            );
        }
        for instrument in &INSTRUMENTS {
            assert!(
                INSTRUMENTS
                    .iter()
                    .filter(|s| s.dir == instrument.dir)
                    .count()
                    == 1
            );
        }
        // 乐器采样表升序（选样算法的前提）。
        for instrument in &INSTRUMENTS {
            for pair in instrument.samples.windows(2) {
                assert!(pair[0] < pair[1]);
            }
        }
        // MIDI 鼓映射的值都在 0..=17。
        for drum in &MIDI_DRUMS {
            assert!(*drum < 18);
        }
        // MIDI 乐器映射的值都在 1..=21（master 原表为 1 基）。
        for instrument in &MIDI_INSTRUMENTS {
            assert!((1..=21).contains(instrument));
        }
    }
}

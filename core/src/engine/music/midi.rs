//! MIDI 编号到 Scratch 鼓 / 乐器下标的映射。
//!
//! 对齐 scratch-vm `scratch3_music/index.js` 的 `MIDI_INSTRUMENTS` 与
//! `MIDI_DRUMS`；数组行注释为 master 原文（GM 音色名），保留以便与源逐行比对。

use super::js_round;
use super::wrap_clamp;

/// MIDI 乐器号（1 基 1..=128）→ Scratch 乐器号。
///
/// 条目沿用 master 原表的 1 基乐器号（1..=21），换算 0 基下标在
/// [`midi_instrument_index`] 内完成；下标为 MIDI 号减一。
pub const MIDI_INSTRUMENTS: [u8; 128] = [
    // Acoustic Grand, Bright Acoustic, Electric Grand, Honky-Tonk
    1, 1, 1, 1, // Electric Piano 1, Electric Piano 2, Harpsichord, Clavinet
    2, 2, 4, 4, // Celesta, Glockenspiel, Music Box, Vibraphone
    17, 17, 17, 16, // Marimba, Xylophone, Tubular Bells, Dulcimer
    19, 16, 17, 17, // Drawbar Organ, Percussive Organ, Rock Organ, Church Organ
    3, 3, 3, 3, // Reed Organ, Accordion, Harmonica, Tango Accordion
    3, 3, 3, 3,
    // Nylon String Guitar, Steel String Guitar, Electric Jazz Guitar, Electric Clean Guitar
    4, 4, 5, 5,
    // Electric Muted Guitar, Overdriven Guitar, Distortion Guitar, Guitar Harmonics
    5, 5, 5, 5,
    // Acoustic Bass, Electric Bass (finger), Electric Bass (pick), Fretless Bass
    6, 6, 6, 6, // Slap Bass 1, Slap Bass 2, Synth Bass 1, Synth Bass 2
    6, 6, 6, 6, // Violin, Viola, Cello, Contrabass
    8, 8, 8, 8, // Tremolo Strings, Pizzicato Strings, Orchestral Strings, Timpani
    8, 7, 8, 19, // String Ensemble 1, String Ensemble 2, SynthStrings 1, SynthStrings 2
    8, 8, 8, 8, // Choir Aahs, Voice Oohs, Synth Voice, Orchestra Hit
    15, 15, 15, 19, // Trumpet, Trombone, Tuba, Muted Trumpet
    9, 9, 9, 9, // French Horn, Brass Section, SynthBrass 1, SynthBrass 2
    9, 9, 9, 9, // Soprano Sax, Alto Sax, Tenor Sax, Baritone Sax
    11, 11, 11, 11, // Oboe, English Horn, Bassoon, Clarinet
    14, 14, 14, 10, // Piccolo, Flute, Recorder, Pan Flute
    12, 12, 13, 13, // Blown Bottle, Shakuhachi, Whistle, Ocarina
    13, 13, 12, 12,
    // Lead 1 (square), Lead 2 (sawtooth), Lead 3 (calliope), Lead 4 (chiff)
    20, 20, 20, 20,
    // Lead 5 (charang), Lead 6 (voice), Lead 7 (fifths), Lead 8 (bass+lead)
    20, 20, 20, 20, // Pad 1 (new age), Pad 2 (warm), Pad 3 (polysynth), Pad 4 (choir)
    21, 21, 21, 21, // Pad 5 (bowed), Pad 6 (metallic), Pad 7 (halo), Pad 8 (sweep)
    21, 21, 21, 21, // FX 1 (rain), FX 2 (soundtrack), FX 3 (crystal), FX 4 (atmosphere)
    21, 21, 21, 21, // FX 5 (brightness), FX 6 (goblins), FX 7 (echoes), FX 8 (sci-fi)
    21, 21, 21, 21, // Sitar, Banjo, Shamisen, Koto
    4, 4, 4, 4, // Kalimba, Bagpipe, Fiddle, Shanai
    17, 14, 8, 10, // Tinkle Bell, Agogo, Steel Drums, Woodblock
    17, 17, 18, 19, // Taiko Drum, Melodic Tom, Synth Drum, Reverse Cymbal
    1, 1, 1, 1, // Guitar Fret Noise, Breath Noise, Seashore, Bird Tweet
    21, 21, 21, 21, // Telephone Ring, Helicopter, Applause, Gunshot
    21, 21, 21, 21,
];

/// MIDI 鼓号 35..=81 逐条对应的 0 基 Scratch 鼓下标。
///
/// master 条目里的 pitch / decay 字段官方未使用，不保留；越界（含 NaN）的
/// 回退下标见 [`midi_drum_index`]。
pub const MIDI_DRUMS: [u8; 47] = [
    1, 1, 2, 0, 7, 0, 1, 5, 1, 5, 1, 4, 1, 1, 3, 1, 4, 3, 4, 6, 3, 10, 3, 16, 4, 12, 12, 13, 13,
    13, 12, 12, 10, 10, 14, 14, 17, 17, 15, 15, 8, 9, 9, 17, 17, 11, 11,
];

/// `midiPlayDrumForBeats` 的鼓号换算：MIDI 鼓号（1 基，35..=81 之外非法）
/// → 0 基鼓下标。
///
/// 越界或不可解析（NaN 按 `Cast.toNumber` 归 0）时回退下标 2（敲鼓边，
/// Scratch 2.0 的缺省鼓）。
///
/// @param value - 积木的 DRUM 原值（已转 `f64`）。
/// @returns 0 基鼓下标。
pub fn midi_drum_index(value: f64) -> usize {
    let rounded = js_round(if value.is_nan() { 0.0 } else { value });
    let slot = rounded - 35.0;
    if slot >= 0.0 && slot < MIDI_DRUMS.len() as f64 {
        MIDI_DRUMS[slot as usize] as usize
    } else {
        2
    }
}

/// `midiSetInstrument` 的乐器号换算：MIDI 乐器号（1 基）→ 0 基乐器下标。
///
/// 与 master 的 `(MIDI_INSTRUMENTS[i] || 0) - 1` 再 `wrapClamp(0, 20)` 一致：
/// 越界（含 0 号、129 号与 NaN 归 0 后的负下标）先落到 -1，再环绕到 20
/// （合成柔音）。
///
/// @param value - 积木的 INSTRUMENT 原值（已转 `f64`）。
/// @returns 0 基乐器下标。
pub fn midi_instrument_index(value: f64) -> usize {
    let rounded = js_round(if value.is_nan() { 0.0 } else { value });
    let slot = rounded - 1.0;
    let mapped = if slot >= 0.0 && slot < MIDI_INSTRUMENTS.len() as f64 {
        MIDI_INSTRUMENTS[slot as usize] as f64
    } else {
        // JS 取不到下标时 `|| 0`，再减一得 -1。
        0.0
    };
    wrap_clamp(mapped - 1.0, 0.0, 20.0) as usize
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn midi_drum_samples_and_fallback() {
        // 35 号底鼓（master 首条 [1, -4]）、36 号同底鼓。
        assert_eq!(midi_drum_index(35.0), 1);
        assert_eq!(midi_drum_index(36.0), 1);
        // 37 号 → [2, 0]。
        assert_eq!(midi_drum_index(37.0), 2);
        // 60 号 → 第 26 条 [12, 2]。
        assert_eq!(midi_drum_index(60.0), 12);
        // 81 号 → 末条 [11, -6, 3]。
        assert_eq!(midi_drum_index(81.0), 11);
        // 非法回退：34 / 82 / 负数 / NaN 都落到 0 基下标 2（敲鼓边）。
        assert_eq!(midi_drum_index(34.0), 2);
        assert_eq!(midi_drum_index(82.0), 2);
        assert_eq!(midi_drum_index(-5.0), 2);
        assert_eq!(midi_drum_index(f64::NAN), 2);
    }

    #[test]
    fn midi_instrument_samples_and_fallback() {
        // MIDI 1（原声钢琴）→ Scratch 1 → 0 基 0。
        assert_eq!(midi_instrument_index(1.0), 0);
        // MIDI 4（Honky-Tonk）→ 表内同为 1 → 0。
        assert_eq!(midi_instrument_index(4.0), 0);
        // MIDI 8（Clavinet）→ 表内 4（吉他）→ 3。
        assert_eq!(midi_instrument_index(8.0), 3);
        // MIDI 24（Drawbar Organ）→ 表内 3（风琴）→ 2。
        assert_eq!(midi_instrument_index(24.0), 2);
        // MIDI 128（Gunshot）→ 表内 21 → 20。
        assert_eq!(midi_instrument_index(128.0), 20);
        // 非法回退：0 号 / 129 号 / NaN 都环绕到 20（合成柔音）。
        assert_eq!(midi_instrument_index(0.0), 20);
        assert_eq!(midi_instrument_index(129.0), 20);
        assert_eq!(midi_instrument_index(f64::NAN), 20);
    }

    #[test]
    fn midi_drum_index_matches_round_then_lookup() {
        // 35.4 round 后仍落到 35 号。
        assert_eq!(midi_drum_index(35.4), 1);
        // 35.6 round 到 36 号。
        assert_eq!(midi_drum_index(35.6), 1);
    }
}

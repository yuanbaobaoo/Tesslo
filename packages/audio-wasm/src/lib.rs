//! 音频 wasm 出口：AudioWorklet 混音 + 声音编辑器的效果与 WAV 编码。

#![deny(missing_docs)]

use std::cell::RefCell;

use tesslo_audio_engine::{AudioBuffer, Mixer, SoundEffect, apply_effect, encode_wav};

thread_local! {
    /// 当前混音器。
    static MIXER: RefCell<Option<Mixer>> = const { RefCell::new(None) };
    /// 最近一次混音输出（交错立体声）。
    static OUTPUT: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
    /// 最近一次效果输出（交错采样）。
    static EFFECT: RefCell<Option<AudioBuffer>> = const { RefCell::new(None) };
    /// 最近一次 WAV 编码结果。
    static WAV: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// 新建混音器。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_audio_new(sample_rate: u32) {
    MIXER.with(|slot| *slot.borrow_mut() = Some(Mixer::new(sample_rate)));
}

/// 分配宿主写入样本的缓冲。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_audio_alloc(length: usize) -> *mut f32 {
    let mut buffer = vec![0.0f32; length];
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// 释放缓冲。
///
/// # Safety
///
/// `pointer` 必须是本模块 `tesslo_audio_alloc` 返回且未释放的地址。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_audio_free(pointer: *mut f32, length: usize) {
    if !pointer.is_null() {
        // SAFETY: 调用方保证指针来自本模块分配、长度一致。
        drop(unsafe { Vec::from_raw_parts(pointer, length, length) });
    }
}

/// 播放一段交错 f32 采样，返回声部 ID。
///
/// # Safety
///
/// `samples` 必须指向 `frames * channels` 个 f32。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_audio_play(
    sample_rate: u32,
    channels: u32,
    frames: u32,
    samples: *const f32,
    volume: f32,
    rate: f32,
    pan: f32,
    looped: u32,
) -> i32 {
    if samples.is_null() || channels == 0 || channels > 2 || frames == 0 {
        return -1;
    }
    // SAFETY: 调用方保证样本区有效。
    let data = unsafe { std::slice::from_raw_parts(samples, frames as usize * channels as usize) };
    MIXER.with(|slot| {
        let mut mixer = slot.borrow_mut();
        let Some(mixer) = mixer.as_mut() else {
            return -1;
        };
        let id = mixer.play_with(
            AudioBuffer {
                sample_rate: sample_rate.max(1),
                channels: channels as u16,
                samples: data.to_vec(),
            },
            volume,
            looped != 0,
            rate,
            pan,
        );
        id as i32
    })
}

/// 停止一个声部。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_audio_stop(id: i32) {
    MIXER.with(|slot| {
        if let Some(mixer) = slot.borrow_mut().as_mut() {
            mixer.stop(id as u64);
        }
    });
}

/// 停止全部。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_audio_stop_all() {
    MIXER.with(|slot| {
        if let Some(mixer) = slot.borrow_mut().as_mut() {
            mixer.stop_all();
        }
    });
}

/// 活跃声部数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_audio_active() -> u32 {
    MIXER.with(|slot| {
        slot.borrow()
            .as_ref()
            .map_or(0, |mixer| mixer.active() as u32)
    })
}

/// 混合 `frames` 帧立体声，返回交错采样地址（下次混音前有效）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_audio_mix(frames: u32) -> *const f32 {
    let output = MIXER.with(|slot| {
        slot.borrow_mut()
            .as_mut()
            .map_or_else(Vec::new, |mixer| mixer.mix(frames as usize))
    });
    OUTPUT.with(|slot| {
        let mut buffer = slot.borrow_mut();
        *buffer = output;
        buffer.as_ptr()
    })
}

/// 声音效果种类编号（与 TS 侧 `SoundEffectKind` 一致）。
const SOUND_EFFECT_KINDS: [SoundEffect; 8] = [
    SoundEffect::Reverse,
    SoundEffect::FadeIn,
    SoundEffect::FadeOut,
    SoundEffect::Louder,
    SoundEffect::Softer,
    SoundEffect::Faster,
    SoundEffect::Slower,
    SoundEffect::Robot,
];

/// 对交错采样应用声音效果。
///
/// @param kind - 效果编号（0 反向 1 淡入 2 淡出 3 响 4 轻 5 快 6 慢 7 机器人）。
/// @param sample_rate - 采样率。
/// @param channels - 声道数（1 或 2）。
/// @param frames - 帧数。
/// @param samples - 交错 f32 采样地址。
/// @param trim_start - 选区起点比例（0..1）。
/// @param trim_end - 选区终点比例（0..1）。
/// @returns 0 成功，-1 参数不合法。
///
/// # Safety
///
/// `samples` 必须指向 `frames * channels` 个 f32。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_sound_effect(
    kind: u32,
    sample_rate: u32,
    channels: u32,
    frames: u32,
    samples: *const f32,
    trim_start: f32,
    trim_end: f32,
) -> i32 {
    let effect = SOUND_EFFECT_KINDS.get(kind as usize).copied();
    let Some(effect) = effect else {
        return -1;
    };
    if samples.is_null() || channels == 0 || channels > 2 || frames < 2 {
        return -1;
    }
    // SAFETY: 调用方保证样本区有效。
    let data = unsafe { std::slice::from_raw_parts(samples, frames as usize * channels as usize) };
    let output = apply_effect(
        &AudioBuffer {
            sample_rate: sample_rate.max(1),
            channels: channels as u16,
            samples: data.to_vec(),
        },
        effect,
        f64::from(trim_start),
        f64::from(trim_end),
    );
    EFFECT.with(|slot| *slot.borrow_mut() = Some(output));
    0
}

/// 最近一次效果输出的帧数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_sound_effect_frames() -> u32 {
    EFFECT.with(|slot| {
        slot.borrow().as_ref().map_or(0, |buffer| {
            (buffer.samples.len() / usize::from(buffer.channels.max(1))) as u32
        })
    })
}

/// 最近一次效果输出的交错采样地址（下次效果调用前有效）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_sound_effect_samples() -> *const f32 {
    EFFECT.with(|slot| {
        slot.borrow()
            .as_ref()
            .map_or(std::ptr::null(), |buffer| buffer.samples.as_ptr())
    })
}

/// 编码交错采样为 WAV（16-bit PCM）。
///
/// @param sample_rate - 采样率。
/// @param channels - 声道数（1 或 2）。
/// @param frames - 帧数。
/// @param samples - 交错 f32 采样地址。
/// @returns WAV 字节长度；参数不合法返回 -1。
///
/// # Safety
///
/// `samples` 必须指向 `frames * channels` 个 f32。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_sound_encode_wav(
    sample_rate: u32,
    channels: u32,
    frames: u32,
    samples: *const f32,
) -> i32 {
    if samples.is_null() || channels == 0 || channels > 2 {
        return -1;
    }
    // SAFETY: 调用方保证样本区有效。
    let data = unsafe { std::slice::from_raw_parts(samples, frames as usize * channels as usize) };
    let bytes = encode_wav(&AudioBuffer {
        sample_rate: sample_rate.max(1),
        channels: channels as u16,
        samples: data.to_vec(),
    });
    let length = i32::try_from(bytes.len()).unwrap_or(-1);
    WAV.with(|slot| *slot.borrow_mut() = bytes);
    length
}

/// 最近一次 WAV 编码结果的地址（下次编码前有效）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_sound_wav_bytes() -> *const u8 {
    WAV.with(|slot| slot.borrow().as_ptr())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mixes_via_abi() {
        tesslo_audio_new(48_000);
        let samples = [0.5f32; 4];
        // SAFETY: 样本区在调用期间有效。
        let id = unsafe { tesslo_audio_play(48_000, 1, 4, samples.as_ptr(), 1.0, 1.0, 0.0, 0) };
        assert!(id > 0);
        let pointer = tesslo_audio_mix(2);
        assert!(!pointer.is_null());
        // SAFETY: 输出仍在 thread_local 中。
        let output = unsafe { std::slice::from_raw_parts(pointer, 4) };
        assert!((output[0] - 0.5).abs() < 1e-4);
        tesslo_audio_stop_all();
        assert_eq!(tesslo_audio_active(), 0);
    }

    #[test]
    fn reverses_and_encodes_via_abi() {
        let samples = [0.25f32, -0.5, 0.75];
        // SAFETY: 样本区在调用期间有效。
        let code = unsafe { tesslo_sound_effect(0, 48_000, 1, 3, samples.as_ptr(), 0.0, 1.0) };
        assert_eq!(code, 0);
        assert_eq!(tesslo_sound_effect_frames(), 3);
        let pointer = tesslo_sound_effect_samples();
        // SAFETY: 输出仍在 thread_local 中。
        let output = unsafe { std::slice::from_raw_parts(pointer, 3) };
        assert_eq!(output, &[0.75, -0.5, 0.25]);
        // SAFETY: 样本区在调用期间有效。
        let length =
            unsafe { tesslo_sound_encode_wav(48_000, 1, 3, tesslo_sound_effect_samples()) };
        assert_eq!(length, 44 + 3 * 2, "单声道 3 样本 16-bit WAV 应为 50 字节");
        let bytes = tesslo_sound_wav_bytes();
        // SAFETY: WAV 字节仍在 thread_local 中。
        let wav = unsafe { std::slice::from_raw_parts(bytes, length as usize) };
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[36..40], b"data");
        // SAFETY: 样本区在调用期间有效；未知效果编号应拒绝。
        let rejected = unsafe { tesslo_sound_effect(9, 48_000, 1, 3, samples.as_ptr(), 0.0, 1.0) };
        assert_eq!(rejected, -1);
    }
}

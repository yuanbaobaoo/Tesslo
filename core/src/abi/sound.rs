//! 声音编辑：破坏性效果与 WAV 编码的 C ABI 出口。

use super::*;

// ---------------------------------------------------------------------------
// 声音编辑：破坏性效果与 WAV 编码。
//
// 原 `packages/audio-wasm` 的职责。混音器已随 AudioWorklet 一并移除（播放交给
// 宿主 Web Audio 节点），这里只保留主线程声音编辑器需要的纯函数出口。
// ---------------------------------------------------------------------------

thread_local! {
    /// 最近一次效果输出；指针在下次效果调用前有效。
    static EDITED_AUDIO: RefCell<Option<crate::engine::audio::AudioBuffer>> =
        const { RefCell::new(None) };
    /// 最近一次 WAV 编码结果。
    static ENCODED_WAV: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// 声音效果种类编号（与 TS 侧 `SoundEffectKind` 一致）。
const SOUND_EFFECT_KINDS: [crate::engine::audio::SoundEffect; 9] = [
    crate::engine::audio::SoundEffect::Reverse,
    crate::engine::audio::SoundEffect::FadeIn,
    crate::engine::audio::SoundEffect::FadeOut,
    crate::engine::audio::SoundEffect::Louder,
    crate::engine::audio::SoundEffect::Softer,
    crate::engine::audio::SoundEffect::Faster,
    crate::engine::audio::SoundEffect::Slower,
    crate::engine::audio::SoundEffect::Robot,
    crate::engine::audio::SoundEffect::Mute,
];

/// 对交错采样应用声音效果。
///
/// @param kind - 效果编号（0 反向 1 淡入 2 淡出 3 响 4 轻 5 快 6 慢 7 机器人
///   8 静音）。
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
    let output = crate::engine::audio::apply_effect(
        &crate::engine::audio::AudioBuffer {
            sample_rate: sample_rate.max(1),
            channels: channels as u16,
            samples: data.to_vec(),
        },
        effect,
        f64::from(trim_start),
        f64::from(trim_end),
    );
    EDITED_AUDIO.with(|slot| *slot.borrow_mut() = Some(output));
    0
}

/// 最近一次效果输出的帧数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_sound_effect_frames() -> u32 {
    EDITED_AUDIO.with(|slot| {
        slot.borrow().as_ref().map_or(0, |buffer| {
            (buffer.samples.len() / usize::from(buffer.channels.max(1))) as u32
        })
    })
}

/// 最近一次效果输出的交错采样地址（下次效果调用前有效）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_sound_effect_samples() -> *const f32 {
    EDITED_AUDIO.with(|slot| {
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
    let bytes = crate::engine::audio::encode_wav(&crate::engine::audio::AudioBuffer {
        sample_rate: sample_rate.max(1),
        channels: channels as u16,
        samples: data.to_vec(),
    });
    let length = i32::try_from(bytes.len()).unwrap_or(-1);
    ENCODED_WAV.with(|slot| *slot.borrow_mut() = bytes);
    length
}

/// 最近一次 WAV 编码结果的地址（下次编码前有效）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_sound_wav_bytes() -> *const u8 {
    ENCODED_WAV.with(|slot| slot.borrow().as_ptr())
}

#[cfg(test)]
mod sound_edit_tests {
    use super::*;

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

    #[test]
    fn mute_kind_zeroes_samples_via_abi() {
        let samples = [0.5f32; 8];
        // SAFETY: 样本区在调用期间有效。
        let code = unsafe { tesslo_sound_effect(8, 48_000, 1, 8, samples.as_ptr(), 0.0, 1.0) };
        assert_eq!(code, 0);
        let pointer = tesslo_sound_effect_samples();
        // SAFETY: 输出仍在 thread_local 中。
        let output = unsafe { std::slice::from_raw_parts(pointer, 8) };
        assert!(
            output.iter().all(|sample| sample.abs() < 1e-6),
            "整段静音应把采样置零"
        );
    }
}

#[cfg(test)]
mod audio_tests {
    // 解码出口在 audio 模块，效果/编码出口在本模块；测试跨模块验证往返。
    use crate::abi::audio::{
        tesslo_wav_channels, tesslo_wav_decode, tesslo_wav_frames, tesslo_wav_sample_rate,
        tesslo_wav_samples,
    };

    fn wav16(samples: &[i16], sample_rate: u32) -> Vec<u8> {
        let data_len = (samples.len() * 2) as u32;
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&sample_rate.to_le_bytes());
        bytes.extend_from_slice(&(sample_rate * 2).to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        for sample in samples {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        bytes
    }

    #[test]
    fn wasm_abi_decodes_wav() {
        let bytes = wav16(&[0, 16384], 44_100);
        // SAFETY: 字节切片在本次调用期间有效。
        let code = unsafe { tesslo_wav_decode(bytes.as_ptr(), bytes.len()) };
        assert_eq!(code, 0);
        assert_eq!(tesslo_wav_sample_rate(), 44_100);
        assert_eq!(tesslo_wav_channels(), 1);
        assert_eq!(tesslo_wav_frames(), 2);
        let pointer = tesslo_wav_samples();
        assert!(!pointer.is_null());
        // SAFETY: 解码结果仍在 thread_local 中，指针有效。
        let samples = unsafe { std::slice::from_raw_parts(pointer, 2) };
        assert!((samples[1] - 0.5).abs() < 1e-4);
    }
}

//! 音频混音 wasm 出口：给 AudioWorklet 用的最小 C ABI。

#![deny(missing_docs)]

use std::cell::RefCell;

use tesslo_audio_engine::{AudioBuffer, Mixer};

thread_local! {
    /// 当前混音器。
    static MIXER: RefCell<Option<Mixer>> = const { RefCell::new(None) };
    /// 最近一次混音输出（交错立体声）。
    static OUTPUT: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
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
}

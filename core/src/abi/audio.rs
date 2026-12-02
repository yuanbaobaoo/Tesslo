//! 音频：WAV 解码出口的 C ABI 出口。

// ---------------------------------------------------------------------------
// 音频：WAV 解码出口（S4 起步，输出给页面构造 AudioBuffer）。
// ---------------------------------------------------------------------------

thread_local! {
    /// 最近一次解码结果；指针在下次解码前有效。
    static DECODED_AUDIO: std::cell::RefCell<Option<crate::engine::audio::AudioBuffer>> =
        const { std::cell::RefCell::new(None) };
}

/// 解码 WAV 字节。
///
/// @param pointer - 字节地址。
/// @param length - 字节长度。
/// @returns 0 成功，-1 失败。
///
/// # Safety
///
/// `pointer` 必须指向至少 `length` 字节的有效 wasm 线性内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_wav_decode(pointer: *const u8, length: usize) -> i32 {
    if pointer.is_null() {
        return -1;
    }
    // SAFETY: 调用方保证 [pointer, pointer+length) 在 wasm 线性内存内。
    let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
    match crate::engine::audio::decode_wav(bytes) {
        Ok(buffer) => {
            DECODED_AUDIO.with(|slot| *slot.borrow_mut() = Some(buffer));
            0
        }
        Err(_) => -1,
    }
}

/// 解码结果的采样率。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_wav_sample_rate() -> u32 {
    DECODED_AUDIO.with(|slot| {
        slot.borrow()
            .as_ref()
            .map_or(0, |buffer| buffer.sample_rate)
    })
}

/// 解码结果的声道数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_wav_channels() -> u32 {
    DECODED_AUDIO.with(|slot| {
        slot.borrow()
            .as_ref()
            .map_or(0, |buffer| buffer.channels as u32)
    })
}

/// 解码结果的帧数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_wav_frames() -> u32 {
    DECODED_AUDIO.with(|slot| {
        slot.borrow().as_ref().map_or(0, |buffer| {
            (buffer.samples.len() / buffer.channels as usize) as u32
        })
    })
}

/// 解码结果的交错 f32 采样地址。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_wav_samples() -> *const f32 {
    DECODED_AUDIO.with(|slot| {
        slot.borrow()
            .as_ref()
            .map_or(std::ptr::null(), |buffer| buffer.samples.as_ptr())
    })
}

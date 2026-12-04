//! 每拍推进、目标补丁与帧读取。

use super::*;

/// 推进一拍。
///
/// @param now_ms - 当前时刻（毫秒），由宿主时钟给出。
/// @returns 0 成功；非 0 表示尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_tick(now_ms: f64) -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                runtime.set_now(now_ms);
                runtime.tick();
                0
            }
            None => {
                drop(state);
                set_error("尚未加载项目".to_string());
                3
            }
        }
    })
}

/// 登记造型尺寸（宿主解码图片后回填，供边缘反弹/包围盒使用）。
///
/// @param ptr - `md5ext` 文本起始。
/// @param len - 字节数。
/// @param width - 物理像素宽。
/// @param height - 物理像素高。
/// @returns 0 成功；3 表示尚未加载项目；5 表示编码非法。
///
/// # Safety
/// `ptr` 必须指向至少 `len` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_set_costume_size(
    ptr: *const u8,
    len: usize,
    width: f64,
    height: f64,
) -> i32 {
    let text = match read_text(ptr, len) {
        Ok(text) => text,
        Err(code) => return code,
    };
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                runtime.set_costume_size(&text, width, height);
                0
            }
            None => 3,
        }
    })
}

/// 原地更新角色位置（不重启线程）。
///
/// # Safety
///
/// `pointer` 必须指向至少 `length` 字节的有效 wasm 线性内存。
/// @returns 0 成功；3 未加载；4 未找到目标。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_patch_position(
    pointer: *const u8,
    length: usize,
    x: f64,
    y: f64,
) -> i32 {
    if pointer.is_null() {
        return 4;
    }
    // SAFETY: 调用方保证 [pointer, pointer+length) 在 wasm 线性内存内。
    let id = unsafe { std::str::from_utf8(std::slice::from_raw_parts(pointer, length)) };
    let Ok(id) = id else {
        return 4;
    };
    STATE.with(|state| match state.borrow_mut().runtime.as_mut() {
        Some(runtime) => {
            if runtime.set_target_position(id, x, y) {
                0
            } else {
                4
            }
        }
        None => 3,
    })
}

/// 原地更新角色属性（不重启线程）。
///
/// # Safety
///
/// 两段指针都必须指向有效 wasm 线性内存。
/// @returns 0 成功；3 未加载；4 未找到/字段不支持。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_patch_target(
    pointer: *const u8,
    length: usize,
    field_pointer: *const u8,
    field_length: usize,
    value: f64,
) -> i32 {
    if pointer.is_null() || field_pointer.is_null() {
        return 4;
    }
    // SAFETY: 调用方保证两段区间均在 wasm 线性内存内。
    let id = std::str::from_utf8(unsafe { std::slice::from_raw_parts(pointer, length) });
    // SAFETY: 同上。
    let field =
        std::str::from_utf8(unsafe { std::slice::from_raw_parts(field_pointer, field_length) });
    let (Ok(id), Ok(field)) = (id, field) else {
        return 4;
    };
    STATE.with(|state| match state.borrow_mut().runtime.as_mut() {
        Some(runtime) => {
            if runtime.set_target_property(id, field, value) {
                0
            } else {
                4
            }
        }
        None => 3,
    })
}

/// 设置变量值。
///
/// # Safety
///
/// 指针必须指向有效 wasm 线性内存。
/// @returns 0 成功；3 未加载；4 未找到。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_set_variable(pointer: *const u8, length: usize, value: f64) -> i32 {
    if pointer.is_null() {
        return 4;
    }
    // SAFETY: 调用方保证区间在 wasm 线性内存内。
    let id = std::str::from_utf8(unsafe { std::slice::from_raw_parts(pointer, length) });
    let Ok(id) = id else {
        return 4;
    };
    STATE.with(|state| match state.borrow_mut().runtime.as_mut() {
        Some(runtime) => {
            if runtime.set_variable_value(id, value) {
                0
            } else {
                4
            }
        }
        None => 3,
    })
}

/// 原地更新角色旋转方式。
///
/// # Safety
///
/// 四段指针都必须指向有效 wasm 线性内存。
/// @returns 0 成功；3 未加载；4 未找到/取值非法。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_patch_rotation_style(
    pointer: *const u8,
    length: usize,
    style_pointer: *const u8,
    style_length: usize,
) -> i32 {
    if pointer.is_null() || style_pointer.is_null() {
        return 4;
    }
    // SAFETY: 调用方保证区间均在 wasm 线性内存内。
    let id = std::str::from_utf8(unsafe { std::slice::from_raw_parts(pointer, length) });
    // SAFETY: 同上。
    let style =
        std::str::from_utf8(unsafe { std::slice::from_raw_parts(style_pointer, style_length) });
    let (Ok(id), Ok(style)) = (id, style) else {
        return 4;
    };
    STATE.with(|state| match state.borrow_mut().runtime.as_mut() {
        Some(runtime) => {
            if runtime.set_target_rotation_style(id, style) {
                0
            } else {
                4
            }
        }
        None => 3,
    })
}

/// 读取当前等待回答的问题；返回字节数，0 表示没有。
///
/// @returns 问题 UTF-8 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_ask_question() -> usize {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        let question = state
            .runtime
            .as_ref()
            .and_then(Runtime::ask_question)
            .unwrap_or_default();
        state.ask = question.into_bytes();
        state.ask.len()
    })
}

/// 当前问题字节地址。
///
/// @returns wasm 线性内存地址。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_ask_question_ptr() -> *const u8 {
    STATE.with(|state| state.borrow().ask.as_ptr())
}

/// 当前问题字节数。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_ask_question_len() -> usize {
    STATE.with(|state| state.borrow().ask.len())
}

/// 注入鼠标状态（舞台坐标）。
///
/// @param x - 舞台 X。
/// @param y - 舞台 Y。
/// @param down - 非 0 表示按下。
/// @returns 0 成功；3 表示尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_mouse(x: f64, y: f64, down: u32) -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                runtime.flags.mouse_x = x;
                runtime.flags.mouse_y = y;
                runtime.flags.mouse_down = down != 0;
                0
            }
            None => 3,
        }
    })
}

/// 注入麦克风响度（0–100）。
///
/// @param value - 响度读数；-1 表示未接线。
/// @returns 0 成功；3 表示尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_set_loudness(value: f64) -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                runtime.flags.loudness = value;
                0
            }
            None => 3,
        }
    })
}

/// 注入本地时区偏移（分钟，东八区为 480）。
///
/// @param minutes - 相对 UTC 的分钟数。
/// @returns 0 成功；3 表示尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_set_timezone(minutes: i32) -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                runtime.flags.timezone_offset_min = minutes;
                0
            }
            None => 3,
        }
    })
}

/// 取当前帧的 JSON 指针。
///
/// @returns 指针；无数据为空指针。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_frame_ptr() -> *const u8 {
    STATE.with(|state| {
        let state = state.borrow();
        if state.frame.is_empty() {
            std::ptr::null()
        } else {
            state.frame.as_ptr()
        }
    })
}

/// 取当前帧的字节数。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_frame_len() -> usize {
    STATE.with(|state| state.borrow().frame.len())
}

/// 已执行的原语步数（`f64` 返回，避免 wasm i64 → BigInt 的转换开销）。
///
/// @returns 步数；未加载时为 0。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_steps() -> f64 {
    STATE.with(|state| match state.borrow().runtime.as_ref() {
        Some(runtime) => runtime.steps_executed() as f64,
        None => 0.0,
    })
}

/// 仍在运行的线程数（监视器判断"运行中"用，不推进任何状态）。
///
/// @returns 线程数；未加载项目时为 -1。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_running_threads() -> i32 {
    STATE.with(|state| match state.borrow().runtime.as_ref() {
        Some(runtime) => runtime.threads.iter().filter(|thread| !thread.done).count() as i32,
        None => -1,
    })
}

/// 取错误文本指针。
///
/// @returns 指针；无错误为空指针。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_error_ptr() -> *const u8 {
    STATE.with(|state| {
        let state = state.borrow();
        if state.error.is_empty() {
            std::ptr::null()
        } else {
            state.error.as_ptr()
        }
    })
}

/// 取错误文本字节数。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_error_len() -> usize {
    STATE.with(|state| state.borrow().error.len())
}

/// 把运行时状态序列化成 JSON 帧（R0 的临时形态）。
///
/// 帧编码会消费待发状态（清列表脏标记、翻全量标记），因此要可变借用。
///
/// @returns 0 成功；非 0 表示尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_capture_frame() -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        let Some(runtime) = state.runtime.as_mut() else {
            drop(state);
            set_error("尚未加载项目".to_string());
            return 3;
        };
        state.frame = encode_frame(runtime);
        0
    })
}

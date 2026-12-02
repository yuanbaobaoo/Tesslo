//! 运行控制：绿旗、点击、按键、停止、turbo。

use super::*;

/// 点绿旗（重新建立线程）。
///
/// @returns 0 成功；非 0 表示尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_green_flag() -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                runtime.green_flag();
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

/// 回答「询问并等待」：唤醒等待中的线程（下一拍继续）。
///
/// # Safety
///
/// `ptr` 必须指向 wasm 线性内存中至少 `len` 字节的有效 UTF-8 数据。
///
/// @param ptr - UTF-8 字节指针。
/// @param len - 字节长度。
/// @returns 0 成功；非 0 表示未加载项目或编码错误。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_answer(ptr: *const u8, len: usize) -> i32 {
    // SAFETY: 调用方保证 ptr/len 指向 wasm 线性内存里的一段有效 UTF-8 字节。
    let text = unsafe { std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) };
    let Ok(text) = text else {
        set_error("回答不是合法 UTF-8".to_string());
        return 5;
    };
    let text = text.to_string();
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                runtime.set_answer(text);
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

/// 注入一次点击：在指定目标上启动"当角色/舞台被点击"脚本。
///
/// # Safety
///
/// `ptr` 必须指向 wasm 线性内存中至少 `len` 字节的有效 UTF-8 数据。
///
/// @param ptr - 目标 ID 的 UTF-8 字节指针。
/// @param len - 字节长度。
/// @returns 0 成功；3 未加载项目；5 编码错误；6 目标不存在。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_click(ptr: *const u8, len: usize) -> i32 {
    // SAFETY: 调用方保证 ptr/len 指向 wasm 线性内存里的一段有效 UTF-8 字节。
    let text = unsafe { std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) };
    let Ok(target_id) = text else {
        set_error("目标 ID 不是合法 UTF-8".to_string());
        return 5;
    };
    let target_id = target_id.to_string();
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                if runtime.target(&target_id).is_none() {
                    set_error(format!("目标不存在：{target_id}"));
                    return 6;
                }
                runtime.click(&target_id);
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

/// 注入一次按键：启动匹配该键与 `any` 的帽子。
///
/// # Safety
///
/// `ptr` 必须指向 wasm 线性内存中至少 `len` 字节的有效 UTF-8 数据。
///
/// @param ptr - 键名的 UTF-8 字节指针。
/// @param len - 字节长度。
/// @returns 0 成功；3 未加载项目；5 编码错误。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_key(ptr: *const u8, len: usize) -> i32 {
    // SAFETY: 调用方保证 ptr/len 指向 wasm 线性内存里的一段有效 UTF-8 字节。
    let text = unsafe { std::str::from_utf8(std::slice::from_raw_parts(ptr, len)) };
    let Ok(key) = text else {
        set_error("键名不是合法 UTF-8".to_string());
        return 5;
    };
    let key = key.to_string();
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                runtime.key_press(&key);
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

/// 停止全部（清线程、销毁克隆体）。
///
/// @returns 0 成功；非 0 表示尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_stop_all() -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                runtime.stop_all();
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

/// 开关 turbo 模式。
///
/// @param on - 非 0 表示开启。
/// @returns 0 成功；非 0 表示尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_set_turbo(on: u32) -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        match state.runtime.as_mut() {
            Some(runtime) => {
                runtime.set_turbo(on != 0);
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

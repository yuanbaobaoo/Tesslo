//! 渲染显示列表与命中测试导出。

use super::*;

/// 生成当前帧的显示列表。
///
/// @returns 0 成功；3 表示尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_render_build() -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        let Some(runtime) = state.runtime.as_ref() else {
            return 3;
        };
        let ops = Renderer::build(runtime, &state.skins);
        let mut buffer: Vec<u8> = Vec::with_capacity(32 + ops.len() * 80);
        push_u32(&mut buffer, ops.len() as u32);
        for op in &ops {
            encode_op(&mut buffer, op);
        }
        state.render = buffer;
        0
    })
}

/// 显示列表指针。
///
/// @returns 指针。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_render_ptr() -> *const u8 {
    STATE.with(|state| {
        let buffer = &state.borrow().render;
        if buffer.is_empty() {
            std::ptr::null()
        } else {
            buffer.as_ptr()
        }
    })
}

/// 显示列表字节数。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_render_len() -> usize {
    STATE.with(|state| state.borrow().render.len())
}

/// 命中测试：命中时把目标 ID 写入内部缓冲。
///
/// @param x - 舞台坐标 X。
/// @param y - 舞台坐标 Y。
/// @returns 0 命中；1 未命中；3 尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_hit_test(x: f64, y: f64) -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        let Some(runtime) = state.runtime.as_ref() else {
            return 3;
        };
        match Renderer::hit_test(runtime, &state.skins, x, y) {
            Some(target_id) => {
                state.hit = target_id.into_bytes();
                0
            }
            None => {
                state.hit.clear();
                1
            }
        }
    })
}

/// 命中目标 ID 指针。
///
/// @returns 指针。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_hit_ptr() -> *const u8 {
    STATE.with(|state| {
        let hit = &state.borrow().hit;
        if hit.is_empty() {
            std::ptr::null()
        } else {
            hit.as_ptr()
        }
    })
}

/// 命中目标 ID 长度。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_hit_len() -> usize {
    STATE.with(|state| state.borrow().hit.len())
}

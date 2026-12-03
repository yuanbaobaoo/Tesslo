//! 积木布局显示列表导出。

use super::*;

/// 排布一个目标的积木并写入内部缓冲。
///
/// @param ptr - 目标 `blocks` 对象 JSON 起始。
/// @param len - 字节数。
/// @param locale_ptr - 语言标识（`zh-cn` / `en`）起始；空指针/空串按
///   zh-cn 处理（向后兼容）。
/// @param locale_len - 语言标识字节数。
/// @returns 0 成功；1 文本非法；2 JSON 非法。
///
/// # Safety
/// `ptr` 必须指向至少 `len` 字节、`locale_ptr`（非空时）至少 `locale_len`
/// 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_blocks_layout(
    ptr: *const u8,
    len: usize,
    locale_ptr: *const u8,
    locale_len: usize,
) -> i32 {
    let text = match read_text(ptr, len) {
        Ok(text) => text,
        Err(code) => return code,
    };
    let locale = match unsafe { read_locale(locale_ptr, locale_len) } {
        Ok(locale) => locale,
        Err(code) => return code,
    };
    let value: serde_json::Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(error) => {
            set_error(format!("积木 JSON 解析失败：{error}"));
            return 2;
        }
    };
    let elements = match crate::engine::blocks::layout(&value, locale) {
        Ok(elements) => elements,
        Err(error) => {
            set_error(error.to_string());
            return 2;
        }
    };
    STATE.with(|state| {
        let mut buffer: Vec<u8> = Vec::with_capacity(32 + elements.len() * 64);
        push_u32(&mut buffer, elements.len() as u32);
        for element in &elements {
            encode_block_element(&mut buffer, element);
        }
        state.borrow_mut().blocks_layout = buffer;
    });
    0
}

/// 积木显示列表指针。
///
/// @returns 指针。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_blocks_ptr() -> *const u8 {
    STATE.with(|state| {
        let buffer = &state.borrow().blocks_layout;
        if buffer.is_empty() {
            std::ptr::null()
        } else {
            buffer.as_ptr()
        }
    })
}

/// 积木显示列表字节数。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_blocks_len() -> usize {
    STATE.with(|state| state.borrow().blocks_layout.len())
}

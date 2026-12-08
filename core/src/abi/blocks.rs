//! 积木布局显示列表导出。

use super::*;

/// 排布一个目标的积木并写入内部缓冲。
///
/// @param ptr - 目标 `blocks` 对象 JSON 起始。
/// @param len - 字节数。
/// @param locale_ptr - 语言标识（`zh-cn` / `en`）起始；空指针/空串按
///   zh-cn 处理（向后兼容）。
/// @param locale_len - 语言标识字节数。
/// @param metrics_ptr - 文本宽度表 JSON（`{"文本": 宽}`）起始；空指针或
///   零长度表示没有实测宽度，文本宽度退回按字形估算。
/// @param metrics_len - 宽度表字节数。
/// @returns 0 成功；1 文本非法；2 JSON 非法。
///
/// # Safety
/// `ptr` 必须指向至少 `len` 字节、`locale_ptr`（非空时）至少 `locale_len`
/// 字节的可读内存；`metrics_ptr`（非空时）必须指向至少 `metrics_len`
/// 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_blocks_layout(
    ptr: *const u8,
    len: usize,
    locale_ptr: *const u8,
    locale_len: usize,
    metrics_ptr: *const u8,
    metrics_len: usize,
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
    // 文本宽度表：前端用 canvas `measureText` 实测后传入（上游
    // `dom.getTextWidth()` 同口径）。解析失败按没有实测宽度处理，不让布局失败。
    let metrics: crate::engine::blocks::TextMetrics = if metrics_ptr.is_null() || metrics_len == 0 {
        crate::engine::blocks::TextMetrics::new()
    } else {
        match read_text(metrics_ptr, metrics_len) {
            Ok(text) => serde_json::from_str(&text).unwrap_or_default(),
            Err(_) => crate::engine::blocks::TextMetrics::new(),
        }
    };
    let elements = match crate::engine::blocks::layout_with_metrics(&value, locale, &metrics) {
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

/// 生成输入槽 check 登记表 JSON
/// `[{"opcode":"control_if","input":"CONDITION"}, …]`
/// （UTF-8 写入 `tesslo_blocks_input_checks_ptr/len`）。
///
/// 上游只有 10 个输入槽声明 `check: 'Boolean'`；前端用它在画空槽时决定
/// 六边形还是圆头（上游 master `renderer/constants.ts` 的 `shapeFor()`
/// 覆写：输入槽一律按 check 判定外形）。
///
/// @returns 0 成功。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_blocks_input_checks() -> i32 {
    let list: Vec<serde_json::Value> = crate::engine::blocks::BOOLEAN_INPUTS
        .iter()
        .map(|(opcode, input)| serde_json::json!({"opcode": opcode, "input": input}))
        .collect();
    STATE.with(|state| {
        state.borrow_mut().input_checks = serde_json::to_vec(&list).unwrap_or_default();
    });
    0
}

/// 输入槽 check 登记表地址。
///
/// @returns 指针；无输出为空指针。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_blocks_input_checks_ptr() -> *const u8 {
    STATE.with(|state| {
        let buffer = &state.borrow().input_checks;
        if buffer.is_empty() {
            std::ptr::null()
        } else {
            buffer.as_ptr()
        }
    })
}

/// 输入槽 check 登记表字节数。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_blocks_input_checks_len() -> usize {
    STATE.with(|state| state.borrow().input_checks.len())
}

/// 生成调色板影子块登记表 JSON
/// `[{"opcode":"motion_movesteps","input":"STEPS","shadow":"math_number","text":"10"}, …]`
/// （UTF-8 写入 `tesslo_blocks_toolbox_shadows_ptr/len`）。
///
/// 内容取自上游 master `scratch-gui/src/lib/make-toolbox-xml.js`：官方
/// 调色板给每个输入槽配的默认影子（影子块 opcode + 字段默认值）。前端用
/// 它给调色板预览补上影子块内容（如「＋」的两个 `math_number` 显示「0」）。
///
/// @returns 0 成功。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_blocks_toolbox_shadows() -> i32 {
    let list: Vec<serde_json::Value> = crate::engine::blocks::TOOLBOX_SHADOWS
        .iter()
        .map(|shadow| {
            serde_json::json!({
                "opcode": shadow.opcode,
                "input": shadow.input,
                "shadow": shadow.shadow,
                "text": shadow.text,
            })
        })
        .collect();
    STATE.with(|state| {
        state.borrow_mut().toolbox_shadows = serde_json::to_vec(&list).unwrap_or_default();
    });
    0
}

/// 调色板影子块登记表地址。
///
/// @returns 指针；无输出为空指针。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_blocks_toolbox_shadows_ptr() -> *const u8 {
    STATE.with(|state| {
        let buffer = &state.borrow().toolbox_shadows;
        if buffer.is_empty() {
            std::ptr::null()
        } else {
            buffer.as_ptr()
        }
    })
}

/// 调色板影子块登记表字节数。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_blocks_toolbox_shadows_len() -> usize {
    STATE.with(|state| state.borrow().toolbox_shadows.len())
}

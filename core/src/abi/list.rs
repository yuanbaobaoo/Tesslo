//! 列表运行期读写：监视器行内热改的 wasm 出口。
//!
//! 语义与 `data_*list` opcode 共用 `Runtime` 上的同一组方法（同一份列表
//! 存储），因此运行中改完，正在运行的线程下一拍就能读到新值。

use super::*;
use crate::engine::scheduler::runtime::ListEditError;

/// 返回码：尚未加载项目。
const LIST_UNLOADED: i32 = 3;
/// 返回码：没有该 ID 的列表。
const LIST_MISSING: i32 = 4;
/// 返回码：下标越界或不可解析。
const LIST_INVALID_INDEX: i32 = 5;
/// 长度出口：尚未加载项目（长度本身非负，负数专门表示失败）。
const LIST_LENGTH_UNLOADED: i32 = -1;
/// 长度出口：列表不存在。
const LIST_LENGTH_MISSING: i32 = -2;

/// 列表错误 → ABI 返回码。
///
/// @param error - 列表操作错误。
/// @returns 返回码。
fn list_code(error: ListEditError) -> i32 {
    match error {
        ListEditError::Missing => LIST_MISSING,
        ListEditError::InvalidIndex => LIST_INVALID_INDEX,
    }
}

/// 读一段非空 UTF-8 实参（ID）。
///
/// 空指针 / 空串 / 非 UTF-8 都视为非法，返回 `None`；调用方映射成"找不到"。
///
/// @param pointer - 字节起始。
/// @param length - 字节数。
/// @returns 文本切片；非法时为 `None`。
///
/// # Safety
/// `pointer` 非空时必须指向至少 `length` 字节的可读内存。
unsafe fn read_id(pointer: *const u8, length: usize) -> Option<String> {
    if pointer.is_null() || length == 0 {
        return None;
    }
    // SAFETY: 调用方保证区间在 wasm 线性内存内。
    let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
    std::str::from_utf8(bytes).ok().map(str::to_string)
}

/// 读写入的文本实参；长度 0 表示空串（`tesslo_alloc(0)` 返回空指针）。
///
/// @param pointer - 字节起始。
/// @param length - 字节数。
/// @returns 文本；非 UTF-8 时为 `None`。
///
/// # Safety
/// `pointer` 非空时必须指向至少 `length` 字节的可读内存。
unsafe fn read_value(pointer: *const u8, length: usize) -> Option<String> {
    if length == 0 {
        return Some(String::new());
    }
    // SAFETY: 调用方保证区间在 wasm 线性内存内。
    unsafe { read_id(pointer, length) }
}

/// 读列表长度。
///
/// @param pointer - 列表 ID 起始。
/// @param length - ID 字节数。
/// @returns 长度（非负）；`-1` 未加载项目；`-2` 列表不存在（含 ID 实参非法）。
///
/// # Safety
/// `pointer` 非空时必须指向至少 `length` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_list_length(pointer: *const u8, length: usize) -> i32 {
    // SAFETY: 调用方保证指针区间可读。
    let Some(id) = (unsafe { read_id(pointer, length) }) else {
        return LIST_LENGTH_MISSING;
    };
    STATE.with(|state| match state.borrow().runtime.as_ref() {
        Some(runtime) => match runtime.list_length(&id) {
            Ok(value) => value as i32,
            Err(_) => LIST_LENGTH_MISSING,
        },
        None => LIST_LENGTH_UNLOADED,
    })
}

/// 读第 `index` 项（1 基），文本写入列表缓冲，经
/// `tesslo_list_text_ptr` / `tesslo_list_text_len` 取回。
///
/// @param pointer - 列表 ID 起始。
/// @param length - ID 字节数。
/// @param index - 1 基下标（小数按官方 `Cast.toListIndex` 向下取整）。
/// @returns 0 成功；`3` 未加载；`4` 列表不存在；`5` 下标越界。
///
/// # Safety
/// `pointer` 非空时必须指向至少 `length` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_list_get_item(
    pointer: *const u8,
    length: usize,
    index: f64,
) -> i32 {
    // SAFETY: 调用方保证指针区间可读。
    let Some(id) = (unsafe { read_id(pointer, length) }) else {
        return LIST_MISSING;
    };
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        let value = match state.runtime.as_ref() {
            Some(runtime) => runtime.list_item(&id, index),
            None => return LIST_UNLOADED,
        };
        match value {
            Ok(value) => {
                state.list_text = value.to_string_value().into_bytes();
                0
            }
            Err(error) => list_code(error),
        }
    })
}

/// 读整个列表（JSON 数组文本，写入列表文本缓冲）。
///
/// 停止 / 保存时界面用它一次取回整表并回写工程，避免逐项调用。
/// 数字保持数字、字符串保持字符串、布尔保持布尔；非有限数值输出 `null`
/// （与 JS `JSON.stringify` 一致）。
///
/// @param pointer - 列表 ID 起始。
/// @param length - ID 字节数。
/// @returns 0 成功；`1` 序列化失败；`3` 未加载；`4` 列表不存在。
///
/// # Safety
/// `pointer` 非空时必须指向至少 `length` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_list_items(pointer: *const u8, length: usize) -> i32 {
    // SAFETY: 调用方保证指针区间可读。
    let Some(id) = (unsafe { read_id(pointer, length) }) else {
        return LIST_MISSING;
    };
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        let values = match state.runtime.as_ref() {
            Some(runtime) => runtime.list_items(&id),
            None => return LIST_UNLOADED,
        };
        let values = match values {
            Ok(values) => values,
            Err(error) => return list_code(error),
        };
        let json: Vec<serde_json::Value> = values.iter().map(value_to_json).collect();
        match serde_json::to_vec(&json) {
            Ok(bytes) => {
                state.list_text = bytes;
                0
            }
            Err(_) => {
                drop(state);
                set_error("列表快照序列化失败".to_string());
                1
            }
        }
    })
}

/// 运行期值 → JSON 值（工程 JSON 的列表元素同构）。
///
/// @param value - 运行期值。
/// @returns JSON 值；非有限数值输出 `null`。
fn value_to_json(value: &crate::engine::value::Value) -> serde_json::Value {
    use crate::engine::value::Value as ScratchValue;
    match value {
        ScratchValue::Num(number) => serde_json::Number::from_f64(*number)
            .map(serde_json::Value::Number)
            .unwrap_or(serde_json::Value::Null),
        ScratchValue::Str(text) => serde_json::Value::String(text.clone()),
        ScratchValue::Bool(flag) => serde_json::Value::Bool(*flag),
    }
}

/// 写第 `index` 项（1 基）。
///
/// 值原样存为字符串（与 sb3 列表监视器一致），数值取用时再按 Scratch 转换。
///
/// @param pointer - 列表 ID 起始。
/// @param length - ID 字节数。
/// @param index - 1 基下标。
/// @param value_pointer - 新文本起始。
/// @param value_length - 新文本字节数（0 表示空串）。
/// @returns 0 成功；`3` 未加载；`4` 列表不存在；`5` 下标越界。
///
/// # Safety
/// 两段指针非空时都必须指向各自长度范围内的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_list_set_item(
    pointer: *const u8,
    length: usize,
    index: f64,
    value_pointer: *const u8,
    value_length: usize,
) -> i32 {
    // SAFETY: 调用方保证两段指针区间可读。
    let (Some(id), Some(value)) = (unsafe { read_id(pointer, length) }, unsafe {
        read_value(value_pointer, value_length)
    }) else {
        return LIST_MISSING;
    };
    STATE.with(|state| match state.borrow_mut().runtime.as_mut() {
        Some(runtime) => match runtime.set_list_item(&id, index, &value) {
            Ok(()) => 0,
            Err(error) => list_code(error),
        },
        None => LIST_UNLOADED,
    })
}

/// 删除第 `index` 项（1 基）。
///
/// @param pointer - 列表 ID 起始。
/// @param length - ID 字节数。
/// @param index - 1 基下标。
/// @returns 0 成功；`3` 未加载；`4` 列表不存在；`5` 下标越界。
///
/// # Safety
/// `pointer` 非空时必须指向至少 `length` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_list_delete_item(
    pointer: *const u8,
    length: usize,
    index: f64,
) -> i32 {
    // SAFETY: 调用方保证指针区间可读。
    let Some(id) = (unsafe { read_id(pointer, length) }) else {
        return LIST_MISSING;
    };
    STATE.with(|state| match state.borrow_mut().runtime.as_mut() {
        Some(runtime) => match runtime.delete_list_item(&id, index) {
            Ok(()) => 0,
            Err(error) => list_code(error),
        },
        None => LIST_UNLOADED,
    })
}

/// 插入到第 `index` 位（1 基）；`index = 长度 + 1` 表示追加。
///
/// @param pointer - 列表 ID 起始。
/// @param length - ID 字节数。
/// @param index - 1 基插入位置。
/// @param value_pointer - 新文本起始。
/// @param value_length - 新文本字节数（0 表示空串）。
/// @returns 0 成功；`3` 未加载；`4` 列表不存在；`5` 下标越界。
///
/// # Safety
/// 两段指针非空时都必须指向各自长度范围内的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_list_insert_item(
    pointer: *const u8,
    length: usize,
    index: f64,
    value_pointer: *const u8,
    value_length: usize,
) -> i32 {
    // SAFETY: 调用方保证两段指针区间可读。
    let (Some(id), Some(value)) = (unsafe { read_id(pointer, length) }, unsafe {
        read_value(value_pointer, value_length)
    }) else {
        return LIST_MISSING;
    };
    STATE.with(|state| match state.borrow_mut().runtime.as_mut() {
        Some(runtime) => match runtime.insert_list_item(&id, index, &value) {
            Ok(()) => 0,
            Err(error) => list_code(error),
        },
        None => LIST_UNLOADED,
    })
}

/// 最近一次 `tesslo_list_get_item` 的文本地址。
///
/// @returns 指针；无内容时指向空缓冲。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_list_text_ptr() -> *const u8 {
    STATE.with(|state| state.borrow().list_text.as_ptr())
}

/// 最近一次 `tesslo_list_get_item` 的文本字节数。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_list_text_len() -> usize {
    STATE.with(|state| state.borrow().list_text.len())
}

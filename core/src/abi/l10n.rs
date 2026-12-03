//! 语言文案出口：监视器名、分类名与字段菜单选项（UTF-8 写入内部缓冲）。
//!
//! 输出统一 UTF-8，宿主用 `tesslo_l10n_ptr` / `tesslo_l10n_len` 读取
//! （下次本模块调用前有效）；与积木布局、音乐菜单的缓冲互不覆盖。

use super::*;

use crate::engine::blocks::{CATEGORY_NAMES, categories, field_options_menu, monitor_label};

thread_local! {
    /// 最近一次文案出口的输出（监视器名 / 分类名 / 字段菜单 JSON）。
    static L10N: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// 生成一个监视器的显示名（UTF-8 写入 `tesslo_l10n_ptr/len`）。
///
/// @param opcode_ptr - 监视器 opcode 起始。
/// @param opcode_len - opcode 字节数。
/// @param params_ptr - 监视器字段 JSON 对象起始（如
///   `{"NUMBER_NAME":"number"}`），空指针/空串按无字段处理。
/// @param params_len - 字段 JSON 字节数。
/// @param locale_ptr - 语言标识（`zh-cn` / `en`）起始；空指针/空串按
///   zh-cn 处理（向后兼容）。
/// @param locale_len - 语言标识字节数。
/// @returns 0 成功；1 文本非法；2 JSON 非法。
///
/// # Safety
/// 非空指针必须指向至少对应长度字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_monitor_label(
    opcode_ptr: *const u8,
    opcode_len: usize,
    params_ptr: *const u8,
    params_len: usize,
    locale_ptr: *const u8,
    locale_len: usize,
) -> i32 {
    let opcode = match read_text(opcode_ptr, opcode_len) {
        Ok(text) => text,
        Err(code) => return code,
    };
    let locale = match unsafe { read_locale(locale_ptr, locale_len) } {
        Ok(locale) => locale,
        Err(code) => return code,
    };
    // 无字段是常态（多数监视器没有 params），空串不按错误算。
    let params_text = if params_ptr.is_null() || params_len == 0 {
        "{}".to_string()
    } else {
        match read_text(params_ptr, params_len) {
            Ok(text) => text,
            Err(code) => return code,
        }
    };
    let params: std::collections::HashMap<String, String> = match serde_json::from_str(&params_text)
    {
        Ok(value) => value,
        Err(error) => {
            set_error(format!("监视器字段 JSON 解析失败：{error}"));
            return 2;
        }
    };
    L10N.with(|slot| {
        *slot.borrow_mut() = monitor_label(&opcode, &params, locale).into_bytes();
    });
    0
}

/// 生成分类名清单 JSON `[{"id":"motion","name":"Motion"}, …]`
/// （UTF-8 写入 `tesslo_l10n_ptr/len`，顺序与 core `CATEGORY_NAMES` 一致）。
///
/// @param locale_ptr - 语言标识起始；空指针/空串按 zh-cn 处理。
/// @param locale_len - 语言标识字节数。
/// @returns 0 成功；1 文本非法。
///
/// # Safety
/// `locale_ptr`（非空时）必须指向至少 `locale_len` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_categories(locale_ptr: *const u8, locale_len: usize) -> i32 {
    let locale = match unsafe { read_locale(locale_ptr, locale_len) } {
        Ok(locale) => locale,
        Err(code) => return code,
    };
    let list: Vec<serde_json::Value> = CATEGORY_NAMES
        .iter()
        .zip(categories(locale))
        .map(|(category, (_, name))| serde_json::json!({"id": category.id, "name": name}))
        .collect();
    L10N.with(|slot| {
        *slot.borrow_mut() = serde_json::to_vec(&list).unwrap_or_default();
    });
    0
}

/// 生成一个 FIELD 菜单的静态选项 JSON `[{"value":"space","label":"空格"}, …]`
/// （UTF-8 写入 `tesslo_l10n_ptr/len`）。
///
/// 覆盖官方静态字段全集（键位、特效、旋转方式、比较运算符、画笔颜色参数
/// 等）；角色/造型/声音名等动态项由界面层拼接，不在输出里。未知字段输出
/// `[]`。
///
/// @param field_ptr - sb3 字段名起始（如 `KEY_OPTION`）。
/// @param field_len - 字段名字节数。
/// @param locale_ptr - 语言标识（`zh-cn` / `en`）起始；空指针/空串按
///   zh-cn 处理（向后兼容）。
/// @param locale_len - 语言标识字节数。
/// @returns 0 成功；1 文本非法。
///
/// # Safety
/// 非空指针必须指向至少对应长度字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_field_options(
    field_ptr: *const u8,
    field_len: usize,
    locale_ptr: *const u8,
    locale_len: usize,
) -> i32 {
    let field = match read_text(field_ptr, field_len) {
        Ok(text) => text,
        Err(code) => return code,
    };
    let locale = match unsafe { read_locale(locale_ptr, locale_len) } {
        Ok(locale) => locale,
        Err(code) => return code,
    };
    L10N.with(|slot| {
        *slot.borrow_mut() = field_options_menu(&field, locale).into_bytes();
    });
    0
}

/// 最近一次文案出口的地址。
///
/// @returns 指针；无输出为空指针。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_l10n_ptr() -> *const u8 {
    L10N.with(|slot| {
        let buffer = slot.borrow();
        if buffer.is_empty() {
            std::ptr::null()
        } else {
            buffer.as_ptr()
        }
    })
}

/// 最近一次文案出口的字节数。
///
/// @returns 字节数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_l10n_len() -> usize {
    L10N.with(|slot| slot.borrow().len())
}

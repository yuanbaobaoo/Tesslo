//! wasm 侧的扩展宿主：把未知 opcode 通过导入函数交给 JS。
//!
//! 两段式协议（避免在宿主回调里反向调用 wasm 导出）：
//! 1. `host_call(op, args)` 返回一个整数句柄；-1 表示宿主不认识。
//! 2. 核心按 `host_result_len(handle)` 取长度，再把结果 JSON 拷进自己的缓冲
//!    （`host_result_copy`），最后解析成 `Value`。

use crate::ExtensionHost;
use crate::engine::model::target::Target;
use crate::engine::primitives::Args;
use crate::engine::value::Value;

#[link(wasm_import_module = "env")]
unsafe extern "C" {
    /// 把积木调用交给宿主；返回结果句柄，-1 表示不支持。
    fn host_call(op_ptr: *const u8, op_len: usize, args_ptr: *const u8, args_len: usize) -> i32;
    /// 结果 JSON 的字节长度。
    fn host_result_len(handle: i32) -> i32;
    /// 把结果 JSON 拷到核心缓冲；返回实际拷贝的字节数。
    fn host_result_copy(handle: i32, dst: *mut u8, cap: usize) -> i32;
}

/// JS 扩展宿主。
#[derive(Default)]
pub struct WasmHost;

impl ExtensionHost for WasmHost {
    fn call(&mut self, opcode: &str, args: &Args, _target: &Target) -> Option<Value> {
        let args_json = encode_args(args);
        let handle = unsafe {
            host_call(
                opcode.as_ptr(),
                opcode.len(),
                args_json.as_ptr(),
                args_json.len(),
            )
        };
        if handle < 0 {
            return None;
        }
        let length = unsafe { host_result_len(handle) };
        if length < 0 {
            return None;
        }
        let mut buffer = vec![0u8; length as usize];
        let copied = unsafe { host_result_copy(handle, buffer.as_mut_ptr(), buffer.len()) };
        if copied < 0 {
            return None;
        }
        buffer.truncate(copied as usize);
        let text = std::str::from_utf8(&buffer).ok()?;
        let json: serde_json::Value = serde_json::from_str(text).ok()?;
        Some(json_to_value(&json))
    }
}

/// 实参 → JSON 对象（数值 / 字符串 / 布尔）。
///
/// @param args - 实参表。
/// @returns UTF-8 JSON。
fn encode_args(args: &Args) -> Vec<u8> {
    let mut map = serde_json::Map::new();
    for (name, value) in args.entries() {
        let json = match value {
            Value::Num(number) => serde_json::Value::from(*number),
            Value::Str(text) => serde_json::Value::from(text.clone()),
            Value::Bool(flag) => serde_json::Value::from(*flag),
        };
        map.insert(name.clone(), json);
    }
    serde_json::to_vec(&serde_json::Value::Object(map)).unwrap_or_else(|_| b"{}".to_vec())
}

/// 宿主返回的 JSON → `Value`。
///
/// @param json - JSON 值。
/// @returns 运行时值；对象/数组按字符串处理（扩展不该返回它们）。
fn json_to_value(json: &serde_json::Value) -> Value {
    match json {
        serde_json::Value::Number(number) => Value::Num(number.as_f64().unwrap_or(0.0)),
        serde_json::Value::String(text) => Value::Str(text.clone()),
        serde_json::Value::Bool(flag) => Value::Bool(*flag),
        serde_json::Value::Null => Value::Num(0.0),
        other => Value::Str(other.to_string()),
    }
}

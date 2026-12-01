//! Tesslo 自研运行引擎的 wasm32 出口。
//!
//! 边界（docs/plans/P3-engine.md ADR-003）：这里只做 C ABI 与内存视图，不放语义。
//! 帧是**二进制协议 v1**（见 `packages/core/src/frame.rs`）：定长头部 +
//! 顺序写入的目标状态，宿主用 `DataView` 直接读，不走 JSON。
//!
//! ABI 约定：
//! - `tesslo_alloc` / `tesslo_free` 成对使用，长度由调用方持有；
//! - 所有返回 `i32` 的函数用 `0` 表示成功、非 `0` 表示错误；
//! - 出错信息用 `tesslo_error_ptr` / `tesslo_error_len` 取，UTF-8。

#![deny(unsafe_op_in_unsafe_fn)]

use std::cell::RefCell;

use crate::frame::encode_frame;
#[cfg(target_arch = "wasm32")]
mod host;
use crate::blocks::{Element, ElementKind};
use crate::model::project::Project;
use crate::render::{RenderOp, Renderer, SkinInfo, SkinRegistry};
use crate::scheduler::{OnePassClock, Runtime};

/// ABI 版本；布局变化时递增。
const ABI_VERSION: u32 = 1;

thread_local! {
    /// 当前运行时（wasm 单线程；原生测试同样单线程）。
    static STATE: RefCell<State> = RefCell::new(State::default());
}

#[derive(Default)]
struct State {
    runtime: Option<Runtime>,
    frame: Vec<u8>,
    error: Vec<u8>,
    /// 宿主登记的皮肤几何。
    skins: SkinRegistry,
    /// 最近一次生成的显示列表。
    render: Vec<u8>,
    /// 最近一次命中测试的目标 ID。
    hit: Vec<u8>,
    /// 最近一次积木布局的显示列表。
    blocks_layout: Vec<u8>,
    /// 当前等待回答的问题（UTF-8）。
    ask: Vec<u8>,
}

/// ABI 版本号。
///
/// @returns 版本。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_version() -> u32 {
    ABI_VERSION
}

/// 分配一段字节给宿主写入。
///
/// @param len - 字节数。
/// @returns 指针；`len` 为 0 时返回空指针。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_alloc(len: usize) -> *mut u8 {
    if len == 0 {
        return std::ptr::null_mut();
    }
    let mut buffer = vec![0u8; len];
    let pointer = buffer.as_mut_ptr();
    std::mem::forget(buffer);
    pointer
}

/// 释放 `tesslo_alloc` 分配的字节。
///
/// # Safety
/// `ptr` 必须来自 `tesslo_alloc`，且 `len` 与分配时一致；同一块只能释放一次。
///
/// @param ptr - 指针。
/// @param len - 字节数。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_free(ptr: *mut u8, len: usize) {
    if ptr.is_null() || len == 0 {
        return;
    }
    // SAFETY: 调用方保证 ptr 来自 tesslo_alloc 且 len 一致。
    unsafe {
        drop(Vec::from_raw_parts(ptr, len, len));
    }
}

/// 加载 `project.json`。
///
/// @param ptr - 文本起始。
/// @param len - 字节数。
/// @returns 0 成功；非 0 失败（错误文本用 `tesslo_error_*` 取）。
///
/// # Safety
/// `ptr` 必须指向至少 `len` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_load(ptr: *const u8, len: usize) -> i32 {
    let text = match read_text(ptr, len) {
        Ok(text) => text,
        Err(code) => return code,
    };
    load_text(&text, false)
}

/// 加载 `project.json`，并声明"宿主已接渲染器"。
///
/// 与 `tesslo_load` 的差异只有 `Runtime::has_renderer`：尺寸类积木在
/// 无渲染器时按官方 headless 语义不生效，播放端必须用本入口。
///
/// @param ptr - 文本起始。
/// @param len - 字节数。
/// @returns 0 成功；非 0 失败（错误文本用 `tesslo_error_*` 取）。
///
/// # Safety
/// `ptr` 必须指向至少 `len` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_load_with_renderer(ptr: *const u8, len: usize) -> i32 {
    let text = match read_text(ptr, len) {
        Ok(text) => text,
        Err(code) => return code,
    };
    load_text(&text, true)
}

/// 加载项目文本并建立运行时。
///
/// @param text - `project.json` 文本。
/// @param has_renderer - 是否声明宿主已接渲染器。
/// @returns 0 成功；2 项目非法。
fn load_text(text: &str, has_renderer: bool) -> i32 {
    let project = match Project::from_json_str(text) {
        Ok(project) => project,
        Err(error) => {
            set_error(error.to_string());
            return 2;
        }
    };
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        let mut runtime = Runtime::new(project, has_renderer, Box::new(OnePassClock::default()));
        runtime.flags.color_probe = Some(host_color_probe);
        #[cfg(target_arch = "wasm32")]
        runtime.set_extension_host(Box::new(host::WasmHost));
        runtime.green_flag();
        state.runtime = Some(runtime);
        state.error.clear();
    });
    0
}

/// 登记皮肤几何：宿主解码造型后调用，渲染器据此产出显示列表。
///
/// @param ptr - `md5ext` 文本起始。
/// @param len - 字节数。
/// @param id - 宿主皮肤 ID。
/// @param width - 物理像素宽。
/// @param height - 物理像素高。
/// @param rotation_x - 旋转中心 X（造型逻辑单位）。
/// @param rotation_y - 旋转中心 Y。
/// @param resolution - 位图分辨率（SVG 为 1）。
/// @returns 0 成功；5 文本非法。
///
/// # Safety
/// `ptr` 必须指向至少 `len` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_skin_register(
    ptr: *const u8,
    len: usize,
    id: u32,
    width: f64,
    height: f64,
    rotation_x: f64,
    rotation_y: f64,
    resolution: f64,
) -> i32 {
    let text = match read_text(ptr, len) {
        Ok(text) => text,
        Err(code) => return code,
    };
    STATE.with(|state| {
        state.borrow_mut().skins.register(
            &text,
            SkinInfo {
                id,
                width,
                height,
                rotation_x,
                rotation_y,
                resolution,
            },
        );
    });
    0
}

/// 清空皮肤表（重新载入作品时调用）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_skin_clear() {
    STATE.with(|state| state.borrow_mut().skins.clear());
}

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

/// 排布一个目标的积木并写入内部缓冲。
///
/// @param ptr - 目标 `blocks` 对象 JSON 起始。
/// @param len - 字节数。
/// @returns 0 成功；1 文本非法；2 JSON 非法。
///
/// # Safety
/// `ptr` 必须指向至少 `len` 字节的可读内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_blocks_layout(ptr: *const u8, len: usize) -> i32 {
    let text = match read_text(ptr, len) {
        Ok(text) => text,
        Err(code) => return code,
    };
    let value: serde_json::Value = match serde_json::from_str(&text) {
        Ok(value) => value,
        Err(error) => {
            set_error(format!("积木 JSON 解析失败：{error}"));
            return 2;
        }
    };
    let elements = match crate::blocks::layout(&value) {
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
/// @returns 0 成功；非 0 表示尚未加载项目。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_capture_frame() -> i32 {
    STATE.with(|state| {
        let mut state = state.borrow_mut();
        let Some(runtime) = state.runtime.as_ref() else {
            drop(state);
            set_error("尚未加载项目".to_string());
            return 3;
        };
        state.frame = encode_frame(runtime);
        0
    })
}

/// 读一段宿主内存为 UTF-8 文本。
fn read_text(ptr: *const u8, len: usize) -> Result<String, i32> {
    if ptr.is_null() || len == 0 {
        set_error("空的项目数据".to_string());
        return Err(1);
    }
    // SAFETY: 调用方保证 ptr 可读 len 字节。
    let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
    match std::str::from_utf8(bytes) {
        Ok(text) => Ok(text.to_string()),
        Err(_) => {
            set_error("项目数据不是 UTF-8".to_string());
            Err(1)
        }
    }
}

/// 记录错误文本。
fn set_error(message: String) {
    STATE.with(|state| {
        state.borrow_mut().error = message.into_bytes();
    });
}

/// 写入 u32。
fn push_u32(out: &mut Vec<u8>, value: u32) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// 写入 f64。
fn push_f64(out: &mut Vec<u8>, value: f64) {
    out.extend_from_slice(&value.to_le_bytes());
}

/// 写入长度前缀字符串。
fn push_str(out: &mut Vec<u8>, text: &str) {
    let bytes = text.as_bytes();
    let len = bytes.len().min(u16::MAX as usize);
    out.extend_from_slice(&(len as u16).to_le_bytes());
    out.extend_from_slice(&bytes[..len]);
}

/// 编码一条积木显示元素。
///
/// @param out - 输出缓冲。
/// @param element - 元素。
fn encode_block_element(out: &mut Vec<u8>, element: &Element) {
    let kind = match element.kind {
        ElementKind::Block => 0u32,
        ElementKind::Text => 1,
        ElementKind::Slot => 2,
        ElementKind::NextConnector => 3,
        ElementKind::SubstackConnector => 4,
        ElementKind::COpenFoot => 5,
    };
    push_u32(out, kind);
    push_f64(out, element.x);
    push_f64(out, element.y);
    push_f64(out, element.w);
    push_f64(out, element.h);
    push_u32(out, element.fill);
    push_u32(out, element.text_color);
    push_f64(out, element.font_size);
    push_str(out, &element.text);
    push_str(out, &element.script_id);
    push_str(out, &element.block_id);
    push_str(out, &element.input);
    push_str(out, &element.input_kind);
    push_u32(out, element.input_type);
    push_str(out, &element.input_block_id);
}

/// 编码一条绘制指令。
///
/// @param out - 输出缓冲。
/// @param op - 指令。
fn encode_op(out: &mut Vec<u8>, op: &RenderOp) {
    push_str(out, &op.target_id);
    push_u32(out, op.skin);
    let flags = u32::from(op.is_stage);
    push_u32(out, flags);
    push_f64(out, op.x);
    push_f64(out, op.y);
    push_f64(out, op.angle);
    push_f64(out, op.scale_x);
    push_f64(out, op.scale_y);
    push_f64(out, op.alpha);
    push_f64(out, op.brightness);
}

#[cfg(test)]
mod tests {
    use super::*;

    const PROJECT: &str = r#"{
      "targets": [
        {"isStage": true, "name": "Stage", "id": "stage", "blocks": {},
         "currentCostume": 0, "volume": 100, "layerOrder": 0},
        {"isStage": false, "name": "Sprite1", "id": "sprite1",
         "x": 0, "y": 0, "direction": 90, "size": 100, "visible": true,
         "currentCostume": 0, "volume": 100, "layerOrder": 1,
         "blocks": {
           "hat": {"opcode": "event_whenflagclicked", "next": "move",
                   "parent": null, "inputs": {}, "fields": {}, "topLevel": true},
           "move": {"opcode": "motion_movesteps", "next": null, "parent": "hat",
                    "inputs": {"STEPS": [1, [4, "10"]]}, "fields": {}}
         }}
      ]
    }"#;

    #[test]
    fn loads_ticks_and_captures() {
        let text = PROJECT.as_bytes();
        let code = unsafe { tesslo_load(text.as_ptr(), text.len()) };
        assert_eq!(code, 0);
        assert_eq!(tesslo_green_flag(), 0);
        assert_eq!(tesslo_tick(0.0), 0);
        assert_eq!(tesslo_capture_frame(), 0);
        let len = tesslo_frame_len();
        assert!(len >= 16, "帧至少要有头部");
        let ptr = tesslo_frame_ptr();
        let bytes = unsafe { std::slice::from_raw_parts(ptr, len) };
        // 头部：magic / version / threads / targets
        assert_eq!(
            u32::from_le_bytes(bytes[0..4].try_into().unwrap()),
            crate::frame::FRAME_MAGIC
        );
        assert_eq!(
            u32::from_le_bytes(bytes[4..8].try_into().unwrap()),
            crate::frame::FRAME_VERSION
        );
        assert_eq!(
            u32::from_le_bytes(bytes[12..16].try_into().unwrap()),
            2,
            "应当有两个目标"
        );
    }

    #[test]
    fn rejects_broken_project_with_error_text() {
        let text = b"{not json";
        let code = unsafe { tesslo_load(text.as_ptr(), text.len()) };
        assert_ne!(code, 0);
        assert!(tesslo_error_len() > 0);
    }
}

// ---------------------------------------------------------------------------
// 音频：WAV 解码出口（S4 起步，输出给页面构造 AudioBuffer）。
// ---------------------------------------------------------------------------

thread_local! {
    /// 最近一次解码结果；指针在下次解码前有效。
    static DECODED_AUDIO: std::cell::RefCell<Option<crate::audio::AudioBuffer>> =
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
    match crate::audio::decode_wav(bytes) {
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

// ---------------------------------------------------------------------------
// 声音编辑：破坏性效果与 WAV 编码。
//
// 原 `packages/audio-wasm` 的职责。混音器已随 AudioWorklet 一并移除（播放交给
// 宿主 Web Audio 节点），这里只保留主线程声音编辑器需要的纯函数出口。
// ---------------------------------------------------------------------------

thread_local! {
    /// 最近一次效果输出；指针在下次效果调用前有效。
    static EDITED_AUDIO: RefCell<Option<crate::audio::AudioBuffer>> =
        const { RefCell::new(None) };
    /// 最近一次 WAV 编码结果。
    static ENCODED_WAV: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}

/// 声音效果种类编号（与 TS 侧 `SoundEffectKind` 一致）。
const SOUND_EFFECT_KINDS: [crate::audio::SoundEffect; 8] = [
    crate::audio::SoundEffect::Reverse,
    crate::audio::SoundEffect::FadeIn,
    crate::audio::SoundEffect::FadeOut,
    crate::audio::SoundEffect::Louder,
    crate::audio::SoundEffect::Softer,
    crate::audio::SoundEffect::Faster,
    crate::audio::SoundEffect::Slower,
    crate::audio::SoundEffect::Robot,
];

/// 对交错采样应用声音效果。
///
/// @param kind - 效果编号（0 反向 1 淡入 2 淡出 3 响 4 轻 5 快 6 慢 7 机器人）。
/// @param sample_rate - 采样率。
/// @param channels - 声道数（1 或 2）。
/// @param frames - 帧数。
/// @param samples - 交错 f32 采样地址。
/// @param trim_start - 选区起点比例（0..1）。
/// @param trim_end - 选区终点比例（0..1）。
/// @returns 0 成功，-1 参数不合法。
///
/// # Safety
///
/// `samples` 必须指向 `frames * channels` 个 f32。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_sound_effect(
    kind: u32,
    sample_rate: u32,
    channels: u32,
    frames: u32,
    samples: *const f32,
    trim_start: f32,
    trim_end: f32,
) -> i32 {
    let effect = SOUND_EFFECT_KINDS.get(kind as usize).copied();
    let Some(effect) = effect else {
        return -1;
    };
    if samples.is_null() || channels == 0 || channels > 2 || frames < 2 {
        return -1;
    }
    // SAFETY: 调用方保证样本区有效。
    let data = unsafe { std::slice::from_raw_parts(samples, frames as usize * channels as usize) };
    let output = crate::audio::apply_effect(
        &crate::audio::AudioBuffer {
            sample_rate: sample_rate.max(1),
            channels: channels as u16,
            samples: data.to_vec(),
        },
        effect,
        f64::from(trim_start),
        f64::from(trim_end),
    );
    EDITED_AUDIO.with(|slot| *slot.borrow_mut() = Some(output));
    0
}

/// 最近一次效果输出的帧数。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_sound_effect_frames() -> u32 {
    EDITED_AUDIO.with(|slot| {
        slot.borrow().as_ref().map_or(0, |buffer| {
            (buffer.samples.len() / usize::from(buffer.channels.max(1))) as u32
        })
    })
}

/// 最近一次效果输出的交错采样地址（下次效果调用前有效）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_sound_effect_samples() -> *const f32 {
    EDITED_AUDIO.with(|slot| {
        slot.borrow()
            .as_ref()
            .map_or(std::ptr::null(), |buffer| buffer.samples.as_ptr())
    })
}

/// 编码交错采样为 WAV（16-bit PCM）。
///
/// @param sample_rate - 采样率。
/// @param channels - 声道数（1 或 2）。
/// @param frames - 帧数。
/// @param samples - 交错 f32 采样地址。
/// @returns WAV 字节长度；参数不合法返回 -1。
///
/// # Safety
///
/// `samples` 必须指向 `frames * channels` 个 f32。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_sound_encode_wav(
    sample_rate: u32,
    channels: u32,
    frames: u32,
    samples: *const f32,
) -> i32 {
    if samples.is_null() || channels == 0 || channels > 2 {
        return -1;
    }
    // SAFETY: 调用方保证样本区有效。
    let data = unsafe { std::slice::from_raw_parts(samples, frames as usize * channels as usize) };
    let bytes = crate::audio::encode_wav(&crate::audio::AudioBuffer {
        sample_rate: sample_rate.max(1),
        channels: channels as u16,
        samples: data.to_vec(),
    });
    let length = i32::try_from(bytes.len()).unwrap_or(-1);
    ENCODED_WAV.with(|slot| *slot.borrow_mut() = bytes);
    length
}

/// 最近一次 WAV 编码结果的地址（下次编码前有效）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_sound_wav_bytes() -> *const u8 {
    ENCODED_WAV.with(|slot| slot.borrow().as_ptr())
}

#[cfg(test)]
mod sound_edit_tests {
    use super::*;

    #[test]
    fn reverses_and_encodes_via_abi() {
        let samples = [0.25f32, -0.5, 0.75];
        // SAFETY: 样本区在调用期间有效。
        let code = unsafe { tesslo_sound_effect(0, 48_000, 1, 3, samples.as_ptr(), 0.0, 1.0) };
        assert_eq!(code, 0);
        assert_eq!(tesslo_sound_effect_frames(), 3);
        let pointer = tesslo_sound_effect_samples();
        // SAFETY: 输出仍在 thread_local 中。
        let output = unsafe { std::slice::from_raw_parts(pointer, 3) };
        assert_eq!(output, &[0.75, -0.5, 0.25]);
        // SAFETY: 样本区在调用期间有效。
        let length =
            unsafe { tesslo_sound_encode_wav(48_000, 1, 3, tesslo_sound_effect_samples()) };
        assert_eq!(length, 44 + 3 * 2, "单声道 3 样本 16-bit WAV 应为 50 字节");
        let bytes = tesslo_sound_wav_bytes();
        // SAFETY: WAV 字节仍在 thread_local 中。
        let wav = unsafe { std::slice::from_raw_parts(bytes, length as usize) };
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[36..40], b"data");
        // SAFETY: 样本区在调用期间有效；未知效果编号应拒绝。
        let rejected = unsafe { tesslo_sound_effect(9, 48_000, 1, 3, samples.as_ptr(), 0.0, 1.0) };
        assert_eq!(rejected, -1);
    }
}

#[cfg(test)]
mod audio_tests {
    use super::*;

    fn wav16(samples: &[i16], sample_rate: u32) -> Vec<u8> {
        let data_len = (samples.len() * 2) as u32;
        let mut bytes = Vec::new();
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&sample_rate.to_le_bytes());
        bytes.extend_from_slice(&(sample_rate * 2).to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        for sample in samples {
            bytes.extend_from_slice(&sample.to_le_bytes());
        }
        bytes
    }

    #[test]
    fn wasm_abi_decodes_wav() {
        let bytes = wav16(&[0, 16384], 44_100);
        // SAFETY: 字节切片在本次调用期间有效。
        let code = unsafe { tesslo_wav_decode(bytes.as_ptr(), bytes.len()) };
        assert_eq!(code, 0);
        assert_eq!(tesslo_wav_sample_rate(), 44_100);
        assert_eq!(tesslo_wav_channels(), 1);
        assert_eq!(tesslo_wav_frames(), 2);
        let pointer = tesslo_wav_samples();
        assert!(!pointer.is_null());
        // SAFETY: 解码结果仍在 thread_local 中，指针有效。
        let samples = unsafe { std::slice::from_raw_parts(pointer, 2) };
        assert!((samples[1] - 0.5).abs() < 1e-4);
    }
}

// ---------------------------------------------------------------------------
// SVG 栅格化（S5 起步）。
// ---------------------------------------------------------------------------

thread_local! {
    /// 最近一次 SVG 栅格化结果。
    static SVG_RASTER: std::cell::RefCell<Option<crate::svg::RasterImage>> =
        const { std::cell::RefCell::new(None) };
}

/// 把 SVG 等比栅格化到指定画布。
///
/// # Safety
///
/// `pointer` 必须指向至少 `length` 字节的有效 wasm 线性内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_svg_rasterize(
    pointer: *const u8,
    length: usize,
    width: u32,
    height: u32,
) -> i32 {
    if pointer.is_null() {
        return -1;
    }
    // SAFETY: 调用方保证 [pointer, pointer+length) 在 wasm 线性内存内。
    let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
    match crate::svg::rasterize_contain(bytes, width, height) {
        Some(image) => {
            SVG_RASTER.with(|slot| *slot.borrow_mut() = Some(image));
            0
        }
        None => -1,
    }
}

thread_local! {
    /// 最近一次 SVG 固有尺寸。
    static SVG_SIZE: std::cell::Cell<(f32, f32)> = const { std::cell::Cell::new((0.0, 0.0)) };
}

/// 读取 SVG 固有尺寸。
///
/// # Safety
///
/// `pointer` 必须指向至少 `length` 字节的有效 wasm 线性内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_svg_measure(pointer: *const u8, length: usize) -> i32 {
    if pointer.is_null() {
        return -1;
    }
    // SAFETY: 调用方保证 [pointer, pointer+length) 在 wasm 线性内存内。
    let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
    match crate::svg::intrinsic_size(bytes) {
        Some((width, height)) => {
            SVG_SIZE.with(|size| size.set((width as f32, height as f32)));
            0
        }
        None => -1,
    }
}

/// 固有尺寸宽。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_svg_intrinsic_width() -> f32 {
    SVG_SIZE.with(std::cell::Cell::get).0
}

/// 固有尺寸高。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_svg_intrinsic_height() -> f32 {
    SVG_SIZE.with(std::cell::Cell::get).1
}

/// 栅格化结果宽度。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_svg_width() -> u32 {
    SVG_RASTER.with(|slot| slot.borrow().as_ref().map_or(0, |image| image.width))
}

/// 栅格化结果高度。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_svg_height() -> u32 {
    SVG_RASTER.with(|slot| slot.borrow().as_ref().map_or(0, |image| image.height))
}

/// 栅格化结果 RGBA 地址。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_svg_pixels() -> *const u8 {
    SVG_RASTER.with(|slot| {
        slot.borrow()
            .as_ref()
            .map_or(std::ptr::null(), |image| image.pixels.as_ptr())
    })
}

#[cfg(test)]
mod svg_tests {
    use super::*;

    #[test]
    fn rasterizes_svg() {
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="#00ff00"/></svg>"##;
        // SAFETY: SVG 字节在本次调用期间有效。
        let code = unsafe { tesslo_svg_rasterize(svg.as_ptr(), svg.len(), 8, 8) };
        assert_eq!(code, 0);
        assert_eq!(tesslo_svg_width(), 8);
        let pointer = tesslo_svg_pixels();
        assert!(!pointer.is_null());
        // SAFETY: 栅格化结果仍在 thread_local 中。
        let pixels = unsafe { std::slice::from_raw_parts(pointer, 8 * 8 * 4) };
        let index = (4 * 8 + 4) * 4;
        assert!(pixels[index + 1] > 240, "中心应为绿色");
    }
}

// ---------------------------------------------------------------------------
// 画板：软件光栅出口（S3 起步）。
// ---------------------------------------------------------------------------

thread_local! {
    /// 当前画板；指针在下次新建前有效。
    static PAINT_CANVAS: std::cell::RefCell<Option<crate::paint::PaintCanvas>> =
        const { std::cell::RefCell::new(None) };
    /// 撤销快照（上限 12 步）。
    static PAINT_HISTORY: std::cell::RefCell<Vec<Vec<u8>>> =
        const { std::cell::RefCell::new(Vec::new()) };
}

/// 在修改画板前压入快照。
fn paint_snapshot() {
    PAINT_CANVAS.with(|slot| {
        if let Some(canvas) = slot.borrow().as_ref() {
            PAINT_HISTORY.with(|history| {
                let mut history = history.borrow_mut();
                history.push(canvas.pixels().to_vec());
                if history.len() > 12 {
                    history.remove(0);
                }
            });
        }
    });
}

fn paint_rgba(value: u32) -> [u8; 4] {
    [
        ((value >> 24) & 0xff) as u8,
        ((value >> 16) & 0xff) as u8,
        ((value >> 8) & 0xff) as u8,
        (value & 0xff) as u8,
    ]
}

/// 新建画板。
///
/// @param width - 宽。
/// @param height - 高。
/// @returns 0 成功。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_new(width: u32, height: u32) -> i32 {
    PAINT_CANVAS.with(|slot| {
        *slot.borrow_mut() = Some(crate::paint::PaintCanvas::new(width, height));
    });
    PAINT_HISTORY.with(|history| history.borrow_mut().clear());
    0
}

/// 载入 RGBA 像素到画板（编辑已有造型）。
///
/// @param pointer - 像素地址。
/// @param length - 长度（必须等于 width*height*4）。
/// @returns 0 成功。
///
/// # Safety
///
/// `pointer` 必须指向至少 `length` 字节的有效 wasm 线性内存。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn tesslo_paint_load(pointer: *const u8, length: usize) -> i32 {
    if pointer.is_null() {
        return -1;
    }
    // SAFETY: 调用方保证 [pointer, pointer+length) 在 wasm 线性内存内。
    let bytes = unsafe { std::slice::from_raw_parts(pointer, length) };
    paint_snapshot();
    PAINT_CANVAS.with(|slot| {
        let mut borrowed = slot.borrow_mut();
        if let Some(canvas) = borrowed.as_mut()
            && canvas.replace_pixels(bytes.to_vec())
        {
            return 0;
        }
        -1
    })
}

/// 清空画板。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_clear() {
    PAINT_CANVAS.with(|slot| {
        if let Some(canvas) = slot.borrow_mut().as_mut() {
            canvas.clear();
        }
    });
}

/// 画圆头线条。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_line(x1: f32, y1: f32, x2: f32, y2: f32, radius: f32, color: u32) {
    PAINT_CANVAS.with(|slot| {
        if let Some(canvas) = slot.borrow_mut().as_mut() {
            canvas.line(x1, y1, x2, y2, radius, paint_rgba(color));
        }
    });
}

/// 填充矩形。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_rect(x: f32, y: f32, width: f32, height: f32, color: u32) {
    PAINT_CANVAS.with(|slot| {
        if let Some(canvas) = slot.borrow_mut().as_mut() {
            canvas.rect(x, y, width, height, paint_rgba(color));
        }
    });
}

/// 填充椭圆。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_ellipse(cx: f32, cy: f32, rx: f32, ry: f32, color: u32) {
    PAINT_CANVAS.with(|slot| {
        if let Some(canvas) = slot.borrow_mut().as_mut() {
            canvas.ellipse(cx, cy, rx, ry, paint_rgba(color));
        }
    });
}

/// 油漆桶。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_fill(x: u32, y: u32, color: u32) {
    PAINT_CANVAS.with(|slot| {
        if let Some(canvas) = slot.borrow_mut().as_mut() {
            canvas.flood_fill(x, y, paint_rgba(color));
        }
    });
}

/// 擦除线条。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_erase_line(x1: f32, y1: f32, x2: f32, y2: f32, radius: f32) {
    PAINT_CANVAS.with(|slot| {
        if let Some(canvas) = slot.borrow_mut().as_mut() {
            canvas.erase_line(x1, y1, x2, y2, radius);
        }
    });
}

/// 标记一次操作的起点（UI 在 pointerdown 调一次）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_mark() {
    paint_snapshot();
}

/// 撤销一步。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_undo() -> i32 {
    let previous = PAINT_HISTORY.with(|history| history.borrow_mut().pop());
    let Some(previous) = previous else {
        return -1;
    };
    PAINT_CANVAS.with(|slot| {
        let mut borrowed = slot.borrow_mut();
        if let Some(canvas) = borrowed.as_mut()
            && canvas.replace_pixels(previous)
        {
            return 0;
        }
        -1
    })
}

/// 画板像素地址。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_pixels() -> *const u8 {
    PAINT_CANVAS.with(|slot| {
        slot.borrow()
            .as_ref()
            .map_or(std::ptr::null(), |canvas| canvas.pixels().as_ptr())
    })
}

/// 读一个像素（吸管取色）。
///
/// @param x - 像素 X。
/// @param y - 像素 Y。
/// @returns 0xRRGGBBAA；越界或无画板返回 0（透明）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_pixel(x: u32, y: u32) -> u32 {
    PAINT_CANVAS.with(|slot| {
        slot.borrow().as_ref().map_or(0, |canvas| {
            let [r, g, b, a] = canvas.pixel(x, y);
            (u32::from(r) << 24) | (u32::from(g) << 16) | (u32::from(b) << 8) | u32::from(a)
        })
    })
}

/// 平移一块矩形区域（选区移动；UI 在拖拽开始时先调 mark）。
///
/// @param x - 区域 X。
/// @param y - 区域 Y。
/// @param width - 区域宽。
/// @param height - 区域高。
/// @param dx - 平移 X（整数像素）。
/// @param dy - 平移 Y（整数像素）。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_move_region(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    dx: i32,
    dy: i32,
) {
    PAINT_CANVAS.with(|slot| {
        if let Some(canvas) = slot.borrow_mut().as_mut() {
            canvas.move_region(x, y, width, height, dx, dy);
        }
    });
}

/// 清空一块矩形区域（选区删除）。
///
/// @param x - 区域 X。
/// @param y - 区域 Y。
/// @param width - 区域宽。
/// @param height - 区域高。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_erase_region(x: i32, y: i32, width: i32, height: i32) {
    PAINT_CANVAS.with(|slot| {
        if let Some(canvas) = slot.borrow_mut().as_mut() {
            canvas.erase_region(x, y, width, height);
        }
    });
}

/// 画板宽度。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_width() -> u32 {
    PAINT_CANVAS.with(|slot| slot.borrow().as_ref().map_or(0, |canvas| canvas.width()))
}

/// 画板高度。
#[unsafe(no_mangle)]
pub extern "C" fn tesslo_paint_height() -> u32 {
    PAINT_CANVAS.with(|slot| slot.borrow().as_ref().map_or(0, |canvas| canvas.height()))
}

#[cfg(test)]
mod paint_tests {
    use super::*;

    #[test]
    fn paint_abi_undo_and_erase() {
        tesslo_paint_new(8, 8);
        tesslo_paint_mark();
        tesslo_paint_line(0.0, 0.0, 7.0, 0.0, 1.0, 0xff0000ff);
        tesslo_paint_mark();
        tesslo_paint_line(0.0, 4.0, 7.0, 4.0, 1.0, 0x00ff00ff);
        assert_eq!(tesslo_paint_undo(), 0, "撤销最后一条线");
        let pointer = tesslo_paint_pixels();
        // SAFETY: 画板仍在 thread_local 中。
        let pixels = unsafe { std::slice::from_raw_parts(pointer, 8 * 8 * 4) };
        assert_eq!(&pixels[(4 * 8 + 4) * 4..(4 * 8 + 4) * 4 + 4], &[0, 0, 0, 0]);
        tesslo_paint_mark();
        tesslo_paint_erase_line(0.0, 0.0, 7.0, 0.0, 1.0);
        let pointer = tesslo_paint_pixels();
        // SAFETY: 同上。
        let pixels = unsafe { std::slice::from_raw_parts(pointer, 8 * 8 * 4) };
        assert_eq!(&pixels[16..20], &[0, 0, 0, 0]);
    }

    #[test]
    fn paint_abi_draws_line() {
        tesslo_paint_new(16, 16);
        tesslo_paint_line(0.0, 8.0, 15.0, 8.0, 1.0, 0xff0000ff);
        assert_eq!(tesslo_paint_width(), 16);
        let pointer = tesslo_paint_pixels();
        assert!(!pointer.is_null());
        // SAFETY: 画板仍在 thread_local 中，像素区有效。
        let pixels = unsafe { std::slice::from_raw_parts(pointer, 16 * 16 * 4) };
        let index = (8 * 16 + 8) * 4;
        assert_eq!(&pixels[index..index + 4], &[255, 0, 0, 255]);
    }

    #[test]
    fn paint_abi_pixel_and_region_ops() {
        tesslo_paint_new(8, 8);
        tesslo_paint_rect(0.0, 0.0, 2.0, 1.0, 0xff0000ff);
        assert_eq!(tesslo_paint_pixel(1, 0), 0xff0000ff, "吸管读红色像素");
        assert_eq!(tesslo_paint_pixel(7, 7), 0, "透明像素与越界都返回 0");
        tesslo_paint_pixel(99, 99);
        tesslo_paint_mark();
        tesslo_paint_move_region(0, 0, 2, 1, 4, 3);
        assert_eq!(tesslo_paint_pixel(0, 0), 0, "原位已清空");
        assert_eq!(tesslo_paint_pixel(4, 3), 0xff0000ff, "像素已平移");
        tesslo_paint_erase_region(3, 2, 3, 2);
        assert_eq!(tesslo_paint_pixel(4, 3), 0, "区域已擦除");
    }
}

// ---------------------------------------------------------------------------
// 颜色侦测宿主回调。
// ---------------------------------------------------------------------------

#[cfg(target_arch = "wasm32")]
#[link(wasm_import_module = "env")]
unsafe extern "C" {
    fn tesslo_host_touching_color(
        pointer: *const u8,
        length: usize,
        r: u32,
        g: u32,
        b: u32,
        tolerance: u32,
    ) -> i32;
    fn tesslo_host_color_touching(
        pointer: *const u8,
        length: usize,
        r1: u32,
        g1: u32,
        b1: u32,
        r2: u32,
        g2: u32,
        b2: u32,
        tolerance: u32,
    ) -> i32;
}

#[cfg(not(target_arch = "wasm32"))]
#[allow(non_snake_case)]
unsafe fn tesslo_host_touching_color(
    _pointer: *const u8,
    _length: usize,
    _r: u32,
    _g: u32,
    _b: u32,
    _tolerance: u32,
) -> i32 {
    0
}

#[cfg(not(target_arch = "wasm32"))]
#[allow(non_snake_case, clippy::too_many_arguments)]
unsafe fn tesslo_host_color_touching(
    _pointer: *const u8,
    _length: usize,
    _r1: u32,
    _g1: u32,
    _b1: u32,
    _r2: u32,
    _g2: u32,
    _b2: u32,
    _tolerance: u32,
) -> i32 {
    0
}

/// 颜色侦测：把目标 ID 与颜色交给宿主像素判断。
fn host_color_probe(
    target: &crate::model::target::Target,
    first: u32,
    second: u32,
    tolerance: u8,
) -> bool {
    let id = target.id.as_bytes();
    let (r1, g1, b1) = ((first >> 16) & 0xff, (first >> 8) & 0xff, first & 0xff);
    if second == 0 {
        return (unsafe {
            tesslo_host_touching_color(id.as_ptr(), id.len(), r1, g1, b1, tolerance as u32)
        }) == 1;
    }
    let (r2, g2, b2) = ((second >> 16) & 0xff, (second >> 8) & 0xff, second & 0xff);
    (unsafe {
        tesslo_host_color_touching(
            id.as_ptr(),
            id.len(),
            r1,
            g1,
            b1,
            r2,
            g2,
            b2,
            tolerance as u32,
        )
    }) == 1
}

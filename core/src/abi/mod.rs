//! Tesslo 自研运行引擎的 wasm32 出口。
//!
//! 边界（docs/architecture-engine.md ADR-003）：这里只做 C ABI 与内存视图，不放语义。
//! 帧是**二进制协议 v12**（见 `core/src/engine/frame.rs`）：定长头部 +
//! 顺序写入的目标状态，宿主用 `DataView` 直接读，不走 JSON。
//!
//! ABI 约定：
//! - `tesslo_alloc` / `tesslo_free` 成对使用，长度由调用方持有；
//! - 所有返回 `i32` 的函数用 `0` 表示成功、非 `0` 表示错误；
//! - 出错信息用 `tesslo_error_ptr` / `tesslo_error_len` 取，UTF-8。

#![deny(unsafe_op_in_unsafe_fn)]

use std::cell::RefCell;

use crate::engine::frame::encode_frame;
#[cfg(target_arch = "wasm32")]
mod host;
use crate::engine::blocks::{Element, ElementKind};
use crate::engine::model::project::Project;
use crate::engine::render::{RenderOp, Renderer, SkinInfo, SkinRegistry};
use crate::engine::scheduler::{OnePassClock, Runtime};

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
    /// 输入槽 check 登记表（JSON）。
    input_checks: Vec<u8>,
    /// 调色板影子块登记表（JSON）。
    toolbox_shadows: Vec<u8>,
    /// 当前等待回答的问题（UTF-8）。
    ask: Vec<u8>,
    /// 最近一次列表项读取的文本（UTF-8）。
    list_text: Vec<u8>,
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

pub mod audio;
pub mod blocks;
pub mod color;
pub mod control;
pub mod encode;
pub mod l10n;
pub mod list;
pub mod music;
pub mod paint;
pub mod project;
pub mod render;
pub mod sound;
pub mod svg;
pub mod tick;

// 各导出模块共用的内存视图辅助（定义在 encode）。
pub(crate) use color::host_color_probe;
pub(crate) use encode::{encode_block_element, encode_op, push_u32, read_text, set_error};

/// 读取 ABI 的语言参数：空指针/空串按 zh-cn 处理（向后兼容）。
///
/// # Safety
/// `ptr` 非空时必须指向至少 `len` 字节的可读内存。
unsafe fn read_locale(ptr: *const u8, len: usize) -> Result<crate::engine::blocks::Locale, i32> {
    if ptr.is_null() || len == 0 {
        return Ok(crate::engine::blocks::Locale::ZhCn);
    }
    let text = read_text(ptr, len)?;
    Ok(crate::engine::blocks::Locale::parse(&text))
}

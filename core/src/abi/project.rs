//! 工程装载与皮肤注册导出。

use super::*;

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

//! 颜色侦测宿主回调的 C ABI 出口。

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
pub(crate) fn host_color_probe(
    target: &crate::engine::model::target::Target,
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

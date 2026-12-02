//! SVG 栅格化的 C ABI 出口。

// ---------------------------------------------------------------------------
// SVG 栅格化（S5 起步）。
// ---------------------------------------------------------------------------

thread_local! {
    /// 最近一次 SVG 栅格化结果。
    static SVG_RASTER: std::cell::RefCell<Option<crate::engine::svg::RasterImage>> =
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
    match crate::engine::svg::rasterize_contain(bytes, width, height) {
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
    match crate::engine::svg::intrinsic_size(bytes) {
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

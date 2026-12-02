//! 画板：软件光栅出口的 C ABI 出口。

// ---------------------------------------------------------------------------
// 画板：软件光栅出口（S3 起步）。
// ---------------------------------------------------------------------------

thread_local! {
    /// 当前画板；指针在下次新建前有效。
    static PAINT_CANVAS: std::cell::RefCell<Option<crate::engine::paint::PaintCanvas>> =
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
        *slot.borrow_mut() = Some(crate::engine::paint::PaintCanvas::new(width, height));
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

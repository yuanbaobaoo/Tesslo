//! SVG 栅格化：把矢量造型转成 RGBA，供画板/渲染统一使用。

#![deny(missing_docs)]

/// 栅格化结果。
#[derive(Debug, Clone)]
pub struct RasterImage {
    /// 宽。
    pub width: u32,
    /// 高。
    pub height: u32,
    /// 直通 alpha 的 RGBA。
    pub pixels: Vec<u8>,
}

/// 读取 SVG 的固有尺寸（宽，高）。
///
/// @param svg - SVG 字节。
/// @returns 尺寸；解析失败为 None。
pub fn intrinsic_size(svg: &[u8]) -> Option<(u32, u32)> {
    let tree = resvg::usvg::Tree::from_data(svg, &resvg::usvg::Options::default()).ok()?;
    let width = tree.size().width().round().max(1.0) as u32;
    let height = tree.size().height().round().max(1.0) as u32;
    Some((width, height))
}

/// 把 SVG 栅格化为指定尺寸。
///
/// @param svg - SVG 字节。
/// @param width - 输出宽。
/// @param height - 输出高。
/// @returns 图像；解析失败为 None。
pub fn rasterize(svg: &[u8], width: u32, height: u32) -> Option<RasterImage> {
    let width = width.max(1);
    let height = height.max(1);
    let tree = resvg::usvg::Tree::from_data(svg, &resvg::usvg::Options::default()).ok()?;
    let mut pixmap = resvg::tiny_skia::Pixmap::new(width, height)?;
    let scale_x = width as f32 / tree.size().width();
    let scale_y = height as f32 / tree.size().height();
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_scale(scale_x, scale_y),
        &mut pixmap.as_mut(),
    );
    Some(RasterImage {
        width,
        height,
        pixels: pixmap.take(),
    })
}

/// 等比缩放并居中到指定画布。
///
/// @param svg - SVG 字节。
/// @param width - 输出宽。
/// @param height - 输出高。
/// @returns 图像；解析失败为 None。
pub fn rasterize_contain(svg: &[u8], width: u32, height: u32) -> Option<RasterImage> {
    let width = width.max(1);
    let height = height.max(1);
    let tree = resvg::usvg::Tree::from_data(svg, &resvg::usvg::Options::default()).ok()?;
    let mut pixmap = resvg::tiny_skia::Pixmap::new(width, height)?;
    let tree_width = tree.size().width();
    let tree_height = tree.size().height();
    if tree_width <= 0.0 || tree_height <= 0.0 {
        return None;
    }
    let scale = (width as f32 / tree_width).min(height as f32 / tree_height);
    let offset_x = (width as f32 - tree_width * scale) / 2.0;
    let offset_y = (height as f32 - tree_height * scale) / 2.0;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::from_translate(offset_x, offset_y).pre_scale(scale, scale),
        &mut pixmap.as_mut(),
    );
    Some(RasterImage {
        width,
        height,
        pixels: pixmap.take(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rasterizes_red_rect() {
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#ff0000"/></svg>"##;
        let image = rasterize(svg, 10, 10).expect("解析");
        assert_eq!(image.width, 10);
        let index = (5 * 10 + 5) * 4;
        assert!(image.pixels[index] > 240);
        assert!(image.pixels[index + 1] < 10);
    }

    #[test]
    fn measures_intrinsic_size() {
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="20"><rect width="10" height="20" fill="#000"/></svg>"##;
        assert_eq!(intrinsic_size(svg), Some((10, 20)));
    }

    #[test]
    fn contain_preserves_aspect() {
        let svg = br##"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#ff0000"/></svg>"##;
        let image = rasterize_contain(svg, 20, 10).expect("解析");
        let at = |x: u32, y: u32| {
            let index = ((y * 20 + x) * 4) as usize;
            image.pixels[index + 3]
        };
        assert!(at(10, 5) > 240, "中间应不透明");
        assert_eq!(at(0, 5), 0, "左侧应留白");
    }

    #[test]
    fn rejects_broken_svg() {
        assert!(rasterize(b"<svg", 10, 10).is_none());
    }
}

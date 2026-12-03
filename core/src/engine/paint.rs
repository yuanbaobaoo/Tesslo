//! 画笔/造型绘制核心：RGBA 画布、圆头线条、矩形/椭圆、油漆桶。
//!
//! 目标是把 Scratch 画板（paint）从 JS/Canvas 搬到 Rust：这里先提供
//! 可测试的软件光栅核心，wasm 与 Vue 画板后续接入。

#![deny(missing_docs)]

/// RGBA 颜色（0..=255）。
pub type Rgba = [u8; 4];

/// RGBA 画布（直通 alpha，非预乘）。
#[derive(Debug, Clone)]
pub struct PaintCanvas {
    width: u32,
    height: u32,
    pixels: Vec<u8>,
}

impl PaintCanvas {
    /// 创建透明画布。
    ///
    /// @param width - 宽（像素）。
    /// @param height - 高（像素）。
    pub fn new(width: u32, height: u32) -> Self {
        let width = width.max(1);
        let height = height.max(1);
        Self {
            width,
            height,
            pixels: vec![0; width as usize * height as usize * 4],
        }
    }

    /// 宽。
    pub fn width(&self) -> u32 {
        self.width
    }

    /// 高。
    pub fn height(&self) -> u32 {
        self.height
    }

    /// 只读 RGBA 字节。
    pub fn pixels(&self) -> &[u8] {
        &self.pixels
    }

    /// 用整块 RGBA 覆盖（撤销用）。
    ///
    /// @param pixels - 长度必须等于 `width*height*4`。
    /// @returns 是否成功。
    pub fn replace_pixels(&mut self, pixels: Vec<u8>) -> bool {
        if pixels.len() != self.pixels.len() {
            return false;
        }
        self.pixels = pixels;
        true
    }

    /// 清空为透明。
    pub fn clear(&mut self) {
        self.pixels.fill(0);
    }

    /// 取像素。
    pub fn pixel(&self, x: u32, y: u32) -> Rgba {
        if x >= self.width || y >= self.height {
            return [0, 0, 0, 0];
        }
        let index = ((y * self.width + x) * 4) as usize;
        [
            self.pixels[index],
            self.pixels[index + 1],
            self.pixels[index + 2],
            self.pixels[index + 3],
        ]
    }

    /// source-over 混合一个像素。
    pub fn blend(&mut self, x: i32, y: i32, color: Rgba) {
        if x < 0 || y < 0 || x >= self.width as i32 || y >= self.height as i32 {
            return;
        }
        let index = ((y as u32 * self.width + x as u32) * 4) as usize;
        let alpha = color[3] as f32 / 255.0;
        if alpha <= 0.0 {
            return;
        }
        let inverse = 1.0 - alpha;
        for (channel, source_byte) in color.iter().take(3).enumerate() {
            let destination = self.pixels[index + channel] as f32 / 255.0;
            let source = *source_byte as f32 / 255.0;
            self.pixels[index + channel] = ((source * alpha + destination * inverse) * 255.0)
                .round()
                .clamp(0.0, 255.0) as u8;
        }
        let destination_alpha = self.pixels[index + 3] as f32 / 255.0;
        self.pixels[index + 3] = ((alpha + destination_alpha * inverse) * 255.0)
            .round()
            .clamp(0.0, 255.0) as u8;
    }

    /// 画一个实心圆点。
    pub fn dot(&mut self, x: f32, y: f32, radius: f32, color: Rgba) {
        let radius = radius.max(0.5);
        let min_x = (x - radius).floor() as i32;
        let max_x = (x + radius).ceil() as i32;
        let min_y = (y - radius).floor() as i32;
        let max_y = (y + radius).ceil() as i32;
        for py in min_y..=max_y {
            for px in min_x..=max_x {
                let dx = px as f32 + 0.5 - x;
                let dy = py as f32 + 0.5 - y;
                if dx * dx + dy * dy <= radius * radius {
                    self.blend(px, py, color);
                }
            }
        }
    }

    /// 画圆头线条（按半径步进盖圆点）。
    pub fn line(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, radius: f32, color: Rgba) {
        let dx = x2 - x1;
        let dy = y2 - y1;
        let distance = (dx * dx + dy * dy).sqrt();
        let spacing = (radius * 0.5).max(0.5);
        let steps = (distance / spacing).ceil().max(1.0) as u32;
        for step in 0..=steps {
            let t = step as f32 / steps as f32;
            self.dot(x1 + dx * t, y1 + dy * t, radius, color);
        }
    }

    /// 擦除一个圆点（把 alpha 清 0）。
    pub fn erase_dot(&mut self, x: f32, y: f32, radius: f32) {
        let radius = radius.max(0.5);
        let min_x = (x - radius).floor() as i32;
        let max_x = (x + radius).ceil() as i32;
        let min_y = (y - radius).floor() as i32;
        let max_y = (y + radius).ceil() as i32;
        for py in min_y..=max_y {
            for px in min_x..=max_x {
                let dx = px as f32 + 0.5 - x;
                let dy = py as f32 + 0.5 - y;
                if dx * dx + dy * dy <= radius * radius
                    && px >= 0
                    && py >= 0
                    && px < self.width as i32
                    && py < self.height as i32
                {
                    let index = ((py as u32 * self.width + px as u32) * 4) as usize;
                    self.pixels[index..index + 4].fill(0);
                }
            }
        }
    }

    /// 擦除一条线。
    pub fn erase_line(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, radius: f32) {
        let dx = x2 - x1;
        let dy = y2 - y1;
        let distance = (dx * dx + dy * dy).sqrt();
        let spacing = (radius * 0.5).max(0.5);
        let steps = (distance / spacing).ceil().max(1.0) as u32;
        for step in 0..=steps {
            let t = step as f32 / steps as f32;
            self.erase_dot(x1 + dx * t, y1 + dy * t, radius);
        }
    }

    /// 填充矩形（坐标可越界，自动裁剪）。
    pub fn rect(&mut self, x: f32, y: f32, width: f32, height: f32, color: Rgba) {
        let min_x = x.min(x + width).floor() as i32;
        let max_x = x.max(x + width).ceil() as i32;
        let min_y = y.min(y + height).floor() as i32;
        let max_y = y.max(y + height).ceil() as i32;
        for py in min_y..max_y {
            for px in min_x..max_x {
                self.blend(px, py, color);
            }
        }
    }

    /// 填充椭圆。
    pub fn ellipse(&mut self, cx: f32, cy: f32, rx: f32, ry: f32, color: Rgba) {
        if rx <= 0.0 || ry <= 0.0 {
            return;
        }
        let min_x = (cx - rx).floor() as i32;
        let max_x = (cx + rx).ceil() as i32;
        let min_y = (cy - ry).floor() as i32;
        let max_y = (cy + ry).ceil() as i32;
        for py in min_y..=max_y {
            for px in min_x..=max_x {
                let dx = (px as f32 + 0.5 - cx) / rx;
                let dy = (py as f32 + 0.5 - cy) / ry;
                if dx * dx + dy * dy <= 1.0 {
                    self.blend(px, py, color);
                }
            }
        }
    }

    /// 清空一块矩形区域（坐标可越界，自动裁剪；选区删除用）。
    pub fn erase_region(&mut self, x: i32, y: i32, width: i32, height: i32) {
        let (x0, y0, x1, y1) = clamp_region(x, y, width, height, self.width, self.height);
        for py in y0..y1 {
            let start = ((py as u32 * self.width + x0 as u32) * 4) as usize;
            let end = ((py as u32 * self.width + x1 as u32) * 4) as usize;
            self.pixels[start..end].fill(0);
        }
    }

    /// 平移一块矩形区域：取出区域像素、清空原位，再整体覆盖贴到新位置。
    ///
    /// 覆盖写入（不做 alpha 混合），与"复制像素 → 清除原位 → 贴到新位置"
    /// 的选区移动语义一致；越出画布的部分被裁掉。
    pub fn move_region(&mut self, x: i32, y: i32, width: i32, height: i32, dx: i32, dy: i32) {
        let (x0, y0, x1, y1) = clamp_region(x, y, width, height, self.width, self.height);
        if x0 >= x1 || y0 >= y1 {
            return;
        }
        // 先复制再清空，避免原地重叠平移时把已经搬走的像素再读一遍。
        let row = (x1 - x0) as usize * 4;
        let mut picked = Vec::with_capacity(row * (y1 - y0) as usize);
        for py in y0..y1 {
            let start = ((py as u32 * self.width + x0 as u32) * 4) as usize;
            picked.extend_from_slice(&self.pixels[start..start + row]);
        }
        self.erase_region(x0, y0, x1 - x0, y1 - y0);
        let target_x0 = x0 + dx;
        let target_y0 = y0 + dy;
        for (row_index, source) in picked.chunks(row).enumerate() {
            let py = target_y0 + row_index as i32;
            if py < 0 || py >= self.height as i32 {
                continue;
            }
            for column in 0..(x1 - x0) {
                let px = target_x0 + column;
                if px < 0 || px >= self.width as i32 {
                    continue;
                }
                let destination = ((py as u32 * self.width + px as u32) * 4) as usize;
                let offset = column as usize * 4;
                self.pixels[destination..destination + 4]
                    .copy_from_slice(&source[offset..offset + 4]);
            }
        }
    }

    /// 水平镜像整张画布（位图模式「水平翻转」）。
    pub fn flip_x(&mut self) {
        let half = (self.width / 2) as usize;
        let width = self.width as usize;
        for py in 0..self.height {
            let row = py as usize * width * 4;
            let (left_half, right_half) = self.pixels[row..row + width * 4].split_at_mut(half * 4);
            for px in 0..half {
                let left = px * 4;
                // 右半镜像列：从行末往前数。
                let right = right_half.len() - (px + 1) * 4;
                left_half[left..left + 4].swap_with_slice(&mut right_half[right..right + 4]);
            }
        }
    }

    /// 垂直镜像整张画布（位图模式「垂直翻转」）。
    pub fn flip_y(&mut self) {
        let row = self.width as usize * 4;
        let mut buffer = vec![0u8; row];
        for py in 0..self.height / 2 {
            let top = (py as usize) * row;
            let bottom = ((self.height - 1 - py) as usize) * row;
            buffer.copy_from_slice(&self.pixels[top..top + row]);
            self.pixels.copy_within(bottom..bottom + row, top);
            self.pixels[bottom..bottom + row].copy_from_slice(&buffer[..row]);
        }
    }

    /// 描边矩形（位图模式「轮廓」矩形；边宽为像素，坐标可越界自动裁剪）。
    pub fn rect_outline(
        &mut self,
        x: f32,
        y: f32,
        width: f32,
        height: f32,
        stroke: f32,
        color: Rgba,
    ) {
        let stroke = stroke.max(1.0);
        let min_x = x.min(x + width);
        let max_x = x.max(x + width);
        let min_y = y.min(y + height);
        let max_y = y.max(y + height);
        // 四条边各自按实心矩形填充，避免「先填后清」破坏底层内容。
        self.rect(min_x, min_y, max_x - min_x, stroke, color);
        self.rect(min_x, max_y - stroke, max_x - min_x, stroke, color);
        self.rect(
            min_x,
            min_y + stroke,
            stroke,
            (max_y - min_y - 2.0 * stroke).max(0.0),
            color,
        );
        self.rect(
            max_x - stroke,
            min_y + stroke,
            stroke,
            (max_y - min_y - 2.0 * stroke).max(0.0),
            color,
        );
    }

    /// 描边椭圆（位图模式「轮廓」圆；内边界按描边宽度收缩）。
    pub fn ellipse_outline(
        &mut self,
        cx: f32,
        cy: f32,
        rx: f32,
        ry: f32,
        stroke: f32,
        color: Rgba,
    ) {
        if rx <= 0.0 || ry <= 0.0 {
            return;
        }
        let stroke = stroke.max(1.0);
        let inner_rx = (rx - stroke).max(0.0);
        let inner_ry = (ry - stroke).max(0.0);
        let min_x = (cx - rx).floor() as i32;
        let max_x = (cx + rx).ceil() as i32;
        let min_y = (cy - ry).floor() as i32;
        let max_y = (cy + ry).ceil() as i32;
        for py in min_y..=max_y {
            for px in min_x..=max_x {
                let dx = px as f32 + 0.5 - cx;
                let dy = py as f32 + 0.5 - cy;
                let outer = (dx * dx) / (rx * rx) + (dy * dy) / (ry * ry);
                if outer > 1.0 {
                    continue;
                }
                // 内椭圆退化成点时整圈都是描边。
                let inner = if inner_rx <= 0.0 || inner_ry <= 0.0 {
                    f32::INFINITY
                } else {
                    (dx * dx) / (inner_rx * inner_rx) + (dy * dy) / (inner_ry * inner_ry)
                };
                if inner >= 1.0 {
                    self.blend(px, py, color);
                }
            }
        }
    }

    /// 把一块 RGBA 像素按 source-over 贴到画布（粘贴/浮动选区落定）。
    ///
    /// `pixels` 长度必须等于 `width*height*4`；越界部分裁剪。
    ///
    /// @returns 是否成功（长度不匹配返回 false）。
    pub fn paste_region(&mut self, x: i32, y: i32, width: i32, height: i32, pixels: &[u8]) -> bool {
        if width <= 0 || height <= 0 || pixels.len() != (width * height) as usize * 4 {
            return false;
        }
        let x0 = x.clamp(0, self.width as i32);
        let y0 = y.clamp(0, self.height as i32);
        let x1 = (x + width).clamp(0, self.width as i32);
        let y1 = (y + height).clamp(0, self.height as i32);
        for py in y0..y1 {
            for px in x0..x1 {
                let offset = (((py - y) * width + (px - x)) * 4) as usize;
                let mut color = [0u8; 4];
                color.copy_from_slice(&pixels[offset..offset + 4]);
                self.blend(px, py, color);
            }
        }
        true
    }

    /// 取一块区域的 RGBA 像素副本（选区复制；越界部分按透明返回）。
    pub fn region_pixels(&self, x: i32, y: i32, width: i32, height: i32) -> Vec<u8> {
        let mut output = vec![0u8; (width.max(0) * height.max(0)) as usize * 4];
        if width <= 0 || height <= 0 {
            return output;
        }
        for py in y..y + height {
            for px in x..x + width {
                if px < 0 || py < 0 || px >= self.width as i32 || py >= self.height as i32 {
                    continue;
                }
                let index = (((py - y) * width + (px - x)) * 4) as usize;
                let source = ((py as u32 * self.width + px as u32) * 4) as usize;
                output[index..index + 4].copy_from_slice(&self.pixels[source..source + 4]);
            }
        }
        output
    }

    /// 油漆桶：把与起点同色的连通区域填成目标色。
    pub fn flood_fill(&mut self, x: u32, y: u32, color: Rgba) {
        if x >= self.width || y >= self.height {
            return;
        }
        let target = self.pixel(x, y);
        if target == color {
            return;
        }
        let mut stack = vec![(x, y)];
        while let Some((px, py)) = stack.pop() {
            if px >= self.width || py >= self.height || self.pixel(px, py) != target {
                continue;
            }
            self.blend(px as i32, py as i32, color);
            stack.push((px.wrapping_sub(1), py));
            stack.push((px + 1, py));
            stack.push((px, py.wrapping_sub(1)));
            stack.push((px, py + 1));
        }
    }
}

/// 把矩形区域裁剪到画布内（左闭右开像素边界）。
fn clamp_region(
    x: i32,
    y: i32,
    width: i32,
    height: i32,
    canvas_width: u32,
    canvas_height: u32,
) -> (i32, i32, i32, i32) {
    let x0 = x.clamp(0, canvas_width as i32);
    let y0 = y.clamp(0, canvas_height as i32);
    let x1 = (x + width.max(0)).clamp(0, canvas_width as i32);
    let y1 = (y + height.max(0)).clamp(0, canvas_height as i32);
    (x0, y0, x1, y1)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn line_and_dot_paint_pixels() {
        let mut canvas = PaintCanvas::new(32, 32);
        canvas.dot(5.0, 5.0, 2.0, [255, 0, 0, 255]);
        assert_eq!(canvas.pixel(5, 5), [255, 0, 0, 255]);
        canvas.line(0.0, 16.0, 31.0, 16.0, 1.0, [0, 255, 0, 255]);
        assert_eq!(canvas.pixel(16, 16), [0, 255, 0, 255]);
        assert_eq!(canvas.pixel(0, 0), [0, 0, 0, 0]);
    }

    #[test]
    fn rect_and_ellipse_clip() {
        let mut canvas = PaintCanvas::new(16, 16);
        canvas.rect(-4.0, -4.0, 8.0, 8.0, [0, 0, 255, 255]);
        assert_eq!(canvas.pixel(0, 0), [0, 0, 255, 255]);
        canvas.ellipse(8.0, 8.0, 4.0, 4.0, [255, 0, 255, 255]);
        assert_eq!(canvas.pixel(8, 8), [255, 0, 255, 255]);
        assert_eq!(canvas.pixel(15, 0), [0, 0, 0, 0]);
    }

    #[test]
    fn flood_fill_respects_border() {
        let mut canvas = PaintCanvas::new(8, 8);
        canvas.rect(0.0, 0.0, 8.0, 1.0, [0, 0, 0, 255]);
        canvas.rect(0.0, 4.0, 8.0, 1.0, [0, 0, 0, 255]);
        canvas.rect(0.0, 0.0, 1.0, 8.0, [0, 0, 0, 255]);
        canvas.rect(5.0, 0.0, 1.0, 8.0, [0, 0, 0, 255]);
        canvas.flood_fill(2, 2, [255, 0, 0, 255]);
        assert_eq!(canvas.pixel(2, 2), [255, 0, 0, 255]);
        assert_eq!(canvas.pixel(2, 0), [0, 0, 0, 255]);
    }

    #[test]
    fn eraser_clears_pixels() {
        let mut canvas = PaintCanvas::new(8, 8);
        canvas.rect(0.0, 0.0, 8.0, 8.0, [255, 0, 0, 255]);
        canvas.erase_line(0.0, 4.0, 7.0, 4.0, 1.0);
        assert_eq!(canvas.pixel(4, 4), [0, 0, 0, 0]);
        assert_eq!(canvas.pixel(4, 0), [255, 0, 0, 255]);
    }

    #[test]
    fn blend_alpha_and_clear() {
        let mut canvas = PaintCanvas::new(2, 2);
        canvas.rect(0.0, 0.0, 2.0, 2.0, [0, 0, 0, 255]);
        canvas.rect(0.0, 0.0, 2.0, 2.0, [255, 255, 255, 128]);
        let pixel = canvas.pixel(0, 0);
        assert!(pixel[0] > 120 && pixel[0] < 135, "半透明混合");
        canvas.clear();
        assert_eq!(canvas.pixel(0, 0), [0, 0, 0, 0]);
    }

    #[test]
    fn move_region_relocates_pixels_and_clears_source() {
        let mut canvas = PaintCanvas::new(8, 8);
        canvas.rect(0.0, 0.0, 2.0, 1.0, [255, 0, 0, 255]);
        canvas.move_region(0, 0, 2, 1, 3, 2);
        assert_eq!(canvas.pixel(0, 0), [0, 0, 0, 0], "原位应清空");
        assert_eq!(canvas.pixel(3, 2), [255, 0, 0, 255], "新位置应有像素");
    }

    #[test]
    fn move_region_clips_out_of_canvas() {
        let mut canvas = PaintCanvas::new(4, 4);
        canvas.rect(2.0, 2.0, 2.0, 2.0, [0, 255, 0, 255]);
        // 平移 (1,1)：区域 2x2 里只剩画布内的 1x1，其余越界丢弃。
        canvas.move_region(2, 2, 2, 2, 1, 1);
        assert_eq!(canvas.pixel(2, 2), [0, 0, 0, 0]);
        assert_eq!(canvas.pixel(3, 3), [0, 255, 0, 255]);
        assert_eq!(canvas.pixel(2, 3), [0, 0, 0, 0]);
    }

    #[test]
    fn move_region_off_canvas_drops_pixels() {
        let mut canvas = PaintCanvas::new(4, 4);
        canvas.rect(2.0, 2.0, 2.0, 2.0, [0, 255, 0, 255]);
        // 整块平移出画布：像素全部丢弃。
        canvas.move_region(2, 2, 2, 2, 2, 2);
        assert_eq!(canvas.pixel(3, 3), [0, 0, 0, 0]);
    }

    #[test]
    fn move_region_overwrites_destination() {
        let mut canvas = PaintCanvas::new(4, 1);
        canvas.rect(0.0, 0.0, 1.0, 1.0, [255, 0, 0, 255]);
        canvas.rect(2.0, 0.0, 1.0, 1.0, [0, 0, 255, 255]);
        // 红色移动到蓝色上方：覆盖写入，不做混合。
        canvas.move_region(0, 0, 1, 1, 2, 0);
        assert_eq!(canvas.pixel(2, 0), [255, 0, 0, 255]);
        assert_eq!(canvas.pixel(0, 0), [0, 0, 0, 0]);
    }

    #[test]
    fn erase_region_clears_and_clips() {
        let mut canvas = PaintCanvas::new(4, 4);
        canvas.rect(0.0, 0.0, 4.0, 4.0, [255, 0, 0, 255]);
        // 区域 (-2,1,4,1) 越界部分裁剪，界内 x 0..2 被清空。
        canvas.erase_region(-2, 1, 4, 1);
        assert_eq!(canvas.pixel(0, 1), [0, 0, 0, 0]);
        assert_eq!(canvas.pixel(1, 1), [0, 0, 0, 0]);
        assert_eq!(canvas.pixel(0, 0), [255, 0, 0, 255]);
        assert_eq!(canvas.pixel(3, 1), [255, 0, 0, 255]);
    }

    #[test]
    fn flip_x_mirrors_columns() {
        let mut canvas = PaintCanvas::new(4, 1);
        canvas.rect(0.0, 0.0, 1.0, 1.0, [255, 0, 0, 255]);
        canvas.rect(1.0, 0.0, 1.0, 1.0, [0, 255, 0, 255]);
        canvas.flip_x();
        // 镜像后 x=2 取原 x=1（绿），x=3 取原 x=0（红）。
        assert_eq!(canvas.pixel(0, 0), [0, 0, 0, 0], "左右镜像");
        assert_eq!(canvas.pixel(2, 0), [0, 255, 0, 255]);
        assert_eq!(canvas.pixel(3, 0), [255, 0, 0, 255]);
        // 偶数宽翻转两次应还原。
        canvas.flip_x();
        assert_eq!(canvas.pixel(0, 0), [255, 0, 0, 255]);
        assert_eq!(canvas.pixel(1, 0), [0, 255, 0, 255]);
    }

    #[test]
    fn flip_x_odd_width_keeps_center() {
        let mut canvas = PaintCanvas::new(3, 1);
        canvas.rect(1.0, 0.0, 1.0, 1.0, [0, 0, 255, 255]);
        canvas.flip_x();
        assert_eq!(canvas.pixel(1, 0), [0, 0, 255, 255], "奇数宽中列不动");
    }

    #[test]
    fn flip_y_mirrors_rows() {
        let mut canvas = PaintCanvas::new(1, 4);
        canvas.rect(0.0, 0.0, 1.0, 1.0, [255, 0, 0, 255]);
        canvas.rect(0.0, 3.0, 1.0, 1.0, [0, 255, 0, 255]);
        canvas.flip_y();
        assert_eq!(canvas.pixel(0, 0), [0, 255, 0, 255], "上下镜像");
        assert_eq!(canvas.pixel(0, 3), [255, 0, 0, 255]);
        assert_eq!(canvas.pixel(0, 1), [0, 0, 0, 0]);
    }

    #[test]
    fn rect_outline_draws_border_and_keeps_inner() {
        let mut canvas = PaintCanvas::new(8, 8);
        canvas.rect_outline(1.0, 1.0, 6.0, 6.0, 2.0, [255, 0, 0, 255]);
        assert_eq!(canvas.pixel(1, 1), [255, 0, 0, 255], "左上角在描边上");
        assert_eq!(canvas.pixel(6, 6), [255, 0, 0, 255], "右下角在描边上");
        // 内部 (3,3) 到 (4,4) 仍透明：描边不覆盖内部，也不清空已有内容。
        assert_eq!(canvas.pixel(3, 3), [0, 0, 0, 0]);
        assert_eq!(canvas.pixel(4, 4), [0, 0, 0, 0]);
    }

    #[test]
    fn rect_outline_keeps_background_inside() {
        let mut canvas = PaintCanvas::new(6, 6);
        canvas.rect(0.0, 0.0, 6.0, 6.0, [0, 255, 0, 255]);
        canvas.rect_outline(1.0, 1.0, 4.0, 4.0, 1.0, [255, 0, 0, 255]);
        assert_eq!(canvas.pixel(3, 3), [0, 255, 0, 255], "描边不破坏内部背景");
        assert_eq!(canvas.pixel(1, 1), [255, 0, 0, 255]);
    }

    #[test]
    fn ellipse_outline_draws_ring() {
        let mut canvas = PaintCanvas::new(16, 16);
        canvas.ellipse_outline(8.0, 8.0, 6.0, 6.0, 2.0, [255, 0, 255, 255]);
        assert_eq!(canvas.pixel(8, 3), [255, 0, 255, 255], "顶部圆环上有像素");
        assert_eq!(canvas.pixel(8, 8), [0, 0, 0, 0], "圆心是空的");
        // 退化：内半径收缩到 0 时整圆都是描边。
        let mut solid = PaintCanvas::new(8, 8);
        solid.ellipse_outline(4.0, 4.0, 2.0, 2.0, 3.0, [0, 255, 0, 255]);
        assert_eq!(solid.pixel(4, 4), [0, 255, 0, 255]);
    }

    #[test]
    fn paste_region_blends_and_clips() {
        let mut canvas = PaintCanvas::new(4, 2);
        canvas.rect(0.0, 0.0, 4.0, 2.0, [0, 0, 255, 255]);
        let patch = [255u8, 0, 0, 255, 255, 0, 0, 128, 255, 0, 0, 0];
        // 3x1 补丁贴在 (3,0)：最右一列越界被裁掉。
        assert!(canvas.paste_region(3, 0, 3, 1, &patch));
        assert_eq!(canvas.pixel(3, 0), [255, 0, 0, 255], "不透明像素覆盖");
        assert_eq!(canvas.pixel(0, 0), [0, 0, 255, 255], "其余保持蓝色");
        // 长度不匹配直接拒绝。
        assert!(!canvas.paste_region(0, 0, 2, 2, &patch));
        // 半透明像素按 source-over 混合。
        let mut soft = PaintCanvas::new(1, 1);
        assert!(soft.paste_region(0, 0, 1, 1, &[255, 255, 255, 128]));
        let pixel = soft.pixel(0, 0);
        assert!(pixel[3] > 120 && pixel[3] < 135, "半透明贴图 alpha 混合");
    }

    #[test]
    fn region_pixels_clips_to_canvas() {
        let mut canvas = PaintCanvas::new(4, 4);
        canvas.rect(0.0, 0.0, 2.0, 2.0, [255, 0, 0, 255]);
        let region = canvas.region_pixels(-1, -1, 4, 4);
        assert_eq!(region.len(), 4 * 4 * 4);
        // (0,0) 在区域坐标 (1,1)。
        let index = (4 + 1) * 4;
        assert_eq!(&region[index..index + 4], &[255, 0, 0, 255]);
        // 区域坐标 (0,0) 对应画布外，应为透明。
        assert_eq!(&region[0..4], &[0, 0, 0, 0]);
        // 空区域返回空。
        assert_eq!(canvas.region_pixels(0, 0, 0, 5).len(), 0);
    }
}

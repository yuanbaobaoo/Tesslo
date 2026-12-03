// 画板状态机：工具切换、拖拽会话、浮动选区、剪贴板、HSV 颜色与缩放常量。
//
// 只做纯状态与决策，不碰 DOM / wasm：指针事件由 PaintEditor 翻译成这里的
// 调用，返回值决定向 Rust 画板下发哪种操作。可被 node:test 直接单测。

/**
 * 画板编辑模式（位图已实现；矢量留给下一步）。
 */
export type PaintMode = 'bitmap' | 'vector';

/**
 * 画板工具（位图模式集合与顺序照官方 bit-* 工具表；吸管只从颜色面板进入）。
 */
export type PaintTool =
    | 'select'
    | 'brush'
    | 'eraser'
    | 'line'
    | 'rect'
    | 'ellipse'
    | 'text'
    | 'fill'
    | 'eyedropper';

/**
 * 需要拖拽预览的形状工具。
 */
export type ShapeTool = 'line' | 'rect' | 'ellipse';

/**
 * 画板坐标点。
 */
export interface PaintPoint {
    /**
     * X。
     */
    x: number;
    /**
     * Y。
     */
    y: number;
}

/**
 * 整数像素矩形（选区）。
 */
export interface PaintRect {
    /**
     * X。
     */
    x: number;
    /**
     * Y。
     */
    y: number;
    /**
     * 宽。
     */
    width: number;
    /**
     * 高。
     */
    height: number;
}

/**
 * 拖拽会话类型。
 */
export type DragKind = 'draw' | 'marquee' | 'move' | 'none';

/**
 * 拖拽结束的结论：告诉调用方发生了什么。
 */
export interface DragResult {
    /**
     * 会话类型。
     */
    kind: DragKind;
    /**
     * Marquee 结束时的选区；move 结束时是移动后的选区；其余为 null。
     */
    rect: PaintRect | null;
    /**
     * 是否实际改动过像素（draw/move 为真，点击取消选区为假）。
     */
    changed: boolean;
    /**
     * 拖拽起点（画板坐标）。
     */
    from: PaintPoint;
    /**
     * 拖拽终点（画板坐标）。
     */
    to: PaintPoint;
}

/**
 * 重做栈上限（与 Rust 侧撤销快照同量级）。
 */
const REDO_LIMIT = 12;

/**
 * 画布缩放档位：默认 100%（对齐官方 resetZoom 的 0.5 paper = 位图 1x）。
 */
export const ZOOM_RESET = 1;
/**
 * 每次缩放步长（对齐官方 ZOOM_INCREMENT = 0.5 paper = 位图 1x）。
 */
export const ZOOM_STEP = 1;
/**
 * 最小缩放（对齐官方 OUTERMOST_ZOOM_LEVEL = 0.333 paper → 位图 2/3）。
 */
export const ZOOM_MIN = 2 / 3;
/**
 * 从最小档再放大的补偿步长（官方：0.5 - 0.333 paper → 位图 1/3）。
 */
export const ZOOM_STEP_FROM_MIN = 1 / 3;
/**
 * 滚轮缩放步长（官方无滚轮缩放；本分支自定较小步进）。
 */
export const ZOOM_WHEEL_STEP = 0.125;
/**
 * 画布最大缩放（防止放大到不可用）。
 */
export const ZOOM_MAX = 8;
/**
 * 连续粘贴的错开距离（对齐官方 pasteOffset 逐次递增的摆放语义）。
 */
export const PASTE_OFFSET_STEP = 15;

/**
 * HSV 颜色（0..100 刻度，官方取色器口径）。
 */
export interface HsvColor {
    /**
     * 色相（0..100，官方把 0..360 度压缩到 0..100）。
     */
    hue: number;
    /**
     * 饱和度（0..100）。
     */
    saturation: number;
    /**
     * 亮度（0..100）。
     */
    brightness: number;
}

/**
 * 浮动选区：已从底图抬起、可整体拖动的像素块。
 */
export interface FloatingSelection {
    /**
     * RGBA 像素。
     */
    pixels: Uint8ClampedArray;
    /**
     * 像素块宽。
     */
    width: number;
    /**
     * 像素块高。
     */
    height: number;
    /**
     * 左上角画布坐标 X。
     */
    x: number;
    /**
     * 左上角画布坐标 Y。
     */
    y: number;
}

/**
 * 剪贴板里的一份像素（跨造型粘贴用，模块级持有）。
 */
interface ClipboardImage {
    /**
     * RGBA 像素。
     */
    pixels: Uint8ClampedArray;
    /**
     * 像素块宽。
     */
    width: number;
    /**
     * 像素块高。
     */
    height: number;
}

/**
 * 官方字体清单（scratch-paint lib/fonts.js；CJK 官方走 CDN，本分支离线用系统字体兜底）。
 */
export interface PaintFontOption {
    /**
     * 字体 ID（官方 Fonts 枚举名）。
     */
    id: string;
    /**
     * 下拉显示名（官方 getFontName：CJK 显示本地化名）。
     */
    label: string;
    /**
     * Canvas fillText / CSS 用的 font-family 栈。
     */
    family: string;
}

/**
 * 默认字体（官方 font reducer 初始值 Sans Serif）。
 */
export const DEFAULT_PAINT_FONT: PaintFontOption = {
    id: 'SANS_SERIF',
    label: 'Sans Serif',
    family: '"Sans Serif", "Helvetica Neue", Helvetica, Arial, sans-serif'
};

/**
 * 字体下拉清单：Latin 六款官方字体已打包 @font-face；CJK 保留官方名称、退回系统字体。
 */
export const PAINT_FONT_OPTIONS: ReadonlyArray<PaintFontOption> = [
    DEFAULT_PAINT_FONT,
    {id: 'SERIF', label: 'Serif', family: '"Serif", Georgia, "Times New Roman", serif'},
    {id: 'HANDWRITING', label: 'Handwriting', family: '"Handwriting", cursive'},
    {id: 'MARKER', label: 'Marker', family: '"Marker", cursive'},
    {id: 'CURLY', label: 'Curly', family: '"Curly", cursive'},
    {id: 'PIXEL', label: 'Pixel', family: '"Pixel", monospace'},
    {
        id: 'CHINESE',
        label: '中文',
        family: '"Microsoft YaHei", "微软雅黑", "PingFang SC", STXihei, "华文细黑", sans-serif'
    },
    {
        id: 'JAPANESE',
        label: '日本語',
        family: '"Hiragino Kaku Gothic Pro", "ヒラギノ角ゴ Pro W3", Osaka, "メイリオ", Meiryo, "MS PGothic", "ＭＳ Ｐゴシック", sans-serif'
    },
    {
        id: 'KOREAN',
        label: '한국어',
        family: '"Malgun Gothic", "Apple SD Gothic Neo", sans-serif'
    }
];

/**
 * 按 ID 取字体选项；未知 ID 退回 Sans Serif（与官方 getFontStyle 兜底一致）。
 *
 * @param id - 字体 ID。
 * @returns 字体选项。
 */
export const paintFontOptionOf = (id: string): PaintFontOption =>
    PAINT_FONT_OPTIONS.find(option => option.id === id) ?? DEFAULT_PAINT_FONT;

/**
 * 模块级剪贴板：造型/画板实例切换后仍可粘贴（跨造型粘贴）。
 */
let clipboardImage: ClipboardImage | null = null;

/**
 * 当前剪贴板是否为空。
 */
export const isPaintClipboardEmpty = (): boolean => clipboardImage === null;

/**
 * 写入剪贴板像素。
 *
 * @param pixels - RGBA 像素。
 * @param width - 像素块宽。
 * @param height - 像素块高。
 */
export const setPaintClipboard = (
    pixels: Uint8ClampedArray,
    width: number,
    height: number
): void => {
    clipboardImage = {pixels, width, height};
};

/**
 * 读取剪贴板像素（引用共享，调用方不得改写）。
 *
 * @returns 剪贴板像素；空返回 null。
 */
export const getPaintClipboard = (): ClipboardImage | null => clipboardImage;

/**
 * HSV（官方 0..100 刻度）转 #rrggbb。
 *
 * @param hue - 色相 0..100。
 * @param saturation - 饱和度 0..100。
 * @param brightness - 亮度 0..100。
 * @returns #rrggbb 颜色串。
 */
export const hsvToHex = (hue: number, saturation: number, brightness: number): string => {
    // 官方口径：0..100 的色相映射回 0..360 度再走标准 HSV→RGB。
    const hDegrees = (((hue % 100) + 100) % 100) * 3.6;
    const s = Math.min(100, Math.max(0, saturation)) / 100;
    const v = Math.min(100, Math.max(0, brightness)) / 100;
    const chroma = v * s;
    const sector = Math.floor(hDegrees / 60) % 6;
    const remainder = hDegrees / 60 - Math.floor(hDegrees / 60);
    const second = chroma * (1 - Math.abs(remainder - 1));
    const base: [number, number, number] =
        sector === 0
            ? [chroma, second, 0]
            : sector === 1
              ? [second, chroma, 0]
              : sector === 2
                ? [0, chroma, second]
                : sector === 3
                  ? [0, second, chroma]
                  : sector === 4
                    ? [second, 0, chroma]
                    : [chroma, 0, second];
    const offset = v - chroma;
    const hex = base
        .map(channel => Math.round((channel + offset) * 255))
        .map(channel => channel.toString(16).padStart(2, '0'))
        .join('');
    return `#${hex}`;
};

/**
 * #rrggbb 转 HSV（官方 0..100 刻度）。
 *
 * @param hex - #rrggbb（大小写均可）。
 * @returns HSV 分量；非法输入返回 null。
 */
export const hexToHsv = (hex: string): HsvColor | null => {
    const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
    if (match === null || match[1] === undefined) {
        return null;
    }
    const value = Number.parseInt(match[1], 16);
    const red = ((value >> 16) & 0xff) / 255;
    const green = ((value >> 8) & 0xff) / 255;
    const blue = (value & 0xff) / 255;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;
    let hue = 0;
    if (delta > 0) {
        if (max === red) {
            hue = ((green - blue) / delta) % 6;
        } else if (max === green) {
            hue = (blue - red) / delta + 2;
        } else {
            hue = (red - green) / delta + 4;
        }
        hue = (hue / 6 + 1) % 1;
    }
    return {
        hue: hue * 100,
        saturation: max <= 0 ? 0 : (delta / max) * 100,
        brightness: max * 100
    };
};

/**
 * 位图透明填充：把与起点同色的连续区域置为全透明（等价擦除）。
 *
 * 官方 scratch-paint 的透明填充即「用透明色油漆桶」，Rust 画板把 alpha 0 视为不落笔， 因此在编辑器侧对像素副本做一次四邻域洪水填充，再整体 paintLoad 回写。
 *
 * @param pixels - RGBA 交错像素（原地改写）。
 * @param width - 像素宽。
 * @param height - 像素高。
 * @param x - 起点 X（画板像素）。
 * @param y - 起点 Y（画板像素）。
 * @returns 是否有像素被擦除（起点越界或已透明时为 false）。
 */
export function eraseFloodFillPixels(
    pixels: Uint8ClampedArray,
    width: number,
    height: number,
    x: number,
    y: number
): boolean {
    const startX = Math.floor(x);
    const startY = Math.floor(y);
    if (startX < 0 || startY < 0 || startX >= width || startY >= height) {
        return false;
    }
    const seedIndex = startY * width + startX;
    const seedOffset = seedIndex * 4;
    const seedRed = pixels[seedOffset] ?? 0;
    const seedGreen = pixels[seedOffset + 1] ?? 0;
    const seedBlue = pixels[seedOffset + 2] ?? 0;
    const seedAlpha = pixels[seedOffset + 3] ?? 0;
    // 起点已经透明：擦除无意义（也避免把全透明区域当成种子反复入队）。
    if (seedAlpha === 0) {
        return false;
    }
    const total = width * height;
    const visited = new Uint8Array(total);
    const queue = new Int32Array(total);
    let head = 0;
    let tail = 0;
    queue[tail++] = seedIndex;
    visited[seedIndex] = 1;
    let changed = false;
    while (head < tail) {
        const index = queue[head++] ?? 0;
        const offset = index * 4;
        if (
            pixels[offset] !== seedRed ||
            pixels[offset + 1] !== seedGreen ||
            pixels[offset + 2] !== seedBlue ||
            pixels[offset + 3] !== seedAlpha
        ) {
            continue;
        }
        pixels[offset] = 0;
        pixels[offset + 1] = 0;
        pixels[offset + 2] = 0;
        pixels[offset + 3] = 0;
        changed = true;
        const px = index % width;
        const py = (index - px) / width;
        // 四邻域：越界与已访问都跳过，避免重复入队。
        if (px > 0 && visited[index - 1] === 0) {
            visited[index - 1] = 1;
            queue[tail++] = index - 1;
        }
        if (px < width - 1 && visited[index + 1] === 0) {
            visited[index + 1] = 1;
            queue[tail++] = index + 1;
        }
        if (py > 0 && visited[index - width] === 0) {
            visited[index - width] = 1;
            queue[tail++] = index - width;
        }
        if (py < height - 1 && visited[index + width] === 0) {
            visited[index + width] = 1;
            queue[tail++] = index + width;
        }
    }
    return changed;
}

/**
 * 画板导出交给宿主落盘的载荷（覆盖 PNG 或追加新造型）。
 */
export interface PaintApplyPayload {
    /**
     * 画板导出的 PNG 字节。
     */
    bytes: ArrayBuffer;
    /**
     * True：覆盖 `md5ext` 指向的原素材；false：追加为新造型。 replace 转换载荷不带本字段（宿主按 replace 分支处理）；缺省按 false。
     */
    overwrite?: boolean;
    /**
     * 覆盖模式下的原素材名；追加模式为空。
     */
    md5ext?: string;
    /**
     * 'vector'：矢量导出（此时 svg 必填，bytes 可为空）；缺省为位图。
     */
    format?: 'bitmap' | 'vector';
    /**
     * 矢量 SVG 文本（format === 'vector' 时必填）。
     */
    svg?: string;
    /**
     * 追加为新造型时的显示名（上传=文件名去扩展名，随机/库=素材名）；缺省回退 造型N/背景N。
     */
    name?: string;
    /**
     * 矢量导出口径的旋转中心 X（素材像素单位）；位图缺省 240 / 180。
     */
    rotationCenterX?: number;
    /**
     * 矢量导出口径的旋转中心 Y（素材像素单位）。
     */
    rotationCenterY?: number;
    /**
     * True：以载荷数据整体替换当前造型条目（换 md5ext 与 dataFormat，条目位置不变）。 位图↔矢量转换专用；缺省走 overwrite/md5ext 的覆盖或追加语义。
     */
    replace?: boolean;
    /**
     * 素材位图分辨率（官方 2x 位图为 2；replace 转换必带，缺省由宿主按格式推断）。
     */
    bitmapResolution?: number;
}

/**
 * 画板状态机。
 *
 * 持有当前工具、拖拽会话与选区；移动走「浮动选区」模型（先从底图抬起， 拖动只改浮块坐标，落定时由调用方一次性贴回），对齐官方位图选择行为并 消除旧增量 move_region
 * 的残留痕迹缺陷。重做栈存像素快照（Rust 只管撤销）。
 */
export class PaintEngine {
    /**
     * 当前编辑模式（恒为 bitmap，矢量是下一步）。
     */
    public mode: PaintMode = 'bitmap';
    /**
     * 当前工具。
     */
    public tool: PaintTool = 'brush';
    /**
     * 上一个取色工具（吸管用完切回）。
     */
    public previousTool: PaintTool = 'brush';
    /**
     * 当前选区；null 表示没有。
     */
    public selection: PaintRect | null = null;
    /**
     * 浮动选区（已从底图抬起的像素块）；null 表示没有。
     */
    public floating: FloatingSelection | null = null;
    /**
     * 进行中的拖拽类型；'none' 表示空闲。
     */
    public dragKind: DragKind = 'none';
    /**
     * 是否在本次拖拽里改动过像素。
     */
    public dragChanged = false;
    /**
     * 拖拽起点（画板坐标）。
     */
    private dragStart: PaintPoint = {x: 0, y: 0};
    /**
     * 上一次事件点（画板坐标）。
     */
    private dragLast: PaintPoint = {x: 0, y: 0};
    /**
     * Move 会话已落盘的整数位移。
     */
    private moveApplied: PaintPoint = {x: 0, y: 0};
    /**
     * 连续粘贴次数（每次错开一格，选区重新拉出时清零）。
     */
    private pasteCount = 0;
    /**
     * TS 侧重做栈（像素快照，后进先出）。
     */
    private redoStack: Uint8ClampedArray[] = [];

    /**
     * 切换工具；吸管记录来源工具，其余清掉选区。
     *
     * @param tool - 目标工具。
     */
    public setTool(tool: PaintTool): void {
        if (tool === this.tool) {
            return;
        }
        if (tool === 'eyedropper') {
            this.previousTool = this.tool === 'eyedropper' ? this.previousTool : this.tool;
        } else {
            this.selection = null;
            this.previousTool = tool;
        }
        this.tool = tool;
        this.dragKind = 'none';
    }

    /**
     * 吸管取色完成后切回上一个工具。
     *
     * @returns 切回的工具；无法切回时为 null。
     */
    public finishEyedropper(): PaintTool | null {
        if (this.tool !== 'eyedropper') {
            return null;
        }
        const restored = this.previousTool === 'eyedropper' ? 'brush' : this.previousTool;
        this.tool = restored;
        this.previousTool = restored;
        return restored;
    }

    /**
     * 开始一次拖拽：决定会话类型。
     *
     * @param point - 画板坐标。
     * @returns 会话类型（'none' 表示该工具不拖拽，走点击逻辑）。
     */
    public beginDrag(point: PaintPoint): DragKind {
        this.dragStart = point;
        this.dragLast = point;
        this.dragChanged = false;
        this.moveApplied = {x: 0, y: 0};
        if (this.tool === 'select') {
            // 点在选区/浮块内 → 移动；否则重新拉选区（浮块由调用方在
            // 开新选区前落定）。
            const bounds = this.activeBounds();
            if (bounds !== null && pointInRect(point, bounds)) {
                this.dragKind = 'move';
                return 'move';
            }
            this.selection = null;
            this.dragKind = 'marquee';
            return 'marquee';
        }
        if (this.tool === 'brush' || this.tool === 'eraser') {
            this.dragKind = 'draw';
            return 'draw';
        }
        // 直线/矩形/椭圆也走拖拽会话：预览由调用方画，松手落笔。
        if (this.tool === 'line' || this.tool === 'rect' || this.tool === 'ellipse') {
            this.dragKind = 'draw';
            return 'draw';
        }
        this.dragKind = 'none';
        return 'none';
    }

    /**
     * 选区或浮块的当前边界（移动起点判定用）。
     *
     * @returns 整数矩形；两者皆无返回 null。
     */
    public activeBounds(): PaintRect | null {
        if (this.floating !== null) {
            return {
                x: this.floating.x,
                y: this.floating.y,
                width: this.floating.width,
                height: this.floating.height
            };
        }
        return this.selection === null ? null : {...this.selection};
    }

    /**
     * 把选区内容抬成浮动选区（调用方先从 Rust 底图擦除该区域）。
     *
     * @param pixels - 抬起的 RGBA 像素。
     * @param width - 像素块宽。
     * @param height - 像素块高。
     */
    public liftSelection(pixels: Uint8ClampedArray, width: number, height: number): void {
        const bounds = this.selection;
        if (bounds === null || width <= 0 || height <= 0) {
            return;
        }
        this.floating = {pixels, width, height, x: bounds.x, y: bounds.y};
    }

    /**
     * 平移浮动选区（仅改坐标，不碰像素）。
     *
     * @param step - 本次整数位移。
     */
    public moveFloating(step: PaintPoint): void {
        if (this.floating === null) {
            return;
        }
        this.floating = {
            ...this.floating,
            x: this.floating.x + step.x,
            y: this.floating.y + step.y
        };
    }

    /**
     * 落定浮动选区：返回像素块让调用方贴回底图，并清掉选区。
     *
     * @returns 浮动选区数据；无浮块返回 null。
     */
    public commitFloating(): FloatingSelection | null {
        const floating = this.floating;
        this.floating = null;
        this.selection = null;
        return floating;
    }

    /**
     * 丢弃浮动选区（底图已提前擦除，丢弃即删除内容）。
     */
    public discardFloating(): void {
        this.floating = null;
        this.selection = null;
    }

    /**
     * 从剪贴板粘贴一份新的浮动选区（连续粘贴逐次错开）。
     *
     * @param canvasWidth - 画布宽（限位用）。
     * @param canvasHeight - 画布高。
     * @returns 是否粘贴成功（剪贴板为空返回 false）。
     */
    public pasteFromClipboard(canvasWidth: number, canvasHeight: number): boolean {
        const clipboard = getPaintClipboard();
        if (clipboard === null) {
            return false;
        }
        this.pasteCount += 1;
        const offset = this.pasteCount * PASTE_OFFSET_STEP;
        const x = Math.min(offset, Math.max(0, canvasWidth - clipboard.width));
        const y = Math.min(offset, Math.max(0, canvasHeight - clipboard.height));
        this.floating = {
            pixels: clipboard.pixels.slice(),
            width: clipboard.width,
            height: clipboard.height,
            x,
            y
        };
        this.selection = {x, y, width: clipboard.width, height: clipboard.height};
        return true;
    }

    /**
     * 复制当前浮动选区/选区内容进剪贴板（像素由调用方提供）。
     *
     * @param pixels - RGBA 像素。
     * @param width - 像素块宽。
     * @param height - 像素块高。
     */
    public copySelectionToClipboard(
        pixels: Uint8ClampedArray,
        width: number,
        height: number
    ): void {
        setPaintClipboard(pixels, width, height);
        this.pasteCount = 0;
    }

    /**
     * 推进拖拽。
     *
     * @param point - 画板坐标。
     * @returns Move 会话返回本次应平移的整数步长；其余返回 null。
     */
    public updateDrag(point: PaintPoint): PaintPoint | null {
        if (this.dragKind === 'none') {
            return null;
        }
        if (point.x !== this.dragLast.x || point.y !== this.dragLast.y) {
            this.dragChanged = true;
        }
        this.dragLast = point;
        if (this.dragKind !== 'move') {
            return null;
        }
        // 用整数累计消除逐帧取整漂移。
        const totalX = Math.round(this.dragLast.x - this.dragStart.x);
        const totalY = Math.round(this.dragLast.y - this.dragStart.y);
        const step = {x: totalX - this.moveApplied.x, y: totalY - this.moveApplied.y};
        this.moveApplied = {x: totalX, y: totalY};
        return step;
    }

    /**
     * 结束拖拽。
     *
     * @returns 会话结论；空闲时返回 null。
     */
    public endDrag(): DragResult | null {
        if (this.dragKind === 'none') {
            return null;
        }
        const kind = this.dragKind;
        const changed = this.dragChanged;
        let rect: PaintRect | null = null;
        if (kind === 'marquee') {
            rect = this.normalizeRect(this.dragStart, this.dragLast);
            // 太小的拖拽视为点击：不保留选区。
            this.selection = rect.width >= 2 && rect.height >= 2 ? rect : null;
            rect = this.selection === null ? null : {...this.selection};
            if (this.selection !== null) {
                // 重新拉选区后，连续粘贴偏移清零。
                this.pasteCount = 0;
            }
        } else if (kind === 'move') {
            // 有浮块用浮块当前位置；纯选区（未抬起像素）按累计位移平移边界。
            rect =
                this.floating !== null
                    ? {
                          x: this.floating.x,
                          y: this.floating.y,
                          width: this.floating.width,
                          height: this.floating.height
                      }
                    : this.selection === null
                      ? null
                      : {
                            x: this.selection.x + this.moveApplied.x,
                            y: this.selection.y + this.moveApplied.y,
                            width: this.selection.width,
                            height: this.selection.height
                        };
            this.selection = rect === null ? null : {...rect};
        }
        this.dragKind = 'none';
        return {kind, rect, changed, from: {...this.dragStart}, to: {...this.dragLast}};
    }

    /**
     * 取消进行中的拖拽（指针中断）：结束会话，状态与 endDrag 一致。
     */
    public cancelDrag(): void {
        if (this.dragKind === 'none') {
            return;
        }
        if (this.dragKind === 'marquee') {
            // 未完成的拉选：不保留。
            this.selection = null;
        } else if (this.dragKind === 'move') {
            const bounds =
                this.floating !== null
                    ? {
                          x: this.floating.x,
                          y: this.floating.y,
                          width: this.floating.width,
                          height: this.floating.height
                      }
                    : this.selection === null
                      ? null
                      : {
                            x: this.selection.x + this.moveApplied.x,
                            y: this.selection.y + this.moveApplied.y,
                            width: this.selection.width,
                            height: this.selection.height
                        };
            this.selection = bounds === null ? null : {...bounds};
        }
        this.dragKind = 'none';
    }

    /**
     * 当前正在拉的选区（marquee 拖拽中）。
     *
     * @returns 归一化矩形；不在 marquee 会话时返回 null。
     */
    public activeMarquee(): PaintRect | null {
        return this.dragKind === 'marquee'
            ? this.normalizeRect(this.dragStart, this.dragLast)
            : null;
    }

    /**
     * 当前拖拽起点（形状预览用）。
     *
     * @returns 画板坐标。
     */
    public get dragFrom(): PaintPoint {
        return {...this.dragStart};
    }

    /**
     * 当前拖拽终点（形状预览用）。
     *
     * @returns 画板坐标。
     */
    public get dragTo(): PaintPoint {
        return {...this.dragLast};
    }

    /**
     * 当前选区边界（优先浮块实际位置）。
     *
     * @returns 选区副本；无选区返回 null。
     */
    public currentSelection(): PaintRect | null {
        const bounds = this.activeBounds();
        return bounds === null ? null : bounds;
    }

    /**
     * 清掉选区（点击外部 / Esc / 删除后）。
     */
    public clearSelection(): void {
        this.selection = null;
    }

    /**
     * 新增一笔绘制：TS 侧重做栈作废。
     */
    public clearRedo(): void {
        this.redoStack = [];
    }

    /**
     * 会话复位：造型切换时清掉选区、浮块、拖拽状态、连续粘贴偏移与重做栈。
     */
    public resetSession(): void {
        this.selection = null;
        this.floating = null;
        this.dragKind = 'none';
        this.pasteCount = 0;
        this.redoStack = [];
    }

    /**
     * 压入一份重做快照（撤销成功前调）。
     *
     * @param snapshot - 撤销前的画板像素。
     */
    public pushRedo(snapshot: Uint8ClampedArray): void {
        this.redoStack.push(snapshot);
        if (this.redoStack.length > REDO_LIMIT) {
            this.redoStack.shift();
        }
    }

    /**
     * 弹出一份重做快照。
     *
     * @returns 快照；栈空返回 null。
     */
    public popRedo(): Uint8ClampedArray | null {
        return this.redoStack.pop() ?? null;
    }

    /**
     * 重做栈是否为空。
     */
    public get redoEmpty(): boolean {
        return this.redoStack.length === 0;
    }

    /**
     * 把两点归一化成整数矩形（含 1px 最小尺寸）。
     *
     * @param a - 点 A。
     * @param b - 点 B。
     * @returns 整数矩形。
     */
    private normalizeRect(a: PaintPoint, b: PaintPoint): PaintRect {
        const x = Math.round(Math.min(a.x, b.x));
        const y = Math.round(Math.min(a.y, b.y));
        const width = Math.max(1, Math.round(Math.max(a.x, b.x)) - x);
        const height = Math.max(1, Math.round(Math.max(a.y, b.y)) - y);
        return {x, y, width, height};
    }
}

/**
 * 点是否在矩形内（含边界）。
 *
 * @param point - 点。
 * @param rect - 矩形。
 * @returns 是否命中。
 */
export const pointInRect = (point: PaintPoint, rect: PaintRect): boolean =>
    point.x >= rect.x &&
    point.x < rect.x + rect.width &&
    point.y >= rect.y &&
    point.y < rect.y + rect.height;

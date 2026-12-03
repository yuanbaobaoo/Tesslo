// 位图渐变：位图选区颜色映射（master getColorsFromSelection 的 bitmap 分支）、
// 洪水填充遮罩、遮罩式渐变合成（master bitmap.js 的 _paperColorToCanvasStyle 与
// bit-tools/fill-tool.js 的 source-in 蒙版口径）。
//
// 位图端不保留渐变元数据：绘制完成后渐变即像素，选区读回只能区分「单一颜色 /
// 多色 MIXED / 透明」。master 读回的是尚未提交到画布的 paper.Item（stroke 当
// fill、描边宽 0 的规则），本模块的 readBitmapColorState 保留这套映射，供选区
// 读回与单测共用。
//
// 纯函数（颜色映射、洪水填充遮罩、包围盒、取样、十六进制→rgba）不依赖 DOM，
// node:test 直接覆盖；画布合成函数只在浏览器里调用。

import type {PaintPoint, PaintRect} from '../paint-engine.ts';
import {
    GRADIENT_MIXED,
    buildGradientStops,
    createGradientGeometry,
    type GradientGeometrySpec,
    type GradientType
} from '../vector/gradient.ts';

/**
 * 位图颜色条目：master `getColorsFromSelection` 里 paper.Item 的颜色投影。
 */
export interface BitmapColorItem {
    /**
     * 填充主色（null = 透明）。
     */
    fillColor: string | null;
    /**
     * 填充次色（null = 透明）。
     */
    fillColor2: string | null;
    /**
     * 填充渐变类型。
     */
    fillGradientType: GradientType;
    /**
     * 轮廓主色（null = 无描边）。
     */
    strokeColor: string | null;
    /**
     * 轮廓次色（null = 透明）。
     */
    strokeColor2: string | null;
    /**
     * 轮廓渐变类型。
     */
    strokeGradientType: GradientType;
    /**
     * 描边宽度（画板单位）。
     */
    strokeWidth: number;
}

/**
 * 位图面板颜色状态（master bitmapMode 返回的 fillColor/fillColor2/fillGradientType/thickness）。
 */
export interface BitmapPanelColorState {
    /**
     * 面板主色；GRADIENT_MIXED 为多值，null 为透明。
     */
    fillColor: string | null | typeof GRADIENT_MIXED;
    /**
     * 面板次色；GRADIENT_MIXED 为多值，null 为透明。
     */
    fillColor2: string | null | typeof GRADIENT_MIXED;
    /**
     * 面板渐变类型。
     */
    fillGradientType: GradientType;
    /**
     * 线宽（位图编辑器用；无描边或取不到为 null）。
     */
    thickness: number | null;
}

/**
 * 单个条目的位图填充状态（stroke 当 fill、描边宽 0 回落 solid）。
 *
 * @param item - 颜色条目。
 * @returns 该项的填充主色/次色/类型。
 */
function bitmapFillStateOf(item: BitmapColorItem): {
    color1: string | null;
    color2: string | null;
    type: GradientType;
} {
    let color1 = item.fillColor;
    let color2 = item.fillColor2;
    let type = item.fillColor === null ? 'solid' : item.fillGradientType;
    if (item.strokeColor !== null) {
        // 位图模式：轮廓色当填充色返回（master 的 bitmapMode 分支）。
        color1 = item.strokeColor;
        color2 = item.strokeColor2;
        type = item.strokeGradientType;
        if (item.strokeWidth <= 0) {
            // 0 宽描边不可见：主色按透明、类型回落 solid；次色保留（用户重开渐变时恢复）。
            color1 = null;
            type = 'solid';
        }
    }
    if (color1 === null && color2 === null) {
        type = 'solid';
    }
    return {color1, color2, type};
}

/**
 * 位图选区颜色读取（master `getColorsFromSelection(selectedItems, true)`）： 多选颜色不一致 → 两色 MIXED；渐变类型不一致 → 类型回落
 * solid 且两色 MIXED； 0 宽描边按 solid 且主色为透明、次色保留。
 *
 * @param items - 颜色条目（顺序与选中集一致）。
 * @param zoom - 画布缩放（thickness = strokeWidth / zoom；缺省 1）。
 * @returns 面板显示状态。
 */
export function readBitmapColorState(
    items: readonly BitmapColorItem[],
    zoom = 1
): BitmapPanelColorState {
    if (items.length === 0) {
        return {fillColor: null, fillColor2: null, fillGradientType: 'solid', thickness: null};
    }
    const firstItem = items[0] as BitmapColorItem;
    const first = bitmapFillStateOf(firstItem);
    let color1: string | null | typeof GRADIENT_MIXED = first.color1;
    let color2: string | null | typeof GRADIENT_MIXED = first.color2;
    let type = first.type;
    let thickness: number | null = firstItem.strokeWidth > 0 ? firstItem.strokeWidth / zoom : null;
    for (const item of items.slice(1)) {
        const state = bitmapFillStateOf(item);
        if (state.color1 !== color1) {
            color1 = GRADIENT_MIXED;
        }
        if (state.color2 !== color2) {
            color2 = GRADIENT_MIXED;
        }
        if (state.type !== type) {
            type = 'solid';
            color1 = GRADIENT_MIXED;
            color2 = GRADIENT_MIXED;
        }
        const itemThickness = item.strokeWidth > 0 ? item.strokeWidth / zoom : null;
        if (itemThickness !== thickness) {
            thickness = null;
        }
    }
    return {fillColor: color1, fillColor2: color2, fillGradientType: type, thickness};
}

/**
 * 洪水填充遮罩：从起点取同色（含 alpha）四邻域连通区域，返回逐像素遮罩与包围盒。
 *
 * 与 `eraseFloodFillPixels` 的区别：这里把透明区域也视作可匹配的颜色（透明种子可被 填色），且不修改原像素。
 *
 * @param data - RGBA 交错像素。
 * @param width - 像素宽。
 * @param height - 像素高。
 * @param x - 起点 X（像素坐标，可含小数，向下取整）。
 * @param y - 起点 Y。
 * @returns 遮罩（1 = 命中）与命中包围盒；起点越界返回空遮罩。
 */
export function floodFillMask(
    data: Uint8ClampedArray,
    width: number,
    height: number,
    x: number,
    y: number
): {mask: Uint8Array; bounds: PaintRect | null} {
    const mask = new Uint8Array(width * height);
    const startX = Math.floor(x);
    const startY = Math.floor(y);
    if (startX < 0 || startY < 0 || startX >= width || startY >= height) {
        return {mask, bounds: null};
    }
    const seedIndex = startY * width + startX;
    const seedOffset = seedIndex * 4;
    const seedRed = data[seedOffset] ?? 0;
    const seedGreen = data[seedOffset + 1] ?? 0;
    const seedBlue = data[seedOffset + 2] ?? 0;
    const seedAlpha = data[seedOffset + 3] ?? 0;
    const matches = (index: number): boolean => {
        const offset = index * 4;
        return (
            data[offset] === seedRed &&
            data[offset + 1] === seedGreen &&
            data[offset + 2] === seedBlue &&
            data[offset + 3] === seedAlpha
        );
    };
    const visited = new Uint8Array(width * height);
    const queue = new Int32Array(width * height);
    let head = 0;
    let tail = 0;
    queue[tail++] = seedIndex;
    visited[seedIndex] = 1;
    while (head < tail) {
        const index = queue[head++] ?? 0;
        if (!matches(index)) {
            continue;
        }
        mask[index] = 1;
        const px = index % width;
        const py = (index - px) / width;
        // 四邻域：越界、已访问与颜色不匹配都跳过。
        const neighbors = [
            px > 0 ? index - 1 : -1,
            px < width - 1 ? index + 1 : -1,
            py > 0 ? index - width : -1,
            py < height - 1 ? index + width : -1
        ];
        for (const neighbor of neighbors) {
            if (neighbor < 0 || visited[neighbor] === 1 || !matches(neighbor)) {
                continue;
            }
            visited[neighbor] = 1;
            queue[tail++] = neighbor;
        }
    }
    return {mask, bounds: maskBounds(mask, width, height)};
}

/**
 * 遮罩的非透明包围盒（对应 master `getHitBounds` 的裁边）。
 *
 * @param mask - 逐像素遮罩（非 0 = 命中）。
 * @param width - 像素宽。
 * @param height - 像素高。
 * @returns 命中包围盒；空遮罩返回 null。
 */
export function maskBounds(mask: Uint8Array, width: number, height: number): PaintRect | null {
    let top = 0;
    let bottom = height;
    let left = 0;
    let right = width;
    const rowBlank = (y: number): boolean => {
        for (let x = 0; x < width; x += 1) {
            if ((mask[y * width + x] ?? 0) !== 0) {
                return false;
            }
        }
        return true;
    };
    const columnBlank = (x: number, from: number, to: number): boolean => {
        for (let y = from; y < to; y += 1) {
            if ((mask[y * width + x] ?? 0) !== 0) {
                return false;
            }
        }
        return true;
    };
    while (top < bottom && rowBlank(top)) {
        top += 1;
    }
    while (bottom - 1 > top && rowBlank(bottom - 1)) {
        bottom -= 1;
    }
    while (left < right && columnBlank(left, top, bottom)) {
        left += 1;
    }
    while (right - 1 > left && columnBlank(right - 1, top, bottom)) {
        right -= 1;
    }
    if (top >= bottom || left >= right) {
        return null;
    }
    return {x: left, y: top, width: right - left, height: bottom - top};
}

/**
 * 画布 alpha 内容的包围盒（画笔遮罩等整幅画布的裁边）。
 *
 * @param canvas - 画布。
 * @returns 命中包围盒；空白返回 null。
 */
export function canvasAlphaBounds(canvas: HTMLCanvasElement): PaintRect | null {
    const context = canvas.getContext('2d');
    if (context === null) {
        return null;
    }
    const {data, width, height} = context.getImageData(0, 0, canvas.width, canvas.height);
    let top = 0;
    let bottom = height;
    let left = 0;
    let right = width;
    const rowBlank = (y: number): boolean => {
        for (let x = 0; x < width; x += 1) {
            if ((data[(y * width + x) * 4 + 3] ?? 0) !== 0) {
                return false;
            }
        }
        return true;
    };
    const columnBlank = (x: number, from: number, to: number): boolean => {
        for (let y = from; y < to; y += 1) {
            if ((data[(y * width + x) * 4 + 3] ?? 0) !== 0) {
                return false;
            }
        }
        return true;
    };
    while (top < bottom && rowBlank(top)) {
        top += 1;
    }
    while (bottom - 1 > top && rowBlank(bottom - 1)) {
        bottom -= 1;
    }
    while (left < right && columnBlank(left, top, bottom)) {
        left += 1;
    }
    while (right - 1 > left && columnBlank(right - 1, top, bottom)) {
        right -= 1;
    }
    if (top >= bottom || left >= right) {
        return null;
    }
    return {x: left, y: top, width: right - left, height: bottom - top};
}

/**
 * 取样位图选区里的不透明颜色（最多记录 cap 种，超过即视为多色）。
 *
 * @param data - RGBA 交错像素。
 * @param width - 像素宽。
 * @param height - 像素高。
 * @param rect - 选区（画板像素）。
 * @param cap - 最多记录的颜色种数（缺省 2）。
 * @returns 颜色集合、是否有不透明像素、是否超过 cap。
 */
export function sampleBitmapSelectionColors(
    data: Uint8ClampedArray,
    width: number,
    height: number,
    rect: PaintRect,
    cap = 2
): {colors: string[]; hasOpaque: boolean; overflow: boolean} {
    const colors: string[] = [];
    let hasOpaque = false;
    let overflow = false;
    const left = Math.max(0, Math.floor(rect.x));
    const top = Math.max(0, Math.floor(rect.y));
    const right = Math.min(width, Math.ceil(rect.x + rect.width));
    const bottom = Math.min(height, Math.ceil(rect.y + rect.height));
    for (let y = top; y < bottom && !overflow; y += 1) {
        for (let x = left; x < right; x += 1) {
            const offset = (y * width + x) * 4;
            if ((data[offset + 3] ?? 0) === 0) {
                continue;
            }
            hasOpaque = true;
            const hex = `#${(
                ((data[offset] ?? 0) << 16) |
                ((data[offset + 1] ?? 0) << 8) |
                (data[offset + 2] ?? 0)
            )
                .toString(16)
                .padStart(6, '0')}`;
            if (colors.includes(hex)) {
                continue;
            }
            if (colors.length >= cap) {
                overflow = true;
                break;
            }
            colors.push(hex);
        }
    }
    return {colors, hasOpaque, overflow};
}

/**
 * 由取样颜色构造位图颜色条目（按位图「轮廓色当填充色」口径交给 readBitmapColorState）。
 *
 * @param colors - 取样到的颜色。
 * @returns 颜色条目。
 */
export function bitmapSelectionItems(colors: readonly string[]): BitmapColorItem[] {
    return colors.map(color => ({
        fillColor: null,
        fillColor2: null,
        fillGradientType: 'solid',
        strokeColor: color,
        strokeColor2: null,
        strokeGradientType: 'solid',
        strokeWidth: 1
    }));
}

/**
 * 位图渐变几何：包围盒取命中区域，径向圆心取调用方传的点击点（master 位图油漆桶口径）。
 *
 * @param type - 渐变类型（非 solid）。
 * @param bounds - 命中/形状包围盒。
 * @param radialCenter - 径向圆心（缺省包围盒中心）。
 * @param minSize - 最小渐变长度。
 * @returns 渐变几何。
 */
export function bitmapGradientGeometry(
    type: Exclude<GradientType, 'solid'>,
    bounds: PaintRect,
    radialCenter: PaintPoint | null,
    minSize?: number
): GradientGeometrySpec {
    return createGradientGeometry(
        type,
        {
            minX: bounds.x,
            minY: bounds.y,
            maxX: bounds.x + bounds.width,
            maxY: bounds.y + bounds.height
        },
        radialCenter === null ? null : [radialCenter.x, radialCenter.y],
        minSize
    );
}

/**
 * 十六进制颜色 + 不透明度 → canvas 可用的 #rrggbbaa 串（避免在源码里写颜色函数字面量）。
 *
 * @param color - 颜色（#rgb/#rrggbb 或 black/white/transparent）。
 * @param opacity - 不透明度 0..1。
 * @returns #rrggbbaa / 原颜色串（无法解析时）。
 */
export function colorToCanvasColor(color: string, opacity: number): string {
    const alpha = Math.round(Math.max(0, Math.min(1, opacity)) * 255)
        .toString(16)
        .padStart(2, '0');
    const trimmed = color.trim().toLowerCase();
    if (trimmed === 'transparent') {
        return `#${'0'.repeat(6)}${alpha}`;
    }
    if (trimmed === 'black' || trimmed === 'white') {
        const channel = trimmed === 'white' ? 'ff' : '00';
        return `#${channel}${channel}${channel}${alpha}`;
    }
    const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/.exec(trimmed);
    if (match === null || match[1] === undefined) {
        return color;
    }
    const digits = match[1];
    const expand = (part: string): string => (part.length === 1 ? `${part}${part}` : part);
    const red = expand(digits.length === 3 ? digits.slice(0, 1) : digits.slice(0, 2));
    const green = expand(digits.length === 3 ? digits.slice(1, 2) : digits.slice(2, 4));
    const blue = expand(digits.length === 3 ? digits.slice(2, 3) : digits.slice(4, 6));
    return `#${red}${green}${blue}${alpha}`;
}

/**
 * 逐像素遮罩 → 同尺寸画布（命中处不透明黑；颜色不参与最终渐变蒙版，只提供 alpha）。
 *
 * @param mask - 逐像素遮罩。
 * @param width - 画布宽。
 * @param height - 画布高。
 * @returns 遮罩画布。
 */
export function createMaskCanvas(
    mask: Uint8Array,
    width: number,
    height: number
): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) {
        return canvas;
    }
    const image = context.createImageData(width, height);
    for (let index = 0; index < mask.length; index += 1) {
        if ((mask[index] ?? 0) === 0) {
            continue;
        }
        const offset = index * 4;
        image.data[offset + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    return canvas;
}

/**
 * 生成「遮罩内填渐变」的画布（master source-in 蒙版）：渐变铺满整幅画布，再用遮罩裁掉 非命中区域。
 *
 * @param maskCanvas - 遮罩画布（alpha 决定保留范围）。
 * @param width - 画布宽。
 * @param height - 画布高。
 * @param geometry - 渐变几何。
 * @param color1 - 主色（null 为透明）。
 * @param color2 - 次色（null 为透明）。
 * @returns 已蒙版的渐变画布。
 */
export function createMaskedGradientCanvas(
    maskCanvas: HTMLCanvasElement,
    width: number,
    height: number,
    geometry: GradientGeometrySpec,
    color1: string | null,
    color2: string | null
): HTMLCanvasElement {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (context === null) {
        return canvas;
    }
    const stops = buildGradientStops(color1, color2);
    let style: CanvasGradient;
    if (geometry.kind === 'radial') {
        style = context.createRadialGradient(
            geometry.cx,
            geometry.cy,
            0,
            geometry.cx,
            geometry.cy,
            geometry.r
        );
    } else {
        style = context.createLinearGradient(geometry.x1, geometry.y1, geometry.x2, geometry.y2);
    }
    stops.forEach((stop, index) => {
        style.addColorStop(index === 0 ? 0 : 1, colorToCanvasColor(stop.color, stop.opacity));
    });
    context.fillStyle = style;
    // Porter-Duff source-in 的方向：先把遮罩铺进画布当 destination，再把渐变作为
    // source 蒙上去（与 master bitmap.js「形状先画进临时画布，再 source-in 渐变」一致）。
    context.drawImage(maskCanvas, 0, 0);
    context.globalCompositeOperation = 'source-in';
    context.fillRect(0, 0, width, height);
    return canvas;
}

/**
 * 把蒙版渐变合成进目标画布；`eraseExisting` 为真时先用 destination-out 抹掉命中区域 （位图油漆桶替换原色；形状/画笔直接 source-over 叠加）。
 *
 * @param target - 目标画布上下文（画板像素）。
 * @param gradientCanvas - 已蒙版的渐变画布。
 * @param maskCanvas - 遮罩画布。
 * @param eraseExisting - 是否先擦除命中区域。
 */
export function drawMaskedGradient(
    target: CanvasRenderingContext2D,
    gradientCanvas: HTMLCanvasElement,
    maskCanvas: HTMLCanvasElement,
    eraseExisting: boolean
): void {
    target.save();
    if (eraseExisting) {
        target.globalCompositeOperation = 'destination-out';
        target.drawImage(maskCanvas, 0, 0);
    }
    target.globalCompositeOperation = 'source-over';
    target.drawImage(gradientCanvas, 0, 0);
    target.restore();
}

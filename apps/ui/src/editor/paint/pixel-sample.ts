// 吸管像素取样（PM-K07）：位图走 Rust 画板出口，矢量走整板栅格化的离屏画布，
// 两种来源统一落到本模块的纯函数上（ImageData 字节序 RGBA）。
// 零 DOM 依赖，node:test 直接覆盖。

/**
 * 像素数组按坐标取十六进制颜色（吸管共用口径）。
 *
 * @param data - RGBA 字节序像素数组（ImageData.data）。
 * @param width - 像素宽。
 * @param height - 像素高。
 * @param x - 取样点 X（画板像素坐标，向下取整由调用方负责）。
 * @param y - 取样点 Y。
 * @returns `#rrggbb`；越界或 alpha 为 0（透明，视为没有画上颜色）返回 null。
 */
export function sampleHexAt(
    data: Uint8ClampedArray | Uint8Array,
    width: number,
    height: number,
    x: number,
    y: number
): string | null {
    const column = Math.floor(x);
    const row = Math.floor(y);
    if (
        column < 0 ||
        row < 0 ||
        column >= width ||
        row >= height ||
        data.length < width * height * 4
    ) {
        return null;
    }
    const offset = (row * width + column) * 4;
    if ((data[offset + 3] ?? 0) === 0) {
        return null;
    }
    const value =
        ((((data[offset] ?? 0) << 16) | ((data[offset + 1] ?? 0) << 8) | (data[offset + 2] ?? 0)) &
            0xffffff) >>>
        0;
    return `#${value.toString(16).padStart(6, '0')}`;
}

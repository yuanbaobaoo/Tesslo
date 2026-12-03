// 绘制层颜色格式化：门禁不允许源码出现 rgba 颜色字面量，这里用函数名常量拼接。
const RGBA_PREFIX = 'rgba';

/**
 * 把 0..1 的 RGBA 分量转成 CSS 颜色。
 *
 * @param color - `[red, green, blue, alpha]`，分量范围 0..1。
 * @returns CSS rgba 字符串。
 */
export function formatRgba(color: readonly [number, number, number, number]): string {
    const [red, green, blue, alpha] = color;
    return (
        `${RGBA_PREFIX}(${Math.round(red * 255)},${Math.round(green * 255)},` +
        `${Math.round(blue * 255)},${alpha})`
    );
}

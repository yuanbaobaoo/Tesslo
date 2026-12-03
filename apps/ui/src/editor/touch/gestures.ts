// 触屏手势判定纯函数（N2-A §9.3）：绿旗双击判定与调色板「滚动 vs 拖积木」方向判定。
// 不碰 DOM，node:test 可直接引用。

/**
 * 一次抬起（tap）的记录：落点与时间戳（同一时间源，如 performance.now()）。
 */
export interface TapPoint {
    readonly x: number;
    readonly y: number;
    readonly time: number;
}

/**
 * 双击判定：两次抬起间隔 ≤ maxIntervalMs 且落点距离 ≤ maxDistancePx。
 *
 * @param previous - 上一次抬起记录；null 表示这是第一次点击（必不是双击）。
 * @param current - 本次抬起记录。
 * @param maxIntervalMs - 最大间隔（ms）。
 * @param maxDistancePx - 最大位移（屏幕 px）。
 * @returns 构成双击返回 true。
 */
export function isDoubleTap(
    previous: TapPoint | null,
    current: TapPoint,
    maxIntervalMs: number,
    maxDistancePx: number
): boolean {
    if (previous === null) {
        return false;
    }
    if (current.time - previous.time > maxIntervalMs) {
        return false;
    }
    return Math.hypot(current.x - previous.x, current.y - previous.y) <= maxDistancePx;
}

/**
 * 调色板手势三态：位移未过启动阈值（继续观察）、纵向交给滚动、横向拖积木。
 */
export type PaletteGesture = 'undecided' | 'scroll' | 'drag';

/**
 * 调色板「滚动 vs 拖积木」方向判定（触屏）： 总位移未达拖拽启动阈值 → 继续观察（原生滚动自然发生）； 达到阈值后纵向位移占主导 → 交给滚动（调色板没有横向滚动，纵向即滚动手势）；
 * 横向位移占主导 → 拖积木（touch-action: pan-y 已保证横向不触发原生滚动）。 长按成立直接判拖积木（在调用方处理，不经本函数）。
 *
 * @param dx - 自按下起的横向位移（屏幕 px）。
 * @param dy - 自按下起的纵向位移（屏幕 px）。
 * @param dragRadiusPx - 拖拽启动阈值（屏幕 px）。
 * @returns 手势判定。
 */
export function classifyPaletteGesture(
    dx: number,
    dy: number,
    dragRadiusPx: number
): PaletteGesture {
    const total = Math.hypot(dx, dy);
    if (total < dragRadiusPx) {
        return 'undecided';
    }
    return Math.abs(dy) >= Math.abs(dx) ? 'scroll' : 'drag';
}

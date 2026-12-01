// Scratch 风格积木轮廓：4px 圆角、20px 凹槽、4px 下凸。
// 工作区与调色板预览共用，保证形状一致。

/**
 * 积木轮廓类型。
 */
export type BlockShape = 'stack' | 'hat' | 'c-head' | 'c-foot' | 'c-open-foot';

const RADIUS = 4;
const NOTCH_X = 12;
const NOTCH_W = 20;
const NOTCH_D = 4;

const notchTop = (x: number, y: number): string => {
    const n = x + NOTCH_X;
    const d = y + NOTCH_D;
    return (
        `H ${n} C ${n + 2} ${d} ${n + 6} ${d} ${n + 10} ${d} ` +
        `H ${n + NOTCH_W - 10} C ${n + NOTCH_W - 6} ${d} ${n + NOTCH_W - 2} ${d} ${n + NOTCH_W} ${y}`
    );
};

const notchBottom = (x: number, y: number, h: number): string => {
    const n = x + NOTCH_X;
    const d = y + h + NOTCH_D;
    return (
        `H ${n + NOTCH_W} C ${n + NOTCH_W - 2} ${d} ${n + NOTCH_W - 6} ${d} ${n + NOTCH_W - 10} ${d} ` +
        `H ${n + 10} C ${n + 6} ${d} ${n + 2} ${d} ${n} ${y + h}`
    );
};

/**
 * 生成一个积木轮廓路径（绝对坐标）。
 *
 * @param x - 左上角 X。
 * @param y - 左上角 Y。
 * @param w - 宽。
 * @param h - 高。
 * @param shape - 轮廓类型。
 * @returns SVG path。
 */
export const blockPath = (
    x: number,
    y: number,
    w: number,
    h: number,
    shape: BlockShape
): string => {
    const right = x + w;
    const bottom = y + h;
    if (shape === 'hat') {
        return (
            `M ${x + RADIUS} ${y + 8} Q ${x + RADIUS} ${y} ${x + RADIUS + 8} ${y} H ${right - RADIUS - 8} ` +
            `Q ${right - RADIUS} ${y} ${right - RADIUS} ${y + 8} V ${bottom - RADIUS} Q ${right - RADIUS} ${bottom} ${right - RADIUS * 2} ${bottom} ` +
            `${notchBottom(x, y, h)} H ${x + RADIUS} Q ${x} ${bottom} ${x} ${bottom - RADIUS} V ${y + 8} Z`
        );
    }
    if (shape === 'c-head') {
        return (
            `M ${x + RADIUS} ${y} ${notchTop(x, y)} H ${right - RADIUS} Q ${right} ${y} ${right} ${y + RADIUS} ` +
            `V ${bottom} H ${x} V ${y + RADIUS} Q ${x} ${y} ${x + RADIUS} ${y} Z`
        );
    }
    if (shape === 'c-foot') {
        return (
            `M ${x} ${y} H ${right} V ${bottom - RADIUS} Q ${right} ${bottom} ${right - RADIUS} ${bottom} ` +
            `${notchBottom(x, y, h)} H ${x + RADIUS} Q ${x} ${bottom} ${x} ${bottom - RADIUS} Z`
        );
    }
    if (shape === 'c-open-foot') {
        // 开放 C 形（重复执行）的竖梁收尾：方角顶部接头部，底部圆角收尾，
        // 无凹槽、无下凸（Scratch 的 forever 没有 nextStatement）。
        return (
            `M ${x} ${y} H ${right} V ${bottom - RADIUS} Q ${right} ${bottom} ${right - RADIUS} ${bottom} ` +
            `H ${x + RADIUS} Q ${x} ${bottom} ${x} ${bottom - RADIUS} Z`
        );
    }
    return (
        `M ${x + RADIUS} ${y} ${notchTop(x, y)} H ${right - RADIUS} Q ${right} ${y} ${right} ${y + RADIUS} ` +
        `V ${bottom - RADIUS} Q ${right} ${bottom} ${right - RADIUS} ${bottom} ${notchBottom(x, y, h)} H ${x + RADIUS} ` +
        `Q ${x} ${bottom} ${x} ${bottom - RADIUS} V ${y + RADIUS} Q ${x} ${y} ${x + RADIUS} ${y} Z`
    );
};

// Scratch 风格积木轮廓：全部用 master 的内在单位（真机 CSS ÷ 0.675），
// 工作区与调色板预览共用，保证形状一致；屏幕尺寸由 SVG 整体缩放得到。
// 数值来源见 /tmp/tesslo-parity/audit-block-geometry.md（真机实测 ÷0.675
// 或经典比例 ×(56/40)，后者在常量处标注「未验证」）。

/**
 * 积木轮廓类型。
 */
export type BlockShape =
    | 'stack'
    | 'hat'
    | 'c-head'
    | 'c-foot'
    | 'c-open-foot'
    | 'reporter'
    | 'boolean';

// 圆角：zelos `CORNER_RADIUS`。
const RADIUS = 4;
// 帽区高度与帽路径宽：zelos `START_HAT_HEIGHT 22`、`START_HAT_WIDTH 96`
// （帽曲线 `c 25,-h 71,-h 96,0`，视觉抬高 22×0.75 = 16.5）。
const HAT_HEIGHT = 22;
const HAT_CURVE_WIDTH = 96;
// 顶部凹槽：zelos `NOTCH_OFFSET_LEFT 12`、`NOTCH_WIDTH 36`、`NOTCH_HEIGHT 8`；
// 底部凸舌同高 8。
const NOTCH_X = 12;
const NOTCH_W = 36;
const NOTCH_D = 8;
const TONGUE_D = 8;
// 布尔六边形的尖角水平跨度：经典 8 × (56/40)，未验证（无真机样例）。
const BOOLEAN_TIP = 12;
// 菜单槽右侧 ▾ 箭头的预留宽：与 Rust MENU_ARROW_WIDTH 对应，未验证。
export const BLOCK_MENU_ARROW_WIDTH = 16;
// C 形块左竖梁宽：zelos `STATEMENT_INPUT_PADDING_LEFT 16`。
export const BLOCK_BEAM_WIDTH = 16;
// 普通积木行高：与 Rust ROW_HEIGHT 对应（真机普通块 ≈33.6 CSS ÷ 0.675 ≈ 50）。
export const BLOCK_ROW_HEIGHT = 50;

/**
 * 扩展积木左侧图标的内在尺寸：master 用 40×40 的 `field_image` （默认缩放下屏幕 ≈27px）；图标区宽度在 Rust 布局里统一预留。
 */
export const BLOCK_ICON_SIZE = 40;

/**
 * 图标右侧竖直分隔线的宽：master 的 `field_vertical_separator` 宽 1； 颜色用分类 secondary（master
 * `FieldVerticalSeparator` 的 getColourSecondary()），由 block-color 的 blockStrokeStyle 提供。
 */
export const BLOCK_ICON_SEPARATOR_WIDTH = 1;

/**
 * 图标名 → `public/icons` 下的官方 SVG 地址（music/pen）。
 *
 * 高对比主题下积木图标要换 `icons/high-contrast/` 变体：图标是 SVG `<image href>`，CSS 改不了填充色，只能换文件（master 的同名变体机制）。
 * 只对存在高对比变体的图标（music/pen）生效，其余图标容器不吃该目录。
 *
 * @param icon - 显示列表里的图标名；空串表示无图标。
 * @param highContrast - 是否当前为高对比主题；缺省读 `data-theme`。
 * @returns 图标 URL；无图标返回 null。
 */
export function blockIconSrc(icon: string, highContrast?: boolean): string | null {
    if (icon === '') {
        return null;
    }
    const alt = highContrast ?? isHighContrastTheme();
    // 高对比目录的变体文件名不带 `-block` 后缀（high-contrast/{music,pen}.svg）。
    if (alt && HIGH_CONTRAST_ICONS.has(icon)) {
        return new URL(`icons/high-contrast/${icon}.svg`, document.baseURI).href;
    }
    return new URL(`icons/${icon}-block.svg`, document.baseURI).href;
}

/**
 * 高对比主题的 SVG 变体文件名（HC-1 交接的 9 个变体中积木图标相关的两个）。
 */
const HIGH_CONTRAST_ICONS: ReadonlySet<string> = new Set(['music', 'pen']);

/**
 * 读取当前主题是否高对比（`document.documentElement.dataset.theme`）。
 *
 * @returns 高对比主题时为 true。
 */
export function isHighContrastTheme(): boolean {
    return document.documentElement.dataset.theme === 'high-contrast';
}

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
    const d = y + h + TONGUE_D;
    return (
        `H ${n + NOTCH_W} C ${n + NOTCH_W - 2} ${d} ${n + NOTCH_W - 6} ${d} ${n + NOTCH_W - 10} ${d} ` +
        `H ${n + 10} C ${n + 6} ${d} ${n + 2} ${d} ${n} ${y + h}`
    );
};

/**
 * 菜单槽右侧 ▾ 箭头的多边形顶点：贴槽右缘、垂直居中（白色，随槽绘制）。
 *
 * @param x - 槽左上角 X。
 * @param y - 槽左上角 Y。
 * @param w - 槽宽。
 * @param h - 槽高。
 * @returns SVG polygon 的 points。
 */
export function slotArrowPoints(x: number, y: number, w: number, h: number): string {
    const center = x + w - BLOCK_MENU_ARROW_WIDTH / 2;
    const middle = y + h / 2;
    return `${center - 5},${middle - 3} ${center + 5},${middle - 3} ${center},${middle + 3}`;
}

/**
 * 槽位的圆角半径：zelos `FIELD_BORDER_RECT_RADIUS`（数字/文本/菜单同值）。
 *
 * @param _kind - 槽位类型（inputKind；当前各类型同值，保留扩展位）。
 * @param _height - 槽高。
 * @returns 圆角半径。
 */
export function slotRadius(_kind: string, _height: number): number {
    return 4;
}

/**
 * 生成一个积木轮廓路径（绝对坐标，内在单位）。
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
        // 起点帽（zelos START_HAT）：帽曲线 `c 25,-h 71,-h 96,0` 从左缘升到
        // 帽区顶再落回，其后平顶接右缘圆角；块过窄时曲线按比例收缩。
        const hatBottom = y + HAT_HEIGHT;
        const curveW = Math.min(HAT_CURVE_WIDTH, w - RADIUS * 2);
        const curve = `C ${x + (curveW * 25) / 96} ${y} ${x + (curveW * 71) / 96} ${y} ${x + curveW} ${hatBottom}`;
        return (
            `M ${x} ${hatBottom} ${curve} H ${right - RADIUS} ` +
            `Q ${right} ${hatBottom} ${right} ${hatBottom + RADIUS} ` +
            `V ${bottom - RADIUS} Q ${right} ${bottom} ${right - RADIUS} ${bottom} ` +
            `${notchBottom(x, y, h)} H ${x + RADIUS} Q ${x} ${bottom} ${x} ${bottom - RADIUS} ` +
            `V ${hatBottom} Z`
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
    if (shape === 'reporter') {
        // 圆形报告器：两端半圆胶囊（高度取显示列表的 REPORTER_HEIGHT）。
        const radius = Math.min(h / 2, w / 2);
        return (
            `M ${x + radius} ${y} H ${right - radius} ` +
            `Q ${right} ${y} ${right} ${y + radius} V ${bottom - radius} ` +
            `Q ${right} ${bottom} ${right - radius} ${bottom} H ${x + radius} ` +
            `Q ${x} ${bottom} ${x} ${bottom - radius} V ${y + radius} ` +
            `Q ${x} ${y} ${x + radius} ${y} Z`
        );
    }
    if (shape === 'boolean') {
        // 布尔报告器：六边形（尖角斜率未验证，无真机样例）。
        const tip = Math.min(BOOLEAN_TIP, w / 2);
        return (
            `M ${x + tip} ${y} H ${right - tip} L ${right} ${y + h / 2} ` +
            `L ${right - tip} ${bottom} H ${x + tip} L ${x} ${y + h / 2} Z`
        );
    }
    return (
        `M ${x + RADIUS} ${y} ${notchTop(x, y)} H ${right - RADIUS} Q ${right} ${y} ${right} ${y + RADIUS} ` +
        `V ${bottom - RADIUS} Q ${right} ${bottom} ${right - RADIUS} ${bottom} ${notchBottom(x, y, h)} H ${x + RADIUS} ` +
        `Q ${x} ${bottom} ${x} ${bottom - RADIUS} V ${y + RADIUS} Q ${x} ${y} ${x + RADIUS} ${y} Z`
    );
};

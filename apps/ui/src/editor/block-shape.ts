// Scratch 风格积木轮廓：全部用 master 的内在单位（真机 CSS ÷ 0.675），
// 工作区与调色板预览共用，保证形状一致；屏幕尺寸由 SVG 整体缩放得到。
// 数值来源见 /tmp/tesslo-parity/audit-block-geometry.md（真机实测 ÷0.675
// 或经典比例 ×(56/40)，后者在常量处标注「未验证」）。

import type {BlockCavity, BlockShapeName} from '@/engine';

/**
 * 积木轮廓类型（形状名由显示列表给出，见 `BlockShapeName`）。
 */
export type BlockShape = BlockShapeName;

// 圆角：zelos `CORNER_RADIUS`。
const RADIUS = 4;
// 帽区视觉抬高：帽肩相对块顶的纵向距离 = zelos `START_HAT_HEIGHT 22` × 0.75 = 16.5
// （上游 `makeStartHat()` 注明帽的实际渲染高是控制点下沉的 3/4）。
const HAT_VISUAL_RISE = 16.5;
// 帽曲线控制点相对帽肩的下沉量：zelos `START_HAT_HEIGHT` = 22（决定曲线形状）。
const HAT_CONTROL_DROP = 22;
// 帽路径宽：zelos `START_HAT_WIDTH 96`（固定值，不随块宽缩放）。
const HAT_CURVE_WIDTH = 96;
// 顶部凹槽：zelos `NOTCH_OFFSET_LEFT 12`、`NOTCH_WIDTH 36`、`NOTCH_HEIGHT 8`；
// 底部凸舌同高 8。
const NOTCH_X = 12;
const NOTCH_W = 36;
const NOTCH_D = 8;
// 底部凸舌深度（内在单位）：凸榫画在块底沿**之下**，算绘制外框时要算进去。
export const BLOCK_NOTCH_DEPTH = NOTCH_D;

/**
 * 轮廓有没有底部凸舌（凸榫）。
 *
 * 堆叠块、帽块、礼帽块与 C 形块底部有凸舌（可接下一块）；报告器、布尔块与开放 C 形的竖梁没有。
 *
 * 上游 zelos 的底行按 `bottomRow.hasNextConnection` 决定要不要画凸舌： 没有 next 连接点的块底部平齐 ⇒ `stack-end`（上游
 * `shape_end` 的堆叠块，如 `control_delete_this_clone`）与 `c-end`（`control_forever`）都没有凸舌。
 *
 * @param shape - 轮廓类型。
 * @returns 有底部凸舌返回 true。
 */
export function hasBottomNotch(shape: BlockShape): boolean {
    return shape === 'stack' || shape === 'hat' || shape === 'bowler-hat' || shape === 'c';
}
// 凹口平底宽（上游 zelos `makeNotch()` 的 innerWidth = NOTCH_WIDTH / 3 = 12）；
// 曲线分段参数 curveWidth 4 / halfHeight 4 / quarterHeight 2 已逐段写进
// notchPath 的绝对坐标里。
const NOTCH_INNER_W = 12;
// 礼帽帽檐的两段四分圆半径（上游 zelos `shape_bowler_hat`）。
const BOWLER_RADIUS = 20;
// 礼帽帽区占位高度：master `BOWLER_HAT_HEIGHT` = 20。
const BOWLER_HAT_HEIGHT = 20;
// 报告器端部圆弧的最大高度：上游 `makeRounded` 的 maxHeight = 2 × 48 = 96，
// 超过 96 时两端圆弧之间补直线。
const REPORTER_MAX_HEIGHT = 96;
// 布尔六边形尖角的最大跨度：上游 `makeHexagonal` 的
// `MAX_DYNAMIC_CONNECTION_SHAPE_WIDTH` = 12 × GRID_UNIT = 48。
const BOOLEAN_MAX_TIP = 48;
// 槽位的圆角半径（zelos `FIELD_BORDER_RECT_RADIUS`）：字段型下拉用圆角矩形。
export const SLOT_RADIUS = 4;
// 字段型下拉的边框矩形左右内边距：zelos `FIELD_BORDER_RECT_X_PADDING` 8。
export const FIELD_BORDER_PADDING = 8;
// 菜单影子块自身的左右内边距（每侧）：上游 zelos
// `SHAPE_IN_SHAPE_PADDING[圆形][字段]` = 3 × `GRID_UNIT` = 12，
// 两侧合计 24 —— 与 Rust `width::MENU_SHADOW_INSET` 同口径。
export const MENU_SHADOW_PADDING = 12;
// 下拉箭头图片边长：zelos `FIELD_DROPDOWN_SVG_ARROW_SIZE` 12。
export const SLOT_ARROW_SIZE = 12;
// C 形块左竖梁宽：zelos `STATEMENT_INPUT_PADDING_LEFT 16`。
export const BLOCK_BEAM_WIDTH = 16;
// 嘴部凹口左缘（块左缘起算）：内腔子块在 x = 竖梁宽 16，它的顶凹口落在
// 12→48，换算成绝对坐标正是 28→64，与嘴部凹口一一对齐。
// 从竖梁宽与顶部凹口偏移派生，改竖梁宽时嘴部凹口不会漂移。
const MOUTH_X = BLOCK_BEAM_WIDTH + NOTCH_X;
// 普通积木行高：与 Rust `ROW_HEIGHT` 对应（顶行 8 + 间隔 0 + 输入行 32
// + 间隔 4 + 底行 4 = 48）。
export const BLOCK_ROW_HEIGHT = 48;

/**
 * 扩展积木左侧图标的内在尺寸：master 用 40×40 的 `field_image` （默认缩放下屏幕 ≈27px）；图标区宽度在 Rust 布局里统一预留。
 */
export const BLOCK_ICON_SIZE = 40;

/**
 * 扩展块图标行顶相对块顶的偏移：上游 zelos 顶行唯一的元素是顶部连接点，顶行高 = `NOTCH_HEIGHT` = 2 × `GRID_UNIT` =
 * 8（`core/renderers/zelos/constants.ts`）， 图标行（`inputList[0].fieldRow`）紧接在顶行之下、间隔为 `NO_PADDING`。
 */
export const BLOCK_ICON_ROW_TOP = 8;

/**
 * 图标图相对图标行顶的下移：master `scratch-blocks/src/renderer/render_info.ts` 覆写
 * `getElemCenterline_()`，对**有顶部连接点**的扩展块把 `FieldImage` 的字段中心线下移 `GRID_UNIT` =
 * 4；`core/field_image.ts` 的图像贴在字段顶部 ⇒ 图标图顶 = 图标行顶 + 4。
 */
export const BLOCK_ICON_TOP_OFFSET = 4;

/**
 * 堆叠块行内容的左偏移：上游 zelos `MEDIUM_PADDING` = 8（与 Rust 的 `STACK_ROW_PADDING` 同值）。扩展块的图标是行内第一个元素，落在行内容起点。
 */
export const BLOCK_ROW_PADDING = 8;

/**
 * 行内相邻元素的间距：上游 zelos `MEDIUM_PADDING` = 8（与 Rust 的 `width::ELEMENT_GAP` 同值）。图标与分隔线之间、分隔线与首个标签之间都用它。
 */
export const BLOCK_ELEMENT_GAP = 8;

/**
 * 图标右侧竖直分隔线的宽：master 的 `field_vertical_separator` 宽 1； 颜色用分类 secondary（master
 * `FieldVerticalSeparator` 的 getColourSecondary()），由 block-color 的 blockSeparatorStyle 提供。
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

/**
 * 图片字段（上游 `field_image`）的资源文件名：取上游块定义里的 `src` （master `scratch-blocks/media/`）——运动方向图标
 * `rotate-right` / `rotate-left`、C 形块尾部 `repeat`、事件帽 `green-flag`。
 */
const IMAGE_FIELD_ICONS: ReadonlySet<string> = new Set([
    'rotate-right',
    'rotate-left',
    'repeat',
    'green-flag'
]);

/**
 * 有高对比变体的图片字段：上游 `color-mode/high-contrast/blocks-media/` 给了 黑色变体；`green-flag` 上游没有变体（绿旗本来就是彩色的）。
 */
const HIGH_CONTRAST_IMAGE_FIELDS: ReadonlySet<string> = new Set([
    'rotate-right',
    'rotate-left',
    'repeat'
]);

/**
 * 图片字段的资源地址（上游 `field_image` 的 `src`）。
 *
 * 资源放在 `public/icons/blocks-media/`（对应上游 `static/blocks-media/default/`， 与 `public/icons/`
 * 下别的官方素材同根）； 高对比主题换上游 `color-mode/high-contrast/blocks-media/` 的变体文件（放在同目录的 `high-contrast/` 下）——
 * CSS 改不了 `<image href>`，只能换文件。
 *
 * @param id - 显示列表里图片字段元素存的图片 id。
 * @param highContrast - 是否当前为高对比主题；缺省读 `data-theme`。
 * @returns 图片 URL；没有对应资源返回 null。
 */
export function blockImageFieldSrc(id: string, highContrast?: boolean): string | null {
    if (!IMAGE_FIELD_ICONS.has(id)) {
        return null;
    }
    const alt = highContrast ?? isHighContrastTheme();
    if (alt && HIGH_CONTRAST_IMAGE_FIELDS.has(id)) {
        return new URL(`icons/blocks-media/high-contrast/${id}.svg`, document.baseURI).href;
    }
    return new URL(`icons/blocks-media/${id}.svg`, document.baseURI).href;
}

/**
 * 凹口形状（上游 zelos `makeNotch()` 的 7 段相对路径）。
 *
 * 上游用 7 段拼成：每侧 3 段（三次贝塞尔 + 直线 + 三次贝塞尔），中间是 innerWidth 宽的平底， 整体宽 36、深 8。逐段照抄见
 * `core/renderers/zelos/constants.ts` 的 `makeNotch()`； 这里改成绝对坐标书写，数值与上游一一对应（curveWidth 4 /
 * halfHeight 4 / quarterHeight 2 已折进坐标）。
 *
 * 走向决定材料在哪一侧：
 *
 * - `dir = 1` 自左向右，凹口向下咬进材料里（块的顶凹口、内腔下沿的凹口）；
 * - `dir = -1` 自右向左，凹口向下凸成舌头（块的底凸舌、内腔上沿的嘴部凸舌）。
 *
 * @param x - 凹口左缘 X。
 * @param y - 凹口顶 Y。
 * @param dir - 走向：1 向右、-1 向左。
 * @returns SVG path 片段（`dir = 1` 从 (x, y) 出发，`dir = -1` 从 (x+36, y) 出发）。
 */
function notchPath(x: number, y: number, dir: 1 | -1): string {
    // 相对路径的横向偏移：向右时原样，向左时按 36 镜像。
    const at = (dx: number): number => (dir === 1 ? x + dx : x + NOTCH_W - dx);
    return (
        `C ${at(2)} ${y} ${at(3)} ${y + NOTCH_D / 4} ${at(4)} ${y + NOTCH_D / 4} ` +
        `L ${at(8)} ${y + (NOTCH_D * 3) / 4} ` +
        `C ${at(9)} ${y + NOTCH_D - 1} ${at(10)} ${y + NOTCH_D} ${at(12)} ${y + NOTCH_D} ` +
        // 平底：innerWidth 宽
        `H ${at(12 + NOTCH_INNER_W)} ` +
        `C ${at(26)} ${y + NOTCH_D} ${at(27)} ${y + NOTCH_D - 1} ${at(28)} ${y + (NOTCH_D * 3) / 4} ` +
        `L ${at(32)} ${y + NOTCH_D / 4} ` +
        `C ${at(33)} ${y + 1} ${at(34)} ${y} ${at(36)} ${y}`
    );
}

/**
 * 顶部凹口的路径片段（上游 zelos `makeNotch()` 的 pathLeft）。
 *
 * @param x - 块左上角 X。
 * @param y - 块顶 Y。
 * @returns SVG path 片段。
 */
function notchTop(x: number, y: number): string {
    return `H ${x + NOTCH_X} ` + notchPath(x + NOTCH_X, y, 1);
}

/**
 * 底部凸舌的路径片段（上游 zelos `makeNotch()` 的 pathRight，方向相反）。
 *
 * 自凹口右下角向左行进：先下探到块底之下，再沿平底返回，最后收回块底。
 *
 * @param x - 块左上角 X。
 * @param y - 块顶 Y。
 * @param h - 块高。
 * @returns SVG path 片段。
 */
/**
 * 底部凸舌的路径片段（上游 zelos `makeNotch()` 的 pathRight，方向相反）。
 *
 * 自凹口右下角向左行进：先下探到块底之下，再沿平底返回，最后收回块底。
 *
 * @param x - 块左上角 X。
 * @param y - 块顶 Y。
 * @param h - 块高。
 * @returns SVG path 片段。
 */
function notchBottom(x: number, y: number, h: number): string {
    return `H ${x + NOTCH_X + NOTCH_W} ` + notchPath(x + NOTCH_X, y + h, -1);
}

/**
 * 下拉箭头图片的位置与尺寸（上游 zelos `FieldDropdown.positionSVGArrow`）。
 *
 * 上游箭头是 SVG **图片**（`FIELD_DROPDOWN_SVG_ARROW_SIZE` 12 见方），左边距文字
 * 8（`FIELD_DROPDOWN_SVG_ARROW_PADDING`）；右边距按槽的类型：字段型下拉是边框矩形的 内边距 8，菜单影子块是影子块自身的内边距 12.5。
 *
 * @param x - 槽左上角 X。
 * @param y - 槽左上角 Y。
 * @param w - 槽宽。
 * @param h - 槽高。
 * @param kind - 槽位类型（inputKind）。
 * @returns 箭头图片的 x / y / width / height。
 */
export function slotArrowRect(
    x: number,
    y: number,
    w: number,
    h: number,
    kind: string
): {x: number; y: number; width: number; height: number} {
    const right = kind === 'menu' ? MENU_SHADOW_PADDING : FIELD_BORDER_PADDING;
    return {
        x: x + w - right - SLOT_ARROW_SIZE,
        y: y + h / 2 - SLOT_ARROW_SIZE / 2,
        width: SLOT_ARROW_SIZE,
        height: SLOT_ARROW_SIZE
    };
}

/**
 * 下拉箭头图片地址：上游 zelos 的 SVG 资源（仓内 `public/icons` 与上游 `FIELD_DROPDOWN_SVG_ARROW_DATAURI`
 * 同源）；高对比主题换黑色变体。
 *
 * @param highContrast - 是否高对比主题；缺省读 `data-theme`。
 * @returns 图片 URL。
 */
export function slotArrowSrc(highContrast?: boolean): string {
    const alt = highContrast ?? isHighContrastTheme();
    return new URL(
        alt ? 'icons/high-contrast/dropdown-arrow.svg' : 'icons/dropdown-arrow.svg',
        document.baseURI
    ).href;
}

/**
 * 槽内文字的左内边距：字段型下拉与字面量是 8，菜单影子块是影子块自身的 12.5， 纯文字 getter 没有内边距。
 *
 * @param kind - 槽位类型（inputKind）。
 * @returns 左内边距（内在单位）。
 */
export function slotTextOffset(kind: string): number {
    if (kind === 'getter') {
        return 0;
    }
    if (kind === 'menu') {
        return MENU_SHADOW_PADDING;
    }
    return FIELD_BORDER_PADDING;
}

/**
 * 槽位的圆角半径。
 *
 * 数字/文本槽是胶囊（两端半径 = 高/2，真机实测裁定）；字段型下拉是圆角 矩形（zelos `FIELD_BORDER_RECT_RADIUS` = 4）。
 *
 * @param kind - 槽位类型（inputKind）。
 * @param height - 槽高。
 * @returns 圆角半径。
 */
export function slotRadius(kind: string, height: number): number {
    if (kind === 'literal' || kind === 'menu' || kind === 'colour') {
        return height / 2;
    }
    return SLOT_RADIUS;
}

/**
 * 六边形空槽的轮廓（上游 zelos `makeHexagonal()`：两端尖角跨度 = `min(高 / 2, 48)`，与布尔块同一套参数）。
 *
 * @param x - 槽左上角 X。
 * @param y - 槽左上角 Y。
 * @param w - 槽宽。
 * @param h - 槽高。
 * @returns SVG path。
 */
export function slotHexPath(x: number, y: number, w: number, h: number): string {
    const tip = Math.min(h / 2, BOOLEAN_MAX_TIP);
    const right = x + w;
    const bottom = y + h;
    return (
        `M ${x + tip} ${y} H ${right - tip} L ${right} ${y + h / 2} ` +
        `L ${right - tip} ${bottom} H ${x + tip} L ${x} ${y + h / 2} Z`
    );
}

/**
 * 堆叠块的轮廓路径：顶行（含顶凹口）→ 右侧 → 底沿 → 左侧。
 *
 * 底沿要不要画凸榫由上游 `bottomRow.hasNextConnection` 决定：没有 next 连接点的块（上游 `shape_end`）底部平齐。
 *
 * @param x - 块左上角 X。
 * @param y - 块左上角 Y。
 * @param w - 宽。
 * @param h - 高。
 * @param bottomNotch - 底沿要不要画凸榫。
 * @returns SVG path。
 */
function stackPath(x: number, y: number, w: number, h: number, bottomNotch: boolean): string {
    const right = x + w;
    const bottom = y + h;
    return (
        `M ${x + RADIUS} ${y} ${notchTop(x, y)} H ${right - RADIUS} ` +
        `A ${RADIUS} ${RADIUS} 0 0 1 ${right} ${y + RADIUS} ` +
        `V ${bottom - RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 ${right - RADIUS} ${bottom} ` +
        (bottomNotch ? notchBottom(x, y, h) : ` H ${x + RADIUS} `) +
        ` A ${RADIUS} ${RADIUS} 0 0 1 ${x} ${bottom - RADIUS} ` +
        ` V ${y + RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 ${x + RADIUS} ${y} Z`
    );
}

/**
 * C 形块的连续路径：顶行（含顶凹口）→ 右侧 → 底栏（含底部凸舌）→ 内腔 （含嘴部凹口与上下各一个 4 半径内圆角）→ 回到顶行。
 *
 * @param x - 块左上角 X。
 * @param y - 块左上角 Y。
 * @param w - 块宽。
 * @param h - 块总高（顶行 + 内腔 + 底栏）。
 * @param cavities - 内腔（自上而下）。
 * @param bottomNotch - 底沿要不要画凸榫（上游 `bottomRow.hasNextConnection`）。
 * @returns SVG path。
 */
function cPath(
    x: number,
    y: number,
    w: number,
    h: number,
    cavities: readonly BlockCavity[],
    bottomNotch: boolean
): string {
    const right = x + w;
    const bottom = y + h;
    let d = `M ${x + RADIUS} ${y} ${notchTop(x, y)} H ${right - RADIUS}`;
    // 顶行右角（外圆角）。
    d += ` A ${RADIUS} ${RADIUS} 0 0 1 ${right} ${y + RADIUS}`;
    for (const cavity of cavities) {
        const cavityBottom = cavity.y + cavity.h;
        // 右侧下到内腔顶，再沿内腔顶边向左走到嘴部凸舌。
        d += ` V ${cavity.y} H ${x + MOUTH_X + NOTCH_W} `;
        d += notchPath(x + MOUTH_X, cavity.y, -1);
        // 内腔左上角（内圆角 r = 4）。
        d += ` H ${cavity.x + RADIUS} A ${RADIUS} ${RADIUS} 0 0 0 ${cavity.x} ${cavity.y + RADIUS}`;
        d += ` V ${cavityBottom - RADIUS}`;
        // 内腔左下角（内圆角 r = 4）。
        d += ` A ${RADIUS} ${RADIUS} 0 0 0 ${cavity.x + RADIUS} ${cavityBottom}`;
        // 内腔下沿：内腔为空、或内腔子块链末尾仍能接下一块时挖嘴部凹口。
        d += ` H ${x + MOUTH_X} `;
        if (cavity.bottomNotch) {
            d += notchPath(x + MOUTH_X, cavityBottom, 1);
        }
        d += ` H ${right}`;
    }
    // 底栏右角（外圆角）与底沿的凸舌。
    // 上游 zelos 的底行按 `bottomRow.hasNextConnection` 决定要不要凸舌：
    // 没有 next 连接点的块（上游 `shape_end`）底部平齐。
    d += ` V ${bottom - RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 ${right - RADIUS} ${bottom} `;
    d += bottomNotch ? notchBottom(x, y, h) : ` H ${x + RADIUS} `;
    d += ` A ${RADIUS} ${RADIUS} 0 0 1 ${x} ${bottom - RADIUS}`;
    d += ` V ${y + RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 ${x + RADIUS} ${y} Z`;
    return d;
}

/**
 * 生成一个积木轮廓路径（绝对坐标，内在单位）。
 *
 * @param x - 左上角 X。
 * @param y - 左上角 Y。
 * @param w - 宽。
 * @param h - 高。
 * @param shape - 轮廓类型。
 * @param cavities - C 形块的内腔（其余形状忽略）。
 * @returns SVG path。
 */
export function blockPath(
    x: number,
    y: number,
    w: number,
    h: number,
    shape: BlockShape,
    cavities: readonly BlockCavity[] = []
): string {
    const right = x + w;
    const bottom = y + h;
    if (shape === 'hat') {
        // 起点帽（zelos `makeStartHat`）：帽曲线 `c 25,-22 71,-22 96,0` 从左缘升到
        // 帽区顶再落回；路径宽固定 96（不随块宽缩放）。
        // 块原点落在帽顶（上游 `startY` = `capline`），帽肩在原点下方 16.5，
        // 控制点在帽肩上方 22 → 帽的实际渲染高 = 22 × 0.75 = 16.5。
        const hatBottom = y + HAT_VISUAL_RISE;
        const controlY = hatBottom - HAT_CONTROL_DROP;
        // 块宽不足 96 + 两个圆角时按比例收窄，否则帽曲线会越出块体。
        const curveW = Math.min(HAT_CURVE_WIDTH, Math.max(w - RADIUS * 2, 1));
        const curve = `C ${x + (curveW * 25) / 96} ${controlY} ${x + (curveW * 71) / 96} ${controlY} ${x + curveW} ${hatBottom}`;
        return (
            `M ${x} ${hatBottom} ${curve} H ${right - RADIUS} ` +
            `A ${RADIUS} ${RADIUS} 0 0 1 ${right} ${hatBottom + RADIUS} ` +
            `V ${bottom - RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 ${right - RADIUS} ${bottom} ` +
            `${notchBottom(x, y, h)} H ${x + RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 ${x} ${bottom - RADIUS} ` +
            `V ${hatBottom} Z`
        );
    }
    if (shape === 'bowler-hat') {
        // 礼帽（上游 zelos `shape_bowler_hat`）：两段 r=20 的四分圆 + 平直段，
        // 帽宽 = 块宽。块原点落在帽的平顶（上游 `startY` = `capline` =
        // `BOWLER_HAT_HEIGHT`），帽肩在原点下方 20。
        const r = BOWLER_RADIUS;
        const hatBottom = y + BOWLER_HAT_HEIGHT;
        return (
            `M ${x} ${hatBottom} ` +
            `a ${r} ${r} 0 0 1 ${r} ${-r} ` +
            `l ${w - r * 2} 0 ` +
            `a ${r} ${r} 0 0 1 ${r} ${r} ` +
            `V ${bottom - RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 ${right - RADIUS} ${bottom} ` +
            `${notchBottom(x, y, h)} H ${x + RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 ${x} ${bottom - RADIUS} ` +
            `V ${hatBottom} Z`
        );
    }
    if (shape === 'c') {
        return cPath(x, y, w, h, cavities, true);
    }
    if (shape === 'c-end') {
        // 结束 C 形（上游 `shape_end`，如 `control_forever`）：同样的连续路径，
        // 但底沿没有凸榫。
        return cPath(x, y, w, h, cavities, false);
    }
    if (shape === 'stack' || shape === 'stack-end') {
        // 结束堆叠块（上游 `shape_end`，如 `control_delete_this_clone`、默认状态的
        // `control_stop`）：底沿没有凸榫。
        return stackPath(x, y, w, h, shape === 'stack');
    }
    if (shape === 'c-head') {
        return (
            `M ${x + RADIUS} ${y} ${notchTop(x, y)} H ${right - RADIUS} ` +
            `A ${RADIUS} ${RADIUS} 0 0 1 ${right} ${y + RADIUS} ` +
            `V ${bottom} H ${x} V ${y + RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 ${x + RADIUS} ${y} Z`
        );
    }
    if (shape === 'c-open-foot') {
        // 开放 C 形（重复执行）的竖梁收尾：方角顶部接头部，底部圆角收尾，
        // 无凹槽、无下凸（Scratch 的 forever 没有 nextStatement）。
        return (
            `M ${x} ${y} H ${right} V ${bottom - RADIUS} ` +
            `A ${RADIUS} ${RADIUS} 0 0 1 ${right - RADIUS} ${bottom} ` +
            `H ${x + RADIUS} A ${RADIUS} ${RADIUS} 0 0 1 ${x} ${bottom - RADIUS} Z`
        );
    }
    if (shape === 'reporter') {
        // 报告器：两端半圆胶囊（上游 `makeRounded`：半径 = 高/2，超过 96 时补直线）。
        // 上游没有块宽维度的收窄，半径只由高度决定；块宽不会小于两端直径，
        // 因为布局给的最小宽 = `MIN_BLOCK_WIDTH` 8 + 2 × 形状宽（高 40 → 48）。
        const radius = Math.min(h, REPORTER_MAX_HEIGHT) / 2;
        return (
            `M ${x + radius} ${y} H ${right - radius} ` +
            `A ${radius} ${radius} 0 0 1 ${right} ${y + radius} V ${bottom - radius} ` +
            `A ${radius} ${radius} 0 0 1 ${right - radius} ${bottom} H ${x + radius} ` +
            `A ${radius} ${radius} 0 0 1 ${x} ${bottom - radius} V ${y + radius} ` +
            `A ${radius} ${radius} 0 0 1 ${x + radius} ${y} Z`
        );
    }
    if (shape === 'boolean') {
        // 布尔报告器：六边形（上游 `makeHexagonal`：尖角跨度 = min(高/2, 48)，
        // 只按高度取，没有块宽维度的收窄）。
        const tip = Math.min(h / 2, BOOLEAN_MAX_TIP);
        return (
            `M ${x + tip} ${y} H ${right - tip} L ${right} ${y + h / 2} ` +
            `L ${right - tip} ${bottom} H ${x + tip} L ${x} ${y + h / 2} Z`
        );
    }
    // 兜底：未知形状名按普通堆叠块画（底部带凸榫）。
    return stackPath(x, y, w, h, true);
}

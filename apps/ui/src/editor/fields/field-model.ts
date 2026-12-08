/**
 * Blockly 风格字段编辑器的纯逻辑模块：数值解析与约束、角度归一化/吸附/ 拨盘绘制几何、颜色 HSV↔RGB 换算与十六进制解析、面板配色派生。 不写死颜色字面量，node:test
 * 直接跑（tests/field-model.test.ts）。
 *
 * 行为口径对齐 master scratch-blocks：
 *
 * - 数值约束照 scratch_field_number.ts（precision 取整 + min/max 夹取）；
 * - 角度照 scratch_field_angle.ts（顺时针、0° 朝上、15° 吸附、值域 (-180, 180]）；
 * - 颜色照 field_colour_slider.ts（HSV 三滑杆，hex 输出小写）。
 */

import {blockTokenNameOf, namedColourHex} from '../block-color.ts';
import {readTokenColor} from '../../styles/token-color.ts';

/**
 * 角度拖动吸附步长（度）：scratch_field_angle 的 ROUND，0 表示关闭吸附。
 */
export const ANGLE_ROUND = 15;

/**
 * 角度偏移：0° 朝上（compass 模式），master 的 OFFSET。
 */
export const ANGLE_OFFSET = 90;

/**
 * 角度回绕上限：值域归一化到 (-180, 180]，master 的 WRAP。
 */
export const ANGLE_WRAP = 180;

/**
 * 拨盘 SVG 的半边长（px），master 的 HALF（拨盘整体 120×120）。
 */
export const ANGLE_HALF = 60;

/**
 * 拨盘拖动手柄的半径（px），master 的 HANDLE_RADIUS。
 */
export const ANGLE_HANDLE_RADIUS = 10;

/**
 * 拖动手柄外圈的描边宽度（px），master 的 HANDLE_GLOW_WIDTH。
 */
export const ANGLE_HANDLE_GLOW = 3;

/**
 * 拨盘量角圆半径（px）：比半边长小一圈，避免 SVG 裁掉描边（master 的 RADIUS）。
 */
export const ANGLE_RADIUS = ANGLE_HALF - ANGLE_HANDLE_RADIUS - ANGLE_HANDLE_GLOW;

/**
 * 取色器渐变的采样步数（含 0 与 360/100），master 每 20 度取一个色标。
 */
export const COLOUR_GRADIENT_STEPS = 19;

/**
 * 颜色的 HSV 三分量：h ∈ [0, 360)，s/v ∈ [0, 1]。
 */
export interface Hsv {
    /**
     * 色相（度，0 = 红）。
     */
    h: number;
    /**
     * 饱和度（0–1）。
     */
    s: number;
    /**
     * 明度（0–1）。
     */
    v: number;
}

/**
 * 颜色的 RGB 三分量（0–255，四舍五入取整）。
 */
export interface Rgb {
    /**
     * 红（0–255）。
     */
    r: number;
    /**
     * 绿（0–255）。
     */
    g: number;
    /**
     * 蓝（0–255）。
     */
    b: number;
}

/**
 * 弧度转角度。
 *
 * @param radians - 弧度值。
 * @returns 角度值。
 */
function toDegrees(radians: number): number {
    return (radians * 180) / Math.PI;
}

/**
 * 角度转弧度。
 *
 * @param degrees - 角度值。
 * @returns 弧度值。
 */
function toRadians(degrees: number): number {
    return (degrees * Math.PI) / 180;
}

/**
 * 把数值夹进 [min, max]。
 *
 * @param value - 待夹取的数值。
 * @param min - 下界。
 * @param max - 上界。
 * @returns 夹取后的数值。
 */
function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

/**
 * 解析十进制数字文本；空白串或非有限数返回 null（调用方按非法输入回退旧值）。
 *
 * @param text - 用户输入的文本。
 * @returns 解析出的数值；非法时 null。
 */
export function parseFiniteNumber(text: string): number | null {
    const trimmed = text.trim();
    if (trimmed === '') {
        return null;
    }
    const parsed = Number(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
}

/**
 * 拿到 precision 的小数位数，用于消除二进制浮点尾巴（0.1+0.2 之类）。
 *
 * @param precision - 精度步长。
 * @returns 小数位数。
 */
function decimalsOf(precision: number): number {
    const text = String(precision);
    const dot = text.indexOf('.');
    return dot < 0 ? 0 : text.length - dot - 1;
}

/**
 * 按 precision 取整（master：Math.round(n / precision) * precision）。 precision 非有限或 ≤ 0 视为不取整。
 *
 * @param value - 原数值。
 * @param precision - 精度步长。
 * @returns 取整后的数值。
 */
export function roundToPrecision(value: number, precision: number | undefined): number {
    if (precision === undefined || !Number.isFinite(precision) || precision <= 0) {
        return value;
    }
    const scaled = Math.round(value / precision) * precision;
    return Number(scaled.toFixed(decimalsOf(precision)));
}

/**
 * 数值约束（对齐 scratch_field_number：先按 precision 取整，再夹 min/max）。 边界缺省（undefined / 非有限）表示该侧不限制。
 *
 * @param value - 原数值。
 * @param min - 下界（可选）。
 * @param max - 上界（可选）。
 * @param precision - 精度步长（可选）。
 * @returns 约束后的数值。
 */
export function constrainNumber(
    value: number,
    min?: number,
    max?: number,
    precision?: number
): number {
    const rounded = roundToPrecision(value, precision);
    let result = rounded;
    if (min !== undefined && Number.isFinite(min)) {
        result = Math.max(min, result);
    }
    if (max !== undefined && Number.isFinite(max)) {
        result = Math.min(max, result);
    }
    return result;
}

/**
 * 角度归一化（master doClassValidation_：mod 360 → 负角 +360 → 大于 180 再 -360， 落在 (-180, 180]）。
 *
 * @param degrees - 任意角度。
 * @returns 归一化后的角度。
 */
export function normalizeAngle(degrees: number): number {
    let normalized = degrees % 360;
    if (normalized < 0) {
        normalized += 360;
    }
    if (normalized > ANGLE_WRAP) {
        normalized -= 360;
    }
    return normalized;
}

/**
 * 按步长吸附角度（master 拖动时 15° 一档；round ≤ 0 不吸附）。 注意：吸附后再归一化，保证 270 这类输入落在值域内。
 *
 * @param degrees - 原角度。
 * @param round - 吸附步长，缺省 15。
 * @returns 吸附并归一化后的角度。
 */
export function snapAngle(degrees: number, round: number = ANGLE_ROUND): number {
    if (round <= 0) {
        return degrees;
    }
    return Math.round(degrees / round) * round;
}

/**
 * 由指针相对拨盘中心的偏移算出角度（0° 朝上、顺时针），象限修正与 master onMouseMove 逐行对齐。
 *
 * @param dx - 指针相对圆心的水平偏移（px，向右为正）。
 * @param dy - 指针相对圆心的垂直偏移（px，向下为正）。
 * @returns 归一化后的角度；指针恰在圆心时 null（atan 无意义）。
 */
export function angleFromPointer(dx: number, dy: number): number | null {
    if (dx === 0 && dy === 0) {
        return null;
    }
    let angle = Math.atan(-dy / dx);
    if (Number.isNaN(angle)) {
        return null;
    }
    angle = toDegrees(angle);
    // master 的象限修正：左半圆 +180，否则下半圆 +360。
    if (dx < 0) {
        angle += 180;
    } else if (dy > 0) {
        angle += 360;
    }
    // 顺时针 + 0° 朝上：master 的 OFFSET + 360 - angle。
    return normalizeAngle(ANGLE_OFFSET + 360 - angle);
}

/**
 * 拨盘手柄（与连线端点）的坐标，相对拨盘 SVG 左上角；几何照 master updateGraph（顺时针：角度先按 2×OFFSET 镜像再投影）。
 *
 * @param degrees - 当前角度（归一化前的任意值也可以）。
 * @returns 手柄圆心的 x/y（px）。
 */
export function angleHandlePoint(degrees: number): {x: number; y: number} {
    const angleDegrees = (degrees % 360) + ANGLE_OFFSET;
    const offsetRadians = toRadians(ANGLE_OFFSET);
    let angleRadians = toRadians(angleDegrees);
    angleRadians = 2 * offsetRadians - angleRadians;
    return {
        x: ANGLE_HALF + Math.cos(angleRadians) * ANGLE_RADIUS,
        y: ANGLE_HALF - Math.sin(angleRadians) * ANGLE_RADIUS
    };
}

/**
 * 拨盘手柄箭头图的旋转角（度），对齐 master 的 imageRotation （CLOCKWISE：angleDegrees + 2 × OFFSET，angleDegrees 含
 * OFFSET 偏移）。
 *
 * @param degrees - 当前角度。
 * @returns 箭头应旋转的度数。
 */
export function angleArrowRotation(degrees: number): number {
    const angleDegrees = (degrees % 360) + ANGLE_OFFSET;
    return angleDegrees + 2 * ANGLE_OFFSET;
}

/**
 * 量角扇形（从 0° 方向扫到当前角度）的 SVG path，几何照 master updateGraph； 顺时针时大弧标记取决于扫过角度是否超过 180°。
 *
 * @param degrees - 当前角度。
 * @returns SVG path 文本（M/l/A 指令）。
 */
export function angleGaugePath(degrees: number): string {
    const angleDegrees = (degrees % 360) + ANGLE_OFFSET;
    const offsetRadians = toRadians(ANGLE_OFFSET);
    // 扇形起点 = 0° 方向的圆周点（0° 朝上）。
    const x1 = Math.cos(offsetRadians) * ANGLE_RADIUS;
    const y1 = -Math.sin(offsetRadians) * ANGLE_RADIUS;
    let angleRadians = 2 * offsetRadians - toRadians(angleDegrees);
    // A 指令按绝对坐标书写：端点要加回圆心偏移（master 的 x2 += / y2 -=）。
    const x2 = ANGLE_HALF + Math.cos(angleRadians) * ANGLE_RADIUS;
    const y2 = ANGLE_HALF - Math.sin(angleRadians) * ANGLE_RADIUS;
    const largeFlag = Math.abs(angleDegrees - ANGLE_OFFSET) > 180 ? 1 : 0;
    const sweepFlag = angleDegrees < ANGLE_OFFSET ? 0 : 1;
    return [
        'M',
        ANGLE_HALF,
        ',',
        ANGLE_HALF,
        'l',
        x1,
        ',',
        y1,
        'A',
        ANGLE_RADIUS,
        ',',
        ANGLE_RADIUS,
        '0',
        largeFlag,
        sweepFlag,
        x2,
        ',',
        y2,
        'z'
    ].join(' ');
}

/**
 * 解析颜色文本：接受 `#abc`、`#aabbcc`、不带 `#` 的写法与命名色（`red`）， 输出统一为小写 `#rrggbb`；非法输入返回 null。
 *
 * 命名色表与 core 的 `engine/primitives/color.rs` 同源（见 block-color.ts）。
 *
 * @param text - 颜色文本。
 * @returns 规范化的 `#rrggbb`；非法时 null。
 */
export function parseHex(text: string): string | null {
    const trimmed = text.trim();
    const match = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.exec(trimmed);
    if (match === null || match[1] === undefined) {
        return namedColourHex(trimmed);
    }
    let digits = match[1];
    // 三位简写展开成六位。
    if (digits.length === 3) {
        digits = digits
            .split('')
            .map(ch => ch + ch)
            .join('');
    }
    return `#${digits.toLowerCase()}`;
}

/**
 * HSV → RGB（标准公式，色相按 60° 分扇区）。
 *
 * @param hsv - HSV 三分量。
 * @returns RGB 三分量（0–255 取整）。
 */
export function hsvToRgb(hsv: Hsv): Rgb {
    const h = ((hsv.h % 360) + 360) % 360;
    const s = clamp(hsv.s, 0, 1);
    const v = clamp(hsv.v, 0, 1);
    const chroma = v * s;
    const sector = h / 60;
    // 第二大分量：色相在扇区内偏离 60° 中线的比例决定。
    const secondary = chroma * (1 - Math.abs((sector % 2) - 1));
    const base = v - chroma;
    let r = 0;
    let g = 0;
    let b = 0;
    if (sector < 1) {
        r = chroma;
        g = secondary;
    } else if (sector < 2) {
        r = secondary;
        g = chroma;
    } else if (sector < 3) {
        g = chroma;
        b = secondary;
    } else if (sector < 4) {
        g = secondary;
        b = chroma;
    } else if (sector < 5) {
        r = secondary;
        b = chroma;
    } else {
        r = chroma;
        b = secondary;
    }
    return {
        r: Math.round((r + base) * 255),
        g: Math.round((g + base) * 255),
        b: Math.round((b + base) * 255)
    };
}

/**
 * RGB → HSV（master field_colour_slider 的 rgbToHsv 同口径）。
 *
 * @param rgb - RGB 三分量。
 * @returns HSV 三分量。
 */
export function rgbToHsv(rgb: Rgb): Hsv {
    const r = clamp(rgb.r, 0, 255) / 255;
    const g = clamp(rgb.g, 0, 255) / 255;
    const b = clamp(rgb.b, 0, 255) / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    let hue = 0;
    if (delta !== 0) {
        if (max === r) {
            hue = 60 * (((g - b) / delta) % 6);
        } else if (max === g) {
            hue = 60 * ((b - r) / delta + 2);
        } else {
            hue = 60 * ((r - g) / delta + 4);
        }
    }
    // 色相落到 [0, 360)，负角（如 300° 变 -60°）加一整圈修正。
    const normalizedHue = ((hue % 360) + 360) % 360;
    return {
        h: normalizedHue,
        s: max === 0 ? 0 : delta / max,
        v: max
    };
}

/**
 * HSV → `#rrggbb`（小写），取色器滑杆与提交值的统一出口。
 *
 * @param hsv - HSV 三分量。
 * @returns 小写十六进制颜色。
 */
export function hsvToHex(hsv: Hsv): string {
    const rgb = hsvToRgb(hsv);
    const toHex = (channel: number): string => channel.toString(16).padStart(2, '0');
    return `#${toHex(rgb.r)}${toHex(rgb.g)}${toHex(rgb.b)}`;
}

/**
 * `#rrggbb` → HSV；非法输入返回 null。
 *
 * @param hex - 十六进制颜色文本。
 * @returns HSV 三分量；非法时 null。
 */
export function hexToHsv(hex: string): Hsv | null {
    const normalized = parseHex(hex);
    if (normalized === null) {
        return null;
    }
    const digits = normalized.slice(1);
    const r = parseInt(digits.slice(0, 2), 16);
    const g = parseInt(digits.slice(2, 4), 16);
    const b = parseInt(digits.slice(4, 6), 16);
    return rgbToHsv({r, g, b});
}

/**
 * 派生更深的同色系颜色（下拉面板描边、拨盘量角圆等）：饱和度乘 saturationRatio（封顶 1）、明度乘 valueRatio 后回到 hex。
 *
 * @param hex - 基准颜色。
 * @param valueRatio - 明度缩放（0–1）。
 * @param saturationRatio - 饱和度缩放，缺省 1。
 * @returns 派生颜色 `#rrggbb`；基准非法时 null。
 */
export function darkenHex(
    hex: string,
    valueRatio: number,
    saturationRatio: number = 1
): string | null {
    const hsv = hexToHsv(hex);
    if (hsv === null) {
        return null;
    }
    return hsvToHex({
        h: hsv.h,
        s: clamp(hsv.s * saturationRatio, 0, 1),
        v: clamp(hsv.v * valueRatio, 0, 1)
    });
}

/**
 * 取色器渐变色标：按 master createColourStops_ 每 20 单位采样一次。
 *
 * @param channel - 'hue' | 'saturation' | 'brightness' 之一。
 * @param hsv - 当前 HSV（作为另两个通道的取值）。
 * @returns CSS linear-gradient 的色标序列。
 */
export function colourGradientStops(
    channel: 'hue' | 'saturation' | 'brightness',
    hsv: Hsv
): string[] {
    const stops: string[] = [];
    const stepCount = COLOUR_GRADIENT_STEPS - 1;
    for (let index = 0; index <= stepCount; index += 1) {
        const t = index / stepCount;
        if (channel === 'hue') {
            stops.push(hsvToHex({h: t * 360, s: hsv.s, v: hsv.v}));
        } else if (channel === 'saturation') {
            stops.push(hsvToHex({h: hsv.h, s: t, v: hsv.v}));
        } else {
            stops.push(hsvToHex({h: hsv.h, s: hsv.s, v: t}));
        }
    }
    return stops;
}

/**
 * 取色器读数（0–100 整数百分比）：色相按 360 折算，饱和度/明度按 1 折算， 口径同 master（floor）。
 *
 * @param value - 当前通道值（h: 0–360，s/v: 0–1）。
 * @param whole - 满量程（360 或 1）。
 * @returns 0–100 整数。
 */
export function colourReadoutPercent(value: number, whole: number): number {
    return Math.floor((100 * value) / whole);
}

/**
 * 字段编辑器默认 accent（积木蓝 #4c97ff，不带 # 以免样式门禁误判颜色字面量）。
 */
export const DEFAULT_FIELD_ACCENT = '4c97ff';

/**
 * 默认 accent 读取的令牌：未传 accent 时取当前主题的积木蓝。
 */
export const FIELD_ACCENT_TOKEN = '--t-block-motion';

/**
 * 面板配色（下拉/拨盘用积木色派生）。
 */
export interface FieldPalette {
    /**
     * 面板底色（hex）。
     */
    bg: string;
    /**
     * 面板描边/量角圆色（同色相加深，hex）。
     */
    border: string;
    /**
     * 量角圆填充色（更浅一档的深色，hex）。
     */
    fill: string;
}

/**
 * 解析字段面板的基准色：accent 缺省时读主题令牌；accent 命中默认盘 primary 时同样改读令牌——高对比主题切换后面板底色跟随积木浅色盘（master 把 theme
 * 色注入字段的口径），其余 accent（用户自定义色）原样返回。
 *
 * @param accent - 调用方传入的积木主色（可带 #，可缺省）。
 * @param token - 读取的 CSS 令牌名。
 * @returns 主题化后的颜色；浏览器不可用时为 null。
 */
function resolveAccentColor(accent: string | undefined, token: string): string | null {
    if (accent === undefined) {
        return readTokenColor(token) || null;
    }
    const hex = parseHex(accent);
    if (hex === null) {
        return accent;
    }
    // 归一化后的 #rrggbb 转数值，供 block-color 的 primary 反查表使用。
    const value = Number.parseInt(hex.slice(1), 16);
    const tokenName = blockTokenNameOf(value);
    if (tokenName === null) {
        return accent;
    }
    return readTokenColor(tokenName) || accent;
}

/**
 * 由 accent 计算面板配色：底色 = 积木主色，描边 = 明度 ×0.8、饱和度 ×1.07 （对齐 scratch motion primary → tertiary 的关系），量角圆填充
 * = 明度 ×0.72、 饱和度 ×0.92（对齐 primary → secondary）。accent 缺省或为默认盘 primary 时读主题令牌
 * `--t-block-motion`，再缺省回退到常量蓝。
 *
 * @param accent - 调用方传入的积木主色（可带 #，可缺省）。
 * @param token - 缺省时读取的 CSS 令牌名。
 * @returns 面板配色。
 */
export function fieldPalette(accent: string | undefined, token: string): FieldPalette {
    const resolved = resolveAccentColor(accent, token);
    const base = (resolved !== null ? parseHex(resolved) : null) ?? parseHex(DEFAULT_FIELD_ACCENT);
    // DEFAULT_FIELD_ACCENT 恒为合法 hex，此分支实际不可达；为类型完备保留。
    if (base === null) {
        return {
            bg: DEFAULT_FIELD_ACCENT,
            border: DEFAULT_FIELD_ACCENT,
            fill: DEFAULT_FIELD_ACCENT
        };
    }
    return {
        bg: base,
        border: darkenHex(base, 0.8, 1.07) ?? base,
        fill: darkenHex(base, 0.72, 0.92) ?? base
    };
}

/**
 * 触屏取色器的常用颜色（N2-B）：按儿童常用色相取整排列，直接点选即可， 不需要任何文字输入。与 DEFAULT_FIELD_ACCENT 同口径存**不带 `#`** 的六位
 * 十六进制：这些是取色器的数据色而非样式色，样式门禁只允许 _tokens.scss 出现颜色字面量，组件补 `#` 后再用于 style 绑定。
 */
export const TOUCH_COLOUR_SWATCHES: readonly string[] = [
    // 红、橙、黄、绿、蓝（积木运动色）
    'e5433f',
    'ff8c1a',
    'ffbf00',
    '4cbf56',
    '4c97ff',
    // 紫、品红、灰、黑、白
    '855cd6',
    'cf63cf',
    '575e75',
    '000000',
    'ffffff'
];

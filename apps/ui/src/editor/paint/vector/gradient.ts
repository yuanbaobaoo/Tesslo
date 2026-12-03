// 矢量填充渐变：类型枚举、渐变规格构造、选择态读回、图元写回与次色生成。
//
// 语义对拍 master scratch-paint：
// - 类型枚举 src/lib/gradient-types.js（SOLID/HORIZONTAL/VERTICAL/RADIAL）；
// - 规格与写回 helper/style-path.js 的 createGradientObject / applyColorToSelection /
//   applyGradientTypeToSelection / swapColorsInSelection / getColorsFromSelection；
// - 次色生成 helper/style-path.js 的 generateSecondaryColor（HSB 色相 −72°）。
//
// 本仓没有 paper.js：渐变以 SVG `<linearGradient>/<radialGradient>` + `stop` 表示，
// 坐标一律 userSpaceOnUse（与 paper 导出 SVG 的口径一致）。纯计算部分（端点、
// 透明色替换、类型推断、stop 改写决策）不依赖 DOM，node:test 直接覆盖；DOM 写回
// 只使用 Element/getAttribute/setAttribute/children 等标准接口，单测用最小 mock。

import {hsvToHex, hexToHsv} from '../paint-engine.ts';
import type {BBox, Vec2} from './geometry.ts';

/**
 * 渐变类型（与 master `GradientTypes` 一一对应）。
 */
export type GradientType = 'solid' | 'horizontal' | 'vertical' | 'radial';

/**
 * 全部渐变类型（面板四类型按钮的渲染顺序）。
 */
export const GRADIENT_TYPES: readonly GradientType[] = [
    'solid',
    'horizontal',
    'vertical',
    'radial'
];

/**
 * 面板色值的「多值」哨兵（多选颜色不一致或渐变 stop 数不受支持）。
 */
export const GRADIENT_MIXED = 'mixed';

/**
 * 可着色的 paint 属性：填充或轮廓（渐变写回与之对称）。
 */
export type GradientPaint = 'fill' | 'stroke';

/**
 * 面板色值：CSS 颜色串、null（透明）或 GRADIENT_MIXED。
 */
export type GradientColorValue = string | null | typeof GRADIENT_MIXED;

/**
 * 单个渐变 stop 的可写表示。
 */
export interface GradientStopSpec {
    /**
     * Stop-color（十六进制或命名色）。
     */
    color: string;
    /**
     * Stop-opacity（0..1）。
     */
    opacity: number;
}

/**
 * 线性渐变几何（userSpaceOnUse 的端点）。
 */
export interface LinearGradientSpec {
    /**
     * 类型判别。
     */
    kind: 'linear';
    /**
     * 两个 stop（主色 / 次色）。
     */
    stops: [GradientStopSpec, GradientStopSpec];
    /**
     * 起点 X。
     */
    x1: number;
    /**
     * 起点 Y。
     */
    y1: number;
    /**
     * 终点 X。
     */
    x2: number;
    /**
     * 终点 Y。
     */
    y2: number;
}

/**
 * 径向渐变几何（userSpaceOnUse 的圆心与半径）。
 */
export interface RadialGradientSpec {
    /**
     * 类型判别。
     */
    kind: 'radial';
    /**
     * 两个 stop（主色 / 次色）。
     */
    stops: [GradientStopSpec, GradientStopSpec];
    /**
     * 圆心 X。
     */
    cx: number;
    /**
     * 圆心 Y。
     */
    cy: number;
    /**
     * 半径。
     */
    r: number;
}

/**
 * 可写进 SVG 的渐变几何规格。
 */
export type GradientGeometrySpec = LinearGradientSpec | RadialGradientSpec;

/**
 * 单个图元读回的渐变状态。
 */
export interface ElementGradientState {
    /**
     * 类型（线性一律先报 horizontal，竖直方向记在 vertical 上）。
     */
    type: GradientType;
    /**
     * 主色；null 为透明，GRADIENT_MIXED 为多值。
     */
    color1: GradientColorValue;
    /**
     * 次色；null 为透明，GRADIENT_MIXED 为多值。
     */
    color2: GradientColorValue;
    /**
     * 线性渐变端点是否竖直（选择合并时用于把首项升级为 vertical）。
     */
    vertical: boolean;
}

/**
 * 选择集合并后的渐变状态（面板显示用）。
 */
export interface GradientReadState {
    /**
     * 类型。
     */
    type: GradientType;
    /**
     * 主色。
     */
    color1: GradientColorValue;
    /**
     * 次色。
     */
    color2: GradientColorValue;
}

/**
 * 写回图元的完整填充状态。
 */
export interface GradientApplyState {
    /**
     * 目标类型。
     */
    type: GradientType;
    /**
     * 主色（null 为透明）。
     */
    color1: string | null;
    /**
     * 次色（null 为透明）。
     */
    color2: string | null;
    /**
     * 径向圆心（图元局部坐标；缺省用包围盒中心）。
     */
    radialCenter?: Vec2 | null;
    /**
     * 最小渐变长度（描边宽度；缺省 1e-2，对拍 master）。
     */
    minSize?: number;
    /**
     * 强制按目标包围盒重算几何（新形状/油漆桶改径向圆心时置真）。
     */
    forceGeometry?: boolean;
}

/**
 * 渐变最小长度（master `createGradientObject` 的缺省 minSize）。
 */
export const GRADIENT_MIN_SIZE = 1e-2;

/**
 * 梯度最小尺寸比较容差（判断「两端点是否已经竖直/水平」）。
 */
const DIRECTION_EPSILON = 1e-8;

/**
 * 竖直方向角（度）。master 用 `Math.abs(direction.angle) === 90` 判定。
 */
const VERTICAL_ANGLE = 90;

/**
 * SVGGradientElement 标签（按类型创建）。
 */
const LINEAR_GRADIENT_TAG = 'linearGradient';

/**
 * 径向渐变标签。
 */
const RADIAL_GRADIENT_TAG = 'radialGradient';

/**
 * Stop 标签。
 */
const STOP_TAG = 'stop';

/**
 * Defs 容器标签。
 */
const DEFS_TAG = 'defs';

/**
 * 渐变 id 前缀（与导入素材的 id 隔离）。
 */
const GRADIENT_ID_PREFIX = 'tesslo-gradient';

/**
 * SVG 命名空间（与 document.ts 同值；独立声明避免循环依赖）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 渐变坐标单位：userSpaceOnUse（paper 导出 SVG 的口径；绝对坐标）。
 */
const GRADIENT_UNITS_USER_SPACE = 'userSpaceOnUse';

/**
 * SVG 默认填充色（fill 属性缺省时为黑）。
 */
const SVG_DEFAULT_FILL = 'black';

/**
 * 透明 stop 的 RGB 占位色（opacity 为 0 时 RGB 不影响观感，与 master 的黑色透明一致）。
 */
const TRANSPARENT_STOP_COLOR = 'black';

/**
 * 把十六进制颜色串归一化为 #rrggbb（支持 #rgb/#rgba/#rrggbb/#rrggbbaa 与 rgb()/rgba()）。
 *
 * @param value - CSS 颜色串。
 * @returns 归一化后的 #rrggbb 与 alpha（0..1）；无法解析返回 null。
 */
function parseCssColor(value: string): {hex: string; alpha: number} | null {
    const trimmed = value.trim().toLowerCase();
    if (trimmed === 'transparent') {
        // 透明色的 RGB 无意义；调用方在 alpha 0 时直接归为透明。
        return {hex: 'black', alpha: 0};
    }
    const hexMatch = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(trimmed);
    if (hexMatch !== null && hexMatch[1] !== undefined) {
        const digits = hexMatch[1];
        const expand = (part: string): string => (part.length === 1 ? `${part}${part}` : part);
        let red: string;
        let green: string;
        let blue: string;
        let alpha = 1;
        if (digits.length === 3 || digits.length === 4) {
            red = expand(digits.slice(0, 1));
            green = expand(digits.slice(1, 2));
            blue = expand(digits.slice(2, 3));
            if (digits.length === 4) {
                alpha = Number.parseInt(expand(digits.slice(3, 4)), 16) / 255;
            }
        } else {
            red = digits.slice(0, 2);
            green = digits.slice(2, 4);
            blue = digits.slice(4, 6);
            if (digits.length === 8) {
                alpha = Number.parseInt(digits.slice(6, 8), 16) / 255;
            }
        }
        return {hex: `#${red}${green}${blue}`, alpha};
    }
    // rgb()/rgba()：避免在源码里出现颜色函数调用形态（样式门禁），用非贪婪分组解析。
    const functional =
        /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+%?))?\s*\)$/.exec(trimmed);
    if (functional !== null) {
        const channel = (raw: string | undefined): number =>
            Math.max(0, Math.min(255, Math.round(Number(raw ?? '0'))));
        const red = channel(functional[1]);
        const green = channel(functional[2]);
        const blue = channel(functional[3]);
        const alphaRaw = functional[4];
        let alpha = 1;
        if (alphaRaw !== undefined) {
            alpha = alphaRaw.endsWith('%')
                ? Math.max(0, Math.min(1, Number(alphaRaw.slice(0, -1)) / 100))
                : Math.max(0, Math.min(1, Number(alphaRaw)));
        }
        const toHex = (value: number): string => value.toString(16).padStart(2, '0');
        return {hex: `#${toHex(red)}${toHex(green)}${toHex(blue)}`, alpha};
    }
    return null;
}

/**
 * 色值是否为透明（null、none、transparent 或 alpha 0 的颜色串）。
 *
 * @param value - 色值。
 * @returns 透明为真。
 */
export function isTransparentColor(value: string | null): boolean {
    if (value === null) {
        return true;
    }
    if (value === 'none') {
        return true;
    }
    const parsed = parseCssColor(value);
    return parsed !== null && parsed.alpha <= 0;
}

/**
 * 把色值归一化成可稳定比较的十六进制串（无法解析时原样返回）。
 *
 * @param value - 色值。
 * @returns 归一化颜色串。
 */
export function normalizeColor(value: string): string {
    const parsed = parseCssColor(value);
    return parsed === null ? value : parsed.hex;
}

/**
 * 生成与主色对比明显的次色（master `generateSecondaryColor` 的 HSB 规则）：
 *
 * - 主色为 MIXED → null；
 * - 主色为空/透明 → 兜底色（master 用 DEFAULT_COLOR 紫）；
 * - 饱和度 ≤ 15 或亮度 ≤ 40：改亮度（当前亮度 < 55 提亮到 100，否则压到 10）， 且不再转色相（低饱和下转色相看不出来）；
 * - 其余：色相 −72°（本仓 HSV 刻度 0..100，即 −20）。
 *
 * @param primary - 主色。
 * @param fallbackColor - 主色为空/透明时的兜底色（调用方传令牌默认色）。
 * @returns 次色；主色为 MIXED 时 null。
 */
export function generateSecondaryColor(
    primary: string | null,
    fallbackColor: string | null = null
): string | null {
    if (primary === GRADIENT_MIXED) {
        return null;
    }
    if (primary === null || isTransparentColor(primary)) {
        return fallbackColor;
    }
    // 命名色无法换算 HSB：黑白这一对按 master 的亮度翻转结果直接兜底。
    if (primary === 'black') {
        return 'white';
    }
    if (primary === 'white') {
        return 'black';
    }
    const parsed = parseCssColor(primary);
    if (parsed === null) {
        return primary;
    }
    const hsv = hexToHsv(parsed.hex);
    if (hsv === null) {
        return primary;
    }
    const desaturated = hsv.saturation <= 15;
    let {hue, saturation, brightness} = hsv;
    if (desaturated || brightness <= 40) {
        brightness = brightness < 55 ? 100 : 10;
    }
    if (!desaturated) {
        hue -= 20;
    }
    return hsvToHex(hue, saturation, brightness);
}

/**
 * 构造一对 stop（透明色替换为「另一色同 RGB、alpha 0」，避免渐变发灰/穿黑）。
 *
 * @param color1 - 主色（null 为透明）。
 * @param color2 - 次色（null 为透明）。
 * @returns 两个 stop。
 */
export function buildGradientStops(
    color1: string | null,
    color2: string | null
): [GradientStopSpec, GradientStopSpec] {
    const first =
        color1 === null
            ? {color: color2 ?? TRANSPARENT_STOP_COLOR, opacity: 0}
            : {color: color1, opacity: 1};
    const second =
        color2 === null
            ? {color: color1 ?? TRANSPARENT_STOP_COLOR, opacity: 0}
            : {color: color2, opacity: 1};
    return [first, second];
}

/**
 * 计算渐变几何（master `createGradientObject` 的端点口径）。
 *
 * @param type - 渐变类型（非 solid）。
 * @param bounds - 图元局部包围盒。
 * @param radialCenter - 径向圆心（局部坐标；缺省包围盒中心）。
 * @param minSize - 最小长度（缺省 1e-2）。
 * @returns 几何规格。
 */
export function createGradientGeometry(
    type: Exclude<GradientType, 'solid'>,
    bounds: BBox,
    radialCenter?: Vec2 | null,
    minSize?: number
): GradientGeometrySpec {
    const width = Math.max(0, bounds.maxX - bounds.minX);
    const height = Math.max(0, bounds.maxY - bounds.minY);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerY = (bounds.minY + bounds.maxY) / 2;
    const minimum = minSize === undefined || minSize === 0 ? GRADIENT_MIN_SIZE : minSize;
    if (type === 'radial') {
        const center = radialCenter ?? [centerX, centerY];
        return {
            kind: 'radial',
            stops: buildGradientStops(null, null),
            cx: center[0],
            cy: center[1],
            r: Math.max(Math.max(width, height) / 2, minimum / 2)
        };
    }
    if (type === 'horizontal') {
        let startX = bounds.minX;
        let endX = bounds.maxX;
        const gradientSize = Math.abs(endX - startX);
        if (gradientSize < minimum) {
            const sizeDiff = (minimum - gradientSize) / 2;
            startX -= sizeDiff;
            endX += sizeDiff;
        }
        return {
            kind: 'linear',
            stops: buildGradientStops(null, null),
            x1: startX,
            y1: centerY,
            x2: endX,
            y2: centerY
        };
    }
    let startY = bounds.minY;
    let endY = bounds.maxY;
    const gradientSize = Math.abs(endY - startY);
    if (gradientSize < minimum) {
        const sizeDiff = (minimum - gradientSize) / 2;
        startY -= sizeDiff;
        endY += sizeDiff;
    }
    return {
        kind: 'linear',
        stops: buildGradientStops(null, null),
        x1: centerX,
        y1: startY,
        x2: centerX,
        y2: endY
    };
}

/**
 * 构造可直接写进 SVG 的渐变表示（master `createGradientObject` 的等价物）。 SOLID 直接返回色串（null 表示透明），其余返回几何 + stop 规格。
 *
 * @param color1 - 主色（null 为透明）。
 * @param color2 - 次色（null 为透明）。
 * @param type - 渐变类型。
 * @param bounds - 图元局部包围盒。
 * @param radialCenter - 径向圆心（局部坐标；缺省包围盒中心）。
 * @param minSize - 最小渐变长度（缺省 1e-2）。
 * @returns 纯色串（solid）或渐变规格。
 */
export function createGradientFill(
    color1: string | null,
    color2: string | null,
    type: GradientType,
    bounds: BBox,
    radialCenter?: Vec2 | null,
    minSize?: number
): string | null | GradientGeometrySpec {
    if (type === 'solid') {
        return color1;
    }
    const geometry = createGradientGeometry(type, bounds, radialCenter, minSize);
    return {...geometry, stops: buildGradientStops(color1, color2)};
}

/**
 * 解析 fill/stroke 里的 `url(#id)` 引用。
 *
 * @param value - 属性值。
 * @returns 渐变 id；不是同文档引用返回 null。
 */
export function parseGradientReference(value: string | null): string | null {
    if (value === null) {
        return null;
    }
    const match = /^url\(\s*["']?#([^"')\s]+)["']?\s*\)$/.exec(value.trim());
    return match === null || match[1] === undefined ? null : match[1];
}

/**
 * 递归按 id 查找元素（不依赖 getElementById/CSS 转义；覆盖根与 defs）。
 *
 * @param root - 查找起点。
 * @param id - 目标 id。
 * @returns 命中元素或 null。
 */
function findElementById(root: Element, id: string): Element | null {
    if (root.getAttribute('id') === id) {
        return root;
    }
    for (const child of [...root.children]) {
        const found = findElementById(child, id);
        if (found !== null) {
            return found;
        }
    }
    return null;
}

/**
 * 图元的 ownerSVGElement（根 <svg>）；元素本身是根时返回自身。
 *
 * @param element - 图元。
 * @returns 根元素或 null。
 */
function rootOf(element: Element): Element | null {
    const owner = (element as SVGElement).ownerSVGElement;
    if (owner !== undefined && owner !== null) {
        return owner;
    }
    if (element.localName === 'svg') {
        return element;
    }
    return null;
}

/**
 * 取渐变元素下的全部 stop（只看直接子元素）。
 *
 * @param gradient - 渐变元素。
 * @returns Stop 元素数组。
 */
function stopsOf(gradient: Element): Element[] {
    const stops: Element[] = [];
    for (const child of [...gradient.children]) {
        if (child.localName === STOP_TAG) {
            stops.push(child);
        }
    }
    return stops;
}

/**
 * 取图元实际生效的 paint 属性：自身未写时沿祖先链继承（SVG 继承语义； 导入的分组渐变常见 `<g fill="url(#id)">` + 无 paint 的子图元）。
 *
 * @param element - 图元。
 * @param paint - 目标属性（填充/轮廓）。
 * @returns 属性值；整条祖先链都没有返回 null。
 */
function effectivePaintOf(element: Element, paint: GradientPaint = 'fill'): string | null {
    const own = element.getAttribute(paint);
    if (own !== null) {
        return own;
    }
    let current = element.parentElement;
    while (current !== null) {
        const value = current.getAttribute(paint);
        if (value !== null) {
            return value;
        }
        if (current.localName === 'svg') {
            break;
        }
        current = current.parentElement;
    }
    return null;
}

/**
 * 图元当前引用的渐变（只认同文档 url(#id) 且目标是 linearGradient/radialGradient）。
 *
 * @param element - 图元。
 * @param paint - 目标属性（填充/轮廓）。
 * @returns 渐变元素；没有返回 null。
 */
function gradientOf(element: Element, paint: GradientPaint = 'fill'): Element | null {
    const root = rootOf(element);
    const id = parseGradientReference(effectivePaintOf(element, paint));
    if (root === null || id === null) {
        return null;
    }
    const found = findElementById(root, id);
    if (found === null) {
        return null;
    }
    const tag = found.localName;
    return tag === LINEAR_GRADIENT_TAG || tag === RADIAL_GRADIENT_TAG ? found : null;
}

/**
 * 读取 stop 的颜色与合成不透明度（stop-color alpha × stop-opacity）。
 *
 * @param stop - Stop 元素。
 * @returns 颜色（透明为 null）与不透明度。
 */
function readStopColor(stop: Element): {color: string | null; opacity: number} {
    const rawColor = stop.getAttribute('stop-color') ?? SVG_DEFAULT_FILL;
    const rawOpacity = Number(stop.getAttribute('stop-opacity') ?? '1');
    const stopOpacity = Number.isFinite(rawOpacity) ? Math.max(0, Math.min(1, rawOpacity)) : 1;
    const parsed = parseCssColor(rawColor);
    if (parsed === null) {
        // 命名色：不透明时原样保留；无法判断 alpha，按 stop-opacity 计。
        return stopOpacity <= 0
            ? {color: null, opacity: 0}
            : {color: rawColor, opacity: stopOpacity};
    }
    const combined = parsed.alpha * stopOpacity;
    if (combined <= 0) {
        return {color: null, opacity: 0};
    }
    // 颜色串里的 alpha 归入 stop-opacity，避免面板回写时二次乘 alpha。
    return {color: parsed.hex, opacity: combined};
}

/**
 * 线性渐变端点方向是否竖直（含端点写成百分比的对象包围盒坐标）。
 *
 * @param gradient - LinearGradient 元素。
 * @returns 竖直为真。
 */
export function isVerticalLinearGradient(gradient: Element): boolean {
    const coordinate = (name: string, fallback: string): number => {
        const raw = (gradient.getAttribute(name) ?? fallback).trim();
        const numeric = Number(raw.endsWith('%') ? raw.slice(0, -1) : raw);
        return Number.isFinite(numeric) ? numeric : 0;
    };
    const dx = coordinate('x2', '100%') - coordinate('x1', '0%');
    const dy = coordinate('y2', '0%') - coordinate('y1', '0%');
    if (Math.abs(dx) < DIRECTION_EPSILON) {
        return Math.abs(dy) > DIRECTION_EPSILON;
    }
    const angle = (Math.atan2(dy, dx) * 180) / Math.PI;
    return Math.abs(Math.abs(angle) - VERTICAL_ANGLE) < DIRECTION_EPSILON;
}

/**
 * 从图元读回填充渐变状态（master `_colorStateFromGradient` + `getColorsFromSelection` 的单项口径）。
 *
 * - 只认 2 个 stop；多于/少于 2 个时两色都为 GRADIENT_MIXED，类型回落 solid；
 * - 线性一律先报 horizontal，竖直方向记在 vertical 上（选择合并时按首项升级）。
 *
 * @param element - 图元（叶级绘制元素）。
 * @param resolveGradient - 可选的渐变解析器（单测注入；缺省按 ownerSVGElement 递归查找）。
 * @param paint - 目标属性（填充/轮廓；轮廓缺省为 none 而非黑）。
 * @returns 读回状态。
 */
export function readGradientState(
    element: Element,
    resolveGradient?: (id: string) => Element | null,
    paint: GradientPaint = 'fill'
): ElementGradientState {
    const currentPaint = effectivePaintOf(element, paint);
    if (currentPaint === null) {
        return {
            type: 'solid',
            color1: paint === 'fill' ? SVG_DEFAULT_FILL : null,
            color2: null,
            vertical: false
        };
    }
    const reference = parseGradientReference(currentPaint);
    if (reference === null) {
        return {
            type: 'solid',
            color1: isTransparentColor(currentPaint) ? null : currentPaint,
            color2: null,
            vertical: false
        };
    }
    const gradient =
        resolveGradient !== undefined
            ? resolveGradient(reference)
            : (() => {
                  const root = rootOf(element);
                  return root === null ? null : findElementById(root, reference);
              })();
    if (gradient === null) {
        return {type: 'solid', color1: null, color2: null, vertical: false};
    }
    const radial = gradient.localName === RADIAL_GRADIENT_TAG;
    const stops = stopsOf(gradient);
    if (stops.length !== 2) {
        return {
            type: 'solid',
            color1: GRADIENT_MIXED,
            color2: GRADIENT_MIXED,
            vertical: false
        };
    }
    const first = readStopColor(stops[0] as Element);
    const second = readStopColor(stops[1] as Element);
    return {
        type: radial ? 'radial' : 'horizontal',
        color1: first.color,
        color2: second.color,
        vertical: radial ? false : isVerticalLinearGradient(gradient)
    };
}

/**
 * 合并选择集里各叶级图元的渐变状态（master `getColorsFromSelection` 的聚合规则）： 颜色不一致 → 该项 MIXED；类型不一致（线性统一按 horizontal
 * 计）→ 类型回落 solid + 两色 MIXED； 最后若首项线性端点竖直，把 horizontal 升级为 vertical。
 *
 * @param states - 各图元读回状态（顺序与选中集一致）。
 * @returns 面板显示状态；空数组返回 solid/透明。
 */
export function mergeGradientStates(states: readonly ElementGradientState[]): GradientReadState {
    if (states.length === 0) {
        return {type: 'solid', color1: null, color2: null};
    }
    const first = states[0] as ElementGradientState;
    let type: GradientType = first.type === 'vertical' ? 'horizontal' : first.type;
    let color1: GradientColorValue = first.color1;
    let color2: GradientColorValue = first.color2;
    for (const state of states.slice(1)) {
        const rawType = state.type === 'vertical' ? 'horizontal' : state.type;
        if (state.color1 !== color1) {
            color1 = GRADIENT_MIXED;
        }
        if (state.color2 !== color2) {
            color2 = GRADIENT_MIXED;
        }
        if (rawType !== type) {
            type = 'solid';
            color1 = GRADIENT_MIXED;
            color2 = GRADIENT_MIXED;
        }
    }
    if (type !== 'solid' && first.vertical) {
        type = 'vertical';
    }
    return {type, color1, color2};
}

/**
 * 取图元局部包围盒（getBBox 不可用或未布局返回零盒）。
 *
 * @param element - 图元。
 * @returns 局部包围盒。
 */
export function elementLocalBBox(element: Element): BBox {
    const measurable = element as Partial<SVGGraphicsElement>;
    if (typeof measurable.getBBox === 'function') {
        try {
            const raw = measurable.getBBox();
            return {
                minX: raw.x,
                minY: raw.y,
                maxX: raw.x + raw.width,
                maxY: raw.y + raw.height
            };
        } catch {
            // 未挂载/未布局：落到零盒，minSize 外扩保证渐变仍可见。
        }
    }
    return {minX: 0, minY: 0, maxX: 0, maxY: 0};
}

/**
 * 找到（或创建）根下的 defs 容器。
 *
 * @param root - 根 <svg>。
 * @returns Defs 元素；无法创建返回 null。
 */
function ensureDefs(root: Element): Element | null {
    for (const child of [...root.children]) {
        if (child.localName === DEFS_TAG) {
            return child;
        }
    }
    const documentRef = root.ownerDocument;
    if (documentRef === null) {
        return null;
    }
    const defs = documentRef.createElementNS(SVG_NAMESPACE, DEFS_TAG);
    root.insertBefore(defs, root.firstChild);
    return defs;
}

/**
 * 生成不与现有 id 冲突的渐变 id。
 *
 * @param root - 根 <svg>。
 * @returns 新 id。
 */
function nextGradientId(root: Element): string {
    let index = 1;
    while (findElementById(root, `${GRADIENT_ID_PREFIX}-${index}`) !== null) {
        index += 1;
    }
    return `${GRADIENT_ID_PREFIX}-${index}`;
}

/**
 * 创建渐变元素并写入几何与 stop。
 *
 * @param root - 根 <svg>。
 * @param spec - 几何规格。
 * @returns 新渐变元素与 id；defs/文档不可用返回 null。
 */
function createGradientElement(
    root: Element,
    spec: GradientGeometrySpec
): {element: Element; id: string} | null {
    const defs = ensureDefs(root);
    const documentRef = root.ownerDocument;
    if (defs === null || documentRef === null) {
        return null;
    }
    const id = nextGradientId(root);
    const element = documentRef.createElementNS(
        SVG_NAMESPACE,
        spec.kind === 'radial' ? RADIAL_GRADIENT_TAG : LINEAR_GRADIENT_TAG
    );
    element.setAttribute('id', id);
    element.setAttribute('gradientUnits', GRADIENT_UNITS_USER_SPACE);
    writeGeometry(element, spec);
    writeStops(element, spec.stops, documentRef);
    defs.appendChild(element);
    return {element, id};
}

/**
 * 把几何写进渐变元素（保留其他属性，如 gradientTransform/spreadMethod）。 几何一律用 userSpaceOnUse：导入的 objectBoundingBox
 * 渐变坐标是 0..1， 与图元局部绝对坐标不可混用；只要重写端点/圆心就必须同步切单位，否则 渐变会缩到元素左上角的 0..1 范围。仅改 stop 颜色的路径不经过这里，
 * objectBoundingBox 的原语义因此得以保留。
 *
 * @param gradient - 渐变元素。
 * @param spec - 几何规格。
 */
function writeGeometry(gradient: Element, spec: GradientGeometrySpec): void {
    gradient.setAttribute('gradientUnits', GRADIENT_UNITS_USER_SPACE);
    if (spec.kind === 'linear') {
        gradient.setAttribute('x1', String(spec.x1));
        gradient.setAttribute('y1', String(spec.y1));
        gradient.setAttribute('x2', String(spec.x2));
        gradient.setAttribute('y2', String(spec.y2));
        return;
    }
    gradient.setAttribute('cx', String(spec.cx));
    gradient.setAttribute('cy', String(spec.cy));
    gradient.setAttribute('r', String(spec.r));
}

/**
 * 把不透明度写进 stop（1 时移除属性，保持产物干净）。
 *
 * @param stop - Stop 元素。
 * @param opacity - 不透明度 0..1。
 */
function writeStopOpacity(stop: Element, opacity: number): void {
    if (opacity >= 1) {
        stop.removeAttribute('stop-opacity');
        return;
    }
    stop.setAttribute('stop-opacity', String(opacity));
}

/**
 * 写 stop（元素数量不足时补建；多余 stop 原样保留，由调用方决定是否重建）。
 *
 * @param gradient - 渐变元素。
 * @param stops - 两个 stop 规格。
 * @param documentRef - 创建元素用的 Document。
 */
function writeStops(
    gradient: Element,
    stops: readonly [GradientStopSpec, GradientStopSpec],
    documentRef: Document
): void {
    const existing = stopsOf(gradient);
    stops.forEach((spec, index) => {
        let stop = existing[index];
        if (stop === undefined) {
            stop = documentRef.createElementNS(SVG_NAMESPACE, STOP_TAG);
            stop.setAttribute('offset', index === 0 ? '0%' : '100%');
            gradient.appendChild(stop);
        }
        stop.setAttribute('stop-color', spec.color);
        writeStopOpacity(stop, spec.opacity);
    });
}

/**
 * 只更新已有两个 stop 的颜色/不透明度（不动 offset 与其他属性）。
 *
 * @param gradient - 渐变元素。
 * @param stops - 两个 stop 规格。
 */
function updateStopColors(
    gradient: Element,
    stops: readonly [GradientStopSpec, GradientStopSpec]
): boolean {
    const existing = stopsOf(gradient);
    let changed = false;
    for (let index = 0; index < 2; index += 1) {
        const stop = existing[index];
        const spec = stops[index];
        if (stop === undefined || spec === undefined) {
            continue;
        }
        if (stop.getAttribute('stop-color') !== spec.color) {
            stop.setAttribute('stop-color', spec.color);
            changed = true;
        }
        const currentOpacity = Number(stop.getAttribute('stop-opacity') ?? '1');
        if (Math.abs(currentOpacity - spec.opacity) > 0.0001) {
            writeStopOpacity(stop, spec.opacity);
            changed = true;
        }
    }
    return changed;
}

/**
 * 渐变是否仍被根下任意图元的 fill/stroke 引用。
 *
 * @param root - 根 <svg>。
 * @param gradient - 渐变元素。
 * @returns 仍被引用返回 true。
 */
function isGradientReferenced(root: Element, gradient: Element): boolean {
    const id = gradient.getAttribute('id');
    if (id === null) {
        return false;
    }
    const visited: Element[] = [root];
    while (visited.length > 0) {
        const current = visited.pop() as Element;
        for (const attribute of ['fill', 'stroke']) {
            if (parseGradientReference(current.getAttribute(attribute)) === id) {
                return true;
            }
        }
        for (const child of [...current.children]) {
            visited.push(child);
        }
    }
    return false;
}

/**
 * 渐变不再被引用时从文档移除（共享渐变保留）。
 *
 * @param root - 根 <svg>。
 * @param gradient - 渐变元素。
 */
function removeGradientIfUnused(root: Element, gradient: Element): void {
    if (!isGradientReferenced(root, gradient)) {
        gradient.remove();
    }
}

/**
 * 把完整填充状态写进单个图元（新形状与油漆桶的落色入口）。
 *
 * @param element - 叶级绘制元素。
 * @param state - 填充状态。
 * @param paint - 目标属性（填充/轮廓）。
 * @returns 是否有实际改动。
 */
export function applyGradientToElement(
    element: Element,
    state: GradientApplyState,
    paint: GradientPaint = 'fill'
): boolean {
    const root = rootOf(element);
    const previousPaint = element.getAttribute(paint);
    if (root === null) {
        // 脱离文档树：退化为纯色，保证不丢信息。
        const value = state.color1 === null ? 'none' : state.color1;
        element.setAttribute(paint, value);
        return previousPaint !== value;
    }
    if (state.type === 'solid') {
        // 先取旧渐变引用：改写 paint 后就解析不到了。
        const previous = gradientOf(element, paint);
        const value = state.color1 === null ? 'none' : state.color1;
        element.setAttribute(paint, value);
        if (previous !== null) {
            removeGradientIfUnused(root, previous);
        }
        return previousPaint !== value;
    }
    const bounds = elementLocalBBox(element);
    const geometry = createGradientGeometry(
        state.type,
        bounds,
        state.radialCenter ?? null,
        state.minSize
    );
    const spec: GradientGeometrySpec = {
        ...geometry,
        stops: buildGradientStops(state.color1, state.color2)
    };
    const existing = gradientOf(element, paint);
    if (existing !== null && stopsOf(existing).length === 2) {
        const sameFamily =
            (existing.localName === RADIAL_GRADIENT_TAG) === (state.type === 'radial');
        if (sameFamily) {
            let changed = false;
            if (state.type === 'radial') {
                const target = spec as RadialGradientSpec;
                const needsCenter =
                    state.forceGeometry === true ||
                    (state.radialCenter !== null && state.radialCenter !== undefined) ||
                    existing.getAttribute('gradientUnits') !== GRADIENT_UNITS_USER_SPACE;
                if (needsCenter) {
                    if (existing.getAttribute('cx') !== String(target.cx)) {
                        existing.setAttribute('cx', String(target.cx));
                        changed = true;
                    }
                    if (existing.getAttribute('cy') !== String(target.cy)) {
                        existing.setAttribute('cy', String(target.cy));
                        changed = true;
                    }
                    if (existing.getAttribute('r') !== String(target.r)) {
                        existing.setAttribute('r', String(target.r));
                        changed = true;
                    }
                    if (existing.getAttribute('gradientUnits') !== GRADIENT_UNITS_USER_SPACE) {
                        existing.setAttribute('gradientUnits', GRADIENT_UNITS_USER_SPACE);
                        changed = true;
                    }
                }
            } else {
                const target = spec as LinearGradientSpec;
                const currentVertical = isVerticalLinearGradient(existing);
                const targetVertical = state.type === 'vertical';
                if (currentVertical !== targetVertical || state.forceGeometry === true) {
                    if (existing.getAttribute('x1') !== String(target.x1)) {
                        existing.setAttribute('x1', String(target.x1));
                        changed = true;
                    }
                    if (existing.getAttribute('y1') !== String(target.y1)) {
                        existing.setAttribute('y1', String(target.y1));
                        changed = true;
                    }
                    if (existing.getAttribute('x2') !== String(target.x2)) {
                        existing.setAttribute('x2', String(target.x2));
                        changed = true;
                    }
                    if (existing.getAttribute('y2') !== String(target.y2)) {
                        existing.setAttribute('y2', String(target.y2));
                        changed = true;
                    }
                    if (existing.getAttribute('gradientUnits') !== GRADIENT_UNITS_USER_SPACE) {
                        existing.setAttribute('gradientUnits', GRADIENT_UNITS_USER_SPACE);
                        changed = true;
                    }
                }
            }
            changed = updateStopColors(existing, spec.stops) || changed;
            return changed;
        }
    }
    const created = createGradientElement(root, spec);
    if (created === null) {
        return false;
    }
    element.setAttribute(paint, `url(#${created.id})`);
    if (existing !== null) {
        removeGradientIfUnused(root, existing);
    }
    return true;
}

/**
 * 改已有 2-stop 渐变的一侧颜色（master `applyColorToSelection` 的渐变分支）： 只改对应 stop；另一侧透明时把它的 RGB 同步成新颜色，避免渐变发灰。
 * 图元没有 2-stop 渐变时按纯色写入（面板类型为 solid 或混合选中的语义）。
 *
 * @param element - 叶级绘制元素。
 * @param colorIndex - 改第几个 stop（0 主色 / 1 次色）。
 * @param color - 新颜色（null 为透明）。
 * @param paint - 目标属性（填充/轮廓）。
 * @returns 是否有实际改动。
 */
export function applyGradientColorToElement(
    element: Element,
    colorIndex: 0 | 1,
    color: string | null,
    paint: GradientPaint = 'fill'
): boolean {
    const root = rootOf(element);
    const gradient = gradientOf(element, paint);
    if (gradient === null || stopsOf(gradient).length !== 2) {
        const value = color === null ? 'none' : color;
        const changed = element.getAttribute(paint) !== value;
        element.setAttribute(paint, value);
        if (root !== null && gradient !== null) {
            removeGradientIfUnused(root, gradient);
        }
        return changed;
    }
    const read = readGradientState(element, undefined, paint);
    const colors: [string | null, string | null] = [
        read.color1 === GRADIENT_MIXED ? null : read.color1,
        read.color2 === GRADIENT_MIXED ? null : read.color2
    ];
    colors[colorIndex] = color;
    const stops = buildGradientStops(colors[0], colors[1]);
    return updateStopColors(gradient, stops);
}

/**
 * 交换图元已有 2-stop 渐变的两色（master `swapColorsInSelection`）。
 *
 * @param element - 叶级绘制元素。
 * @param paint - 目标属性（填充/轮廓）。
 * @returns 是否真的有交换。
 */
export function swapGradientColorsInElement(
    element: Element,
    paint: GradientPaint = 'fill'
): boolean {
    const gradient = gradientOf(element, paint);
    if (gradient === null || stopsOf(gradient).length !== 2) {
        return false;
    }
    const read = readGradientState(element, undefined, paint);
    if (read.color1 === GRADIENT_MIXED || read.color2 === GRADIENT_MIXED) {
        return false;
    }
    if (read.color1 === read.color2) {
        return false;
    }
    const stops = buildGradientStops(read.color2, read.color1);
    return updateStopColors(gradient, stops);
}

/**
 * 轮廓面板显示状态：描边宽 0 时按 master `getColorsFromSelection` 回落 SOLID 并隐藏次色， 但保留用户已选的次色值（宽度恢复后重新显示）。
 *
 * @param color1 - 轮廓主色。
 * @param color2 - 轮廓次色。
 * @param type - 轮廓渐变类型。
 * @param strokeWidth - 描边宽度（画板单位）。
 * @returns 面板实际显示的轮廓状态。
 */
export function strokePanelDisplayState(
    color1: string | null,
    color2: string | null,
    type: GradientType,
    strokeWidth: number
): {color1: string | null; color2: string | null; type: GradientType} {
    if (strokeWidth > 0) {
        return {color1, color2, type};
    }
    return {color1: null, color2, type: 'solid'};
}

/**
 * 线工具的渐变两色：线只有轮廓，主色取轮廓色、轮廓色为空时回落到填充色 （对齐 master 线工具「填充区实际作用于 stroke」的取色口径）。
 *
 * @param strokeColor - 当前轮廓主色。
 * @param strokeColor2 - 当前轮廓次色。
 * @param fillColor - 当前填充主色。
 * @param fillColor2 - 当前填充次色。
 * @returns 线渐变的主/次色。
 */
export function lineStrokeGradientColors(
    strokeColor: string | null,
    strokeColor2: string | null,
    fillColor: string | null,
    fillColor2: string | null
): {primary: string | null; secondary: string | null} {
    if (strokeColor !== null) {
        return {primary: strokeColor, secondary: strokeColor2};
    }
    return {
        primary: fillColor,
        secondary: fillColor2 ?? strokeColor2
    };
}

/**
 * 按图元自身颜色计算目标类型的渐变（master `applyGradientTypeToSelection` 的单图元口径）。
 *
 * @param element - 叶级绘制元素。
 * @param type - 目标类型。
 * @param fallbackColor - 次色兜底（主色为空时使用，调用方传令牌默认色）。
 * @param options - 可选：目标属性（填充/轮廓）与最小渐变长度。
 * @returns 是否有实际改动。
 */
export function applyGradientTypeToElement(
    element: Element,
    type: GradientType,
    fallbackColor: string | null = null,
    options?: {
        /**
         * 目标属性（缺省填充）。
         */
        paint?: GradientPaint;
        /**
         * 最小渐变长度（轮廓取描边宽，避免水平/竖直线段端点重合）。
         */
        minSize?: number;
    }
): boolean {
    const root = rootOf(element);
    if (root === null) {
        return false;
    }
    const paint = options?.paint ?? 'fill';
    const gradient = gradientOf(element, paint);
    const read = readGradientState(element, undefined, paint);
    const hasGradient = gradient !== null;
    if (hasGradient && stopsOf(gradient).length !== 2) {
        // 非 2-stop 渐变不在本阶段支持范围内：保持原样（master 同样不重写）。
        return false;
    }
    const itemColor1 = read.color1 === GRADIENT_MIXED ? null : read.color1;
    const itemColor2 =
        !hasGradient || read.color2 === GRADIENT_MIXED
            ? generateSecondaryColor(itemColor1, fallbackColor)
            : read.color2;
    if (type === 'solid') {
        if (!hasGradient) {
            return false;
        }
        const value = itemColor1 === null ? 'none' : itemColor1;
        element.setAttribute(paint, value);
        removeGradientIfUnused(root, gradient);
        return true;
    }
    const bounds = elementLocalBBox(element);
    const currentType = read.type;
    if (hasGradient) {
        const sameFamily = (gradient.localName === RADIAL_GRADIENT_TAG) === (type === 'radial');
        const alreadyOriented =
            type === 'radial'
                ? currentType === 'radial'
                : type === 'vertical'
                  ? read.vertical
                  : !read.vertical;
        if (sameFamily && alreadyOriented) {
            return false;
        }
    }
    // 无颜色图元首次加渐变时 master 改用黑白，保证可见（已有渐变不适用此兜底）。
    const paintValue = effectivePaintOf(element, paint);
    const noColorOriginally =
        !hasGradient && (paintValue === null || isTransparentColor(paintValue));
    let color1 = itemColor1;
    let color2 = itemColor2;
    const hasGradientNow = color1 !== null || color2 !== null;
    if (noColorOriginally && hasGradientNow) {
        color1 = 'black';
        color2 = 'white';
    }
    const spec = createGradientFill(color1, color2, type, bounds, null, options?.minSize);
    if (typeof spec === 'string' || spec === null) {
        return false;
    }
    if (hasGradient && gradient !== null) {
        const sameFamily =
            (gradient.localName === RADIAL_GRADIENT_TAG) === (spec.kind === 'radial');
        if (sameFamily) {
            writeGeometry(gradient, spec);
            updateStopColors(gradient, spec.stops);
            return true;
        }
    }
    const created = createGradientElement(root, spec);
    if (created === null) {
        return false;
    }
    element.setAttribute(paint, `url(#${created.id})`);
    if (hasGradient && gradient !== null) {
        removeGradientIfUnused(root, gradient);
    }
    return true;
}

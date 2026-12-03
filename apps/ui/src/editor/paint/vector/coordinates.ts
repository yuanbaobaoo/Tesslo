// 矢量画布坐标换算：屏幕（指针事件）坐标 → 画板（480×360 SVG 用户）单位。
//
// 纯函数模块（零 DOM 依赖，rect 用结构化类型描述），node:test 直接跑；
// SVG 根的 viewBox 恒为 "0 0 480 360"（VectorDocument 保证），缩放只改变
// CSS 显示尺寸，因此换算与位图画布同构：按元素包围盒比例线性映射。

import {ARTBOARD_HEIGHT, ARTBOARD_WIDTH, type Vec2} from './geometry.ts';

/**
 * 元素在视口中的包围盒（getBoundingClientRect 的最小投影，避免依赖 DOM 类型）。
 */
export interface ViewportRect {
    /**
     * 视口左边缘 X。
     */
    left: number;
    /**
     * 视口上边缘 Y。
     */
    top: number;
    /**
     * 显示宽度（CSS 像素）。
     */
    width: number;
    /**
     * 显示高度（CSS 像素）。
     */
    height: number;
}

/**
 * 屏幕坐标 → 画板坐标：任意缩放/滚动下按包围盒比例映射。 缩放只改变显示尺寸（viewBox 固定 480×360），比例映射天然覆盖。
 *
 * @param clientX - 视口 X。
 * @param clientY - 视口 Y。
 * @param rect - 画布元素的视口包围盒。
 * @param canvasWidth - 画板宽（逻辑单位，缺省 480）。
 * @param canvasHeight - 画板高（逻辑单位，缺省 360）。
 * @returns 画板坐标；包围盒宽或高为 0（未布局）时返回 null。
 */
export function canvasPointFromClient(
    clientX: number,
    clientY: number,
    rect: ViewportRect,
    canvasWidth: number = ARTBOARD_WIDTH,
    canvasHeight: number = ARTBOARD_HEIGHT
): Vec2 | null {
    if (rect.width <= 0 || rect.height <= 0) {
        return null;
    }
    return [
        ((clientX - rect.left) / rect.width) * canvasWidth,
        ((clientY - rect.top) / rect.height) * canvasHeight
    ];
}

/**
 * 画板坐标 → 画布元素内的 CSS 坐标（覆盖层定位用，与 canvasPointFromClient 互逆）。
 *
 * @param point - 画板坐标。
 * @param rect - 画布元素的视口包围盒。
 * @param canvasWidth - 画板宽（逻辑单位，缺省 480）。
 * @param canvasHeight - 画板高（逻辑单位，缺省 360）。
 * @returns 相对画布元素左上角的 CSS 坐标；包围盒宽或高为 0 时返回 null。
 */
export function canvasPointToClient(
    point: Vec2,
    rect: ViewportRect,
    canvasWidth: number = ARTBOARD_WIDTH,
    canvasHeight: number = ARTBOARD_HEIGHT
): Vec2 | null {
    if (rect.width <= 0 || rect.height <= 0) {
        return null;
    }
    return [(point[0] / canvasWidth) * rect.width, (point[1] / canvasHeight) * rect.height];
}

/**
 * 点是否落在画板范围内（负象限允许超出——工具需要支持画板外拖拽语义时不使用本函数）。
 *
 * @param point - 画板坐标。
 * @param canvasWidth - 画板宽。
 * @param canvasHeight - 画板高。
 * @returns 是否在内。
 */
export function pointInArtboard(
    point: Vec2,
    canvasWidth: number = ARTBOARD_WIDTH,
    canvasHeight: number = ARTBOARD_HEIGHT
): boolean {
    return point[0] >= 0 && point[0] <= canvasWidth && point[1] >= 0 && point[1] <= canvasHeight;
}

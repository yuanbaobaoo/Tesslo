// 填充工具：点击命中图元改色（对拍 master fill-tool.js / fill-mode.jsx）。
//
// 语义对拍与本仓实现口径：
// - 命中判定自上而下（DOM 末子元素 = 最上层）逐图元做几何 hit-test：
//   几何元素（path/rect/circle/ellipse/line/polyline/polygon）优先用浏览器
//   isPointInFill / isPointInStroke；不可用或非几何元素（text）退化到
//   bbox + 偶奇规则近似（pointInPolygonEvenOdd）/ distanceToPolyline；
// - 图元有填充（fill 属性存在且非 none；缺省按 SVG 默认黑填充计）→ 命中写
//   fill；只描边（fill=none）→ 命中描边写 stroke；未命中不动作（官方空击不改色）；
// - 透明色语义：fillColor/strokeColor 为 null 写 none（K07/K08 口径），
//   即「填充工具蘸透明色 = 抹掉该 paint」；
// - 改色成功 commitChange() 一次并选中该图元；跳过 g/image（组内图元与位图
//   不参与填充改色）。
//
// 纯逻辑（目标决策、paint 判定、描边带命中）抽为纯函数，node:test 直接覆盖。

import {
    applyPoint,
    bboxContainsPoint,
    invertMatrix,
    parseTransformMatrix,
    pointInPolygonEvenOdd,
    type BBox,
    type Vec2
} from '../geometry.ts';
import {applyGradientToElement} from '../gradient.ts';
import {distanceToPolyline, polylineFromPathD, type PathPoint} from '../path.ts';
import type {VectorPointerEvent, VectorTool, VectorToolContext} from './types.ts';

/**
 * 命中容差（画板单位）：描边带判定在半宽之外再加它，对拍 master fill-tool TOLERANCE = 2 / zoom（本画布 zoom 恒 1）。
 */
export const FILL_HIT_TOLERANCE = 2;

/**
 * 填充目标决策结果。
 */
export type FillTarget =
    /**
     * 写 fill（图元有填充）。
     */
    | 'fill'
    /**
     * 写 stroke（图元只描边）。
     */
    | 'stroke'
    /**
     * 不动作。
     */
    | 'none';

/**
 * 图元是否有填充 paint（纯函数）：fill=none 无填充；属性缺省按 SVG 默认黑填充计。
 *
 * @param fillAttr - 图元的 fill 属性值（null = 未设置）。
 * @returns 有填充 paint 为真。
 */
export function hasFillPaint(fillAttr: string | null): boolean {
    return fillAttr !== 'none';
}

/**
 * 填充目标决策（纯函数）：有填充的图元命中（填充区或描边带）写 fill， 只描边的图元命中描边带写 stroke，其余不动作。
 *
 * @param filled - 图元是否有填充 paint。
 * @param hitFill - 命中点落在填充区。
 * @param hitStroke - 命中点落在描边带。
 * @returns 决策结果。
 */
export function decideFillTarget(
    filled: boolean,
    hitFill: boolean,
    hitStroke: boolean
): FillTarget {
    if (filled && (hitFill || hitStroke)) {
        return 'fill';
    }
    if (!filled && hitStroke) {
        return 'stroke';
    }
    return 'none';
}

/**
 * 描边带命中（纯函数）：点到折线的距离 ≤ 半宽 + 容差。
 *
 * @param point - 查询点。
 * @param polyline - 图元描边折线（画板坐标）。
 * @param strokeWidth - 描边宽度（画板单位）。
 * @returns 命中为真。
 */
export function isStrokeBandHit(
    point: Vec2,
    polyline: readonly PathPoint[],
    strokeWidth: number
): boolean {
    const halfWidth = Math.max(strokeWidth / 2, 0);
    return distanceToPolyline(point, polyline) <= halfWidth + FILL_HIT_TOLERANCE;
}

/**
 * 填充工具：点选图元改 fill/stroke。
 */
export class FillTool implements VectorTool {
    /**
     * 工具 id。
     */
    readonly id = 'fill' as const;

    /**
     * 官方图标文件名。
     */
    readonly icon = 'vector-fill.svg';

    /**
     * 中文工具名。
     */
    readonly labelKey = 'paint.tools.fill';

    /**
     * 画布光标（官方 fill 光标语义，用 pointer 表达可点）。
     */
    readonly cursor = 'pointer';

    /**
     * 工具上下文（activate 时注入）。
     */
    private _context: VectorToolContext | null = null;

    /**
     * 是否可用（本工具已实现）。
     *
     * @returns 恒真。
     */
    isAvailable(): boolean {
        return true;
    }

    /**
     * 激活：注入上下文。
     *
     * @param context - 工具上下文。
     */
    activate(context: VectorToolContext): void {
        this._context = context;
    }

    /**
     * 停用：本工具无会话状态（空实现保持接口对称）。
     */
    deactivate(): void {
        this._context = null;
    }

    /**
     * 指针按下：命中改色。
     *
     * @param event - 画板坐标事件。
     */
    onPointerDown(event: VectorPointerEvent): void {
        const context = this._context;
        if (context === null || event.buttons === 0) {
            return;
        }
        const hit = this._hitTest(event.point);
        if (hit === null) {
            // 空击不改色、不入撤销栈（官方 fill 空击无副作用）。
            return;
        }
        const target = decideFillTarget(hit.filled, hit.hitFill, hit.hitStroke);
        if (target === 'none') {
            return;
        }
        if (target === 'fill') {
            if (context.fillGradientType !== 'solid') {
                // 只在显式非 solid 时建渐变（master fill-tool 防 scratch-paint#830）；
                // 径向圆心取点击点（已换算到图元局部坐标），否则包围盒中心。
                applyGradientToElement(hit.element, {
                    type: context.fillGradientType,
                    color1: context.fillColor,
                    color2: context.fillColor2,
                    radialCenter: hit.local,
                    minSize: context.strokeWidth
                });
            } else {
                hit.element.setAttribute('fill', context.fillColor ?? 'none');
            }
        } else {
            if (context.strokeGradientType !== 'solid') {
                // 轮廓渐变：与填充同口径（径向圆心取点击点、minSize 取描边宽）。
                applyGradientToElement(
                    hit.element,
                    {
                        type: context.strokeGradientType,
                        color1: context.strokeColor,
                        color2: context.strokeColor2,
                        radialCenter: hit.local,
                        minSize: context.strokeWidth
                    },
                    'stroke'
                );
            } else {
                hit.element.setAttribute('stroke', context.strokeColor ?? 'none');
            }
        }
        context.selection.replace([hit.id]);
        context.commitChange();
        context.requestRender();
    }

    /**
     * 自上而下做几何命中测试（DOM 末子元素 = 最上层，命中即停）。
     *
     * @param point - 画板坐标查询点。
     * @returns 命中信息；未命中返回 null。
     */
    private _hitTest(point: Vec2): {
        element: Element;
        id: string;
        filled: boolean;
        hitFill: boolean;
        hitStroke: boolean;
        local: Vec2;
    } | null {
        const context = this._context;
        if (context === null) {
            return null;
        }
        const items = context.document.items();
        for (let index = items.length - 1; index >= 0; index -= 1) {
            const element = items[index] as SVGGraphicsElement;
            const id = element.getAttribute('data-tesslo-id') ?? '';
            if (id === '' || element instanceof SVGGElement || element instanceof SVGImageElement) {
                // 组与位图不参与填充改色（组内图元语义归组合/拆散任务）。
                continue;
            }
            const matrix = parseTransformMatrix(element.getAttribute('transform'));
            const inverse = invertMatrix(matrix);
            if (inverse === null) {
                // 塌缩变换的图元不可见，跳过。
                continue;
            }
            const local = applyPoint(inverse, point);
            const filled = hasFillPaint(element.getAttribute('fill'));
            const hitFill = geometryHitFill(element, local, filled);
            const hitStroke = geometryHitStroke(element, local, context.strokeWidth, matrix);
            if (!hitFill && !hitStroke) {
                continue;
            }
            return {element, id, filled, hitFill, hitStroke, local};
        }
        return null;
    }
}

/**
 * 单图元的填充区命中：几何元素优先 isPointInFill，退化走 bbox + 偶奇规则。
 *
 * @param element - 目标图元。
 * @param local - 图元局部坐标查询点。
 * @param filled - 是否有填充 paint（无填充时填充区命中恒假）。
 * @returns 命中为真。
 */
function geometryHitFill(element: SVGGraphicsElement, local: Vec2, filled: boolean): boolean {
    if (!filled) {
        return false;
    }
    const geometry = element as Partial<SVGGeometryElement>;
    if (typeof geometry.isPointInFill === 'function') {
        try {
            return geometry.isPointInFill(new DOMPoint(local[0], local[1]));
        } catch {
            // 个别实现不接受 DOMPointInit：落回几何近似分支。
        }
    }
    const box = localBBoxOf(element);
    if (box === null || !bboxContainsPoint(box, local)) {
        return false;
    }
    // isPointInFill 不可用时的近似：闭合标签按 bbox 内即命中；path/polyline
    // 用锚点多边形做偶奇规则（渲染曲线与多边形有细微出入，属可接受的兜底）。
    const anchorPolygon = anchorPolygonOf(element);
    if (anchorPolygon !== null) {
        return pointInPolygonEvenOdd(local, anchorPolygon);
    }
    return (
        element instanceof SVGRectElement ||
        element instanceof SVGCircleElement ||
        element instanceof SVGEllipseElement
    );
}

/**
 * 单图元的描边带命中：几何元素优先 isPointInStroke，退化走 distanceToPolyline。
 *
 * @param element - 目标图元。
 * @param local - 图元局部坐标查询点。
 * @param strokeWidth - 当前描边宽度（画板单位）。
 * @param matrix - 图元 transform 矩阵（近似点列升回画板坐标用）。
 * @returns 命中为真。
 */
function geometryHitStroke(
    element: SVGGraphicsElement,
    local: Vec2,
    strokeWidth: number,
    matrix: ReturnType<typeof parseTransformMatrix>
): boolean {
    const strokeAttr = element.getAttribute('stroke');
    if (strokeAttr === null || strokeAttr === 'none') {
        // 无描边 paint 的图元没有描边带。
        return false;
    }
    const geometry = element as Partial<SVGGeometryElement>;
    if (typeof geometry.isPointInStroke === 'function') {
        try {
            return geometry.isPointInStroke(new DOMPoint(local[0], local[1]));
        } catch {
            // 个别实现不接受 DOMPointInit：落回折线距离近似分支。
        }
    }
    const anchors = anchorPolygonOf(element);
    if (anchors === null || anchors.length < 2) {
        return false;
    }
    // 锚点在局部坐标，升回画板坐标后再算距离。
    const boardAnchors = anchors.map(anchor => applyPoint(matrix, anchor));
    return isStrokeBandHit(local, boardAnchors, strokeWidth);
}

/**
 * 取图元局部包围盒（getBBox 不可用或未布局返回 null）。
 *
 * @param element - 目标图元。
 * @returns 局部包围盒。
 */
function localBBoxOf(element: SVGGraphicsElement): BBox | null {
    if (typeof element.getBBox !== 'function') {
        return null;
    }
    try {
        const raw = element.getBBox();
        return {minX: raw.x, minY: raw.y, maxX: raw.x + raw.width, maxY: raw.y + raw.height};
    } catch {
        return null;
    }
}

/**
 * 取图元锚点多边形（偶奇规则与描边距离近似用）。
 *
 * @param element - 目标图元。
 * @returns 锚点序列（局部坐标）；无法取得返回 null。
 */
function anchorPolygonOf(element: SVGGraphicsElement): PathPoint[] | null {
    if (element instanceof SVGPathElement) {
        // 复用 path.ts 的 d 解析（与橡皮工具同口径锚点集）。
        const d = element.getAttribute('d') ?? '';
        const anchors = polylineFromPathD(d);
        return anchors.length > 0 ? anchors : null;
    }
    if (element instanceof SVGLineElement) {
        return [
            [Number(element.getAttribute('x1') ?? 0), Number(element.getAttribute('y1') ?? 0)],
            [Number(element.getAttribute('x2') ?? 0), Number(element.getAttribute('y2') ?? 0)]
        ];
    }
    if (element instanceof SVGPolylineElement || element instanceof SVGPolygonElement) {
        const points = (element.getAttribute('points') ?? '').match(/[-+]?[\d.]+/g) ?? [];
        const anchors: PathPoint[] = [];
        for (let i = 0; i + 1 < points.length; i += 2) {
            anchors.push([Number(points[i]), Number(points[i + 1])]);
        }
        return anchors;
    }
    return null;
}

/**
 * 填充工具实例（注册表用）。
 */
export const fillTool: VectorTool = new FillTool();

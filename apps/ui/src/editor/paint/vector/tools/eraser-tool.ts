// 橡皮工具：受限擦除语义（master blob.js 是 paper 布尔减法，本仓数据模型
// 不做矢量布尔运算，按 spike 定下的口径实现）：
//
// - **开放笔画路径**（画笔/线段产物：fill=none 的 open path、line、polyline）
//   按橡皮笔画切分：splitPolylineByStroke 在交点切片，pieceInsideStrokeRatio
//   判「带内弧长占比 ≥ 阈值」的碎片删除，保留碎片重生成 path 图元；
// - **闭合填充图形**（rect/ellipse/circle/text/polygon/闭合或带填充的 path）
//   不做布尔减法——橡皮笔画起点在图形 bbox 内、且橡皮带 bbox 覆盖图形 bbox
//   ≥ 阈值时整块删除，否则不动；
// - 圆点笔迹（零长路径）按「橡皮带扫过即删」处理；
// - 拖拽中在辅助层画半透明粗线预览；一次笔画结束统一 commitChange() 一次；
//   Esc 中断清预览；g/image 不参与擦除。
//
// 纯逻辑（策略分类、覆盖比、碎片保留决策、笔画会话）抽为纯函数/纯类，
// node:test 直接覆盖。

import {
    applyPoint,
    applyToBBox,
    bboxContainsPoint,
    parseTransformMatrix,
    type BBox
} from '../geometry.ts';
import {
    catmullRomToPathD,
    distanceToPolyline,
    pieceInsideStrokeRatio,
    polylineFromPathD,
    splitPolylineByStroke,
    type PathPoint,
    type PolylinePiece
} from '../path.ts';
import {readTokenColor} from '../../../../styles/token-color.ts';
import type {VectorKeyEvent, VectorPointerEvent, VectorTool, VectorToolContext} from './types.ts';

/**
 * 橡皮半径系数：半径 = 描边宽度 × 该值（本仓暂无笔刷大小滑杆，借 stroke-width 推导；默认 4 → 半径 12 画板单位，量级对齐 master 默认橡皮粗细）。
 */
export const ERASER_RADIUS_FACTOR = 3;

/**
 * 碎片擦除阈值：碎片在橡皮带内的弧长占比达到它才删除（spike-3 坑 2 的 口径：切口端点贴带会误判短碎片，故用弧长占比而非中点）。
 */
export const ERASER_PIECE_THRESHOLD = 0.5;

/**
 * 闭合图形整删阈值：橡皮带 bbox 对图形 bbox 的面积覆盖比达到它、且笔画起点 在图形 bbox 内，才整块删除。取 0.5（半覆盖）是「粗扫不误删大形、认真擦
 * 可整删」的折中；master 无对应值（master 走布尔减法），此为受限语义自定义。
 */
export const ERASER_CLOSED_COVER_THRESHOLD = 0.5;

/**
 * 圆点笔迹的总长判定阈值（画板单位）：锚点折线总长低于它视为零长（圆点）。
 */
export const ERASER_DOT_LENGTH_EPSILON = 0.5;

/**
 * 预览元素的标识属性名。
 */
const PREVIEW_ATTRIBUTE = 'data-tesslo-preview';

/**
 * 橡皮预览的标识属性值。
 */
const PREVIEW_FLAG = 'preview-eraser';

/**
 * SVG 命名空间（与 document.ts 一致；独立声明避免循环依赖）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 擦除策略分类结果。
 */
export type EraseStrategy =
    /**
     * 开放笔画路径：按橡皮笔画切分。
     */
    | 'open-stroke'
    /**
     * 闭合填充图形：整删或不动。
     */
    | 'closed-shape'
    /**
     * 不参与擦除（g/image/无描边开放形等）。
     */
    | 'skip';

/**
 * 擦除策略分类（纯函数）。
 *
 * @param tag - 图元局部标签名（小写）。
 * @param filled - 是否有填充 paint（fill 属性非 none；缺省按黑填充计）。
 * @param closed - 路径是否闭合（d 含 Z / polygon 等固有闭合形）。
 * @param stroked - 是否有描边 paint。
 * @returns 策略。
 */
export function eraseStrategy(
    tag: string,
    filled: boolean,
    closed: boolean,
    stroked: boolean
): EraseStrategy {
    if (
        tag === 'rect' ||
        tag === 'ellipse' ||
        tag === 'circle' ||
        tag === 'text' ||
        tag === 'polygon'
    ) {
        // 固有闭合形：不做布尔减法，走整删判定。
        return 'closed-shape';
    }
    if (tag === 'path' || tag === 'polyline') {
        if (filled || closed) {
            // 带填充的开放 d 在渲染上按闭合解释；闭合描边形同理，都走整删判定。
            return 'closed-shape';
        }
        return stroked ? 'open-stroke' : 'skip';
    }
    if (tag === 'line') {
        return stroked ? 'open-stroke' : 'skip';
    }
    // g/image/style 等不参与擦除。
    return 'skip';
}

/**
 * 橡皮带对包围盒的覆盖比（纯函数）：面积(带 bbox ∩ 图形 bbox) / 面积(图形 bbox)。
 *
 * @param stroke - 橡皮笔画点列（画板坐标）。
 * @param box - 图形包围盒（画板坐标）。
 * @returns 覆盖比（0..1）；图形 bbox 为空返回 0。
 */
export function strokeCoverageOfBBox(stroke: readonly PathPoint[], box: BBox): number {
    const area = (box.maxX - box.minX) * (box.maxY - box.minY);
    if (stroke.length === 0 || area <= 0) {
        return 0;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of stroke) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
    }
    const overlapWidth = Math.min(maxX, box.maxX) - Math.max(minX, box.minX);
    const overlapHeight = Math.min(maxY, box.maxY) - Math.max(minY, box.minY);
    if (overlapWidth <= 0 || overlapHeight <= 0) {
        return 0;
    }
    return (overlapWidth * overlapHeight) / area;
}

/**
 * 闭合图形整删判定（纯函数）：笔画起点在图形 bbox 内且覆盖比 ≥ 阈值。
 *
 * @param strokeStart - 橡皮笔画起点。
 * @param stroke - 橡皮笔画点列。
 * @param box - 图形包围盒（画板坐标）。
 * @returns 整块删除为真。
 */
export function shouldRemoveClosedShape(
    strokeStart: PathPoint,
    stroke: readonly PathPoint[],
    box: BBox
): boolean {
    return (
        bboxContainsPoint(box, strokeStart) &&
        strokeCoverageOfBBox(stroke, box) >= ERASER_CLOSED_COVER_THRESHOLD
    );
}

/**
 * 开放笔画的碎片保留决策（纯函数）：切分后丢弃带内弧长占比达阈的碎片。
 *
 * @param polyline - 被擦笔画的锚点折线（画板坐标）。
 * @param stroke - 橡皮笔画点列。
 * @param radius - 橡皮半径（画板单位）。
 * @returns 保留的碎片列表（可能为空 = 全删）。
 */
export function keepOpenStrokePieces(
    polyline: readonly PathPoint[],
    stroke: readonly PathPoint[],
    radius: number
): PolylinePiece[] {
    const pieces = splitPolylineByStroke(polyline, stroke);
    return pieces.filter(
        piece => !pieceInsideStrokeRatio(piece.points, stroke, radius, ERASER_PIECE_THRESHOLD)
    );
}

/**
 * 圆点笔迹判定（纯函数）：锚点折线总长低于阈值。
 *
 * @param polyline - 锚点折线。
 * @returns 是圆点为真。
 */
export function isDotPolyline(polyline: readonly PathPoint[]): boolean {
    let total = 0;
    for (let i = 1; i < polyline.length; i += 1) {
        const a = polyline[i - 1] as PathPoint;
        const b = polyline[i] as PathPoint;
        total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return total < ERASER_DOT_LENGTH_EPSILON;
}

/**
 * 橡皮笔画会话（纯类，零 DOM）：按最小步长采样擦迹。
 */
export class EraserStrokeSession {
    /**
     * 是否处于拖拽中。
     */
    public dragging = false;

    /**
     * 采样点列（已按最小步长过滤）。
     */
    public readonly raw: PathPoint[] = [];

    /**
     * 开始会话（按下）。
     *
     * @param point - 按下点。
     */
    public start(point: PathPoint): void {
        this.dragging = true;
        this.raw.length = 0;
        this.raw.push(point);
    }

    /**
     * 推进会话（移动）：与上一点距离达最小步长才采样。
     *
     * @param point - 当前点。
     */
    public extend(point: PathPoint): void {
        if (!this.dragging) {
            return;
        }
        const last = this.raw[this.raw.length - 1];
        if (last !== undefined && Math.hypot(point[0] - last[0], point[1] - last[1]) < 2) {
            return;
        }
        this.raw.push(point);
    }

    /**
     * 结束会话：返回擦迹点列；不在会话中返回 null（点一下也返回单点，用于点删圆点）。
     *
     * @returns 擦迹点列。
     */
    public finish(): PathPoint[] | null {
        if (!this.dragging) {
            return null;
        }
        this.dragging = false;
        return [...this.raw];
    }

    /**
     * 中断会话（Esc/指针取消）：清采样，等价没按过。
     */
    public cancel(): void {
        this.dragging = false;
        this.raw.length = 0;
    }
}

/**
 * 橡皮工具：拖拽半透明粗带预览，松手按受限语义擦除。
 */
export class EraserTool implements VectorTool {
    /**
     * 工具 id。
     */
    readonly id = 'eraser' as const;

    /**
     * 官方图标文件名。
     */
    readonly icon = 'vector-eraser.svg';

    /**
     * 中文工具名。
     */
    readonly labelKey = 'paint.tools.eraser';

    /**
     * 画布光标。
     */
    readonly cursor = 'crosshair';

    /**
     * 工具上下文（activate 时注入）。
     */
    private _context: VectorToolContext | null = null;

    /**
     * 擦迹会话。
     */
    private readonly _session = new EraserStrokeSession();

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
     * 停用：清理预览与未完成会话。
     */
    deactivate(): void {
        this._removePreview();
        this._session.cancel();
        this._context = null;
    }

    /**
     * 指针按下：开始擦迹。
     *
     * @param event - 画板坐标事件。
     */
    onPointerDown(event: VectorPointerEvent): void {
        const context = this._context;
        if (context === null || event.buttons === 0) {
            return;
        }
        this._session.start(event.point);
    }

    /**
     * 指针移动：采样并更新预览粗带。
     *
     * @param event - 画板坐标事件。
     */
    onPointerMove(event: VectorPointerEvent): void {
        if (!this._session.dragging) {
            return;
        }
        this._session.extend(event.point);
        this._drawPreview();
    }

    /**
     * 指针抬起：按受限语义执行擦除并 commitChange 一次。
     *
     * @param event - 画板坐标事件。
     */
    onPointerUp(event: VectorPointerEvent): void {
        const context = this._context;
        if (context === null) {
            this._session.cancel();
            return;
        }
        if (this._session.dragging) {
            this._session.extend(event.point);
        }
        const stroke = this._session.finish();
        this._removePreview();
        if (stroke === null || stroke.length === 0) {
            return;
        }
        const changed = this._eraseWithStroke(context, stroke);
        if (changed) {
            context.commitChange();
            context.requestRender();
        }
    }

    /**
     * 键盘：Esc 中断会话并清预览。
     *
     * @param event - 键盘事件快照。
     */
    onKeyDown(event: VectorKeyEvent): void {
        if (event.key === 'Escape' && this._session.dragging) {
            this._session.cancel();
            this._removePreview();
        }
    }

    /**
     * 对全部图元执行一次擦除笔画。
     *
     * @param context - 工具上下文。
     * @param stroke - 擦迹点列（画板坐标）。
     * @returns 是否产生了文档改动。
     */
    private _eraseWithStroke(context: VectorToolContext, stroke: readonly PathPoint[]): boolean {
        const radius = context.strokeWidth * ERASER_RADIUS_FACTOR;
        const strokeStart = stroke[0] as PathPoint;
        let changed = false;
        for (const item of context.document.items()) {
            const id = item.getAttribute('data-tesslo-id') ?? '';
            if (id === '' || item instanceof SVGGElement || item instanceof SVGImageElement) {
                // 组与位图不参与擦除。
                continue;
            }
            const matrix = parseTransformMatrix(item.getAttribute('transform'));
            const filled = item.getAttribute('fill') !== 'none';
            const strokeAttr = item.getAttribute('stroke');
            const stroked = strokeAttr !== null && strokeAttr !== 'none';
            const strategy = this._strategyOf(item, filled, stroked);
            if (strategy === 'skip') {
                continue;
            }
            if (strategy === 'closed-shape') {
                const box = this._boardBBoxOf(item, matrix);
                if (box !== null && shouldRemoveClosedShape(strokeStart, stroke, box)) {
                    context.document.removeItem(id);
                    changed = true;
                }
                continue;
            }
            // 开放笔画：锚点升到画板坐标后切分。
            const anchors = this._anchorsOf(item);
            if (anchors === null || anchors.length < 2) {
                continue;
            }
            const boardAnchors = anchors.map(anchor => applyPoint(matrix, anchor));
            if (isDotPolyline(boardAnchors)) {
                // 圆点笔迹：橡皮带扫过即删。
                if (distanceToPolyline(boardAnchors[0] as PathPoint, stroke) < radius) {
                    context.document.removeItem(id);
                    changed = true;
                }
                continue;
            }
            const keep = keepOpenStrokePieces(boardAnchors, stroke, radius);
            const pieces = splitPolylineByStroke(boardAnchors, stroke);
            if (keep.length === pieces.length) {
                // 无碎片被擦：不动该图元（避免无意义重生成）。
                continue;
            }
            if (keep.length === 0) {
                context.document.removeItem(id);
                changed = true;
                continue;
            }
            // 保留碎片插到原图元之前（保 z 序），再移除原图元。
            for (const piece of keep) {
                context.document.createItem(this._pieceElement(piece, item), id);
            }
            context.document.removeItem(id);
            changed = true;
        }
        return changed;
    }

    /**
     * 图元的擦除策略（含 path 闭合判定）。
     *
     * @param item - 图元元素。
     * @param filled - 是否有填充 paint。
     * @param stroked - 是否有描边 paint。
     * @returns 策略。
     */
    private _strategyOf(item: Element, filled: boolean, stroked: boolean): EraseStrategy {
        const tag = (item.localName ?? '').toLowerCase();
        if (tag === 'path') {
            const d = item.getAttribute('d') ?? '';
            return eraseStrategy(
                tag,
                filled,
                /[Zz]\s*$/.test(d.trim()) || /\bZ\b/.test(d),
                stroked
            );
        }
        return eraseStrategy(tag, filled, false, stroked);
    }

    /**
     * 图元锚点折线（局部坐标）：path 解析 d、line/polyline 读属性。
     *
     * @param item - 图元元素。
     * @returns 锚点折线；不可解析返回 null。
     */
    private _anchorsOf(item: Element): PathPoint[] | null {
        const tag = (item.localName ?? '').toLowerCase();
        if (tag === 'path') {
            return polylineFromPathD(item.getAttribute('d') ?? '');
        }
        if (tag === 'line') {
            return [
                [Number(item.getAttribute('x1') ?? 0), Number(item.getAttribute('y1') ?? 0)],
                [Number(item.getAttribute('x2') ?? 0), Number(item.getAttribute('y2') ?? 0)]
            ];
        }
        if (tag === 'polyline') {
            const values = (item.getAttribute('points') ?? '').match(/[-+]?[\d.]+/g) ?? [];
            const anchors: PathPoint[] = [];
            for (let i = 0; i + 1 < values.length; i += 2) {
                anchors.push([Number(values[i]), Number(values[i + 1])]);
            }
            return anchors;
        }
        return null;
    }

    /**
     * 图元的画板坐标包围盒（getBBox × transform；不可测返回 null）。
     *
     * @param item - 图元元素。
     * @param matrix - 图元 transform 矩阵。
     * @returns 画板包围盒。
     */
    private _boardBBoxOf(
        item: Element,
        matrix: ReturnType<typeof parseTransformMatrix>
    ): BBox | null {
        const measurable = item as SVGGraphicsElement;
        if (typeof measurable.getBBox !== 'function') {
            return null;
        }
        try {
            const raw = measurable.getBBox();
            return applyToBBox(matrix, {
                minX: raw.x,
                minY: raw.y,
                maxX: raw.x + raw.width,
                maxY: raw.y + raw.height
            });
        } catch {
            return null;
        }
    }

    /**
     * 由保留碎片构建替代 path 图元：paint 属性继承原图元，锚点已是画板坐标 （transform 烘进点列），故不再写 transform。
     *
     * @param piece - 保留碎片。
     * @param source - 原图元（继承 paint 属性）。
     * @returns Path 元素（未登记 data-tesslo-id，由 document.createItem 登记）。
     */
    private _pieceElement(piece: PolylinePiece, source: Element): SVGPathElement {
        const element = document.createElementNS(SVG_NAMESPACE, 'path');
        element.setAttribute('d', catmullRomToPathD(piece.points));
        element.setAttribute('fill', 'none');
        for (const name of [
            'stroke',
            'stroke-width',
            'stroke-linecap',
            'stroke-linejoin',
            'stroke-opacity',
            'opacity'
        ]) {
            const value = source.getAttribute(name);
            if (value !== null) {
                element.setAttribute(name, value);
            }
        }
        return element;
    }

    /**
     * 在辅助层画/更新预览粗带（半透明，松手或中断移除）。
     */
    private _drawPreview(): void {
        const context = this._context;
        if (context === null || this._session.raw.length < 2) {
            return;
        }
        let preview = context.helperLayer.querySelector(`[${PREVIEW_ATTRIBUTE}="${PREVIEW_FLAG}"]`);
        if (preview === null) {
            preview = document.createElementNS(SVG_NAMESPACE, 'path');
            preview.setAttribute(PREVIEW_ATTRIBUTE, PREVIEW_FLAG);
            preview.setAttribute('fill', 'none');
            preview.setAttribute('stroke-linecap', 'round');
            preview.setAttribute('stroke-linejoin', 'round');
            preview.setAttribute('stroke-opacity', '0.35');
            context.helperLayer.appendChild(preview);
        }
        preview.setAttribute('d', catmullRomToPathD(this._session.raw));
        // 颜色走令牌（描边默认色半透明示意擦除带）；宽度 = 橡皮直径。
        preview.setAttribute('stroke', readTokenColor('--t-paint-stroke-default'));
        preview.setAttribute(
            'stroke-width',
            String(context.strokeWidth * ERASER_RADIUS_FACTOR * 2)
        );
    }

    /**
     * 移除预览粗带（无预览为空操作）。
     */
    private _removePreview(): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        for (const preview of [...context.helperLayer.querySelectorAll(`[${PREVIEW_ATTRIBUTE}]`)]) {
            preview.remove();
        }
    }
}

/**
 * 橡皮工具实例（注册表用）。
 */
export const eraserTool: VectorTool = new EraserTool();

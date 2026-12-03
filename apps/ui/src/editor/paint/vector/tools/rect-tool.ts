// 矩形工具：拖拽预览 → 松手生成 <rect> 图元（P1b 的框架样板工具）。
//
// 语义对拍官方 rect-tool（scratch-paint helper/tools/rect-tool.js 的最小子集）：
// - 按下记录起点，拖拽在 helperLayer 画预览 <rect>；
// - 松手时归一化两点并检查最小尺寸：空拖/过小不生成图元（官方鼠标点击不产形）；
// - 撤销语义：生成图元后 commitChange 把「改动后」内容快照入 UndoStack
//   （栈含当前态；undo 即回改动前，空拖不入栈、不留无变化步骤）。
//
// DOM 无关的核心逻辑（归一化/最小尺寸/会话时序）抽为纯函数与纯会话类，node:test 直接覆盖。

import type {Vec2} from '../geometry.ts';
import {applyGradientToElement} from '../gradient.ts';
import type {VectorKeyEvent, VectorPointerEvent, VectorTool, VectorToolContext} from './types.ts';

/**
 * 矩形最小尺寸（画板单位）：宽或高低于该值的拖拽视为点击，不生成图元。 官方位图侧同样有最小尺寸防误触（PaintEngine 归一化 min 1）。
 */
export const VECTOR_RECT_MIN_SIZE = 2;

/**
 * 预览矩形的标识属性名（helperLayer 内查找/清理预览用；exportDocument 剥 data-tesslo-* 属性、剔 helper 层）。
 */
const PREVIEW_ATTRIBUTE = 'data-tesslo-preview';

/**
 * 预览矩形的标识属性值。
 */
const PREVIEW_FLAG = 'preview-rect';

/**
 * 归一化拖拽起止点为矩形 + 最小尺寸判定（纯函数）。
 *
 * @param from - 按下点。
 * @param to - 松手点。
 * @param minSize - 最小尺寸（画板单位，宽或高低于它返回 ok=false）。
 * @returns 归一化矩形与是否达到生成条件。
 */
export function normalizeRectDrag(
    from: Vec2,
    to: Vec2,
    minSize: number = VECTOR_RECT_MIN_SIZE
): {x: number; y: number; width: number; height: number; ok: boolean} {
    const x = Math.min(from[0], to[0]);
    const y = Math.min(from[1], to[1]);
    const width = Math.max(from[0], to[0]) - x;
    const height = Math.max(from[1], to[1]) - y;
    return {x, y, width, height, ok: width >= minSize && height >= minSize};
}

/**
 * 矩形拖拽会话状态机（纯类，零 DOM）：工具类与单测共用同一套时序语义。
 */
export class RectDragSession {
    /**
     * 是否处于拖拽中。
     */
    public dragging = false;

    /**
     * 按下点。
     */
    public from: Vec2 = [0, 0];

    /**
     * 当前点。
     */
    public to: Vec2 = [0, 0];

    /**
     * 开始会话（按下）。
     *
     * @param point - 按下点。
     */
    public start(point: Vec2): void {
        this.dragging = true;
        this.from = point;
        this.to = point;
    }

    /**
     * 推进会话（移动）。
     *
     * @param point - 当前点。
     */
    public update(point: Vec2): void {
        if (!this.dragging) {
            return;
        }
        this.to = point;
    }

    /**
     * 结束会话：返回归一化结果；未拖出最小尺寸视为空拖（ok=false，不生成图元）。
     *
     * @returns 归一化矩形；不在会话中返回 null。
     */
    public finish(): ReturnType<typeof normalizeRectDrag> | null {
        if (!this.dragging) {
            return null;
        }
        this.dragging = false;
        return normalizeRectDrag(this.from, this.to);
    }

    /**
     * 中断会话（指针取消）：等价没按过。
     */
    public cancel(): void {
        this.dragging = false;
    }
}

/**
 * SVG 命名空间（与 document.ts 一致；独立声明避免循环依赖）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 矩形工具（框架样板）：后续包实现新工具时以本文件为模板。
 */
export class RectTool implements VectorTool {
    /**
     * 工具 id。
     */
    readonly id = 'rect' as const;

    /**
     * 官方图标文件名。
     */
    readonly icon = 'vector-rect.svg';

    /**
     * 中文工具名。
     */
    readonly labelKey = 'paint.tools.rect';

    /**
     * 画布光标。
     */
    readonly cursor = 'crosshair';

    /**
     * 工具上下文（activate 时注入）。
     */
    private _context: VectorToolContext | null = null;

    /**
     * 拖拽会话。
     */
    private readonly _session = new RectDragSession();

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
     * 指针按下：开始会话。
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
     * 指针移动：更新预览矩形。
     *
     * @param event - 画板坐标事件。
     */
    onPointerMove(event: VectorPointerEvent): void {
        if (!this._session.dragging) {
            return;
        }
        this._session.update(event.point);
        this._drawPreview();
    }

    /**
     * 指针抬起：达到最小尺寸才生成图元并经 commitChange 记撤销。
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
            this._session.update(event.point);
        }
        const rect = this._session.finish();
        this._removePreview();
        if (rect === null || !rect.ok) {
            // 空拖/过小：不生成图元（官方点击不产形）。
            return;
        }
        if (context.fillColor === null && context.strokeColor === null) {
            // 填充与轮廓都为空：生成的矩形不可见，同样不生成。
            return;
        }
        const element = document.createElementNS(SVG_NAMESPACE, 'rect');
        element.setAttribute('x', String(rect.x));
        element.setAttribute('y', String(rect.y));
        element.setAttribute('width', String(rect.width));
        element.setAttribute('height', String(rect.height));
        element.setAttribute('fill', context.fillColor ?? 'none');
        if (context.strokeColor !== null && context.strokeWidth > 0) {
            element.setAttribute('stroke', context.strokeColor);
            element.setAttribute('stroke-width', String(context.strokeWidth));
            element.setAttribute('stroke-linejoin', 'round');
        }
        context.document.createItem(element);
        if (context.fillGradientType !== 'solid') {
            // 新形状：径向圆心取包围盒中心，最小渐变长度取描边宽度（master styleShape 口径）。
            applyGradientToElement(element, {
                type: context.fillGradientType,
                color1: context.fillColor,
                color2: context.fillColor2,
                minSize: context.strokeWidth
            });
        }
        if (context.strokeGradientType !== 'solid' && context.strokeColor !== null) {
            // 轮廓渐变：与填充对称，几何取形状包围盒、minSize 取描边宽。
            applyGradientToElement(
                element,
                {
                    type: context.strokeGradientType,
                    color1: context.strokeColor,
                    color2: context.strokeColor2,
                    minSize: context.strokeWidth
                },
                'stroke'
            );
        }
        // 新图元保持选中，撤销栈记「改动后」快照（undo 即回改动前）。
        const newId = element.getAttribute('data-tesslo-id') ?? '';
        if (newId !== '') {
            context.selection.replace([newId]);
        }
        context.commitChange();
        context.requestRender();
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
     * 在辅助层画/更新预览矩形（半透明示意，松手移除）。
     */
    private _drawPreview(): void {
        const context = this._context;
        const rect = normalizeRectDrag(this._session.from, this._session.to);
        if (context === null || !rect.ok) {
            return;
        }
        let preview = context.helperLayer.querySelector(`[${PREVIEW_ATTRIBUTE}="${PREVIEW_FLAG}"]`);
        if (preview === null) {
            preview = document.createElementNS(SVG_NAMESPACE, 'rect');
            preview.setAttribute(PREVIEW_ATTRIBUTE, PREVIEW_FLAG);
            preview.setAttribute('fill-opacity', '0.35');
            preview.setAttribute('stroke', 'none');
            context.helperLayer.appendChild(preview);
        }
        preview.setAttribute('x', String(rect.x));
        preview.setAttribute('y', String(rect.y));
        preview.setAttribute('width', String(rect.width));
        preview.setAttribute('height', String(rect.height));
        preview.setAttribute('fill', context.fillColor ?? 'none');
    }

    /**
     * 移除预览矩形（无预览为空操作）。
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
 * 矩形工具实例（注册表用）。
 */
export const rectTool: VectorTool = new RectTool();

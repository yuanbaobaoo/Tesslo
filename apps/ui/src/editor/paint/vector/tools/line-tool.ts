// 线段工具：拖拽直线 <line>（对拍 master line-mode.jsx / helper/math.js）。
//
// 语义对拍与本仓实现口径：
// - 按下记录起点，拖拽在辅助层画预览直线，松手生成 <line> 图元；
// - Shift 约束方向：master snapDeltaToAngle 把位移投影到最近的 45° 倍数
//   （0/45/90/…），本函数为同一推导的纯函数版（对拍 master helper/math.js）；
// - 描边色 = 轮廓色，为 null 时回退填充色（master 是强制黑，本仓按任务口径
//   用填充色兜底），两者皆 null 不生成；填充恒 none；
// - 空拖（长度低于最小值）不生成图元；松手 commitChange() 一次，Esc 中断清预览。
//
// 纯逻辑（方向约束、会话时序）抽为纯函数与纯会话类，node:test 直接覆盖。

import type {Vec2} from '../geometry.ts';
import {applyGradientToElement, lineStrokeGradientColors} from '../gradient.ts';
import type {VectorKeyEvent, VectorPointerEvent, VectorTool, VectorToolContext} from './types.ts';

/**
 * 线段最小长度（画板单位）：低于该值的拖拽视为点击，不生成图元。
 */
export const VECTOR_LINE_MIN_LENGTH = 2;

/**
 * Shift 约束的吸附角（弧度，45°；对拍 master snapDeltaToAngle(delta, Math.PI/4)）。
 */
const SNAP_ANGLE_RADIANS = Math.PI / 4;

/**
 * 预览元素的标识属性名。
 */
const PREVIEW_ATTRIBUTE = 'data-tesslo-preview';

/**
 * 线段预览的标识属性值。
 */
const PREVIEW_FLAG = 'preview-line';

/**
 * SVG 命名空间（与 document.ts 一致；独立声明避免循环依赖）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 线段颜色决策（纯函数）：轮廓色优先，填充色兜底。
 *
 * @param strokeColor - 当前轮廓色。
 * @param fillColor - 当前填充色。
 * @returns 线段描边色；两者皆空返回 null（不生成图元）。
 */
export function lineStrokeColor(
    strokeColor: string | null,
    fillColor: string | null
): string | null {
    return strokeColor ?? fillColor;
}

/**
 * Shift 方向约束（纯函数）：位移投影到最近的 45° 倍数方向。
 *
 * 对拍 master snapDeltaToAngle（helper/math.js）：angle 取整到 snapAngle 倍数后 把位移投影回该方向（保原长度），非 Shift 原样返回。
 *
 * @param from - 按下点。
 * @param to - 当前点。
 * @param shift - 是否按住 Shift。
 * @returns 约束后的终点。
 */
export function constrainLineEnd(from: Vec2, to: Vec2, shift: boolean): Vec2 {
    if (!shift) {
        return [to[0], to[1]];
    }
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    let angle = Math.atan2(dy, dx);
    angle = Math.round(angle / SNAP_ANGLE_RADIANS) * SNAP_ANGLE_RADIANS;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    // 位移在吸附方向上的投影长度（保留原位移大小，只改方向）。
    const length = dirX * dx + dirY * dy;
    return [from[0] + dirX * length, from[1] + dirY * length];
}

/**
 * 线段拖拽会话状态机（纯类，零 DOM）：Shift 约束在每次 update 时按当时修饰键生效。
 */
export class LineDragSession {
    /**
     * 是否处于拖拽中。
     */
    public dragging = false;

    /**
     * 按下点。
     */
    public from: Vec2 = [0, 0];

    /**
     * 约束后的当前终点。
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
     * 推进会话（移动）：按 Shift 决定是否吸附 45° 方向。
     *
     * @param point - 当前点。
     * @param shift - 是否按住 Shift。
     */
    public update(point: Vec2, shift: boolean): void {
        if (!this.dragging) {
            return;
        }
        this.to = constrainLineEnd(this.from, point, shift);
    }

    /**
     * 结束会话：返回约束后的两点与长度；不在会话中返回 null。
     *
     * @returns 起终点与是否达到最小长度；null 表示不在会话中。
     */
    public finish(): {from: Vec2; to: Vec2; ok: boolean} | null {
        if (!this.dragging) {
            return null;
        }
        this.dragging = false;
        const length = Math.hypot(this.to[0] - this.from[0], this.to[1] - this.from[1]);
        return {from: this.from, to: this.to, ok: length >= VECTOR_LINE_MIN_LENGTH};
    }

    /**
     * 中断会话（指针取消）：等价没按过。
     */
    public cancel(): void {
        this.dragging = false;
    }
}

/**
 * 线段工具：拖拽预览直线，松手生成 <line> 图元。
 */
export class LineTool implements VectorTool {
    /**
     * 工具 id。
     */
    readonly id = 'line' as const;

    /**
     * 官方图标文件名。
     */
    readonly icon = 'vector-line.svg';

    /**
     * 中文工具名。
     */
    readonly labelKey = 'paint.tools.line';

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
    private readonly _session = new LineDragSession();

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
     * 指针移动：更新预览直线。
     *
     * @param event - 画板坐标事件。
     */
    onPointerMove(event: VectorPointerEvent): void {
        if (!this._session.dragging) {
            return;
        }
        this._session.update(event.point, event.shift);
        this._drawPreview();
    }

    /**
     * 指针抬起：达到最小长度才生成图元并经 commitChange 记撤销。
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
            this._session.update(event.point, event.shift);
        }
        const result = this._session.finish();
        this._removePreview();
        if (result === null || !result.ok) {
            // 空拖/过短：不生成图元。
            return;
        }
        const color = lineStrokeColor(context.strokeColor, context.fillColor);
        const gradientColors = lineStrokeGradientColors(
            context.strokeColor,
            context.strokeColor2,
            context.fillColor,
            context.fillColor2
        );
        if (
            context.strokeGradientType !== 'solid'
                ? gradientColors.primary === null && gradientColors.secondary === null
                : color === null
        ) {
            // 轮廓与填充都为空：线段不可见，不生成。
            return;
        }
        const element = document.createElementNS(SVG_NAMESPACE, 'line');
        element.setAttribute('x1', String(result.from[0]));
        element.setAttribute('y1', String(result.from[1]));
        element.setAttribute('x2', String(result.to[0]));
        element.setAttribute('y2', String(result.to[1]));
        element.setAttribute('fill', 'none');
        element.setAttribute('stroke', color ?? gradientColors.primary ?? 'none');
        element.setAttribute('stroke-width', String(context.strokeWidth));
        element.setAttribute('stroke-linecap', 'round');
        context.document.createItem(element);
        if (context.strokeGradientType !== 'solid') {
            // 线只有轮廓：渐变落在 stroke 上；minSize 取线宽，避免水平/竖直线端点重合。
            applyGradientToElement(
                element,
                {
                    type: context.strokeGradientType,
                    color1: gradientColors.primary,
                    color2: gradientColors.secondary,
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
     * 在辅助层画/更新预览直线（松手移除）。
     */
    private _drawPreview(): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const color = lineStrokeColor(context.strokeColor, context.fillColor);
        if (color === null) {
            return;
        }
        let preview = context.helperLayer.querySelector(`[${PREVIEW_ATTRIBUTE}="${PREVIEW_FLAG}"]`);
        if (preview === null) {
            preview = document.createElementNS(SVG_NAMESPACE, 'line');
            preview.setAttribute(PREVIEW_ATTRIBUTE, PREVIEW_FLAG);
            preview.setAttribute('fill', 'none');
            preview.setAttribute('stroke-linecap', 'round');
            context.helperLayer.appendChild(preview);
        }
        preview.setAttribute('x1', String(this._session.from[0]));
        preview.setAttribute('y1', String(this._session.from[1]));
        preview.setAttribute('x2', String(this._session.to[0]));
        preview.setAttribute('y2', String(this._session.to[1]));
        preview.setAttribute('stroke', color);
        preview.setAttribute('stroke-width', String(context.strokeWidth));
    }

    /**
     * 移除预览直线（无预览为空操作）。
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
 * 线段工具实例（注册表用）。
 */
export const lineTool: VectorTool = new LineTool();

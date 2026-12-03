// 圆工具：拖拽生成 <ellipse>，宽高相等写 <circle>（对拍 master oval-tool.js /
// oval-mode.jsx）。
//
// 语义对拍与本仓实现口径：
// - 按下记录起点，拖拽在辅助层画预览椭圆，松手归一化两点生成图元；
// - Shift 约束正圆：对拍 master getSquareDimensions——取 |w|/|h| 较大者并保留
//   各自方向符号，锚点固定在按下点（官方行为：拖拽中从锚点扩张出正圆）；
// - 宽高相等（含 Shift 约束产物）写 <circle cx cy r>，其余写 <ellipse cx cy rx ry>；
// - 填充/轮廓口径同矩形：fill=填充色（null 写 none）、轮廓非空写 stroke；
//   两者皆空不生成；空拖低于最小尺寸不生成；松手 commitChange() 一次，
//   Esc 中断清预览。
//
// 纯逻辑（归一化、正圆约束、会话时序）抽为纯函数与纯会话类，node:test 直接覆盖。

import type {Vec2} from '../geometry.ts';
import {applyGradientToElement} from '../gradient.ts';
import type {VectorKeyEvent, VectorPointerEvent, VectorTool, VectorToolContext} from './types.ts';

/**
 * 椭圆最小尺寸（画板单位）：宽或高低于该值的拖拽视为点击，不生成图元。
 */
export const VECTOR_OVAL_MIN_SIZE = 2;

/**
 * 宽高相等的判定容差（画板单位）：差值低于它视为正圆，写 <circle>。
 */
const CIRCLE_EQUAL_EPSILON = 0.01;

/**
 * 预览元素的标识属性名。
 */
const PREVIEW_ATTRIBUTE = 'data-tesslo-preview';

/**
 * 圆预览的标识属性值。
 */
const PREVIEW_FLAG = 'preview-oval';

/**
 * SVG 命名空间（与 document.ts 一致；独立声明避免循环依赖）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 归一化后的椭圆几何（画板坐标）。
 */
export interface OvalGeometry {
    /**
     * 包围盒左缘 X。
     */
    x: number;
    /**
     * 包围盒上缘 Y。
     */
    y: number;
    /**
     * 宽。
     */
    width: number;
    /**
     * 高。
     */
    height: number;
    /**
     * 是否达到最小尺寸。
     */
    ok: boolean;
}

/**
 * 椭圆拖拽归一化（纯函数）：两点 → 包围盒 + 最小尺寸判定，Shift 时正方化。
 *
 * Shift 正方口径对拍 master getSquareDimensions：取 |w|/|h| 较大者，保留各轴 方向符号，以按下点为锚点扩张（向拖拽反方向拖会越锚而过，官方同语义）。
 *
 * @param from - 按下点。
 * @param to - 松手点。
 * @param shift - 是否按住 Shift（约束正圆）。
 * @param minSize - 最小尺寸（画板单位）。
 * @returns 归一化椭圆几何。
 */
export function normalizeOvalDrag(
    from: Vec2,
    to: Vec2,
    shift: boolean,
    minSize: number = VECTOR_OVAL_MIN_SIZE
): OvalGeometry {
    let dx = to[0] - from[0];
    let dy = to[1] - from[1];
    if (shift) {
        // 正方化：较大分量保号复制到另一轴（0 保号按 + 处理）。
        const dominant = Math.max(Math.abs(dx), Math.abs(dy));
        dx = (dx < 0 ? -1 : 1) * dominant;
        dy = (dy < 0 ? -1 : 1) * dominant;
    }
    const width = Math.abs(dx);
    const height = Math.abs(dy);
    return {
        x: Math.min(from[0], from[0] + dx),
        y: Math.min(from[1], from[1] + dy),
        width,
        height,
        ok: width >= minSize && height >= minSize
    };
}

/**
 * 椭圆拖拽会话状态机（纯类，零 DOM）：Shift 约束在每次 update 时按当时修饰键生效。
 */
export class OvalDragSession {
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
     * 当前 Shift 状态（预览取几何时用）。
     */
    public shift = false;

    /**
     * 开始会话（按下）。
     *
     * @param point - 按下点。
     * @param shift - 按下时的 Shift 状态。
     */
    public start(point: Vec2, shift: boolean): void {
        this.dragging = true;
        this.from = point;
        this.to = point;
        this.shift = shift;
    }

    /**
     * 推进会话（移动）。
     *
     * @param point - 当前点。
     * @param shift - 当前 Shift 状态。
     */
    public update(point: Vec2, shift: boolean): void {
        if (!this.dragging) {
            return;
        }
        this.to = point;
        this.shift = shift;
    }

    /**
     * 结束会话：返回归一化结果；未拖出最小尺寸视为空拖（ok=false，不生成图元）。
     *
     * @returns 归一化椭圆几何；不在会话中返回 null。
     */
    public finish(): OvalGeometry | null {
        if (!this.dragging) {
            return null;
        }
        this.dragging = false;
        return normalizeOvalDrag(this.from, this.to, this.shift);
    }

    /**
     * 当前预览几何（拖拽中逐帧取）。
     *
     * @returns 归一化椭圆几何。
     */
    public preview(): OvalGeometry {
        return normalizeOvalDrag(this.from, this.to, this.shift);
    }

    /**
     * 中断会话（指针取消）：等价没按过。
     */
    public cancel(): void {
        this.dragging = false;
    }
}

/**
 * 圆工具：拖拽预览椭圆，松手生成 <ellipse>/<circle> 图元。
 */
export class OvalTool implements VectorTool {
    /**
     * 工具 id。
     */
    readonly id = 'oval' as const;

    /**
     * 官方图标文件名。
     */
    readonly icon = 'vector-oval.svg';

    /**
     * 中文工具名。
     */
    readonly labelKey = 'paint.tools.oval';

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
    private readonly _session = new OvalDragSession();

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
        this._session.start(event.point, event.shift);
    }

    /**
     * 指针移动：更新预览椭圆。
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
            this._session.update(event.point, event.shift);
        }
        const oval = this._session.finish();
        this._removePreview();
        if (oval === null || !oval.ok) {
            // 空拖/过小：不生成图元（官方点击不产形）。
            return;
        }
        if (context.fillColor === null && context.strokeColor === null) {
            // 填充与轮廓都为空：生成的椭圆不可见，同样不生成。
            return;
        }
        const element = buildOvalElement(
            oval,
            context.fillColor,
            context.strokeColor,
            context.strokeWidth
        );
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
     * 在辅助层画/更新预览椭圆（半透明示意，松手移除）。
     */
    private _drawPreview(): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const oval = this._session.preview();
        if (!oval.ok) {
            return;
        }
        let preview = context.helperLayer.querySelector(`[${PREVIEW_ATTRIBUTE}="${PREVIEW_FLAG}"]`);
        if (preview === null) {
            preview = document.createElementNS(SVG_NAMESPACE, 'ellipse');
            preview.setAttribute(PREVIEW_ATTRIBUTE, PREVIEW_FLAG);
            preview.setAttribute('fill-opacity', '0.35');
            preview.setAttribute('stroke', 'none');
            context.helperLayer.appendChild(preview);
        }
        preview.setAttribute('cx', String(oval.x + oval.width / 2));
        preview.setAttribute('cy', String(oval.y + oval.height / 2));
        preview.setAttribute('rx', String(oval.width / 2));
        preview.setAttribute('ry', String(oval.height / 2));
        preview.setAttribute('fill', context.fillColor ?? 'none');
    }

    /**
     * 移除预览椭圆（无预览为空操作）。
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
 * 构建椭圆/正圆图元元素：宽高相等（容差内）写 circle，其余写 ellipse。
 *
 * @param oval - 归一化椭圆几何。
 * @param fillColor - 当前填充色。
 * @param strokeColor - 当前轮廓色。
 * @param strokeWidth - 描边宽度（画板单位）。
 * @returns 圆/椭圆元素（未登记 data-tesslo-id，由 document.createItem 登记）。
 */
function buildOvalElement(
    oval: OvalGeometry,
    fillColor: string | null,
    strokeColor: string | null,
    strokeWidth: number
): SVGGeometryElement {
    const cx = oval.x + oval.width / 2;
    const cy = oval.y + oval.height / 2;
    const rx = oval.width / 2;
    const ry = oval.height / 2;
    const isCircle = Math.abs(rx - ry) < CIRCLE_EQUAL_EPSILON;
    // circle 只消费 r（写 rx/ry 无效），宽高相等时必须走 r 分支。
    const element = document.createElementNS(
        SVG_NAMESPACE,
        isCircle ? 'circle' : 'ellipse'
    ) as SVGGeometryElement;
    element.setAttribute('cx', String(cx));
    element.setAttribute('cy', String(cy));
    if (isCircle) {
        element.setAttribute('r', String(rx));
    } else {
        element.setAttribute('rx', String(rx));
        element.setAttribute('ry', String(ry));
    }
    element.setAttribute('fill', fillColor ?? 'none');
    if (strokeColor !== null && strokeWidth > 0) {
        element.setAttribute('stroke', strokeColor);
        element.setAttribute('stroke-width', String(strokeWidth));
    }
    return element;
}

/**
 * 圆工具实例（注册表用）。
 */
export const ovalTool: VectorTool = new OvalTool();

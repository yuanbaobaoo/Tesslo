// 画笔工具：自由手绘生成描边路径（对拍 master segment-brush-helper /
// broad-brush-helper / brush-mode.jsx）。
//
// 语义对拍与本仓实现口径：
// - master 用 paper 画「宽笔迹 blob」（填充形，路径简化容差随 zoom）；本仓
//   数据模型是 SVG DOM，笔迹实现为「采样（最小步长）+ RDP 抽稀（ε 随 zoom）
//   + Catmull-Rom 拟合」的单条 <path fill="none" stroke=… stroke-linecap/
//   linejoin=round>；
// - 笔迹主色 = 填充色（master blob 以 fillColor 上色，brush-mode.jsx 传
//   fillColor.primary）；填充色为 null 时回退轮廓色（避免不可见笔迹），
//   两者皆 null 不生成；
// - 点一下（无位移）生成圆点：零长子路径 + round 端帽（官方点击产点语义）；
// - 拖拽中在辅助层画预览，松手生成图元后 commitChange() 一次（撤销栈记
//   「改动后」快照），Esc 中断并清预览。
//
// 纯逻辑（采样会话、颜色决策）抽为纯类/纯函数，node:test 直接覆盖。

import type {PathPoint} from '../path.ts';
import {catmullRomToPathD, rdpSimplify, strokeEpsilon} from '../path.ts';
import type {VectorKeyEvent, VectorPointerEvent, VectorTool, VectorToolContext} from './types.ts';

/**
 * 预览元素的标识属性名（helperLayer 内查找/清理用；导出时随辅助层整棵剔除）。
 */
const PREVIEW_ATTRIBUTE = 'data-tesslo-preview';

/**
 * 画笔预览的标识属性值。
 */
const PREVIEW_FLAG = 'preview-brush';

/**
 * SVG 命名空间（与 document.ts 一致；独立声明避免循环依赖）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 画笔笔迹的生成结果。
 */
export interface BrushStrokeResult {
    /**
     * 抽稀后的锚点列（≥2 个；isDot 时两点重合）。
     */
    points: PathPoint[];
    /**
     * 是否为圆点（按下后无有效位移）。
     */
    isDot: boolean;
}

/**
 * 画笔颜色决策（纯函数）：填充色优先，轮廓色兜底。
 *
 * @param fillColor - 当前填充色。
 * @param strokeColor - 当前轮廓色。
 * @returns 笔迹描边色；两者皆空返回 null（不生成图元）。
 */
export function brushStrokeColor(
    fillColor: string | null,
    strokeColor: string | null
): string | null {
    return fillColor ?? strokeColor;
}

/**
 * 画笔采样最小步长（画板单位，与 path.ts 的 STROKE_MIN_STEP 同口径）。
 */
const SAMPLE_MIN_STEP = 2;

/**
 * 画笔采样会话（纯类，零 DOM）：按下起步、移动按最小步长采样、松手抽稀。
 */
export class BrushStrokeSession {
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
     * 推进会话（移动）：与上一点距离达最小步长才采样，避免事件洪峰把锚点挤密。
     *
     * @param point - 当前点。
     */
    public extend(point: PathPoint): void {
        if (!this.dragging) {
            return;
        }
        const last = this.raw[this.raw.length - 1];
        if (
            last !== undefined &&
            Math.hypot(point[0] - last[0], point[1] - last[1]) < SAMPLE_MIN_STEP
        ) {
            return;
        }
        this.raw.push(point);
    }

    /**
     * 结束会话：抽稀锚点列。无有效位移（采样点只有 1 个）判为圆点。
     *
     * @param zoom - 画布缩放（RDP 容差按它换算，画布无缩放传 1）。
     * @returns 笔迹锚点与圆点标记；不在会话中返回 null。
     */
    public finish(zoom = 1): BrushStrokeResult | null {
        if (!this.dragging) {
            return null;
        }
        this.dragging = false;
        const first = this.raw[0];
        if (this.raw.length < 2 || first === undefined) {
            // 圆点：锚点两点重合，d 为零长子路径，round 端帽渲染出实心圆。
            return {points: first === undefined ? [] : [first, first], isDot: true};
        }
        // 笔尾补齐：最小步长过滤会丢最后的微动，补上保证笔尾落在真实松手点。
        const last = this.raw[this.raw.length - 1] as PathPoint;
        const sampled = [...this.raw];
        const keptLast = sampled[sampled.length - 1] as PathPoint;
        if (Math.hypot(last[0] - keptLast[0], last[1] - keptLast[1]) > 0) {
            sampled.push(last);
        }
        const simplified = rdpSimplify(sampled, strokeEpsilon(zoom));
        if (simplified.length < 2) {
            return {points: [first, last], isDot: false};
        }
        return {points: simplified, isDot: false};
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
 * 画笔工具：拖拽预览笔迹，松手生成描边路径图元。
 */
export class BrushTool implements VectorTool {
    /**
     * 工具 id。
     */
    readonly id = 'brush' as const;

    /**
     * 官方图标文件名。
     */
    readonly icon = 'vector-brush.svg';

    /**
     * 中文工具名。
     */
    readonly labelKey = 'paint.tools.brush';

    /**
     * 画布光标。
     */
    readonly cursor = 'crosshair';

    /**
     * 工具上下文（activate 时注入）。
     */
    private _context: VectorToolContext | null = null;

    /**
     * 采样会话。
     */
    private readonly _session = new BrushStrokeSession();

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
     * 指针按下：开始采样。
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
     * 指针移动：采样并更新预览。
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
     * 指针抬起：生成描边路径图元并 commitChange。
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
        const stroke = this._session.finish(context.zoom);
        this._removePreview();
        if (stroke === null || stroke.points.length < 2) {
            return;
        }
        const color = brushStrokeColor(context.fillColor, context.strokeColor);
        if (color === null) {
            // 填充与轮廓都为空：笔迹不可见，不生成。
            return;
        }
        const element = buildBrushElement(stroke, color, context.strokeWidth);
        context.document.createItem(element);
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
     * 在辅助层画/更新预览笔迹（松手或中断移除）。
     */
    private _drawPreview(): void {
        const context = this._context;
        if (context === null || this._session.raw.length < 2) {
            return;
        }
        const color = brushStrokeColor(context.fillColor, context.strokeColor);
        if (color === null) {
            return;
        }
        let preview = context.helperLayer.querySelector(`[${PREVIEW_ATTRIBUTE}="${PREVIEW_FLAG}"]`);
        if (preview === null) {
            preview = document.createElementNS(SVG_NAMESPACE, 'path');
            preview.setAttribute(PREVIEW_ATTRIBUTE, PREVIEW_FLAG);
            preview.setAttribute('fill', 'none');
            preview.setAttribute('stroke-linecap', 'round');
            preview.setAttribute('stroke-linejoin', 'round');
            context.helperLayer.appendChild(preview);
        }
        preview.setAttribute('d', catmullRomToPathD(this._session.raw));
        preview.setAttribute('stroke', color);
        preview.setAttribute('stroke-width', String(context.strokeWidth));
    }

    /**
     * 移除预览笔迹（无预览为空操作）。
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
 * 构建画笔图元元素（圆点用零长子路径 + round 端帽）。
 *
 * @param stroke - 会话产出的锚点与圆点标记。
 * @param color - 笔迹描边色。
 * @param strokeWidth - 描边宽度（画板单位）。
 * @returns Path 元素（未登记 data-tesslo-id，由 document.createItem 登记）。
 */
function buildBrushElement(
    stroke: BrushStrokeResult,
    color: string,
    strokeWidth: number
): SVGPathElement {
    const element = document.createElementNS(SVG_NAMESPACE, 'path');
    if (stroke.isDot) {
        const [x, y] = stroke.points[0] ?? [0, 0];
        element.setAttribute('d', `M ${x} ${y} L ${x} ${y}`);
    } else {
        element.setAttribute('d', catmullRomToPathD(stroke.points));
    }
    element.setAttribute('fill', 'none');
    element.setAttribute('stroke', color);
    element.setAttribute('stroke-width', String(strokeWidth));
    element.setAttribute('stroke-linecap', 'round');
    element.setAttribute('stroke-linejoin', 'round');
    return element;
}

/**
 * 画笔工具实例（注册表用）。
 */
export const brushTool: VectorTool = new BrushTool();

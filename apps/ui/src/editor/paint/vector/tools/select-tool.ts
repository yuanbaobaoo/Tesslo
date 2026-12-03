// 选择工具：点选/Shift 加选/框选/拖动/手柄缩放/旋转柄旋转/键盘微移/全选与双击进组。
//
// 语义对拍 master scratch-paint（P3a/P3b 任务书口径）：
// - select-tool.js：点选命中顶层图元；Shift 点已选中项立即移出并拖动其余项；
//   空白处按下进入框选（selection-box-tool.js，虚线框 + 相交选中顶层图元）；
// - 双击 <g> 组进入组内选择（子元素登记 id 并整体选中，P3b；master reshape 的
//   subselect 语义移植到 select），组内空白双击退出选回组，单击清空保持组内态；
//   组内框选只作用于该组的子元素；
// - move-tool.js：拖动全部选中项（transform 叠加平移；Shift 约束 45°）；
// - bounding-box-tool + scale-tool：8 个紫色圆点手柄（对侧为支点；角手柄默认等比，
//   Shift 自由；Alt 以中心为支点）；rotate-tool：顶部旋转柄绕中心旋转（P3b 起视觉为
//   master ARROW_PATH 原样圆形箭头图标 + 1 单位宽连线），Shift 吸附 45°；
// - nudge-tool.js：方向键微移 1，Shift ×15（P3b 从任务书口径 10 对齐回 master
//   NUDGE_MORE_MULTIPLIER；mergeKey 合并连续按键为一步撤销）；Ctrl/Cmd+A 全选。
//
// 手柄命中按几何距离判定（不依赖 e.target）；手柄画进 VectorCanvas 预留的
// handles 组（helperLayer[data-tesslo-helper="handles"]），导出时随辅助层剔除。
// 拖动/缩放/旋转过程只 requestRender，松手才 commitChange 一次；纯选中集变化不入撤销栈。
//
// DOM 无关的核心判定（框选相交/手柄命中/角度吸附/微移增量）在 vector/selection-ops.ts，
// node:test 直接覆盖；本文件只做事件时序与 DOM 落笔。

import {readTokenColor} from '../../../../styles/token-color.ts';
import {
    bboxCenter,
    handleDragMatrix,
    matrixToTransformString,
    multiplyMatrix,
    parseTransformMatrix,
    rotateAboutPoint,
    selectionHandlePoints,
    translateMatrix,
    type AffineMatrix,
    type BBox,
    type Vec2
} from '../geometry.ts';
import {
    DOUBLE_CLICK_MILLIS,
    handleDragMatrixCentered,
    handleIndexAtPoint,
    childrenIntersectingBox,
    itemsIntersectingBox,
    normalizeBox,
    nudgeDeltaFromKey,
    rotationHandlePoint,
    ROTATE_HANDLE_INDEX,
    ROTATE_HANDLE_REST_ANGLE,
    selectionBBox,
    snapDegrees,
    snapDragDelta,
    SNAP_STEP_DEGREES,
    topmostChildAtPoint,
    topmostItemAtPoint,
    transformWithOp
} from '../selection-ops.ts';
import type {VectorKeyEvent, VectorPointerEvent, VectorTool, VectorToolContext} from './types.ts';

/**
 * 手柄命中容差（屏幕像素；按 1/zoom 折算成画板单位）。
 */
export const SELECT_HANDLE_TOLERANCE_PX = 6;

/**
 * 缩放手柄可见半径（画板单位，zoom=1 口径；对拍官方 scale 手柄 r=4）。
 */
export const SELECT_HANDLE_RADIUS = 4;

/**
 * 缩放手柄阴影半径（画板单位；对拍官方阴影圈 r=5.5）。
 */
export const SELECT_HANDLE_SHADOW_RADIUS = 5.5;

/**
 * 框选预览的最小有意义尺寸（画板单位）：宽高都低于它视为点击而非框选。
 */
export const SELECT_MARQUEE_MIN_SIZE = 1;

/**
 * 微移撤销合并键：连续方向键按键合并为一步撤销。
 */
export const NUDGE_MERGE_KEY = 'vector-nudge';

/**
 * 旋转手柄的圆形箭头图标路径（对拍 master bounding-box-tool.js 的 ARROW_PATH，原样提取； 视觉尺寸 ≈ 19.3×7.6 画板单位，zoom=1 口径）。
 */
const ROTATE_ICON_PATH =
    'M19.28,1.09C19.28.28,19,0,18.2,0c-1.67,0-3.34,0-5,0-.34,0-.88.24-1,.47a1.4,1.4,' +
    '0,0,0,.36,1.08,15.27,15.27,0,0,0,1.46,1.36A6.4,6.4,0,0,1,6.52,4,5.85,5.85,0,0,1,5.24,3,15.27,15.27,' +
    '0,0,0,6.7,1.61,1.4,1.4,0,0,0,7.06.54C7,.3,6.44.07,6.1.06c-1.67,0-3.34,0-5,0C.28,0,0,.31,0,1.12c0,1.67,' +
    '0,3.34,0,5a1.23,1.23,0,0,0,.49,1,1.22,1.22,0,0,0,1-.31A14.38,14.38,0,0,0,2.84,5.26l.73.62a9.45,9.45,' +
    '0,0,0,7.34,2,9.45,9.45,0,0,0,4.82-2.05l.73-.62a14.38,14.38,0,0,0,1.29,1.51,1.22,1.22,' +
    '0,0,0,1,.31,1.23,1.23,0,0,0,.49-1C19.31,4.43,19.29,2.76,19.28,1.09Z';

/**
 * 旋转图标相对旋转柄点的水平平移（画板单位；master translate(-10.5, -5) 的 x 分量）。
 */
const ROTATE_ICON_TRANSLATE_X = -10.5;

/**
 * 旋转图标与旋转柄点的间距（画板单位；master translate(-10.5, -5) 的 y 分量语义）。
 */
const ROTATE_ICON_GAP = 5;

/**
 * 旋转图标自身高度（ARROW_PATH 的包围盒高，画板单位；master 图标 y 跨度 0..7.57）。
 */
const ROTATE_ICON_HEIGHT = 7.57;

/**
 * 旋转图标相对旋转柄点的垂直平移（图标原点在柄点上方 GAP+HEIGHT 处）。
 */
const ROTATE_ICON_TRANSLATE_Y = -(ROTATE_ICON_GAP + ROTATE_ICON_HEIGHT);

/**
 * 旋转柄连线宽（画板单位；master 连接线为 1 单位宽的竖条）。
 */
const ROTATE_STEM_WIDTH = 1;

/**
 * 辅助层覆盖物标记值：单个手柄分组。
 */
const HANDLE_HELPER_FLAG = 'handle';

/**
 * 辅助层覆盖物标记值：框选预览矩形。
 */
const MARQUEE_HELPER_FLAG = 'marquee';

/**
 * 手柄覆盖物的种类属性名（scale-N / rotate，清理与调试用）。
 */
const HANDLE_KIND_ATTRIBUTE = 'data-tesslo-handle';

/**
 * 手柄主色令牌（官方 guide 紫，looks-secondary）。
 */
const HANDLE_COLOR_TOKEN = '--t-looks-secondary';

/**
 * 手柄阴影令牌（黑色低透明；官方阴影圈 black opacity .12 的令牌化近似）。
 */
const HANDLE_SHADOW_TOKEN = '--t-ui-black-transparent-10';

/**
 * SVG 命名空间（与 document.ts 一致；独立声明避免循环依赖）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 拖拽会话模式。
 */
type SelectDragMode =
    /**
     * 空闲。
     */
    | 'idle'
    /**
     * 平移。
     */
    | 'move'
    /**
     * 手柄缩放。
     */
    | 'scale'
    /**
     * 旋转柄旋转。
     */
    | 'rotate'
    /**
     * 框选。
     */
    | 'marquee';

/**
 * 拖拽起点快照：参与变换的图元 id、起始包围盒与各自的起始 transform 矩阵。
 */
interface DragSnapshot {
    /**
     * 参与变换的图元 id。
     */
    ids: string[];
    /**
     * 按下时的选中框（scale/rotate 的基准）。
     */
    box: BBox;
    /**
     * 按下时各图元的 transform 矩阵（矩阵叠加的基准，避免逐帧复合漂移）。
     */
    bases: Map<string, AffineMatrix>;
}

/**
 * 选择工具（P3a）：框架样板 RectTool 的会话模式扩展。
 */
export class SelectTool implements VectorTool {
    /**
     * 工具 id。
     */
    readonly id = 'select' as const;

    /**
     * 官方图标文件名。
     */
    readonly icon = 'vector-select.svg';

    /**
     * 中文工具名。
     */
    readonly labelKey = 'paint.tools.select';

    /**
     * 画布光标。
     */
    readonly cursor = 'default';

    /**
     * 工具上下文（activate 时注入）。
     */
    private _context: VectorToolContext | null = null;

    /**
     * 当前拖拽会话模式。
     */
    private _mode: SelectDragMode = 'idle';

    /**
     * 拖拽起点快照（move/scale/rotate 共用）。
     */
    private _snapshot: DragSnapshot | null = null;

    /**
     * Scale 会话的手柄序号（其余会话忽略）。
     */
    private _handleIndex = -1;

    /**
     * 按下点（move 增量基准）。
     */
    private _downPoint: Vec2 = [0, 0];

    /**
     * 框选起点（marquee 会话）。
     */
    private _marqueeFrom: Vec2 = [0, 0];

    /**
     * 框选是否为加选模式（Shift 按下时保留按下时刻的选中集）。
     */
    private _marqueeAdditive = false;

    /**
     * 框选加选的基准选中集（按下时刻的 ids）。
     */
    private _marqueeBaseIds: string[] = [];

    /**
     * 本次会话是否产生了内容改动（松手决定是否入撤销栈）。
     */
    private _changed = false;

    /**
     * 双击进入的组内选择的组 id（null = 不在组内；对拍 master 双击进组编辑的 subselect 语义）。
     */
    private _insideGroupId: string | null = null;

    /**
     * 上一次按下时刻（双击判定，master DOUBLE_CLICK_MILLIS 窗口）。
     */
    private _lastDownAt = -1;

    /**
     * 选中集变更退订函数（deactivate 时调用）。
     */
    private _unsubscribe: (() => void) | null = null;

    /**
     * 是否可用（本工具已实现）。
     *
     * @returns 恒真。
     */
    isAvailable(): boolean {
        return true;
    }

    /**
     * 激活：注入上下文、订阅选中集变更并绘制手柄。
     *
     * @param context - 工具上下文。
     */
    activate(context: VectorToolContext): void {
        this._context = context;
        // 选中集可能被外部改动（Esc/Delete/undo 后清空）：订阅后即时刷新手柄。
        this._unsubscribe = context.selection.onChange(() => {
            this._drawHandles();
        });
        this._drawHandles();
    }

    /**
     * 停用：清覆盖物、终止会话并退订选中集。
     */
    deactivate(): void {
        this._unsubscribe?.();
        this._unsubscribe = null;
        this._mode = 'idle';
        this._snapshot = null;
        this._changed = false;
        this._insideGroupId = null;
        this._removeOverlays();
        this._context = null;
    }

    /**
     * 指针按下：手柄命中 → 缩放/旋转；图元命中 → 选中并开始拖动（双击组进入组内）； 空白 → 组内态退出或框选。
     *
     * @param event - 画板坐标事件。
     */
    onPointerDown(event: VectorPointerEvent): void {
        const context = this._context;
        if (context === null || event.buttons !== 1 || this._mode !== 'idle') {
            return;
        }
        const now = Date.now();
        const doubleClicked = this._lastDownAt > 0 && now - this._lastDownAt < DOUBLE_CLICK_MILLIS;
        this._lastDownAt = now;
        const tolerance = SELECT_HANDLE_TOLERANCE_PX / context.zoom;
        const box = selectionBBox(context.document, context.selection);
        if (box !== null) {
            const handles = [...selectionHandlePoints(box), rotationHandlePoint(box)];
            const index = handleIndexAtPoint(handles, event.point, tolerance);
            if (index !== null) {
                this._beginDrag(
                    index === ROTATE_HANDLE_INDEX ? 'rotate' : 'scale',
                    index,
                    event.point
                );
                return;
            }
        }
        // 组内态优先命中该组的子元素（对拍 master 双击进组的 subselect：点击不再上浮到组）。
        const insideGroup =
            this._insideGroupId === null ? null : context.document.getItem(this._insideGroupId);
        const insideHit =
            insideGroup === null
                ? null
                : topmostChildAtPoint(insideGroup, context.document.content, event.point);
        const hitId = insideHit ?? topmostItemAtPoint(context.document, event.point);
        if (hitId !== null) {
            if (doubleClicked && !event.shift && insideHit === null) {
                const entered = this._enterGroupAt(hitId);
                if (entered) {
                    context.requestRender();
                    return;
                }
            }
            const selection = context.selection;
            if (event.shift) {
                if (selection.has(hitId)) {
                    // 对拍 master move-tool：Shift 点已选中项立即移出，其余项继续拖动。
                    selection.remove(hitId);
                    if (selection.isEmpty) {
                        context.requestRender();
                        return;
                    }
                } else {
                    selection.add(hitId);
                }
            } else if (!selection.has(hitId)) {
                selection.replace([hitId]);
            }
            this._beginDrag('move', -1, event.point);
            context.requestRender();
            return;
        }
        // 空白处：组内态下双击退出选回组（任务书口径）；单击清空子选中集但保持组内态， Shift 空白继续框选子元素。
        if (this._insideGroupId !== null) {
            const groupId = this._insideGroupId;
            if (doubleClicked && !event.shift && context.document.getItem(groupId) !== null) {
                this._insideGroupId = null;
                context.selection.replace([groupId]);
                context.requestRender();
                return;
            }
            if (!event.shift) {
                context.selection.clear();
            }
            this._beginMarquee(event, context);
            return;
        }
        this._beginMarquee(event, context);
    }

    /**
     * 开始框选会话（空白/组内 Shift 空白共用）。
     *
     * @param event - 画板坐标事件。
     * @param context - 工具上下文。
     */
    private _beginMarquee(event: VectorPointerEvent, context: VectorToolContext): void {
        if (!event.shift) {
            context.selection.clear();
        }
        this._mode = 'marquee';
        this._marqueeFrom = event.point;
        this._marqueeAdditive = event.shift;
        this._marqueeBaseIds = event.shift ? context.selection.ids() : [];
        this._changed = false;
        context.requestRender();
    }

    /**
     * 双击进入组内选择：把组的直接子元素登记图元 id 并整体选中 （对拍 master 双击进组的 subselect 语义；非组图元返回 false 不改变选中）。
     *
     * @param hitId - 命中的顶层图元 id。
     * @returns 是否进入了组内选择。
     */
    private _enterGroupAt(hitId: string): boolean {
        const context = this._context;
        if (context === null) {
            return false;
        }
        const item = context.document.getItem(hitId);
        if (item === null || item.localName !== 'g' || item.children.length === 0) {
            return false;
        }
        const childIds: string[] = [];
        for (const child of [...item.children]) {
            childIds.push(context.document.registerItem(child));
        }
        this._insideGroupId = hitId;
        context.selection.replace(childIds);
        return true;
    }

    /**
     * 指针移动：按会话模式平移/缩放/旋转/更新框选预览（只渲染不提交）。
     *
     * @param event - 画板坐标事件。
     */
    onPointerMove(event: VectorPointerEvent): void {
        const context = this._context;
        if (context === null || this._mode === 'idle') {
            return;
        }
        if (this._mode === 'marquee') {
            this._drawMarquee(normalizeBox(this._marqueeFrom, event.point));
            return;
        }
        const snapshot = this._snapshot;
        if (snapshot === null) {
            return;
        }
        if (this._mode === 'move') {
            let delta: Vec2 = [
                event.point[0] - this._downPoint[0],
                event.point[1] - this._downPoint[1]
            ];
            if (event.shift) {
                delta = snapDragDelta(delta, SNAP_STEP_DEGREES);
            }
            if (delta[0] !== 0 || delta[1] !== 0) {
                this._changed = true;
                this._applyOpToSnapshot(translateMatrix(delta[0], delta[1]));
            }
            return;
        }
        if (this._mode === 'scale') {
            const keepRatio = !event.shift;
            const result = event.alt
                ? handleDragMatrixCentered(snapshot.box, this._handleIndex, event.point, keepRatio)
                : handleDragMatrix(snapshot.box, this._handleIndex, event.point, keepRatio);
            if (result.sx !== 1 || result.sy !== 1) {
                this._changed = true;
                this._applyOpToSnapshot(result.matrix);
            }
            return;
        }
        if (this._mode === 'rotate') {
            const center = bboxCenter(snapshot.box);
            const angleDeg =
                (Math.atan2(event.point[1] - center[1], event.point[0] - center[0]) * 180) /
                Math.PI;
            const net = event.shift
                ? snapDegrees(angleDeg - ROTATE_HANDLE_REST_ANGLE, SNAP_STEP_DEGREES)
                : angleDeg - ROTATE_HANDLE_REST_ANGLE;
            if (net !== 0) {
                this._changed = true;
                this._applyOpToSnapshot(rotateAboutPoint(net, center[0], center[1]));
            }
        }
    }

    /**
     * 指针抬起：内容改动提交一次撤销；框选落定选中集（选中变化不入撤销栈）。
     *
     * @param event - 画板坐标事件。
     */
    onPointerUp(event: VectorPointerEvent): void {
        const context = this._context;
        if (context === null || this._mode === 'idle') {
            return;
        }
        if (this._mode === 'marquee') {
            this._finishMarquee(event.point);
            return;
        }
        if (this._changed) {
            context.commitChange();
        }
        this._mode = 'idle';
        this._snapshot = null;
        this._changed = false;
        this._drawHandles();
        context.requestRender();
    }

    /**
     * 键盘：方向键微移（Shift ×10，合并撤销）；Ctrl/Cmd+A 全选。 Esc/Delete/Ctrl+Z 由 PaintEditor 处理，这里不重复。
     *
     * @param event - 键盘事件快照。
     */
    onKeyDown(event: VectorKeyEvent): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const delta = nudgeDeltaFromKey(event.key, event.shift);
        if (delta !== null) {
            if (context.selection.isEmpty) {
                return;
            }
            for (const id of context.selection.ids()) {
                const item = context.document.getItem(id);
                if (item === null) {
                    continue;
                }
                // 微移基于当前 transform 逐次叠加（连续按键累计位移）。
                item.setAttribute(
                    'transform',
                    transformWithOp(
                        item.getAttribute('transform'),
                        translateMatrix(delta[0], delta[1])
                    )
                );
            }
            context.commitChange(NUDGE_MERGE_KEY);
            context.requestRender();
            this._drawHandles();
            return;
        }
        if (event.ctrl && (event.key === 'a' || event.key === 'A')) {
            // 全选只发给激活工具，天然不与其它工具/页面的快捷键撞车。
            context.selection.replace(context.document.itemIds());
            context.requestRender();
        }
    }

    /**
     * 开始拖拽会话：记录模式、手柄序号与按下时快照。
     *
     * @param mode - 会话模式。
     * @param handleIndex - 手柄序号（move/rotate 会话传 -1）。
     * @param point - 按下点。
     */
    private _beginDrag(mode: SelectDragMode, handleIndex: number, point: Vec2): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const bases = new Map<string, AffineMatrix>();
        for (const id of context.selection.ids()) {
            const item = context.document.getItem(id);
            if (item === null) {
                continue;
            }
            bases.set(id, parseTransformMatrix(item.getAttribute('transform')));
        }
        const box = selectionBBox(context.document, context.selection);
        if (box === null || bases.size === 0) {
            // 选中项全部失效（如 undo 后残留选中）：不进入会话。
            this._drawHandles();
            return;
        }
        this._mode = mode;
        this._handleIndex = handleIndex;
        this._downPoint = point;
        this._snapshot = {ids: [...bases.keys()], box, bases};
        this._changed = false;
        // 缩放/旋转过程隐藏手柄（对拍官方 removeBoundsHandles 的视觉语义），松手重画。
        this._removeHandles();
    }

    /**
     * 把全局操作矩阵按按下时快照叠加到参与图元（op ∘ base，逐帧覆写不漂移）。
     *
     * @param op - 全局空间操作矩阵。
     */
    private _applyOpToSnapshot(op: AffineMatrix): void {
        const context = this._context;
        const snapshot = this._snapshot;
        if (context === null || snapshot === null) {
            return;
        }
        for (const id of snapshot.ids) {
            const item = context.document.getItem(id);
            const base = snapshot.bases.get(id);
            if (item === null || base === undefined) {
                continue;
            }
            item.setAttribute('transform', matrixToTransformString(multiplyMatrix(op, base)));
        }
        this._drawHandles();
        context.requestRender();
    }

    /**
     * 框选落定：与框相交的图元入选中集（组内态框选该组的子元素， 对拍 master 组内下钻；加选模式并入按下时选中集）。
     *
     * @param to - 抬起点。
     */
    private _finishMarquee(to: Vec2): void {
        const context = this._context;
        this._mode = 'idle';
        this._removeMarquee();
        if (context === null) {
            return;
        }
        const box = normalizeBox(this._marqueeFrom, to);
        const wideEnough = box.maxX - box.minX >= SELECT_MARQUEE_MIN_SIZE;
        const tallEnough = box.maxY - box.minY >= SELECT_MARQUEE_MIN_SIZE;
        if (wideEnough || tallEnough) {
            const group =
                this._insideGroupId === null ? null : context.document.getItem(this._insideGroupId);
            const hitIds =
                group !== null
                    ? childrenIntersectingBox(group, context.document.content, box)
                    : itemsIntersectingBox(context.document, box);
            const merged = this._marqueeAdditive
                ? [...new Set([...this._marqueeBaseIds, ...hitIds])]
                : hitIds;
            context.selection.replace(merged);
        }
        context.requestRender();
        this._drawHandles();
    }

    /**
     * 重绘手柄与旋转柄（清空后按当前选中框重建；无选中或会话中不画）。
     */
    private _drawHandles(): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        this._removeHandles();
        if (this._mode !== 'idle' || context.selection.isEmpty) {
            return;
        }
        const box = selectionBBox(context.document, context.selection);
        if (box === null) {
            return;
        }
        const layer = this._handlesLayer();
        if (layer === null) {
            return;
        }
        const color = readTokenColor(HANDLE_COLOR_TOKEN);
        const shadow = readTokenColor(HANDLE_SHADOW_TOKEN);
        const handles = selectionHandlePoints(box);
        for (let index = 0; index < handles.length; index += 1) {
            layer.appendChild(
                this._makeHandleGroup(`scale-${index}`, handles[index] as Vec2, color, shadow)
            );
        }
        // 旋转柄：1 单位宽连线 + 顶部圆形箭头图标（master ARROW_PATH 原样提取， 位置按 master translate(-10.5, -5) 的 y 向下等效放置）。
        const topCenter = handles[1] as Vec2;
        const rotatePoint = rotationHandlePoint(box);
        const group = document.createElementNS(SVG_NAMESPACE, 'g');
        group.setAttribute('data-tesslo-helper', HANDLE_HELPER_FLAG);
        group.setAttribute(HANDLE_KIND_ATTRIBUTE, 'rotate');
        const stem = document.createElementNS(SVG_NAMESPACE, 'line');
        stem.setAttribute('x1', String(topCenter[0]));
        stem.setAttribute('y1', String(topCenter[1]));
        stem.setAttribute('x2', String(rotatePoint[0]));
        stem.setAttribute('y2', String(rotatePoint[1] - ROTATE_ICON_GAP));
        stem.setAttribute('stroke', color);
        stem.setAttribute('stroke-width', String(ROTATE_STEM_WIDTH));
        stem.setAttribute('vector-effect', 'non-scaling-stroke');
        group.appendChild(stem);
        const arrow = document.createElementNS(SVG_NAMESPACE, 'path');
        arrow.setAttribute('d', ROTATE_ICON_PATH);
        arrow.setAttribute(
            'transform',
            `translate(${rotatePoint[0] + ROTATE_ICON_TRANSLATE_X} ${rotatePoint[1] + ROTATE_ICON_TRANSLATE_Y})`
        );
        arrow.setAttribute('fill', color);
        group.appendChild(arrow);
        layer.appendChild(group);
    }

    /**
     * 生成单个缩放手柄分组（阴影圈 + 主圈）。
     *
     * @param kind - 手柄种类标记。
     * @param point - 手柄中心。
     * @param color - 主色。
     * @param shadow - 阴影色。
     * @returns 手柄分组元素。
     */
    private _makeHandleGroup(
        kind: string,
        point: Vec2,
        color: string,
        shadow: string
    ): SVGGElement {
        const group = document.createElementNS(SVG_NAMESPACE, 'g');
        group.setAttribute('data-tesslo-helper', HANDLE_HELPER_FLAG);
        group.setAttribute(HANDLE_KIND_ATTRIBUTE, kind);
        group.appendChild(this._makeCircle(point, SELECT_HANDLE_SHADOW_RADIUS, shadow));
        group.appendChild(this._makeCircle(point, SELECT_HANDLE_RADIUS, color));
        return group;
    }

    /**
     * 生成圆元素。
     *
     * @param point - 圆心。
     * @param radius - 半径。
     * @param fill - 填充色。
     * @returns 圆元素。
     */
    private _makeCircle(point: Vec2, radius: number, fill: string): SVGCircleElement {
        const circle = document.createElementNS(SVG_NAMESPACE, 'circle');
        circle.setAttribute('cx', String(point[0]));
        circle.setAttribute('cy', String(point[1]));
        circle.setAttribute('r', String(radius));
        circle.setAttribute('fill', fill);
        return circle;
    }

    /**
     * 更新框选预览虚线框。
     *
     * @param box - 当前框选包围盒。
     */
    private _drawMarquee(box: BBox): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        let preview = context.helperLayer.querySelector(
            `[data-tesslo-helper="${MARQUEE_HELPER_FLAG}"]`
        );
        if (preview === null) {
            preview = document.createElementNS(SVG_NAMESPACE, 'rect');
            preview.setAttribute('data-tesslo-helper', MARQUEE_HELPER_FLAG);
            preview.setAttribute('fill', 'none');
            preview.setAttribute('stroke', readTokenColor(HANDLE_COLOR_TOKEN));
            preview.setAttribute('stroke-dasharray', '4 3');
            preview.setAttribute('stroke-width', '1');
            preview.setAttribute('vector-effect', 'non-scaling-stroke');
            context.helperLayer.appendChild(preview);
        }
        preview.setAttribute('x', String(box.minX));
        preview.setAttribute('y', String(box.minY));
        preview.setAttribute('width', String(box.maxX - box.minX));
        preview.setAttribute('height', String(box.maxY - box.minY));
    }

    /**
     * 移除框选预览。
     */
    private _removeMarquee(): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        for (const node of [
            ...context.helperLayer.querySelectorAll(`[data-tesslo-helper="${MARQUEE_HELPER_FLAG}"]`)
        ]) {
            node.remove();
        }
    }

    /**
     * 取 VectorCanvas 预留的 handles 层。
     *
     * @returns 手柄层分组；画布未挂载为 null。
     */
    private _handlesLayer(): SVGGElement | null {
        const context = this._context;
        if (context === null) {
            return null;
        }
        return context.helperLayer.querySelector('[data-tesslo-helper="handles"]');
    }

    /**
     * 清空本工具画的手柄（保留 handles 层本身）。
     */
    private _removeHandles(): void {
        const layer = this._handlesLayer();
        if (layer === null) {
            return;
        }
        for (const node of [
            ...layer.querySelectorAll(`[data-tesslo-helper="${HANDLE_HELPER_FLAG}"]`)
        ]) {
            node.remove();
        }
    }

    /**
     * 清空本工具全部覆盖物（手柄 + 框选预览；停用会话时调用）。
     */
    private _removeOverlays(): void {
        this._removeHandles();
        this._removeMarquee();
    }
}

/**
 * 选择工具实例（注册表用）。
 */
export const selectTool: VectorTool = new SelectTool();

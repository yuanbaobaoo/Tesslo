// 变形工具：矢量路径的控制点编辑（PM-K13，对拍 master reshape-tool / point-tool / handle-tool）。
//
// 四个子手势（master ReshapeModes，keyMirror 四值）：
// - FILL：点图元拖整件（MoveTool）；
// - POINT：拖锚点、Shift 多选、框选、方向键微移、双击删点（PointTool）；
// - HANDLE：拖贝塞尔柄改曲线，默认联动对侧柄、Alt 分裂（HandleTool）；
// - SELECTION_BOX：空白拖框选控制点（SelectionBoxTool）。
//
// 曲线 ↔ 折线的 master 手势：点击路径段在该处加平滑锚点（divideAt + smooth，
// 直段折算为共线柄的 C 对），拖新点即弯成曲线；双击锚点删除该点（master 双击
// 不是平滑/角点切换，而是删除——removePoint 并按 HANDLE_RATIO 调整邻柄长度）。
// polygon/polyline 用点列模型（段上线性加点、删点、拖点）；text/image/g 无控制点。
//
// 命中优先级（master getHitResult）：锚点 → 柄 → 已选图元的段 → 图元本体。
// 控制点命中按几何距离判定；柄只在锚点被选中且非全选时可见（master：segment
// selected 才显示 handle、fullySelected 隐藏全部 handle）。
//
// DOM 无关的纯函数（切分/删点/最近点/点列解析）在本文件导出，node:test 直跑。

import {readTokenColor} from '../../../../styles/token-color.ts';
import {
    applyPoint,
    invertMatrix,
    multiplyMatrix,
    parseTransformMatrix,
    translateMatrix,
    matrixToTransformString,
    type AffineMatrix,
    type Vec2
} from '../geometry.ts';
import {
    DOUBLE_CLICK_MILLIS,
    HANDLE_RATIO,
    itemGlobalMatrix,
    normalizeBox,
    boxContainsPoint,
    NUDGE_STEP,
    NUDGE_STEP_LARGE,
    parsePathCommands,
    serializePathCommands,
    snapDragDelta,
    topmostItemAtPoint,
    type PathCommand
} from '../selection-ops.ts';
import type {VectorKeyEvent, VectorPointerEvent, VectorTool, VectorToolContext} from './types.ts';

/**
 * 控制点命中容差（屏幕像素；master TOLERANCE = HANDLE_RADIUS 5.25 + HANDLE_PADDING 1）。
 */
export const RESHAPE_POINT_TOLERANCE_PX = 6.25;

/**
 * 锚点可见半径（画板单位，zoom=1 口径；实心圆，对拍 paper handleSize 直径 8 的一半）。
 */
export const RESHAPE_ANCHOR_RADIUS = 4;

/**
 * 未选中锚点可见半径（画板单位；选中锚点更大更醒目，paper 选中 segment 加粗口径）。
 */
export const RESHAPE_ANCHOR_UNSELECTED_RADIUS = 2.5;

/**
 * 贝塞尔控制柄可见半径（画板单位；描边空心圆，与实心锚点区分）。
 */
export const RESHAPE_CONTROL_RADIUS = 3.5;

/**
 * 曲线最近点粗采样步数（最近点命中用；粗采样后局部细化）。
 */
export const RESHAPE_CURVE_SAMPLES = 16;

/**
 * 曲线最近点细化步数（在粗采样最优 t 的邻域内再细分）。
 */
export const RESHAPE_CURVE_REFINE = 8;

/**
 * 段上加点 t 参数的退化保护：太贴近既有锚点视为点锚点而非加点。
 */
export const RESHAPE_MIN_SPLIT_T = 0.02;

/**
 * 段上加点命中的最大距离（画板单位；段命中比控制点命中略收紧）。
 */
export const RESHAPE_SEGMENT_HIT_TOLERANCE = 7;

/**
 * 删点后近似曲线长度的采样段数（贝塞尔折线近似）。
 */
export const RESHAPE_LENGTH_SAMPLES = 8;

/**
 * 控制点主色令牌（与选择手柄同色，官方 guide 紫）。
 */
const POINT_COLOR_TOKEN = '--t-looks-secondary';

/**
 * 控制柄底色令牌（描边圆的填充，用白底衬出轮廓）。
 */
const POINT_FILL_TOKEN = '--t-ui-white';

/**
 * 控制点阴影令牌（黑色低透明，同选择手柄）。
 */
const POINT_SHADOW_TOKEN = '--t-ui-black-transparent-10';

/**
 * 辅助层覆盖物标记值：单个控制点。
 */
const POINT_HELPER_FLAG = 'reshape-point';

/**
 * 辅助层覆盖物标记值：框选预览矩形。
 */
const MARQUEE_HELPER_FLAG = 'reshape-marquee';

/**
 * SVG 命名空间（与 document.ts 一致；独立声明避免循环依赖）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 方向键微移的撤销合并键（连续按键合并为一步撤销；与 select-tool 的 NUDGE_MERGE_KEY 区分）。
 */
export const RESHAPE_NUDGE_MERGE_KEY = 'reshape-nudge';

/**
 * 变形工具的子模式（对拍 master reshape-tool.js 的 ReshapeModes keyMirror 四值）。 决定图元本体命中的默认手势；锚点/柄/段命中始终按命中细化。
 */
export const RESHAPE_MODES = {
    /**
     * 点图元拖整件（master MoveTool；默认）。
     */
    FILL: 'fill',
    /**
     * 点图元选中并全选其控制点（master 双击 fullySelect 的常驻化）。
     */
    POINT: 'point',
    /**
     * 同 POINT（柄只在锚点选中后可见，拖柄由命中细化）。
     */
    HANDLE: 'handle',
    /**
     * 点图元/空白都进入框选控制点（不拖整件）。
     */
    SELECTION_BOX: 'selection-box'
} as const;

/**
 * 子模式类型（RESHAPE_MODES 的值）。
 */
export type ReshapeMode = (typeof RESHAPE_MODES)[keyof typeof RESHAPE_MODES];

/**
 * 控制点种类。
 */
type ReshapePointKind =
    /**
     * 锚点（几何端点）。
     */
    | 'anchor'
    /**
     * 贝塞尔控制柄。
     */
    | 'handle';

/**
 * 控制点条目（图元局部坐标；画板坐标由工具经全局矩阵换算）。
 */
interface ReshapePoint {
    /**
     * 种类（锚点/柄，绘制样式与命中优先级不同）。
     */
    kind: ReshapePointKind;
    /**
     * 图元局部坐标。
     */
    local: Vec2;
    /**
     * Path 命令序号（poly 为点列序号；简单形状为 -1）。
     */
    cmd: number;
    /**
     * Path 槽位序号（poly 与简单形状为 -1）。
     */
    slot: number;
}

/**
 * 变形形状描述（按下/绘制时解析的工作副本，拖拽中更新并回写）。
 */
type ReshapeShape =
    /**
     * 矩形（x/y/width/height 四角点）。
     */
    | {kind: 'rect'; x: number; y: number; width: number; height: number}
    /**
     * 圆/椭圆（圆心 + 半径）。
     */
    | {kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number; circle: boolean}
    /**
     * 线段（两端点）。
     */
    | {kind: 'line'; x1: number; y1: number; x2: number; y2: number}
    /**
     * 路径（规范化命令序列）。
     */
    | {kind: 'path'; commands: PathCommand[]}
    /**
     * Polygon/polyline（点列；closed 决定是否自动闭合）。
     */
    | {kind: 'poly'; points: Vec2[]; closed: boolean}
    /**
     * 暂无控制点模型的形状（可选中不可拖点）。
     */
    | {kind: 'opaque'};

/**
 * 点拖拽会话：多选锚点整体平移（path/poly）或单控制点改几何（rect/ellipse/line）。
 */
interface PointDragSession {
    /**
     * 会话种类（点拖拽）。
     */
    kind: 'points';
    /**
     * 目标图元 id。
     */
    itemId: string;
    /**
     * 按下时的全局矩阵（画板 → 局部换算基准，含祖先链）。
     */
    matrix: AffineMatrix;
    /**
     * 形状工作副本（path/poly 会话直接改它；简单形状为 null）。
     */
    shape: ReshapeShape | null;
    /**
     * 被拖控制点索引（简单形状用；path/poly 用 dragged 槽位）。
     */
    pointIndex: number;
    /**
     * Path 锚点联动槽位列表（含自身槽；拖柄时不走本会话）。
     */
    linkedSlots: Array<{cmd: number; slot: number; start: Vec2}>;
    /**
     * 被拖点起始局部坐标（增量基准）。
     */
    startLocal: Vec2;
    /**
     * 是否发生位移（松手决定是否提交）。
     */
    moved: boolean;
}

/**
 * 柄拖拽会话：拖贝塞尔柄改曲线（默认镜像对侧柄，Alt 分裂）。
 */
interface HandleDragSession {
    /**
     * 会话种类（柄拖拽）。
     */
    kind: 'handle';
    /**
     * 目标图元 id。
     */
    itemId: string;
    /**
     * 按下时的全局矩阵。
     */
    matrix: AffineMatrix;
    /**
     * 命令工作副本。
     */
    commands: PathCommand[];
    /**
     * 被拖柄槽位。
     */
    targetCmd: number;
    /**
     * 被拖柄槽位号。
     */
    targetSlot: number;
    /**
     * 联动对侧槽位（不可联动时与 target 相同）。
     */
    mirrorCmd: number;
    /**
     * 联动对侧槽位号。
     */
    mirrorSlot: number;
    /**
     * 是否联动（master：Alt 或两柄不共线时不联动）。
     */
    mirror: boolean;
    /**
     * 对侧柄起始长度（联动保长）。
     */
    mirrorLength: number;
    /**
     * 被拖柄起始局部坐标（拖拽基准）。
     */
    startLocal: Vec2;
    /**
     * 是否发生位移。
     */
    moved: boolean;
}

/**
 * 拖整件会话（FILL）：平移全部选中图元。
 */
interface FillDragSession {
    /**
     * 会话种类（拖整件）。
     */
    kind: 'fill';
    /**
     * 参与图元 id。
     */
    ids: string[];
    /**
     * 按下时各图元 transform 矩阵（op ∘ base 逐帧覆写）。
     */
    bases: Map<string, AffineMatrix>;
    /**
     * 按下点（增量基准）。
     */
    downPoint: Vec2;
    /**
     * 是否发生位移。
     */
    moved: boolean;
}

/**
 * 框选会话（SELECTION_BOX）：框住的控制点入选。
 */
interface MarqueeSession {
    /**
     * 会话种类（框选）。
     */
    kind: 'marquee';
    /**
     * 框选起点。
     */
    from: Vec2;
    /**
     * 是否加选（Shift 保留按下时的控制点选中集）。
     */
    additive: boolean;
    /**
     * 加选基准（按下时的控制点键）。
     */
    baseKeys: string[];
}

/**
 * 全部手势会话的联合。
 */
type ReshapeSession = PointDragSession | HandleDragSession | FillDragSession | MarqueeSession;

/**
 * 数字属性读取（缺失/非法回退 0）。
 *
 * @param element - SVG 元素。
 * @param name - 属性名。
 * @returns 数值。
 */
function numericAttr(element: Element, name: string): number {
    const value = Number(element.getAttribute(name));
    return Number.isFinite(value) ? value : 0;
}

/**
 * 控制点多选键（图元 id + 命令/槽位定位一个锚点）。
 *
 * @param itemId - 图元 id。
 * @param cmd - 命令（poly 点列）序号。
 * @param slot - 槽位（poly 传 -1）。
 * @returns 选择键。
 */
export function pointKey(itemId: string, cmd: number, slot: number): string {
    return `${itemId}:${cmd}:${slot}`;
}

/**
 * 解析控制点多选键（框选合并/微移时还原坐标）。
 *
 * @param key - 选择键。
 * @returns 图元 id、命令序号与槽位；格式非法返回 null。
 */
export function parsePointKey(key: string): {itemId: string; cmd: number; slot: number} | null {
    const parts = key.split(':');
    if (parts.length !== 3) {
        return null;
    }
    const cmd = Number(parts[1]);
    const slot = Number(parts[2]);
    if (!Number.isFinite(cmd) || !Number.isFinite(slot)) {
        return null;
    }
    return {itemId: parts[0] as string, cmd, slot};
}

/**
 * 三次贝塞尔上取 t 处的点（de Casteljau）。
 *
 * @param start - 起点。
 * @param c1 - 控制点 1。
 * @param c2 - 控制点 2。
 * @param end - 终点。
 * @param t - 参数（0..1）。
 * @returns 曲线点。
 */
function cubicAt(start: Vec2, c1: Vec2, c2: Vec2, end: Vec2, t: number): Vec2 {
    const u = 1 - t;
    const w0 = u * u * u;
    const w1 = 3 * u * u * t;
    const w2 = 3 * u * t * t;
    const w3 = t * t * t;
    return [
        w0 * start[0] + w1 * c1[0] + w2 * c2[0] + w3 * end[0],
        w0 * start[1] + w1 * c1[1] + w2 * c2[1] + w3 * end[1]
    ];
}

/**
 * 二次贝塞尔上取 t 处的点。
 *
 * @param start - 起点。
 * @param control - 控制点。
 * @param end - 终点。
 * @param t - 参数（0..1）。
 * @returns 曲线点。
 */
function quadAt(start: Vec2, control: Vec2, end: Vec2, t: number): Vec2 {
    const u = 1 - t;
    return [
        u * u * start[0] + 2 * u * t * control[0] + t * t * end[0],
        u * u * start[1] + 2 * u * t * control[1] + t * t * end[1]
    ];
}

/**
 * 折线段上最近点（解析投影，t 截到 0..1）。
 *
 * @param from - 段起点。
 * @param to - 段终点。
 * @param target - 查询点。
 * @returns T 参数与最近点。
 */
function nearestOnLine(from: Vec2, to: Vec2, target: Vec2): {t: number; point: Vec2} {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const lenSq = dx * dx + dy * dy;
    const t =
        lenSq === 0
            ? 0
            : Math.max(
                  0,
                  Math.min(1, ((target[0] - from[0]) * dx + (target[1] - from[1]) * dy) / lenSq)
              );
    return {t, point: [from[0] + dx * t, from[1] + dy * t]};
}

/**
 * 三次贝塞尔最近点（粗采样 + 邻域细化）。
 *
 * @param start - 起点。
 * @param c1 - 控制点 1。
 * @param c2 - 控制点 2。
 * @param end - 终点。
 * @param target - 查询点。
 * @returns T 参数与最近点。
 */
function nearestOnCubic(
    start: Vec2,
    c1: Vec2,
    c2: Vec2,
    end: Vec2,
    target: Vec2
): {t: number; point: Vec2} {
    let bestT = 0;
    let bestDist = Infinity;
    let bestPoint: Vec2 = [start[0], start[1]];
    for (let step = 0; step <= RESHAPE_CURVE_SAMPLES; step += 1) {
        const t = step / RESHAPE_CURVE_SAMPLES;
        const point = cubicAt(start, c1, c2, end, t);
        const dist = Math.hypot(point[0] - target[0], point[1] - target[1]);
        if (dist < bestDist) {
            bestDist = dist;
            bestT = t;
            bestPoint = point;
        }
    }
    // 邻域细化：在最优 t 两侧各一个采样区间内再细分。
    const span = 1 / RESHAPE_CURVE_SAMPLES;
    const from = Math.max(0, bestT - span);
    const to = Math.min(1, bestT + span);
    for (let step = 0; step <= RESHAPE_CURVE_REFINE; step += 1) {
        const t = from + ((to - from) * step) / RESHAPE_CURVE_REFINE;
        const point = cubicAt(start, c1, c2, end, t);
        const dist = Math.hypot(point[0] - target[0], point[1] - target[1]);
        if (dist < bestDist) {
            bestDist = dist;
            bestT = t;
            bestPoint = point;
        }
    }
    return {t: bestT, point: bestPoint};
}

/**
 * 二次贝塞尔最近点（粗采样 + 邻域细化）。
 *
 * @param start - 起点。
 * @param control - 控制点。
 * @param end - 终点。
 * @param target - 查询点。
 * @returns T 参数与最近点。
 */
function nearestOnQuad(
    start: Vec2,
    control: Vec2,
    end: Vec2,
    target: Vec2
): {t: number; point: Vec2} {
    let bestT = 0;
    let bestDist = Infinity;
    let bestPoint: Vec2 = [start[0], start[1]];
    for (let step = 0; step <= RESHAPE_CURVE_SAMPLES; step += 1) {
        const t = step / RESHAPE_CURVE_SAMPLES;
        const point = quadAt(start, control, end, t);
        const dist = Math.hypot(point[0] - target[0], point[1] - target[1]);
        if (dist < bestDist) {
            bestDist = dist;
            bestT = t;
            bestPoint = point;
        }
    }
    const span = 1 / RESHAPE_CURVE_SAMPLES;
    const from = Math.max(0, bestT - span);
    const to = Math.min(1, bestT + span);
    for (let step = 0; step <= RESHAPE_CURVE_REFINE; step += 1) {
        const t = from + ((to - from) * step) / RESHAPE_CURVE_REFINE;
        const point = quadAt(start, control, end, t);
        const dist = Math.hypot(point[0] - target[0], point[1] - target[1]);
        if (dist < bestDist) {
            bestDist = dist;
            bestT = t;
            bestPoint = point;
        }
    }
    return {t: bestT, point: bestPoint};
}

/**
 * 段起点定位：命令 i 的段从「上一锚点」连到本命令终点（M 无段；Z 后接续从子路径起点出发）。
 *
 * @param commands - 命令序列。
 * @param index - 命令序号。
 * @returns 段起点坐标；无段（M 或越界）返回 null。
 */
function segmentStart(commands: readonly PathCommand[], index: number): Vec2 | null {
    if (index <= 0 || index >= commands.length) {
        return null;
    }
    for (let cursor = index - 1; cursor >= 0; cursor -= 1) {
        const command = commands[cursor];
        if (command === undefined || command.kind === 'Z') {
            continue;
        }
        const last = command.points[command.points.length - 1];
        return last ? ([...last] as Vec2) : null;
    }
    return null;
}

/**
 * Path 上距离目标最近的段（纯函数；A 段不可切分跳过，M 无段跳过）。
 *
 * @param commands - 命令序列。
 * @param target - 画板/局部查询点（与命令同坐标系）。
 * @returns 段信息（命令序号、t、最近点、距离）；无可评分段为 null。
 */
export function nearestPathSegment(
    commands: readonly PathCommand[],
    target: Vec2
): {cmd: number; t: number; point: Vec2; distance: number} | null {
    let best: {cmd: number; t: number; point: Vec2; distance: number} | null = null;
    for (let index = 0; index < commands.length; index += 1) {
        const command = commands[index];
        if (command === undefined || command.kind === 'Z' || command.kind === 'A') {
            continue;
        }
        const start = segmentStart(commands, index);
        if (start === null) {
            continue;
        }
        let found: {t: number; point: Vec2};
        if (command.kind === 'C') {
            found = nearestOnCubic(
                start,
                command.points[0] as Vec2,
                command.points[1] as Vec2,
                command.points[2] as Vec2,
                target
            );
        } else if (command.kind === 'Q') {
            found = nearestOnQuad(
                start,
                command.points[0] as Vec2,
                command.points[1] as Vec2,
                target
            );
        } else {
            found = nearestOnLine(start, command.points[0] as Vec2, target);
        }
        const distance = Math.hypot(found.point[0] - target[0], found.point[1] - target[1]);
        if (best === null || distance < best.distance) {
            best = {cmd: index, t: found.t, point: found.point, distance};
        }
    }
    return best;
}

/**
 * 二次贝塞尔控制点提升为三次等效控制点对。
 *
 * @param start - 起点。
 * @param control - 二次控制点。
 * @param end - 终点。
 * @returns 三次控制点 [c1, c2]。
 */
function quadControlToCubic(start: Vec2, control: Vec2, end: Vec2): [Vec2, Vec2] {
    return [
        [
            start[0] + ((control[0] - start[0]) * 2) / 3,
            start[1] + ((control[1] - start[1]) * 2) / 3
        ],
        [end[0] + ((control[0] - end[0]) * 2) / 3, end[1] + ((control[1] - end[1]) * 2) / 3]
    ];
}

/**
 * 三次贝塞尔折线近似长度（删点后邻柄长度调整用）。
 *
 * @param start - 起点。
 * @param c1 - 控制点 1。
 * @param c2 - 控制点 2。
 * @param end - 终点。
 * @returns 近似长度。
 */
export function cubicLengthApprox(start: Vec2, c1: Vec2, c2: Vec2, end: Vec2): number {
    let length = 0;
    let previous = start;
    for (let step = 1; step <= RESHAPE_LENGTH_SAMPLES; step += 1) {
        const point = cubicAt(start, c1, c2, end, step / RESHAPE_LENGTH_SAMPLES);
        length += Math.hypot(point[0] - previous[0], point[1] - previous[1]);
        previous = point;
    }
    return length;
}

/**
 * 把柄向量截到目标长度（方向保留；零向量返回原点）。
 *
 * @param anchor - 柄所属锚点。
 * @param handle - 柄坐标。
 * @param length - 目标长度。
 * @returns 新柄坐标。
 */
function clampHandleLength(anchor: Vec2, handle: Vec2, length: number): Vec2 {
    const dx = handle[0] - anchor[0];
    const dy = handle[1] - anchor[1];
    const current = Math.hypot(dx, dy);
    if (current === 0) {
        return [anchor[0], anchor[1]];
    }
    return [anchor[0] + (dx * length) / current, anchor[1] + (dy * length) / current];
}

/**
 * 在路径段上加点（纯函数；对拍 master PointTool.addPoint 的 divideAt + smooth）。 C 段 de Casteljau 切分（新锚点天然平滑）；Q
 * 段切分为两段 Q；L 段折算为共线柄的 两段 C（master 对直线 divideAt 出零柄后 smooth() 的 SVG 等价）。A 段不可切分。
 *
 * @param commands - 原命令序列（不修改）。
 * @param target - 查询点（与命令同坐标系）。
 * @param tolerance - 段命中容差。
 * @returns 新命令数组与新锚点的命令序号/槽位；未命中返回 null。
 */
export function splitPathAtPoint(
    commands: readonly PathCommand[],
    target: Vec2,
    tolerance: number
): {commands: PathCommand[]; cmd: number; slot: number} | null {
    const segment = nearestPathSegment(commands, target);
    if (segment === null || segment.distance > tolerance) {
        return null;
    }
    if (segment.t < RESHAPE_MIN_SPLIT_T || segment.t > 1 - RESHAPE_MIN_SPLIT_T) {
        // 贴近既有锚点：交给锚点命中，不做退化切分。
        return null;
    }
    const index = segment.cmd;
    const command = commands[index] as PathCommand;
    const start = segmentStart(commands, index) as Vec2;
    const next = [...commands];
    if (command.kind === 'C') {
        // de Casteljau 切分：p0..p3 逐级线性插值，两段新 C 在中点处出/入柄共线（平滑衔接）。
        const p1 = command.points[0] as Vec2;
        const p2 = command.points[1] as Vec2;
        const p3 = command.points[2] as Vec2;
        const t = segment.t;
        const q0: Vec2 = [start[0] + (p1[0] - start[0]) * t, start[1] + (p1[1] - start[1]) * t];
        const q1: Vec2 = [p1[0] + (p2[0] - p1[0]) * t, p1[1] + (p2[1] - p1[1]) * t];
        const q2: Vec2 = [p2[0] + (p3[0] - p2[0]) * t, p2[1] + (p3[1] - p2[1]) * t];
        const r0: Vec2 = [q0[0] + (q1[0] - q0[0]) * t, q0[1] + (q1[1] - q0[1]) * t];
        const r1: Vec2 = [q1[0] + (q2[0] - q1[0]) * t, q1[1] + (q2[1] - q1[1]) * t];
        const mid: Vec2 = [r0[0] + (r1[0] - r0[0]) * t, r0[1] + (r1[1] - r0[1]) * t];
        next[index] = {kind: 'C', points: [q0, r0, mid]};
        next.splice(index + 1, 0, {kind: 'C', points: [r1, q2, [...p3] as Vec2]});
        return {commands: next, cmd: index, slot: 2};
    }
    if (command.kind === 'Q') {
        // 二次 de Casteljau 切分：控制点与端点逐级取 t 插值。
        const control = command.points[0] as Vec2;
        const end = command.points[1] as Vec2;
        const controlA: Vec2 = [
            start[0] + (control[0] - start[0]) * segment.t,
            start[1] + (control[1] - start[1]) * segment.t
        ];
        const controlB: Vec2 = [
            control[0] + (end[0] - control[0]) * segment.t,
            control[1] + (end[1] - control[1]) * segment.t
        ];
        const mid: Vec2 = [
            controlA[0] + (controlB[0] - controlA[0]) * segment.t,
            controlA[1] + (controlB[1] - controlA[1]) * segment.t
        ];
        next[index] = {kind: 'Q', points: [controlA, mid]};
        next.splice(index + 1, 0, {kind: 'Q', points: [controlB, end]});
        return {commands: next, cmd: index, slot: 1};
    }
    // L 段：折算为「新点带共线柄」的两段 C（master divideAt + smooth 的等价形态，拖新点即弯）。
    const end = command.points[0] as Vec2;
    const mid: Vec2 = [
        start[0] + (end[0] - start[0]) * segment.t,
        start[1] + (end[1] - start[1]) * segment.t
    ];
    const chord = Math.hypot(end[0] - start[0], end[1] - start[1]);
    const handleLength = chord * HANDLE_RATIO;
    const dirX = chord === 0 ? 0 : (end[0] - start[0]) / chord;
    const dirY = chord === 0 ? 0 : (end[1] - start[1]) / chord;
    const outA: Vec2 = [mid[0] - dirX * handleLength, mid[1] - dirY * handleLength];
    const inB: Vec2 = [mid[0] + dirX * handleLength, mid[1] + dirY * handleLength];
    // 两端锚点保持零柄（paper smooth 只给新段加柄，端点仍是角点）。
    next[index] = {kind: 'C', points: [[...start] as Vec2, outA, mid]};
    next.splice(index + 1, 0, {kind: 'C', points: [inB, [...end] as Vec2, [...end] as Vec2]});
    return {commands: next, cmd: index, slot: 2};
}

/**
 * 删除路径锚点（纯函数；对拍 master PointTool.removePoint：前後段合并、 邻柄长度调为曲线长 × HANDLE_RATIO）。 M 锚点删除 =
 * 子路径起点转移到下一锚点；仅剩单锚点时返回 null（不动）。
 *
 * @param commands - 原命令序列（不修改）。
 * @param cmd - 被删锚点所在命令序号。
 * @returns 新命令数组；无法安全删除返回 null。
 */
export function removeAnchorAt(
    commands: readonly PathCommand[],
    cmd: number
): PathCommand[] | null {
    const target = commands[cmd];
    if (target === undefined || target.kind === 'Z') {
        return null;
    }
    const next = [...commands];
    if (target.kind === 'M') {
        // 子路径起点：转移到下一锚点命令（终点即新起点），并删除该命令。
        const nextIndex = cmd + 1;
        const following = next[nextIndex];
        if (following === undefined || following.kind === 'Z') {
            // 后面没有锚点（或只剩 Z）：删 M（连同紧随的 Z）。
            if (following !== undefined && following.kind === 'Z') {
                next.splice(nextIndex, 1);
            }
            next.splice(cmd, 1);
            return next.length > 0 ? next : null;
        }
        const end = following.points[following.points.length - 1] as Vec2;
        next[cmd] = {kind: 'M', points: [[...end] as Vec2]};
        next.splice(nextIndex, 1);
        return next;
    }
    // 非起点锚点：prev 终点直连 next 终点，邻柄按 master 调整长度。
    const prev = cmd > 0 ? commands[cmd - 1] : undefined;
    const after = cmd + 1 < commands.length ? commands[cmd + 1] : undefined;
    if (prev === undefined || prev.kind === 'Z') {
        return null;
    }
    const prevEnd = prev.points[prev.points.length - 1] as Vec2;
    const nextEnd =
        after !== undefined && after.kind !== 'Z'
            ? (after.points[after.points.length - 1] as Vec2)
            : null;
    if (nextEnd === null) {
        // 锚点是路径末点：直接移除本命令（末锚点无后段可合并）。
        next.splice(cmd, 1);
        return next.length > 0 ? next : null;
    }
    // 合并段：出柄 = 被删命令的 slot0（属于 prev 锚点，master 的 beforeSegment.handleOut），
    // 入柄 = 后命令的入柄（属于 next 锚点）。Q 柄提升为三次等效控制点。
    let c1: Vec2 = [...prevEnd] as Vec2;
    if (target.kind === 'C') {
        c1 = [...(target.points[0] as Vec2)];
    } else if (target.kind === 'Q') {
        c1 = quadControlToCubic(prevEnd, target.points[0] as Vec2, prevEnd)[0];
    }
    let c2: Vec2 = [...nextEnd] as Vec2;
    if (after !== undefined && after.kind === 'C') {
        c2 = [...(after.points[1] as Vec2)];
    } else if (after !== undefined && after.kind === 'Q') {
        c2 = quadControlToCubic(nextEnd, after.points[0] as Vec2, nextEnd)[1];
    }
    // master 邻柄长度调整：曲线长 × HANDLE_RATIO（方向保留）。
    const length = cubicLengthApprox(prevEnd, c1, c2, nextEnd) * HANDLE_RATIO;
    c1 = clampHandleLength(prevEnd, c1, length);
    c2 = clampHandleLength(nextEnd, c2, length);
    const zeroC1 = c1[0] === prevEnd[0] && c1[1] === prevEnd[1];
    const zeroC2 = c2[0] === nextEnd[0] && c2[1] === nextEnd[1];
    const merged: PathCommand =
        zeroC1 && zeroC2
            ? {kind: 'L', points: [[...nextEnd] as Vec2]}
            : {kind: 'C', points: [c1, c2, [...nextEnd] as Vec2]};
    // 合并吃掉被删命令与其后的下一段（两段合一）；prev 命令保留（其终点即合并段起点锚点）。
    next.splice(cmd, 2, merged);
    return next.length > 0 ? next : null;
}

/**
 * 解析 polygon/polyline 的 points 属性（"x,y x,y …"）。
 *
 * @param attr - Points 属性值（可空）。
 * @returns 锚点列表；无有效坐标返回空数组。
 */
export function parsePolyPoints(attr: string | null | undefined): Vec2[] {
    if (!attr) {
        return [];
    }
    const points: Vec2[] = [];
    const pairs = attr.trim().split(/[\s,]+/);
    for (let index = 0; index + 1 < pairs.length; index += 2) {
        const x = Number(pairs[index]);
        const y = Number(pairs[index + 1]);
        if (Number.isFinite(x) && Number.isFinite(y)) {
            points.push([x, y]);
        }
    }
    return points;
}

/**
 * 序列化 polygon/polyline 的 points 属性。
 *
 * @param points - 锚点列表。
 * @returns Points 属性值。
 */
export function serializePolyPoints(points: readonly Vec2[]): string {
    return points.map(point => `${roundCoord(point[0])},${roundCoord(point[1])}`).join(' ');
}

/**
 * 坐标数字格式化（属性回写用，4 位小数去尾零）。
 *
 * @param value - 原始数值。
 * @returns 数字字符串。
 */
function roundCoord(value: number): string {
    const fixed = value.toFixed(4).replace(/\.?0+$/, '');
    return fixed === '-0' ? '0' : fixed;
}

/**
 * 在 polygon/polyline 点列段上加锚点（线性插值插入）。
 *
 * @param points - 原点列（不修改）。
 * @param target - 查询点。
 * @param closed - 是否闭合（最后一段连回首点）。
 * @param tolerance - 段命中容差。
 * @returns 新点列与插入位置；未命中返回 null。
 */
export function splitPolyAtPoint(
    points: readonly Vec2[],
    target: Vec2,
    closed: boolean,
    tolerance: number
): {points: Vec2[]; index: number} | null {
    let best: {index: number; distance: number; point: Vec2} | null = null;
    const segmentCount = closed ? points.length : points.length - 1;
    for (let index = 0; index < segmentCount; index += 1) {
        const from = points[index] as Vec2;
        const to = points[(index + 1) % points.length] as Vec2;
        const found = nearestOnLine(from, to, target);
        const distance = Math.hypot(found.point[0] - target[0], found.point[1] - target[1]);
        if (best === null || distance < best.distance) {
            best = {index, distance, point: found.point};
        }
    }
    if (best === null || best.distance > tolerance) {
        return null;
    }
    const next = [...points];
    next.splice(best.index + 1, 0, best.point);
    return {points: next, index: best.index + 1};
}

/**
 * 删除 polygon/polyline 锚点（点列 splice；保留最少锚点数）。
 *
 * @param points - 原点列（不修改）。
 * @param index - 被删点序号。
 * @param closed - 是否闭合。
 * @returns 新点列；低于最少锚点数返回 null。
 */
export function removePolyAnchorAt(
    points: readonly Vec2[],
    index: number,
    closed: boolean
): Vec2[] | null {
    const minimum = closed ? 3 : 2;
    if (points.length <= minimum || index < 0 || index >= points.length) {
        return null;
    }
    const next = [...points];
    next.splice(index, 1);
    return next;
}

/**
 * 从图元元素解析形状工作副本与控制点（图元局部坐标系）。
 *
 * @param item - 图元元素。
 * @returns 形状与控制点列表。
 */
function buildReshapeShape(item: Element): {shape: ReshapeShape; points: ReshapePoint[]} {
    const name = item.localName ?? '';
    if (name === 'rect') {
        const shape: ReshapeShape = {
            kind: 'rect',
            x: numericAttr(item, 'x'),
            y: numericAttr(item, 'y'),
            width: numericAttr(item, 'width'),
            height: numericAttr(item, 'height')
        };
        return {shape, points: rectPoints(shape)};
    }
    if (name === 'ellipse' || name === 'circle') {
        const circle = name === 'circle';
        const shape: ReshapeShape = {
            kind: 'ellipse',
            cx: numericAttr(item, 'cx'),
            cy: numericAttr(item, 'cy'),
            rx: circle ? numericAttr(item, 'r') : numericAttr(item, 'rx'),
            ry: circle ? numericAttr(item, 'r') : numericAttr(item, 'ry'),
            circle
        };
        return {shape, points: ellipsePoints(shape)};
    }
    if (name === 'line') {
        const shape: ReshapeShape = {
            kind: 'line',
            x1: numericAttr(item, 'x1'),
            y1: numericAttr(item, 'y1'),
            x2: numericAttr(item, 'x2'),
            y2: numericAttr(item, 'y2')
        };
        return {
            shape,
            points: [
                {kind: 'anchor', local: [shape.x1, shape.y1], cmd: -1, slot: -1},
                {kind: 'anchor', local: [shape.x2, shape.y2], cmd: -1, slot: -1}
            ]
        };
    }
    if (name === 'path') {
        const commands = parsePathCommands(item.getAttribute('d'));
        return {shape: {kind: 'path', commands}, points: pathPoints(commands)};
    }
    if (name === 'polygon' || name === 'polyline') {
        const points = parsePolyPoints(item.getAttribute('points'));
        const anchors = points.map((local, index) => ({
            kind: 'anchor' as const,
            local,
            cmd: index,
            slot: -1
        }));
        return {
            shape: {kind: 'poly', points, closed: name === 'polygon'},
            points: anchors
        };
    }
    return {shape: {kind: 'opaque'}, points: []};
}

/**
 * Path 命令序列的控制点（锚点 + C/Q 柄）。
 *
 * @param commands - 命令序列。
 * @returns 控制点列表。
 */
export function pathPoints(commands: readonly PathCommand[]): ReshapePoint[] {
    const points: ReshapePoint[] = [];
    for (let index = 0; index < commands.length; index += 1) {
        const command = commands[index] as PathCommand;
        if (command.kind === 'C') {
            points.push({kind: 'handle', local: command.points[0] as Vec2, cmd: index, slot: 0});
            points.push({kind: 'handle', local: command.points[1] as Vec2, cmd: index, slot: 1});
            points.push({kind: 'anchor', local: command.points[2] as Vec2, cmd: index, slot: 2});
        } else if (command.kind === 'Q') {
            points.push({kind: 'handle', local: command.points[0] as Vec2, cmd: index, slot: 0});
            points.push({kind: 'anchor', local: command.points[1] as Vec2, cmd: index, slot: 1});
        } else if (command.kind === 'A') {
            points.push({kind: 'anchor', local: command.points[0] as Vec2, cmd: index, slot: 0});
        } else if (command.points.length === 1) {
            points.push({kind: 'anchor', local: command.points[0] as Vec2, cmd: index, slot: 0});
        }
    }
    return points;
}

/**
 * 矩形四角控制点（顺序：左上、右上、右下、左下；对角固定拖拽）。
 *
 * @param shape - 矩形描述。
 * @returns 控制点列表。
 */
function rectPoints(shape: Extract<ReshapeShape, {kind: 'rect'}>): ReshapePoint[] {
    const corners: Vec2[] = [
        [shape.x, shape.y],
        [shape.x + shape.width, shape.y],
        [shape.x + shape.width, shape.y + shape.height],
        [shape.x, shape.y + shape.height]
    ];
    return corners.map(local => ({kind: 'anchor' as const, local, cmd: -1, slot: -1}));
}

/**
 * 圆/椭圆四半径点（顺序：右、下、左、上；索引 0/2 改 rx、1/3 改 ry，circle 全改 r）。
 *
 * @param shape - 椭圆描述。
 * @returns 控制点列表。
 */
function ellipsePoints(shape: Extract<ReshapeShape, {kind: 'ellipse'}>): ReshapePoint[] {
    const locals: Vec2[] = [
        [shape.cx + shape.rx, shape.cy],
        [shape.cx, shape.cy + shape.ry],
        [shape.cx - shape.rx, shape.cy],
        [shape.cx, shape.cy - shape.ry]
    ];
    return locals.map(local => ({kind: 'anchor' as const, local, cmd: -1, slot: -1}));
}

/**
 * Path 锚点的联动槽位（自身 + 进柄 + 出柄；对拍 paper 拖 segment 连带 handles）。
 *
 * @param commands - 命令序列。
 * @param cmd - 锚点所在命令序号。
 * @param slot - 锚点槽位。
 * @returns 联动槽位列表（含自身）。
 */
export function anchorLinkedSlots(
    commands: readonly PathCommand[],
    cmd: number,
    slot: number
): Array<{cmd: number; slot: number}> {
    const slots: Array<{cmd: number; slot: number}> = [{cmd, slot}];
    const command = commands[cmd];
    if (command === undefined) {
        return slots;
    }
    // 进柄：本命令终点前的控制点。
    if (command.kind === 'C') {
        slots.push({cmd, slot: 1});
    } else if (command.kind === 'Q') {
        slots.push({cmd, slot: 0});
    }
    // 出柄：下一命令的首控制点（C/Q 都以 slot 0 为出柄）。
    const next = commands[cmd + 1];
    if (next !== undefined && (next.kind === 'C' || next.kind === 'Q')) {
        slots.push({cmd: cmd + 1, slot: 0});
    }
    return slots;
}

/**
 * 柄的镜像槽位：被拖柄所属锚点的另一侧柄（无侧柄时返回 null）。
 *
 * @param commands - 命令序列。
 * @param cmd - 被拖柄命令序号。
 * @param slot - 被拖柄槽位。
 * @returns 镜像槽位；无可镜像返回 null。
 */
export function mirrorHandleSlot(
    commands: readonly PathCommand[],
    cmd: number,
    slot: number
): {cmd: number; slot: number} | null {
    const command = commands[cmd];
    if (command === undefined) {
        return null;
    }
    if (slot === 0) {
        // 出柄属于前一锚点：镜像 = 该锚点的入柄。
        const prev = commands[cmd - 1];
        if (prev !== undefined && prev.kind === 'C') {
            return {cmd: cmd - 1, slot: 1};
        }
        if (prev !== undefined && prev.kind === 'Q') {
            return {cmd: cmd - 1, slot: 0};
        }
        return null;
    }
    if (command.kind === 'C' && slot === 1) {
        // 入柄属于本锚点：镜像 = 下一锚点的出柄。
        const next = commands[cmd + 1];
        if (next !== undefined && (next.kind === 'C' || next.kind === 'Q')) {
            return {cmd: cmd + 1, slot: 0};
        }
    }
    return null;
}

/**
 * 两柄是否共线（对拍 paper Segment.isColinear：都存在且叉积近零、方向相反）。
 *
 * @param anchor - 公共锚点。
 * @param handleA - 柄 A。
 * @param handleB - 柄 B。
 * @returns 共线为真。
 */
export function handlesColinear(anchor: Vec2, handleA: Vec2, handleB: Vec2): boolean {
    const ax = handleA[0] - anchor[0];
    const ay = handleA[1] - anchor[1];
    const bx = handleB[0] - anchor[0];
    const by = handleB[1] - anchor[1];
    const lengthA = Math.hypot(ax, ay);
    const lengthB = Math.hypot(bx, by);
    if (lengthA === 0 || lengthB === 0) {
        return false;
    }
    const cross = ax * by - ay * bx;
    return Math.abs(cross) / (lengthA * lengthB) < 1e-6 && ax * bx + ay * by < 0;
}

/**
 * 变形工具（P3b）：控制点编辑全量——锚点/柄拖拽、段上加点、双击删点、 控制点框选与多选、方向键微移、polygon/polyline 点列模型、FILL 拖整件。
 */
export class ReshapeTool implements VectorTool {
    /**
     * 工具 id。
     */
    readonly id = 'reshape' as const;

    /**
     * 官方图标文件名。
     */
    readonly icon = 'vector-reshape.svg';

    /**
     * 中文工具名。
     */
    readonly labelKey = 'paint.tools.reshape';

    /**
     * 画布光标。
     */
    readonly cursor = 'default';

    /**
     * 工具上下文（activate 时注入）。
     */
    private _context: VectorToolContext | null = null;

    /**
     * 当前子模式（图元本体命中的默认手势；RESHAPE_MODES 之一）。
     */
    private _mode: ReshapeMode = RESHAPE_MODES.FILL;

    /**
     * 当前手势会话。
     */
    private _session: ReshapeSession | null = null;

    /**
     * 选中控制点集合（键 = pointKey；仅锚点可选中，对拍 master segment.selected）。
     */
    private _pointSelection: Set<string> = new Set();

    /**
     * 上一次按下时间与锚点键（双击判定，master DOUBLE_CLICK_MILLIS 窗口）。
     */
    private _lastDownAt = -1;

    /**
     * 上一次按下命中的锚点键（同点双击才判双击）。
     */
    private _lastDownKey: string | null = null;

    /**
     * 双击待删锚点（抬起时无位移才删，对拍 master deleteOnMouseUp）。
     */
    private _pendingDelete: {itemId: string; cmd: number} | null = null;

    /**
     * 待结算的锚点移出/反选（master deselectOnMouseUp：抬起无位移才结算，拖动取消）。 invert = 清其它只留它（反选），否则 = Shift 移出该点。
     */
    private _pendingDeselect: {key: string; invert: boolean} | null = null;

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
     * 设置子模式（PaintEditor 头部按钮接口；模式语义见 RESHAPE_MODES）。
     *
     * @param mode - 目标子模式。
     */
    setMode(mode: ReshapeMode): void {
        this._mode = mode;
    }

    /**
     * 读取当前子模式。
     *
     * @returns 当前子模式。
     */
    getMode(): ReshapeMode {
        return this._mode;
    }

    /**
     * 激活：注入上下文、订阅选中集变更并绘制控制点。
     *
     * @param context - 工具上下文。
     */
    activate(context: VectorToolContext): void {
        this._context = context;
        this._unsubscribe = context.selection.onChange(() => {
            this._pruneStaleSelection();
            this._drawPoints();
        });
        this._drawPoints();
    }

    /**
     * 停用：清覆盖物、终止会话并退订选中集。
     */
    deactivate(): void {
        this._unsubscribe?.();
        this._unsubscribe = null;
        this._session = null;
        this._pointSelection.clear();
        this._pendingDelete = null;
        this._pendingDeselect = null;
        this._removePoints();
        this._removeMarquee();
        this._context = null;
    }

    /**
     * 画布渲染后回调（VectorTool.onRender）：控制点跟随内容重绘。
     */
    onRender(): void {
        this._drawPoints();
    }

    /**
     * 指针按下：锚点 → 点选/双击删点；柄 → 柄拖拽；段 → 加点；图元 → 子模式手势；空白 → 框选。
     *
     * @param event - 画板坐标事件。
     */
    onPointerDown(event: VectorPointerEvent): void {
        const context = this._context;
        if (context === null || event.buttons !== 1 || this._session !== null) {
            return;
        }
        const tolerance = RESHAPE_POINT_TOLERANCE_PX / context.zoom;
        const now = Date.now();
        const isDoubleClick = this._lastDownAt > 0 && now - this._lastDownAt < DOUBLE_CLICK_MILLIS;
        this._lastDownAt = now;

        const anchorHit = this._anchorAt(event.point, tolerance);
        if (anchorHit !== null) {
            const key = pointKey(anchorHit.itemId, anchorHit.cmd, anchorHit.slot);
            this._lastDownKey = key;
            if (isDoubleClick && this._lastDownKey === key) {
                // 双击锚点：待抬起无位移时删除（master deleteOnMouseUp）。
                this._pendingDelete = {itemId: anchorHit.itemId, cmd: anchorHit.cmd};
                return;
            }
            this._pendingDelete = null;
            // 已选中锚点的移出/反选延迟到抬起结算（master deselectOnMouseUp：拖动即取消，
            // 保证框选多点后从任一点起拖整体移动）；未选中锚点立即选中。
            const wasSelected = this._pointSelection.has(key);
            if (wasSelected && !event.shift) {
                this._pendingDeselect = {key, invert: true};
            } else if (wasSelected && event.shift) {
                this._pendingDeselect = {key, invert: false};
            } else {
                this._selectAnchor(anchorHit, event.shift);
            }
            this._beginPointDrag(anchorHit.itemId, event.point);
            return;
        }
        this._lastDownKey = null;
        this._pendingDelete = null;
        this._pendingDeselect = null;

        const handleHit = this._handleAt(event.point, tolerance);
        if (handleHit !== null) {
            this._beginHandleDrag(handleHit, event.alt);
            return;
        }

        const segmentHit = this._segmentAt(event.point);
        if (segmentHit !== null) {
            this._addPointOnSegment(segmentHit, event.point);
            return;
        }

        const hitId = topmostItemAtPoint(context.document, event.point);
        if (hitId !== null && this._mode !== RESHAPE_MODES.SELECTION_BOX) {
            const selection = context.selection;
            if (event.shift) {
                selection.toggle(hitId);
            } else if (!selection.has(hitId)) {
                selection.replace([hitId]);
            }
            if (this._mode === RESHAPE_MODES.POINT || this._mode === RESHAPE_MODES.HANDLE) {
                // POINT/HANDLE 模式：图元命中即全选其控制点（master 双击 fullySelect 常驻化）。
                this._selectAllAnchorsOf(hitId);
                this._beginPointDrag(hitId, event.point);
            } else {
                this._beginFillDrag(event.point);
            }
            context.requestRender();
            return;
        }
        // 空白（或 SELECTION_BOX 模式的图元命中）：框选控制点。
        if (!event.shift) {
            context.selection.clear();
            this._pointSelection.clear();
        }
        this._session = {
            kind: 'marquee',
            from: event.point,
            additive: event.shift,
            baseKeys: event.shift ? [...this._pointSelection] : []
        };
        context.requestRender();
    }

    /**
     * 指针移动：按会话手势更新（只渲染不提交）。
     *
     * @param event - 画板坐标事件。
     */
    onPointerMove(event: VectorPointerEvent): void {
        const context = this._context;
        const session = this._session;
        if (context === null || session === null) {
            return;
        }
        // 拖动（按住指针）即取消「点已选中锚点」的待反选；悬停移动不算（master 只在 drag 取消）。
        if (event.buttons !== 0) {
            this._pendingDeselect = null;
        }
        if (session.kind === 'marquee') {
            this._drawMarquee(normalizeBox(session.from, event.point));
            return;
        }
        if (session.kind === 'fill') {
            let delta: Vec2 = [
                event.point[0] - session.downPoint[0],
                event.point[1] - session.downPoint[1]
            ];
            if (event.shift) {
                delta = snapDragDelta(delta);
            }
            if (delta[0] !== 0 || delta[1] !== 0) {
                session.moved = true;
                for (const id of session.ids) {
                    const item = context.document.getItem(id);
                    const base = session.bases.get(id);
                    if (item === null || base === undefined) {
                        continue;
                    }
                    const moved = multiplyMatrix(translateMatrix(delta[0], delta[1]), base);
                    item.setAttribute('transform', matrixToTransformString(moved));
                }
                context.requestRender();
            }
            return;
        }
        if (session.kind === 'handle') {
            this._applyHandleDrag(session, event, session.startLocal);
            return;
        }
        this._applyPointDrag(session, event.point, event.shift);
    }

    /**
     * 指针抬起：位移/加点/删点各结算一次撤销；框选落定控制点选中集。
     *
     * @param event - 画板坐标事件（框选收尾取抬起点）。
     */
    onPointerUp(event: VectorPointerEvent): void {
        const context = this._context;
        const session = this._session;
        if (context === null) {
            return;
        }
        if (session === null) {
            // 没有拖拽会话但仍可能有待结算的状态：双击第二下按下即返回（不建会话）的删点，
            // 以及未能建立拖拽会话时残留的待反选。
            const pendingDelete = this._pendingDelete;
            this._pendingDelete = null;
            if (pendingDelete !== null) {
                this._deleteAnchor(pendingDelete.itemId, pendingDelete.cmd);
                context.requestRender();
                return;
            }
            const pendingDeselect = this._pendingDeselect;
            this._pendingDeselect = null;
            if (pendingDeselect !== null) {
                if (pendingDeselect.invert) {
                    this._pointSelection = new Set([pendingDeselect.key]);
                } else {
                    this._pointSelection.delete(pendingDeselect.key);
                }
                this._drawPoints();
                context.requestRender();
            }
            return;
        }
        if (session.kind === 'marquee') {
            this._finishMarquee(session, event.point);
            return;
        }
        const deletePoint = this._pendingDelete;
        this._pendingDelete = null;
        if (deletePoint !== null) {
            this._deleteAnchor(deletePoint.itemId, deletePoint.cmd);
            this._session = null;
            context.requestRender();
            return;
        }
        // 无位移的点击结算待反选（master deselectOnMouseUp：invert 清其它只留它，Shift 移出该点）。
        const deselect = this._pendingDeselect;
        this._pendingDeselect = null;
        if (deselect !== null) {
            if (deselect.invert) {
                // 反选：清其它只留它（master invertDeselect）。
                this._pointSelection = new Set([deselect.key]);
            } else {
                this._pointSelection.delete(deselect.key);
            }
            this._session = null;
            this._drawPoints();
            context.requestRender();
            return;
        }
        if (session.kind === 'points' && session.moved) {
            context.commitChange();
        }
        if (session.kind === 'handle' && session.moved) {
            context.commitChange();
        }
        if (session.kind === 'fill' && session.moved) {
            context.commitChange();
        }
        this._session = null;
        this._drawPoints();
        context.requestRender();
    }

    /**
     * 键盘：方向键微移（有选中控制点移点，否则移整件；Shift 大步长，合并撤销）。
     *
     * @param event - 键盘事件快照。
     */
    onKeyDown(event: VectorKeyEvent): void {
        const context = this._context;
        if (context === null || event.key.indexOf('Arrow') !== 0) {
            return;
        }
        const amount = event.shift ? NUDGE_STEP_LARGE : NUDGE_STEP;
        const delta: Vec2 =
            event.key === 'ArrowUp'
                ? [0, -amount]
                : event.key === 'ArrowDown'
                  ? [0, amount]
                  : event.key === 'ArrowLeft'
                    ? [-amount, 0]
                    : [amount, 0];
        if (this._pointSelection.size > 0) {
            this._nudgeSelectedPoints(delta);
            return;
        }
        if (context.selection.isEmpty) {
            return;
        }
        for (const id of context.selection.ids()) {
            const item = context.document.getItem(id);
            if (item === null) {
                continue;
            }
            item.setAttribute(
                'transform',
                matrixToTransformString(
                    multiplyMatrix(
                        translateMatrix(delta[0], delta[1]),
                        parseTransformMatrix(item.getAttribute('transform'))
                    )
                )
            );
        }
        context.commitChange(RESHAPE_NUDGE_MERGE_KEY);
        context.requestRender();
    }

    /**
     * 锚点命中（锚点优先于其它命中；跨图元取最近）。
     *
     * @param point - 画板坐标点。
     * @param tolerance - 命中容差。
     * @returns 命中锚点；无命中 null。
     */
    private _anchorAt(
        point: Vec2,
        tolerance: number
    ): {itemId: string; cmd: number; slot: number} | null {
        const context = this._context;
        if (context === null) {
            return null;
        }
        let best: {itemId: string; cmd: number; slot: number} | null = null;
        let bestDist = tolerance;
        for (const id of context.selection.ids()) {
            const item = context.document.getItem(id);
            if (item === null) {
                continue;
            }
            const {shape, points} = buildReshapeShape(item);
            if (shape.kind === 'opaque') {
                continue;
            }
            const matrix = itemGlobalMatrix(item, context.document.content);
            for (const entry of points) {
                if (entry.kind !== 'anchor') {
                    continue;
                }
                const artboard = applyPoint(matrix, entry.local);
                const dist = Math.hypot(artboard[0] - point[0], artboard[1] - point[1]);
                if (dist <= bestDist) {
                    bestDist = dist;
                    best = {itemId: id, cmd: entry.cmd, slot: entry.slot};
                }
            }
        }
        return best;
    }

    /**
     * 柄命中（只对已选中锚点的柄生效，对拍 master getHandleHitOptions）。
     *
     * @param point - 画板坐标点。
     * @param tolerance - 命中容差。
     * @returns 命中柄；无命中 null。
     */
    private _handleAt(
        point: Vec2,
        tolerance: number
    ): {itemId: string; cmd: number; slot: number} | null {
        const context = this._context;
        if (context === null) {
            return null;
        }
        let best: {itemId: string; cmd: number; slot: number} | null = null;
        let bestDist = tolerance;
        for (const id of context.selection.ids()) {
            const item = context.document.getItem(id);
            if (item === null) {
                continue;
            }
            const {shape} = buildReshapeShape(item);
            if (shape.kind !== 'path') {
                continue;
            }
            const matrix = itemGlobalMatrix(item, context.document.content);
            for (const entry of pathPoints(shape.commands)) {
                if (entry.kind !== 'handle' || !this._anchorSelected(id, entry.cmd)) {
                    continue;
                }
                const artboard = applyPoint(matrix, entry.local);
                const dist = Math.hypot(artboard[0] - point[0], artboard[1] - point[1]);
                if (dist <= bestDist) {
                    bestDist = dist;
                    best = {itemId: id, cmd: entry.cmd, slot: entry.slot};
                }
            }
        }
        return best;
    }

    /**
     * 锚点是否被选中（柄可见性判定：锚点选中且非全选，master 同口径）。
     *
     * @param itemId - 图元 id。
     * @param cmd - 锚点命令序号。
     * @returns 选中为真。
     */
    private _anchorSelected(itemId: string, cmd: number): boolean {
        return (
            this._pointSelection.has(pointKey(itemId, cmd, -1)) ||
            this._pointSelection.has(pointKey(itemId, cmd, 0)) ||
            this._pointSelection.has(pointKey(itemId, cmd, 1)) ||
            this._pointSelection.has(pointKey(itemId, cmd, 2))
        );
    }

    /**
     * 段命中（已选图元的路径段；点击加平滑点，对拍 master getSelectedStrokeHitOptions）。 命中距离用
     * RESHAPE_SEGMENT_HIT_TOLERANCE（段命中比控制点命中口径略收紧）。
     *
     * @param point - 画板坐标点。
     * @returns 命中段；无命中 null。
     */
    private _segmentAt(point: Vec2): {itemId: string; kind: 'path' | 'poly'} | null {
        const context = this._context;
        if (context === null) {
            return null;
        }
        for (const id of context.selection.ids()) {
            const item = context.document.getItem(id);
            if (item === null) {
                continue;
            }
            const {shape} = buildReshapeShape(item);
            const matrix = itemGlobalMatrix(item, context.document.content);
            const inverse = invertMatrix(matrix);
            if (inverse === null) {
                continue;
            }
            const localTarget = applyPoint(inverse, point);
            if (shape.kind === 'path') {
                const segment = nearestPathSegment(shape.commands, localTarget);
                if (segment !== null && segment.distance <= RESHAPE_SEGMENT_HIT_TOLERANCE) {
                    return {itemId: id, kind: 'path'};
                }
            } else if (shape.kind === 'poly') {
                const segment = splitPolyAtPoint(
                    shape.points,
                    localTarget,
                    shape.closed,
                    RESHAPE_SEGMENT_HIT_TOLERANCE
                );
                if (segment !== null) {
                    return {itemId: id, kind: 'poly'};
                }
            }
        }
        return null;
    }

    /**
     * 点选锚点（master PointTool.onMouseDown：未选中点非 Shift 清其它选中它； 已选中点非 Shift 反选其它只留它；Shift 切换）。
     *
     * @param hit - 命中锚点。
     * @param shift - Shift 修饰键。
     */
    private _selectAnchor(hit: {itemId: string; cmd: number; slot: number}, shift: boolean): void {
        const key = pointKey(hit.itemId, hit.cmd, hit.slot);
        const wasSelected = this._pointSelection.has(key);
        if (shift) {
            if (wasSelected) {
                this._pointSelection.delete(key);
            } else {
                this._pointSelection.add(key);
            }
            return;
        }
        if (wasSelected) {
            // 已选中点非 Shift：清其它只留它（master invertDeselect）。
            this._pointSelection.clear();
            this._pointSelection.add(key);
            return;
        }
        this._pointSelection.clear();
        this._pointSelection.add(key);
    }

    /**
     * 全选图元的锚点（POINT/HANDLE 模式的图元命中）。
     *
     * @param itemId - 图元 id。
     */
    private _selectAllAnchorsOf(itemId: string): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const item = context.document.getItem(itemId);
        if (item === null) {
            return;
        }
        const {shape, points} = buildReshapeShape(item);
        if (shape.kind === 'opaque') {
            return;
        }
        for (const entry of points) {
            if (entry.kind === 'anchor') {
                this._pointSelection.add(pointKey(itemId, entry.cmd, entry.slot));
            }
        }
    }

    /**
     * 开始点拖拽会话（path/poly 多点整体平移；简单形状单点改几何）。
     *
     * @param itemId - 图元 id。
     * @param downPoint - 按下点（画板坐标）。
     */
    private _beginPointDrag(itemId: string, downPoint: Vec2): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const item = context.document.getItem(itemId);
        if (item === null) {
            return;
        }
        const {shape, points} = buildReshapeShape(item);
        if (shape.kind === 'opaque') {
            return;
        }
        const matrix = itemGlobalMatrix(item, context.document.content);
        if (shape.kind === 'path' || shape.kind === 'poly') {
            // 收集本图元被选锚点槽位（拖拽整体平移）。
            const dragged: Array<{cmd: number; slot: number; start: Vec2}> = [];
            for (const entry of points) {
                if (
                    entry.kind !== 'anchor' ||
                    !this._pointSelection.has(pointKey(itemId, entry.cmd, entry.slot))
                ) {
                    continue;
                }
                dragged.push({cmd: entry.cmd, slot: entry.slot, start: [...entry.local] as Vec2});
            }
            if (dragged.length === 0) {
                return;
            }
            // 平移增量基准 = 按下点的局部坐标（与被抓取的锚点无关）。
            const inverse = invertMatrix(matrix);
            if (inverse === null) {
                return;
            }
            const startLocal = applyPoint(inverse, downPoint);
            this._session = {
                kind: 'points',
                itemId,
                matrix,
                shape: JSON.parse(JSON.stringify(shape)) as ReshapeShape,
                pointIndex: -1,
                linkedSlots: dragged,
                startLocal,
                moved: false
            };
            this._removePoints();
            return;
        }
        // 简单形状：单点改几何（沿用 P3a 语义，pointIndex 定位）。
        const hit = this._simpleShapePointIndex(matrix, downPoint, points);
        if (hit === null) {
            return;
        }
        this._session = {
            kind: 'points',
            itemId,
            matrix,
            shape,
            pointIndex: hit,
            linkedSlots: [],
            startLocal: (points[hit] as ReshapePoint).local,
            moved: false
        };
        this._removePoints();
    }

    /**
     * 简单形状（rect/ellipse/line）按画板点定位控制点索引。
     *
     * @param matrix - 全局矩阵。
     * @param downPoint - 按下点。
     * @param points - 控制点列表。
     * @returns 控制点索引；无命中 null。
     */
    private _simpleShapePointIndex(
        matrix: AffineMatrix,
        downPoint: Vec2,
        points: ReshapePoint[]
    ): number | null {
        const context = this._context;
        if (context === null) {
            return null;
        }
        const tolerance = RESHAPE_POINT_TOLERANCE_PX / context.zoom;
        let bestIndex: number | null = null;
        let bestDist = tolerance;
        points.forEach((entry, index) => {
            const artboard = applyPoint(matrix, entry.local);
            const dist = Math.hypot(artboard[0] - downPoint[0], artboard[1] - downPoint[1]);
            if (dist <= bestDist) {
                bestDist = dist;
                bestIndex = index;
            }
        });
        return bestIndex;
    }

    /**
     * 应用点拖拽（path/poly 多点平移；rect/ellipse/line 单点改几何）。
     *
     * @param session - 会话。
     * @param target - 画板坐标目标点。
     * @param shift - Shift（45° 吸附，对拍 master PointTool.onMouseDrag）。
     */
    private _applyPointDrag(session: PointDragSession, target: Vec2, shift: boolean): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const item = context.document.getItem(session.itemId);
        if (item === null) {
            return;
        }
        const inverse = invertMatrix(session.matrix);
        if (inverse === null) {
            return;
        }
        const targetLocal = applyPoint(inverse, target);
        const shape = session.shape;
        if (shape === null || shape.kind === 'path' || shape.kind === 'poly') {
            let delta: Vec2 = [
                targetLocal[0] - session.startLocal[0],
                targetLocal[1] - session.startLocal[1]
            ];
            if (shift) {
                delta = snapDragDelta(delta);
            }
            if (delta[0] === 0 && delta[1] === 0) {
                return;
            }
            session.moved = true;
            if (shape !== null && shape.kind === 'path') {
                for (const link of session.linkedSlots) {
                    const command = shape.commands[link.cmd];
                    if (command === undefined) {
                        continue;
                    }
                    command.points[link.slot] = [
                        link.start[0] + delta[0],
                        link.start[1] + delta[1]
                    ];
                }
                item.setAttribute('d', serializePathCommands(shape.commands));
            } else if (shape !== null && shape.kind === 'poly') {
                for (const link of session.linkedSlots) {
                    if (shape.points[link.cmd] === undefined) {
                        continue;
                    }
                    shape.points[link.cmd] = [link.start[0] + delta[0], link.start[1] + delta[1]];
                }
                item.setAttribute('points', serializePolyPoints(shape.points));
            }
            context.requestRender();
            return;
        }
        if (shape.kind === 'rect') {
            // 对角固定：拖角 i，重算 x/y/width/height（允许负向拖成归一化矩形）。
            const corners = rectPoints(shape).map(entry => entry.local);
            corners[session.pointIndex] = targetLocal;
            const opposite = corners[(session.pointIndex + 2) % 4] as Vec2;
            const dragged = corners[session.pointIndex] as Vec2;
            shape.x = Math.min(opposite[0], dragged[0]);
            shape.y = Math.min(opposite[1], dragged[1]);
            shape.width = Math.abs(dragged[0] - opposite[0]);
            shape.height = Math.abs(dragged[1] - opposite[1]);
            item.setAttribute('x', String(shape.x));
            item.setAttribute('y', String(shape.y));
            item.setAttribute('width', String(shape.width));
            item.setAttribute('height', String(shape.height));
        } else if (shape.kind === 'ellipse') {
            const dx = targetLocal[0] - shape.cx;
            const dy = targetLocal[1] - shape.cy;
            if (shape.circle) {
                shape.rx = Math.hypot(dx, dy);
                shape.ry = shape.rx;
                item.setAttribute('r', String(shape.rx));
            } else if (session.pointIndex === 0 || session.pointIndex === 2) {
                shape.rx = Math.abs(dx);
                item.setAttribute('rx', String(shape.rx));
            } else {
                shape.ry = Math.abs(dy);
                item.setAttribute('ry', String(shape.ry));
            }
        } else if (shape.kind === 'line') {
            if (session.pointIndex === 0) {
                shape.x1 = targetLocal[0];
                shape.y1 = targetLocal[1];
                item.setAttribute('x1', String(shape.x1));
                item.setAttribute('y1', String(shape.y1));
            } else {
                shape.x2 = targetLocal[0];
                shape.y2 = targetLocal[1];
                item.setAttribute('x2', String(shape.x2));
                item.setAttribute('y2', String(shape.y2));
            }
        } else {
            return;
        }
        session.moved = true;
        context.requestRender();
    }

    /**
     * 开始柄拖拽会话（镜像判定对拍 master HandleTool.onMouseDown/onMouseDrag）。
     *
     * @param hit - 命中柄。
     * @param alt - Alt（分裂柄，不镜像）。
     */
    private _beginHandleDrag(hit: {itemId: string; cmd: number; slot: number}, alt: boolean): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const item = context.document.getItem(hit.itemId);
        if (item === null) {
            return;
        }
        const {shape} = buildReshapeShape(item);
        if (shape.kind !== 'path') {
            return;
        }
        const commands = JSON.parse(JSON.stringify(shape.commands)) as PathCommand[];
        const command = commands[hit.cmd];
        if (command === undefined) {
            return;
        }
        const startLocal = [...(command.points[hit.slot] as Vec2)] as Vec2;
        const mirror = mirrorHandleSlot(commands, hit.cmd, hit.slot);
        // 镜像条件：非 Alt 且对侧柄存在且两柄共线（master isColinear 判定）。
        let canMirror = false;
        let mirrorLength = 0;
        if (!alt && mirror !== null) {
            const anchor = this._anchorOfHandle(commands, hit.cmd, hit.slot);
            const mirrorCommand = commands[mirror.cmd];
            if (anchor !== null && mirrorCommand !== undefined) {
                const mirrorHandle = mirrorCommand.points[mirror.slot] as Vec2 | undefined;
                if (mirrorHandle !== undefined) {
                    canMirror = handlesColinear(
                        anchor,
                        command.points[hit.slot] as Vec2,
                        mirrorHandle
                    );
                    mirrorLength = Math.hypot(
                        mirrorHandle[0] - anchor[0],
                        mirrorHandle[1] - anchor[1]
                    );
                }
            }
        }
        this._session = {
            kind: 'handle',
            itemId: hit.itemId,
            matrix: itemGlobalMatrix(item, context.document.content),
            commands,
            targetCmd: hit.cmd,
            targetSlot: hit.slot,
            mirrorCmd: mirror !== null && canMirror ? mirror.cmd : hit.cmd,
            mirrorSlot: mirror !== null && canMirror ? mirror.slot : hit.slot,
            mirror: canMirror,
            mirrorLength,
            startLocal,
            moved: false
        };
        this._removePoints();
    }

    /**
     * 柄所属锚点坐标（出柄属前一命令终点，入柄属本命令终点）。
     *
     * @param commands - 命令序列。
     * @param cmd - 柄命令序号。
     * @param slot - 柄槽位。
     * @returns 锚点坐标；不可定返回 null。
     */
    private _anchorOfHandle(
        commands: readonly PathCommand[],
        cmd: number,
        slot: number
    ): Vec2 | null {
        if (slot === 0) {
            const prev = commands[cmd - 1];
            if (prev === undefined || prev.kind === 'Z') {
                return null;
            }
            return [...(prev.points[prev.points.length - 1] as Vec2)] as Vec2;
        }
        const command = commands[cmd];
        if (command === undefined) {
            return null;
        }
        return [...(command.points[command.points.length - 1] as Vec2)] as Vec2;
    }

    /**
     * 应用柄拖拽：被拖柄随指针，镜像柄保长反向（对拍 master HandleTool.onMouseDrag）。
     *
     * @param session - 会话。
     * @param event - 指针事件（读 alt）。
     * @param _startLocal - 起始柄坐标（基准已含在 startLocal）。
     */
    private _applyHandleDrag(
        session: HandleDragSession,
        event: VectorPointerEvent,
        _startLocal: Vec2
    ): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const item = context.document.getItem(session.itemId);
        if (item === null) {
            return;
        }
        const inverse = invertMatrix(session.matrix);
        if (inverse === null) {
            return;
        }
        const targetLocal = applyPoint(inverse, event.point);
        const command = session.commands[session.targetCmd];
        if (command === undefined) {
            return;
        }
        session.moved = true;
        command.points[session.targetSlot] = [targetLocal[0], targetLocal[1]];
        if (session.mirror) {
            const anchor = this._anchorOfHandle(
                session.commands,
                session.targetCmd,
                session.targetSlot
            );
            const mirrorCommand = session.commands[session.mirrorCmd];
            if (anchor !== null && mirrorCommand !== undefined) {
                // 对侧柄保长反向（master：handleIn = handleOut.multiply(-len ratio)）。
                const dx = targetLocal[0] - anchor[0];
                const dy = targetLocal[1] - anchor[1];
                const length = Math.hypot(dx, dy);
                if (length > 0) {
                    mirrorCommand.points[session.mirrorSlot] = [
                        anchor[0] - (dx * session.mirrorLength) / length,
                        anchor[1] - (dy * session.mirrorLength) / length
                    ];
                }
            }
        }
        item.setAttribute('d', serializePathCommands(session.commands));
        context.requestRender();
    }

    /**
     * 在段上加平滑锚点并进入拖拽（对拍 master hit curve → addPoint → POINT）。
     *
     * @param hit - 命中段。
     * @param downPoint - 按下点。
     */
    private _addPointOnSegment(
        hit: {itemId: string; kind: 'path' | 'poly'},
        downPoint: Vec2
    ): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const item = context.document.getItem(hit.itemId);
        if (item === null) {
            return;
        }
        const {shape} = buildReshapeShape(item);
        const matrix = itemGlobalMatrix(item, context.document.content);
        const inverse = invertMatrix(matrix);
        if (inverse === null) {
            return;
        }
        const localTarget = applyPoint(inverse, downPoint);
        if (hit.kind === 'path' && shape.kind === 'path') {
            const split = splitPathAtPoint(
                shape.commands,
                localTarget,
                RESHAPE_SEGMENT_HIT_TOLERANCE
            );
            if (split === null) {
                return;
            }
            item.setAttribute('d', serializePathCommands(split.commands));
            // 选中新锚点并进入拖拽（master addPoint 后立即 POINT onMouseDown）。
            this._pointSelection.clear();
            this._pointSelection.add(pointKey(hit.itemId, split.cmd, split.slot));
            context.commitChange();
            this._beginPointDrag(hit.itemId, downPoint);
            context.requestRender();
            return;
        }
        if (hit.kind === 'poly' && shape.kind === 'poly') {
            const split = splitPolyAtPoint(
                shape.points,
                localTarget,
                shape.closed,
                RESHAPE_SEGMENT_HIT_TOLERANCE
            );
            if (split === null) {
                return;
            }
            shape.points = split.points;
            item.setAttribute('points', serializePolyPoints(shape.points));
            this._pointSelection.clear();
            this._pointSelection.add(pointKey(hit.itemId, split.index, -1));
            context.commitChange();
            this._beginPointDrag(hit.itemId, downPoint);
            context.requestRender();
        }
    }

    /**
     * 双击删除锚点（path 命令锚点与 poly 点列锚点；master removePoint 语义）。
     *
     * @param itemId - 图元 id。
     * @param cmd - 锚点序号。
     */
    private _deleteAnchor(itemId: string, cmd: number): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const item = context.document.getItem(itemId);
        if (item === null) {
            return;
        }
        const {shape} = buildReshapeShape(item);
        if (shape.kind === 'path') {
            const next = removeAnchorAt(shape.commands, cmd);
            if (next === null) {
                return;
            }
            item.setAttribute('d', serializePathCommands(next));
        } else if (shape.kind === 'poly') {
            const next = removePolyAnchorAt(shape.points, cmd, shape.closed);
            if (next === null) {
                return;
            }
            item.setAttribute('points', serializePolyPoints(next));
        } else {
            return;
        }
        // 被删图元的选择键整体失效：清空后按剩余锚点重算（删除改变命令序号）。
        this._pointSelection.clear();
        context.commitChange();
        this._drawPoints();
        context.requestRender();
    }

    /**
     * 框选落定：框内的已选图元锚点入选（Shift 并入按下时集合）。
     *
     * @param session - 框选会话。
     * @param to - 抬起点。
     */
    private _finishMarquee(session: MarqueeSession, to: Vec2): void {
        const context = this._context;
        this._session = null;
        this._removeMarquee();
        if (context === null) {
            return;
        }
        this._collectMarquee(session, to);
        context.requestRender();
        this._drawPoints();
    }

    /**
     * 按框收集命中的锚点键并写入选中集。 作用域是全部顶层图元（对拍 master processRectangularSelection 在 reshape 模式下
     * 遍历所有可选根项选点，不要求图元先选中）；命中项的图元一并置选中（master 选中 segment 后 redux 选 leaf 的同口径）。
     *
     * @param session - 框选会话。
     * @param to - 抬起点。
     */
    private _collectMarquee(session: MarqueeSession, to: Vec2): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        const box = normalizeBox(session.from, to);
        const hitKeys: string[] = [];
        for (const item of context.document.items()) {
            const id = item.getAttribute('data-tesslo-id');
            if (id === null) {
                continue;
            }
            const {shape, points} = buildReshapeShape(item);
            if (shape.kind !== 'path' && shape.kind !== 'poly') {
                continue;
            }
            const matrix = itemGlobalMatrix(item, context.document.content);
            for (const entry of points) {
                if (entry.kind !== 'anchor') {
                    continue;
                }
                const artboard = applyPoint(matrix, entry.local);
                if (boxContainsPoint(box, artboard)) {
                    hitKeys.push(pointKey(id, entry.cmd, entry.slot));
                }
            }
        }
        const merged = session.additive ? [...new Set([...session.baseKeys, ...hitKeys])] : hitKeys;
        this._pointSelection = new Set(merged);
        // 命中控制点的图元进入图元选中集（锚点/柄随后可见、可点、可拖）。
        const itemIds = [
            ...new Set(merged.map(key => parsePointKey(key)?.itemId ?? '').filter(id => id !== ''))
        ];
        if (itemIds.length > 0) {
            context.selection.replace(itemIds);
        }
    }

    /**
     * 方向键微移选中的控制点（逐键增量；对拍 master reshape handleKeyDown 的 segment 分支）。
     *
     * @param delta - 增量。
     */
    private _nudgeSelectedPoints(delta: Vec2): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        // 按图元分组，一次解析一次回写。
        const byItem = new Map<string, PathCommand[] | Vec2[]>();
        for (const key of this._pointSelection) {
            const parsed = parsePointKey(key);
            if (parsed === null) {
                continue;
            }
            const item = context.document.getItem(parsed.itemId);
            if (item === null) {
                continue;
            }
            const {shape} = buildReshapeShape(item);
            if (shape.kind === 'path') {
                let commands = byItem.get(parsed.itemId) as PathCommand[] | undefined;
                if (commands === undefined) {
                    commands = JSON.parse(JSON.stringify(shape.commands)) as PathCommand[];
                    byItem.set(parsed.itemId, commands);
                }
                const command = commands[parsed.cmd];
                const anchor = command?.points[parsed.slot];
                if (command !== undefined && anchor !== undefined) {
                    command.points[parsed.slot] = [anchor[0] + delta[0], anchor[1] + delta[1]];
                }
                item.setAttribute('d', serializePathCommands(commands));
            } else if (shape.kind === 'poly') {
                let points = byItem.get(parsed.itemId) as Vec2[] | undefined;
                if (points === undefined) {
                    points = [...shape.points.map(point => [...point] as Vec2)];
                    byItem.set(parsed.itemId, points);
                }
                const anchor = points[parsed.cmd];
                if (anchor !== undefined) {
                    points[parsed.cmd] = [anchor[0] + delta[0], anchor[1] + delta[1]];
                }
                item.setAttribute('points', serializePolyPoints(points));
            }
        }
        context.commitChange(RESHAPE_NUDGE_MERGE_KEY);
        context.requestRender();
    }

    /**
     * 清失效的控制点键（图元被删/撤销后残留）。
     */
    private _pruneStaleSelection(): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        for (const key of [...this._pointSelection]) {
            const parsed = parsePointKey(key);
            if (parsed === null || context.document.getItem(parsed.itemId) === null) {
                this._pointSelection.delete(key);
            }
        }
    }

    /**
     * 开始拖整件会话（FILL）：快照各图元 transform。
     *
     * @param downPoint - 按下点。
     */
    private _beginFillDrag(downPoint: Vec2): void {
        const context = this._context;
        if (context === null || context.selection.isEmpty) {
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
        if (bases.size === 0) {
            return;
        }
        this._session = {
            kind: 'fill',
            ids: [...bases.keys()],
            bases,
            downPoint,
            moved: false
        };
        this._removePoints();
    }

    /**
     * 重绘控制点（锚点按选中态分大小；柄只在锚点选中且非全选时可见）。
     */
    private _drawPoints(): void {
        const context = this._context;
        if (context === null) {
            return;
        }
        this._removePoints();
        if (this._session !== null || context.selection.isEmpty) {
            return;
        }
        const layer = this._handlesLayer();
        if (layer === null) {
            return;
        }
        const color = readTokenColor(POINT_COLOR_TOKEN);
        const fill = readTokenColor(POINT_FILL_TOKEN);
        const shadow = readTokenColor(POINT_SHADOW_TOKEN);
        for (const id of context.selection.ids()) {
            const item = context.document.getItem(id);
            if (item === null) {
                continue;
            }
            const {shape, points} = buildReshapeShape(item);
            if (shape.kind === 'opaque' || points.length === 0) {
                continue;
            }
            const matrix = itemGlobalMatrix(item, context.document.content);
            const anchors = points.filter(entry => entry.kind === 'anchor');
            const allSelected =
                shape.kind !== 'rect' &&
                shape.kind !== 'ellipse' &&
                shape.kind !== 'line' &&
                anchors.every(entry =>
                    this._pointSelection.has(pointKey(id, entry.cmd, entry.slot))
                );
            for (const entry of points) {
                const artboard = applyPoint(matrix, entry.local);
                if (entry.kind === 'anchor') {
                    const selected =
                        shape.kind === 'rect' ||
                        shape.kind === 'ellipse' ||
                        shape.kind === 'line' ||
                        this._pointSelection.has(pointKey(id, entry.cmd, entry.slot));
                    this._appendAnchorPoint(layer, artboard, selected, color, shadow);
                } else {
                    // 柄只在锚点选中且非全选时可见（master handle 可见性口径）。
                    if (!this._anchorSelected(id, entry.cmd) || allSelected) {
                        continue;
                    }
                    this._appendHandlePoint(layer, artboard, color, fill, shadow);
                }
            }
        }
    }

    /**
     * 追加锚点覆盖物（选中实心大圆，未选中实心小圆 + 阴影）。
     *
     * @param layer - 手柄层。
     * @param point - 画板坐标。
     * @param selected - 是否选中。
     * @param color - 主色。
     * @param shadow - 阴影色。
     */
    private _appendAnchorPoint(
        layer: SVGGElement,
        point: Vec2,
        selected: boolean,
        color: string,
        shadow: string
    ): void {
        const group = document.createElementNS(SVG_NAMESPACE, 'g');
        group.setAttribute('data-tesslo-helper', POINT_HELPER_FLAG);
        const shadowCircle = document.createElementNS(SVG_NAMESPACE, 'circle');
        shadowCircle.setAttribute('cx', String(point[0]));
        shadowCircle.setAttribute('cy', String(point[1]));
        shadowCircle.setAttribute('r', String(RESHAPE_ANCHOR_RADIUS + 1.5));
        shadowCircle.setAttribute('fill', shadow);
        group.appendChild(shadowCircle);
        const circle = document.createElementNS(SVG_NAMESPACE, 'circle');
        circle.setAttribute('cx', String(point[0]));
        circle.setAttribute('cy', String(point[1]));
        circle.setAttribute(
            'r',
            String(selected ? RESHAPE_ANCHOR_RADIUS : RESHAPE_ANCHOR_UNSELECTED_RADIUS)
        );
        circle.setAttribute('fill', color);
        group.appendChild(circle);
        layer.appendChild(group);
    }

    /**
     * 追加控制柄覆盖物（白底紫描边空心圆）。
     *
     * @param layer - 手柄层。
     * @param point - 画板坐标。
     * @param color - 描边色。
     * @param fill - 底色。
     * @param shadow - 阴影色。
     */
    private _appendHandlePoint(
        layer: SVGGElement,
        point: Vec2,
        color: string,
        fill: string,
        shadow: string
    ): void {
        const group = document.createElementNS(SVG_NAMESPACE, 'g');
        group.setAttribute('data-tesslo-helper', POINT_HELPER_FLAG);
        const shadowCircle = document.createElementNS(SVG_NAMESPACE, 'circle');
        shadowCircle.setAttribute('cx', String(point[0]));
        shadowCircle.setAttribute('cy', String(point[1]));
        shadowCircle.setAttribute('r', String(RESHAPE_CONTROL_RADIUS + 1.5));
        shadowCircle.setAttribute('fill', shadow);
        group.appendChild(shadowCircle);
        const circle = document.createElementNS(SVG_NAMESPACE, 'circle');
        circle.setAttribute('cx', String(point[0]));
        circle.setAttribute('cy', String(point[1]));
        circle.setAttribute('r', String(RESHAPE_CONTROL_RADIUS));
        circle.setAttribute('fill', fill);
        circle.setAttribute('stroke', color);
        circle.setAttribute('stroke-width', '1');
        circle.setAttribute('vector-effect', 'non-scaling-stroke');
        group.appendChild(circle);
        layer.appendChild(group);
    }

    /**
     * 更新框选预览虚线框。
     *
     * @param box - 当前框选包围盒。
     */
    private _drawMarquee(box: {minX: number; minY: number; maxX: number; maxY: number}): void {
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
            preview.setAttribute('stroke', readTokenColor(POINT_COLOR_TOKEN));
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
     * 清空本工具画的控制点。
     */
    private _removePoints(): void {
        const layer = this._handlesLayer();
        if (layer === null) {
            return;
        }
        for (const node of [
            ...layer.querySelectorAll(`[data-tesslo-helper="${POINT_HELPER_FLAG}"]`)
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
}

/**
 * 变形工具实例（注册表与 PaintEditor 头部子模式按钮共用；setMode/getMode 见 RESHAPE_MODES）。
 */
export const reshapeTool: ReshapeTool = new ReshapeTool();

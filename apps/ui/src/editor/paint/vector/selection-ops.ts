// 矢量选择配套操作库：框选/命中判定、手柄几何、翻转、剪贴板与组合/拆散。
//
// 语义对拍 master scratch-paint（P3a 任务书指定）：
// - 选择：helper/selection.js 的 processRectangularSelection（框选相交）与
//   selection-tools/scale-tool.js / rotate-tool.js（手柄变换）；
// - 剪贴板：hocs/copy-paste-hoc.jsx（只复制被选顶层图元、粘贴偏移
//   10×pasteOffset、粘贴后选中新项）；本实现用内存克隆节点代替官方
//   exportJSON 序列化（同进程内语义等价，且可在 node:test 用 mock Element 覆盖）；
// - 组合/拆散：helper/group.js 的 groupSelection / ungroupSelection
//   （拆散时把组的 transform 合并进子元素，避免跳位）；
// - 翻转：水平/垂直翻转 = 以选中项整体 bbox 中心为轴的 scale(-1,1) / scale(1,-1)
//   叠加到各图元 transform。
//
// 分层：上半部纯函数（零 DOM，node:test 直接跑）；下半部文档操作只依赖
// VectorDocument 的结构面（content/items/getItem/createItem/removeItem）与
// Element 标准接口，node:test 用极简 mock 覆盖（参照 tests/vector-tool.test.ts）。
// PaintEditor 头部按钮（复制/粘贴/翻转/组合/拆散/删除）后续直接调本文件导出。

import {
    applyPoint,
    bboxCenter,
    bboxOfPoints,
    HANDLE_COUNT,
    identityMatrix,
    invertMatrix,
    matrixToTransformString,
    multiplyMatrix,
    parseTransformMatrix,
    scaleAboutPoint,
    selectionHandlePoints,
    translateMatrix,
    unionBBox,
    type AffineMatrix,
    type BBox,
    type HandleDragResult,
    type Vec2
} from './geometry.ts';
import {ITEM_ID_ATTRIBUTE, type Selection, type VectorDocument} from './document.ts';

/**
 * 翻转轴向。
 */
export type FlipAxis =
    /**
     * 水平翻转（左右镜像）。
     */
    | 'horizontal'
    /**
     * 垂直翻转（上下镜像）。
     */
    | 'vertical';

/**
 * 粘贴偏移步长（画板单位；对拍官方 copy-paste-hoc 的 10 × pasteOffset）。
 */
export const PASTE_OFFSET_STEP = 10;

/**
 * 旋转柄相对选中框顶边中点的偏移（画板单位，zoom=1 口径；master 顶部箭头图标语义的简化替代）。
 */
export const ROTATE_HANDLE_OFFSET = 20;

/**
 * 旋转柄在手柄点列中的序号（紧跟 8 个缩放手柄之后）。
 */
export const ROTATE_HANDLE_INDEX = HANDLE_COUNT;

/**
 * 静止时旋转柄相对选中框中心的方向角（度，屏幕坐标 y 向下；柄在正上方为 -90）。
 */
export const ROTATE_HANDLE_REST_ANGLE = -90;

/**
 * Shift 拖动/旋转的角度吸附步长（度；master snapDeltaToAngle(π/4) 与 Math.round(rot/45)*45）。
 */
export const SNAP_STEP_DEGREES = 45;

/**
 * 方向键微移步长（画板单位；master nudge-tool 的 1/zoom）。
 */
export const NUDGE_STEP = 1;

/**
 * Shift + 方向键微移步长（画板单位；对拍 master nudge-tool.js 的 NUDGE_MORE_MULTIPLIER = 15）。
 */
export const NUDGE_STEP_LARGE = 15;

/**
 * 双击判定时间窗（毫秒；master reshape-tool / select-tool 的 DOUBLE_CLICK_MILLIS = 250）。
 */
export const DOUBLE_CLICK_MILLIS = 250;

/**
 * 删除锚点后邻柄长度的经验比例（master math.js HANDLE_RATIO，paper 平滑柄长 ≈ 曲线长 × 0.39）。
 */
export const HANDLE_RATIO = 0.3902628565;

/**
 * 命中快路径的 bbox 外扩余量（画板单位；零面积直线/开放路径也能进 isPointInStroke 精判）。
 */
export const HIT_BBOX_PADDING = 2;

/**
 * 缩放系数下限（对拍官方 MIN_SCALE_FACTOR，防拖过对侧后翻转到 0）。
 */
export const MIN_SCALE_FACTOR = 0.0001;

/**
 * 单次框选/点选结果未知时的空 id 占位（内部哨兵，不外泄）。
 */
const NO_ID = '';

/**
 * 归一化拖拽起止点为选中框（纯函数）。
 *
 * @param from - 按下点。
 * @param to - 当前点。
 * @returns 轴对齐包围盒。
 */
export function normalizeBox(from: Vec2, to: Vec2): BBox {
    return {
        minX: Math.min(from[0], to[0]),
        minY: Math.min(from[1], to[1]),
        maxX: Math.max(from[0], to[0]),
        maxY: Math.max(from[1], to[1])
    };
}

/**
 * 点是否在框内（含边界）。
 *
 * @param box - 包围盒。
 * @param point - 查询点。
 * @returns 在框内为真。
 */
export function boxContainsPoint(box: BBox, point: Vec2): boolean {
    return (
        point[0] >= box.minX && point[0] <= box.maxX && point[1] >= box.minY && point[1] <= box.maxY
    );
}

/**
 * 两框是否相交（含贴边；框选判定口径，对拍 master selectionRect.contains + getIntersections 的并集）。
 *
 * @param a - 包围盒 A。
 * @param b - 包围盒 B。
 * @returns 相交为真。
 */
export function boxesIntersect(a: BBox, b: BBox): boolean {
    return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

/**
 * 拖动方向约束到最近的角度倍数（保长度；对拍 master math.js snapDeltaToAngle）。
 *
 * @param delta - 原始拖动增量。
 * @param stepDegrees - 吸附步长（度）。
 * @returns 吸附后的增量。
 */
export function snapDragDelta(delta: Vec2, stepDegrees: number = SNAP_STEP_DEGREES): Vec2 {
    const step = (stepDegrees * Math.PI) / 180;
    const angle = Math.round(Math.atan2(delta[1], delta[0]) / step) * step;
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    // 长度 = 原增量在吸附方向上的投影，保持手感和 master 一致。
    const length = dirX * delta[0] + dirY * delta[1];
    return [dirX * length, dirY * length];
}

/**
 * 角度吸附到步长倍数（旋转柄 shift 语义；对拍 master rotate-tool）。
 *
 * @param degrees - 原始角度。
 * @param stepDegrees - 吸附步长（度）。
 * @returns 吸附后的角度。
 */
export function snapDegrees(degrees: number, stepDegrees: number = SNAP_STEP_DEGREES): number {
    return Math.round(degrees / stepDegrees) * stepDegrees;
}

/**
 * 方向键 → 微移增量（纯函数；对拍 master nudge-tool 的四向语义）。
 *
 * @param key - KeyboardEvent.key 原值（ArrowUp/ArrowDown/ArrowLeft/ArrowRight）。
 * @param shift - 是否按住 Shift（步长放大）。
 * @returns 增量；非方向键返回 null。
 */
export function nudgeDeltaFromKey(key: string, shift: boolean): Vec2 | null {
    const amount = shift ? NUDGE_STEP_LARGE : NUDGE_STEP;
    if (key === 'ArrowUp') {
        return [0, -amount];
    }
    if (key === 'ArrowDown') {
        return [0, amount];
    }
    if (key === 'ArrowLeft') {
        return [-amount, 0];
    }
    if (key === 'ArrowRight') {
        return [amount, 0];
    }
    return null;
}

/**
 * 选中框的旋转柄坐标（顶边中点向上偏移；master 顶部箭头语义的锚点口径）。
 *
 * @param box - 选中框。
 * @returns 旋转柄点。
 */
export function rotationHandlePoint(box: BBox): Vec2 {
    const centerX = (box.minX + box.maxX) / 2;
    return [centerX, box.minY - ROTATE_HANDLE_OFFSET];
}

/**
 * 手柄命中判定：返回容差内最近的手柄序号（纯函数，选择工具按几何距离命中，不依赖 e.target）。
 *
 * @param points - 手柄点列（selectionHandlePoints 顺序，末尾可追加旋转柄）。
 * @param point - 查询点。
 * @param tolerance - 命中容差（画板单位）。
 * @returns 手柄序号；无命中返回 null。
 */
export function handleIndexAtPoint(
    points: readonly Vec2[],
    point: Vec2,
    tolerance: number
): number | null {
    let best = -1;
    let bestDist = tolerance;
    for (let index = 0; index < points.length; index += 1) {
        const handle = points[index] as Vec2;
        const dist = Math.hypot(handle[0] - point[0], handle[1] - point[1]);
        if (dist <= bestDist) {
            bestDist = dist;
            best = index;
        }
    }
    return best >= 0 ? best : null;
}

/**
 * Alt 居中缩放的手柄拖拽矩阵：支点固定为选中框中心，系数按 2×（对拍官方 scale-tool 的 alt 分支：pivot=center 且 size×2）。 角手柄 keepRatio
 * 时等比（同 handleDragMatrix 的约定）。
 *
 * @param box - 拖拽开始时的选中框。
 * @param handleIndex - 手柄序号（selectionHandlePoints 顺序）。
 * @param target - 拖拽目标点。
 * @param keepRatio - 角手柄是否等比。
 * @returns 缩放矩阵与系数。
 */
export function handleDragMatrixCentered(
    box: BBox,
    handleIndex: number,
    target: Vec2,
    keepRatio = true
): HandleDragResult {
    const handles = selectionHandlePoints(box);
    const clampedIndex = ((handleIndex % HANDLE_COUNT) + HANDLE_COUNT) % HANDLE_COUNT;
    const center = bboxCenter(box);
    const [handleX, handleY] = handles[clampedIndex] as Vec2;
    // 手柄到对侧支点的原始距离（与 handleDragMatrix 同口径的分母）。
    const pivotIndex = (clampedIndex + HANDLE_COUNT / 2) % HANDLE_COUNT;
    const [pivotX, pivotY] = handles[pivotIndex] as Vec2;
    const dx = handleX - pivotX || 1e-6;
    const dy = handleY - pivotY || 1e-6;
    let sx = ((target[0] - center[0]) * 2) / dx;
    let sy = ((target[1] - center[1]) * 2) / dy;
    const isCorner = clampedIndex % 2 === 0;
    if (!isCorner) {
        if (clampedIndex === 1 || clampedIndex === 5) {
            sx = 1;
        } else {
            sy = 1;
        }
    } else if (keepRatio) {
        const uniform = Math.max(Math.abs(sx), Math.abs(sy));
        sx = uniform * Math.sign(sx || 1);
        sy = uniform * Math.sign(sy || 1);
    }
    sx = Math.sign(sx || 1) * Math.max(Math.abs(sx), MIN_SCALE_FACTOR);
    sy = Math.sign(sy || 1) * Math.max(Math.abs(sy), MIN_SCALE_FACTOR);
    return {matrix: scaleAboutPoint(sx, sy, center[0], center[1]), sx, sy, pivot: center};
}

/**
 * 翻转矩阵：以给定点为轴心的 scale(-1,1) / scale(1,-1)。
 *
 * @param axis - 翻转轴向。
 * @param center - 轴心（选中项整体 bbox 中心）。
 * @returns 仿射矩阵。
 */
export function flipMatrix(axis: FlipAxis, center: Vec2): AffineMatrix {
    return axis === 'horizontal'
        ? scaleAboutPoint(-1, 1, center[0], center[1])
        : scaleAboutPoint(1, -1, center[0], center[1]);
}

/**
 * 把全局空间操作矩阵叠加到图元 transform 属性原值之前（op ∘ own，返回新属性值）。
 *
 * @param ownAttr - 图元 transform 属性原值（可空）。
 * @param op - 全局空间操作矩阵。
 * @returns 新的 transform 属性值。
 */
export function transformWithOp(ownAttr: string | null, op: AffineMatrix): string {
    return matrixToTransformString(multiplyMatrix(op, parseTransformMatrix(ownAttr)));
}

/**
 * SVG 命名空间（组合功能建 <g> 用；与 document.ts 一致）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 组合元素的默认工厂（浏览器侧）。 node:test 注入 mock 工厂替代。
 *
 * @returns 新的 <g> 元素。
 */
function defaultCreateGroupElement(): Element {
    return document.createElementNS(SVG_NAMESPACE, 'g');
}

/**
 * 组合工厂签名（测试注入用）。
 */
export type CreateGroupElement = () => Element;

/**
 * 按文档顺序取选中项列表（辅助层不在 content 子元素里，天然不参与；无 id 的裸元素不视为图元）。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 选中的图元元素（DOM 顺序）。
 */
function selectedItemsInOrder(doc: VectorDocument, selection: Selection): Element[] {
    return doc.items().filter(item => selection.has(item.getAttribute(ITEM_ID_ATTRIBUTE) ?? NO_ID));
}

/**
 * 图元局部包围盒（getBBox 原值；非图形元素或未布局返回 null）。
 *
 * @param item - 图元元素。
 * @returns 局部包围盒或 null。
 */
export function itemLocalBBox(item: Element): BBox | null {
    const measurable = item as SVGGraphicsElement;
    if (typeof measurable.getBBox !== 'function') {
        return null;
    }
    try {
        const raw = measurable.getBBox();
        return {minX: raw.x, minY: raw.y, maxX: raw.x + raw.width, maxY: raw.y + raw.height};
    } catch {
        // 未挂载渲染树的元素在个别引擎会抛错：按不可测量处理。
        return null;
    }
}

/**
 * 图元画板包围盒：局部 bbox × 自身 transform（旋转后取变换后 AABB）。 只含自身矩阵，用于顶层图元（组内子元素请用 itemArtboardBBox）。
 *
 * @param item - 图元元素。
 * @returns 画板包围盒或 null。
 */
export function itemBBox(item: Element): BBox | null {
    const local = itemLocalBBox(item);
    if (local === null) {
        return null;
    }
    return bboxOfPoints(
        artboardCorners(local, parseTransformMatrix(item.getAttribute('transform')))
    );
}

/**
 * 父元素访问（浏览器 parentElement 与 node:test mock 的 parent 字段双兼容）。
 *
 * @param element - 当前元素。
 * @returns 父元素；根为 null。
 */
export function parentOf(element: Element): Element | null {
    const byDom = (element as SVGElement).parentElement;
    if (byDom !== null && byDom !== undefined) {
        return byDom;
    }
    return (element as unknown as {parent?: Element | null}).parent ?? null;
}

/**
 * 图元的画板坐标矩阵：祖先链（content → … → 自身）transform 的乘积。 组内子元素经此换算后与顶层图元同一坐标系，选中框/拖拽换算不再错位。
 *
 * @param item - 图元或组内子元素。
 * @param content - 内容组（矩阵累积的停止边界，自身矩阵计入）。
 * @returns 画板 → 元素局部坐标的正变换矩阵。
 */
export function itemGlobalMatrix(item: Element, content: Element): AffineMatrix {
    return combineChain(item, content, true);
}

/**
 * 祖先链矩阵：从 content 到元素的**父**（不含元素自身）的 transform 乘积。 组内子元素的点命中需要它：先把画板点换算到父坐标系，再交给 itemHitAtPoint
 * 处理自身矩阵。
 *
 * @param item - 图元或组内子元素。
 * @param content - 内容组边界。
 * @returns 画板 → 父元素局部坐标的矩阵。
 */
export function ancestorMatrix(item: Element, content: Element): AffineMatrix {
    return combineChain(item, content, false);
}

/**
 * 链累积（itemGlobalMatrix / ancestorMatrix 共用）。
 *
 * @param item - 起点元素。
 * @param content - 停止边界（不含）。
 * @param includeSelf - 是否把元素自身的 transform 计入。
 * @returns 累积矩阵。
 */
function combineChain(item: Element, content: Element, includeSelf: boolean): AffineMatrix {
    const chain: AffineMatrix[] = [];
    let cursor: Element | null = includeSelf ? item : parentOf(item);
    while (cursor !== null && cursor !== content) {
        chain.push(parseTransformMatrix(cursor.getAttribute('transform')));
        cursor = parentOf(cursor);
    }
    let result = identityMatrix();
    // 从最外层祖先向内累乘（chain 逆序 = content 侧优先）。
    for (let index = chain.length - 1; index >= 0; index -= 1) {
        result = multiplyMatrix(result, chain[index] as AffineMatrix);
    }
    return result;
}

/**
 * 图元画板包围盒（全局口径）：局部 bbox × 祖先链全局矩阵（旋转后取变换后 AABB）。 顶层图元与 itemBBox 同值；组内子元素补上祖先组矩阵。
 *
 * @param item - 图元或组内子元素。
 * @param content - 内容组边界。
 * @returns 画板包围盒或 null。
 */
export function itemArtboardBBox(item: Element, content: Element): BBox | null {
    const local = itemLocalBBox(item);
    if (local === null) {
        return null;
    }
    return bboxOfPoints(artboardCorners(local, itemGlobalMatrix(item, content)));
}

/**
 * 局部包围盒四角经矩阵变换（itemBBox / itemArtboardBBox 共用）。
 *
 * @param local - 局部包围盒。
 * @param matrix - 变换矩阵。
 * @returns 四角画板坐标。
 */
function artboardCorners(local: BBox, matrix: AffineMatrix): Vec2[] {
    return [
        [local.minX, local.minY],
        [local.maxX, local.minY],
        [local.maxX, local.maxY],
        [local.minX, local.maxY]
    ].map(corner => applyPoint(matrix, corner as Vec2));
}

/**
 * 选中集整体包围盒（逐项全局画板 bbox 并集；组内子元素经 itemGlobalMatrix 补祖先矩阵， 对拍 VectorCanvas.selectionBBox 同口径）。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 并集包围盒；无选中项为 null。
 */
export function selectionBBox(doc: VectorDocument, selection: Selection): BBox | null {
    let union: BBox | null = null;
    for (const id of selection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        union = unionBBox(union, itemArtboardBBox(item, doc.content));
    }
    return union;
}

/**
 * 单个图元的点选命中：把画板点逆变换进图元局部空间后逐叶判定。 SVG 几何元素（rect/circle/ellipse/line/path/polyline/polygon）用
 * isPointInFill / isPointInStroke 精判；其余（g/text/image 等）退化为画板 bbox 命中。 引擎对 isPointInFill 是否计入元素自身
 * transform 存在分歧，非恒等 transform 时对「已应用/未应用」两点都判一次，取并集（略偏宽松，可接受）。
 *
 * @param item - 图元元素。
 * @param point - 画板坐标点。
 * @returns 命中为真。
 */
export function itemHitAtPoint(item: Element, point: Vec2): boolean {
    const own = parseTransformMatrix(item.getAttribute('transform'));
    const inverse = invertMatrix(own);
    if (inverse === null) {
        // 塌缩变换（零面积）：不可能命中。
        return false;
    }
    const local = applyPoint(inverse, point);
    // bbox 快路径：局部点在「外扩描边半宽」的 bbox 外直接不命中（省掉子树遍历）。
    // 必须外扩：水平/垂直直线与开放路径的 getBBox 高或宽为 0，不外扩会把
    // isPointInStroke 能命中的点整片短路掉（P3b 冒烟实测缺陷）。
    const localBox = itemLocalBBox(item);
    if (localBox !== null && !boxContainsPoint(expandHitBox(item, localBox), local)) {
        return false;
    }
    return hitSubtree(item, local, identityMatrix());
}

/**
 * 命中快路径的外扩包围盒：按描边半宽 + 命中余量扩大（零面积路径也能进精判）。
 *
 * @param item - 图元元素。
 * @param box - 局部包围盒。
 * @returns 外扩后的包围盒。
 */
function expandHitBox(item: Element, box: BBox): BBox {
    const strokeWidth = Number(item.getAttribute('stroke-width'));
    const halfStroke = Number.isFinite(strokeWidth) && strokeWidth > 0 ? strokeWidth / 2 : 0;
    const padding = Math.max(HIT_BBOX_PADDING, halfStroke);
    return {
        minX: box.minX - padding,
        minY: box.minY - padding,
        maxX: box.maxX + padding,
        maxY: box.maxY + padding
    };
}

/**
 * 递归命中子树（itemHitAtPoint 的实现细节）。
 *
 * @param element - 当前元素。
 * @param point - 图元局部坐标点。
 * @param acc - 祖先链（不含 element 自身）transform 的乘积（子树坐标 → 图元局部）。
 * @returns 命中为真。
 */
function hitSubtree(element: Element, point: Vec2, acc: AffineMatrix): boolean {
    const geometry = element as SVGGeometryElement;
    const isLeafGeometry =
        typeof geometry.isPointInFill === 'function' &&
        ['rect', 'circle', 'ellipse', 'line', 'path', 'polyline', 'polygon'].includes(
            element.localName ?? ''
        );
    if (isLeafGeometry) {
        // 命中点 = 逆变换到该叶子自身 path/attr 坐标系的点（叶子自身 transform 由这里折算）。
        const leafInverse = invertMatrix(parseTransformMatrix(element.getAttribute('transform')));
        if (leafInverse === null) {
            return false;
        }
        const accInverse = invertMatrix(acc) ?? identityMatrix();
        const localPoint = applyPoint(multiplyMatrix(leafInverse, accInverse), point);
        // 引擎分歧兜底：部分引擎的 isPointInFill 已计入元素自身 transform，
        // 再判一次祖先链口径的点（等于 acc 逆变换后的点），两者取并集。
        const altPoint = applyPoint(accInverse, point);
        return geometryHit(geometry, localPoint) || geometryHit(geometry, altPoint);
    }
    // 非几何叶子（g/text/image/use…）：继续下钻；没有几何信息的叶子
    // 按「点到即中」处理（外层已有图元级 bbox 快路径兜底）。
    let hasElementChild = false;
    const elementMatrix = parseTransformMatrix(element.getAttribute('transform'));
    for (const child of [...element.children]) {
        hasElementChild = true;
        if (hitSubtree(child, point, multiplyMatrix(acc, elementMatrix))) {
            return true;
        }
    }
    return !hasElementChild;
}

/**
 * 单个几何叶子的填充/描边命中（isPointInFill 与 isPointInStroke 任一即可）。
 *
 * @param geometry - 几何元素。
 * @param point - 元素自身坐标系下的点。
 * @returns 命中为真；引擎抛错按未命中处理。
 */
function geometryHit(geometry: SVGGeometryElement, point: Vec2): boolean {
    try {
        const domPoint = new DOMPoint(point[0], point[1]);
        if (geometry.isPointInFill(domPoint)) {
            return true;
        }
        if (typeof geometry.isPointInStroke === 'function' && geometry.isPointInStroke(domPoint)) {
            return true;
        }
    } catch {
        // 个别引擎对未渲染元素抛错：按未命中处理（外层还有 bbox 兜底）。
        return false;
    }
    return false;
}

/**
 * 点选命中：返回该点最上层（DOM 靠后）的图元 id。
 *
 * @param doc - 矢量文档。
 * @param point - 画板坐标点。
 * @returns 图元 id；无命中返回 null。
 */
export function topmostItemAtPoint(doc: VectorDocument, point: Vec2): string | null {
    const items = doc.items();
    for (let index = items.length - 1; index >= 0; index -= 1) {
        const item = items[index] as Element;
        if (itemHitAtPoint(item, point)) {
            return item.getAttribute(ITEM_ID_ATTRIBUTE) ?? null;
        }
    }
    return null;
}

/**
 * 组内点选命中：返回该点最上层（DOM 靠后）的组内子元素 id（双击进组后的点击语义）。 子元素按祖先链全局矩阵换算到画板坐标判定，未登记 id 的子元素跳过。
 *
 * @param group - 组元素。
 * @param content - 内容组边界（全局矩阵累积用）。
 * @param point - 画板坐标点。
 * @returns 子元素 id；无命中返回 null。
 */
export function topmostChildAtPoint(group: Element, content: Element, point: Vec2): string | null {
    const children = [...group.children];
    for (let index = children.length - 1; index >= 0; index -= 1) {
        const child = children[index] as Element;
        const id = child.getAttribute(ITEM_ID_ATTRIBUTE);
        if (id === null) {
            continue;
        }
        // 画板点先换算到父坐标系，itemHitAtPoint 只负责自身矩阵。
        const inverse = invertMatrix(ancestorMatrix(child, content));
        if (inverse === null) {
            continue;
        }
        if (itemHitAtPoint(child, applyPoint(inverse, point))) {
            return id;
        }
    }
    return null;
}

/**
 * 框选命中：返回画板框相交（或包含）的全部顶层图元 id（DOM 顺序）。
 *
 * @param doc - 矢量文档。
 * @param box - 框选包围盒。
 * @returns 图元 id 列表。
 */
export function itemsIntersectingBox(doc: VectorDocument, box: BBox): string[] {
    const ids: string[] = [];
    for (const item of doc.items()) {
        const itemBox = itemBBox(item);
        if (itemBox !== null && boxesIntersect(box, itemBox)) {
            ids.push(item.getAttribute(ITEM_ID_ATTRIBUTE) ?? NO_ID);
        }
    }
    return ids.filter(id => id !== NO_ID);
}

/**
 * 元素序列的画板包围盒并集（copySelection 复制全部分支的归一基准）。
 *
 * @param items - 图元元素序列。
 * @returns 并集包围盒；全部不可测为 null。
 */
export function itemsUnionBBox(items: readonly Element[]): BBox | null {
    let union: BBox | null = null;
    for (const item of items) {
        union = unionBBox(union, itemBBox(item));
    }
    return union;
}

/**
 * 组内子元素框选（双击进组后的框选语义）：返回画板框相交的子元素 id（DOM 顺序）。 仅统计已登记 data-tesslo-id 的子元素。
 *
 * @param group - 组元素。
 * @param content - 内容组边界（全局矩阵累积用）。
 * @param box - 框选包围盒。
 * @returns 子元素 id 列表。
 */
export function childrenIntersectingBox(group: Element, content: Element, box: BBox): string[] {
    const ids: string[] = [];
    for (const child of [...group.children]) {
        if (child.getAttribute(ITEM_ID_ATTRIBUTE) === null) {
            continue;
        }
        const childBox = itemArtboardBBox(child, content);
        if (childBox !== null && boxesIntersect(box, childBox)) {
            ids.push(child.getAttribute(ITEM_ID_ATTRIBUTE) ?? NO_ID);
        }
    }
    return ids.filter(id => id !== NO_ID);
}

/**
 * 能否删除：有选中项即可（头部删除钮可用性）。
 *
 * @param selection - 选中集。
 * @returns 可删除为真。
 */
export function canDeleteSelection(selection: Selection): boolean {
    return !selection.isEmpty;
}

/**
 * 删除选中的全部顶层图元（清选中与撤销提交由调用方处理）。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 是否删除了元素。
 */
export function deleteSelectionItems(doc: VectorDocument, selection: Selection): boolean {
    const ids = selection.ids();
    let removed = false;
    for (const id of ids) {
        removed = doc.removeItem(id) || removed;
    }
    return removed;
}

/**
 * 能否翻转：有选中项即可（官方翻转钮在位图/矢量都有选中态约束）。
 *
 * @param selection - 选中集。
 * @returns 可翻转为真。
 */
export function canFlipSelection(selection: Selection): boolean {
    return !selection.isEmpty;
}

/**
 * 翻转选中项：以选中项整体 bbox 中心为轴的镜像矩阵叠加到各图元 transform。 多选时整体翻转（bbox 联合中心），与任务书口径一致。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @param axis - 翻转轴向。
 * @returns 是否发生了翻转（无选中项或不可测 bbox 为 false）。
 */
export function flipSelection(doc: VectorDocument, selection: Selection, axis: FlipAxis): boolean {
    if (selection.isEmpty) {
        return false;
    }
    const box = selectionBBox(doc, selection);
    if (box === null) {
        return false;
    }
    const op = flipMatrix(axis, bboxCenter(box));
    for (const id of selection.ids()) {
        const item = doc.getItem(id);
        if (item === null) {
            continue;
        }
        item.setAttribute('transform', transformWithOp(item.getAttribute('transform'), op));
    }
    return true;
}

/**
 * 能否组合：选中项 ≥ 2（对拍官方 shouldShowGroup 的 items.length > 1）。
 *
 * @param selection - 选中集。
 * @returns 可组合为真。
 */
export function canGroupSelection(selection: Selection): boolean {
    return selection.size > 1;
}

/**
 * 组合选中项：新建 <g> 包裹全部选中顶层图元（保持在原层序位置，组内相对顺序不变）。 官方语义：组合后其他全部取消选中、仅新组保持选中。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集（会原地改写为仅含新组 id）。
 * @param createGroup - 组元素工厂（缺省浏览器 createElementNS；测试可注入 mock）。
 * @returns 新组 id；不足两项或无可选元素返回 null。
 */
export function groupSelection(
    doc: VectorDocument,
    selection: Selection,
    createGroup: CreateGroupElement = defaultCreateGroupElement
): string | null {
    const items = selectedItemsInOrder(doc, selection);
    if (items.length < 2) {
        return null;
    }
    const group = createGroup();
    const first = items[0] as Element;
    const groupId = doc.createItem(group, first.getAttribute(ITEM_ID_ATTRIBUTE) ?? undefined);
    for (const item of items) {
        group.appendChild(item);
    }
    selection.replace([groupId]);
    return groupId;
}

/**
 * 能否拆散：任一选中顶层项是带子元素的 <g>（对拍官方 shouldShowUngroup； 文本包壳 item.data.isPGTextItem 本模型暂无，不需要排除）。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 可拆散为真。
 */
export function canUngroupSelection(doc: VectorDocument, selection: Selection): boolean {
    for (const item of selectedItemsInOrder(doc, selection)) {
        if (item.localName === 'g' && item.children.length > 0) {
            return true;
        }
    }
    return false;
}

/**
 * 拆散选中的组：把组的 transform 合并进每个子元素（避免跳位），子元素上移到组的层序位置， 空组移除；非组的选中项保持选中（对拍官方 ungroupSelection
 * 语义，递归=false 只拆一层）。 官方语义：拆散后新 freed 子元素全部选中。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集（会原地改写为拆散后的子元素与未拆项）。
 * @returns 新获得 id 的子元素列表。
 */
export function ungroupSelection(doc: VectorDocument, selection: Selection): string[] {
    const freedIds: string[] = [];
    const keepIds: string[] = [];
    const groups = selectedItemsInOrder(doc, selection);
    for (const group of groups) {
        if (group.localName !== 'g' || group.children.length === 0) {
            keepIds.push(group.getAttribute(ITEM_ID_ATTRIBUTE) ?? NO_ID);
            continue;
        }
        const groupMatrix = parseTransformMatrix(group.getAttribute('transform'));
        const groupId = group.getAttribute(ITEM_ID_ATTRIBUTE) ?? undefined;
        // 先快照子元素列表：appendChild/insertBefore 移动会改变 children 实时序列。
        for (const child of [...group.children]) {
            const merged = multiplyMatrix(
                groupMatrix,
                parseTransformMatrix(child.getAttribute('transform'))
            );
            child.setAttribute('transform', matrixToTransformString(merged));
            // 先移到组的层序位置，再登记新 id（createItem 会覆盖 data-tesslo-id）。
            doc.content.insertBefore(child, group);
            freedIds.push(doc.createItem(child, groupId));
        }
        group.remove();
    }
    selection.replace([...keepIds.filter(id => id !== NO_ID), ...freedIds]);
    return freedIds;
}

/**
 * 剪贴板条目：克隆节点 + 相对选中 bbox 左上角归一后的 transform 矩阵。
 */
interface ClipboardEntry {
    /**
     * 深克隆的图元子树。
     */
    node: Element;
    /**
     * 已含 copy 归一平移的 transform 矩阵（paste 时再叠加粘贴偏移）。
     */
    matrix: AffineMatrix;
}

/**
 * 剪贴板模块状态（进程内；对拍官方 redux clipboard 的 items + pasteOffset）。
 */
const CLIPBOARD: {entries: ClipboardEntry[]; pasteOffset: number} = {
    entries: [],
    pasteOffset: 0
};

/**
 * 能否复制：有选中项即可；无选中时若传入文档且文档非空也可复制 （复制全部语义，对拍官方 copy-paste-hoc.handleCopy 的空选中分支）。
 *
 * @param selection - 选中集。
 * @param doc - 可选文档；传入后无选中按「文档非空即可复制」判定。
 * @returns 可复制为真。
 */
export function canCopySelection(selection: Selection, doc?: VectorDocument): boolean {
    if (!selection.isEmpty) {
        return true;
    }
    return doc !== undefined && doc.items().length > 0;
}

/**
 * 复制到内存剪贴板：有选中项时序列化被选顶层图元；无选中时复制全部顶层图元 （对拍官方 copy-paste-hoc.handleCopy：selectedItems.length === 0 →
 * getAllRootItems()）。 整体 bbox 左上角归一到原点（粘贴时按此基准加偏移），复制把粘贴偏移计数清零。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 是否复制了内容（无可复制内容为 false）。
 */
export function copySelection(doc: VectorDocument, selection: Selection): boolean {
    const items = selection.isEmpty ? doc.items() : selectedItemsInOrder(doc, selection);
    if (items.length === 0) {
        return false;
    }
    const box = selection.isEmpty ? itemsUnionBBox(items) : selectionBBox(doc, selection);
    const entries: ClipboardEntry[] = [];
    for (const item of items) {
        const clone = item.cloneNode(true) as Element;
        const own = parseTransformMatrix(item.getAttribute('transform'));
        // 归一：把选中 bbox 左上角平移到原点（box 为 null 时按不平移处理）。
        const normalize = box === null ? identityMatrix() : translateMatrix(-box.minX, -box.minY);
        entries.push({node: clone, matrix: multiplyMatrix(normalize, own)});
    }
    CLIPBOARD.entries = entries;
    CLIPBOARD.pasteOffset = 0;
    return true;
}

/**
 * 能否粘贴：剪贴板非空（头部粘贴钮可用性）。
 *
 * @returns 可粘贴为真。
 */
export function canPasteSelection(): boolean {
    return CLIPBOARD.entries.length > 0;
}

/**
 * 清空剪贴板并复位粘贴偏移（切造型/切文档时调用，避免跨造型粘贴悬空克隆）。
 */
export function clearClipboard(): void {
    CLIPBOARD.entries = [];
    CLIPBOARD.pasteOffset = 0;
}

/**
 * 粘贴剪贴板：逐条登记为新顶层图元（重新分配 data-tesslo-id），整体相对原位偏移 +10×pasteOffset （每次粘贴递增，对拍官方
 * copy-paste-hoc.handlePaste）。 选中新项与撤销提交由调用方处理。
 *
 * @param doc - 矢量文档。
 * @returns 新粘贴图元的 id 列表（按剪贴板顺序）。
 */
export function pasteSelection(doc: VectorDocument): string[] {
    if (CLIPBOARD.entries.length === 0) {
        return [];
    }
    const offset = translateMatrix(
        PASTE_OFFSET_STEP * (CLIPBOARD.pasteOffset + 1),
        PASTE_OFFSET_STEP * (CLIPBOARD.pasteOffset + 1)
    );
    CLIPBOARD.pasteOffset += 1;
    const ids: string[] = [];
    for (const entry of CLIPBOARD.entries) {
        const clone = entry.node.cloneNode(true) as Element;
        clone.setAttribute(
            'transform',
            matrixToTransformString(multiplyMatrix(offset, entry.matrix))
        );
        ids.push(doc.createItem(clone));
    }
    return ids;
}

/**
 * 路径 d 的规范化命令（解析时折算 H/V/S/T，A 保留原始参数串）。
 */
export interface PathCommand {
    /**
     * 命令种类：M/L/C/Q/Z（H/V/S/T 已折算）；A 表示圆弧透传。
     */
    kind: 'M' | 'L' | 'C' | 'Q' | 'Z' | 'A';
    /**
     * 命令点序列：M/L 1 点；C 3 点（出柄、入柄、终点）；Q 2 点（柄、终点）；A/Z 1/0 点。
     */
    points: Vec2[];
    /**
     * A 命令的原始参数串（rx ry rot largeArc sweep x y），透传保真。
     */
    rawArgs?: string;
}

/**
 * 解析 SVG path `d` 为规范化命令序列（纯函数）。 M 的隐式连续坐标折算为 L；H/V 折算为 L；S/T 折算为 C/Q（按前一命令反射控制点）； A 原样保留（rawArgs）。
 * 数字语法覆盖科学计数与连号负号（SVG path 数字文法）。
 *
 * @param d - Path 的 d 属性值（可空）。
 * @returns 命令序列；无法解析的部分跳过。
 */
export function parsePathCommands(d: string | null | undefined): PathCommand[] {
    if (!d) {
        return [];
    }
    const tokens = d.match(/[MmLlHhVvCcSsQqTtAaZz]|-?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/g) ?? [];
    const commands: PathCommand[] = [];
    let current: Vec2 = [0, 0];
    let subpathStart: Vec2 = [0, 0];
    // 上一命令的 C 第二控制点 / Q 控制点（S/T 反射基准）。
    let lastCubicControl: Vec2 | null = null;
    let lastQuadControl: Vec2 | null = null;
    // M 的后续隐式坐标对接按 L 语义消费（SVG 规范行为）。
    let moveImplicitLinear = false;
    let cursor = 0;
    const nextNumber = (): number => {
        const token = tokens[cursor] as string;
        cursor += 1;
        return Number(token);
    };
    const nextPoint = (relative: boolean): Vec2 => {
        const x = nextNumber();
        const y = nextNumber();
        return relative ? [current[0] + x, current[1] + y] : [x, y];
    };
    while (cursor < tokens.length) {
        const token = tokens[cursor] as string;
        if (token === undefined || !/^[A-Za-z]$/.test(token)) {
            // 无命令字母的裸数字流：跳过（损坏 d 的兜底，避免死循环）。
            cursor += 1;
            continue;
        }
        cursor += 1;
        if (token === 'Z' || token === 'z') {
            commands.push({kind: 'Z', points: []});
            current = subpathStart;
            lastCubicControl = null;
            lastQuadControl = null;
            moveImplicitLinear = false;
            continue;
        }
        const relative = token === token.toLowerCase();
        const upper = token.toUpperCase();
        const isMove = upper === 'M' && !moveImplicitLinear;
        // 参数可能重复出现（同一命令多组坐标）：循环消费直到遇到下一个字母。
        while (cursor < tokens.length && !/^[A-Za-z]$/.test(tokens[cursor] ?? '')) {
            if (upper === 'M' || upper === 'L') {
                // M 的第一对坐标为移动，同一命令内的后续隐式对按 L 折算。
                const asMove = isMove && !moveImplicitLinear;
                const point = nextPoint(relative);
                commands.push({kind: asMove ? 'M' : 'L', points: [point]});
                if (asMove) {
                    subpathStart = point;
                    moveImplicitLinear = true;
                }
                current = point;
                lastCubicControl = null;
                lastQuadControl = null;
                continue;
            }
            if (upper === 'H') {
                const x = relative ? current[0] + nextNumber() : nextNumber();
                const point: Vec2 = [x, current[1]];
                commands.push({kind: 'L', points: [point]});
                current = point;
                lastCubicControl = null;
                lastQuadControl = null;
                continue;
            }
            if (upper === 'V') {
                const y = relative ? current[1] + nextNumber() : nextNumber();
                const point: Vec2 = [current[0], y];
                commands.push({kind: 'L', points: [point]});
                current = point;
                lastCubicControl = null;
                lastQuadControl = null;
                continue;
            }
            if (upper === 'C') {
                const c1 = nextPoint(relative);
                const c2 = nextPoint(relative);
                const end = nextPoint(relative);
                commands.push({kind: 'C', points: [c1, c2, end]});
                current = end;
                lastCubicControl = c2;
                lastQuadControl = null;
                continue;
            }
            if (upper === 'S') {
                const c2 = nextPoint(relative);
                const end = nextPoint(relative);
                // 反射控制点：上一 C 第二控制点关于当前点的镜像；无基准时退化为当前点。
                const c1: Vec2 =
                    lastCubicControl === null
                        ? [current[0], current[1]]
                        : [
                              current[0] * 2 - lastCubicControl[0],
                              current[1] * 2 - lastCubicControl[1]
                          ];
                commands.push({kind: 'C', points: [c1, c2, end]});
                current = end;
                lastCubicControl = c2;
                lastQuadControl = null;
                continue;
            }
            if (upper === 'Q') {
                const control = nextPoint(relative);
                const end = nextPoint(relative);
                commands.push({kind: 'Q', points: [control, end]});
                current = end;
                lastQuadControl = control;
                lastCubicControl = null;
                continue;
            }
            if (upper === 'T') {
                const end = nextPoint(relative);
                // 反射控制点：上一 Q 控制点关于当前点的镜像；无基准时退化为当前点。
                const control: Vec2 =
                    lastQuadControl === null
                        ? [current[0], current[1]]
                        : [
                              current[0] * 2 - lastQuadControl[0],
                              current[1] * 2 - lastQuadControl[1]
                          ];
                commands.push({kind: 'Q', points: [control, end]});
                current = end;
                lastQuadControl = control;
                lastCubicControl = null;
                continue;
            }
            if (upper === 'A') {
                // rx ry rot largeArc sweep x y：终点必为最后两位（绝对/相对）。
                const rx = nextNumber();
                const ry = nextNumber();
                const rotation = nextNumber();
                const largeArc = nextNumber();
                const sweep = nextNumber();
                const rawX = nextNumber();
                const rawY = nextNumber();
                const end: Vec2 = relative ? [current[0] + rawX, current[1] + rawY] : [rawX, rawY];
                commands.push({
                    kind: 'A',
                    points: [end],
                    rawArgs: `${rx} ${ry} ${rotation} ${largeArc} ${sweep} ${rawX} ${rawY}`
                });
                current = end;
                lastCubicControl = null;
                lastQuadControl = null;
                continue;
            }
            // 未知命令字母（不应发生）：退出参数消费循环。
            break;
        }
        moveImplicitLinear = false;
    }
    return commands;
}

/**
 * 把规范化命令序列回写为 path `d`（纯函数；A 用原始参数透传）。
 *
 * @param commands - 命令序列。
 * @returns D 属性值。
 */
export function serializePathCommands(commands: readonly PathCommand[]): string {
    const parts: string[] = [];
    for (const command of commands) {
        if (command.kind === 'Z') {
            parts.push('Z');
            continue;
        }
        if (command.kind === 'A') {
            parts.push(`A ${command.rawArgs ?? '0 0 0 0 0 0 0'}`);
            continue;
        }
        const coords = command.points.map(
            point => `${roundCoord(point[0])} ${roundCoord(point[1])}`
        );
        parts.push(`${command.kind} ${coords.join(' ')}`);
    }
    return parts.join(' ');
}

/**
 * 坐标数字格式化（d 回写用，4 位小数去尾零）。
 *
 * @param value - 原始数值。
 * @returns 数字字符串。
 */
function roundCoord(value: number): string {
    const fixed = value.toFixed(4).replace(/\.?0+$/, '');
    return fixed === '-0' ? '0' : fixed;
}

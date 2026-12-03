// 矢量模式几何库：2×3 仿射矩阵、包围盒、8 手柄变换与画板单位换算。
//
// 纯函数模块（零 DOM），node:test 直接跑；SVG DOM 操作在 vector/document.ts。
// 语义对拍官方 scratch-paint：SVG 艺术板 480×360（master helper/view.js:12-16），
// 导出旋转中心 = 画板中心 − 内容原点（master hocs/update-image-hoc.jsx:142-151）。

/**
 * 2×3 仿射矩阵（列主序 a-f，与 SVG `transform="matrix(...)"` 约定一致）。
 */
export interface AffineMatrix {
    /**
     * X 轴缩放/旋转分量。
     */
    a: number;
    /**
     * Y 轴剪切/旋转分量。
     */
    b: number;
    /**
     * X 轴剪切/旋转分量。
     */
    c: number;
    /**
     * Y 轴缩放/旋转分量。
     */
    d: number;
    /**
     * X 平移。
     */
    e: number;
    /**
     * Y 平移。
     */
    f: number;
}

/**
 * 二维点（数组形式，便于点列批量变换）。
 */
export type Vec2 = [number, number];

/**
 * 轴对齐包围盒（AABB）。
 */
export interface BBox {
    /**
     * 左边界。
     */
    minX: number;
    /**
     * 上边界。
     */
    minY: number;
    /**
     * 右边界。
     */
    maxX: number;
    /**
     * 下边界。
     */
    maxY: number;
}

/**
 * 导入变换的已知条件（素材坐标系 → 480×360 画板坐标）。
 */
export interface ImportPlacement {
    /**
     * 素材 viewBox 原点 X（无 viewBox 时为 0）。
     */
    viewBoxX: number;
    /**
     * 素材 viewBox 原点 Y（无 viewBox 时为 0）。
     */
    viewBoxY: number;
    /**
     * 造型 JSON 的 rotationCenterX（图片像素单位；缺省按 0 处理）。
     */
    rotationCenterX: number;
    /**
     * 造型 JSON 的 rotationCenterY（图片像素单位；缺省按 0 处理）。
     */
    rotationCenterY: number;
    /**
     * 位图分辨率（素材像素 / 该值 = 画板逻辑单位）。
     */
    bitmapResolution: number;
}

/**
 * 手柄拖拽的计算结果：变换矩阵 + 实际缩放系数 + 支点。
 */
export interface HandleDragResult {
    /**
     * 应作用到图元上的仿射矩阵。
     */
    matrix: AffineMatrix;
    /**
     * X 轴缩放系数（单轴手柄恒为 1）。
     */
    sx: number;
    /**
     * Y 轴缩放系数（单轴手柄恒为 1）。
     */
    sy: number;
    /**
     * 缩放/旋转支点（对侧手柄）。
     */
    pivot: Vec2;
}

/**
 * 矩阵求逆的判定阈值：行列式绝对值低于它视为不可逆（塌缩变换）。
 */
const INVERT_DET_EPSILON = 1e-12;

/**
 * 手柄拖拽中除零保护：支点到被拖手柄距离为 0 时用它替代。
 */
const HANDLE_DIVISION_GUARD = 1e-6;

/**
 * SVG 艺术板宽（官方 SVG_ART_BOARD_WIDTH，master helper/view.js:12-16）。
 */
export const ARTBOARD_WIDTH = 480;

/**
 * SVG 艺术板高（官方 SVG_ART_BOARD_HEIGHT）。
 */
export const ARTBOARD_HEIGHT = 360;

/**
 * 画板中心（旋转中心换算的基准点）。
 */
export const ARTBOARD_CENTER: Vec2 = [ARTBOARD_WIDTH / 2, ARTBOARD_HEIGHT / 2];

/**
 * 选中框手柄总数：4 角 + 4 边中点（官方 bounding-box-tool 的 8 锚点模型）。
 */
export const HANDLE_COUNT = 8;

/**
 * 手柄序号：西北角。
 */
export const HANDLE_NW = 0;
/**
 * 手柄序号：北边中点。
 */
export const HANDLE_N = 1;
/**
 * 手柄序号：东北角。
 */
export const HANDLE_NE = 2;
/**
 * 手柄序号：东边中点。
 */
export const HANDLE_E = 3;
/**
 * 手柄序号：东南角。
 */
export const HANDLE_SE = 4;
/**
 * 手柄序号：南边中点。
 */
export const HANDLE_S = 5;
/**
 * 手柄序号：西南角。
 */
export const HANDLE_SW = 6;
/**
 * 手柄序号：西边中点。
 */
export const HANDLE_W = 7;

/**
 * 数值格式化保留的小数位上限（序列化用，足够精度且避免浮点尾巴）。
 */
const NUMBER_DECIMALS = 4;

/**
 * 恒等矩阵。
 *
 * @returns 单位矩阵。
 */
export function identityMatrix(): AffineMatrix {
    return {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0};
}

/**
 * 矩阵乘法：`multiplyMatrix(m, n)` 等价于先应用 n 再应用 m（与 SVG transform 列表同序）。
 *
 * @param m - 外层矩阵。
 * @param n - 内层矩阵。
 * @returns 乘积矩阵。
 */
export function multiplyMatrix(m: AffineMatrix, n: AffineMatrix): AffineMatrix {
    return {
        a: m.a * n.a + m.c * n.b,
        b: m.b * n.a + m.d * n.b,
        c: m.a * n.c + m.c * n.d,
        d: m.b * n.c + m.d * n.d,
        e: m.a * n.e + m.c * n.f + m.e,
        f: m.b * n.e + m.d * n.f + m.f
    };
}

/**
 * 依序组合多个矩阵（先乘先应用，与 transform 属性从左到右的语义一致）。
 *
 * @param matrices - 从左到右依次应用的矩阵。
 * @returns 组合后的矩阵。
 */
export function composeMatrices(...matrices: AffineMatrix[]): AffineMatrix {
    return matrices.reduce((acc, item) => multiplyMatrix(acc, item), identityMatrix());
}

/**
 * 矩阵作用于点。
 *
 * @param m - 仿射矩阵。
 * @param point - 待变换点。
 * @returns 变换后的点。
 */
export function applyPoint(m: AffineMatrix, point: Vec2): Vec2 {
    return [m.a * point[0] + m.c * point[1] + m.e, m.b * point[0] + m.d * point[1] + m.f];
}

/**
 * 矩阵作用于包围盒（取四角变换后的包络；旋转后 AABB 会变大，属正常现象）。
 *
 * @param m - 仿射矩阵。
 * @param box - 原包围盒。
 * @returns 变换后的新包围盒。
 */
export function applyToBBox(m: AffineMatrix, box: BBox): BBox {
    const corners: Vec2[] = [
        [box.minX, box.minY],
        [box.maxX, box.minY],
        [box.maxX, box.maxY],
        [box.minX, box.maxY]
    ];
    return bboxOfPoints(corners.map(corner => applyPoint(m, corner))) as BBox;
}

/**
 * 矩阵求逆；行列式为 0（塌缩变换）返回 null。
 *
 * @param m - 待求逆矩阵。
 * @returns 逆矩阵，不可逆时为 null。
 */
export function invertMatrix(m: AffineMatrix): AffineMatrix | null {
    const det = m.a * m.d - m.b * m.c;
    if (Math.abs(det) < INVERT_DET_EPSILON) {
        return null;
    }
    return {
        a: m.d / det,
        b: -m.b / det,
        c: -m.c / det,
        d: m.a / det,
        e: (m.c * m.f - m.d * m.e) / det,
        f: (m.b * m.e - m.a * m.f) / det
    };
}

/**
 * 平移矩阵。
 *
 * @param x - X 平移量。
 * @param y - Y 平移量。
 * @returns 平移矩阵。
 */
export function translateMatrix(x: number, y: number): AffineMatrix {
    return {a: 1, b: 0, c: 0, d: 1, e: x, f: y};
}

/**
 * 缩放矩阵。
 *
 * @param sx - X 缩放。
 * @param sy - Y 缩放。
 * @returns 缩放矩阵。
 */
export function scaleMatrix(sx: number, sy: number): AffineMatrix {
    return {a: sx, b: 0, c: 0, d: sy, e: 0, f: 0};
}

/**
 * 绕原点旋转（角度制，SVG y 轴向下的屏幕坐标系）。
 *
 * @param degrees - 旋转角度（度）。
 * @returns 旋转矩阵。
 */
export function rotateMatrix(degrees: number): AffineMatrix {
    const radians = (degrees * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    return {a: cos, b: sin, c: -sin, d: cos, e: 0, f: 0};
}

/**
 * 绕指定点缩放。
 *
 * @param sx - X 缩放。
 * @param sy - Y 缩放。
 * @param px - 支点 X。
 * @param py - 支点 Y。
 * @returns 绕支点缩放的矩阵。
 */
export function scaleAboutPoint(sx: number, sy: number, px: number, py: number): AffineMatrix {
    return composeMatrices(translateMatrix(px, py), scaleMatrix(sx, sy), translateMatrix(-px, -py));
}

/**
 * 绕指定点旋转（角度制）。
 *
 * @param degrees - 旋转角度（度）。
 * @param px - 支点 X。
 * @param py - 支点 Y。
 * @returns 绕支点旋转的矩阵。
 */
export function rotateAboutPoint(degrees: number, px: number, py: number): AffineMatrix {
    return composeMatrices(
        translateMatrix(px, py),
        rotateMatrix(degrees),
        translateMatrix(-px, -py)
    );
}

/**
 * 格式化数值用于 SVG 属性：最多 4 位小数，去掉尾随零与 `-0`。
 *
 * @param value - 原始数值。
 * @returns 可写入 SVG 属性的字符串。
 */
export function formatSvgNumber(value: number): string {
    const fixed = value.toFixed(NUMBER_DECIMALS);
    const trimmed = fixed.replace(/\.?0+$/, '');
    if (trimmed === '-0' || trimmed === '') {
        return '0';
    }
    return trimmed;
}

/**
 * 矩阵序列化为 SVG `matrix(...)` transform 片段。
 *
 * @param m - 仿射矩阵。
 * @returns Transform 属性值。
 */
export function matrixToTransformString(m: AffineMatrix): string {
    const values = [m.a, m.b, m.c, m.d, m.e, m.f].map(formatSvgNumber);
    return `matrix(${values.join(' ')})`;
}

/**
 * 解析 SVG transform 属性为矩阵（支持 matrix/translate/scale/rotate/skewX/skewY）。
 * 只处理绝对量；浏览器渲染端同类函数足够覆盖自绘与导出的图元。
 *
 * @param value - Transform 属性原文（可为 null/空）。
 * @returns 组合后的矩阵；无法解析的部分按恒等处理。
 */
export function parseTransformMatrix(value: string | null | undefined): AffineMatrix {
    if (!value) {
        return identityMatrix();
    }
    // 函数调用以字母开头，参数与逗号、括号紧随其后；逐个匹配避免嵌套歧义。
    const calls = value.match(/[a-zA-Z]+\s*\([^)]*\)/g) ?? [];
    let result = identityMatrix();
    for (const call of calls) {
        const nameMatch = call.match(/^[a-zA-Z]+/);
        const argMatch = call.match(/\(([^)]*)\)/);
        if (nameMatch === null || argMatch === null) {
            continue;
        }
        const name = nameMatch[0];
        const args = (argMatch[1] ?? '')
            .split(/[\s,]+/)
            .filter(entry => entry.length > 0)
            .map(entry => Number(entry));
        if (args.some(entry => Number.isNaN(entry))) {
            continue;
        }
        result = multiplyMatrix(result, singleTransform(name, args));
    }
    return result;
}

/**
 * 单个 transform 函数 → 矩阵（parseTransformMatrix 的分支表）。
 *
 * @param name - 函数名（小写归一后比较）。
 * @param args - 数值参数列表。
 * @returns 对应矩阵；未知函数返回恒等。
 */
function singleTransform(name: string, args: number[]): AffineMatrix {
    const kind = name.toLowerCase();
    if (kind === 'matrix' && args.length >= 6) {
        return {
            a: args[0] ?? 1,
            b: args[1] ?? 0,
            c: args[2] ?? 0,
            d: args[3] ?? 1,
            e: args[4] ?? 0,
            f: args[5] ?? 0
        };
    }
    if (kind === 'translate' && args.length >= 2) {
        return translateMatrix(args[0] ?? 0, args[1] ?? 0);
    }
    if (kind === 'translate' && args.length === 1) {
        return translateMatrix(args[0] ?? 0, 0);
    }
    if (kind === 'scale' && args.length >= 2) {
        return scaleMatrix(args[0] ?? 1, args[1] ?? 1);
    }
    if (kind === 'scale' && args.length === 1) {
        const uniform = args[0] ?? 1;
        return scaleMatrix(uniform, uniform);
    }
    if (kind === 'rotate' && args.length >= 3) {
        return rotateAboutPoint(args[0] ?? 0, args[1] ?? 0, args[2] ?? 0);
    }
    if (kind === 'rotate' && args.length >= 1) {
        return rotateMatrix(args[0] ?? 0);
    }
    // skewX(a) = matrix(1 0 tan(a) 1 0 0)，skewY(a) = matrix(1 tan(a) 0 1 0 0)；
    // Inkscape/Illustrator 导出的素材常见 skew，按恒等处理会让内容错位。
    if (kind === 'skewx' && args.length >= 1) {
        return skewMatrixX(args[0] ?? 0);
    }
    if (kind === 'skewy' && args.length >= 1) {
        return skewMatrixY(args[0] ?? 0);
    }
    return identityMatrix();
}

/**
 * X 轴斜切矩阵（角度制）：竖直线向 X 方向倾斜。
 *
 * @param degrees - 斜切角度（度）。
 * @returns 斜切矩阵。
 */
export function skewMatrixX(degrees: number): AffineMatrix {
    return {a: 1, b: 0, c: Math.tan((degrees * Math.PI) / 180), d: 1, e: 0, f: 0};
}

/**
 * Y 轴斜切矩阵（角度制）：水平线向 Y 方向倾斜。
 *
 * @param degrees - 斜切角度（度）。
 * @returns 斜切矩阵。
 */
export function skewMatrixY(degrees: number): AffineMatrix {
    return {a: 1, b: Math.tan((degrees * Math.PI) / 180), c: 0, d: 1, e: 0, f: 0};
}

/**
 * 点列包围盒；空点列返回 null。
 *
 * @param points - 点列。
 * @returns 包围盒或 null。
 */
export function bboxOfPoints(points: readonly Vec2[]): BBox | null {
    if (points.length === 0) {
        return null;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [x, y] of points) {
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
    }
    return {minX, minY, maxX, maxY};
}

/**
 * 包围盒并集（任一为 null 按缺席处理，都为 null 返回 null）。
 *
 * @param a - 包围盒 A。
 * @param b - 包围盒 B。
 * @returns 并集包围盒。
 */
export function unionBBox(a: BBox | null, b: BBox | null): BBox | null {
    if (a === null) {
        return b;
    }
    if (b === null) {
        return a;
    }
    return {
        minX: Math.min(a.minX, b.minX),
        minY: Math.min(a.minY, b.minY),
        maxX: Math.max(a.maxX, b.maxX),
        maxY: Math.max(a.maxY, b.maxY)
    };
}

/**
 * 包围盒尺寸。
 *
 * @param box - 包围盒。
 * @returns 宽高。
 */
export function bboxSize(box: BBox): Vec2 {
    return [box.maxX - box.minX, box.maxY - box.minY];
}

/**
 * 包围盒中心。
 *
 * @param box - 包围盒。
 * @returns 中心点。
 */
export function bboxCenter(box: BBox): Vec2 {
    return [(box.minX + box.maxX) / 2, (box.minY + box.maxY) / 2];
}

/**
 * 包围盒是否为空（宽或高为 0）。
 *
 * @param box - 包围盒。
 * @returns 宽高任一为 0 时为真。
 */
export function bboxIsEmpty(box: BBox): boolean {
    return box.maxX - box.minX <= 0 || box.maxY - box.minY <= 0;
}

/**
 * 点是否落在包围盒内（含边界）。
 *
 * @param box - 包围盒。
 * @param point - 查询点。
 * @returns 在盒内（含边界）为真。
 */
export function bboxContainsPoint(box: BBox, point: Vec2): boolean {
    return (
        point[0] >= box.minX && point[0] <= box.maxX && point[1] >= box.minY && point[1] <= box.maxY
    );
}

/**
 * 偶奇规则（even-odd）点在多边形内判定：射线向 +X，统计穿越边界的次数。 `isPointInFill` 不可用时的填充命中兜底（fill-tool），纯函数可单测。
 *
 * @param point - 查询点。
 * @param polygon - 多边形顶点（按序；不要求闭合，首尾自动衔接）。
 * @returns 奇数次穿越（在内部）为真。
 */
export function pointInPolygonEvenOdd(point: Vec2, polygon: readonly Vec2[]): boolean {
    if (polygon.length < 3) {
        return false;
    }
    let crossings = 0;
    for (let i = 0; i < polygon.length; i += 1) {
        const a = polygon[i] as Vec2;
        const b = polygon[(i + 1) % polygon.length] as Vec2;
        // 只统计起点在射线下方、终点在上方（或反向）的边，交点严格在点的右侧。
        const [x, y] = point;
        const crossesY = a[1] > y !== b[1] > y;
        if (!crossesY) {
            continue;
        }
        const intersectX = a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]);
        if (intersectX > x) {
            crossings += 1;
        }
    }
    return crossings % 2 === 1;
}

/**
 * 选中框的 8 个手柄坐标：顺序 NW、N、NE、E、SE、S、SW、W。
 *
 * 坑（spike-1 实跑结论）：旋转 45° 后 AABB 变大是正常现象——手柄框必须按 变换后的实际包围盒逐帧重算（先 applyToBBox 再取手柄），不能缓存旋转前的框。
 *
 * @param box - 内容包围盒（画板坐标）。
 * @returns 8 个手柄点。
 */
export function selectionHandlePoints(box: BBox): Vec2[] {
    const centerX = (box.minX + box.maxX) / 2;
    const centerY = (box.minY + box.maxY) / 2;
    return [
        [box.minX, box.minY],
        [centerX, box.minY],
        [box.maxX, box.minY],
        [box.maxX, centerY],
        [box.maxX, box.maxY],
        [centerX, box.maxY],
        [box.minX, box.maxY],
        [box.minX, centerY]
    ];
}

/**
 * 8 手柄拖拽 → 变换矩阵：角手柄对对侧支点缩放（默认等比），边手柄单轴缩放。 官方行为对拍：角手柄默认等比（scale-tool.js:121-125），对侧点为支点。
 *
 * @param box - 拖拽开始时的内容包围盒。
 * @param handleIndex - 手柄序号（selectionHandlePoints 顺序）。
 * @param target - 拖拽目标点（画板坐标）。
 * @param keepRatio - 角手柄是否锁定等比（默认等比，对齐官方）。
 * @returns 缩放矩阵与实际系数。
 */
export function handleDragMatrix(
    box: BBox,
    handleIndex: number,
    target: Vec2,
    keepRatio = true
): HandleDragResult {
    const handles = selectionHandlePoints(box);
    const clampedIndex = ((handleIndex % HANDLE_COUNT) + HANDLE_COUNT) % HANDLE_COUNT;
    const pivotIndex = (clampedIndex + HANDLE_COUNT / 2) % HANDLE_COUNT;
    const [pivotX, pivotY] = handles[pivotIndex] as Vec2;
    const [handleX, handleY] = handles[clampedIndex] as Vec2;
    const pivot: Vec2 = [pivotX, pivotY];

    // 分母保护：零宽/高框退化为常数缩放，避免 Infinity。
    const dx = handleX - pivotX || HANDLE_DIVISION_GUARD;
    const dy = handleY - pivotY || HANDLE_DIVISION_GUARD;
    let sx = (target[0] - pivotX) / dx;
    let sy = (target[1] - pivotY) / dy;

    const isCorner = clampedIndex % 2 === 0;
    if (!isCorner) {
        // 边手柄只动单轴，另一轴锁 1，防止对称轴被误拉。
        if (clampedIndex === HANDLE_N || clampedIndex === HANDLE_S) {
            sx = 1;
        } else {
            sy = 1;
        }
    } else if (keepRatio) {
        // 角手柄等比：取绝对值较大的一轴，保留各自方向（允许翻转到负值）。
        const uniform = Math.max(Math.abs(sx), Math.abs(sy));
        sx = uniform * Math.sign(sx || 1);
        sy = uniform * Math.sign(sy || 1);
    }
    return {matrix: scaleAboutPoint(sx, sy, pivotX, pivotY), sx, sy, pivot};
}

/**
 * 素材坐标 → 画板坐标的导入矩阵（含 bitmapResolution 与 viewBox 偏移补偿）。
 *
 * 口径依据（与本仓库渲染端同口径）：
 *
 * - `apps/ui/src/stage/project-skins.ts:185`：`resolution = costume.bitmapResolution ?? 1`， 皮肤
 *   rotationCenterX/Y 原样保存（图片像素单位，project-skins.ts:231-243）；
 * - `apps/ui/src/stage/canvas-renderer.ts:325` 与 `webgl-renderer.ts:321`：绘制缩放 = `1 /
 *   bitmapResolution`，锚点偏移 `-rotationCenter * (1 / bitmapResolution)`；
 * - SVG 按固有尺寸栅格化（project-skins.ts:170-176 measureSvg），故「图片像素 = SVG 用户 坐标 − viewBox 原点」，逻辑单位 = 图片像素 /
 *   bitmapResolution。
 *
 * 因此内容点 p 的画板坐标 = (p − viewBox原点 − rotationCenter) / bitmapResolution + (240,180)， 展开为矩阵
 * `translate(240,180) ∘ translate(−vx−rcx, −vy−rcy) ∘ scale(1/br)`。 官方对照：paper-canvas.jsx:290-294 在
 * 2x 内部空间做 CENTER − rotationPoint×2 的平移， 1x 等效式与本式在 `viewBox 原点为 0` 时一致；官方额外减 viewBox 原点源于 paper
 * 导入时 已按 viewBox 归一内容坐标（paper-canvas.jsx:204-212 注释），本渲染端不做归一，故显式补偿。
 *
 * @param placement - 素材与旋转中心信息。
 * @returns 可直接写到图元 transform 属性的矩阵。
 */
export function computeImportTransform(placement: ImportPlacement): AffineMatrix {
    const br = placement.bitmapResolution > 0 ? placement.bitmapResolution : 1;
    // 应用顺序（从右到左）：先减去 viewBox 原点与旋转中心，再按 1/br 缩放进逻辑单位，
    // 最后平移到画板中心；展开后 e = 240 − (vx+rcx)/br。
    return composeMatrices(
        translateMatrix(ARTBOARD_CENTER[0], ARTBOARD_CENTER[1]),
        scaleMatrix(1 / br, 1 / br),
        translateMatrix(
            -(placement.viewBoxX + placement.rotationCenterX),
            -(placement.viewBoxY + placement.rotationCenterY)
        )
    );
}

/**
 * 内容包围盒 → 导出旋转中心：(240 − minX, 180 − minY)；空内容按官方特判返回 (0, 0) （即画板中心语义，master
 * hocs/update-image-hoc.jsx:142-151 的注释行为）。
 *
 * @param box - 内容包围盒；null 表示无内容。
 * @returns 旋转中心 [x, y]。
 */
export function computeRotationCenterFromBBox(box: BBox | null): Vec2 {
    if (box === null || bboxIsEmpty(box)) {
        return [0, 0];
    }
    return [ARTBOARD_CENTER[0] - box.minX, ARTBOARD_CENTER[1] - box.minY];
}

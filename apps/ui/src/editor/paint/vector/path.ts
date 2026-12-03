// 矢量路径库：笔迹平滑（间距过滤 + RDP 抽稀 + Catmull-Rom → 三次贝塞尔）与
// 折线求交/分割的基础工具（供后续画笔与橡皮工具使用）。
//
// 纯函数模块（零 DOM），node:test 直接跑。
// 小样来源 /tmp/tesslo-parity/vector-spike/spike-2 / spike-3，两个实跑踩过的坑
// 已固化为默认行为并有单测锁定：
// 1) 共线退化：擦迹与目标线段共线时分母为 0，按「平行无交点」处理，上层用
//    「段落在擦除带内即被擦」兜底（segmentIntersect 返回 null）；
// 2) 短碎片误判：切口端点必然贴着擦迹，「中点启发式」会把短碎片整体误删，
//    因此带内判定用「弧长占比」而不是中点（pieceInsideStrokeRatio）。

/**
 * 二维点（与 geometry.ts 的 Vec2 同形，这里单独声明避免路径模块反向依赖几何模块）。
 */
export type PathPoint = [number, number];

/**
 * 单个线段交点的参数化结果。
 */
export interface SegmentHit {
    /**
     * 第一条线段上的参数（0..1）。
     */
    t: number;
    /**
     * 第二条线段上的参数（0..1）。
     */
    u: number;
    /**
     * 交点坐标。
     */
    point: PathPoint;
}

/**
 * 折线切割的单个碎片。
 */
export interface PolylinePiece {
    /**
     * 碎片顶点（至少 2 个点）。
     */
    points: PathPoint[];
    /**
     * 碎片在原折线上的起点弧长（便于上层做保留排序）。
     */
    startLength: number;
}

/**
 * 分割判定阈值：交点参数与 0/1 的距离小于它视为同一个切点。
 */
const CUT_EPSILON = 1e-9;

/**
 * 平行/共线判定的分母阈值（spike-3 坑 1：|den| 过小按平行处理）。
 */
const PARALLEL_EPSILON = 1e-12;

/**
 * RDP 默认容差基准（画板单位，画布 zoom=1 时口径）。 spike-2 实测 1.2 在 480×360 画板上与 paper `path.simplify(2)` 视觉接近。
 */
export const STROKE_EPSILON_BASE = 1.2;

/**
 * 笔迹采样最小间距（画板单位）：指针事件间距低于它的点直接丢弃。
 */
export const STROKE_MIN_STEP = 2;

/**
 * 求折线总长度。
 *
 * @param points - 折线顶点。
 * @returns 相邻点距离之和。
 */
export function polylineLength(points: readonly PathPoint[]): number {
    let total = 0;
    for (let i = 1; i < points.length; i += 1) {
        const a = points[i - 1] as PathPoint;
        const b = points[i] as PathPoint;
        total += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
    return total;
}

/**
 * 按最小间距过滤笔迹采样点（保留首点；指针 60-120Hz 场景先按步长抽稀）。
 *
 * @param points - 原始采样点。
 * @param minStep - 最小间距（画板单位）。
 * @returns 过滤后的点列；空输入返回空数组。
 */
export function filterByMinStep(
    points: readonly PathPoint[],
    minStep = STROKE_MIN_STEP
): PathPoint[] {
    if (points.length === 0) {
        return [];
    }
    const kept: PathPoint[] = [points[0] as PathPoint];
    for (const point of points) {
        const last = kept[kept.length - 1] as PathPoint;
        if (Math.hypot(point[0] - last[0], point[1] - last[1]) >= minStep) {
            kept.push(point);
        }
    }
    return kept;
}

/**
 * RDP 容差随画布缩放换算：ε 需按 zoom 反比放大，否则缩小画布时笔迹被过度抽稀 （spike-2 坑 2：指针坐标换算进画板单位后，zoom 越小同屏噪声的画板振幅越大）。
 *
 * @param zoom - 画布缩放（1 = 画板单位与屏幕像素 1:1）。
 * @returns RDP 容差（画板单位）。
 */
export function strokeEpsilon(zoom: number): number {
    const safeZoom = zoom > 0 ? zoom : 1;
    return STROKE_EPSILON_BASE / safeZoom;
}

/**
 * Ramer-Douglas-Peucker 抽稀：保留首尾点，按「离弦最大距离 > ε」递归保留转折点。 迭代实现（显式栈），避免长笔迹爆调用栈。
 *
 * @param points - 折线顶点。
 * @param epsilon - 容差（画板单位，建议 strokeEpsilon(zoom)）。
 * @returns 抽稀后的点列（至少保留首尾两点）。
 */
export function rdpSimplify(points: readonly PathPoint[], epsilon: number): PathPoint[] {
    if (points.length < 3) {
        return [...points];
    }
    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    const stack: Array<[number, number]> = [[0, points.length - 1]];
    while (stack.length > 0) {
        const [start, end] = stack.pop() as [number, number];
        const a = points[start] as PathPoint;
        const b = points[end] as PathPoint;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy;
        let maxDist = 0;
        let maxIndex = -1;
        for (let i = start + 1; i < end; i += 1) {
            const p = points[i] as PathPoint;
            // 点到弦的垂距；弦长为 0（首尾重合）时退化为到端点的距离。
            const dist =
                len2 === 0
                    ? Math.hypot(p[0] - a[0], p[1] - a[1])
                    : Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / Math.sqrt(len2);
            if (dist > maxDist) {
                maxDist = dist;
                maxIndex = i;
            }
        }
        if (maxDist > epsilon && maxIndex > 0) {
            keep[maxIndex] = 1;
            stack.push([start, maxIndex], [maxIndex, end]);
        }
    }
    const kept: PathPoint[] = [];
    for (let i = 0; i < points.length; i += 1) {
        if (keep[i] === 1) {
            kept.push(points[i] as PathPoint);
        }
    }
    return kept;
}

/**
 * Catmull-Rom（张力 0.5）插值转三次贝塞尔 `d` 字符串：曲线过每个输入点， 首尾点保持不动（与 paper `simplify` 的拟合不过点有细微差别，见 spike-2 坑
 * 1）。 输出按 2 位小数格式化，供 `<path d>` 直接使用。
 *
 * @param points - 控制点列（至少 2 个）。
 * @param closed - 是否闭合（末尾补 Z，首尾按环接续）。
 * @returns Path `d` 字符串；点不足返回空串。
 */
export function catmullRomToPathD(points: readonly PathPoint[], closed = false): string {
    const n = points.length;
    if (n < 2) {
        return '';
    }
    const at = (index: number): PathPoint => {
        if (closed) {
            return points[((index % n) + n) % n] as PathPoint;
        }
        return points[Math.max(0, Math.min(n - 1, index))] as PathPoint;
    };
    let d = `M ${format(at(0))}`;
    for (let i = 0; i < n - 1; i += 1) {
        const p0 = at(i - 1);
        const p1 = at(i);
        const p2 = at(i + 1);
        const p3 = at(i + 2);
        // Catmull-Rom → Bézier 控制点：相邻差分 / 6（张力 0.5 的标准推导）。
        const c1: PathPoint = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
        const c2: PathPoint = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
        d += ` C ${format(c1)} ${format(c2)} ${format(p2)}`;
    }
    return closed ? `${d} Z` : d;
}

/**
 * 点格式化为 path 坐标（2 位小数，去掉尾随零）。
 *
 * @param point - 点。
 * @returns "x y" 字符串。
 */
function format(point: PathPoint): string {
    const x = trim(point[0]);
    const y = trim(point[1]);
    return `${x} ${y}`;
}

/**
 * 数值截断到 2 位小数并去掉尾随零。
 *
 * @param value - 原始数值。
 * @returns 数字字符串。
 */
function trim(value: number): string {
    const fixed = value.toFixed(2).replace(/\.?0+$/, '');
    return fixed === '-0' ? '0' : fixed;
}

/**
 * 两线段相交判定（参数法）：平行/共线（分母近 0）返回 null； 交点越界（t/u 不在 0..1）返回 null。 坑说明（spike-3 坑
 * 1）：真实手绘极少精确共线，但共线重叠时本函数不产生交点， 橡皮工具需用 pieceInsideStrokeRatio 的「带内即被擦」兜底。
 *
 * @param a1 - 线段 A 起点。
 * @param a2 - 线段 A 终点。
 * @param b1 - 线段 B 起点。
 * @param b2 - 线段 B 终点。
 * @returns 交点与参数；无交为 null。
 */
export function segmentIntersect(
    a1: PathPoint,
    a2: PathPoint,
    b1: PathPoint,
    b2: PathPoint
): SegmentHit | null {
    const den = (a2[0] - a1[0]) * (b2[1] - b1[1]) - (a2[1] - a1[1]) * (b2[0] - b1[0]);
    if (Math.abs(den) < PARALLEL_EPSILON) {
        return null;
    }
    const t = ((b1[0] - a1[0]) * (b2[1] - b1[1]) - (b1[1] - a1[1]) * (b2[0] - b1[0])) / den;
    const u = ((b1[0] - a1[0]) * (a2[1] - a1[1]) - (b1[1] - a1[1]) * (a2[0] - a1[0])) / den;
    if (t < -CUT_EPSILON || t > 1 + CUT_EPSILON || u < -CUT_EPSILON || u > 1 + CUT_EPSILON) {
        return null;
    }
    return {
        t,
        u,
        point: [a1[0] + t * (a2[0] - a1[0]), a1[1] + t * (a2[1] - a1[1])]
    };
}

/**
 * 求点到折线的最短距离（逐段投影 clamp 到 0..1）。
 *
 * @param point - 查询点。
 * @param polyline - 折线顶点。
 * @returns 最短距离；空折线返回 Infinity。
 */
export function distanceToPolyline(point: PathPoint, polyline: readonly PathPoint[]): number {
    let best = Infinity;
    for (let i = 1; i < polyline.length; i += 1) {
        const a = polyline[i - 1] as PathPoint;
        const b = polyline[i] as PathPoint;
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len2 = dx * dx + dy * dy;
        let t = len2 === 0 ? 0 : ((point[0] - a[0]) * dx + (point[1] - a[1]) * dy) / len2;
        t = Math.max(0, Math.min(1, t));
        best = Math.min(best, Math.hypot(point[0] - (a[0] + t * dx), point[1] - (a[1] + t * dy)));
    }
    return best;
}

/**
 * 按擦除轨迹分割折线：在所有交点处切片，返回按原顺序排列的碎片。 只支持开放折线；闭合填充形的部分擦除需要布尔减法，不在本模块射程（spike-3 结论）。
 *
 * @param polyline - 被切折线。
 * @param stroke - 擦除轨迹折线。
 * @returns 碎片列表（每片至少 2 点）；无交点时返回整条折线为唯一碎片。
 */
export function splitPolylineByStroke(
    polyline: readonly PathPoint[],
    stroke: readonly PathPoint[]
): PolylinePiece[] {
    if (polyline.length < 2) {
        return [];
    }
    // 收集切点并按 (段序, 段内参数) 排序，保证碎片沿弧长方向依次生成。
    const cuts: Array<{seg: number; t: number}> = [];
    for (let i = 1; i < polyline.length; i += 1) {
        for (let j = 1; j < stroke.length; j += 1) {
            const hit = segmentIntersect(
                polyline[i - 1] as PathPoint,
                polyline[i] as PathPoint,
                stroke[j - 1] as PathPoint,
                stroke[j] as PathPoint
            );
            if (hit !== null) {
                cuts.push({seg: i - 1, t: hit.t});
            }
        }
    }
    cuts.sort((a, b) => a.seg - b.seg || a.t - b.t);

    const pieces: PolylinePiece[] = [];
    let current: PathPoint[] = [polyline[0] as PathPoint];
    let startLength = 0;
    let consumedLength = 0;
    let cursorSeg = 0;
    for (const cut of cuts) {
        // 补齐切点所在段之前的整段，并累计弧长。
        while (cursorSeg < cut.seg) {
            const a = polyline[cursorSeg] as PathPoint;
            const b = polyline[cursorSeg + 1] as PathPoint;
            current.push(b);
            consumedLength += Math.hypot(b[0] - a[0], b[1] - a[1]);
            cursorSeg += 1;
        }
        const a = polyline[cut.seg] as PathPoint;
        const b = polyline[cut.seg + 1] as PathPoint;
        const cutPoint: PathPoint = [a[0] + cut.t * (b[0] - a[0]), a[1] + cut.t * (b[1] - a[1])];
        current.push(cutPoint);
        const cutSegLength = Math.hypot(cutPoint[0] - a[0], cutPoint[1] - a[1]);
        if (current.length > 1) {
            pieces.push({points: current, startLength});
        }
        current = [cutPoint];
        startLength = consumedLength + cutSegLength;
    }
    // 剩余整段收尾。
    while (cursorSeg < polyline.length - 1) {
        const a = polyline[cursorSeg] as PathPoint;
        const b = polyline[cursorSeg + 1] as PathPoint;
        current.push(b);
        consumedLength += Math.hypot(b[0] - a[0], b[1] - a[1]);
        cursorSeg += 1;
    }
    if (current.length > 1) {
        pieces.push({points: current, startLength});
    }
    return pieces;
}

/**
 * 碎片是否落在擦除带内：按「带内弧长占比 ≥ 阈值」判定。 坑说明（spike-3 坑 2）：切口端点必然贴着擦迹，中点启发式会把短碎片整体误判， 因此逐段采样（端点 +
 * 中点）后按弧长占比判定，而不是只看中点。
 *
 * @param piece - 碎片顶点。
 * @param stroke - 擦除轨迹折线。
 * @param radius - 擦除半径（画板单位）。
 * @param threshold - 弧长占比阈值（默认 0.5）。
 * @returns 占比达阈返回真（该碎片应删除）。
 */
export function pieceInsideStrokeRatio(
    piece: readonly PathPoint[],
    stroke: readonly PathPoint[],
    radius: number,
    threshold = 0.5
): boolean {
    let insideLength = 0;
    let totalLength = 0;
    for (let i = 1; i < piece.length; i += 1) {
        const a = piece[i - 1] as PathPoint;
        const b = piece[i] as PathPoint;
        const segLength = Math.hypot(b[0] - a[0], b[1] - a[1]);
        totalLength += segLength;
        const mid: PathPoint = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const midInside = distanceToPolyline(mid, stroke) < radius;
        const startInside = distanceToPolyline(a, stroke) < radius;
        const endInside = distanceToPolyline(b, stroke) < radius;
        // 判定口径对齐 spike-3：中点在带内，或两端同时在带内，才把整段计入带内弧长
        //（任一端贴带即计入会误删切口旁的长段）。
        if (midInside || (startInside && endInside)) {
            insideLength += segLength;
        }
    }
    return totalLength > 0 && insideLength / totalLength >= threshold;
}

/**
 * Path `d` 属性 → 锚点折线（橡皮工具把画笔产物切回点列用）。
 *
 * 只支持本仓自绘图元的指令集（绝对坐标 M/L/C/Z）；C 段取曲线终点（Catmull-Rom 生成的贝塞尔恰好过原始采样点，锚点序列即画笔点列），其余指令（H/V/Q/S/T/A
 * 及全部小写相对指令）一律视为不可解析返回空数组——上层对空数组按「不可切分， 不动」处理，绝不猜近似点列造成误擦。
 *
 * @param d - Path `d` 属性原文。
 * @returns 锚点折线；含不支持指令或锚点不足两个时返回空数组。
 */
export function polylineFromPathD(d: string): PathPoint[] {
    // 严格拒绝清单：任何不在 M/L/C/Z（含小写）里的指令都视为不可解析。
    if (/[HVQSTAhvqsta]/.test(d)) {
        return [];
    }
    // 命令字母 + 参数串成对扫描；指数 e/E 不是命令字母，不会被误切。
    const commandPattern = /([MLCZmlcz])([^MLCZmlcz]*)/g;
    const numberPattern = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;
    const points: PathPoint[] = [];
    let match: RegExpExecArray | null;
    while ((match = commandPattern.exec(d)) !== null) {
        const letter = match[1] ?? '';
        if (letter === 'Z' || letter === 'z') {
            // 闭合指令不影响锚点序列；闭合判定由上层查 d 是否含 Z。
            continue;
        }
        if (letter === 'm' || letter === 'l' || letter === 'c') {
            // 相对指令不支持（严格拒绝，避免错位点列误擦）。
            return [];
        }
        const values = (match[2]?.match(numberPattern) ?? []).map(Number);
        // M 后续参数对按 SVG 规范是隐式 L，两种取法对锚点序列等价，统一按对消费。
        const arity = letter === 'C' ? 6 : 2;
        if (values.length === 0 || values.length % arity !== 0) {
            // 残留数字 = `d` 不合法，按不可解析处理。
            return [];
        }
        for (let i = 0; i < values.length; i += arity) {
            if (letter === 'C') {
                points.push([values[i + 4] as number, values[i + 5] as number]);
            } else {
                points.push([values[i] as number, values[i + 1] as number]);
            }
        }
    }
    return points.length >= 2 ? points : [];
}

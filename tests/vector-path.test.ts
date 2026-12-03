// 矢量路径库单测：笔迹平滑（间距过滤 + RDP + Catmull-Rom）与折线求交/分割工具。
//
// path.ts 是纯模块（零 DOM），node:test 直接跑；
// 两个实跑踩过的坑（共线退化、短碎片误判）来自
// /tmp/tesslo-parity/vector-spike/spike-3-eraser-split.mjs，在此固化为用例。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    catmullRomToPathD,
    distanceToPolyline,
    filterByMinStep,
    pieceInsideStrokeRatio,
    polylineLength,
    rdpSimplify,
    segmentIntersect,
    splitPolylineByStroke,
    strokeEpsilon,
    STROKE_EPSILON_BASE,
    STROKE_MIN_STEP,
    type PathPoint
} from '../apps/ui/src/editor/paint/vector/path.ts';

/**
 * Mulberry32 伪随机数：固定种子让噪声笔迹用例可复现 （spike-2 坑 4：阈值型断言对随机噪声必须留余量且可重跑）。
 *
 * @param seed - 随机种子。
 * @returns 0..1 的伪随机函数。
 */
function mulberry32(seed: number): () => number {
    let state = seed;
    return () => {
        state = (state + 0x6d2b79f5) | 0;
        let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
        mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
        return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
}

test('间距过滤：保留首点并丢弃过密采样', () => {
    const points: PathPoint[] = [
        [0, 0],
        [1, 0],
        [2, 0],
        [3, 0]
    ];
    const filtered = filterByMinStep(points, 2);
    assert.deepEqual(filtered, [
        [0, 0],
        [2, 0]
    ]);
    assert.deepEqual(filterByMinStep([], 2), []);
    // minStep=2 时 (0,0)→(2,0) 保留，(1,0)/(3,0) 距上次保留点不足 2 被丢弃。
    assert.equal(filterByMinStep(points, STROKE_MIN_STEP).length, 2);
});

test('RDP 抽稀：181 点噪声弧线降到数十点量级且首尾点保持', () => {
    // 与 spike-2 同款噪声弧线（噪声改为固定种子，可复现）。
    const random = mulberry32(20261202);
    const raw: PathPoint[] = [];
    for (let i = 0; i <= 180; i += 1) {
        const t = (i / 180) * Math.PI * 1.2;
        raw.push([
            100 + Math.cos(t) * 80 + (random() - 0.5) * 2.4,
            100 + Math.sin(t) * 60 + (random() - 0.5) * 2.4
        ]);
    }
    const filtered = filterByMinStep(raw, STROKE_MIN_STEP);
    const simplified = rdpSimplify(filtered, STROKE_EPSILON_BASE);
    // 「约 42 点量级」按余量断言：压掉至少 2/3，且保留足够转折点。
    assert.ok(
        simplified.length < raw.length / 3,
        `抽稀后 ${simplified.length} 点应远小于 ${raw.length}`
    );
    assert.ok(simplified.length >= raw.length / 8, `抽稀后 ${simplified.length} 点不应过度丢失`);
    assert.deepEqual(simplified[0], filtered[0]);
    assert.deepEqual(simplified[simplified.length - 1], filtered[filtered.length - 1]);

    const pathD = catmullRomToPathD(simplified);
    const cCount = (pathD.match(/ C /g) ?? []).length;
    assert.equal(cCount, simplified.length - 1);
    assert.ok(pathD.length < 4096, 'path 字符串应保持紧凑（spike 实测约 1.8KB）');
});

test('Catmull-Rom：曲线过点、首尾保持、闭合补 Z', () => {
    const points: PathPoint[] = [
        [0, 0],
        [10, 10],
        [20, 0]
    ];
    const open = catmullRomToPathD(points);
    assert.ok(open.startsWith('M 0 0'), '曲线起点 = 原始起点');
    assert.ok(open.endsWith('20 0'), '曲线终点 = 原始终点');
    assert.equal((open.match(/ C /g) ?? []).length, 2);
    const closed = catmullRomToPathD(points, true);
    assert.ok(closed.endsWith(' Z'), '闭合路径补 Z');
    assert.equal(catmullRomToPathD([[1, 1]]), '');
    assert.equal(catmullRomToPathD([]), '');
});

test('RDP 容差随 zoom 换算：缩小画布时 ε 反比放大', () => {
    assert.equal(strokeEpsilon(1), STROKE_EPSILON_BASE);
    assert.equal(strokeEpsilon(2), STROKE_EPSILON_BASE / 2);
    assert.equal(strokeEpsilon(0.5), STROKE_EPSILON_BASE * 2);
    assert.equal(strokeEpsilon(0), STROKE_EPSILON_BASE);
});

test('折线长度：勾股求和', () => {
    const length = polylineLength([
        [0, 0],
        [3, 4],
        [3, 4]
    ]);
    assert.equal(length, 5);
    assert.equal(polylineLength([]), 0);
});

test('线段相交：十字交叉给出参数与交点', () => {
    const hit = segmentIntersect([0, 0], [10, 10], [0, 10], [10, 0]);
    assert.ok(hit !== null);
    assert.equal(hit.t, 0.5);
    assert.equal(hit.u, 0.5);
    assert.deepEqual(hit.point, [5, 5]);
    assert.equal(segmentIntersect([0, 0], [10, 0], [0, 1], [10, 1]), null, '平行线无交点');
    assert.equal(segmentIntersect([0, 0], [1, 0], [5, 0], [6, 0]), null, '共线但不重叠无交点');
});

test('坑 1（共线退化）：擦迹与目标线精确共线时无交点，靠带内占比兜底删除', () => {
    const target: PathPoint[] = [
        [0, 100],
        [200, 100]
    ];
    // 与目标线完全共线的擦迹：segmentIntersect 必须稳定返回 null（不产生 NaN 交点）。
    const collinear: PathPoint[] = [
        [40, 100],
        [160, 100]
    ];
    assert.equal(
        segmentIntersect(
            target[0] as PathPoint,
            target[1] as PathPoint,
            collinear[0] as PathPoint,
            collinear[1] as PathPoint
        ),
        null
    );
    const pieces = splitPolylineByStroke(target, collinear);
    assert.equal(pieces.length, 1, '共线擦迹不产生切点，折线保持整条');
    // 兜底语义：整条线落在擦除带内 → 判定应删。
    assert.equal(pieceInsideStrokeRatio(pieces[0].points, collinear, 12), true);
});

test('坑 2（短碎片误判）：弧长占比判定替代中点启发式', () => {
    const line: PathPoint[] = [
        [10, 100],
        [60, 100],
        [140, 100],
        [190, 100],
        [260, 100]
    ];
    const sweep: PathPoint[] = [
        [60, 99],
        [125, 101],
        [190, 99]
    ];
    const pieces = splitPolylineByStroke(line, sweep);
    assert.equal(pieces.length, 3, '横扫产生 2 个切口 → 3 片');
    const kept = pieces.filter(piece => !pieceInsideStrokeRatio(piece.points, sweep, 12));
    assert.equal(kept.length, 2, '中段碎片在擦除带内被删，两端保留');
    // 中段碎片很短且切口端点贴着擦迹：中点启发式会把端部碎片也误判，占比判定不会。
    for (const piece of kept) {
        assert.equal(pieceInsideStrokeRatio(piece.points, sweep, 12), false);
    }
    // 碎片 startLength 沿弧长递增。
    for (let i = 1; i < pieces.length; i += 1) {
        assert.ok(pieces[i].startLength >= pieces[i - 1].startLength);
    }
});

test('竖擦横穿：只分割不删除（spike-3 案例 A）', () => {
    const target: PathPoint[] = [
        [10, 100],
        [60, 100],
        [140, 100],
        [190, 100],
        [260, 100]
    ];
    const eraser: PathPoint[] = [
        [130, 40],
        [130, 90],
        [132, 130],
        [130, 170]
    ];
    const pieces = splitPolylineByStroke(target, eraser);
    assert.equal(pieces.length, 2);
    for (const piece of pieces) {
        assert.equal(pieceInsideStrokeRatio(piece.points, eraser, 12), false);
    }
});

test('无交点时整条折线作为唯一碎片返回', () => {
    const line: PathPoint[] = [
        [0, 0],
        [10, 0]
    ];
    const stroke: PathPoint[] = [
        [0, 50],
        [10, 50]
    ];
    const pieces = splitPolylineByStroke(line, stroke);
    assert.equal(pieces.length, 1);
    assert.deepEqual(pieces[0].points, line);
    assert.equal(splitPolylineByStroke([[1, 1]], stroke).length, 0);
});

test('点到折线距离：逐段投影', () => {
    const line: PathPoint[] = [
        [0, 0],
        [10, 0]
    ];
    assert.equal(distanceToPolyline([5, 3], line), 3);
    assert.equal(distanceToPolyline([15, 4], line), Math.hypot(5, 4), '端点外投影 clamp 到端点');
    assert.equal(distanceToPolyline([0, 0], []), Infinity);
});

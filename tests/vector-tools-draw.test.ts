// 矢量绘制类工具单测：画笔采样会话、橡皮切分/覆盖阈值、线段 Shift 约束、
// 椭圆归一化、文本提交/取消状态机、填充目标决策与命中近似。
//
// 全部为纯函数/纯类（零 DOM），node:test 直接跑；DOM 侧行为由浏览器冒烟覆盖。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    bboxContainsPoint,
    pointInPolygonEvenOdd
} from '../apps/ui/src/editor/paint/vector/geometry.ts';
import {catmullRomToPathD, polylineFromPathD} from '../apps/ui/src/editor/paint/vector/path.ts';
import {
    BrushStrokeSession,
    brushStrokeColor
} from '../apps/ui/src/editor/paint/vector/tools/brush-tool.ts';
import {
    EraserStrokeSession,
    eraseStrategy,
    isDotPolyline,
    keepOpenStrokePieces,
    shouldRemoveClosedShape,
    strokeCoverageOfBBox
} from '../apps/ui/src/editor/paint/vector/tools/eraser-tool.ts';
import {
    decideFillTarget,
    hasFillPaint,
    isStrokeBandHit
} from '../apps/ui/src/editor/paint/vector/tools/fill-tool.ts';
import {
    LineDragSession,
    constrainLineEnd,
    lineStrokeColor
} from '../apps/ui/src/editor/paint/vector/tools/line-tool.ts';
import {
    OvalDragSession,
    normalizeOvalDrag
} from '../apps/ui/src/editor/paint/vector/tools/oval-tool.ts';
import {TextEditSession} from '../apps/ui/src/editor/paint/vector/tools/text-tool.ts';

/**
 * 断言浮点数在容差内相等。
 *
 * @param actual - 实际值。
 * @param expected - 期望值。
 * @param epsilon - 容差（默认 1e-9）。
 */
function assertNear(actual: number, expected: number, epsilon = 1e-9): void {
    assert.ok(
        Math.abs(actual - expected) <= epsilon,
        `期望 ${actual} ≈ ${expected}（容差 ${epsilon}）`
    );
}

test('画笔会话：最小步长采样 + 抽稀后只剩端点', () => {
    const session = new BrushStrokeSession();
    assert.equal(session.finish(), null);
    session.start([0, 0]);
    session.extend([1, 0]);
    session.extend([3, 0]);
    session.extend([5, 0]);
    session.extend([10, 0]);
    // 采样按最小步长过滤：[1,0] 被丢，其余保留。
    assert.deepEqual(session.raw, [
        [0, 0],
        [3, 0],
        [5, 0],
        [10, 0]
    ]);
    const stroke = session.finish();
    assert.ok(stroke !== null);
    assert.equal(stroke.isDot, false);
    // 共线笔迹 RDP 抽稀后只剩首尾。
    assert.deepEqual(stroke.points, [
        [0, 0],
        [10, 0]
    ]);
});

test('画笔会话：无位移判圆点', () => {
    const session = new BrushStrokeSession();
    session.start([5, 5]);
    session.extend([6, 5]);
    session.extend([6.5, 5]);
    const stroke = session.finish();
    assert.ok(stroke !== null);
    assert.equal(stroke.isDot, true);
    assert.deepEqual(stroke.points, [
        [5, 5],
        [5, 5]
    ]);
});

test('画笔会话：cancel 后 finish 返回 null 且清采样', () => {
    const session = new BrushStrokeSession();
    session.start([0, 0]);
    session.extend([10, 0]);
    session.cancel();
    assert.equal(session.finish(), null);
    assert.deepEqual(session.raw, []);
});

test('画笔颜色决策：填充优先、轮廓兜底、皆空不生成', () => {
    assert.equal(brushStrokeColor('#9966ff', '#000000'), '#9966ff');
    assert.equal(brushStrokeColor(null, '#000000'), '#000000');
    assert.equal(brushStrokeColor(null, null), null);
});

test('线段 Shift 约束：自由/水平/垂直/45°/反向水平', () => {
    assert.deepEqual(constrainLineEnd([0, 0], [10, 1], false), [10, 1]);
    // 近水平 → 吸附 0°。
    const horizontal = constrainLineEnd([0, 0], [10, 1], true);
    assertNear(horizontal[1], 0);
    assertNear(horizontal[0], 10, 1e-6);
    // 近垂直 → 吸附 90°。
    const vertical = constrainLineEnd([0, 0], [1, 10], true);
    assertNear(vertical[0], 0);
    assertNear(vertical[1], 10);
    // 近 45° → 吸附 45°（投影语义：长度变为沿 45° 方向的投影量）。
    const diagonal = constrainLineEnd([0, 0], [10, 11], true);
    assertNear(diagonal[0], diagonal[1]);
    assertNear(Math.hypot(diagonal[0], diagonal[1]), (10 + 11) / Math.SQRT2, 1e-6);
    // 反向水平 → 吸附 180°。
    const left = constrainLineEnd([0, 0], [-10, 0], true);
    assertNear(left[0], -10);
    assertNear(left[1], 0);
});

test('线段会话：最小长度与中断', () => {
    const session = new LineDragSession();
    assert.equal(session.finish(), null);
    session.start([0, 0]);
    session.update([10, 0], true);
    const ok = session.finish();
    assert.ok(ok !== null && ok.ok);
    assert.deepEqual(
        [ok.from, ok.to],
        [
            [0, 0],
            [10, 0]
        ]
    );
    // 短于最小长度判空拖。
    session.start([5, 5]);
    session.update([6, 5], false);
    const short = session.finish();
    assert.ok(short !== null && !short.ok);
    // cancel 后不再产出。
    session.start([0, 0]);
    session.cancel();
    assert.equal(session.finish(), null);
});

test('线段颜色决策：轮廓优先、填充兜底、皆空不生成', () => {
    assert.equal(lineStrokeColor('#000000', '#9966ff'), '#000000');
    assert.equal(lineStrokeColor(null, '#9966ff'), '#9966ff');
    assert.equal(lineStrokeColor(null, null), null);
});

test('椭圆归一化：自由拖拽与 Shift 正圆（锚点保向扩张）', () => {
    const free = normalizeOvalDrag([10, 10], [50, 30], false);
    assert.deepEqual(
        {x: free.x, y: free.y, width: free.width, height: free.height},
        {
            x: 10,
            y: 10,
            width: 40,
            height: 20
        }
    );
    assert.equal(free.ok, true);
    // Shift：|dx|>|dy|，dy 保号取 |dx|。
    const circle = normalizeOvalDrag([10, 10], [50, 30], true);
    assert.equal(circle.width, 40);
    assert.equal(circle.height, 40);
    // 反向拖拽（向左上）也保正圆、锚点不动。
    const reversed = normalizeOvalDrag([50, 50], [10, 30], true);
    assert.deepEqual(
        {x: reversed.x, y: reversed.y, width: reversed.width, height: reversed.height},
        {
            x: 10,
            y: 10,
            width: 40,
            height: 40
        }
    );
    // 异号分量（右上拖）：dy 保负号向锚点上方扩张。
    const mixed = normalizeOvalDrag([10, 50], [50, 30], true);
    assert.deepEqual(
        {x: mixed.x, y: mixed.y, width: mixed.width, height: mixed.height},
        {
            x: 10,
            y: 10,
            width: 40,
            height: 40
        }
    );
    // 空拖（低于最小尺寸）ok=false。
    const tiny = normalizeOvalDrag([10, 10], [11, 11], false);
    assert.equal(tiny.ok, false);
});

test('椭圆会话：Shift 状态随事件更新、cancel 中断', () => {
    const session = new OvalDragSession();
    assert.equal(session.finish(), null);
    session.start([0, 0], false);
    session.update([40, 20], true);
    const oval = session.finish();
    assert.ok(oval !== null);
    assert.equal(oval.width, 40);
    assert.equal(oval.height, 40);
    session.start([0, 0], false);
    session.cancel();
    assert.equal(session.finish(), null);
});

test('文本状态机：空白拒绝、提交、取消、空闲态防御', () => {
    const session = new TextEditSession();
    // 空闲态 confirm 是防御性 null。
    assert.equal(session.confirm(), null);
    session.begin([10, 20]);
    assert.equal(session.editing, true);
    // 空文本与全空白都不生成，且保持编辑态。
    session.input('');
    assert.equal(session.confirm(), null);
    assert.equal(session.editing, true);
    session.input('   ');
    assert.equal(session.confirm(), null);
    assert.equal(session.editing, true);
    // 非空提交后回到空闲态。
    session.input('你好 Tesslo');
    const commit = session.confirm();
    assert.deepEqual(commit, {text: '你好 Tesslo', anchor: [10, 20]});
    assert.equal(session.editing, false);
    // 取消清空。
    session.begin([0, 0]);
    session.input('草稿');
    session.cancel();
    assert.equal(session.editing, false);
    assert.equal(session.confirm(), null);
    // 空闲态 input 不写入。
    session.input('不应生效');
    assert.equal(session.value, '');
});

test('填充目标决策与 paint 判定', () => {
    // fill 属性缺省按 SVG 默认黑填充计。
    assert.equal(hasFillPaint(null), true);
    assert.equal(hasFillPaint('none'), false);
    assert.equal(hasFillPaint('#9966ff'), true);
    assert.equal(decideFillTarget(true, true, false), 'fill');
    assert.equal(decideFillTarget(true, false, true), 'fill');
    assert.equal(decideFillTarget(false, false, true), 'stroke');
    assert.equal(decideFillTarget(false, true, false), 'none');
    assert.equal(decideFillTarget(true, false, false), 'none');
});

test('描边带命中：半宽 + 容差', () => {
    const line = [
        [0, 0],
        [10, 0]
    ];
    assert.equal(isStrokeBandHit([5, 0], line, 4), true);
    assert.equal(isStrokeBandHit([5, 4], line, 4), true);
    assert.equal(isStrokeBandHit([5, 5], line, 4), false);
    assert.equal(isStrokeBandHit([15, 0], line, 4), false);
});

test('偶奇规则点在多边形内：凸形/凹口/界外', () => {
    const square = [
        [0, 0],
        [10, 0],
        [10, 10],
        [0, 10]
    ];
    assert.equal(pointInPolygonEvenOdd([5, 5], square), true);
    assert.equal(pointInPolygonEvenOdd([15, 5], square), false);
    assert.equal(pointInPolygonEvenOdd([5, 0], square), true);
    // U 形凹口内的点不算内部。
    const uShape = [
        [0, 0],
        [10, 0],
        [10, 10],
        [8, 10],
        [8, 2],
        [2, 2],
        [2, 10],
        [0, 10]
    ];
    assert.equal(pointInPolygonEvenOdd([5, 5], uShape), false);
    assert.equal(pointInPolygonEvenOdd([1, 5], uShape), true);
    // 退化（少于 3 点）恒假。
    assert.equal(
        pointInPolygonEvenOdd(
            [5, 5],
            [
                [0, 0],
                [10, 0]
            ]
        ),
        false
    );
});

test('bboxContainsPoint：含边界', () => {
    const box = {minX: 0, minY: 0, maxX: 10, maxY: 10};
    assert.equal(bboxContainsPoint(box, [0, 10]), true);
    assert.equal(bboxContainsPoint(box, [5, 5]), true);
    assert.equal(bboxContainsPoint(box, [10.1, 5]), false);
    assert.equal(bboxContainsPoint(box, [-0.1, 5]), false);
});

test('polylineFromPathD：M/L/C/Z 锚点解析与严格拒绝', () => {
    // Catmull-Rom 生成的 d：锚点往返一致（C 段取曲线终点）。
    const points = [
        [0, 0],
        [10, 4],
        [20, 10]
    ];
    const d = catmullRomToPathD(points);
    assert.deepEqual(polylineFromPathD(d), points);
    // 纯直线段。
    assert.deepEqual(polylineFromPathD('M 0 0 L 10 10 L 20 10'), [
        [0, 0],
        [10, 10],
        [20, 10]
    ]);
    // C 命令取终点。
    assert.deepEqual(polylineFromPathD('M 0 0 C 1 1 2 2 3 3'), [
        [0, 0],
        [3, 3]
    ]);
    // 闭合标记不影响锚点。
    assert.deepEqual(polylineFromPathD('M 0 0 L 10 0 L 10 10 Z'), [
        [0, 0],
        [10, 0],
        [10, 10]
    ]);
    // 相对指令严格拒绝（避免错位点列误擦）。
    assert.deepEqual(polylineFromPathD('m 5 5 L 10 10'), []);
    // 不支持指令严格拒绝。
    assert.deepEqual(polylineFromPathD('M 0 0 H 10'), []);
    assert.deepEqual(polylineFromPathD('M 0 0 Q 5 5 10 10'), []);
    // 单锚点（仅 M）不算折线。
    assert.deepEqual(polylineFromPathD('M 0 0 Z'), []);
});

test('橡皮策略分类：开放笔画/闭合形/跳过', () => {
    assert.equal(eraseStrategy('path', false, false, true), 'open-stroke');
    assert.equal(eraseStrategy('path', true, false, true), 'closed-shape');
    assert.equal(eraseStrategy('path', false, true, true), 'closed-shape');
    assert.equal(eraseStrategy('path', false, false, false), 'skip');
    assert.equal(eraseStrategy('line', false, false, true), 'open-stroke');
    assert.equal(eraseStrategy('polyline', false, false, true), 'open-stroke');
    assert.equal(eraseStrategy('rect', false, false, true), 'closed-shape');
    assert.equal(eraseStrategy('ellipse', true, false, false), 'closed-shape');
    assert.equal(eraseStrategy('circle', false, false, true), 'closed-shape');
    assert.equal(eraseStrategy('text', true, false, false), 'closed-shape');
    assert.equal(eraseStrategy('polygon', true, false, true), 'closed-shape');
    assert.equal(eraseStrategy('g', true, false, true), 'skip');
    assert.equal(eraseStrategy('image', true, false, true), 'skip');
});

test('橡皮覆盖比与闭合形整删阈值', () => {
    const box = {minX: 0, minY: 0, maxX: 10, maxY: 10};
    // 带只盖左半 → 0.5。
    const halfBand = [
        [0, 0],
        [5, 10]
    ];
    assertNear(strokeCoverageOfBBox(halfBand, box), 0.5);
    // 不相交 → 0。
    assert.equal(
        strokeCoverageOfBBox(
            [
                [20, 20],
                [30, 30]
            ],
            box
        ),
        0
    );
    // 空点列 → 0。
    assert.equal(strokeCoverageOfBBox([], box), 0);
    // 起点在图形内且覆盖达阈（0.5）→ 整删。
    assert.equal(
        shouldRemoveClosedShape(
            [2, 2],
            [
                [0, 0],
                [5, 10]
            ],
            box
        ),
        true
    );
    // 覆盖不足阈（细带穿心）→ 不删。
    assert.equal(
        shouldRemoveClosedShape(
            [2, 2],
            [
                [5, -1],
                [5, 11]
            ],
            box
        ),
        false
    );
    // 覆盖过半但起点在图形外 → 不删（起点条件独立生效）。
    assert.equal(
        shouldRemoveClosedShape(
            [-1, 5],
            [
                [-1, 0],
                [11, 10]
            ],
            box
        ),
        false
    );
});

test('橡皮碎片保留：带内弧长占比达阈才删', () => {
    // 目标横线 [0,0]-[20,0]，擦迹细带罩住中段 x∈[6,14]。
    const polyline = [
        [0, 0],
        [20, 0]
    ];
    const stroke = [
        [6, -1],
        [6, 1],
        [14, 1],
        [14, -1]
    ];
    const keep = keepOpenStrokePieces(polyline, stroke, 3);
    assert.equal(keep.length, 2);
    assert.deepEqual(keep[0]?.points, [
        [0, 0],
        [6, 0]
    ]);
    assert.deepEqual(keep[1]?.points, [
        [14, 0],
        [20, 0]
    ]);
    // 无交擦迹 → 原线整体保留。
    const away = keepOpenStrokePieces(
        polyline,
        [
            [100, 100],
            [110, 100]
        ],
        3
    );
    assert.equal(away.length, 1);
    assert.deepEqual(away[0]?.points, polyline);
});

test('橡皮圆点判定与擦迹会话', () => {
    assert.equal(
        isDotPolyline([
            [5, 5],
            [5.2, 5.2]
        ]),
        true
    );
    assert.equal(
        isDotPolyline([
            [0, 0],
            [10, 0]
        ]),
        false
    );
    const session = new EraserStrokeSession();
    assert.equal(session.finish(), null);
    session.start([0, 0]);
    session.extend([1, 0]);
    session.extend([3, 0]);
    session.extend([9, 0]);
    assert.deepEqual(session.raw, [
        [0, 0],
        [3, 0],
        [9, 0]
    ]);
    const stroke = session.finish();
    assert.deepEqual(stroke, [
        [0, 0],
        [3, 0],
        [9, 0]
    ]);
    session.start([0, 0]);
    session.cancel();
    assert.equal(session.finish(), null);
    assert.deepEqual(session.raw, []);
});

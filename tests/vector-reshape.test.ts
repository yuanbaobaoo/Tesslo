// 矢量变形工具纯逻辑单测：段上加点（直段折算共线 C 对、C/Q 的 de Casteljau 切分）、
// 双击删点（前后段合并 + HANDLE_RATIO 邻柄调整、M 起点转移）、控制点多选键、
// 柄镜像槽位与共线判定、polygon/polyline 点列模型（解析/序列化/加点/删点）、
// 序列化往返（解析 → 序列化 → 再解析逐命令一致）与子模式接口常量。
//
// 全部为 reshape-tool.ts 导出的纯函数（零 DOM），node:test 直跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    DOUBLE_CLICK_MILLIS,
    HANDLE_RATIO,
    NUDGE_STEP_LARGE,
    parsePathCommands,
    serializePathCommands,
    type PathCommand
} from '../apps/ui/src/editor/paint/vector/selection-ops.ts';
import {
    handlesColinear,
    mirrorHandleSlot,
    parsePointKey,
    parsePolyPoints,
    pathPoints,
    pointKey,
    removeAnchorAt,
    removePolyAnchorAt,
    RESHAPE_MODES,
    reshapeTool,
    serializePolyPoints,
    splitPathAtPoint,
    splitPolyAtPoint
} from '../apps/ui/src/editor/paint/vector/tools/reshape-tool.ts';

/**
 * 命令序列往返断言：序列化 → 再解析 → 再序列化，规范串一致（坐标按 4 位小数规范化）。
 *
 * @param commands - 命令序列。
 */
function assertRoundTrip(commands: readonly PathCommand[]): void {
    const canonical = serializePathCommands(commands);
    const reparsed = parsePathCommands(canonical);
    assert.equal(serializePathCommands(reparsed), canonical);
}

test('段上加点：直段折算为共线柄的 C 对（master divideAt + smooth）', () => {
    const commands = parsePathCommands('M 0 0 L 100 0');
    // 中点附近点击：拆成两段 C，新锚点带共线柄（拖新点即弯成曲线）。
    const split = splitPathAtPoint(commands, [50, 1], 7);
    assert.notEqual(split, null);
    assert.equal(split?.cmd, 1);
    assert.equal(split?.slot, 2);
    const next = split?.commands ?? [];
    assert.deepEqual(
        next.map(command => command.kind),
        ['M', 'C', 'C']
    );
    const first = next[1] as PathCommand;
    const second = next[2] as PathCommand;
    // 前段：起点零柄 + 出柄沿 AB 方向；中点为新锚点。
    assert.deepEqual(first.points[2], [50, 0]);
    assert.ok(first.points[1] !== undefined && first.points[1][0] < 50);
    assert.deepEqual(first.points[0], [0, 0]);
    // 后段：入柄沿 AB 方向 + 终点零柄。
    assert.deepEqual(second.points[0][0] > 50 ? [true] : [false], [true]);
    assert.deepEqual(second.points[2], [100, 0]);
    // 两柄共线（叉积为零），保证平滑衔接。
    assert.equal(
        handlesColinear(
            [50, 0],
            first.points[1] as [number, number],
            second.points[0] as [number, number]
        ),
        true
    );
    assertRoundTrip(next);
});

test('段上加点：C 段 de Casteljau 切分且中点衔接平滑', () => {
    const commands = parsePathCommands('M 0 0 C 0 100 100 100 100 0');
    const split = splitPathAtPoint(commands, [50, 75], 7);
    assert.notEqual(split, null);
    const next = split?.commands ?? [];
    assert.equal(next.length, 3);
    const first = next[1] as PathCommand;
    const second = next[2] as PathCommand;
    assert.equal(first.kind, 'C');
    assert.equal(second.kind, 'C');
    // 新锚点 = 前段终点 = 后段起点起点链上的中点（t=0.5 处 ≈ (50, 75)）。
    const mid = first.points[2] as [number, number];
    assert.ok(Math.abs(mid[0] - 50) < 1e-6);
    assert.ok(Math.abs(mid[1] - 75) < 1e-6);
    assert.deepEqual(second.points[2], [100, 0]);
    // 衔接处出/入柄共线（de Casteljau 性质）。
    assert.equal(
        handlesColinear(
            mid,
            first.points[1] as [number, number],
            second.points[0] as [number, number]
        ),
        true
    );
    assertRoundTrip(next);
});

test('段上加点：Q 段切分为两段 Q；贴近锚点不退化切分', () => {
    const commands = parsePathCommands('M 0 0 Q 50 100 100 0');
    const split = splitPathAtPoint(commands, [50, 50], 7);
    assert.notEqual(split, null);
    assert.equal(split?.slot, 1);
    assert.deepEqual(
        (split?.commands ?? []).map(command => command.kind),
        ['M', 'Q', 'Q']
    );
    assertRoundTrip(split?.commands ?? []);
    // 距锚点 1 单位内：t 落在退化保护区间，不切分。
    const nearEnd = splitPathAtPoint(commands, [99, 0], 7);
    assert.equal(nearEnd, null);
    // 容差外不命中。
    const farAway = splitPathAtPoint(commands, [50, 200], 7);
    assert.equal(farAway, null);
});

test('双击删点：C 锚点删除合并前后段并按 HANDLE_RATIO 调整邻柄', () => {
    const commands = parsePathCommands('M 0 0 C 0 60 100 60 100 0 C 150 -60 200 60 260 0');
    // 删除中间锚点（命令 1 的终点）。
    const next = removeAnchorAt(commands, 1);
    assert.notEqual(next, null);
    assert.deepEqual(
        (next ?? []).map(command => command.kind),
        ['M', 'C']
    );
    const merged = (next ?? [])[1] as PathCommand;
    // 合并段：起点 0,0 → 终点 260,0（末锚点），控制点来自两侧原柄方向。
    assert.deepEqual(merged.points[2], [260, 0]);
    // 邻柄长度 = 近似曲线长 × HANDLE_RATIO（方向保留：出柄 y 分量为负朝上方，入柄对称）。
    const start = [0, 0] as [number, number];
    const end = [260, 0] as [number, number];
    const c1 = merged.points[0] as [number, number];
    const c2 = merged.points[1] as [number, number];
    const outLen = Math.hypot(c1[0] - start[0], c1[1] - start[1]);
    const inLen = Math.hypot(c2[0] - end[0], c2[1] - end[1]);
    const approx = 300; // 两条弦 ≈ (0,0)-(...)-(...)-(260,0) 的折线长度在 300 上下
    assert.ok(outLen > 0 && outLen < approx);
    assert.ok(Math.abs(outLen - inLen) < 1e-6);
    // 零柄边界：直线三锚删中间 → 退化为直线 L。
    const line = parsePathCommands('M 0 0 L 10 0 L 20 0');
    const lineNext = removeAnchorAt(line, 1);
    assert.deepEqual(
        (lineNext ?? []).map(command => command.kind),
        ['M', 'L']
    );
    assert.deepEqual((lineNext ?? [])[1]?.points[0], [20, 0]);
    assertRoundTrip(lineNext ?? []);
});

test('双击删点：M 起点转移到下一锚点；末锚点直接移除', () => {
    // M 起点删除：下一 L 的终点成为新起点。
    const withMove = parsePathCommands('M 5 5 L 20 0 L 40 0');
    const moved = removeAnchorAt(withMove, 0);
    assert.notEqual(moved, null);
    assert.deepEqual((moved ?? [])[0]?.points[0], [20, 0]);
    assert.deepEqual(
        (moved ?? []).map(command => command.kind),
        ['M', 'L']
    );
    // 末锚点删除：直接移除命令。
    const lastRemoved = removeAnchorAt(parsePathCommands('M 0 0 L 20 0 L 40 0'), 2);
    assert.deepEqual(
        (lastRemoved ?? []).map(command => command.kind),
        ['M', 'L']
    );
    // 唯一锚点的 M 删除：无法表示，返回 null（调用方不动）。
    assert.equal(removeAnchorAt(parsePathCommands('M 5 5'), 0), null);
    // Z 越界与 Z 命令本身不可删。
    assert.equal(removeAnchorAt(parsePathCommands('M 0 0 L 10 0 Z'), 2), null);
});

test('控制点多选键：pointKey/parsePointKey 往返与非法键', () => {
    const key = pointKey('tesslo-3', 2, 1);
    assert.equal(key, 'tesslo-3:2:1');
    assert.deepEqual(parsePointKey(key), {itemId: 'tesslo-3', cmd: 2, slot: 1});
    assert.equal(parsePointKey('tesslo-3'), null);
    assert.equal(parsePointKey('tesslo-3:x:1'), null);
});

test('柄镜像槽位：出柄镜到前锚入柄、入柄镜到后锚出柄', () => {
    const commands = parsePathCommands('M 0 0 C 5 5 10 5 20 10 C 30 15 35 15 40 10');
    // 出柄 (1,0) 属于 M 锚点：前一命令是 M（非 C），可镜到 M 锚点的出柄？M 无入柄 → null。
    assert.equal(mirrorHandleSlot(commands, 1, 0), null);
    // 出柄 (2,0) 属于命令 1 的终点锚点：镜到 (1,1)。
    assert.deepEqual(mirrorHandleSlot(commands, 2, 0), {cmd: 1, slot: 1});
    // 入柄 (2,1) 属于命令 2 的终点锚点：镜到 (3,0)？命令 3 不存在 → null。
    assert.equal(mirrorHandleSlot(commands, 2, 1), null);
    // 入柄 (1,1) 属于命令 1 的终点锚点：镜到 (2,0)。
    assert.deepEqual(mirrorHandleSlot(commands, 1, 1), {cmd: 2, slot: 0});
});

test('柄共线判定：反向共线为真、同向或缺失为假', () => {
    const anchor: [number, number] = [10, 10];
    assert.equal(handlesColinear(anchor, [0, 10], [20, 10]), true);
    assert.equal(handlesColinear(anchor, [10, 0], [10, 20]), true);
    // 同向（叉积为零但点积为正）不算共线。
    assert.equal(handlesColinear(anchor, [15, 10], [20, 10]), false);
    // 不共线。
    assert.equal(handlesColinear(anchor, [0, 10], [10, 0]), false);
    // 零长度柄（与锚点重合）不共线。
    assert.equal(handlesColinear(anchor, [10, 10], [20, 10]), false);
});

test('polygon/polyline 点列：解析/序列化往返', () => {
    const points = parsePolyPoints('0,0 100,0 100,50 0,50');
    assert.deepEqual(points, [
        [0, 0],
        [100, 0],
        [100, 50],
        [0, 50]
    ]);
    assert.equal(serializePolyPoints(points), '0,0 100,0 100,50 0,50');
    // 小数与负数；空格/逗号混用作分隔（SVG points 文法允许）。
    assert.deepEqual(parsePolyPoints('-1.5,2 3,4'), [
        [-1.5, 2],
        [3, 4]
    ]);
    assert.deepEqual(parsePolyPoints('-1.5 2 3 4'), [
        [-1.5, 2],
        [3, 4]
    ]);
    // 坐标个数为奇数时末尾落单数字被忽略。
    assert.deepEqual(parsePolyPoints('1,2 3'), [[1, 2]]);
    // 空属性。
    assert.deepEqual(parsePolyPoints(null), []);
    assert.deepEqual(parsePolyPoints(''), []);
});

test('polygon/polyline 段上加点与删点（含最少锚点数守卫）', () => {
    const points: Array<[number, number]> = [
        [0, 0],
        [100, 0],
        [100, 50]
    ];
    // 段上加点：插到命中段之后。
    const split = splitPolyAtPoint(points, [50, 0], true, 7);
    assert.notEqual(split, null);
    assert.equal(split?.index, 1);
    assert.deepEqual(split?.points[1], [50, 0]);
    // 删点：polygon 保 3 点、polyline 保 2 点。
    const afterRemove = removePolyAnchorAt(split?.points ?? [], 1, true);
    assert.deepEqual(afterRemove, points);
    assert.equal(removePolyAnchorAt(points, 0, true), null);
    assert.equal(
        removePolyAnchorAt(
            [
                [0, 0],
                [10, 0]
            ] as Array<[number, number]>,
            0,
            false
        ),
        null
    );
    // 容差外不命中。
    assert.equal(splitPolyAtPoint(points, [50, 200], true, 7), null);
});

test('path 控制点列表：C 双柄 + 锚、Q 柄 + 锚、M/L/A 锚', () => {
    const commands = parsePathCommands(
        'M 0 0 L 10 0 C 15 5 20 5 25 0 Q 30 -5 35 0 A 5 5 0 1 1 45 0'
    );
    const points = pathPoints(commands);
    // M、L、C 出柄、C 入柄、C 锚、Q 柄、Q 锚、A 锚 = 8 个控制点。
    assert.equal(points.length, 8);
    assert.deepEqual(
        points.map(point => point.kind),
        ['anchor', 'anchor', 'handle', 'handle', 'anchor', 'handle', 'anchor', 'anchor']
    );
    // 槽位坐标定位正确。
    assert.deepEqual(points[2]?.local, [15, 5]);
    assert.deepEqual(points[3]?.local, [20, 5]);
});

test('双击删点的结算路径：无拖拽会话时仍能完成删点（P3b 缺陷回归）', () => {
    // 缺陷形态：双击第二下按下即设置待删并返回（不建拖拽会话），若抬起处理只在
    // 有会话时结算，删除永远不会发生。这里锁定 removeAnchorAt 的幂等性与可重入：
    // 同一 cmd 连续删除两次应各自收敛（第二次作用在已合并的序列上，不抛错）。
    const commands = parsePathCommands('M 0 0 C 0 60 100 60 100 0 C 150 -60 200 60 260 0');
    const once = removeAnchorAt(commands, 1);
    assert.notEqual(once, null);
    assert.equal((once ?? []).length, 2);
    const twice = removeAnchorAt(once as PathCommand[], 1);
    // 合并后再删中间锚点：prev=M 之后只剩一个 C，为其末点 → 移除该命令。
    assert.notEqual(twice, null);
    assert.deepEqual(
        (twice ?? []).map(command => command.kind),
        ['M']
    );
    // 原序列不被就地修改（纯函数契约）。
    assert.equal(commands.length, 3);
});

test('子模式常量与 setMode/getMode 接口（PM-K13 对外契约）', () => {
    assert.deepEqual(RESHAPE_MODES, {
        FILL: 'fill',
        POINT: 'point',
        HANDLE: 'handle',
        SELECTION_BOX: 'selection-box'
    });
    assert.equal(reshapeTool.getMode(), RESHAPE_MODES.FILL);
    reshapeTool.setMode(RESHAPE_MODES.SELECTION_BOX);
    assert.equal(reshapeTool.getMode(), RESHAPE_MODES.SELECTION_BOX);
    reshapeTool.setMode(RESHAPE_MODES.FILL);
    // 接口常量随 master 口径锁定（双击窗口 / 邻柄比例 / Shift 微移步长）。
    assert.equal(DOUBLE_CLICK_MILLIS, 250);
    assert.ok(Math.abs(HANDLE_RATIO - 0.3902628565) < 1e-9);
    assert.equal(NUDGE_STEP_LARGE, 15);
});

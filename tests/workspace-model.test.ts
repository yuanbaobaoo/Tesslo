// 工作区手感纯函数单测：缩放级别步进、整理积木布局、注释模型增删改。
//
// workspace-model.ts 是纯模块（不碰 DOM/宿主），node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    CLEANUP_GAP,
    COMMENT_DEFAULT_HEIGHT,
    COMMENT_DEFAULT_WIDTH,
    COMMENT_MINIMIZED_WIDTH,
    COMMENT_MIN_HEIGHT,
    COMMENT_MIN_WIDTH,
    DUPLICATE_OFFSET_X,
    DUPLICATE_OFFSET_Y,
    ZOOM_MAX,
    ZOOM_MIN,
    ZOOM_SPEED,
    cleanUpLayout,
    clientToWorkspace,
    collectSubtreeIds,
    countDeletableBlocks,
    createCommentEntry,
    grabOffsetInWorkspace,
    isTopLevelBlock,
    nextZoom,
    withCommentMinimized,
    withCommentPosition,
    withCommentSize,
    withCommentText,
    withoutComment,
    withoutCommentsForBlocks
} from '../apps/ui/src/editor/workspace-model.ts';

test('缩放：+1 步按 scaleSpeed 乘进', () => {
    assert.equal(nextZoom(1, 1), 1.2);
    assert.equal(nextZoom(1, -1), 1 / 1.2);
});

test('缩放：连续步进与 ZOOM_SPEED 一致', () => {
    assert.ok(Math.abs(nextZoom(1, 3) - Math.pow(ZOOM_SPEED, 3)) < 1e-9);
});

test('缩放：夹在上下限内（0.3 ~ 3）', () => {
    assert.equal(nextZoom(1, 100), ZOOM_MAX);
    assert.equal(nextZoom(1, -100), ZOOM_MIN);
    assert.ok(nextZoom(2.9, 1) <= ZOOM_MAX);
    assert.ok(nextZoom(0.31, -1) >= ZOOM_MIN);
});

test('缩放：小数步数按指数折算（滚轮像素）', () => {
    // +50px × 1 格 = ×1.2；+190px → 1.2^3.8 ≈ 2.0（截图脚本靠它取整 200%）。
    assert.ok(Math.abs(nextZoom(1, 190 / 50) - 2) < 0.01);
});

test('整理积木：按 Y 排序排成单列', () => {
    const positions = cleanUpLayout([
        {id: 'a', x: 200, y: 300, height: 60},
        {id: 'b', x: 100, y: 20, height: 40},
        {id: 'c', x: 260, y: 100, height: 30}
    ]);
    assert.deepEqual(positions.get('b'), {x: 100, y: 0});
    assert.deepEqual(positions.get('c'), {x: 100, y: 40 + CLEANUP_GAP});
    assert.deepEqual(positions.get('a'), {x: 100, y: 70 + CLEANUP_GAP * 2});
});

test('整理积木：Y 相同时按 X 稳定排序', () => {
    const positions = cleanUpLayout([
        {id: 'right', x: 300, y: 50, height: 40},
        {id: 'left', x: 120, y: 50, height: 40}
    ]);
    assert.equal(positions.get('left')?.y, 0);
    assert.equal(positions.get('right')?.y, 40 + CLEANUP_GAP);
});

test('整理积木：整列对齐到现有脚本的最左 X', () => {
    const positions = cleanUpLayout([{id: 'a', x: 220, y: 0, height: 40}]);
    assert.equal(positions.get('a')?.x, 220);
});

test('整理积木：空列表返回空结果', () => {
    assert.equal(cleanUpLayout([]).size, 0);
});

test('注释：新建条目字段齐全（sb3 字段全集，默认 120×100）', () => {
    const entry = createCommentEntry(30, 40, 'block-1');
    assert.equal(entry.blockId, 'block-1');
    assert.equal(entry.x, 30);
    assert.equal(entry.y, 40);
    assert.equal(entry.width, COMMENT_DEFAULT_WIDTH);
    assert.equal(entry.height, COMMENT_DEFAULT_HEIGHT);
    assert.equal(entry.minimized, false);
    assert.equal(entry.text, '');
});

test('注释：改文本不改原表', () => {
    const entry = createCommentEntry(0, 0, null);
    const comments = {c1: entry};
    const next = withCommentText(comments, 'c1', '你好');
    assert.equal(next['c1']?.text, '你好');
    assert.equal(comments['c1']?.text, '');
});

test('注释：移动只改坐标', () => {
    const entry = createCommentEntry(0, 0, null);
    const next = withCommentPosition({c1: entry}, 'c1', 10, 20);
    assert.equal(next['c1']?.x, 10);
    assert.equal(next['c1']?.y, 20);
});

test('注释：删除指定条目', () => {
    const entry = createCommentEntry(0, 0, null);
    const next = withoutComment({c1: entry, c2: entry}, 'c1');
    assert.deepEqual(Object.keys(next), ['c2']);
});

test('注释：删除积木时清掉挂靠注释、保留独立注释', () => {
    const onBlock = createCommentEntry(0, 0, 'block-1');
    const standalone = createCommentEntry(0, 0, null);
    const next = withoutCommentsForBlocks({c1: onBlock, c2: standalone}, new Set(['block-1']));
    assert.deepEqual(Object.keys(next), ['c2']);
});

test('子树收集：只收输入时不含 next 链（含嘴内链头自身）', () => {
    const blocks = {
        a: {opcode: 'motion', next: 'b', inputs: {SUBSTACK: [2, 'c']}},
        b: {opcode: 'motion', next: null, inputs: {}},
        c: {opcode: 'control', next: 'd', inputs: {}},
        d: {opcode: 'motion', next: null, inputs: {}}
    };
    const ids = collectSubtreeIds(blocks, 'a');
    assert.ok(ids.has('a'));
    assert.ok(ids.has('c'));
    // 输入子树不沿 next 延伸：嘴内后继 d 与堆叠后继 b 都不在删除范围。
    assert.equal(ids.has('d'), false);
    assert.equal(ids.has('b'), false);
});

test('子树收集：includeNext 连同 next 链一起收（复制范围）', () => {
    const blocks = {
        a: {opcode: 'motion', next: 'b', inputs: {}},
        b: {opcode: 'motion', next: null, inputs: {}}
    };
    const ids = collectSubtreeIds(blocks, 'a', true);
    assert.deepEqual([...ids].sort(), ['a', 'b']);
});

test('删除计数：影子块不计入', () => {
    const count = countDeletableBlocks({
        a: {shadow: false},
        'menu-1': {shadow: true},
        b: {}
    });
    assert.equal(count, 2);
});

test('顶层判定：topLevel 标记或无 parent 都算顶层', () => {
    assert.equal(isTopLevelBlock({topLevel: true}), true);
    assert.equal(isTopLevelBlock({parent: null}), true);
    assert.equal(isTopLevelBlock({parent: 'a'}), false);
});

test('复制偏移：取 Blockly 粘贴防重叠位移 (28, 56)', () => {
    assert.equal(DUPLICATE_OFFSET_X, 28);
    assert.equal(DUPLICATE_OFFSET_Y, 56);
});

test('屏幕→工作区：按缩放与画布原点换算', () => {
    // 内容层左上角在视口 (100, 50)，画布内在原点 (-24, -24)，缩放 0.675。
    // (167.5 - 100) / 0.675 = 100，再加画布原点 -24 → 76。
    const point = clientToWorkspace(167.5, 117.5, 100, 50, -24, -24, 0.675);
    assert.ok(Math.abs(point.x - 76) < 1e-9);
    assert.ok(Math.abs(point.y - 76) < 1e-9);
    // 缩放 1 时一像素就是一单位。
    const one = clientToWorkspace(110, 60, 100, 50, 0, 0, 1);
    assert.equal(one.x, 10);
    assert.equal(one.y, 10);
});

test('屏幕→工作区：缩放为 0 时回退画布原点（除零兜底）', () => {
    const point = clientToWorkspace(500, 500, 100, 50, 12, 34, 0);
    assert.equal(point.x, 12);
    assert.equal(point.y, 34);
});

test('调色板拖出抓取偏移：屏幕偏移 ÷ 预览缩放 = 内在单位', () => {
    const offset = grabOffsetInWorkspace(33.75, 13.5, 0.675);
    assert.ok(Math.abs(offset.x - 50) < 1e-9);
    assert.ok(Math.abs(offset.y - 20) < 1e-9);
    // 缩放为 0 时回退零偏移（除零兜底）。
    const zero = grabOffsetInWorkspace(10, 10, 0);
    assert.deepEqual(zero, {x: 0, y: 0});
});

test('注释缩放提交：夹最小尺寸并取整', () => {
    const comments = {c1: createCommentEntry(0, 0, null)};
    const next = withCommentSize(comments, 'c1', 200, 150);
    assert.equal(next.c1.width, 200);
    assert.equal(next.c1.height, 150);
    // 低于最小值夹到 COMMENT_MIN_*。
    const small = withCommentSize(comments, 'c1', 10, 10);
    assert.equal(small.c1.width, COMMENT_MIN_WIDTH);
    assert.equal(small.c1.height, COMMENT_MIN_HEIGHT);
    // 不存在的注释原表返回（内容不变的新表）。
    const miss = withCommentSize(comments, 'none', 300, 300);
    assert.equal(miss.c1.width, COMMENT_DEFAULT_WIDTH);
    assert.notEqual(miss, comments);
});

test('注释折叠切换：minimized 写回', () => {
    const comments = {c1: createCommentEntry(0, 0, null)};
    assert.equal(comments.c1.minimized, false);
    const folded = withCommentMinimized(comments, 'c1', true);
    assert.equal(folded.c1.minimized, true);
    const unfolded = withCommentMinimized(folded, 'c1', false);
    assert.equal(unfolded.c1.minimized, false);
    // 不存在的注释原样返回。
    const miss = withCommentMinimized(comments, 'none', true);
    assert.equal(miss.c1.minimized, false);
});

test('折叠注释宽度常量：与真机顶栏小气泡口径一致', () => {
    assert.equal(COMMENT_MINIMIZED_WIDTH > 0, true);
    assert.equal(COMMENT_MIN_WIDTH, 80);
    assert.equal(COMMENT_MIN_HEIGHT, 48);
});

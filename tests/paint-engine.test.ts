// 画板状态机单测：工具状态、选区几何、选区移动、TS 侧重做栈。
//
// paint-engine.ts 是纯模块（不碰 DOM/wasm），node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    PaintEngine,
    pointInRect,
    type PaintPoint
} from '../apps/ui/src/editor/paint/paint-engine.ts';

const point = (x: number, y: number): PaintPoint => ({x, y});

test('切工具：吸管记住来源工具，其余工具清选区', () => {
    const engine = new PaintEngine();
    engine.selection = {x: 1, y: 1, width: 4, height: 4};
    engine.setTool('eyedropper');
    assert.equal(engine.tool, 'eyedropper');
    engine.setTool('brush');
    assert.equal(engine.finishEyedropper(), null, '已切走时不再回切');
    engine.setTool('eyedropper');
    assert.equal(engine.finishEyedropper(), 'brush', '吸管用完切回画笔');
    assert.equal(engine.tool, 'brush');
    engine.selection = {x: 0, y: 0, width: 2, height: 2};
    engine.setTool('line');
    assert.equal(engine.selection, null, '换工具应清掉选区');
});

test('选择工具：空白处拉选区并归一化', () => {
    const engine = new PaintEngine();
    engine.setTool('select');
    assert.equal(engine.beginDrag(point(20, 15)), 'marquee');
    engine.updateDrag(point(10, 25));
    const result = engine.endDrag();
    assert.equal(result?.kind, 'marquee');
    assert.deepEqual(result?.rect, {x: 10, y: 15, width: 10, height: 10});
    assert.equal(engine.selection?.x, 10);
    assert.equal(engine.selection?.width, 10);
});

test('选择工具：太小的拖拽视为点击，不产生选区', () => {
    const engine = new PaintEngine();
    engine.setTool('select');
    engine.beginDrag(point(5, 5));
    engine.updateDrag(point(5, 5));
    const result = engine.endDrag();
    assert.equal(result?.rect, null);
    assert.equal(engine.selection, null);
});

test('选择工具：选区内按下进入移动，位移按整数步长累计', () => {
    const engine = new PaintEngine();
    engine.setTool('select');
    engine.beginDrag(point(10, 10));
    engine.updateDrag(point(30, 20));
    engine.endDrag();
    assert.deepEqual(engine.selection, {x: 10, y: 10, width: 20, height: 10});

    // 选区内按下：move 会话
    assert.equal(engine.beginDrag(point(15, 12)), 'move');
    assert.deepEqual(engine.updateDrag(point(15.4, 12.6)), {x: 0, y: 1}, '取整后第一步');
    assert.deepEqual(engine.updateDrag(point(16.8, 12.2)), {x: 2, y: -1}, '累计取整不漂移');
    const result = engine.endDrag();
    assert.equal(result?.kind, 'move');
    assert.equal(result?.changed, true);
    assert.deepEqual(engine.selection, {x: 12, y: 10, width: 20, height: 10});
});

test('选择工具：选区外按下重新拉选区', () => {
    const engine = new PaintEngine();
    engine.setTool('select');
    engine.beginDrag(point(10, 10));
    engine.updateDrag(point(20, 20));
    engine.endDrag();
    assert.equal(engine.beginDrag(point(50, 50)), 'marquee', '选区外是新的 marquee');
    assert.equal(engine.selection, null, '拉新选区时旧选区先清掉');
});

test('点击选区未移动：不改像素', () => {
    const engine = new PaintEngine();
    engine.setTool('select');
    engine.beginDrag(point(10, 10));
    engine.updateDrag(point(20, 20));
    engine.endDrag();
    engine.beginDrag(point(12, 12));
    engine.endDrag();
    const selection = engine.selection;
    assert.ok(selection);
    assert.equal(selection.x, 10, '点击不动选区');
});

test('重做栈：撤销前压栈，新笔触清空', () => {
    const engine = new PaintEngine();
    assert.equal(engine.popRedo(), null, '空栈返回 null');
    const snapshot = new Uint8ClampedArray([1, 2, 3, 4]);
    engine.pushRedo(snapshot);
    assert.equal(engine.redoEmpty, false);
    engine.clearRedo();
    assert.equal(engine.redoEmpty, true);
    assert.equal(engine.popRedo(), null);
});

test('重做栈：后进先出且有上限', () => {
    const engine = new PaintEngine();
    for (let index = 0; index < 15; index += 1) {
        engine.pushRedo(new Uint8ClampedArray([index]));
    }
    const top = engine.popRedo();
    assert.equal(top?.[0], 14, '后进先出');
    // 上限 12：压 15 个后最老的 3 个被淘汰。
    let remaining = 1;
    while (engine.popRedo() !== null) {
        remaining += 1;
    }
    assert.equal(remaining, 12);
});

test('绘制工具的拖拽会话类型', () => {
    const engine = new PaintEngine();
    engine.setTool('brush');
    assert.equal(engine.beginDrag(point(0, 0)), 'draw');
    assert.equal(engine.updateDrag(point(5, 5)), null, 'draw 不产生位移步长');
    assert.equal(engine.endDrag()?.kind, 'draw');
    engine.setTool('fill');
    assert.equal(engine.beginDrag(point(1, 1)), 'none', '油漆桶是点击动作');
    engine.setTool('text');
    assert.equal(engine.beginDrag(point(2, 2)), 'none', '文本是点击动作');
});

test('cancelDrag：move 会话返回已落盘位移', () => {
    const engine = new PaintEngine();
    engine.setTool('select');
    engine.beginDrag(point(0, 0));
    engine.updateDrag(point(10, 10));
    engine.endDrag();
    engine.beginDrag(point(5, 5));
    engine.updateDrag(point(9, 7));
    // 位移相对按下的点：已落盘 (9-5, 7-5)。
    assert.deepEqual(engine.cancelDrag(), {x: 4, y: 2});
    assert.equal(engine.dragKind, 'none');
});

test('pointInRect 命中判定含左边界不含右边界', () => {
    const rect = {x: 0, y: 0, width: 10, height: 10};
    assert.equal(pointInRect(point(0, 0), rect), true);
    assert.equal(pointInRect(point(9, 9), rect), true);
    assert.equal(pointInRect(point(10, 5), rect), false);
    assert.equal(pointInRect(point(-1, 5), rect), false);
});

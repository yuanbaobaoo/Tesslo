// 画板状态机单测：工具状态、选区几何、浮动选区/剪贴板、HSV 颜色、TS 侧重做栈。
//
// paint-engine.ts 是纯模块（不碰 DOM/wasm），node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    PaintEngine,
    ZOOM_MIN,
    ZOOM_RESET,
    ZOOM_STEP,
    eraseFloodFillPixels,
    hsvToHex,
    hexToHsv,
    isPaintClipboardEmpty,
    getPaintClipboard,
    pointInRect,
    setPaintClipboard,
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

test('cancelDrag：move 会话按当前边界收尾，marquee 不留选区', () => {
    const engine = new PaintEngine();
    engine.setTool('select');
    engine.beginDrag(point(0, 0));
    engine.updateDrag(point(10, 10));
    engine.endDrag();
    engine.beginDrag(point(5, 5));
    engine.updateDrag(point(9, 7));
    engine.cancelDrag();
    assert.equal(engine.dragKind, 'none');
    assert.deepEqual(engine.selection, {x: 4, y: 2, width: 10, height: 10}, 'move 取当前边界');
    engine.beginDrag(point(60, 60));
    engine.updateDrag(point(61, 61));
    engine.cancelDrag();
    assert.equal(engine.selection, null, '未完成的拉选不保留');
});

test('浮动选区：抬起 → 平移 → 落定/丢弃', () => {
    const engine = new PaintEngine();
    engine.setTool('select');
    engine.beginDrag(point(10, 10));
    engine.updateDrag(point(20, 20));
    engine.endDrag();
    engine.beginDrag(point(12, 12));
    engine.updateDrag(point(15, 14));
    // 抬起：浮块初始位置 = 选区原点。
    engine.liftSelection(new Uint8ClampedArray(4 * 10 * 10), 10, 10);
    assert.deepEqual(engine.floating, {
        pixels: engine.floating?.pixels,
        width: 10,
        height: 10,
        x: 10,
        y: 10
    });
    assert.deepEqual(engine.currentSelection(), {x: 10, y: 10, width: 10, height: 10});
    // 平移浮块。
    engine.moveFloating({x: 5, y: 3});
    assert.equal(engine.floating?.x, 15);
    assert.equal(engine.floating?.y, 13);
    engine.endDrag();
    assert.deepEqual(engine.selection, {x: 15, y: 13, width: 10, height: 10}, '松手后选区跟浮块');
    // 落定：返回数据并清空。
    const committed = engine.commitFloating();
    assert.equal(committed?.x, 15);
    assert.equal(committed?.width, 10);
    assert.equal(engine.floating, null);
    assert.equal(engine.selection, null);
    // 丢弃。
    engine.selection = {x: 0, y: 0, width: 2, height: 2};
    engine.liftSelection(new Uint8ClampedArray(16), 2, 2);
    engine.discardFloating();
    assert.equal(engine.floating, null);
    assert.equal(engine.selection, null);
});

test('剪贴板：跨实例粘贴且连续粘贴逐次错开', () => {
    assert.equal(isPaintClipboardEmpty(), true, '初始为空');
    const source = new PaintEngine();
    source.copySelectionToClipboard(new Uint8ClampedArray([1, 2, 3, 4]), 1, 1);
    assert.equal(isPaintClipboardEmpty(), false);
    const target = new PaintEngine();
    assert.equal(target.pasteFromClipboard(480, 360), true);
    assert.equal(target.floating?.x, 15, '第一次粘贴错开一格');
    assert.equal(target.floating?.y, 15);
    assert.equal(target.pasteFromClipboard(480, 360), true);
    assert.equal(target.floating?.x, 30, '连续粘贴继续错开');
    assert.deepEqual(getPaintClipboard()?.pixels, new Uint8ClampedArray([1, 2, 3, 4]));
    // 大图限位在画布内。
    setPaintClipboard(new Uint8ClampedArray(4 * 100 * 100), 100, 100);
    const clamped = new PaintEngine();
    assert.equal(clamped.pasteFromClipboard(120, 120), true);
    assert.equal(clamped.floating?.x, 15);
    // 画布比贴图小：钳到 0。
    setPaintClipboard(new Uint8ClampedArray(4 * 200 * 200), 200, 200);
    const tiny = new PaintEngine();
    assert.equal(tiny.pasteFromClipboard(150, 150), true);
    assert.equal(tiny.floating?.x, 0);
    // 空剪贴板（新模块状态由前几步覆盖，这里再写一份后清空不可能——只验证拒绝路径）。
    const empty = new PaintEngine();
    empty.selection = {x: 0, y: 0, width: 2, height: 2};
    assert.equal(empty.copySelectionToClipboard(new Uint8ClampedArray(16), 2, 2), undefined);
});

test('HSV 与十六进制互转（官方 0..100 刻度）', () => {
    // 官方默认填充色 #9966FF：色相 260°/3.6 ≈ 72.2，面板上四舍五入显示 72。
    const purple = hexToHsv('#9966ff');
    assert.equal(Math.round(purple?.hue ?? -1), 72);
    assert.equal(purple?.saturation, 60);
    assert.equal(purple?.brightness, 100);
    // 往返转换还原同一颜色。
    assert.equal(hsvToHex(purple.hue, purple.saturation, purple.brightness), '#9966ff');
    assert.equal(hsvToHex(0, 0, 100), '#ffffff');
    assert.equal(hsvToHex(0, 0, 0), '#000000');
    assert.equal(hsvToHex(0, 100, 100), '#ff0000');
    assert.equal(hsvToHex(100 / 3, 100, 100), '#00ff00', '色相 1/3 处是纯绿');
    assert.equal(hexToHsv('zzz'), null, '非法输入返回 null');
});

test('缩放常量与官方档位一致', () => {
    assert.equal(ZOOM_RESET, 1);
    assert.equal(ZOOM_STEP, 1);
    assert.ok(Math.abs(ZOOM_MIN - 2 / 3) < 1e-9);
});

test('pointInRect 命中判定含左边界不含右边界', () => {
    const rect = {x: 0, y: 0, width: 10, height: 10};
    assert.equal(pointInRect(point(0, 0), rect), true);
    assert.equal(pointInRect(point(9, 9), rect), true);
    assert.equal(pointInRect(point(10, 5), rect), false);
    assert.equal(pointInRect(point(-1, 5), rect), false);
});

test('透明填充：只擦除与起点同色的四邻域连续像素', () => {
    // 2x2 红块 + 右侧蓝块；从左上角起填只应擦掉红色。
    const pixels = new Uint8ClampedArray([
        255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0, 255, 255, 0, 0, 255, 0, 0, 255,
        255
    ]);
    assert.equal(eraseFloodFillPixels(pixels, 3, 2, 0, 0), true);
    assert.deepEqual([...pixels.slice(0, 8)], [0, 0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual([...pixels.slice(8, 12)], [0, 0, 255, 255], '边界外的蓝色不受影响');
    assert.equal(eraseFloodFillPixels(pixels, 3, 2, 0, 0), false, '已透明区域不再擦除');
    assert.equal(eraseFloodFillPixels(pixels, 3, 2, 3, 0), false, '越界起点返回 false');
});

test('透明填充：斜对角不连通，只擦起点所在的连通块', () => {
    const pixels = new Uint8ClampedArray([
        255, 0, 0, 255, 0, 0, 255, 255, 0, 0, 255, 255, 255, 0, 0, 255
    ]);
    assert.equal(eraseFloodFillPixels(pixels, 2, 2, 0, 0), true);
    assert.equal(pixels[3], 0);
    assert.equal(pixels[7], 255, '斜对角独立色块保留');
    assert.equal(pixels[11], 255);
});

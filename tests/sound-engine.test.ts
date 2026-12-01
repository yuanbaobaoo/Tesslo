// 声音编辑状态机单测：选区、剪贴板、撤销栈与时长格式化。
//
// sound-engine.ts 是纯模块（不碰 DOM/wasm），node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    PITCH_RATIO,
    SoundEngine,
    UNDO_LIMIT,
    cloneBuffer,
    formatDuration,
    resampleToRate,
    type SoundBuffer
} from '../apps/ui/src/editor/sound/sound-engine.ts';
import {md5Hex} from '../apps/ui/src/editor/sound/md5.ts';

/**
 * 单声道测试缓冲。
 */
const mono = (samples: number[]): SoundBuffer => ({
    sampleRate: 48_000,
    channels: 1,
    samples: Float32Array.from(samples)
});

test('选区：归一化、夹紧与整段回退', () => {
    const engine = new SoundEngine();
    assert.deepEqual(engine.effectiveRegion(), {start: 0, end: 1}, '无选区时效果作用于整段');
    engine.setSelection(0.8, 0.2);
    assert.deepEqual(engine.selection, {start: 0.2, end: 0.8}, '起终点应自动排序');
    engine.setSelection(-1, 2);
    assert.deepEqual(engine.selection, {start: 0, end: 1}, '比例应夹紧到 0..1');
    engine.clearSelection();
    assert.equal(engine.selection, null);
});

test('复制：有选区取选区，无选区取整段', () => {
    const engine = new SoundEngine();
    // 用 2 的幂采样值避免 Float32 量化误差干扰断言。
    const buffer = mono([0.125, 0.25, 0.5, 0.75]);
    engine.setSelection(0.25, 0.75);
    const clip = engine.copy(buffer);
    assert.deepEqual([...clip.samples], [0.25, 0.5], '选区帧应被复制');
    engine.clearSelection();
    const whole = engine.copy(buffer);
    assert.equal(whole.samples.length, 4, '无选区复制整段');
    assert.equal(engine.clipboard, whole);
});

test('粘贴：无选区插到播放头，缺播放头贴到末尾，有选区替换', () => {
    const engine = new SoundEngine();
    const buffer = mono([0.125, 0.25, 0.5, 0.75]);
    engine.setSelection(0.25, 0.75);
    engine.copy(buffer);
    engine.clearSelection();
    engine.playhead = 0.5;
    const inserted = engine.paste(buffer);
    assert.ok(inserted);
    assert.deepEqual(
        [...inserted.buffer.samples],
        [0.125, 0.25, 0.25, 0.5, 0.5, 0.75],
        '应插在播放头'
    );
    engine.playhead = null;
    engine.clearSelection();
    const appended = engine.paste(buffer);
    assert.ok(appended);
    assert.deepEqual(
        [...appended.buffer.samples],
        [0.125, 0.25, 0.5, 0.75, 0.25, 0.5],
        '无播放头贴末尾'
    );
    engine.setSelection(0.5, 1);
    const replaced = engine.paste(buffer);
    assert.ok(replaced);
    assert.deepEqual([...replaced.buffer.samples], [0.125, 0.25, 0.25, 0.5], '选区应被替换');
    assert.ok(replaced.selection.start > 0.4 && replaced.selection.end <= 1, '粘贴段应被选中');
    const empty = new SoundEngine();
    assert.equal(empty.paste(buffer), null, '剪贴板为空时不应粘贴');
});

test('删除：去掉选区、无选区不动、删空回退到一个静音样本', () => {
    const engine = new SoundEngine();
    const buffer = mono([0.125, 0.25, 0.5, 0.75]);
    assert.equal(engine.deleteSelection(buffer), null, '无选区不应删除');
    engine.setSelection(0.25, 0.75);
    const deleted = engine.deleteSelection(buffer);
    assert.ok(deleted);
    assert.deepEqual([...(deleted?.samples ?? [])], [0.125, 0.75], '选区帧应被删除');
    assert.equal(engine.selection, null, '删除后选区应清空');
    engine.setSelection(0, 1);
    const emptied = engine.deleteSelection(deleted ?? buffer);
    assert.ok(emptied);
    assert.deepEqual([...(emptied?.samples ?? [])], [0], '删空应剩一个静音样本（官方行为）');
});

test('撤销栈：新编辑作废重做，快照上限与画板一致', () => {
    const engine = new SoundEngine();
    let current = mono([0]);
    for (let step = 0; step < UNDO_LIMIT + 3; step += 1) {
        engine.recordEdit(current);
        current = mono([step + 1]);
    }
    // 撤到底只能撤 UNDO_LIMIT 步。
    let undoCount = 0;
    while (engine.undo(current) !== null) {
        undoCount += 1;
    }
    assert.equal(undoCount, UNDO_LIMIT, `撤销深度应为 ${UNDO_LIMIT}`);
    // 新编辑作废重做。
    engine.recordEdit(current);
    const undone = engine.undo(current);
    assert.ok(undone);
    const redone = engine.redo(undone ?? current);
    assert.ok(redone);
    engine.recordEdit(redone ?? current);
    assert.equal(engine.redoEmpty, true, '新编辑应作废重做栈');
    assert.equal(engine.redo(current), null);
});

test('撤销栈：切声音清栈但保留剪贴板', () => {
    const engine = new SoundEngine();
    const buffer = mono([0.1, 0.2]);
    engine.copy(buffer);
    engine.recordEdit(buffer);
    engine.resetForSound();
    assert.equal(engine.undoEmpty, true, '切声音应清撤销栈');
    assert.equal(engine.redoEmpty, true);
    assert.ok(engine.clipboard !== null, '剪贴板是会话级，不应被清');
});

test('重采样与克隆：剪贴板跨采样率粘贴时插值', () => {
    const buffer: SoundBuffer = {
        sampleRate: 44_100,
        channels: 1,
        samples: Float32Array.from([0, 1])
    };
    const same = resampleToRate(buffer, 44_100);
    assert.equal(same.sampleRate, 44_100);
    assert.notEqual(same.samples, buffer.samples, '应返回拷贝');
    const up = resampleToRate(buffer, 88_200);
    assert.equal(up.samples.length, 4, '翻倍采样率应翻倍帧数');
    assert.ok(Math.abs((up.samples[1] ?? 0) - 0.5) < 1e-6, '中点应线性插值到 0.5');
    const cloned = cloneBuffer(buffer);
    cloned.samples[0] = 9;
    assert.equal(buffer.samples[0], 0, '克隆不应共享采样');
});

test('faster/slower 后的选区换算与时长文案', () => {
    // 前半为选区：总长 10000 帧 → 选区 5000 帧 → 加快后 floor(5000/r) 帧。
    const previousFrames = 10_000;
    const region = {start: 0.5, end: 1};
    const newRegionFrames = Math.floor(previousFrames / 2 / PITCH_RATIO);
    const nextFrames = previousFrames / 2 + newRegionFrames;
    const adjusted = SoundEngine.adjustedRegion(
        previousFrames,
        nextFrames,
        region,
        newRegionFrames
    );
    assert.ok(
        Math.abs(adjusted.start - previousFrames / 2 / nextFrames) < 1e-9,
        '选区起点帧不变，比例按新总长换算'
    );
    assert.ok(Math.abs(adjusted.end - 1) < 1e-9, '选区终点应贴到末尾');
    assert.equal(formatDuration(0), '0:00');
    assert.equal(formatDuration(65), '1:05');
    assert.equal(formatDuration(Number.NaN), '0:00');
    assert.equal(PITCH_RATIO > 1.25 && PITCH_RATIO < 1.26, true, '音高比应是大三度');
});

test('md5：RFC 1321 向量', () => {
    const encoder = new TextEncoder();
    assert.equal(md5Hex(new Uint8Array(0)), 'd41d8cd98f00b204e9800998ecf8427e');
    assert.equal(md5Hex(encoder.encode('abc')), '900150983cd24fb0d6963f7d28e17f72');
    assert.equal(
        md5Hex(encoder.encode('The quick brown fox jumps over the lazy dog')),
        '9e107d9d372bb6826bd81d3542a419d6'
    );
});

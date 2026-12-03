// 录制试听步裁剪纯逻辑单测：手柄夹取、最小间隔、按比例切片、时间标签
// 与录制停止时的自动预置选区。
//
// trim-model.ts 是纯模块（不碰 DOM/AudioContext），node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    MIN_TRIM_LENGTH,
    TRIM_WINDOW_CHUNKS,
    clampTrimEnd,
    clampTrimStart,
    detectTrimRange,
    formatTrimValue,
    trimBuffer
} from '../apps/ui/src/editor/sound/trim-model.ts';
import {RMS_CHUNK, type SoundBuffer} from '../apps/ui/src/editor/sound/sound-engine.ts';

/**
 * 正弦幅度（0.5 时块 RMS 约 0.8，远高于 max/8 阈值）。
 */
const TONE_AMPLITUDE = 0.5;
/**
 * 正弦频率（Hz）。
 */
const TONE_FREQUENCY = 440;

/**
 * 生成指定帧范围内有正弦、其余静音的采样。
 */
const toneRange = (frames: number, from: number, to: number, sampleRate = 48_000): Float32Array => {
    const samples = new Float32Array(frames);
    for (let index = from; index < Math.min(to, frames); index += 1) {
        samples[index] =
            Math.sin((2 * Math.PI * TONE_FREQUENCY * index) / sampleRate) * TONE_AMPLITUDE;
    }
    return samples;
};

/**
 * 逐帧递增的单声道缓冲（采样值 = 帧号，便于断言切片边界）。
 */
const rampBuffer = (frames: number, sampleRate = 48_000): SoundBuffer => {
    const samples = new Float32Array(frames);
    for (let index = 0; index < frames; index += 1) {
        samples[index] = index;
    }
    return {sampleRate, channels: 1, samples};
};

test('左柄夹取：不小于 0，且不越过右柄减最小间隔', () => {
    assert.equal(clampTrimStart(0.3, 1), 0.3);
    assert.equal(clampTrimStart(-0.2, 1), 0);
    assert.equal(clampTrimStart(0.99, 0.5), 0.5 - MIN_TRIM_LENGTH);
    assert.equal(clampTrimStart(Number.NaN, 0.4), 0);
    // 右柄在 0 时上界退化为 0（不出现负区间）。
    assert.equal(clampTrimStart(0.2, 0), 0);
});

test('右柄夹取：不大于 1，且不小于左柄加最小间隔', () => {
    assert.equal(clampTrimEnd(0.8, 0.2), 0.8);
    assert.equal(clampTrimEnd(1.5, 0.2), 1);
    assert.equal(clampTrimEnd(0.1, 0.5), 0.5 + MIN_TRIM_LENGTH);
    assert.equal(clampTrimEnd(Number.NaN, 0.5), 1);
    // 左柄在 1 时下界收敛到 1（不出现越界区间）。
    assert.equal(clampTrimEnd(0.6, 1), 1);
});

test('按比例切片：1.2s / 48kHz 单声道取 0.25..0.8333', () => {
    const buffer = rampBuffer(57_600);
    const clipped = trimBuffer(buffer, 0.25, 0.833_3);
    const startFrame = Math.floor(0.25 * 57_600);
    const endFrame = Math.floor(0.833_3 * 57_600);
    assert.equal(clipped.samples.length, endFrame - startFrame, '帧数按 floor 起止差');
    assert.equal(clipped.samples[0], startFrame, '首采样应对齐起点帧');
    assert.equal(clipped.samples.at(-1), endFrame - 1, '末采样应对齐终点前一帧');
    assert.equal(clipped.sampleRate, buffer.sampleRate, '不重采样');
    assert.equal(clipped.channels, 1);
    // 时长约 0.7s（floor 取整误差 < 2 帧）。
    const seconds = clipped.samples.length / clipped.sampleRate;
    assert.ok(Math.abs(seconds - 0.7) < 2 / buffer.sampleRate, `场景时长 ${seconds}`);
});

test('按比例切片：立体声按帧切并保留两条声道', () => {
    // 100 帧立体声，帧 f 的两条采样分别为 f 与 1000+f。
    const frames = 100;
    const samples = new Float32Array(frames * 2);
    for (let frame = 0; frame < frames; frame += 1) {
        samples[frame * 2] = frame;
        samples[frame * 2 + 1] = 1000 + frame;
    }
    const clipped = trimBuffer({sampleRate: 44_100, channels: 2, samples}, 0.5, 1);
    assert.equal(clipped.samples.length, 100, '50 帧 × 2 声道');
    assert.equal(clipped.samples[0], 50);
    assert.equal(clipped.samples[1], 1050);
    assert.equal(clipped.channels, 2);
    assert.equal(clipped.sampleRate, 44_100);
});

test('最小间隔兜底：极限拖动仍保留最小间隔', () => {
    const buffer = rampBuffer(1000);
    const clipped = trimBuffer(buffer, 0.5, 0.500_1);
    // 起止同点时按 1% 最小间隔兜底（1000 帧 → 10 帧）。
    assert.equal(clipped.samples.length, MIN_TRIM_LENGTH * 1000);
    assert.equal(trimBuffer(buffer, 1, 1).samples.length, MIN_TRIM_LENGTH * 1000, '末端也保间隔');
});

test('空缓冲：返回同采样率同声道数的空样本', () => {
    const empty = trimBuffer({sampleRate: 48_000, channels: 1, samples: new Float32Array(0)}, 0, 1);
    assert.equal(empty.samples.length, 0);
    assert.equal(empty.sampleRate, 48_000);
    assert.equal(empty.channels, 1);
});

test('时间标签：一位小数（0.0s 的数值部分）', () => {
    assert.equal(formatTrimValue(0.3), '0.3');
    assert.equal(formatTrimValue(0), '0.0');
    assert.equal(formatTrimValue(-1), '0.0');
    assert.equal(formatTrimValue(Number.NaN), '0.0');
    assert.equal(formatTrimValue(1.26), '1.3');
});

test('自动预置选区：首尾静音被裁（阈值 max/8、±2 块）', () => {
    // 80 块：前 2 块与后 4 块静音，其余正弦。
    const frames = RMS_CHUNK * 80;
    const samples = toneRange(frames, RMS_CHUNK * 2, frames - RMS_CHUNK * 4);
    const range = detectTrimRange(samples, 48_000);
    // first=3、last=76 → start=max(2,1)/80、end=(76+2)/80。
    assert.ok(Math.abs(range.start - 2 / 80) < 1e-6, `起点 ${range.start}`);
    assert.ok(Math.abs(range.end - 78 / 80) < 1e-6, `终点 ${range.end}`);
    assert.ok(range.end - range.start > MIN_TRIM_LENGTH);
});

test('自动预置选区：全静音回退 0..1', () => {
    const range = detectTrimRange(new Float32Array(RMS_CHUNK * 40), 48_000);
    assert.deepEqual(range, {start: 0, end: 1});
});

test('自动预置选区：全有声回退 0..1', () => {
    const frames = RMS_CHUNK * 40;
    const range = detectTrimRange(toneRange(frames, 0, frames), 48_000);
    assert.deepEqual(range, {start: 0, end: 1});
});

test('自动预置选区：只有尾部静音时裁掉尾部并保留 2 块窗口', () => {
    // 前 40 块有声、后 40 块静音：first=1、last=40。
    const frames = RMS_CHUNK * 80;
    const samples = toneRange(frames, 0, RMS_CHUNK * 40);
    const range = detectTrimRange(samples, 48_000);
    assert.ok(Math.abs(range.start - 2 / 80) < 1e-6, `起点 ${range.start}`);
    assert.ok(Math.abs(range.end - (40 + TRIM_WINDOW_CHUNKS) / 80) < 1e-6, `终点 ${range.end}`);
    assert.ok(range.end < 0.6, '尾部静音应被裁掉');
});

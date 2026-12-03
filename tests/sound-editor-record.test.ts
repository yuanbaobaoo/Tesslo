// 声音编辑器 M5-3b 纯逻辑单测：录制状态机、「录制N」命名、时长文案与波形纯函数。
//
// record-model.ts 与 sound-engine.ts 都是纯模块（不碰 DOM/wasm/MediaRecorder），
// node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    RecordPhase,
    RecordPhaseEvent,
    nextRecordName,
    nextRecordPhase
} from '../apps/ui/src/editor/sound/record-model.ts';
import {
    RMS_CHUNK,
    buildWavePath,
    computeWaveLevels,
    formatDuration,
    formatSoundDetails,
    type SoundBuffer
} from '../apps/ui/src/editor/sound/sound-engine.ts';

/**
 * 单声道测试缓冲。
 */
const mono = (samples: number[], sampleRate = 48_000): SoundBuffer => ({
    sampleRate,
    channels: 1,
    samples: Float32Array.from(samples)
});

test('录制状态机：合法迁移', () => {
    // 申请 → 授权 → 就绪 → 开始 → 录制中 → 停止 → 试听 → 重录回就绪。
    assert.equal(
        nextRecordPhase(RecordPhase.requesting, RecordPhaseEvent.granted),
        RecordPhase.ready
    );
    assert.equal(
        nextRecordPhase(RecordPhase.requesting, RecordPhaseEvent.denied),
        RecordPhase.denied
    );
    assert.equal(nextRecordPhase(RecordPhase.ready, RecordPhaseEvent.start), RecordPhase.recording);
    assert.equal(nextRecordPhase(RecordPhase.recording, RecordPhaseEvent.stop), RecordPhase.review);
    // 录制中止（解码失败）回就绪以便重试。
    assert.equal(nextRecordPhase(RecordPhase.recording, RecordPhaseEvent.abort), RecordPhase.ready);
    assert.equal(nextRecordPhase(RecordPhase.review, RecordPhaseEvent.rerecord), RecordPhase.ready);
});

test('录制状态机：非法迁移一律返回 null（调用方保持原相位）', () => {
    // 未授权不能直接开录；录制中不能直接重录；试听步不能再停止。
    assert.equal(nextRecordPhase(RecordPhase.requesting, RecordPhaseEvent.start), null);
    assert.equal(nextRecordPhase(RecordPhase.denied, RecordPhaseEvent.start), null);
    assert.equal(nextRecordPhase(RecordPhase.ready, RecordPhaseEvent.stop), null);
    assert.equal(nextRecordPhase(RecordPhase.recording, RecordPhaseEvent.start), null);
    assert.equal(nextRecordPhase(RecordPhase.recording, RecordPhaseEvent.rerecord), null);
    assert.equal(nextRecordPhase(RecordPhase.review, RecordPhaseEvent.stop), null);
    assert.equal(nextRecordPhase(RecordPhase.review, RecordPhaseEvent.granted), null);
    assert.equal(nextRecordPhase(RecordPhase.ready, RecordPhaseEvent.granted), null);
});

test('「录制N」命名：后缀最大值 + 1，无录制名从 1 起', () => {
    assert.equal(nextRecordName([]), '录制1');
    assert.equal(nextRecordName(['Meow', '汪汪']), '录制1');
    assert.equal(nextRecordName(['录制1']), '录制2');
    assert.equal(nextRecordName(['Meow', '录制2', '录制1']), '录制3');
    assert.equal(nextRecordName(['录制10', '录制3']), '录制11');
    // 非纯数字后缀（如「录制备份」）不参与取值。
    assert.equal(nextRecordName(['录制备份']), '录制1');
    // 「录制」本体没有后缀，同样不参与。
    assert.equal(nextRecordName(['录制']), '录制1');
    // 英文前缀（i18n 传入）按同一规则取号。
    assert.equal(nextRecordName([], 'recording'), 'recording1');
    assert.equal(nextRecordName(['recording1', 'recording2'], 'recording'), 'recording3');
    assert.equal(nextRecordName(['录制1'], 'recording'), 'recording1');
});

test('时长文案：卡片 details 三位小数（master sound-tab 口径）', () => {
    // Meow 官方时长 0.8828125s → 真机显示 0.883。
    assert.equal(formatSoundDetails(0.882_812_5), '0.883');
    assert.equal(formatSoundDetails(0), '0.000');
    assert.equal(formatSoundDetails(65.2), '65.200');
    assert.equal(formatSoundDetails(Number.NaN), '0.000');
    assert.equal(formatSoundDetails(-1), '0.000');
});

test('时长文案：录制计时钟面 m:ss', () => {
    assert.equal(formatDuration(0), '0:00');
    assert.equal(formatDuration(4.6), '0:05');
    assert.equal(formatDuration(65), '1:05');
    assert.equal(formatDuration(Number.NaN), '0:00');
});

test('波形电平：按 RMS_CHUNK 分块，公式 sqrt(sqrt(均方) / 0.55)', () => {
    // 1024 个 0.55 幅度样本 → 均方 0.55² → rms 0.55 → 官方公式电平恰为 1。
    const constant = mono(new Array(RMS_CHUNK).fill(0.55));
    const levels = computeWaveLevels(constant);
    assert.equal(levels.length, 1, '恰好一块');
    assert.ok(Math.abs((levels[0] ?? 0) - 1) < 1e-6, '块电平应为 1（Float32 容差）');
    // 两块半：块数向上取整。
    const twoAndHalf = mono(new Array(RMS_CHUNK * 2 + 100).fill(0));
    assert.equal(computeWaveLevels(twoAndHalf).length, 3, '不足一块也算一块');
    // 静音 → 电平 0。
    const silent = computeWaveLevels(mono(new Array(RMS_CHUNK).fill(0)));
    assert.equal(silent[0], 0);
});

test('波形路径：抽稀、闭合与空数据', () => {
    assert.equal(buildWavePath([], 600, 160), '', '无电平不出路径');
    const single = buildWavePath([1], 600, 160);
    assert.ok(single.startsWith('M0 0'), '路径应从 M0 0 起');
    assert.ok(single.endsWith('Z'), '路径应闭合');
    // 大数据被抽稀：仍能生成且长度有限。
    const many = buildWavePath(new Array(5000).fill(0.5), 600, 160);
    assert.ok(many.length > 0 && many.length < 100_000, '抽稀后路径规模可控');
    // 两点电平：上下半周对称（含负坐标）。
    const two = buildWavePath([1, 1], 600, 160);
    assert.ok(two.includes('-80'), '负半周应出现 -height/2 坐标');
});

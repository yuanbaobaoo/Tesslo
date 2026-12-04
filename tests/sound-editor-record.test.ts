// 声音编辑器 M5-3b 纯逻辑单测：录制状态机、「录制N」命名、时长文案与波形纯函数。
//
// record-model.ts 与 sound-engine.ts 都是纯模块（不碰 DOM/wasm/MediaRecorder），
// node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    MIC_PERMISSION_DENIED_KEY,
    RECORD_FAILURE_PHASES,
    RecordPhase,
    RecordPhaseEvent,
    createMicPermissionGuard,
    nextRecordName,
    nextRecordPhase
} from '../apps/ui/src/editor/sound/record-model.ts';
import {
    RMS_CHUNK,
    buildWavePath,
    computeWaveLevels,
    formatDuration,
    formatSoundDetails,
    rmsLevelFromSquares,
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

test('录制状态机：失败态与重试（权限拒绝后只有显式重试才回到申请中）', () => {
    // 申请 → 环境不支持 / 其它失败。
    assert.equal(
        nextRecordPhase(RecordPhase.requesting, RecordPhaseEvent.unsupported),
        RecordPhase.unsupported
    );
    assert.equal(
        nextRecordPhase(RecordPhase.requesting, RecordPhaseEvent.failed),
        RecordPhase.error
    );
    // 三个失败态都只认「重试」事件回到申请中。
    for (const phase of RECORD_FAILURE_PHASES) {
        assert.equal(nextRecordPhase(phase, RecordPhaseEvent.retry), RecordPhase.requesting);
        // 失败态不会自动回到申请中：其它事件一律非法。
        assert.equal(nextRecordPhase(phase, RecordPhaseEvent.granted), null);
        assert.equal(nextRecordPhase(phase, RecordPhaseEvent.start), null);
        assert.equal(nextRecordPhase(phase, RecordPhaseEvent.denied), null);
    }
    // 申请中与就绪态不认「重试」。
    assert.equal(nextRecordPhase(RecordPhase.requesting, RecordPhaseEvent.retry), null);
    assert.equal(nextRecordPhase(RecordPhase.ready, RecordPhaseEvent.retry), null);
    assert.equal(nextRecordPhase(RecordPhase.recording, RecordPhaseEvent.retry), null);
    assert.equal(nextRecordPhase(RecordPhase.review, RecordPhaseEvent.retry), null);
});

test('麦克风权限记忆：被拒后不再自动申请，显式重试才清记忆', () => {
    const values = new Map<string, string>();
    const guard = createMicPermissionGuard({
        get: key => values.get(key) ?? '',
        set: (key, value) => {
            values.set(key, value);
        },
        remove: key => {
            values.delete(key);
        }
    });
    // 键名与偏好层约定一致（tesslo. 前缀，值是字符串）。
    assert.equal(MIC_PERMISSION_DENIED_KEY, 'tesslo.mic.permission-denied');
    // 初始没有拒绝记忆：本次打开应自动申请。
    assert.equal(guard.remembered(), false);
    assert.equal(guard.shouldRequestOnOpen(), true);
    // 权限被拒：记住拒绝（值是字符串）。
    guard.rememberDenied();
    assert.equal(guard.remembered(), true);
    assert.equal(guard.shouldRequestOnOpen(), false);
    assert.equal(values.get(MIC_PERMISSION_DENIED_KEY), '1');
    // 用户显式重试：清掉记忆，恢复自动申请。
    guard.forget();
    assert.equal(guard.remembered(), false);
    assert.equal(guard.shouldRequestOnOpen(), true);
    assert.equal(values.has(MIC_PERMISSION_DENIED_KEY), false);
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

test('电平尺度：官方口径 sqrt(rms / 0.55)（不是 sqrt(均方 / 0.55)）', () => {
    // 官方 computeRMS 三步：rms = sqrt(均方) → 除 scaling → 再开方。
    // 旧实现漏了一次开方（sqrt(均方/0.55) = rms/0.7416），低电平段被压扁。
    const amplitude = 0.036;
    const samples = new Array(2048).fill(amplitude);
    const sum = samples.reduce((acc, value) => acc + value * value, 0);
    const level = rmsLevelFromSquares(sum, samples.length);
    assert.ok(
        Math.abs(level - Math.sqrt(amplitude / 0.55)) < 1e-9,
        `电平应为 sqrt(rms/0.55)：${level}`
    );
    // 旧公式给出的值明显更小（同一段信号尺度差了 5 倍以上）。
    const legacy = Math.sqrt(sum / samples.length / 0.55);
    assert.ok(level > legacy * 5, `新公式应显著高于旧公式：${level} vs ${legacy}`);
});

test('电平尺度：录制中实时波形与试听波形必须同一尺度', () => {
    // 同一段样本：逐帧口径（录制中实时波形）与分块口径（试听波形）必须给出同一个电平。
    const buffer = mono([0.1, -0.2, 0.3, -0.05, 0.22, -0.11]);
    const sum = buffer.samples.reduce((acc, value) => acc + value * value, 0);
    const frameLevel = rmsLevelFromSquares(sum, buffer.samples.length);
    const chunkLevel = computeWaveLevels(buffer)[0] ?? -1;
    assert.equal(frameLevel, chunkLevel, '两处电平必须逐位一致');
    // 官方两处都走 computeRMS：数值上也应等于 sqrt(rms/0.55)。
    const rms = Math.sqrt(sum / buffer.samples.length);
    assert.ok(Math.abs(frameLevel - Math.sqrt(rms / 0.55)) < 1e-9);
});

test('电平尺度：低电平信号在波形视口里仍看得见起伏（不再只有 1px）', () => {
    // 真机实测本机麦克风 rms 量级约 0.036：旧公式只有约 4px 高，新公式约 19px。
    const amplitude = 0.036;
    const samples = new Array(2048).fill(amplitude);
    const sum = samples.reduce((acc, value) => acc + value * value, 0);
    const level = rmsLevelFromSquares(sum, samples.length);
    const viewBoxHeight = 150;
    const legacyHeight = (viewBoxHeight * Math.sqrt(sum / samples.length / 0.55)) / 2;
    const height = (viewBoxHeight * level) / 2;
    assert.ok(legacyHeight < 5, `旧口径只有约 ${legacyHeight.toFixed(1)}px（缺陷现象）`);
    assert.ok(height > 15, `新口径应明显可见：${height.toFixed(1)}px`);
});

test('电平尺度：空样本与零样本给出 0', () => {
    assert.equal(rmsLevelFromSquares(0, 0), 0);
    assert.equal(rmsLevelFromSquares(0, 128), 0);
});

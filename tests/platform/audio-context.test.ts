// 音频上下文状态判定与恢复的契约测试（platform/audio-context.ts）。
//
// 背景：自动播放策略下 `resume()` 可能失败；失败而无人接管时 analyser 永远
// 读到全零——波形是直线、响度恒为 0，看起来像「麦克风没声音」，实际是上下文
// 根本没跑起来。本模块是录制波形与响度采集共用的唯一口径。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    audioFaultOf,
    isClosedContextError,
    readAudioContextState,
    resumeAudioContext
} from '../../apps/ui/src/platform/audio-context.ts';

/**
 * 造一个可控状态的假 AudioContext。
 *
 * @param state - 初始状态。
 * @param options - 行为开关。
 * @returns 假上下文实例。
 */
function fakeContext(
    state: 'running' | 'suspended' | 'closed',
    options: {recovers?: boolean; throws?: boolean} = {}
): AudioContext & {resumeCalls: number} {
    const context = {
        state,
        resumeCalls: 0,
        async resume(): Promise<void> {
            context.resumeCalls += 1;
            if (options.throws === true) {
                const error = new Error('Cannot resume a closed AudioContext');
                error.name = 'InvalidStateError';
                throw error;
            }
            if (options.recovers === true) {
                context.state = 'running';
            }
        },
        close(): Promise<void> {
            context.state = 'closed';
            return Promise.resolve();
        }
    };
    return context as unknown as AudioContext & {resumeCalls: number};
}

test('上下文状态：running / suspended / closed / unknown / null', () => {
    assert.equal(readAudioContextState(fakeContext('running')), 'running');
    assert.equal(readAudioContextState(fakeContext('suspended')), 'suspended');
    assert.equal(readAudioContextState(fakeContext('closed')), 'closed');
    // 状态未知（老浏览器 / 测试替身没有 state）按 unknown 处理，不阻塞读数。
    assert.equal(readAudioContextState({} as AudioContext), 'unknown');
    assert.equal(readAudioContextState(null), 'unknown');
});

test('故障分类：只有 suspended / closed 需要用户介入', () => {
    assert.equal(audioFaultOf(fakeContext('running')), null);
    assert.equal(audioFaultOf(fakeContext('suspended')), 'suspended');
    assert.equal(audioFaultOf(fakeContext('closed')), 'closed');
    assert.equal(audioFaultOf(null), null);
});

test('恢复：已在 running 时直接放行且不再调 resume', async () => {
    const context = fakeContext('running');
    assert.equal(await resumeAudioContext(context), true);
    assert.equal(context.resumeCalls, 0);
});

test('恢复：suspended 且 resume 成功 → 回到 running', async () => {
    const context = fakeContext('suspended', {recovers: true});
    assert.equal(await resumeAudioContext(context), true);
    assert.equal(context.resumeCalls, 1);
    assert.equal(context.state, 'running');
});

test('恢复：suspended 且 resume 失败 → 不恢复成功（不抛异常）', async () => {
    const context = fakeContext('suspended', {throws: true});
    assert.equal(await resumeAudioContext(context), false);
    assert.equal(context.resumeCalls, 1);
});

test('恢复：已 closed 的上下文不再调 resume（再调只会抛 InvalidStateError）', async () => {
    const context = fakeContext('closed');
    assert.equal(await resumeAudioContext(context), false);
    assert.equal(context.resumeCalls, 0);
});

test('恢复：空上下文返回 false', async () => {
    assert.equal(await resumeAudioContext(null), false);
});

test('已关闭异常识别：InvalidStateError + closed AudioContext', () => {
    const error = new Error('Cannot resume a closed AudioContext');
    error.name = 'InvalidStateError';
    assert.equal(isClosedContextError(error), true);
    // 消息里带 closed AudioContext 也算。
    assert.equal(isClosedContextError(new Error('Cannot resume a closed AudioContext')), true);
    // 其它错误不算。
    assert.equal(isClosedContextError(new Error('NotAllowedError')), false);
    assert.equal(isClosedContextError(new TypeError('x')), false);
    assert.equal(isClosedContextError(null), false);
    assert.equal(isClosedContextError('closed'), false);
});

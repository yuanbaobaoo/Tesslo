// 音频上下文状态判定与恢复：录制波形与响度采集共用同一口径。
//
// 事实前提：自动播放策略下 `AudioContext.resume()` 可能失败（被拒、迟到、
// 或上下文已关闭抛 `InvalidStateError`）。一旦失败而无人接管，analyser 永远
// 读到全零——波形是一条直线、响度恒为 0，看起来像「麦克风没声音」，实际是
// 上下文根本没跑起来。本模块给出唯一口径：显式读状态、按需恢复、closed
// 单独识别，绝不把「没跑起来」伪装成「真的静音」。

/**
 * 音频上下文状态（对应 Web Audio 的 `AudioContextState`）。
 */
export type AudioContextState = 'running' | 'suspended' | 'closed' | 'unknown';

/**
 * 需要用户介入的音频故障分类。
 */
export type AudioFault = 'suspended' | 'closed';

/**
 * 读音频上下文状态。
 *
 * 取不到合法状态时返回 `unknown`（老浏览器或测试替身没有 `state`）：调用方 对 `unknown` 按「在跑」处理，不因此阻塞读数。
 *
 * @param context - 音频上下文；为空时返回 `unknown`。
 * @returns 上下文状态。
 */
export function readAudioContextState(context: AudioContext | null): AudioContextState {
    if (context === null) {
        return 'unknown';
    }
    const state = context.state;
    if (state === 'running' || state === 'suspended' || state === 'closed') {
        return state;
    }
    return 'unknown';
}

/**
 * 取当前需要用户介入的音频故障分类。
 *
 * @param context - 音频上下文。
 * @returns 故障分类；上下文正常时为 null。
 */
export function audioFaultOf(context: AudioContext | null): AudioFault | null {
    const state = readAudioContextState(context);
    if (state === 'closed') {
        return 'closed';
    }
    if (state === 'suspended') {
        return 'suspended';
    }
    return null;
}

/**
 * 异常是否表示「上下文已关闭」。
 *
 * 关闭后的上下文再调 `resume()` 会抛 `InvalidStateError: Cannot resume a closed
 * AudioContext`；此时只能重建上下文，不能靠重试恢复。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 是否为「上下文已关闭」异常。
 */
export function isClosedContextError(cause: unknown): boolean {
    if (typeof cause !== 'object' || cause === null) {
        return false;
    }
    const error = cause as {name?: unknown; message?: unknown};
    const name = typeof error.name === 'string' ? error.name : '';
    const message = typeof error.message === 'string' ? error.message : '';
    if (message.includes('closed AudioContext')) {
        return true;
    }
    return name === 'InvalidStateError' && message.toLowerCase().includes('closed');
}

/**
 * 尝试把音频上下文恢复到 running。
 *
 * 本函数不抛异常：失败时按恢复后的状态给出结论（`closed` 与仍非 running 都算没恢复成功）。已关闭的上下文直接返回 false——再调 `resume()` 只会抛
 * `InvalidStateError`，必须由调用方重建上下文。
 *
 * @param context - 音频上下文；为空时返回 false。
 * @returns 恢复后是否处于 running（状态未知时按已恢复处理）。
 */
export async function resumeAudioContext(context: AudioContext | null): Promise<boolean> {
    if (context === null) {
        return false;
    }
    const before = readAudioContextState(context);
    if (before === 'running') {
        return true;
    }
    if (before === 'closed') {
        return false;
    }
    try {
        await context.resume();
    } catch {
        // 失败原因（拒绝 / 已关闭）交给恢复后的状态判定，不在这里抛。
    }
    const after = readAudioContextState(context);
    return after === 'running' || after === 'unknown';
}

// 录制弹窗的纯逻辑：相位状态机与「录制N」命名。
//
// 语义照官方 scratch-gui 录制链路（containers/recording-step.jsx + 录制弹窗）：
// 打开弹窗先申请麦克风（requesting），授权后进入就绪（ready），按下开始
// 录制（recording），再按停止进入试听（review），可重录或保存。纯模块，
// 不碰 DOM / MediaRecorder，node:test 直接单测。

/**
 * 录制弹窗相位
 */
export const RecordPhase = {
    /**
     * 正在申请麦克风权限（弹窗刚打开）。
     */
    requesting: 'requesting',
    /**
     * 权限被拒或环境不支持（弹窗内提示，可关闭）。
     */
    denied: 'denied',
    /**
     * 已授权待录制（提示点击下方按钮开始）。
     */
    ready: 'ready',
    /**
     * 录制中（计时走动，再按停止）。
     */
    recording: 'recording',
    /**
     * 已录完试听（可播放/停止、重新录制、保存）。
     */
    review: 'review'
} as const;

/**
 * 录制弹窗相位。
 */
export type RecordPhase = (typeof RecordPhase)[keyof typeof RecordPhase];

/**
 * 录制相位事件
 */
export const RecordPhaseEvent = {
    /**
     * 麦克风授权成功。
     */
    granted: 'granted',
    /**
     * 麦克风被拒或环境不可用。
     */
    denied: 'denied',
    /**
     * 按下圆形录制按钮（开始录制）。
     */
    start: 'start',
    /**
     * 再次按下（停止录制并解码）。
     */
    stop: 'stop',
    /**
     * 录制中止（解码失败等异常，回到就绪以便重试）。
     */
    abort: 'abort',
    /**
     * 试听步点「重新录制」。
     */
    rerecord: 'rerecord'
} as const;

/**
 * 录制相位事件。
 */
export type RecordPhaseEvent = (typeof RecordPhaseEvent)[keyof typeof RecordPhaseEvent];

/**
 * 「录制N」命名的前缀（官方保存名为 `recording1`，取 zh-cn 口径）。
 */
const RECORD_NAME_PREFIX = '录制';

/**
 * 录制状态机：给出现相位与事件后的下一相位。
 *
 * @param phase - 现相位。
 * @param event - 相位事件。
 * @returns 下一相位；非法迁移返回 null（调用方保持原相位）。
 */
export const nextRecordPhase = (
    phase: RecordPhase,
    event: RecordPhaseEvent
): RecordPhase | null => {
    if (phase === RecordPhase.requesting && event === RecordPhaseEvent.granted) {
        return RecordPhase.ready;
    }
    if (phase === RecordPhase.requesting && event === RecordPhaseEvent.denied) {
        return RecordPhase.denied;
    }
    if (phase === RecordPhase.ready && event === RecordPhaseEvent.start) {
        return RecordPhase.recording;
    }
    if (phase === RecordPhase.recording && event === RecordPhaseEvent.stop) {
        return RecordPhase.review;
    }
    if (phase === RecordPhase.recording && event === RecordPhaseEvent.abort) {
        return RecordPhase.ready;
    }
    if (phase === RecordPhase.review && event === RecordPhaseEvent.rerecord) {
        return RecordPhase.ready;
    }
    return null;
};

/**
 * 取下一个「录制N」名称：N = 现有录制名后缀的最大值 + 1，没有则从 1 起。
 *
 * @param existingNames - 现有声音名清单。
 * @param prefix - 名称前缀（i18n；缺省 zh-cn 的「录制」）。
 * @returns 形如「录制2」的名称。
 */
export const nextRecordName = (
    existingNames: ReadonlyArray<string>,
    prefix: string = RECORD_NAME_PREFIX
): string => {
    let max = 0;
    for (const name of existingNames) {
        if (!name.startsWith(prefix)) {
            continue;
        }
        const suffix = name.slice(prefix.length);
        const value = Number.parseInt(suffix, 10);
        if (Number.isFinite(value) && `${value}` === suffix && value > max) {
            max = value;
        }
    }
    return `${prefix}${max + 1}`;
};

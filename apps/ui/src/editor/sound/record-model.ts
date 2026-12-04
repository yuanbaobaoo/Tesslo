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
     * 权限被拒（弹窗内给出去系统设置开启的指引与重试入口）。
     */
    denied: 'denied',
    /**
     * 当前环境不支持麦克风（重试无用，只能关闭）。
     */
    unsupported: 'unsupported',
    /**
     * 其它可重试失败（宿主通信异常、设备被占用等）。
     */
    error: 'error',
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
     * 麦克风权限被拒。
     */
    denied: 'denied',
    /**
     * 当前环境不支持麦克风。
     */
    unsupported: 'unsupported',
    /**
     * 其它失败（宿主通信异常、设备被占用等；可重试）。
     */
    failed: 'failed',
    /**
     * 用户显式点「重试」（失败态回到申请中，只再走一遍流程）。
     */
    retry: 'retry',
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
 * 失败态相位集合：这些相位给出可操作提示与「重试」入口。
 */
export const RECORD_FAILURE_PHASES: readonly RecordPhase[] = [
    RecordPhase.denied,
    RecordPhase.unsupported,
    RecordPhase.error
];

/**
 * 麦克风权限被拒的记忆键（偏好层；键值都是字符串）。
 *
 * 被拒后下次打开录制弹窗不再自动申请系统权限，只有用户显式点「重试」才再走一遍，避免反复弹系统授权框。
 */
export const MIC_PERMISSION_DENIED_KEY = 'tesslo.mic.permission-denied';

/**
 * 偏好读写（记忆「麦克风权限被拒」用；值必须是字符串）。
 */
export interface MicPermissionMemory {
    /**
     * 读取偏好值；未设置时为空串。
     */
    get(key: string): string;
    /**
     * 写入偏好值。
     */
    set(key: string, value: string): void;
    /**
     * 删除偏好。
     */
    remove(key: string): void;
}

/**
 * 麦克风权限记忆守卫：决定本次打开要不要自动申请。
 */
export interface MicPermissionGuard {
    /**
     * 是否已记住上次的权限拒绝。
     */
    remembered(): boolean;
    /**
     * 记住「权限被拒」（下次打开不再自动申请）。
     */
    rememberDenied(): void;
    /**
     * 清掉拒绝记忆（用户显式重试时调用）。
     */
    forget(): void;
    /**
     * 本次打开是否应自动申请麦克风权限。
     */
    shouldRequestOnOpen(): boolean;
}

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
    if (phase === RecordPhase.requesting && event === RecordPhaseEvent.unsupported) {
        return RecordPhase.unsupported;
    }
    if (phase === RecordPhase.requesting && event === RecordPhaseEvent.failed) {
        return RecordPhase.error;
    }
    // 失败态只在用户显式点「重试」时才回到申请中（不自动重试）。
    if (RECORD_FAILURE_PHASES.includes(phase) && event === RecordPhaseEvent.retry) {
        return RecordPhase.requesting;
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
 * 造麦克风权限记忆守卫。
 *
 * @param memory - 偏好读写（注入真实偏好层或测试替身）。
 * @returns 守卫。
 */
export function createMicPermissionGuard(memory: MicPermissionMemory): MicPermissionGuard {
    return {
        remembered: () => memory.get(MIC_PERMISSION_DENIED_KEY) !== '',
        rememberDenied: () => {
            memory.set(MIC_PERMISSION_DENIED_KEY, '1');
        },
        forget: () => {
            memory.remove(MIC_PERMISSION_DENIED_KEY);
        },
        shouldRequestOnOpen: () => memory.get(MIC_PERMISSION_DENIED_KEY) === ''
    };
}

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

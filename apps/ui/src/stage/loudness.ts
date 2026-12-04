// 麦克风响度采集：官方 `scratch-audio/src/Loudness.js` 的口径。
//
// 公式与采集依赖分开：公式是纯函数（可单测），采集类只管设备与状态。
// 麦克风权限统一走平台出口（platform/permissions.ts），不直接碰宿主命令。

import {readAudioContextState, resumeAudioContext} from '../platform/audio-context.ts';
import {ensurePermission} from '../platform/permissions.ts';

/**
 * 未接线时的响度读数（官方口径：没有音频引擎时返回 -1）。
 */
export const LOUDNESS_UNWIRED = -1;

/**
 * 下降沿平滑系数：响度变小时按此比例回落，避免读数抖动。
 */
const DECAY = 0.6;

/**
 * 响度映射增益：均方根先乘此系数再开方，把幅度映射到 0–100 区间。
 */
const GAIN = 1.63;

/**
 * 响度上限（官方口径 0–100）。
 */
const MAX_LOUDNESS = 100;

/**
 * 分析器采样点数（官方口径 2048）。
 */
const FFT_SIZE = 2048;

/**
 * 响度积木的 opcode。
 */
const LOUDNESS_OPCODE = 'sensing_loudness';

/**
 * 「响度 > 10」布尔积木的 opcode。
 */
const LOUD_OPCODE = 'sensing_loud';

/**
 * 「响度 > N」帽子的 opcode。
 */
const WHENGREATERTHAN_OPCODE = 'event_whengreaterthan';

/**
 * 「响度 > N」帽子的菜单字段名。
 */
const WHENGREATERTHAN_MENU = 'WHENGREATERTHANMENU';

/**
 * 菜单项「响度」的字面值（官方大写）。
 */
const LOUDNESS_MENU_VALUE = 'LOUDNESS';

/**
 * 一拍响度采样结果。
 */
export interface LoudnessReading {
    /**
     * 响度读数：0–100 的整数；未接线为 -1。
     */
    readonly value: number;
    /**
     * 本拍平滑后的均方根；下一拍做下降沿平滑时用它。
     */
    readonly rms: number;
}

/**
 * 计算时域样本的均方根。
 *
 * @param samples - 时域样本（任意索引访问的数值序列）。
 * @returns 均方根；空样本为 0。
 */
function rmsOf(samples: ArrayLike<number>): number {
    if (samples.length === 0) {
        return 0;
    }
    let sum = 0;
    for (let index = 0; index < samples.length; index += 1) {
        const sample = samples[index] ?? 0;
        sum += sample * sample;
    }
    return Math.sqrt(sum / samples.length);
}

/**
 * 由时域样本与上一拍均方根算出一拍响度。
 *
 * 运算顺序照官方 `Loudness.js`：均方根 → 下降沿平滑 → 乘增益开方 → 四舍五入并封顶。
 *
 * @param samples - 时域样本。
 * @param previousRms - 上一拍平滑后的均方根（首拍传 0）。
 * @returns 本拍读数与下一拍要用的均方根。
 */
export function computeLoudness(samples: ArrayLike<number>, previousRms: number): LoudnessReading {
    const smoothed = Math.max(rmsOf(samples), previousRms * DECAY);
    const value = Math.min(MAX_LOUDNESS, Math.round(Math.sqrt(smoothed * GAIN) * 100));
    return {value, rms: smoothed};
}

/**
 * 取字段里的字面值（sb3 里字段是 `[值, ID]` 数组）。
 *
 * @param fields - 块的字段表。
 * @param name - 字段名。
 * @returns 字面值；没有该字段为 null。
 */
function fieldValue(fields: unknown, name: string): string | null {
    if (typeof fields !== 'object' || fields === null) {
        return null;
    }
    const raw = (fields as Record<string, unknown>)[name];
    if (typeof raw === 'string') {
        return raw;
    }
    if (Array.isArray(raw) && typeof raw[0] === 'string') {
        return raw[0];
    }
    return null;
}

/**
 * 取「响度 > N」帽子的菜单值。
 *
 * 菜单可能经输入指向影子菜单块（sb3 口径），也可能直接挂在帽子块的字段上 （本仓编辑器口径）；两种都要认，判定顺序与核心求值一致（先输入后字段）。
 *
 * @param block - 帽子块。
 * @param blocks - 同一角色的全部块（按 ID 索引）。
 * @returns 菜单字面值；取不到为空串。
 */
function greaterThanMenuValue(
    block: Record<string, unknown>,
    blocks: Record<string, unknown>
): string {
    const input = (block.inputs as Record<string, unknown> | undefined)?.[WHENGREATERTHAN_MENU];
    if (Array.isArray(input) && typeof input[1] === 'string') {
        const shadow = blocks[input[1]];
        if (typeof shadow === 'object' && shadow !== null) {
            const value = fieldValue(
                (shadow as Record<string, unknown>).fields,
                WHENGREATERTHAN_MENU
            );
            if (value !== null) {
                return value;
            }
        }
    }
    return fieldValue(block.fields, WHENGREATERTHAN_MENU) ?? '';
}

/**
 * 判定工程是否用到响度积木（只判定，不申请权限）。
 *
 * @param project - 工程 JSON（`project.json` 解析结果）。
 * @returns 是否用到响度积木。
 */
export function usesLoudnessBlocks(project: unknown): boolean {
    if (typeof project !== 'object' || project === null) {
        return false;
    }
    const targets = (project as {targets?: unknown}).targets;
    if (!Array.isArray(targets)) {
        return false;
    }
    for (const target of targets) {
        if (typeof target !== 'object' || target === null) {
            continue;
        }
        const blocks = (target as {blocks?: unknown}).blocks;
        if (typeof blocks !== 'object' || blocks === null) {
            continue;
        }
        const index = blocks as Record<string, unknown>;
        for (const block of Object.values(index)) {
            if (typeof block !== 'object' || block === null) {
                continue;
            }
            const opcode = (block as {opcode?: unknown}).opcode;
            if (opcode === LOUDNESS_OPCODE || opcode === LOUD_OPCODE) {
                return true;
            }
            if (opcode === WHENGREATERTHAN_OPCODE) {
                const menu = greaterThanMenuValue(block as Record<string, unknown>, index);
                if (menu.toUpperCase() === LOUDNESS_MENU_VALUE) {
                    return true;
                }
            }
        }
    }
    return false;
}

/**
 * 麦克风响度采集器：一拍读一次，供引擎注入。
 *
 * 权限被拒后不再重试，避免反复弹窗；此时读数恒为 -1（未接线）。 申请期间读数同样是 -1：申请是异步的，不阻塞绿旗与积木推进。
 */
export class LoudnessMonitor {
    /**
     * 音频流。
     */
    private stream: MediaStream | null = null;
    /**
     * 音频上下文。
     */
    private context: AudioContext | null = null;
    /**
     * 分析器节点。
     */
    private analyser: AnalyserNode | null = null;
    /**
     * 时域样本缓冲。
     */
    private samples: Float32Array<ArrayBuffer> | null = null;
    /**
     * 上一拍平滑后的均方根。
     */
    private previousRms = 0;
    /**
     * 权限是否被拒：被拒后不再发起申请。
     */
    private denied = false;
    /**
     * 是否正在申请（避免并发重复申请）。
     */
    private starting = false;
    /**
     * 是否正在尝试恢复音频上下文（避免每拍都打 resume）。
     */
    private resuming = false;

    /**
     * 申请麦克风并开始采集；被拒时静默降级（读数保持 -1）。
     *
     * 顺序固定为「先拿系统权限 → 再开流」：鸿蒙 ArkWeb 在未授权时会直接拒绝 `getUserMedia`，且拒绝后权限态被钉死（只能卸载重装清除）。
     *
     * 采集约束沿用官方口径 `{audio: true}`（默认约束，不关 EC/NS/AGC）： 官方 `scratch-audio/src/Loudness.js` 的
     * `getLoudness()` 与 `scratch-gui/src/lib/audio/audio-recorder.js` 的 `startListening()` 都用
     * `navigator.mediaDevices.getUserMedia({audio: true})`。本仓不另立口径。
     *
     * @returns 是否采集成功。
     */
    public async start(): Promise<boolean> {
        if (this.denied || this.starting || this.analyser !== null) {
            return this.analyser !== null;
        }
        const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
        if (media?.getUserMedia === undefined) {
            this.denied = true;
            return false;
        }
        this.starting = true;
        let stream: MediaStream;
        try {
            const outcome = await ensurePermission('microphone');
            if (!outcome.granted) {
                // 宿主明确不给权限：记下标志，之后不再申请，避免反复弹窗。
                this.denied = true;
                return false;
            }
            stream = await media.getUserMedia({audio: true});
        } catch {
            // 权限被拒或宿主通道异常：记下标志，之后不再申请，避免反复弹窗。
            this.denied = true;
            return false;
        } finally {
            this.starting = false;
        }
        const contextCtor = typeof AudioContext === 'undefined' ? undefined : AudioContext;
        if (contextCtor === undefined) {
            this.stopStream(stream);
            this.denied = true;
            return false;
        }
        const context = new contextCtor();
        const analyser = context.createAnalyser();
        analyser.fftSize = FFT_SIZE;
        context.createMediaStreamSource(stream).connect(analyser);
        this.stream = stream;
        this.context = context;
        this.analyser = analyser;
        this.samples = new Float32Array(analyser.fftSize);
        this.previousRms = 0;
        // 自动播放策略下 resume 可能失败：失败必须显式判定状态，不能静默吞掉——
        // 否则 analyser 永远读到全零，响度恒为 0，看起来像「麦克风没声音」。
        const running = await resumeAudioContext(context);
        if (!running && readAudioContextState(context) === 'closed') {
            // 上下文已关闭：再 resume 只会抛 InvalidStateError，采集不可用，整体释放。
            this.stop();
            this.denied = true;
            return false;
        }
        // 仍是 suspended：保留采集器，由 value() 逐拍重试 resume。
        return true;
    }

    /**
     * 读一次响度（一拍一测）。
     *
     * 上下文没在 running 时返回 `LOUDNESS_UNWIRED`（-1）而不是误导性的 0： 「没跑起来」与「真的静音」必须区分开，否则读数会永久停在 0。
     *
     * @returns 0–100 的整数；未开麦、被拒或上下文未运行时为 -1。
     */
    public value(): number {
        const analyser = this.analyser;
        const samples = this.samples;
        const context = this.context;
        if (analyser === null || samples === null || context === null) {
            return LOUDNESS_UNWIRED;
        }
        const state = readAudioContextState(context);
        if (state === 'closed') {
            // 上下文已关闭：采集彻底不可用，释放并回到未接线。
            this.stop();
            return LOUDNESS_UNWIRED;
        }
        if (state === 'suspended') {
            // 挂起中：analyser 只会读到全零。先发起一次恢复（不阻塞本拍），本拍返回未接线。
            this.requestResume(context);
            return LOUDNESS_UNWIRED;
        }
        analyser.getFloatTimeDomainData(samples);
        const reading = computeLoudness(samples, this.previousRms);
        this.previousRms = reading.rms;
        return reading.value;
    }

    /**
     * 发起一次上下文恢复（不阻塞调用方；同一时刻只允许一个在飞）。
     *
     * @param context - 音频上下文。
     */
    private requestResume(context: AudioContext): void {
        if (this.resuming) {
            return;
        }
        this.resuming = true;
        void resumeAudioContext(context).finally(() => {
            this.resuming = false;
        });
    }

    /**
     * 是否正在采集（麦克风已开且未被拒）。
     *
     * @returns 是否可用。
     */
    public available(): boolean {
        return this.analyser !== null && this.stream !== null;
    }

    /**
     * 释放麦克风与音频上下文。
     */
    public stop(): void {
        this.stopStream(this.stream);
        this.stream = null;
        this.analyser = null;
        this.samples = null;
        this.previousRms = 0;
        const context = this.context;
        this.context = null;
        if (context !== null) {
            void context.close().catch(() => {
                // 已关闭的上下文再次 close 会抛错；忽略即可。
            });
        }
    }

    /**
     * 停掉音频轨（释放麦克风硬件）。
     *
     * @param stream - 音频流；为空时无事可做。
     */
    private stopStream(stream: MediaStream | null): void {
        if (stream === null) {
            return;
        }
        for (const track of stream.getTracks()) {
            track.stop();
        }
    }
}

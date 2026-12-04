// 声音编辑状态机：选区、播放头、会话剪贴板与撤销栈。
//
// 语义照官方 scratch-gui `containers/sound-editor.jsx`：快/慢/响/轻/
// 淡入/淡出/反向/机器人都是破坏性编辑（改写采样并重编码 WAV），播放
// 只是预览。选区用总长比例（trimStart/trimEnd）表达，与官方一致。
// 纯模块，不碰 DOM / wasm，node:test 直接单测。

/**
 * 选区（总长比例，0..1）。
 */
export interface SoundSelection {
    /**
     * 起点（0..1）。
     */
    start: number;
    /**
     * 终点（0..1，含）。
     */
    end: number;
}

/**
 * 交错采样的声音缓冲（编辑的单位）。
 */
export interface SoundBuffer {
    /**
     * 采样率。
     */
    sampleRate: number;
    /**
     * 声道数（1 或 2）。
     */
    channels: number;
    /**
     * 交错采样。
     */
    samples: Float32Array;
}

/**
 * 编辑器内部剪贴板里的一段声音。
 */
export type SoundClipboard = SoundBuffer;

/**
 * 声音编辑落盘载荷（交给宿主写素材并更新工程条目）。
 */
export interface SoundApplyPayload {
    /**
     * 重编码后的 WAV 字节。
     */
    bytes: ArrayBuffer;
    /**
     * 新素材键（内容 MD5 + .wav）。
     */
    md5ext: string;
    /**
     * 帧数。
     */
    sampleCount: number;
    /**
     * 采样率。
     */
    rate: number;
    /**
     * 声音在目标里的下标。
     */
    index: number;
    /**
     * 编辑前该条目的素材键（竞态校验）。
     */
    overwrite: string;
}

/**
 * 撤销栈上限（与画板一致）。
 */
export const UNDO_LIMIT = 12;

/**
 * Faster/slower 的音高比：升/降一个大三度（官方 `pitchRatio` = 2^(4/12)）。
 */
export const PITCH_RATIO = 1.259_921_049_894_873_2;

/**
 * 官方 RMS 分块大小（`audio-util.js` `computeChunkedRMS`）。
 */
export const RMS_CHUNK = 1024;

/**
 * 官方 RMS 缩放（`computeRMS` 默认 scaling）。
 */
export const RMS_SCALING = 0.55;

/**
 * 声音编辑状态机。
 *
 * 持有选区、播放头与撤销栈；剪贴板是会话级（跨声音复用）。采样 拼接/裁剪在这里做纯数组运算，效果 DSP 交给 wasm。
 */
export class SoundEngine {
    /**
     * 当前选区；null 表示没有（效果作用于整段）。
     */
    public selection: SoundSelection | null = null;
    /**
     * 播放头（0..1 比例）；null 表示未在播放。
     */
    public playhead: number | null = null;
    /**
     * 会话级剪贴板；null 表示还没有复制过。
     */
    public clipboard: SoundClipboard | null = null;
    /**
     * 撤销栈（编辑前快照，后进先出）。
     */
    private undoStack: SoundBuffer[] = [];
    /**
     * 重做栈（撤销前的快照）。
     */
    private redoStack: SoundBuffer[] = [];

    /**
     * 切换声音：清选区、播放头与撤销栈（官方行为）；剪贴板保留。
     */
    public resetForSound(): void {
        this.selection = null;
        this.playhead = null;
        this.undoStack = [];
        this.redoStack = [];
    }

    /**
     * 设置选区（自动归一化并夹紧到 0..1）。
     *
     * @param start - 起点比例。
     * @param end - 终点比例。
     */
    public setSelection(start: number, end: number): void {
        const from = Math.max(0, Math.min(1, start));
        const to = Math.max(0, Math.min(1, end));
        this.selection = {start: Math.min(from, to), end: Math.max(from, to)};
    }

    /**
     * 清掉选区（Esc / 删除后）。
     */
    public clearSelection(): void {
        this.selection = null;
    }

    /**
     * 当前生效的编辑区间：有选区用选区，否则整段（官方语义）。
     *
     * @returns 比例区间。
     */
    public effectiveRegion(): SoundSelection {
        return this.selection ?? {start: 0, end: 1};
    }

    /**
     * 复制选区（无选区则整段）到会话剪贴板（官方 `copy`）。
     *
     * @param buffer - 当前缓冲。
     * @returns 剪贴板内容。
     */
    public copy(buffer: SoundBuffer): SoundClipboard {
        const frames = buffer.samples.length / Math.max(1, buffer.channels);
        const region = this.effectiveRegion();
        const from = Math.floor(region.start * frames);
        const to = Math.floor(region.end * frames);
        this.clipboard = {
            sampleRate: buffer.sampleRate,
            channels: buffer.channels,
            samples: buffer.samples.slice(from * buffer.channels, to * buffer.channels)
        };
        return this.clipboard;
    }

    /**
     * 粘贴：有选区替换选区，无选区在播放头处插入（缺播放头贴到末尾）。
     *
     * @param buffer - 当前缓冲。
     * @returns 粘贴后的缓冲与选中的粘贴段比例。
     */
    public paste(buffer: SoundBuffer): {buffer: SoundBuffer; selection: SoundSelection} | null {
        const clipboard = this.clipboard;
        if (clipboard === null || clipboard.samples.length === 0) {
            return null;
        }
        const source = resampleToRate(clipboard, buffer.sampleRate);
        const channels = Math.max(1, buffer.channels);
        const frames = buffer.samples.length / channels;
        if (this.selection === null) {
            // 无选区：从播放头（缺省末尾）插入。
            const at = Math.floor((this.playhead ?? 1) * frames);
            const merged = spliceFrames(buffer, source, at, at);
            const pastedFrames = source.samples.length / Math.max(1, source.channels);
            const total = merged.samples.length / channels;
            this.selection = {start: at / total, end: (at + pastedFrames) / total};
            return {buffer: merged, selection: {...this.selection}};
        }
        // 有选区：替换选区。
        const from = Math.floor(this.selection.start * frames);
        const to = Math.floor(this.selection.end * frames);
        const merged = spliceFrames(buffer, source, from, to);
        const pastedFrames = source.samples.length / Math.max(1, source.channels);
        const total = merged.samples.length / channels;
        this.selection = {start: from / total, end: (from + pastedFrames) / total};
        return {buffer: merged, selection: {...this.selection}};
    }

    /**
     * 删除选区；没有选区时返回 null（官方只在有选区时删除）。
     *
     * @param buffer - 当前缓冲。
     * @returns 删除后的缓冲。
     */
    public deleteSelection(buffer: SoundBuffer): SoundBuffer | null {
        if (this.selection === null) {
            return null;
        }
        const channels = Math.max(1, buffer.channels);
        const frames = buffer.samples.length / channels;
        const from = Math.floor(this.selection.start * frames);
        const to = Math.floor(this.selection.end * frames);
        const remaining = buffer.samples.length - (to - from) * channels;
        const samples = new Float32Array(Math.max(channels, remaining));
        samples.set(buffer.samples.subarray(0, from * channels), 0);
        samples.set(buffer.samples.subarray(to * channels), from * channels);
        this.clearSelection();
        return {sampleRate: buffer.sampleRate, channels: buffer.channels, samples};
    }

    /**
     * 记一次编辑：编辑前快照入撤销栈，重做作废。
     *
     * @param previous - 编辑前的缓冲快照。
     */
    public recordEdit(previous: SoundBuffer): void {
        this.undoStack.push({
            sampleRate: previous.sampleRate,
            channels: previous.channels,
            samples: previous.samples.slice()
        });
        if (this.undoStack.length > UNDO_LIMIT) {
            this.undoStack.shift();
        }
        this.redoStack = [];
    }

    /**
     * 撤销：当前状态进重做栈，弹出上一份快照。
     *
     * @param current - 当前缓冲。
     * @returns 撤销后的缓冲；栈空返回 null。
     */
    public undo(current: SoundBuffer): SoundBuffer | null {
        const previous = this.undoStack.pop();
        if (previous === undefined) {
            return null;
        }
        this.redoStack.push(cloneBuffer(current));
        if (this.redoStack.length > UNDO_LIMIT) {
            this.redoStack.shift();
        }
        return previous;
    }

    /**
     * 重做：当前状态回撤销栈，弹出重做快照。
     *
     * @param current - 当前缓冲。
     * @returns 重做后的缓冲；栈空返回 null。
     */
    public redo(current: SoundBuffer): SoundBuffer | null {
        const next = this.redoStack.pop();
        if (next === undefined) {
            return null;
        }
        this.undoStack.push(cloneBuffer(current));
        if (this.undoStack.length > UNDO_LIMIT) {
            this.undoStack.shift();
        }
        return next;
    }

    /**
     * 撤销栈是否为空（按钮禁用态）。
     */
    public get undoEmpty(): boolean {
        return this.undoStack.length === 0;
    }

    /**
     * 重做栈是否为空（按钮禁用态）。
     */
    public get redoEmpty(): boolean {
        return this.redoStack.length === 0;
    }

    /**
     * Faster/slower 后按官方公式换算选区比例（`adjustedTrimStart/End`）。
     *
     * @param previousFrames - 效果前的总帧数。
     * @param nextFrames - 效果后的总帧数。
     * @param region - 原选区比例。
     * @param newRegionFrames - 选区效果后的新帧数。
     * @returns 调整后的选区比例。
     */
    public static adjustedRegion(
        previousFrames: number,
        nextFrames: number,
        region: SoundSelection,
        newRegionFrames: number
    ): SoundSelection {
        const start = Math.floor(region.start * previousFrames);
        return {
            start: nextFrames === 0 ? 0 : start / nextFrames,
            end: nextFrames === 0 ? 1 : (start + newRegionFrames) / nextFrames
        };
    }
}

/**
 * 深拷贝一份缓冲。
 *
 * @param buffer - 原缓冲。
 * @returns 拷贝。
 */
export const cloneBuffer = (buffer: SoundBuffer): SoundBuffer => ({
    sampleRate: buffer.sampleRate,
    channels: buffer.channels,
    samples: buffer.samples.slice()
});

/**
 * 剪贴板采样率与当前不一致时按当前采样率重采样（官方 `resampleBufferToRate`）。
 *
 * @param buffer - 原缓冲。
 * @param targetRate - 目标采样率。
 * @returns 采样率一致的缓冲（必要时线性插值）。
 */
export const resampleToRate = (buffer: SoundBuffer, targetRate: number): SoundBuffer => {
    if (buffer.sampleRate === targetRate || buffer.sampleRate === 0) {
        return cloneBuffer(buffer);
    }
    const channels = Math.max(1, buffer.channels);
    const frames = buffer.samples.length / channels;
    const ratio = targetRate / buffer.sampleRate;
    const newFrames = Math.max(1, Math.floor(frames * ratio));
    const samples = new Float32Array(newFrames * channels);
    for (let frame = 0; frame < newFrames; frame += 1) {
        const position = frame / ratio;
        const index = Math.min(frames - 1, Math.floor(position));
        const next = Math.min(frames - 1, index + 1);
        const frac = position - index;
        for (let channel = 0; channel < channels; channel += 1) {
            const a = buffer.samples[index * channels + channel] ?? 0;
            const b = buffer.samples[next * channels + channel] ?? a;
            samples[frame * channels + channel] = a + (b - a) * frac;
        }
    }
    return {sampleRate: targetRate, channels: buffer.channels, samples};
};

/**
 * 用 `source` 替换 `buffer` 的 `[from, to)` 帧区间（区间长度可以不同）。
 *
 * @param buffer - 原缓冲。
 * @param source - 插入段（声道数须一致）。
 * @param from - 起始帧（含）。
 * @param to - 结束帧（含，之前的帧保留）。
 * @returns 拼接后的新缓冲。
 */
const spliceFrames = (
    buffer: SoundBuffer,
    source: SoundBuffer,
    from: number,
    to: number
): SoundBuffer => {
    const channels = Math.max(1, buffer.channels);
    const before = buffer.samples.subarray(0, from * channels);
    const after = buffer.samples.subarray(to * channels);
    const samples = new Float32Array(before.length + source.samples.length + after.length);
    samples.set(before, 0);
    samples.set(source.samples, before.length);
    samples.set(after, before.length + source.samples.length);
    return {sampleRate: buffer.sampleRate, channels: buffer.channels, samples};
};

/**
 * 秒数格式化成 m:ss（录制弹窗的计时钟面）。
 *
 * @param seconds - 秒。
 * @returns M:ss 字符串。
 */
export const formatDuration = (seconds: number): string => {
    if (!Number.isFinite(seconds) || seconds < 0) {
        return '0:00';
    }
    const total = Math.round(seconds);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
};

/**
 * 秒数格式化成三位小数（master `sound-tab.jsx` 卡片 details 口径：0.883）。
 *
 * @param seconds - 秒。
 * @returns 三位小数秒字符串；非法值回退 `0.000`。
 */
export const formatSoundDetails = (seconds: number): string => {
    if (!Number.isFinite(seconds) || seconds < 0) {
        return '0.000';
    }
    return seconds.toFixed(3);
};

/**
 * 由样本平方和算出官方口径的电平。
 *
 * 官方 `computeRMS`（`scratch-gui/src/lib/audio/audio-util.js`）三步：
 *
 * 1. `rms = sqrt(均方)`；
 * 2. `val = rms / scaling`；
 * 3. 返回 `sqrt(val)`，即 `sqrt(rms / 0.55)`。
 *
 * 「录制中实时波形」与「试听波形」必须共用这一个函数：官方两处都走 `computeRMS`，尺度天然一致；本仓若两处各算一遍，低电平段会被二次开方
 * 拉开量级差（同一段录音在录制中像直线、在试听里却明显有波形）。
 *
 * @param sumOfSquares - 样本平方和。
 * @param count - 样本个数。
 * @returns 电平；可大于 1，渲染时被 SVG 视口裁剪（与官方一致）。
 */
export const rmsLevelFromSquares = (sumOfSquares: number, count: number): number => {
    if (count <= 0) {
        return 0;
    }
    const rms = Math.sqrt(sumOfSquares / count);
    return Math.sqrt(rms / RMS_SCALING);
};

/**
 * 按官方 `computeChunkedRMS` 算波形轮廓电平（每 RMS_CHUNK 帧一块；多声道并进同一 RMS）。
 *
 * @param buffer - 声音缓冲。
 * @returns 每块电平 `sqrt(rms / 0.55)`；可大于 1，渲染时被 SVG 视口裁剪（与官方一致）。
 */
export const computeWaveLevels = (buffer: SoundBuffer): number[] => {
    const channels = Math.max(1, buffer.channels);
    const frames = buffer.samples.length / channels;
    const levels: number[] = [];
    for (let start = 0; start < frames; start += RMS_CHUNK) {
        const end = Math.min(frames, start + RMS_CHUNK);
        let sum = 0;
        let count = 0;
        for (let frame = start; frame < end; frame += 1) {
            for (let channel = 0; channel < channels; channel += 1) {
                const sample = buffer.samples[frame * channels + channel] ?? 0;
                sum += sample * sample;
                count += 1;
            }
        }
        if (count > 0) {
            // 官方公式：sqrt(rms / 0.55)（与录制中实时波形同一个函数）。
            levels.push(rmsLevelFromSquares(sum, count));
        }
    }
    return levels;
};

/**
 * 波形填充路径（官方 `waveform.jsx`：上下两半周的贝塞尔闭合轮廓）。
 *
 * 电平先按官方 takeEveryN 抽稀到视口宽以内，再正向映射上半周、反向映射负半周； 电平 > 1 的部分超出视口被 SVG 裁剪（与官方行为一致）。
 *
 * @param levels - 分块电平（computeWaveLevels 的输出）。
 * @param width - SVG 视口宽（官方 Waveform 的 width）。
 * @param height - SVG 视口高（官方 Waveform 的 height）。
 * @returns SVG path 的 `d` 属性；无电平返回空串。
 */
export const buildWavePath = (levels: number[], width: number, height: number): string => {
    if (levels.length === 0) {
        return '';
    }
    // 官方抽稀：点数不超过像素宽，避免浏览器合成爆炸。
    const takeEveryN = Math.ceil(levels.length / width);
    const filtered =
        takeEveryN === 1 ? levels.slice() : levels.filter((_, i) => i % takeEveryN === 0);
    // 至少两点才能渲染轮廓。
    if (filtered.length === 1) {
        filtered.push(filtered[0] as number);
    }
    const maxIndex = filtered.length - 1;
    const points: Array<[number, number]> = [
        ...filtered.map((v, i): [number, number] => [width * (i / maxIndex), (height * v) / 2]),
        // 下半周：同一批点反向取负（官方在原数组上 reverse 后二次映射）。
        ...filtered
            .slice()
            .reverse()
            .map((v, i): [number, number] => [width * (1 - i / maxIndex), (-height * v) / 2])
    ];
    // 官方 path：`M0 0` 后逐点 `Q 控制点 中点`，末尾回到起点闭合。
    let path = 'M0 0';
    for (let i = 0; i < points.length; i += 1) {
        const [x, y] = points[i] as [number, number];
        const next = points[(i + 1) % points.length] as [number, number];
        path += ` Q${x} ${y} ${(x + next[0]) / 2} ${(y + next[1]) / 2}`;
    }
    return `${path} Z`;
};

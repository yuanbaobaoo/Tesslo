// 录制试听步的裁剪纯逻辑：手柄夹取、最小间隔、键盘微移、按选区切片与
// 录制停止时的自动预置选区。
//
// 语义照官方 scratch-gui `containers/audio-trimmer.jsx`（左右柄不越界、
// 不交叉，最小间隔 `MIN_LENGTH` 0.01）与 `containers/record-modal.jsx`
// （保存时按 trimStart/trimEnd 比例切采样）；自动预置选区照
// `lib/audio/audio-recorder.js:stop()` 的 RMS 阈值与 ±2 块窗口。裁剪只切
// 采样、不重采样，输出与输入同采样率同声道数。纯模块，不碰 DOM /
// AudioContext，node:test 直接单测。

import {RMS_CHUNK, RMS_SCALING, type SoundBuffer, type SoundSelection} from './sound-engine.ts';

/**
 * 左右手柄之间的最小间隔（总长比例；官方 `MIN_LENGTH`）。
 */
export const MIN_TRIM_LENGTH = 0.01;

/**
 * 键盘微移的基础步长（秒）；Shift 组合放大 `TRIM_KEY_STEP_MULTIPLIER` 倍。
 */
export const TRIM_KEY_STEP_SECONDS = 0.01;

/**
 * Shift + 方向键的步长倍数。
 */
export const TRIM_KEY_STEP_MULTIPLIER = 10;

/**
 * 时间标签的小数位（`0.0s` 形式）。
 */
export const TRIM_TIME_DECIMALS = 1;

/**
 * 自动预置选区的噪声阈值除数：`maxRMS / 8`（官方 `audio-recorder.js`）。
 */
export const TRIM_NOISE_DIVISOR = 8;

/**
 * 自动预置选区在首尾各保留的块数（官方 `± 2` 块）。
 */
export const TRIM_WINDOW_CHUNKS = 2;

/**
 * `detectTrimRange` 的可选参数。
 */
export interface TrimDetectOptions {
    /**
     * RMS 分块大小（官方 `computeChunkedRMS` 默认 1024 帧）。
     */
    chunkSize?: number;
}

/**
 * 把手柄值收敛到有限数；非有限值按起点 0 / 终点 1 兜底。
 *
 * @param value - 原始值。
 * @param fallback - 非有限值时的回退。
 * @returns 有限数。
 */
function finiteOr(value: number, fallback: number): number {
    return Number.isFinite(value) ? value : fallback;
}

/**
 * 夹取左柄位置：不小于 0，且不越过右柄减最小间隔。
 *
 * @param value - 期望的左柄比例。
 * @param trimEnd - 右柄比例。
 * @returns 合法的左柄比例。
 */
export function clampTrimStart(value: number, trimEnd: number): number {
    const upper = Math.max(0, finiteOr(trimEnd, 1) - MIN_TRIM_LENGTH);
    return Math.max(0, Math.min(upper, finiteOr(value, 0)));
}

/**
 * 夹取右柄位置：不大于 1，且不小于左柄加最小间隔。
 *
 * @param value - 期望的右柄比例。
 * @param trimStart - 左柄比例。
 * @returns 合法的右柄比例。
 */
export function clampTrimEnd(value: number, trimStart: number): number {
    const lower = Math.min(1, finiteOr(trimStart, 0) + MIN_TRIM_LENGTH);
    return Math.min(1, Math.max(lower, finiteOr(value, 1)));
}

/**
 * 按官方口径自动预置选区：分块 RMS、阈值 `max / 8`、首尾各 ±2 块。
 *
 * 官方分母用 `this.buffers.length`（ScriptProcessor 8192 帧/块）而扫描用 1024 帧/块，单位不一致会让短录音的起点恒大于 1；这里把分母统一为
 * RMS 块数，阈值、窗口与首尾扫描公式保持官方原样。全静音或全有声时没有可裁的 静音，回退整段 0..1。
 *
 * @param samples - 单声道采样。
 * @param sampleRate - 采样率（仅做合法性校验）。
 * @param options - 分块大小等可选参数。
 * @returns 选区比例（0..1），保证不短于 `MIN_TRIM_LENGTH`。
 */
export function detectTrimRange(
    samples: Float32Array,
    sampleRate: number,
    options: TrimDetectOptions = {}
): SoundSelection {
    const fallback: SoundSelection = {start: 0, end: 1};
    if (!(sampleRate > 0) || samples.length === 0) {
        return fallback;
    }
    const chunkSize = Math.max(1, Math.floor(options.chunkSize ?? RMS_CHUNK));
    const levels: number[] = [];
    for (let start = 0; start < samples.length; start += chunkSize) {
        const end = Math.min(samples.length, start + chunkSize);
        let sum = 0;
        for (let index = start; index < end; index += 1) {
            const sample = samples[index] ?? 0;
            sum += sample * sample;
        }
        // 官方 computeRMS：sqrt(sqrt(均方) / 0.55)。
        levels.push(Math.sqrt(Math.sqrt(sum / (end - start)) / RMS_SCALING));
    }
    const maxLevel = levels.reduce((max, value) => Math.max(max, value), 0);
    const threshold = maxLevel / TRIM_NOISE_DIVISOR;
    let first = 0;
    let last = 0;
    for (let index = 0; index < levels.length; index += 1) {
        if ((levels[index] ?? 0) > threshold) {
            if (first === 0) {
                first = index + 1;
            }
            last = index + 1;
        }
    }
    // 全静音（无块过阈值）或全有声（首尾块都过阈值）都视为无需裁剪。
    if (first === 0 || (first === 1 && last === levels.length)) {
        return fallback;
    }
    const startRatio = Math.max(TRIM_WINDOW_CHUNKS, first - TRIM_WINDOW_CHUNKS) / levels.length;
    const endRatio =
        Math.min(levels.length - TRIM_WINDOW_CHUNKS, last + TRIM_WINDOW_CHUNKS) / levels.length;
    if (startRatio >= endRatio) {
        return fallback;
    }
    const start = clampTrimStart(startRatio, endRatio);
    const end = clampTrimEnd(endRatio, start);
    if (end - start < MIN_TRIM_LENGTH) {
        return fallback;
    }
    return {start, end};
}

/**
 * 按选区比例切出采样（`[start, end)` 帧，含全部声道），不重采样。
 *
 * @param buffer - 录制缓冲。
 * @param trimStart - 起点比例（0..1）。
 * @param trimEnd - 终点比例（0..1）。
 * @returns 与输入同采样率同声道数的裁剪缓冲；空输入返回空缓冲。
 */
export function trimBuffer(buffer: SoundBuffer, trimStart: number, trimEnd: number): SoundBuffer {
    const channels = Math.max(1, buffer.channels);
    const frames = Math.floor(buffer.samples.length / channels);
    if (frames <= 0) {
        return {
            sampleRate: buffer.sampleRate,
            channels: buffer.channels,
            samples: new Float32Array(0)
        };
    }
    const start = clampTrimStart(trimStart, trimEnd);
    const end = clampTrimEnd(trimEnd, start);
    const startFrame = Math.min(frames - 1, Math.max(0, Math.floor(start * frames)));
    // 至少保留一帧，避免取整后切出空缓冲（官方 slice 的边界兜底）。
    const endFrame = Math.min(frames, Math.max(startFrame + 1, Math.floor(end * frames)));
    return {
        sampleRate: buffer.sampleRate,
        channels: buffer.channels,
        samples: buffer.samples.slice(startFrame * channels, endFrame * channels)
    };
}

/**
 * 时间标签数值：一位小数（`0.3`），非法值回退 `0.0`。
 *
 * @param seconds - 秒。
 * @returns 一位小数字符串。
 */
export function formatTrimValue(seconds: number): string {
    const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
    return safe.toFixed(TRIM_TIME_DECIMALS);
}

// 声音编辑 wasm 封装：效果与 WAV 编码走 Rust（`tesslo_audio.wasm`）。
//
// 混音 wasm 由 AudioWorklet 使用；这里把同一个产物加载进主线程，给
// 声音编辑器的破坏性效果和重新编码用。DSP 全在 Rust，本模块只搬运
// 指针与缓冲。

/** 声音效果种类编号（与 wasm 侧 `SOUND_EFFECT_KINDS` 一致）。 */
export const SoundEffectKind = {
    /** 反向。 */
    reverse: 0,
    /** 淡入。 */
    fadeIn: 1,
    /** 淡出。 */
    fadeOut: 2,
    /** 响。 */
    louder: 3,
    /** 轻。 */
    softer: 4,
    /** 快。 */
    faster: 5,
    /** 慢。 */
    slower: 6,
    /** 机器人。 */
    robot: 7
} as const;

/** 声音效果种类。 */
export type SoundEffectKind =
    (typeof SoundEffectKind)[keyof typeof SoundEffectKind];

/** 交错采样的声音缓冲。 */
export interface SoundBuffer {
    /** 采样率。 */
    sampleRate: number;
    /** 声道数（1 或 2）。 */
    channels: number;
    /** 交错采样。 */
    samples: Float32Array;
}

/** 用到的最小 ABI 形状。 */
interface SoundWasmExports {
    /** 分配宿主写入缓冲（混音 ABI 共用）。 */
    tesslo_audio_alloc: (length: number) => number;
    /** 效果入口；返回 0 成功。 */
    tesslo_sound_effect: (
        kind: number,
        sampleRate: number,
        channels: number,
        frames: number,
        samples: number,
        trimStart: number,
        trimEnd: number
    ) => number;
    /** 最近一次效果的帧数。 */
    tesslo_sound_effect_frames: () => number;
    /** 最近一次效果的采样地址。 */
    tesslo_sound_effect_samples: () => number;
    /** WAV 编码入口；返回字节长度或 -1。 */
    tesslo_sound_encode_wav: (
        sampleRate: number,
        channels: number,
        frames: number,
        samples: number
    ) => number;
    /** 最近一次编码的 WAV 字节地址。 */
    tesslo_sound_wav_bytes: () => number;
    /** 释放 `tesslo_audio_alloc` 的缓冲。 */
    tesslo_audio_free: (pointer: number, length: number) => void;
    /** 线性内存（读写缓冲用）。 */
    memory: WebAssembly.Memory;
}

/** 声音编辑 wasm 会话。 */
export class SoundWasm {
    /** wasm 实例导出。 */
    private readonly exports: SoundWasmExports;

    /**
     * @param instance - 已实例化的 wasm 模块。
     */
    private constructor(instance: WebAssembly.Instance) {
        this.exports = instance.exports as unknown as SoundWasmExports;
    }

    /**
     * 从字节实例化（浏览器与 node 通用）。
     *
     * @param bytes - wasm 二进制。
     * @returns 会话；字节非法返回 null。
     */
    public static create(bytes: ArrayBuffer | Uint8Array): SoundWasm | null {
        // Uint8Array 可能挂在共享缓冲上，复制出独立 ArrayBuffer。
        const source = bytes instanceof Uint8Array
            ? bytes.slice().buffer as ArrayBuffer
            : bytes;
        const module = new WebAssembly.Module(source);
        const instance = new WebAssembly.Instance(module, {});
        return new SoundWasm(instance);
    }

    /**
     * 从 URL 拉取并实例化（浏览器用）。
     *
     * @param url - wasm 地址。
     * @returns 会话；加载失败返回 null。
     */
    public static async load(url: string): Promise<SoundWasm | null> {
        try {
            const response = await fetch(url);
            if (!response.ok) {
                return null;
            }
            return SoundWasm.create(await response.arrayBuffer());
        } catch {
            return null;
        }
    }

    /**
     * 应用声音效果。
     *
     * @param kind - 效果编号。
     * @param buffer - 输入缓冲。
     * @param trimStart - 选区起点比例（0..1）。
     * @param trimEnd - 选区终点比例（0..1）。
     * @returns 效果后的缓冲；调用失败返回 null。
     */
    public effect(
        kind: SoundEffectKind,
        buffer: SoundBuffer,
        trimStart: number,
        trimEnd: number
    ): SoundBuffer | null {
        const {samples} = buffer;
        if (samples.length === 0) {
            return null;
        }
        const frames = samples.length / Math.max(1, buffer.channels);
        const pointer = this.exports.tesslo_audio_alloc(samples.length);
        if (pointer === 0) {
            return null;
        }
        new Float32Array(this.exports.memory.buffer, pointer, samples.length).set(samples);
        const code = this.exports.tesslo_sound_effect(
            kind,
            buffer.sampleRate,
            buffer.channels,
            frames,
            pointer,
            trimStart,
            trimEnd
        );
        // 效果入口内部会复制输入，立即释放防止反复编辑时线性内存膨胀。
        this.exports.tesslo_audio_free(pointer, samples.length);
        if (code !== 0) {
            return null;
        }
        return this.readEffect(buffer.sampleRate, buffer.channels);
    }

    /**
     * 编码交错采样为 WAV 字节。
     *
     * @param buffer - 输入缓冲。
     * @returns WAV 字节；调用失败返回 null。
     */
    public encodeWav(buffer: SoundBuffer): Uint8Array | null {
        const {samples} = buffer;
        if (samples.length === 0) {
            return null;
        }
        const frames = samples.length / Math.max(1, buffer.channels);
        const pointer = this.exports.tesslo_audio_alloc(samples.length);
        if (pointer === 0) {
            return null;
        }
        new Float32Array(this.exports.memory.buffer, pointer, samples.length).set(samples);
        const length = this.exports.tesslo_sound_encode_wav(
            buffer.sampleRate,
            buffer.channels,
            frames,
            pointer
        );
        this.exports.tesslo_audio_free(pointer, samples.length);
        if (length <= 0) {
            return null;
        }
        const bytes = this.exports.tesslo_sound_wav_bytes();
        if (bytes === 0) {
            return null;
        }
        // 复制出来：线性内存在下次编码前会被复用。
        return new Uint8Array(this.exports.memory.buffer, bytes, length).slice();
    }

    /**
     * 读取效果输出（交错）。
     *
     * @param sampleRate - 采样率。
     * @param channels - 声道数。
     * @returns 效果后的缓冲。
     */
    private readEffect(sampleRate: number, channels: number): SoundBuffer {
        const frames = this.exports.tesslo_sound_effect_frames();
        const pointer = this.exports.tesslo_sound_effect_samples();
        const length = frames * Math.max(1, channels);
        const samples = new Float32Array(this.exports.memory.buffer, pointer, length).slice();
        return {sampleRate, channels, samples};
    }
}

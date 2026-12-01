// 声音播放：把核心帧里的声音命令交给 WebAudio。
//
// 核心只给"播放哪个素材、音量、音高、声像"，解码与调度在这里。素材按
// `md5ext` 从作品素材根加载并缓存；同一个声音重复播放不重复解码。
// 音频上下文必须在用户手势里创建/恢复（浏览器与 ArkWeb 的自动播放策略）。

import type {SoundCommand} from '@tesslo/runtime';

import type {AssetCache} from './assets.ts';

/**
 * Rust 解码结果。
 */
export interface DecodedWav {
    readonly sampleRate: number;
    readonly channels: number;
    readonly frames: number;
    readonly samples: Float32Array;
}

/**
 * 播放统计：给 UI 观察"命令真的到达了宿主"。
 */
export interface AudioStats {
    /**
     * 已开始播放的声音数。
     */
    readonly played: number;
    /**
     * 经 Rust 解码的 WAV 数。
     */
    readonly rustDecoded: number;
    /**
     * 最近一次音频错误；空串表示正常。
     */
    readonly error: string;
}

/**
 * 一个声音命令的播放器。
 */
export class AudioPlayer {
    /**
     * 素材表。
     */
    private readonly assets: AssetCache;
    /**
     * 音频上下文；首次用户手势后创建。
     */
    private context: AudioContext | null = null;
    /**
     * 解码后的音频缓冲。
     */
    private readonly buffers = new Map<string, AudioBuffer>();
    /**
     * 正在播放的源（停止全部时统一停）。
     */
    private readonly sources = new Set<AudioBufferSourceNode>();
    /**
     * 已开始播放的次数。
     */
    private played = 0;
    /**
     * Rust 解码次数。
     */
    private rustDecoded = 0;
    /**
     * Rust WAV 解码器（可选）。
     */
    private readonly decodeWav: ((bytes: Uint8Array) => DecodedWav | null) | null;
    /**
     * 最近一次错误。
     */
    private error = '';

    /**
     * @param assets - 素材表。
     * @param decodeWav - Rust WAV 解码器；缺省回退 WebAudio。
     */
    public constructor(
        assets: AssetCache,
        decodeWav: ((bytes: Uint8Array) => DecodedWav | null) | null = null
    ) {
        this.assets = assets;
        this.decodeWav = decodeWav;
    }

    /**
     * 在用户手势里创建并恢复音频上下文。
     */
    public async resume(): Promise<void> {
        try {
            if (this.context === null) {
                this.context = new AudioContext();
            }
            if (this.context.state === 'suspended') {
                await this.context.resume();
            }
        } catch (cause) {
            this.error = cause instanceof Error ? cause.message : String(cause);
        }
    }

    /**
     * 执行一条声音命令。
     *
     * @param command - 核心帧里的声音命令。
     */
    public handle(command: SoundCommand): void {
        if (command.kind === 'stop-all') {
            this.stopAll();
            return;
        }
        void this.play(command);
    }

    /**
     * 统计快照。
     */
    public stats(): AudioStats {
        return {
            played: this.played,
            rustDecoded: this.rustDecoded,
            error: this.error
        };
    }

    /**
     * 播放一个声音。
     *
     * @param command - 播放命令。
     */
    private async play(command: SoundCommand): Promise<void> {
        try {
            // 不等待恢复：自动播放策略会让 resume 在用户手势前一直挂起，
            // 但解码与命令统计仍应继续；手势后上下文恢复，后续声音真正可听。
            void this.resume();
            const context = this.context;
            if (context === null) {
                return;
            }
            const buffer = await this.load(command.md5ext);
            if (buffer === null) {
                return;
            }
            const source = context.createBufferSource();
            source.buffer = buffer;
            source.playbackRate.value = 2 ** (command.pitch / 10 / 12);
            const gain = context.createGain();
            const level = Math.min(1, Math.max(0, command.volume / 100));
            gain.gain.value = level;
            if (command.fade !== undefined) {
                const now = context.currentTime;
                const fadeSeconds = Math.min(0.5, buffer.duration);
                gain.gain.setValueAtTime(command.fade === 'in' ? 0 : level, now);
                gain.gain.linearRampToValueAtTime(
                    command.fade === 'in' ? level : 0,
                    now + fadeSeconds
                );
            }
            const panner = context.createStereoPanner();
            panner.pan.value = Math.min(1, Math.max(-1, command.pan / 100));
            source.connect(gain);
            gain.connect(panner);
            panner.connect(context.destination);
            source.addEventListener('ended', () => {
                this.sources.delete(source);
            });
            this.sources.add(source);
            source.start();
            this.played += 1;
            this.error = '';
        } catch (cause) {
            this.error = cause instanceof Error ? cause.message : String(cause);
        }
    }

    /**
     * 停止全部正在播放的声音。
     */
    private stopAll(): void {
        for (const source of this.sources) {
            try {
                source.stop();
            } catch {
                // 已结束的源再次 stop 会抛错；忽略即可。
            }
        }
        this.sources.clear();
    }

    /**
     * 加载并解码素材（按 `md5ext` 缓存）。
     *
     * @param md5ext - 素材键。
     * @returns 音频缓冲；加载失败为 null。
     */
    private async load(md5ext: string): Promise<AudioBuffer | null> {
        const cached = this.buffers.get(md5ext);
        if (cached !== undefined) {
            return cached;
        }
        const bytes = await this.assets.get(md5ext);
        const context = this.context;
        if (context === null) {
            return null;
        }
        if (md5ext.toLowerCase().endsWith('.wav') && this.decodeWav !== null) {
            const decoded = this.decodeWav(new Uint8Array(bytes));
            if (decoded !== null && decoded.frames > 0) {
                const buffer = context.createBuffer(
                    decoded.channels,
                    decoded.frames,
                    decoded.sampleRate
                );
                for (let channel = 0; channel < decoded.channels; channel += 1) {
                    const data = new Float32Array(decoded.frames);
                    for (let frame = 0; frame < decoded.frames; frame += 1) {
                        data[frame] = decoded.samples[frame * decoded.channels + channel] ?? 0;
                    }
                    buffer.copyToChannel(data, channel);
                }
                this.rustDecoded += 1;
                this.buffers.set(md5ext, buffer);
                return buffer;
            }
        }
        // `decodeAudioData` 会接管传入的 ArrayBuffer；复制一份保住缓存。
        const buffer = await context.decodeAudioData(bytes.slice(0));
        this.buffers.set(md5ext, buffer);
        return buffer;
    }
}

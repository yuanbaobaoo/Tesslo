// 声音播放：把核心帧里的声音命令交给 WebAudio。
//
// 核心只给"播放哪个素材、音量、音高、声像"，解码与调度在这里。素材按
// `md5ext` 从作品素材根加载并缓存；同一个声音重复播放不重复解码。
// 音频上下文必须在用户手势里创建/恢复（浏览器与 ArkWeb 的自动播放策略）。
//
// 音乐扩展（`frame.music`）走独立通道：采样从公共资源 `music/` 加载，声部
// 集合与工程声音互不干扰——「停止所有声音」、红旗与重载工程都不停 music。

import type {MusicCommand, SoundCommand} from '@/engine';

import type {AssetCache} from './assets.ts';

/**
 * Music 声部并发上限（对应 core `engine::music::MAX_VOICES`）。
 *
 * 官方在发起播放前判定「在播计数 > 30 则跳过发声」，线程等待照常发生； 这里保持同一语义：跳过的命令不补播。
 */
export const MAX_MUSIC_VOICES = 30;

/**
 * 音乐采样解析器：给定采样键，返回采样字节。
 *
 * @param sample - 采样键（相对 `music/` 资源根，如 `drums/1-snare`）。
 * @returns 字节；键不存在时返回 null（不回落网络）。
 */
export type MusicSampleResolver = (sample: string) => Promise<ArrayBuffer | null>;

/**
 * 已注册的采样解析器；null 表示缺省行为（按 `music/<键>.mp3` 相对 URL 加载）。 注册后**只**走解析器：导出的单文件 HTML 没有采样文件，回落 fetch
 * 会打破零网络。
 */
let musicSampleResolver: MusicSampleResolver | null = null;

/**
 * 注册全局音乐采样解析器（导出的播放器入口调用一次；传 null 恢复缺省加载）。
 *
 * @param resolver - 解析器；null 恢复缺省行为。
 */
export function setMusicSampleResolver(resolver: MusicSampleResolver | null): void {
    musicSampleResolver = resolver;
}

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
     * 正在播放的 music 声部；独立于工程声音，`stopAll` 不清这里。
     */
    private readonly musicVoices = new Set<AudioBufferSourceNode>();
    /**
     * 音乐采样缓存：采样键 → 解码 Promise（进行中的请求同样缓存，不重复解码）。
     */
    private readonly musicSamples = new Map<string, Promise<AudioBuffer | null>>();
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
     * 执行一条 music 命令（帧 music 段与编辑器预览共用同一播放路径）。
     *
     * @param command - 核心帧里的音乐命令。
     */
    public handleMusic(command: MusicCommand): void {
        void this.playMusic(command);
    }

    /**
     * 后台预取全部音乐采样（启用音乐扩展时调用一次）。
     *
     * @param samples - 采样键清单（core `tesslo_music_samples` 的输出）。
     */
    public preloadMusic(samples: readonly string[]): void {
        for (const sample of samples) {
            void this.loadMusicSample(sample);
        }
    }

    /**
     * 加载并解码一个音乐采样（按采样键缓存，进行中的请求同样复用）。
     *
     * @param sample - 采样键（相对 `music/` 资源根，如 `drums/1-snare`）。
     * @returns 解码后的缓冲；加载 / 解码失败为 null。
     */
    public async loadMusicSample(sample: string): Promise<AudioBuffer | null> {
        const cached = this.musicSamples.get(sample);
        if (cached !== undefined) {
            return cached;
        }
        const pending = this.fetchMusicSample(sample);
        this.musicSamples.set(sample, pending);
        return pending;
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
     * 播放一条 music 命令。
     *
     * 鼓按采样自然长度播完、不提前 stop；音符按官方两级增益串链 （volumeGain 定音量 → releaseGain 做释放包络），从发声结束点线性降到 0.0001
     * 后停止（master `_playNote`）。
     *
     * @param command - 音乐命令。
     */
    private async playMusic(command: MusicCommand): Promise<void> {
        try {
            // 与工程声音一致：不等待手势恢复，先入队，手势后真正可听。
            await this.resume();
            const context = this.context;
            if (context === null) {
                return;
            }
            // 并发上限：在播 > 30 跳过本次发声（等待已在引擎侧发生，不补播）。
            if (this.musicVoices.size > MAX_MUSIC_VOICES) {
                return;
            }
            const buffer = await this.loadMusicSample(command.sample);
            if (buffer === null) {
                return;
            }
            // 首个命令可能在解码上等了一拍；起播前再核一次，避免解码期间超限。
            if (this.musicVoices.size > MAX_MUSIC_VOICES) {
                return;
            }
            const source = context.createBufferSource();
            source.buffer = buffer;
            const gain = context.createGain();
            gain.gain.value = Math.min(1, Math.max(0, command.volume));
            source.connect(gain);
            // 播放结束自动移出声部集合；stop 与自然播完都会触发 ended。
            source.addEventListener('ended', () => {
                this.musicVoices.delete(source);
            });
            this.musicVoices.add(source);
            // Web Audio 规定 stop() 必须在 start() 之后调用（否则抛 InvalidStateError），
            // 因此先接线、start，再排程音符的提前 stop。
            let stopAt: number | null = null;
            if (command.kind === 'note') {
                // 官方两级增益：volumeGain 定音量，releaseGain 负责释放包络，
                // 从发声结束点起线性降到 0.0001，然后停止（`_playNote`）。
                source.playbackRate.value = command.playbackRate;
                const release = context.createGain();
                gain.connect(release);
                release.connect(context.destination);
                const now = context.currentTime;
                const durationSeconds = Math.max(0, command.durationMs / 1000);
                const releaseSeconds = Math.max(0, command.releaseMs / 1000);
                const releaseStart = now + durationSeconds;
                const releaseEnd = releaseStart + releaseSeconds;
                release.gain.setValueAtTime(1, releaseStart);
                release.gain.linearRampToValueAtTime(0.0001, releaseEnd);
                stopAt = releaseEnd;
            } else {
                // 鼓：无变调（倍速恒 1），单级增益，播完采样自然长度不提前停。
                source.playbackRate.value = 1;
                gain.connect(context.destination);
            }
            source.start();
            if (stopAt !== null) {
                source.stop(stopAt);
            }
        } catch (cause) {
            this.error = cause instanceof Error ? cause.message : String(cause);
        }
    }

    /**
     * 取音乐采样字节并解码（失败缓存 null，避免对同一坏键反复重试）。
     *
     * @param sample - 采样键。
     * @returns 解码后的缓冲；失败为 null。
     */
    private async fetchMusicSample(sample: string): Promise<AudioBuffer | null> {
        try {
            // 解码需要 AudioContext；预取可能在首次手势前发生，resume 只负责
            // 创建上下文（挂起状态下 decodeAudioData 仍可用），不改变
            // 自动播放策略。
            await this.resume();
            const context = this.context;
            if (context === null) {
                return null;
            }
            // 注册了解析器（导出播放器）就只走内嵌数据；缺省按相对 URL 加载。
            const bytes =
                musicSampleResolver === null
                    ? await this.fetchSampleFile(sample)
                    : await musicSampleResolver(sample);
            if (bytes === null) {
                return null;
            }
            // fetch 的响应体是独份数据，可直接交给 decodeAudioData 接管。
            return await context.decodeAudioData(bytes);
        } catch (cause) {
            this.error = cause instanceof Error ? cause.message : String(cause);
            return null;
        }
    }

    /**
     * 按缺省规则加载采样文件（`music/<键>.mp3` 相对 `document.baseURI`）。
     *
     * @param sample - 采样键。
     * @returns 字节；加载失败为 null。
     */
    private async fetchSampleFile(sample: string): Promise<ArrayBuffer | null> {
        const response = await fetch(new URL(`music/${sample}.mp3`, document.baseURI));
        if (!response.ok) {
            return null;
        }
        return await response.arrayBuffer();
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
     * 停止全部正在播放的工程声音。
     *
     * Music 声部不在集合里，不受「停止所有声音」影响（官方 music 独立于 声音引擎的音量主控）。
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

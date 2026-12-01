<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, shallowRef, watch} from 'vue';

import type {Player} from '../../stage/player.ts';
import type {AssetCache} from '../../stage/assets.ts';
import {
    SoundEngine,
    formatDuration,
    type SoundApplyPayload,
    type SoundBuffer,
    type SoundSelection
} from './sound-engine.ts';
import {SoundEffectKind, SoundWasm} from './audio-wasm.ts';
import {md5Hex} from './md5.ts';

/**
 * 波形柱数量（与原型 wave bars 同量级）。
 */
const BAR_COUNT = 80;
/**
 * 官方 RMS 分块大小（`audio-util.js` `computeChunkedRMS`）。
 */
const RMS_CHUNK = 1024;
/**
 * 官方 RMS 缩放（`computeRMS` 默认 scaling）。
 */
const RMS_SCALING = 0.55;
/**
 * 官方最大 RMS（`sound-editor.jsx` `MAX_RMS`）。
 */
const MAX_RMS = 1.2;
/**
 * 拖拽超过该像素距离才算选区，否则是点击设播放头。
 */
const DRAG_THRESHOLD_PX = 3;

/**
 * 声音列表条目（父组件按选中目标派生）。
 */
interface SoundEntry {
    /**
     * 声音名。
     */
    name: string;
    /**
     * 素材键。
     */
    md5ext: string;
}

const props = defineProps<{
    /**
     * 当前目标的声音列表。
     */
    sounds: ReadonlyArray<SoundEntry>;
    /**
     * 当前编辑的声音下标。
     */
    currentIndex: number;
    /**
     * 素材缓存。
     */
    assets: AssetCache;
    /**
     * 取运行时实例（Rust WAV 解码挂在 Player 上）。
     */
    getPlayer: () => Player | null;
    /**
     * 宿主写素材；缺省时只改内存缓存。
     */
    writeAsset?: (md5ext: string, bytes: ArrayBuffer) => Promise<void>;
}>();

const emit = defineEmits<{
    'select-sound': [index: number];
    'duplicate-sound': [index: number];
    'delete-sound': [index: number];
    'add-sound': [];
    apply: [payload: SoundApplyPayload];
}>();

// 状态机（非响应式；模板用的字段在 syncFromEngine 里镜像成 ref）
const engine = new SoundEngine();
// 当前声音缓冲（解码后的交错采样；shallowRef 让时长等派生值跟随刷新）
const currentBuffer = shallowRef<SoundBuffer | null>(null);
// 缓冲对应的素材键
let bufferMd5ext = '';
// 加载令牌（切声音竞态保护）
let loadToken = 0;
// 提交令牌（连续编辑竞态保护）
let submitToken = 0;
// 已解码的声音缓冲缓存（md5ext → 缓冲）
const bufferCache = new Map<string, SoundBuffer>();

// 波形柱高（0–100）
const waveform = ref<number[]>([]);
// 选区镜像（覆盖层定位用）
const selectionRange = ref<SoundSelection | null>(null);
// 播放头镜像（0..1；null 未播放）
const playheadFraction = ref<number | null>(null);
// 撤销/重做可用性
const undoAvailable = ref(false);
const redoAvailable = ref(false);
// 剪贴板里有没有内容（粘贴按钮禁用态）
const hasClipboard = ref(false);
// 播放中标记（播放按钮变停止）
const playing = ref(false);
// 试听音量（0–100）
const volume = ref(100);
// 状态提示（加载/编码失败等）；空串隐藏
const status = ref('');
// 列表时长（md5ext → 秒）
const durations = ref<Record<string, number>>({});

// 波形柱容器（指针换算与覆盖层定位的坐标系）
const barsBox = ref<HTMLElement | null>(null);

/**
 * 当前声音条目。
 */
const currentSound = computed<SoundEntry | undefined>(() => props.sounds[props.currentIndex]);

/**
 * 当前声音总时长（秒）。
 */
const totalDuration = computed(() => {
    const buffer = currentBuffer.value;
    if (buffer === null || buffer.sampleRate === 0) {
        return 0;
    }
    return buffer.samples.length / buffer.channels / buffer.sampleRate;
});

/**
 * 当前时间文案（右上角 `0:00 / 0:00`）。
 */
const timeLabel = computed(() => {
    if (status.value !== '') {
        return status.value;
    }
    const fraction = playheadFraction.value ?? 0;
    return `${formatDuration(fraction * totalDuration.value)} / ${formatDuration(totalDuration.value)}`;
});

/**
 * 列表底部计数文案。
 */
const soundCount = computed(() => `${props.sounds.length} 个声音`);

/**
 * 列表条目的时长文案。
 */
const durationOf = (md5ext: string): string => {
    const seconds = durations.value[md5ext];
    return seconds === undefined ? '0:00' : formatDuration(seconds);
};

/**
 * 官方图标地址（撤销/重做沿用画板的图标）。
 */
const iconUrl = (name: string): string => new URL(`icons/paint/${name}`, document.baseURI).href;

/**
 * 把状态机字段镜像进响应式 ref（模板只读 ref）。
 */
const syncFromEngine = (): void => {
    selectionRange.value = engine.selection === null ? null : {...engine.selection};
    playheadFraction.value = engine.playhead;
    undoAvailable.value = !engine.undoEmpty;
    redoAvailable.value = !engine.redoEmpty;
    hasClipboard.value = engine.clipboard !== null;
};

/**
 * 按官方 `computeChunkedRMS` 算波形柱电平（多声道取最大）。
 *
 * @param buffer - 声音缓冲。
 * @returns 柱高百分比列表。
 */
const computeBars = (buffer: SoundBuffer): number[] => {
    const channels = Math.max(1, buffer.channels);
    const frames = buffer.samples.length / channels;
    const bars: number[] = [];
    for (let bar = 0; bar < BAR_COUNT; bar += 1) {
        // 每根柱对应一段采样；按官方 chunkSize 再切块求 RMS，取块最大值。
        const from = Math.floor((bar * frames) / BAR_COUNT);
        const to = Math.max(from + 1, Math.floor(((bar + 1) * frames) / BAR_COUNT));
        let level = 0;
        for (let start = from; start < to; start += RMS_CHUNK) {
            let sum = 0;
            let count = 0;
            for (let frame = start; frame < Math.min(start + RMS_CHUNK, to); frame += 1) {
                for (let channel = 0; channel < channels; channel += 1) {
                    const sample = buffer.samples[frame * channels + channel] ?? 0;
                    sum += sample * sample;
                    count += 1;
                }
            }
            if (count > 0) {
                // 官方公式：sqrt(rms / 0.55)。
                level = Math.max(level, Math.sqrt(Math.sqrt(sum / count) / RMS_SCALING));
            }
        }
        bars.push(Math.round((Math.min(level, MAX_RMS) / MAX_RMS) * 100));
    }
    return bars;
};

/**
 * 播放器句柄（懒建 AudioContext；编辑器自己的预览链路）。
 */
const playback: {
    context: AudioContext | null;
    source: AudioBufferSourceNode | null;
    gain: GainNode | null;
    frame: number;
    startedAt: number;
    from: number;
    to: number;
    duration: number;
} = {
    context: null,
    source: null,
    gain: null,
    frame: 0,
    startedAt: 0,
    from: 0,
    to: 1,
    duration: 0
};

/**
 * 懒建并恢复音频上下文（必须在用户手势里首次调用）。
 *
 * @returns 音频上下文。
 */
const ensureContext = (): AudioContext => {
    if (playback.context === null) {
        playback.context = new AudioContext();
    }
    void playback.context.resume().catch(() => {
        // 自动播放策略下 resume 失败：播放无声但不阻塞界面。
    });
    return playback.context;
};

/**
 * 把交错采样转成 AudioBuffer（播放用）。
 *
 * @param buffer - 交错采样缓冲。
 * @returns WebAudio 缓冲。
 */
const toAudioBuffer = (buffer: SoundBuffer, context: AudioContext): AudioBuffer => {
    const channels = Math.max(1, buffer.channels);
    const frames = buffer.samples.length / channels;
    const audio = context.createBuffer(channels, Math.max(1, frames), buffer.sampleRate);
    for (let channel = 0; channel < channels; channel += 1) {
        const data = new Float32Array(frames);
        for (let frame = 0; frame < frames; frame += 1) {
            data[frame] = buffer.samples[frame * channels + channel] ?? 0;
        }
        audio.copyToChannel(data, channel);
    }
    return audio;
};

/**
 * 播放头动画：按播放进度推进 0..1 比例。
 */
const tickPlayhead = (): void => {
    const context = playback.context;
    if (context === null || playback.duration <= 0) {
        return;
    }
    const progress =
        (context.currentTime - playback.startedAt) /
        Math.max(0.001, (playback.to - playback.from) * playback.duration);
    if (progress >= 1) {
        return;
    }
    engine.playhead = playback.from + progress * (playback.to - playback.from);
    syncFromEngine();
    playback.frame = requestAnimationFrame(tickPlayhead);
};

/**
 * 从指定比例区间播放当前声音。
 *
 * @param from - 起点比例（含）。
 * @param to - 终点比例（含）。
 */
const startPlayback = (from: number, to: number): void => {
    stopPlayback();
    const buffer = currentBuffer.value;
    if (buffer === null || buffer.samples.length === 0) {
        return;
    }
    const context = ensureContext();
    const source = context.createBufferSource();
    source.buffer = toAudioBuffer(buffer, context);
    const gain = context.createGain();
    gain.gain.value = Math.max(0, Math.min(1, volume.value / 100));
    source.connect(gain);
    gain.connect(context.destination);
    playback.gain = gain;
    const duration = totalDuration.value;
    const fromSeconds = Math.max(0, from * duration);
    const span = Math.max(0.01, (to - from) * duration);
    source.addEventListener('ended', () => {
        stopPlayback();
        syncFromEngine();
    });
    source.start(0, fromSeconds, span);
    playback.source = source;
    playback.startedAt = context.currentTime;
    playback.from = from;
    playback.to = to;
    playback.duration = duration;
    playing.value = true;
    engine.playhead = from;
    syncFromEngine();
    playback.frame = requestAnimationFrame(tickPlayhead);
};

/**
 * 停止预览播放。
 */
const stopPlayback = (): void => {
    cancelAnimationFrame(playback.frame);
    if (playback.source !== null) {
        try {
            playback.source.stop();
        } catch {
            // 已结束的源再次 stop 会抛错；忽略即可。
        }
        playback.source = null;
    }
    playback.gain = null;
    engine.playhead = null;
    playing.value = false;
};

/**
 * 播放按钮：播放当前选区（无选区从播放头播到结尾）。
 */
const playSelected = (): void => {
    if (playing.value) {
        stopPlayback();
        syncFromEngine();
        return;
    }
    const region = engine.selection ?? {start: engine.playhead ?? 0, end: 1};
    startPlayback(region.start, region.end);
};

/**
 * 重放按钮：从头播放。
 */
const replaySelected = (): void => {
    startPlayback(0, engine.selection?.end ?? 1);
};

/**
 * 解码一个声音素材（.wav 走 Rust，其余走 WebAudio）。
 *
 * @param md5ext - 素材键。
 * @returns 交错采样缓冲；失败为 null。
 */
const loadBuffer = async (md5ext: string): Promise<SoundBuffer | null> => {
    const cached = bufferCache.get(md5ext);
    if (cached !== undefined) {
        return cached;
    }
    const bytes = await props.assets.get(md5ext);
    if (md5ext.toLowerCase().endsWith('.wav')) {
        const decoded = props.getPlayer()?.decodeWav(new Uint8Array(bytes)) ?? null;
        if (decoded !== null && decoded.frames > 0) {
            const buffer: SoundBuffer = {
                sampleRate: decoded.sampleRate,
                channels: decoded.channels,
                samples: decoded.samples
            };
            bufferCache.set(md5ext, buffer);
            return buffer;
        }
    }
    // WebAudio 回退：decodeAudioData 会接管传入 ArrayBuffer，复制一份。
    const context = ensureContext();
    const audio = await context.decodeAudioData(bytes.slice(0));
    const channels = Math.max(1, Math.min(2, audio.numberOfChannels));
    const samples = new Float32Array(audio.length * channels);
    for (let channel = 0; channel < channels; channel += 1) {
        const data = audio.getChannelData(Math.min(channel, audio.numberOfChannels - 1));
        for (let frame = 0; frame < audio.length; frame += 1) {
            samples[frame * channels + channel] = data[frame] ?? 0;
        }
    }
    const buffer: SoundBuffer = {sampleRate: audio.sampleRate, channels, samples};
    bufferCache.set(md5ext, buffer);
    return buffer;
};

/**
 * 采用一份缓冲作为当前编辑对象（停播放、刷波形与镜像）。
 *
 * @param buffer - 新缓冲。
 * @param md5ext - 对应素材键。
 */
const adoptBuffer = (buffer: SoundBuffer, md5ext: string): void => {
    stopPlayback();
    currentBuffer.value = buffer;
    bufferMd5ext = md5ext;
    waveform.value = computeBars(buffer);
    syncFromEngine();
};

// 音频 wasm 单例（效果与编码共用一份实例）。
let wasmInstance: Promise<SoundWasm | null> | null = null;

/**
 * 拉取声音编辑 wasm（懒加载，失败置状态提示）。
 *
 * @returns Wasm 会话；不可用时为 null。
 */
const loadWasm = (): Promise<SoundWasm | null> => {
    if (wasmInstance === null) {
        wasmInstance = SoundWasm.load(new URL('wasm/tesslo_engine.wasm', document.baseURI).href);
    }
    return wasmInstance;
};

/**
 * 把一份缓冲重编码为 WAV 并走宿主落盘（素材键按内容 MD5 寻址）。
 *
 * @param next - 编辑后的缓冲。
 * @param record - 是否记撤销快照（undo/redo 回放时不记）。
 */
const submitBuffer = async (next: SoundBuffer, record: boolean): Promise<void> => {
    const wasm = await loadWasm();
    if (wasm === null) {
        status.value = '音频组件不可用';
        return;
    }
    const previous = currentBuffer.value;
    if (record && previous !== null) {
        engine.recordEdit(previous);
    }
    const wav = wasm.encodeWav(next);
    if (wav === null) {
        status.value = '编码 WAV 失败';
        return;
    }
    const token = ++submitToken;
    const md5ext = `${md5Hex(wav)}.wav`;
    const bytes = wav.slice().buffer as ArrayBuffer;
    // 竞态校验要用编辑前的素材键，先取再采用新缓冲。
    const overwrite = bufferMd5ext;
    // 先进缓存：父组件提交工程后 watch 会立即按新键取一次。
    props.assets.put(md5ext, bytes);
    adoptBuffer(next, md5ext);
    const frames = next.samples.length / Math.max(1, next.channels);
    emit('apply', {
        bytes,
        md5ext,
        sampleCount: frames,
        rate: next.sampleRate,
        index: props.currentIndex,
        overwrite
    });
    if (token === submitToken) {
        status.value = '';
    }
};

/**
 * 应用一个破坏性效果（官方 `handleEffect` 语义）。
 *
 * @param kind - 效果编号。
 */
const runEffect = async (kind: SoundEffectKind): Promise<void> => {
    const buffer = currentBuffer.value;
    if (buffer === null || buffer.samples.length < 2) {
        return;
    }
    const wasm = await loadWasm();
    if (wasm === null) {
        status.value = '音频组件不可用';
        return;
    }
    const region = engine.effectiveRegion();
    const output = wasm.effect(kind, buffer, region.start, region.end);
    if (output === null) {
        return;
    }
    const channels = Math.max(1, buffer.channels);
    const previousFrames = buffer.samples.length / channels;
    const nextFrames = output.samples.length / Math.max(1, output.channels);
    // 官方：效果后保留选区；faster/slower 的选区时长按速率换算。
    if (engine.selection !== null) {
        if (kind === SoundEffectKind.faster || kind === SoundEffectKind.slower) {
            const rate =
                kind === SoundEffectKind.faster
                    ? 1.259_921_049_894_873_2
                    : 1 / 1.259_921_049_894_873_2;
            const adjusted = SoundEngine.adjustedRegion(
                previousFrames,
                nextFrames,
                region,
                Math.floor(((region.end - region.start) * previousFrames) / rate)
            );
            engine.setSelection(adjusted.start, adjusted.end);
        }
    }
    await submitBuffer(output, true);
    syncFromEngine();
};

/**
 * 复制按钮：选区（无选区整段）进会话剪贴板。
 */
const copySelection = (): void => {
    if (currentBuffer.value === null) {
        return;
    }
    engine.copy(currentBuffer.value);
    syncFromEngine();
};

/**
 * 粘贴按钮：播放头插入或替换选区。
 */
const pasteClipboard = (): void => {
    const buffer = currentBuffer.value;
    if (buffer === null) {
        return;
    }
    const result = engine.paste(buffer);
    if (result === null) {
        return;
    }
    void submitBuffer(result.buffer, true);
    syncFromEngine();
};

/**
 * 删除按钮：删除选区。
 */
const deleteSelection = (): void => {
    const buffer = currentBuffer.value;
    if (buffer === null) {
        return;
    }
    const remaining = engine.deleteSelection(buffer);
    if (remaining === null) {
        return;
    }
    void submitBuffer(remaining, true);
    syncFromEngine();
};

/**
 * 撤销按钮。
 */
const undoSound = (): void => {
    const buffer = currentBuffer.value;
    if (buffer === null) {
        return;
    }
    const previous = engine.undo(buffer);
    if (previous !== null) {
        void submitBuffer(previous, false);
    }
    syncFromEngine();
};

/**
 * 重做按钮。
 */
const redoSound = (): void => {
    const buffer = currentBuffer.value;
    if (buffer === null) {
        return;
    }
    const next = engine.redo(buffer);
    if (next !== null) {
        void submitBuffer(next, false);
    }
    syncFromEngine();
};

// 选区拖拽会话（比例坐标）
let drag: {startX: number; startFraction: number; moved: boolean} | null = null;

/**
 * 指针事件 → 波形比例（0..1，相对柱区）。
 *
 * @param event - 指针事件。
 * @returns 比例；容器未就绪为 null。
 */
const fractionFromEvent = (event: PointerEvent): number | null => {
    const box = barsBox.value;
    if (box === null) {
        return null;
    }
    const rect = box.getBoundingClientRect();
    if (rect.width <= 0) {
        return null;
    }
    return Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
};

/**
 * 波形按下：开始点击/拖拽会话。
 *
 * @param event - 指针事件。
 */
const onWavePointerDown = (event: PointerEvent): void => {
    const fraction = fractionFromEvent(event);
    if (fraction === null) {
        return;
    }
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    drag = {startX: event.clientX, startFraction: fraction, moved: false};
};

/**
 * 波形拖动：超过阈值后更新选区。
 *
 * @param event - 指针事件。
 */
const onWavePointerMove = (event: PointerEvent): void => {
    if (drag === null) {
        return;
    }
    const fraction = fractionFromEvent(event);
    if (fraction === null) {
        return;
    }
    if (!drag.moved && Math.abs(event.clientX - drag.startX) > DRAG_THRESHOLD_PX) {
        drag.moved = true;
    }
    if (drag.moved) {
        engine.setSelection(drag.startFraction, fraction);
        syncFromEngine();
    }
};

/**
 * 波形抬起：拖拽成立则保留选区，否则视为点击设播放头。
 *
 * @param event - 指针事件。
 */
const onWavePointerUp = (event: PointerEvent): void => {
    const fraction = fractionFromEvent(event);
    if (drag !== null && !drag.moved && fraction !== null) {
        // 点击：清选区、停播放、设播放头。
        stopPlayback();
        engine.clearSelection();
        engine.playhead = fraction;
        syncFromEngine();
    }
    drag = null;
};

/**
 * 音量滑杆：调整预览增益。
 */
const onVolumeInput = (): void => {
    if (playback.gain !== null) {
        playback.gain.gain.value = Math.max(0, Math.min(1, volume.value / 100));
    }
};

/**
 * 声音键盘：Esc 取选区，Delete 删选区，Ctrl/Cmd+Z（±Shift）走声音撤销， Ctrl/Cmd+C/V 走复制/粘贴（官方 sound-editor 的快捷键）。
 *
 * @param event - 键盘事件。
 */
const onSoundKey = (event: KeyboardEvent): void => {
    const target = event.target as HTMLElement | null;
    if (
        target !== null &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
    ) {
        return;
    }
    if (event.key === 'Escape') {
        if (engine.selection !== null) {
            event.preventDefault();
            engine.clearSelection();
            syncFromEngine();
        }
        return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
        if (engine.selection !== null && currentBuffer.value !== null) {
            event.preventDefault();
            deleteSelection();
        }
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        // 声音 tab 内的撤销归声音编辑器，积木撤销不再接收。
        event.stopPropagation();
        if (event.shiftKey) {
            redoSound();
        } else {
            undoSound();
        }
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c') {
        event.preventDefault();
        copySelection();
        return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
        event.preventDefault();
        pasteClipboard();
    }
};

onMounted(() => {
    window.addEventListener('keydown', onSoundKey);
});

onBeforeUnmount(() => {
    window.removeEventListener('keydown', onSoundKey);
    stopPlayback();
});

/**
 * 加载当前声音（切换条目或素材键变化后）。
 */
const loadCurrent = async (): Promise<void> => {
    const sound = currentSound.value;
    const token = ++loadToken;
    if (sound === undefined || sound.md5ext === '') {
        currentBuffer.value = null;
        bufferMd5ext = '';
        waveform.value = [];
        stopPlayback();
        syncFromEngine();
        return;
    }
    if (bufferMd5ext === sound.md5ext && currentBuffer.value !== null) {
        // 同一素材键（编辑后父组件回写）：不重置状态机。
        return;
    }
    engine.resetForSound();
    try {
        const buffer = await loadBuffer(sound.md5ext);
        if (token !== loadToken) {
            return;
        }
        if (buffer === null) {
            status.value = '声音解码失败';
            waveform.value = [];
            return;
        }
        status.value = '';
        adoptBuffer(buffer, sound.md5ext);
    } catch {
        if (token === loadToken) {
            status.value = '声音加载失败';
        }
    }
};

watch(
    () => currentSound.value?.md5ext,
    () => {
        void loadCurrent();
    },
    {immediate: true}
);

watch(
    () => props.sounds.map(sound => sound.md5ext).join('|'),
    () => {
        // 列表时长懒解码；缓存命中的直接出时长。
        void (async () => {
            for (const sound of props.sounds) {
                if (durations.value[sound.md5ext] !== undefined) {
                    continue;
                }
                try {
                    const buffer = await loadBuffer(sound.md5ext);
                    if (buffer !== null) {
                        durations.value = {
                            ...durations.value,
                            [sound.md5ext]:
                                buffer.samples.length / buffer.channels / buffer.sampleRate
                        };
                    }
                } catch {
                    // 解码失败保持 0:00 占位。
                }
            }
        })();
    },
    {immediate: true}
);
</script>

<template>
    <section class="sound-editor-root">
        <aside class="scratch-asset-list sound-list">
            <header>
                <span>声音</span>
                <button
                    type="button"
                    class="scratch-round-button"
                    title="添加声音"
                    @click="emit('add-sound')"
                >
                    ＋
                </button>
            </header>
            <div
                v-for="(sound, index) in sounds"
                :key="`${sound.md5ext}-${index}`"
                class="scratch-asset-row"
            >
                <button
                    type="button"
                    :class="[
                        'scratch-asset-item',
                        {'scratch-asset-item--active': index === currentIndex}
                    ]"
                    @click="emit('select-sound', index)"
                >
                    <span>♪</span>
                    <span class="sound-list__name">{{ sound.name }}</span>
                    <span class="sound-list__duration">{{ durationOf(sound.md5ext) }}</span>
                </button>
                <button
                    type="button"
                    class="scratch-asset-duplicate"
                    title="复制声音"
                    @click="emit('duplicate-sound', index)"
                >
                    ⧉
                </button>
                <button
                    type="button"
                    class="scratch-asset-delete"
                    title="删除声音"
                    @click="emit('delete-sound', index)"
                >
                    ×
                </button>
            </div>
            <p v-if="sounds.length === 0" class="scratch-asset-empty">还没有声音</p>
            <div class="sound-list__foot">
                {{ soundCount }}
            </div>
        </aside>
        <div class="scratch-sound-editor">
            <div class="scratch-sound-toolbar">
                <button type="button" :disabled="currentBuffer === null" @click="playSelected">
                    {{ playing ? '停止' : '播放' }}
                </button>
                <button type="button" :disabled="currentBuffer === null" @click="replaySelected">
                    重放
                </button>
                <span class="scratch-sound-divider" />
                <button type="button" :disabled="currentBuffer === null" @click="copySelection">
                    复制
                </button>
                <button
                    type="button"
                    :disabled="currentBuffer === null || !hasClipboard"
                    @click="pasteClipboard"
                >
                    粘贴
                </button>
                <span class="scratch-sound-divider" />
                <button
                    type="button"
                    :disabled="currentBuffer === null"
                    @click="runEffect(SoundEffectKind.faster)"
                >
                    快
                </button>
                <button
                    type="button"
                    :disabled="currentBuffer === null"
                    @click="runEffect(SoundEffectKind.slower)"
                >
                    慢
                </button>
                <button
                    type="button"
                    :disabled="currentBuffer === null"
                    @click="runEffect(SoundEffectKind.louder)"
                >
                    响
                </button>
                <button
                    type="button"
                    :disabled="currentBuffer === null"
                    @click="runEffect(SoundEffectKind.softer)"
                >
                    轻
                </button>
                <span class="scratch-sound-divider" />
                <button
                    type="button"
                    :disabled="currentBuffer === null"
                    @click="runEffect(SoundEffectKind.fadeIn)"
                >
                    淡入
                </button>
                <button
                    type="button"
                    :disabled="currentBuffer === null"
                    @click="runEffect(SoundEffectKind.fadeOut)"
                >
                    淡出
                </button>
                <button
                    type="button"
                    :disabled="currentBuffer === null"
                    @click="runEffect(SoundEffectKind.reverse)"
                >
                    反向
                </button>
                <button
                    type="button"
                    :disabled="currentBuffer === null"
                    @click="runEffect(SoundEffectKind.robot)"
                >
                    机器人
                </button>
                <span class="scratch-sound-history">
                    <button
                        type="button"
                        class="scratch-paint-tool"
                        title="撤销"
                        aria-label="撤销"
                        :disabled="!undoAvailable"
                        @click="undoSound"
                    >
                        <img class="scratch-paint-tool__icon" :src="iconUrl('undo.svg')" alt="" />
                    </button>
                    <button
                        type="button"
                        class="scratch-paint-tool"
                        title="重做"
                        aria-label="重做"
                        :disabled="!redoAvailable"
                        @click="redoSound"
                    >
                        <img class="scratch-paint-tool__icon" :src="iconUrl('redo.svg')" alt="" />
                    </button>
                </span>
            </div>
            <div class="scratch-sound-name">
                <strong>{{ currentSound?.name ?? '声音' }}</strong>
                <span>{{ timeLabel }}</span>
            </div>
            <div
                class="scratch-waveform"
                aria-label="声音波形"
                @pointerdown="onWavePointerDown"
                @pointermove="onWavePointerMove"
                @pointerup="onWavePointerUp"
                @pointercancel="onWavePointerUp"
            >
                <div ref="barsBox" class="scratch-waveform__bars">
                    <span
                        v-for="(height, index) in waveform"
                        :key="index"
                        :style="{height: `${height}%`}"
                    />
                    <div
                        v-if="selectionRange !== null"
                        class="scratch-waveform__selection"
                        :style="{
                            left: `${selectionRange.start * 100}%`,
                            width: `${(selectionRange.end - selectionRange.start) * 100}%`
                        }"
                    />
                    <div
                        class="scratch-waveform__playhead"
                        :style="{
                            left: `${(playheadFraction ?? 0) * 100}%`,
                            display: playheadFraction === null ? 'none' : 'block'
                        }"
                    />
                </div>
            </div>
            <div class="scratch-sound-bottom">
                <button
                    type="button"
                    class="scratch-sound-play"
                    :disabled="currentBuffer === null"
                    :aria-label="playing ? '停止' : '播放'"
                    @click="playSelected"
                >
                    {{ playing ? '⏸' : '▶' }}
                </button>
                <span>音量</span>
                <input
                    v-model.number="volume"
                    type="range"
                    min="0"
                    max="100"
                    @input="onVolumeInput"
                />
            </div>
        </div>
    </section>
</template>

<style scoped>
.sound-editor-root {
    display: flex;
    flex: 1;
    min-height: 0;
    border-top: 1px solid var(--t-ui-black-transparent);
    background: var(--t-ui-primary);
}

.sound-list__name {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}

.sound-list__duration {
    color: var(--t-text-primary-transparent);
    font-size: 0.6875rem;
}

.sound-list__foot {
    margin-top: auto;
    padding: 0.5rem 0.25rem;
    color: var(--t-text-primary-transparent);
    font-size: 0.6875rem;
}

.scratch-sound-history {
    display: flex;
    gap: 2px;
    margin-left: auto;
}

.scratch-waveform__bars {
    position: relative;
}

.scratch-waveform__selection {
    position: absolute;
    top: -8px;
    bottom: -8px;
    background: rgba(76, 151, 255, 0.18);
    border-left: 1px solid rgba(76, 151, 255, 0.5);
    border-right: 1px solid rgba(76, 151, 255, 0.5);
    pointer-events: none;
}

.scratch-waveform__playhead {
    position: absolute;
    top: -8px;
    bottom: -8px;
    width: 2px;
    background: var(--t-red-primary);
    pointer-events: none;
}
</style>

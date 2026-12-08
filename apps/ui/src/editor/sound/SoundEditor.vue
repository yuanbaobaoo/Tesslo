<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, shallowRef, watch} from 'vue';

import {useI18n, type MessageKey} from '@/i18n';
import {getPreference, type MediaFailure} from '@/platform';
import AssetSelector from '../asset-panel/AssetSelector.vue';
import type {AssetSelectorAddItem, AssetSelectorEntry} from '../asset-panel/AssetSelector.vue';
import SpriteDeleteConfirm from '../SpriteDeleteConfirm.vue';
import type {AnchorRect} from '../fields/anchor.ts';
import type {AssetCache} from '../../stage/assets.ts';
import {loadLibraryAsset, loadMediaLibrary} from '../../stage/media-library.ts';
import type {Player} from '../../stage/player.ts';
import RecordSound from './RecordSound.vue';
import {SoundEffectKind, SoundWasm} from './audio-wasm.ts';
import {md5Hex} from './md5.ts';
import {MIC_PERMISSION_DENIED_KEY, nextRecordName} from './record-model.ts';
import {
    SoundEngine,
    buildWavePath,
    cloneBuffer,
    computeWaveLevels,
    formatSoundDetails,
    type SoundApplyPayload,
    type SoundBuffer,
    type SoundSelection
} from './sound-engine.ts';

/**
 * 官方最大 RMS（`sound-editor.jsx` `MAX_RMS`）；超过后「响一点」禁用。
 */
const MAX_RMS = 1.2;
/**
 * 波形 SVG 视口宽（官方 `sound-editor.jsx` 传给 Waveform 的 width）。
 */
const WAVE_SVG_WIDTH = 600;
/**
 * 波形 SVG 视口高（官方传给 Waveform 的 height）。
 */
const WAVE_SVG_HEIGHT = 160;
/**
 * 拖拽超过该像素距离才算选区，否则是点击设播放头。
 */
const DRAG_THRESHOLD_PX = 3;
/**
 * 导出文件名回退（宿主侧会再做一次净化）。
 */
const EXPORT_FALLBACK_NAME = 'tesslo';
/**
 * WAV 导出的 MIME 类型。
 */
const WAV_MIME_TYPE = 'audio/wav';
/**
 * 多选上传时等待上一条插入链被消费的上限（毫秒）：超时停止处理剩余文件。
 */
const UPLOAD_CHAIN_WAIT_MS = 5000;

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

/**
 * 一行效果按钮（官方 `effectList` 的顺序与 zh-cn 文案）。
 */
interface SoundEffectItem {
    /**
     * 效果编号（wasm ABI）。
     */
    kind: SoundEffectKind;
    /**
     * 按钮文案的 i18n 键（master gui.soundEditor.*）。
     */
    labelKey: MessageKey;
    /**
     * 官方图标文件名。
     */
    icon: string;
}

// 效果按钮清单（31 图顺序：快/慢/响/轻/静音/渐强/渐弱/反转/机械化）。
const SOUND_EFFECTS: ReadonlyArray<SoundEffectItem> = [
    {kind: SoundEffectKind.faster, labelKey: 'sound.effects.faster', icon: 'icon--faster.svg'},
    {kind: SoundEffectKind.slower, labelKey: 'sound.effects.slower', icon: 'icon--slower.svg'},
    {kind: SoundEffectKind.louder, labelKey: 'sound.effects.louder', icon: 'icon--louder.svg'},
    {kind: SoundEffectKind.softer, labelKey: 'sound.effects.softer', icon: 'icon--softer.svg'},
    {kind: SoundEffectKind.mute, labelKey: 'sound.effects.mute', icon: 'icon--mute.svg'},
    {kind: SoundEffectKind.fadeIn, labelKey: 'sound.effects.fadeIn', icon: 'icon--fade-in.svg'},
    {kind: SoundEffectKind.fadeOut, labelKey: 'sound.effects.fadeOut', icon: 'icon--fade-out.svg'},
    {kind: SoundEffectKind.reverse, labelKey: 'sound.effects.reverse', icon: 'icon--reverse.svg'},
    {kind: SoundEffectKind.robot, labelKey: 'sound.effects.robot', icon: 'icon--robot.svg'}
];

const {t} = useI18n();

// 添加声音菜单（master sound-tab：上传/随机/录制/选择一个声音）。
const ADD_MENU_ICONS = {
    upload: 'icon--file-upload.svg',
    surprise: 'icon--surprise.svg',
    record: 'icon--add-sound-record.svg',
    library: 'icon--search.svg'
} as const;

// 上次麦克风失败分类（null = 没有失败）：启动时读偏好记忆的「权限被拒」，
// 运行中由录制弹窗上报更新；用于「录制」入口的可用性与提示。
const recordFailure = ref<MediaFailure | null>(
    getPreference(MIC_PERMISSION_DENIED_KEY) === '' ? null : 'permission'
);

// 录制入口可用的判定：采集（getUserMedia）与录制（MediaRecorder）两个 API 都要在；
// 上次若因环境不支持失败，入口也置灰（重试无用）。
const canRecord = computed<boolean>(
    () =>
        navigator.mediaDevices?.getUserMedia !== undefined &&
        typeof MediaRecorder !== 'undefined' &&
        recordFailure.value !== 'unsupported'
);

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
    /**
     * 宿主保存下载产物；缺省时退回浏览器锚点下载（master downloadBlob）。
     */
    saveDownload?: (fileName: string, bytes: ArrayBuffer, mimeType: string) => Promise<void>;
}>();

const emit = defineEmits<{
    'select-sound': [index: number];
    'duplicate-sound': [index: number];
    'delete-sound': [index: number];
    'add-sound': [];
    /**
     * 名称就地编辑（PM-A12：实时改名，父级同步列表与积木下拉）。
     */
    'rename-sound': [index: number, name: string];
    /**
     * 声音卡拖拽排序（父级写回列表顺序）。
     */
    'reorder-sound': [from: number, to: number];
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
// 删除确认气泡状态（目标下标 + 删除钮矩形；null 表示关闭）
const deleteConfirm = ref<{index: number; origin: AnchorRect | null} | null>(null);
// 已解码的声音缓冲缓存（md5ext → 缓冲）
const bufferCache = new Map<string, SoundBuffer>();
// 组合插入待办：先让父级复制当前条目，再用 apply 覆盖其内容
// （新拷贝/上传/随机/录制共用；父级把新条目选中后 watch 触发覆盖；
// name 非空时（录制）会连同改名）
let pendingInsert: {
    at: number;
    overwrite: string;
    buffer: SoundBuffer;
    name: string | null;
} | null = null;
// 选区拖拽会话（比例坐标）
let drag: {startX: number; startFraction: number; moved: boolean} | null = null;

// 波形轮廓电平（官方 computeChunkedRMS 的块级 RMS；渲染成 SVG 填充路径）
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
// 状态提示（加载/编码失败等）；空串隐藏
const status = ref('');
// 列表时长（md5ext → 秒）
const durations = ref<Record<string, number>>({});
// 名称输入框草稿（PM-A12 就地编辑）
const nameDraft = ref('');
// 卡片右键/长按菜单（锚点与目标下标）
const cardMenu = ref<{index: number; x: number; y: number} | null>(null);
// 录制弹窗开关
const recordOpen = ref(false);

// 波形柱容器（指针换算与覆盖层定位的坐标系）
const barsBox = ref<HTMLElement | null>(null);
// 上传声音的隐藏文件输入
const fileInput = ref<HTMLInputElement | null>(null);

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
 * 列表条目的时长文案（master sound-tab：秒数三位小数「0.883」）。
 *
 * @param md5ext - 素材键。
 * @returns 三位小数秒；未解码完成回退 `0.000`。
 */
function durationOf(md5ext: string): string {
    const seconds = durations.value[md5ext];
    return seconds === undefined ? '0.000' : formatSoundDetails(seconds);
}

/**
 * 选区内的波形电平是否触顶（官方 tooLoud：响一点禁用态）。
 */
const tooLoud = computed(() => {
    if (currentBuffer.value === null) {
        return false;
    }
    const region = selectionRange.value ?? {start: 0, end: 1};
    const from = Math.floor(region.start * waveform.value.length);
    const to = Math.max(from + 1, Math.ceil(region.end * waveform.value.length));
    return waveform.value.slice(from, to).some(level => level >= MAX_RMS);
});

/**
 * 波形填充路径（官方 `waveform.jsx` 的贝塞尔闭合轮廓，纯函数在 sound-engine）。
 */
const wavePath = computed(() => buildWavePath(waveform.value, WAVE_SVG_WIDTH, WAVE_SVG_HEIGHT));

/**
 * 撤销/重做图标沿用画板；声音编辑器的其余图标取官方 svg。
 *
 * @param name - 图标文件名。
 * @returns 图标地址。
 */
function paintIconUrl(name: string): string {
    return new URL(`icons/paint/${name}`, document.baseURI).href;
}

/**
 * 声音编辑器官方图标地址。
 *
 * @param name - 图标文件名。
 * @returns 图标地址。
 */
function soundIconUrl(name: string): string {
    return new URL(`icons/sound/${name}`, document.baseURI).href;
}

/**
 * 卡列条目投影：名称/素材键/喇叭图标/时长第二行（共享 AssetSelector）。
 */
const selectorEntries = computed<AssetSelectorEntry[]>(() =>
    props.sounds.map(sound => ({
        name: sound.name,
        md5ext: sound.md5ext,
        thumbUrl: soundIconUrl('icon--sound.svg'),
        details: durationOf(sound.md5ext)
    }))
);

/**
 * 「录制」菜单项的禁用原因提示：环境不支持时给不可用文案，上次权限被拒时提示先去系统设置开启。
 */
const recordItemTitle = computed<string | undefined>(() => {
    if (!canRecord.value) {
        return t('sound.status.recordUnavailable');
    }
    if (recordFailure.value === 'permission') {
        return t('sound.status.recordPermissionDenied');
    }
    return undefined;
});

/**
 * 新建菜单项（master sound-tab：上传/随机/录制/选择一个声音）。
 */
const selectorAddItems = computed<AssetSelectorAddItem[]>(() => [
    {mode: 'upload', label: t('sound.addMenu.upload'), icon: soundIconUrl(ADD_MENU_ICONS.upload)},
    {mode: 'random', label: t('sound.addMenu.random'), icon: soundIconUrl(ADD_MENU_ICONS.surprise)},
    {
        mode: 'record',
        label: t('sound.addMenu.record'),
        icon: soundIconUrl(ADD_MENU_ICONS.record),
        disabled: !canRecord.value,
        title: recordItemTitle.value
    },
    {mode: 'library', label: t('sound.addMenu.library'), icon: soundIconUrl(ADD_MENU_ICONS.library)}
]);

/**
 * 拖拽排序落定（共享卡列 → 编辑器列表重排事件）。
 *
 * @param from - 来源下标。
 * @param to - 目标下标。
 */
function handleSelectorReorder(from: number, to: number): void {
    emit('reorder-sound', from, to);
}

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
 * @param context - 目标音频上下文。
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
 * 解码任意音频字节（WAV 走 Rust，其余走 WebAudio）。
 *
 * @param bytes - 音频文件字节。
 * @returns 交错采样缓冲；解码失败为 null。
 */
const decodeSoundBytes = async (bytes: ArrayBuffer): Promise<SoundBuffer | null> => {
    const head = new Uint8Array(bytes.slice(0, 12));
    const isWav =
        head.length >= 12 &&
        String.fromCharCode(...head.subarray(0, 4)) === 'RIFF' &&
        String.fromCharCode(...head.subarray(8, 12)) === 'WAVE';
    if (isWav) {
        const decoded = props.getPlayer()?.decodeWav(new Uint8Array(bytes)) ?? null;
        if (decoded !== null && decoded.frames > 0) {
            return {
                sampleRate: decoded.sampleRate,
                channels: decoded.channels,
                samples: decoded.samples
            };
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
    return {sampleRate: audio.sampleRate, channels, samples};
};

/**
 * 解码一个声音素材（按 md5ext 缓存）。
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
    const buffer = await decodeSoundBytes(bytes);
    if (buffer === null) {
        return null;
    }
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
    waveform.value = computeWaveLevels(buffer);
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
        wasmInstance = SoundWasm.load(new URL('wasm/tesslo_core.wasm', document.baseURI).href);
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
        status.value = t('sound.status.audioUnavailable');
        return;
    }
    const previous = currentBuffer.value;
    if (record && previous !== null) {
        engine.recordEdit(previous);
    }
    const wav = wasm.encodeWav(next);
    if (wav === null) {
        status.value = t('sound.status.encodeFailed');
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
        status.value = t('sound.status.audioUnavailable');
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
 * 新拷贝：把选区（无选区整段）复制成新声音，插在当前声音之后并选中。
 *
 * Master 的「新拷贝」因 setState 时序生成 0.00 空声音（D-A06/X02，不复刻）； 这里的正确语义：父级先按现有链路复制整条（新条目继承素材键并被选中），
 * 等新条目成为当前声音后，再用 apply 覆盖为选区内容并写盘提交，可撤销。
 */
const copySoundToNew = (): void => {
    const buffer = currentBuffer.value;
    if (buffer === null || pendingInsert !== null) {
        return;
    }
    engine.copy(buffer);
    const clip = engine.clipboard;
    if (clip === null || clip.samples.length === 0) {
        return;
    }
    pendingInsert = {
        at: props.currentIndex + 1,
        overwrite: bufferMd5ext,
        buffer: cloneBuffer(clip),
        name: null
    };
    emit('duplicate-sound', props.currentIndex);
};

/**
 * 把一份缓冲作为新声音加入（上传/随机/录制共用）。
 *
 * 复用「新拷贝」的组合插入：复制当前条目 → 选中新条目 → 覆盖其内容。 列表为空时没有可复制的条目，退回打开声音库并提示。
 *
 * @param buffer - 新声音的采样缓冲。
 * @param name - 新声音名（录制传「录制N」，其余继承复制条目的名称）。
 */
function addBufferAsNewSound(buffer: SoundBuffer, name: string | null = null): void {
    if (pendingInsert !== null) {
        return;
    }
    if (currentBuffer.value === null || props.sounds.length === 0) {
        status.value = t('sound.status.addSoundFirst');
        emit('add-sound');
        return;
    }
    pendingInsert = {at: props.currentIndex + 1, overwrite: bufferMd5ext, buffer, name};
    emit('duplicate-sound', props.currentIndex);
}

/**
 * 等待上一条「复制 → 覆盖」组合插入链被消费（一次只能挂一条 pending）。
 *
 * @param timeoutMs - 等待上限（毫秒）。
 * @returns 链已空闲时为 true；超时返回 false（调用方停止处理剩余文件）。
 */
async function waitForPendingInsert(timeoutMs: number): Promise<boolean> {
    const startedAt = Date.now();
    while (pendingInsert !== null) {
        if (Date.now() - startedAt > timeoutMs) {
            return false;
        }
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    return true;
}

/**
 * 上传声音（支持一次多选）：逐个文件解码后按现有「复制 → 覆盖」链路串行加入。
 *
 * 插入链一次只支持一条 pending，后续文件等上一条被消费后再入队；等待超时 停止处理剩余文件并提示（不静默丢文件）。
 *
 * @param event - 文件输入 change 事件。
 */
const onUploadFile = async (event: Event): Promise<void> => {
    const input = event.target as HTMLInputElement;
    const files = [...(input.files ?? [])];
    // 清掉选中值，保证同一文件可重复选择。
    input.value = '';
    for (const file of files) {
        if (!(await waitForPendingInsert(UPLOAD_CHAIN_WAIT_MS))) {
            status.value = t('sound.status.uploadBusy');
            return;
        }
        try {
            const buffer = await decodeSoundBytes(await file.arrayBuffer());
            if (buffer === null) {
                status.value = t('sound.status.decodeFailed');
                return;
            }
            addBufferAsNewSound(buffer);
        } catch {
            status.value = t('sound.status.decodeFailed');
            return;
        }
    }
};

/**
 * 随机：从素材库声音清单随机取一个加入。
 */
const addRandomSound = async (): Promise<void> => {
    try {
        const library = await loadMediaLibrary();
        const pick = library.sounds[Math.floor(Math.random() * library.sounds.length)];
        if (pick === undefined) {
            status.value = t('sound.status.libraryEmpty');
            return;
        }
        const buffer = await decodeSoundBytes(await loadLibraryAsset(pick.md5ext));
        if (buffer === null) {
            status.value = t('sound.status.decodeFailed');
            return;
        }
        addBufferAsNewSound(buffer);
    } catch {
        status.value = t('sound.status.readLibraryFailed');
    }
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

/**
 * 名称就地编辑：输入即改名（PM-A12；父级同步列表与积木下拉）。
 */
const onNameInput = (): void => {
    if (currentSound.value === undefined) {
        return;
    }
    emit('rename-sound', props.currentIndex, nameDraft.value);
};

/**
 * 导出声音：素材字节交宿主保存（缺省时浏览器锚点下载）。
 *
 * @param index - 要导出的声音下标。
 */
const exportSound = async (index: number): Promise<void> => {
    const sound = props.sounds[index];
    if (sound === undefined || sound.md5ext === '') {
        return;
    }
    // 文件名只做基础净化；非法字符的兜底在宿主命令里。
    const stem = sound.name.replace(/[\\/:*?"<>|]/g, '_').trim() || EXPORT_FALLBACK_NAME;
    try {
        const bytes = await props.assets.get(sound.md5ext);
        if (props.saveDownload !== undefined) {
            await props.saveDownload(`${stem}.wav`, bytes, WAV_MIME_TYPE);
            return;
        }
        const blob = new Blob([bytes], {type: WAV_MIME_TYPE});
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `${stem}.wav`;
        anchor.click();
        URL.revokeObjectURL(url);
    } catch {
        status.value = t('sound.status.exportFailed');
    }
};

/**
 * 打开卡片菜单（右键/长按/更多钮共用）。
 *
 * @param index - 目标声音下标。
 * @param x - 菜单锚点 X。
 * @param y - 菜单锚点 Y。
 */
const openCardMenu = (index: number, x: number, y: number): void => {
    emit('select-sound', index);
    cardMenu.value = {index, x, y};
};

/**
 * 卡片右键菜单。
 *
 * @param index - 目标声音下标。
 * @param event - 右键事件。
 */
const onCardContextMenu = (index: number, event: MouseEvent): void => {
    openCardMenu(index, event.clientX, event.clientY);
};

/**
 * 卡片菜单：复制声音（整条复制为新声音并选中）。
 */
const onMenuDuplicate = (): void => {
    const index = cardMenu.value?.index;
    cardMenu.value = null;
    if (index !== undefined) {
        emit('duplicate-sound', index);
    }
};

/**
 * 卡片菜单：导出当前菜单对应的声音。
 */
const onMenuExport = (): void => {
    const index = cardMenu.value?.index;
    cardMenu.value = null;
    if (index !== undefined) {
        void exportSound(index);
    }
};

/**
 * 卡片菜单：删除声音（先走品牌确认弹层，PM-A05/V12）。
 */
function onMenuDelete(): void {
    const index = cardMenu.value?.index;
    cardMenu.value = null;
    if (index !== undefined) {
        requestDelete(index);
    }
}

/**
 * 计算声音删除气泡的锚点：优先删除钮矩形（AssetSelector 透传）， 菜单路径回退查本页卡列的卡片矩形，都没有时落视口中央。
 *
 * @param index - 目标下标。
 * @param origin - 删除钮视口矩形。
 * @returns 气泡锚点（视口坐标）。
 */
function soundDeleteAnchor(index: number, origin?: AnchorRect | null): {x: number; y: number} {
    const rect =
        origin ??
        document
            .querySelector(`.sound-editor-root .asset-selector__card[data-index="${index}"]`)
            ?.getBoundingClientRect();
    if (rect == null) {
        return {x: window.innerWidth / 2, y: window.innerHeight / 2};
    }
    return {x: rect.left + rect.width / 2, y: rect.top + rect.height / 2};
}

/**
 * 请求删除：走品牌确认气泡（仅一条时不可删的规则保留）。
 *
 * @param index - 目标下标。
 * @param origin - 删除钮视口矩形（菜单路径缺省）。
 */
function requestDelete(index: number, origin?: AnchorRect): void {
    if (props.sounds.length <= 1) {
        return;
    }
    deleteConfirm.value = {index, origin: origin ?? null};
}

/**
 * 确认气泡状态对应的锚点（关闭时给 0 点，模板不渲染）。
 */
const deleteAnchor = computed(() =>
    deleteConfirm.value === null
        ? {x: 0, y: 0}
        : soundDeleteAnchor(deleteConfirm.value.index, deleteConfirm.value.origin)
);

/**
 * 确认气泡的条目名（读屏说明用）。
 */
const deleteConfirmName = computed(() => {
    const index = deleteConfirm.value?.index;
    const sound = index === undefined ? undefined : props.sounds[index];
    return sound?.name ?? t('sound.name.label');
});

/**
 * 提交删除（气泡「垃圾桶」确认后）。
 */
function confirmDelete(): void {
    const index = deleteConfirm.value?.index;
    deleteConfirm.value = null;
    if (index === undefined || props.sounds.length <= 1) {
        return;
    }
    emit('delete-sound', index);
}

/**
 * 添加菜单动作分发（共享卡列 emit add → 各既有入口）。
 *
 * @param action - 菜单动作标识。
 */
const handleSelectorAdd = (action: string): void => {
    if (action === 'upload') {
        fileInput.value?.click();
        return;
    }
    if (action === 'random') {
        void addRandomSound();
        return;
    }
    if (action === 'record') {
        if (!canRecord.value) {
            status.value = t('sound.status.recordUnavailable');
            return;
        }
        recordOpen.value = true;
        return;
    }
    emit('add-sound');
};

/**
 * 录制弹窗上报麦克风失败：记住失败分类，「录制」入口据此置灰或给出提示。
 *
 * @param reason - 失败分类。
 */
function onRecordFailed(reason: MediaFailure): void {
    recordFailure.value = reason;
}

/**
 * 录制弹窗麦克风已就绪：清掉上次记的失败态。
 */
function onRecordReady(): void {
    recordFailure.value = null;
}

/**
 * 录制弹窗保存：按现有链路把录到的缓冲加入，命名「录制N」（PM-A10）。
 *
 * @param buffer - 录制的采样缓冲。
 */
function onRecordedSave(buffer: SoundBuffer): void {
    recordOpen.value = false;
    addBufferAsNewSound(
        buffer,
        nextRecordName(
            props.sounds.map(sound => sound.name),
            t('sound.record.namePrefix')
        )
    );
}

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
        if (cardMenu.value !== null) {
            cardMenu.value = null;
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
            status.value = t('sound.status.decodeFailed');
            waveform.value = [];
            return;
        }
        status.value = '';
        adoptBuffer(buffer, sound.md5ext);
    } catch {
        if (token === loadToken) {
            status.value = t('sound.status.loadFailed');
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
    () => currentSound.value?.name,
    name => {
        // 名称草稿跟随当前条目（就地编辑的显示源）。
        nameDraft.value = name ?? '';
    },
    {immediate: true}
);

watch(
    () => props.currentIndex,
    () => {
        const pending = pendingInsert;
        if (pending === null) {
            return;
        }
        if (props.currentIndex !== pending.at) {
            // 组合链路被打断（用户切走了）：放弃覆盖。
            pendingInsert = null;
            return;
        }
        pendingInsert = null;
        // 录制的新条目需要「录制N」名称：父级复制时继承了源名称，这里先改名。
        if (pending.name !== null) {
            emit('rename-sound', props.currentIndex, pending.name);
        }
        // 新条目与源声音共用素材键，此时缓冲仍是源内容；把它覆盖为
        // 目标内容并走 apply 写盘（记撤销，可撤回到复制时的整条内容）。
        engine.clearSelection();
        engine.playhead = null;
        void submitBuffer(pending.buffer, true);
    }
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
                    // 解码失败保持 0.000 占位。
                }
            }
        })();
    },
    {immediate: true}
);
</script>

<template>
    <section class="sound-editor-root">
        <AssetSelector
            kind="sound"
            :entries="selectorEntries"
            :selected-index="currentIndex"
            :add-button-icon="soundIconUrl('icon--sound.svg')"
            :add-button-title="t('assetPanel.add.sound')"
            :add-items="selectorAddItems"
            :empty-text="t('assetPanel.empty.sound')"
            @select="emit('select-sound', $event)"
            @delete="requestDelete"
            @context="openCardMenu"
            @reorder="handleSelectorReorder"
            @add="handleSelectorAdd"
        />
        <input
            ref="fileInput"
            class="sound-file-input"
            type="file"
            multiple
            accept="audio/*"
            @change="onUploadFile"
        />
        <div class="scratch-sound-editor">
            <!-- 头部行：名称组（虚线分隔）| 工具组（虚线分隔）| 删除（master sound-editor 第一行） -->
            <div class="sound-row">
                <div class="sound-input-group">
                    <label class="sound-label" for="sound-name-input">{{
                        t('sound.name.label')
                    }}</label>
                    <input
                        id="sound-name-input"
                        v-model="nameDraft"
                        class="sound-name-input"
                        type="text"
                        :placeholder="currentSound === undefined ? '' : t('sound.name.placeholder')"
                        @input="onNameInput"
                    />
                    <div class="sound-button-group">
                        <button
                            type="button"
                            class="sound-history-button"
                            :title="t('sound.actions.undo')"
                            :aria-label="t('sound.actions.undo')"
                            :disabled="!undoAvailable"
                            @click="undoSound"
                        >
                            <img
                                class="sound-history-button__icon"
                                :src="paintIconUrl('undo.svg')"
                                alt=""
                            />
                        </button>
                        <button
                            type="button"
                            class="sound-history-button"
                            :title="t('sound.actions.redo')"
                            :aria-label="t('sound.actions.redo')"
                            :disabled="!redoAvailable"
                            @click="redoSound"
                        >
                            <img
                                class="sound-history-button__icon"
                                :src="paintIconUrl('redo.svg')"
                                alt=""
                            />
                        </button>
                    </div>
                </div>
                <div class="sound-input-group">
                    <button
                        type="button"
                        class="sound-tool"
                        :title="t('sound.actions.copy')"
                        :disabled="currentBuffer === null"
                        @click="copySelection"
                    >
                        <img
                            class="sound-tool__icon"
                            :src="soundIconUrl('icon--copy.svg')"
                            alt=""
                        />
                        <span>{{ t('sound.actions.copy') }}</span>
                    </button>
                    <button
                        type="button"
                        class="sound-tool"
                        :title="t('sound.actions.paste')"
                        :disabled="currentBuffer === null || !hasClipboard"
                        @click="pasteClipboard"
                    >
                        <img
                            class="sound-tool__icon"
                            :src="soundIconUrl('icon--paste.svg')"
                            alt=""
                        />
                        <span>{{ t('sound.actions.paste') }}</span>
                    </button>
                    <button
                        type="button"
                        class="sound-tool"
                        :title="t('sound.actions.copyToNew')"
                        :disabled="currentBuffer === null"
                        @click="copySoundToNew"
                    >
                        <img
                            class="sound-tool__icon"
                            :src="soundIconUrl('icon--copy-to-new.svg')"
                            alt=""
                        />
                        <span>{{ t('sound.actions.copyToNew') }}</span>
                    </button>
                </div>
                <button
                    type="button"
                    class="sound-tool"
                    :title="t('sound.actions.delete')"
                    :disabled="currentBuffer === null || selectionRange === null"
                    @click="deleteSelection"
                >
                    <img class="sound-tool__icon" :src="soundIconUrl('icon--delete.svg')" alt="" />
                    <span>{{ t('sound.actions.delete') }}</span>
                </button>
                <!-- 状态提示仅在出错时出现（master 头部右侧无时间文本） -->
                <span v-if="status !== ''" class="sound-status">{{ status }}</span>
            </div>
            <!-- 波形行：高度由 SVG 宽高比（600:160）决定，对齐 master waveform-container -->
            <div class="sound-row">
                <div
                    class="scratch-waveform"
                    :aria-label="t('sound.waveform')"
                    @pointerdown="onWavePointerDown"
                    @pointermove="onWavePointerMove"
                    @pointerup="onWavePointerUp"
                    @pointercancel="onWavePointerUp"
                >
                    <div ref="barsBox" class="scratch-waveform__bars">
                        <!-- 官方 Waveform：贝塞尔闭合轮廓填满上下半周；none 让轮廓随容器铺满 -->
                        <svg
                            class="scratch-waveform__path"
                            viewBox="0 0 600 160"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                        >
                            <!-- 官方 g 变换：Y 翻转让上下半周对称于中线 -->
                            <g transform="scale(1, -1) translate(0, -80)">
                                <path :d="wavePath" />
                            </g>
                        </svg>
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
            </div>
            <!-- 底部行：播放圆钮组（虚线分隔）| 效果行（master sound-editor 第三行） -->
            <div class="sound-row">
                <div class="sound-input-group sound-input-group--play">
                    <button
                        type="button"
                        class="scratch-sound-play"
                        :disabled="currentBuffer === null"
                        :title="playing ? t('sound.actions.stop') : t('sound.actions.play')"
                        :aria-label="playing ? t('sound.actions.stop') : t('sound.actions.play')"
                        @click="playSelected"
                    >
                        <img
                            class="scratch-sound-play__icon"
                            :src="soundIconUrl(playing ? 'icon--stop.svg' : 'icon--play.svg')"
                            alt=""
                        />
                    </button>
                </div>
                <button
                    v-for="effect in SOUND_EFFECTS"
                    :key="effect.kind"
                    type="button"
                    class="sound-effect"
                    :disabled="
                        currentBuffer === null ||
                        (effect.kind === SoundEffectKind.louder && tooLoud)
                    "
                    @click="runEffect(effect.kind)"
                >
                    <img class="sound-effect__icon" :src="soundIconUrl(effect.icon)" alt="" />
                    <span>{{ t(effect.labelKey) }}</span>
                </button>
            </div>
        </div>
        <div
            v-if="cardMenu !== null"
            class="scratch-context-backdrop"
            @pointerdown="cardMenu = null"
        />
        <div
            v-if="cardMenu !== null"
            class="scratch-context-menu menu"
            :style="{left: `${cardMenu.x}px`, top: `${cardMenu.y}px`}"
            @click.stop
        >
            <button type="button" class="menu__item" @click="onMenuDuplicate">
                {{ t('editor.contextMenu.duplicate') }}
            </button>
            <button type="button" class="menu__item" @click="onMenuExport">
                {{ t('editor.contextMenu.export') }}
            </button>
            <button type="button" class="menu__item menu__item--danger" @click="onMenuDelete">
                {{ t('editor.contextMenu.delete') }}
            </button>
        </div>
        <!-- 声音删除确认气泡（master delete-confirmation-prompt，锚声音卡删除钮） -->
        <SpriteDeleteConfirm
            v-if="deleteConfirm !== null"
            :x="deleteAnchor.x"
            :y="deleteAnchor.y"
            :name="deleteConfirmName"
            :title="t('sound.deleteTitle')"
            :message="t('editor.deletePrompt.sound')"
            @confirm="confirmDelete"
            @cancel="deleteConfirm = null"
        />
        <RecordSound
            v-if="recordOpen"
            @close="recordOpen = false"
            @save="onRecordedSave"
            @failed="onRecordFailed"
            @ready="onRecordReady"
        />
    </section>
</template>

<style lang="scss" scoped>
.sound-editor-root {
    display: flex;
    flex: 1;
    min-height: 0;
    border-top: 1px solid var(--t-ui-black-transparent);
    background: var(--t-ui-white);
}

.sound-file-input {
    display: none;
}

/* 行骨架：master sound-editor.css 的 .row；行距 calc(2 * $space) = 1rem。
   窄窗口放不下时整组换行（不裁切）：工具钮是定宽 60px 的列，宁可换行也不压扁。 */
.sound-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    min-width: 0;
}

.sound-row + .sound-row {
    margin-top: 1rem;
}

/* 输入组：master .input-group 的 dashed 右边界 + 组间 1rem（可收缩，内部输入兜底）。 */
.sound-input-group {
    display: flex;
    align-items: center;
    padding-right: 1rem;
    border-right: 1px dashed var(--t-ui-black-transparent);
}

.sound-input-group + .sound-input-group {
    margin-left: 1rem;
}

/* 播放圆钮所在组：高度随 3rem 圆钮撑开，虚线随组高。 */
.sound-input-group--play {
    align-self: stretch;
    align-items: center;
}

/* 「声音」标签：master forms/label 的 0.625rem 加粗。 */
.sound-label {
    margin-right: 0.5rem;
    color: var(--t-text-primary);
    font-size: 0.625rem;
    font-weight: 700;
    user-select: none;
}

/* 名称输入：master forms/input 的 2rem 高胶囊、0.625rem 加粗、聚焦蓝环；
   窄窗口按 8.5rem 基准收缩（下限 5rem），工具钮保持 master 定值不缩。 */
.sound-name-input {
    flex: 0 1 8.5rem;
    min-width: 5rem;
    height: 2rem;
    padding: 0 0.75rem;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: 2rem;
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font-family: inherit;
    font-size: 0.625rem;
    font-weight: 700;
    cursor: text;
}

.sound-name-input:focus {
    border-color: var(--t-motion-primary);
    box-shadow: 0 0 0 0.25rem var(--t-motion-transparent);
    outline: none;
}

/* 撤销/重做：master .button-group 拼接（2rem 高、0.35rem 内边距、方角相接）。 */
.sound-button-group {
    display: flex;
    margin-left: 1rem;
}

.sound-history-button {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 2rem;
    padding: 0.35rem;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: 0;
    background: var(--t-ui-white);
    cursor: pointer;
}

.sound-history-button:first-child {
    border-radius: 0.25rem 0 0 0.25rem;
}

.sound-history-button:last-child {
    border-left: none;
    border-radius: 0 0.25rem 0.25rem 0;
}

.sound-history-button:disabled {
    cursor: default;
}

.sound-history-button__icon {
    width: 1.25rem;
    height: 1.25rem;
    object-fit: contain;
}

/* master .button:disabled > img：图标灰度到 0.25。 */
.sound-history-button:disabled .sound-history-button__icon {
    opacity: 0.25;
}

/* 工具钮（复制/粘贴/新拷贝/删除）：master .tool-button——
   60px 列宽、0.625rem 小字、图标 4rem×1.5rem 且上提 -0.375rem、标题间距 0.5rem。 */
.sound-tool {
    display: flex;
    flex-direction: column;
    align-items: center;
    flex: 0 0 60px;
    padding: 0.25rem 0;
    border: 0;
    background: transparent;
    color: var(--t-text-primary);
    font: inherit;
    font-size: 0.625rem;
    user-select: none;
    cursor: pointer;
}

.sound-tool__icon {
    width: 4rem;
    height: 1.5rem;
    margin-bottom: -0.375rem;
    object-fit: contain;
}

.sound-tool > span {
    margin-top: 0.5rem;
    text-align: center;
    white-space: nowrap;
}

/* master IconButton .disabled：整钮 0.5。 */
.sound-tool:disabled {
    opacity: 0.5;
    cursor: default;
}

/* 出错状态提示（仅出错时出现，master 无时间文本故不放时长）。 */
.sound-status {
    margin-left: auto;
    color: var(--t-red-primary);
    font-size: 0.625rem;
}

/* 底行播放圆钮：master .round-button——3rem 圆、4px 白晕描边、0.75rem 内边距；
   底色按真机为品牌紫（master 源值 $motion-primary 在 Tesslo 重制为紫）。 */
.scratch-sound-play {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 3rem;
    height: 3rem;
    padding: 0.75rem;
    border: 4px solid var(--t-ui-white-dim);
    border-radius: 50%;
    background: var(--t-looks-secondary);
    cursor: pointer;
}

.scratch-sound-play:disabled {
    opacity: 0.5;
    cursor: default;
}

.scratch-sound-play__icon {
    width: 100%;
    height: 100%;
    object-fit: contain;
}

/* 效果钮：master .effect-button——60px 列宽、0.625rem 小字、
   图标 1.25rem 上提 -0.375rem。 */
.sound-effect {
    display: flex;
    flex-direction: column;
    align-items: center;
    flex: 0 0 60px;
    padding: 0.25rem 0;
    border: 0;
    background: transparent;
    color: var(--t-text-primary);
    font: inherit;
    font-size: 0.625rem;
    user-select: none;
    cursor: pointer;
}

.sound-effect__icon {
    width: 1.25rem;
    height: 1.25rem;
    margin-bottom: -0.375rem;
    object-fit: contain;
}

.sound-effect > span {
    margin-top: 0.5rem;
    text-align: center;
    white-space: nowrap;
}

.sound-effect:disabled {
    opacity: 0.5;
    cursor: default;
}

.scratch-waveform__bars {
    position: relative;
    width: 100%;
}

/* 高度随 SVG 宽高比（600:160）自动收缩：960px 面板宽 ≈ 256px 高（对齐真机）。 */
.scratch-waveform__path {
    display: block;
    width: 100%;
    height: auto;
}

.scratch-waveform__path path {
    fill: var(--t-waveform-fill);
    stroke: var(--t-waveform-stroke);
    stroke-linejoin: round;
    /* 官方 strokeWidth 1（600×160 视口坐标；none 拉伸下与官方缩放表现一致） */
    stroke-width: 1;
}

.scratch-waveform__selection {
    position: absolute;
    top: -8px;
    bottom: -8px;
    background: var(--t-waveform-selection-bg);
    border-left: 1px solid var(--t-waveform-selection-border);
    border-right: 1px solid var(--t-waveform-selection-border);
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

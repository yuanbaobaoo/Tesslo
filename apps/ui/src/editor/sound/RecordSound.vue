<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';
import {
    audioFaultOf,
    classifyMediaError,
    ensurePermission,
    getPreference,
    readAudioContextState,
    removePreference,
    resumeAudioContext,
    setPreference,
    type AudioFault,
    type MediaFailure
} from '@/platform';
import {
    RECORD_FAILURE_PHASES,
    RecordPhase,
    RecordPhaseEvent,
    createMicPermissionGuard,
    nextRecordPhase
} from './record-model.ts';
import {
    buildWavePath,
    computeWaveLevels,
    formatDuration,
    rmsLevelFromSquares,
    type SoundBuffer
} from './sound-engine.ts';
import {
    MIN_TRIM_LENGTH,
    TRIM_KEY_STEP_MULTIPLIER,
    TRIM_KEY_STEP_SECONDS,
    clampTrimEnd,
    clampTrimStart,
    detectTrimRange,
    formatTrimValue,
    trimBuffer
} from './trim-model.ts';

/**
 * 官方最大 RMS（「太响」阈值），电平柱归一用。
 */
const MAX_LEVEL = 1.2;
/**
 * 录制步波形 SVG 视口宽（官方 recording-step 传给 Waveform 的 width）。
 */
const RECORD_WAVE_WIDTH = 440;
/**
 * 录制步波形 SVG 视口高（官方传给 Waveform 的 height）。
 */
const RECORD_WAVE_HEIGHT = 150;
/**
 * 方向键键名（手柄键盘微移）。
 */
const KEY_ARROW_LEFT = 'ArrowLeft';
/**
 * 方向键键名（手柄键盘微移）。
 */
const KEY_ARROW_RIGHT = 'ArrowRight';
/**
 * 首尾键名（跳到 0 / 1）。
 */
const KEY_HOME = 'Home';
/**
 * 首尾键名（跳到 0 / 1）。
 */
const KEY_END = 'End';
/**
 * 自动播放策略下上下文被挂起后，重新尝试 resume 的最小间隔（毫秒）。
 */
const RESUME_RETRY_INTERVAL_MS = 500;

/**
 * 手柄侧别。
 */
type TrimSide = 'start' | 'end';

const {t} = useI18n();

// 麦克风权限记忆守卫（记住「权限被拒」，下次打开不再自动申请系统授权框）
const micGuard = createMicPermissionGuard({
    get: getPreference,
    set: setPreference,
    remove: removePreference
});

// 麦克风流与音频链路（非响应式资源）
let stream: MediaStream | null = null;
// 音频上下文（电平监听、解码与试听共用）
let context: AudioContext | null = null;
// 电平分析节点
let analyser: AnalyserNode | null = null;
// 电平刷新帧号
let frame = 0;
// 试听播放源
let source: AudioBufferSourceNode | null = null;
// 录制器
let recorder: MediaRecorder | null = null;
// 录制分片
let chunks: Blob[] = [];
// 录制起步时刻（performance.now 毫秒），计时钟面用
let recordingStartedAt = 0;
// 手柄拖拽会话（容器宽、起点与按下时的初始比例）
let trimDrag: {side: TrimSide; startX: number; initial: number; width: number} | null = null;
// 播放头刷新帧号
let playFrame = 0;
// 选区播放的起点比例
let playFrom = 0;
// 选区播放的起点时刻（AudioContext 秒）
let playStartedAt = 0;
// 选区播放时长（秒）
let playSpan = 0;
// 录制中逐帧累积的电平（官方 handleLevelUpdate：每帧 concat 一次；ref 让波形路径随帧刷新）
const liveLevels = ref<number[]>([]);
// 音频上下文故障（suspended / closed）：非 null 时给提示与「重试音频」入口
const audioFault = ref<AudioFault | null>(null);
// 是否正在尝试恢复音频上下文（并发保护）
let resumeInFlight = false;
// 上一次尝试恢复音频上下文的时刻（毫秒），用于限流
let lastResumeAttempt = 0;

// 弹窗相位（requesting → ready/denied/unsupported/error；ready ⇄ recording → review）
const phase = ref<RecordPhase>(RecordPhase.requesting);
// 失败分类（决定弹窗内的可操作提示；null 表示当前没有失败）
const failure = ref<MediaFailure | null>(null);
// 当前麦克风电平（官方 computeRMS 输出，可大于 1，电平柱封顶显示）
const level = ref(0);
// 录制中的计时文案（m:ss）
const clockLabel = ref('0:00');
// 录制完成的缓冲（非空表示进入试听步的渲染源）
const result = ref<SoundBuffer | null>(null);
// 试听播放中
const playing = ref(false);
// 裁剪左柄比例（0..1，官方 trimStart）
const trimStart = ref(0);
// 裁剪右柄比例（0..1，官方 trimEnd）
const trimEnd = ref(1);
// 播放头比例（0..1；null 表示未播放）
const playheadFraction = ref<number | null>(null);

// 波形容器（手柄拖拽的像素换算坐标系）
const waveBox = ref<HTMLElement | null>(null);

/**
 * 录制步/试听步共用的波形路径：录制中来自逐帧累积电平，试听来自分块 RMS。
 */
const wavePath = computed<string>(() => {
    if (phase.value === RecordPhase.review) {
        const buffer = result.value;
        if (buffer === null) {
            return '';
        }
        return buildWavePath(computeWaveLevels(buffer), RECORD_WAVE_WIDTH, RECORD_WAVE_HEIGHT);
    }
    if (phase.value === RecordPhase.recording && liveLevels.value.length > 0) {
        return buildWavePath(liveLevels.value, RECORD_WAVE_WIDTH, RECORD_WAVE_HEIGHT);
    }
    return '';
});

/**
 * 提示文案：申请中说明在等授权，就绪时提示点击下方按钮开始，失败态按分类给出可操作指引（去系统设置 / 关闭占用 / 重试）。
 */
const hint = computed(() => {
    if (phase.value === RecordPhase.requesting) {
        return t('sound.record.permission', {arrow: '↖️'});
    }
    if (phase.value === RecordPhase.ready) {
        return t('sound.record.begin');
    }
    switch (failure.value) {
        case 'permission':
            return t('sound.record.permissionDenied');
        case 'unsupported':
            return t('sound.record.unsupported');
        case 'no-device':
            return t('sound.record.noDevice');
        case 'occupied':
            return t('sound.record.occupied');
        case 'insecure':
            return t('sound.record.insecure');
        default:
            return t('sound.record.hostError');
    }
});

/**
 * 当前是否处于失败态（失败态给「重试」入口，不显示录制按钮）。
 */
const isFailure = computed(() => RECORD_FAILURE_PHASES.includes(phase.value));

/**
 * 音频上下文故障提示：上下文没跑起来时电平读数不可信，必须说清楚并给重试入口。
 */
const audioFaultHint = computed(() =>
    audioFault.value === 'closed' ? t('sound.record.audioClosed') : t('sound.record.audioSuspended')
);

/**
 * 电平柱高度百分比（封顶在 MAX_LEVEL，官方 Meter 以 fraction 填充）。
 */
const meterPercent = computed(() => Math.min(1, level.value / MAX_LEVEL) * 100);

/**
 * 录制总时长（秒）。
 */
const totalSeconds = computed(() => {
    const buffer = result.value;
    if (buffer === null || buffer.sampleRate <= 0) {
        return 0;
    }
    return buffer.samples.length / Math.max(1, buffer.channels) / buffer.sampleRate;
});

/**
 * 选区（起止时间，秒）。
 */
const trimStartSeconds = computed(() => trimStart.value * totalSeconds.value);
// 选区终点时刻（秒）
const trimEndSeconds = computed(() => trimEnd.value * totalSeconds.value);

/**
 * 选区时长（秒）。
 */
const selectionSeconds = computed(() => Math.max(0, trimEndSeconds.value - trimStartSeconds.value));

/**
 * 左柄时间标签（`0.0s` 形式，数字经 i18n 模板拼接）。
 */
const startLabel = computed(() =>
    t('sound.trim.time', {value: formatTrimValue(trimStartSeconds.value)})
);

/**
 * 右柄时间标签（`0.0s` 形式，数字经 i18n 模板拼接）。
 */
const endLabel = computed(() =>
    t('sound.trim.time', {value: formatTrimValue(trimEndSeconds.value)})
);

/**
 * 播放钮的无障碍名称：试听步只播选区，文案说明范围。
 */
const playbackLabel = computed(() =>
    playing.value ? t('sound.actions.stop') : t('sound.trim.playSelection')
);

const emit = defineEmits<{
    close: [];
    save: [buffer: SoundBuffer];
    /**
     * 麦克风失败（上报分类，父级据此调整「录制」入口的可用性与提示）。
     */
    failed: [reason: MediaFailure];
    /**
     * 麦克风已就绪（父级清掉上次记的失败态）。
     */
    ready: [];
}>();

onBeforeUnmount(() => {
    cancelAnimationFrame(frame);
    cancelAnimationFrame(playFrame);
    stopPlaying();
    if (recorder !== null && recorder.state === 'recording') {
        recorder.stop();
    }
    recorder = null;
    for (const track of stream?.getTracks() ?? []) {
        track.stop();
    }
    stream = null;
    analyser = null;
    void context?.close().catch(() => {
        // 已关闭的上下文再次 close 会抛错；忽略即可。
    });
    context = null;
});

onMounted(() => {
    void setupMic();
});

/**
 * 申请麦克风并开始监听电平。
 *
 * 顺序固定为「先拿系统权限 → 再开流」：鸿蒙 ArkWeb 在未授权时会直接拒绝 `getUserMedia`，且拒绝后 Chromium 权限态被钉死（只能卸载重装清除），
 * 所以未拿到授权时绝不碰 `getUserMedia`。
 */
async function setupMic(): Promise<void> {
    // 上次被拒过：本次打开不再自动申请，等用户显式点「重试」。
    if (!micGuard.shouldRequestOnOpen()) {
        enterFailure('permission', RecordPhaseEvent.denied);
        return;
    }
    const media = typeof navigator === 'undefined' ? undefined : navigator.mediaDevices;
    if (media?.getUserMedia === undefined || typeof MediaRecorder === 'undefined') {
        // 环境根本没有采集 / 录制 API：不是权限问题，重试无用。
        enterFailure('unsupported', RecordPhaseEvent.unsupported);
        return;
    }
    try {
        const outcome = await ensurePermission('microphone');
        if (!outcome.granted) {
            micGuard.rememberDenied();
            enterFailure('permission', RecordPhaseEvent.denied);
            return;
        }
        stream = await media.getUserMedia({audio: true});
        context = new AudioContext();
        const analyserNode = context.createAnalyser();
        analyserNode.fftSize = 2048;
        context.createMediaStreamSource(stream).connect(analyserNode);
        analyser = analyserNode;
        // 自动播放策略下 resume 可能失败：失败必须显式判定状态并给重试入口，
        // 否则 analyser 永远读到全零（波形是直线、响度恒 0），看起来像「麦克风没声音」。
        await ensureAudioRunning();
    } catch (cause) {
        // 半途失败时释放已开出的流，避免设备被占住。
        releaseMic();
        const reason = classifyMediaError(cause);
        if (reason === 'permission') {
            micGuard.rememberDenied();
            enterFailure(reason, RecordPhaseEvent.denied);
            return;
        }
        if (reason === 'unsupported') {
            enterFailure(reason, RecordPhaseEvent.unsupported);
            return;
        }
        enterFailure(reason, RecordPhaseEvent.failed);
        return;
    }
    transition(RecordPhaseEvent.granted);
    emit('ready');
    void tickLevels();
}

/**
 * 释放麦克风流（重试前与失败路径都要走，避免设备被占住）。
 */
function releaseMic(): void {
    for (const track of stream?.getTracks() ?? []) {
        track.stop();
    }
    stream = null;
    analyser = null;
}

/**
 * 尝试把音频上下文恢复到 running，并同步故障态。
 *
 * 失败不抛：按上下文状态给出结论（`closed` 与仍非 running 都算没恢复成功）， 由界面给提示与「重试音频」入口，绝不让波形/响度停在恒 0 而无出口。
 *
 * @returns 是否已处于 running。
 */
async function ensureAudioRunning(): Promise<boolean> {
    const audioContext = context;
    if (audioContext === null || resumeInFlight) {
        return false;
    }
    resumeInFlight = true;
    try {
        const running = await resumeAudioContext(audioContext);
        audioFault.value = running ? null : audioFaultOf(audioContext);
        return running;
    } finally {
        resumeInFlight = false;
    }
}

/**
 * 限流版恢复：上下文被挂起时按固定间隔自动重试一次（不必等用户点按钮）。
 */
function tryResumeThrottled(): void {
    const now = performance.now();
    if (now - lastResumeAttempt < RESUME_RETRY_INTERVAL_MS) {
        return;
    }
    lastResumeAttempt = now;
    void ensureAudioRunning();
}

/**
 * 「重试音频」：上下文被挂起就再 resume 一次；已关闭则用现有流重建一个上下文。
 *
 * 关闭后的上下文再 `resume()` 会抛 `InvalidStateError`，只能重建——否则电平 读数会永久停在 0。
 */
async function retryAudio(): Promise<void> {
    const audioContext = context;
    if (audioContext === null) {
        return;
    }
    if (readAudioContextState(audioContext) === 'closed') {
        if (stream === null) {
            return;
        }
        const fresh = new AudioContext();
        context = fresh;
        const node = fresh.createAnalyser();
        node.fftSize = 2048;
        fresh.createMediaStreamSource(stream).connect(node);
        analyser = node;
    }
    lastResumeAttempt = 0;
    await ensureAudioRunning();
}

/**
 * 失败态的「重试」：清掉拒绝记忆并只再走一遍申请流程（不循环、不连弹系统框）。
 */
async function retryPermission(): Promise<void> {
    micGuard.forget();
    failure.value = null;
    releaseMic();
    transition(RecordPhaseEvent.retry);
    await setupMic();
}

/**
 * 进入失败相位并上报分类（父级据此调整「录制」入口的可用性与提示）。
 *
 * @param reason - 失败分类。
 * @param event - 相位事件。
 */
function enterFailure(reason: MediaFailure, event: RecordPhaseEvent): void {
    failure.value = reason;
    if (transition(event) !== null) {
        emit('failed', reason);
    }
}

/**
 * 相位迁移（非法迁移保持原相位，见 record-model）。
 *
 * @param event - 相位事件。
 * @returns 迁移后的相位；非法迁移时为 null（相位不变）。
 */
function transition(event: RecordPhaseEvent): RecordPhase | null {
    const next = nextRecordPhase(phase.value, event);
    if (next !== null) {
        phase.value = next;
    }
    return next;
}

/**
 * 逐帧读取麦克风电平：录制中累积波形电平并刷新计时（官方 update 循环）。
 */
function tickLevels(): void {
    const analyserNode = analyser;
    if (analyserNode === null) {
        return;
    }
    const audioContext = context;
    const suspended = audioContext !== null && readAudioContextState(audioContext) === 'suspended';
    if (suspended) {
        // 上下文被挂起：analyser 只会读到全零。先尽力自动恢复，恢复不了就走提示 + 重试入口。
        tryResumeThrottled();
    }
    const data = new Float32Array(analyserNode.fftSize);
    analyserNode.getFloatTimeDomainData(data);
    let sum = 0;
    for (const sample of data) {
        sum += sample * sample;
    }
    // 官方 computeRMS：sqrt(均方根 / 0.55)。与试听波形（computeWaveLevels）同一个函数，
    // 否则低电平段会因二次开方拉开量级差（同一段录音录制中像直线、试听里却有波形）。
    const rms = rmsLevelFromSquares(sum, data.length);
    level.value = rms;
    if (phase.value === RecordPhase.recording && !suspended) {
        // 挂起期的读数全是零，攒进波形只会画出一条假直线，不入波形。
        liveLevels.value = [...liveLevels.value, rms];
        // 官方无最长录制上限，计时钟面随录制走动。
        clockLabel.value = formatDuration((performance.now() - recordingStartedAt) / 1000);
    }
    frame = requestAnimationFrame(tickLevels);
}

/**
 * 圆形录制按钮：开始录制 / 再按停止（停止后解码进试听步）。
 */
function toggleRecording(): void {
    if (phase.value === RecordPhase.recording) {
        stopRecording();
        return;
    }
    if (phase.value === RecordPhase.ready) {
        startRecording();
    }
}

/**
 * 开始录制（MediaRecorder；电平历史与计时清零）。
 */
function startRecording(): void {
    if (stream === null || recorder !== null) {
        return;
    }
    stopPlaying();
    transition(RecordPhaseEvent.start);
    chunks = [];
    liveLevels.value = [];
    clockLabel.value = '0:00';
    recordingStartedAt = performance.now();
    const mediaRecorder = new MediaRecorder(stream);
    mediaRecorder.addEventListener('dataavailable', event => {
        if (event.data.size > 0) {
            chunks.push(event.data);
        }
    });
    mediaRecorder.addEventListener('stop', () => {
        void finishRecording();
    });
    mediaRecorder.start();
    recorder = mediaRecorder;
}

/**
 * 停止录制并解码为采样缓冲。
 */
function stopRecording(): void {
    if (recorder === null || phase.value !== RecordPhase.recording) {
        return;
    }
    recorder.stop();
}

/**
 * 解码录制的 blob 并降混为单声道（官方 AudioRecorder 只收单声道）；完成后进试听步。
 */
async function finishRecording(): Promise<void> {
    recorder = null;
    const audioContext = context;
    if (audioContext === null || chunks.length === 0) {
        // 解码失败回到就绪步，保留监听以便重试。
        transition(RecordPhaseEvent.abort);
        return;
    }
    const blob = new Blob(chunks, {type: chunks[0]?.type ?? 'audio/webm'});
    chunks = [];
    try {
        const audio = await audioContext.decodeAudioData(await blob.arrayBuffer());
        // 官方录制是单声道：多声道降混平均到 1 声道。
        const channelCount = Math.max(1, audio.numberOfChannels);
        const samples = new Float32Array(audio.length);
        for (let index = 0; index < audio.length; index += 1) {
            let total = 0;
            for (let channel = 0; channel < channelCount; channel += 1) {
                total += audio.getChannelData(channel)[index] ?? 0;
            }
            samples[index] = total / channelCount;
        }
        result.value = {sampleRate: audio.sampleRate, channels: 1, samples};
        // 官方 audio-recorder.stop()：按 RMS 阈值预置选区，自动裁掉首尾静音；
        // 用户仍可拖动手柄覆盖。
        const detected = detectTrimRange(samples, audio.sampleRate);
        trimStart.value = detected.start;
        trimEnd.value = detected.end;
        playheadFraction.value = null;
        level.value = 0;
        transition(RecordPhaseEvent.stop);
    } catch {
        // 解码失败回到就绪步，保留监听以便重试。
        transition(RecordPhaseEvent.abort);
    }
}

/**
 * 试听步播放按钮：播放只播选区，播放中再按停止。
 */
function togglePlayback(): void {
    if (playing.value) {
        stopPlaying();
        return;
    }
    playSelection();
}

/**
 * 只播放选区（官方 AudioBufferPlayer：`start(0, offset, duration)`）。
 */
function playSelection(): void {
    const buffer = result.value;
    const audioContext = context;
    if (buffer === null || audioContext === null || selectionSeconds.value <= 0) {
        return;
    }
    stopPlaying();
    const channels = Math.max(1, buffer.channels);
    const frames = Math.floor(buffer.samples.length / channels);
    if (frames <= 0) {
        return;
    }
    const audio = audioContext.createBuffer(channels, frames, buffer.sampleRate);
    for (let channel = 0; channel < channels; channel += 1) {
        const data = new Float32Array(frames);
        for (let index = 0; index < frames; index += 1) {
            data[index] = buffer.samples[index * channels + channel] ?? 0;
        }
        audio.copyToChannel(data, channel);
    }
    const bufferSource = audioContext.createBufferSource();
    bufferSource.buffer = audio;
    bufferSource.addEventListener('ended', () => {
        stopPlaying();
    });
    bufferSource.connect(audioContext.destination);
    // 官方换算：offset 为选区起点秒数，duration 为选区时长。
    playFrom = trimStart.value;
    playSpan = Math.max(0.001, selectionSeconds.value);
    playStartedAt = audioContext.currentTime;
    bufferSource.start(0, trimStartSeconds.value, playSpan);
    source = bufferSource;
    playing.value = true;
    playheadFraction.value = trimStart.value;
    playFrame = requestAnimationFrame(tickPlayhead);
}

/**
 * 播放头动画：按播放进度在选区内推进 0..1 比例（官方 update 循环）。
 */
function tickPlayhead(): void {
    const audioContext = context;
    if (audioContext === null || !playing.value) {
        return;
    }
    const elapsed = audioContext.currentTime - playStartedAt;
    const progress = Math.min(1, Math.max(0, elapsed / Math.max(0.001, playSpan)));
    playheadFraction.value = playFrom + progress * (trimEnd.value - playFrom);
    if (progress >= 1) {
        return;
    }
    playFrame = requestAnimationFrame(tickPlayhead);
}

/**
 * 停止试听（手动停止或播放自然结束）。
 */
function stopPlaying(): void {
    cancelAnimationFrame(playFrame);
    if (source !== null) {
        try {
            source.stop();
        } catch {
            // 已结束的源再次 stop 会抛错；忽略即可。
        }
        source = null;
    }
    playing.value = false;
    playheadFraction.value = null;
}

/**
 * 手柄按下：记录容器宽与初始比例，开始拖拽（官方 DragRecognizer.start）。
 *
 * @param event - 指针事件。
 * @param side - 左柄或右柄。
 */
function onTrimPointerDown(event: PointerEvent, side: TrimSide): void {
    const box = waveBox.value;
    const handle = event.currentTarget as HTMLElement;
    if (box === null) {
        return;
    }
    // 手柄按裁剪层（wave 内边距内）定位，位移换算必须用同一宽度。
    const width = (handle.parentElement ?? box).getBoundingClientRect().width;
    if (width <= 0) {
        return;
    }
    stopPlaying();
    trimDrag = {
        side,
        startX: event.clientX,
        initial: side === 'start' ? trimStart.value : trimEnd.value,
        width
    };
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
}

/**
 * 手柄拖动：像素位移换算成总长比例并夹取（官方 `dx / containerSize`）。
 *
 * @param event - 指针事件。
 */
function onTrimPointerMove(event: PointerEvent): void {
    if (trimDrag === null) {
        return;
    }
    const delta = (event.clientX - trimDrag.startX) / trimDrag.width;
    if (trimDrag.side === 'start') {
        trimStart.value = clampTrimStart(trimDrag.initial + delta, trimEnd.value);
    } else {
        trimEnd.value = clampTrimEnd(trimDrag.initial + delta, trimStart.value);
    }
}

/**
 * 手柄抬起：结束拖拽会话。
 *
 * @param event - 指针事件。
 */
function onTrimPointerUp(event: PointerEvent): void {
    if (trimDrag === null) {
        return;
    }
    trimDrag = null;
    const target = event.currentTarget as HTMLElement;
    if (target.hasPointerCapture(event.pointerId)) {
        target.releasePointerCapture(event.pointerId);
    }
}

/**
 * 手柄键盘微移：方向键按绝对秒数换算成比例，Shift 放大 10 倍，Home/End 跳到两端。
 *
 * @param side - 左柄或右柄。
 * @param event - 键盘事件。
 */
function onTrimKeydown(side: TrimSide, event: KeyboardEvent): void {
    const total = totalSeconds.value;
    if (total <= 0) {
        return;
    }
    const step = (TRIM_KEY_STEP_SECONDS * (event.shiftKey ? TRIM_KEY_STEP_MULTIPLIER : 1)) / total;
    let handled = true;
    if (event.key === KEY_ARROW_LEFT) {
        setTrim(side, (side === 'start' ? trimStart.value : trimEnd.value) - step);
    } else if (event.key === KEY_ARROW_RIGHT) {
        setTrim(side, (side === 'start' ? trimStart.value : trimEnd.value) + step);
    } else if (event.key === KEY_HOME) {
        setTrim(side, side === 'start' ? 0 : trimStart.value + MIN_TRIM_LENGTH);
    } else if (event.key === KEY_END) {
        setTrim(side, side === 'start' ? trimEnd.value - MIN_TRIM_LENGTH : 1);
    } else {
        handled = false;
    }
    if (handled) {
        event.preventDefault();
        stopPlaying();
    }
}

/**
 * 设置某一侧手柄比例（经夹取，保证最小间隔）。
 *
 * @param side - 左柄或右柄。
 * @param value - 期望比例。
 */
function setTrim(side: TrimSide, value: number): void {
    if (side === 'start') {
        trimStart.value = clampTrimStart(value, trimEnd.value);
        return;
    }
    trimEnd.value = clampTrimEnd(value, trimStart.value);
}

/**
 * 重置选区为整段（新录制/重录时）。
 */
function resetTrim(): void {
    trimStart.value = 0;
    trimEnd.value = 1;
    playheadFraction.value = null;
}

/**
 * 回到录制步重新录（官方「重新录制」）。
 */
function backToRecord(): void {
    stopPlaying();
    result.value = null;
    liveLevels.value = [];
    level.value = 0;
    resetTrim();
    transition(RecordPhaseEvent.rerecord);
}

/**
 * 保存录制结果：按选区切采样后交给父级走现有加声音链路（命名「录制N」）。
 */
function saveRecording(): void {
    const buffer = result.value;
    if (buffer === null) {
        return;
    }
    stopPlaying();
    emit('save', trimBuffer(buffer, trimStart.value, trimEnd.value));
}

/**
 * 官方图标地址。
 *
 * @param name - 图标文件名。
 * @returns 图标地址。
 */
function recordIconUrl(name: string): string {
    return new URL(`icons/sound/${name}`, document.baseURI).href;
}
</script>

<template>
    <div class="dialog-overlay" @pointerdown.self="emit('close')">
        <div class="dialog record-dialog" :data-record-phase="phase">
            <header class="dialog__header">
                <h2 class="dialog__title">{{ t('sound.record.title') }}</h2>
                <button
                    class="dialog__close"
                    type="button"
                    :aria-label="t('common.close')"
                    @click="emit('close')"
                >
                    ×
                </button>
            </header>
            <div class="dialog__body record-body">
                <!-- 可视化区：左电平柱 + 右波形/提示（master record-modal 两栏布局） -->
                <div class="record-visual">
                    <div class="record-meter">
                        <div class="record-meter__fill" :style="{height: `${meterPercent}%`}" />
                    </div>
                    <div ref="waveBox" class="record-wave">
                        <svg
                            v-if="wavePath !== ''"
                            class="record-wave__path"
                            viewBox="0 0 440 150"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                        >
                            <g transform="scale(1, -1) translate(0, -75)">
                                <path :d="wavePath" />
                            </g>
                        </svg>
                        <span
                            v-else
                            class="record-wave__hint"
                            :class="{'record-wave__hint--failure': isFailure}"
                            >{{ hint }}</span
                        >
                        <!-- 试听步裁剪层：选区外压暗、选区框与左右拖拽手柄（master audio-trimmer） -->
                        <div
                            v-if="phase === RecordPhase.review"
                            class="record-trim"
                            :data-record-duration="totalSeconds"
                        >
                            <div
                                class="record-trim__shade"
                                :style="{width: `${trimStart * 100}%`}"
                            />
                            <div
                                class="record-trim__shade"
                                :style="{
                                    left: `${trimEnd * 100}%`,
                                    width: `${(1 - trimEnd) * 100}%`
                                }"
                            />
                            <div
                                class="record-trim__selection"
                                :style="{
                                    left: `${trimStart * 100}%`,
                                    width: `${(trimEnd - trimStart) * 100}%`
                                }"
                            />
                            <div
                                v-if="playheadFraction !== null"
                                class="record-trim__playhead"
                                :style="{left: `${playheadFraction * 100}%`}"
                            />
                            <div
                                class="record-trim__handle record-trim__handle--start"
                                role="slider"
                                tabindex="0"
                                aria-orientation="horizontal"
                                :aria-label="t('sound.trim.startHandle')"
                                aria-valuemin="0"
                                :aria-valuemax="totalSeconds"
                                :aria-valuenow="Number(trimStartSeconds.toFixed(3))"
                                :aria-valuetext="startLabel"
                                :style="{left: `${trimStart * 100}%`}"
                                @pointerdown="onTrimPointerDown($event, 'start')"
                                @pointermove="onTrimPointerMove"
                                @pointerup="onTrimPointerUp"
                                @pointercancel="onTrimPointerUp"
                                @keydown="onTrimKeydown('start', $event)"
                            >
                                <span class="record-trim__grip" aria-hidden="true" />
                            </div>
                            <div
                                class="record-trim__handle record-trim__handle--end"
                                role="slider"
                                tabindex="0"
                                aria-orientation="horizontal"
                                :aria-label="t('sound.trim.endHandle')"
                                aria-valuemin="0"
                                :aria-valuemax="totalSeconds"
                                :aria-valuenow="Number(trimEndSeconds.toFixed(3))"
                                :aria-valuetext="endLabel"
                                :style="{left: `${trimEnd * 100}%`}"
                                @pointerdown="onTrimPointerDown($event, 'end')"
                                @pointermove="onTrimPointerMove"
                                @pointerup="onTrimPointerUp"
                                @pointercancel="onTrimPointerUp"
                                @keydown="onTrimKeydown('end', $event)"
                            >
                                <span class="record-trim__grip" aria-hidden="true" />
                            </div>
                        </div>
                    </div>
                </div>
                <!-- 音频上下文故障：上下文没跑起来时电平不可信，给提示 + 重试入口 -->
                <div
                    v-if="audioFault !== null"
                    class="record-audio-fault"
                    data-testid="record-audio-fault"
                >
                    <span class="record-audio-fault__text">{{ audioFaultHint }}</span>
                    <button
                        type="button"
                        class="btn btn--secondary record-audio-fault__retry"
                        data-testid="record-retry-audio"
                        @click="retryAudio"
                    >
                        {{ t('sound.record.retryAudio') }}
                    </button>
                </div>
                <!-- 时间标签：选区起止（0.0s 形式，i18n 模板） -->
                <div v-if="phase === RecordPhase.review" class="record-trim-times">
                    <span class="record-trim-times__value">{{ startLabel }}</span>
                    <span class="record-trim-times__value">{{ endLabel }}</span>
                </div>
                <!-- 主按钮区：录制圆形红钮（录制中变停止）/ 试听播放紫钮 + 计时 -->
                <div class="record-main">
                    <!-- 失败态：给「重试」入口（只再申请一次，不循环、不连弹系统框） -->
                    <button
                        v-if="isFailure"
                        type="button"
                        class="btn btn--primary record-retry"
                        data-testid="record-retry"
                        @click="retryPermission"
                    >
                        {{ t('sound.record.retry') }}
                    </button>
                    <button
                        v-else-if="phase !== RecordPhase.review"
                        type="button"
                        class="record-main__button"
                        :disabled="phase !== RecordPhase.ready && phase !== RecordPhase.recording"
                        :title="
                            phase === RecordPhase.requesting
                                ? t('sound.record.unavailable')
                                : undefined
                        "
                        @click="toggleRecording"
                    >
                        <span v-if="phase === RecordPhase.recording" class="record-main__stop">
                            <img :src="recordIconUrl('record-icon--stop-recording.svg')" alt="" />
                        </span>
                        <span v-else class="record-main__record" />
                        <span class="record-main__label record-main__label--record">
                            {{
                                phase === RecordPhase.recording
                                    ? t('sound.record.stop')
                                    : t('sound.record.record')
                            }}
                        </span>
                    </button>
                    <button
                        v-else
                        type="button"
                        class="record-main__button"
                        :aria-label="playbackLabel"
                        :title="playbackLabel"
                        @click="togglePlayback"
                    >
                        <img
                            class="record-main__icon"
                            :src="
                                recordIconUrl(
                                    playing
                                        ? 'record-icon--stop-playback.svg'
                                        : 'record-icon--play.svg'
                                )
                            "
                            alt=""
                        />
                        <span class="record-main__label record-main__label--play">
                            {{ playing ? t('sound.actions.stop') : t('sound.actions.play') }}
                        </span>
                    </button>
                    <span v-if="phase === 'recording'" class="record-clock">{{ clockLabel }}</span>
                </div>
                <!-- 底部操作区：重新录制（带返回图标）| 保存（master playback-step） -->
                <div v-if="phase === 'review'" class="record-footer">
                    <button type="button" class="btn btn--secondary" @click="backToRecord">
                        <img
                            class="record-footer__icon"
                            :src="recordIconUrl('record-icon--back.svg')"
                            alt=""
                        />
                        {{ t('sound.record.reRecord') }}
                    </button>
                    <button type="button" class="btn btn--primary" @click="saveRecording">
                        {{ t('sound.record.save') }}
                    </button>
                </div>
            </div>
        </div>
    </div>
</template>

<style lang="scss" scoped>
/* 弹窗宽度对齐 master record-modal（600px）。 */
.record-dialog {
    width: min(37.5rem, 92vw);
}

/* 正文内边距对齐 master record-modal .body（1.5rem 2.25rem）。 */
.record-body {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-lg);
    padding: 1.5rem 2.25rem;
}

/* 可视化区：20px 电平柱 + 弹性波形带（master .visualization-container）。 */
.record-visual {
    display: flex;
    justify-content: space-around;
    gap: 5px;
}

/* 电平柱容器：master .meter-container（20px 宽、180px 高、3px 内边距）。 */
.record-meter {
    display: flex;
    align-items: flex-end;
    width: 20px;
    height: 180px;
    padding: 3px;
    overflow: hidden;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: 5px;
    background: var(--t-ui-primary);
    transform: translateZ(0);
}

.record-meter__fill {
    width: 100%;
    min-height: 2px;
    border-radius: 2px;
    background: var(--t-looks-secondary);
    transition: height 120ms ease-out;
}

/* 波形容器：master .waveform-container（弹性宽、180px 高、3px 内边距）。 */
.record-wave {
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-around;
    flex: 1;
    height: 180px;
    padding: 3px;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: 5px;
    background: var(--t-ui-primary);
    transform: translateZ(0);
}

/* 官方 Waveform 填充轮廓（浅紫填充 + 深紫描边，与编辑器一致）。 */
.record-wave__path {
    display: block;
    width: 100%;
    height: 100%;
}

.record-wave__path path {
    fill: var(--t-waveform-fill);
    stroke: var(--t-waveform-stroke);
    stroke-linejoin: round;
    stroke-width: 1;
}

/* 提示文案：master .help-text（居中灰字）。 */
.record-wave__hint {
    color: var(--t-text-primary-transparent);
    font-size: 0.95rem;
    font-weight: 500;
}

/* 失败态提示：可操作指引较长，需要在波形区内换行居中。 */
.record-wave__hint--failure {
    max-width: 90%;
    line-height: 1.5;
    text-align: center;
}

/* 裁剪层：盖在波形上（内边距内对齐），只让手柄接管指针。
   手柄向两侧各外扩 15px，边缘手柄需可点，因此不裁剪溢出。 */
.record-trim {
    position: absolute;
    inset: 3px;
    pointer-events: none;
}

/* 选区外压暗（master .trim-background-mask）。 */
.record-trim__shade {
    position: absolute;
    top: 0;
    bottom: 0;
    background: var(--t-ui-black-transparent-10);
}

/* 选区高亮框（master .selection-background）。 */
.record-trim__selection {
    position: absolute;
    top: 0;
    bottom: 0;
    border: 1px solid var(--t-waveform-selection-border);
    background: var(--t-waveform-selection-bg);
}

/* 选区播放头（master Playhead 竖线）。 */
.record-trim__playhead {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 2px;
    margin-left: -1px;
    background: var(--t-looks-secondary);
    pointer-events: none;
}

/* 手柄：3px 竖线落在选区边界上，::before 提供 30px 可抓取热区（master .trim-line + .trim-handle）。 */
.record-trim__handle {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 3px;
    background: var(--t-looks-secondary);
    transform: translateX(-50%);
    outline: none;
    pointer-events: auto;
    cursor: ew-resize;
    touch-action: none;
}

/* 热区：向两侧各扩 14px，命中宽度约 30px，边缘手柄也能抓住。 */
.record-trim__handle::before {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: -14px;
    width: 30px;
}

/* 抓手：居中圆点，提示可拖拽。 */
.record-trim__grip {
    position: absolute;
    top: 50%;
    left: 50%;
    width: 12px;
    height: 12px;
    border: 2px solid var(--t-looks-secondary);
    border-radius: 50%;
    background: var(--t-ui-white);
    transform: translate(-50%, -50%);
}

/* 键盘聚焦态：紫环（3px 线本身太细，用 outline 加外扩环）。 */
.record-trim__handle:focus-visible {
    outline: 2px solid var(--t-looks-secondary);
    outline-offset: 6px;
}

/* 时间标签行：左右对齐选区起止。 */
.record-trim-times {
    display: flex;
    justify-content: space-between;
    margin-top: calc(-1 * var(--t-space-lg));
    padding: 0 3px;
}

.record-trim-times__value {
    color: var(--t-text-primary-transparent);
    font-size: 0.95rem;
    font-variant-numeric: tabular-nums;
    font-weight: 500;
}

/* 主按钮区：master .main-button-row（居中）+ 计时挂在按钮右侧。 */
.record-main {
    position: relative;
    display: flex;
    justify-content: center;
}

.record-main__button {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--t-space-sm);
    padding: 0.5rem 0.75rem;
    border: 0;
    border-radius: 0.25rem;
    background: transparent;
    font: inherit;
    cursor: pointer;
}

.record-main__button:disabled {
    opacity: 0.25;
    cursor: default;
}

/* 录制钮：红色圆形（master record-button，52px）。 */
.record-main__record {
    width: 3.25rem;
    height: 3.25rem;
    border-radius: 50%;
    background: var(--t-red-primary);
}

.record-main__stop,
.record-main__icon {
    width: 3.25rem;
    height: 3.25rem;
}

.record-main__stop img {
    width: 100%;
    height: 100%;
    object-fit: contain;
}

.record-main__label--record {
    color: var(--t-red-primary);
    font-size: 0.95rem;
    font-weight: 500;
}

.record-main__label--play {
    color: var(--t-looks-secondary);
    font-size: 0.95rem;
    font-weight: 500;
}

/* 失败态的「重试」按钮：与主按钮同列居中。 */
.record-retry {
    margin-top: var(--t-space-sm);
}

/* 音频上下文故障条：提示 + 「重试音频」入口，避免电平读数停在恒 0 而无出口。 */
.record-audio-fault {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--t-space-sm);
    padding: 0.5rem 0.75rem;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: 5px;
    background: var(--t-ui-black-transparent-10);
}

.record-audio-fault__text {
    color: var(--t-text-primary);
    font-size: 0.9rem;
    font-weight: 500;
    line-height: 1.4;
}

.record-audio-fault__retry {
    flex: none;
    white-space: nowrap;
}

/* 录制计时：挂在主按钮右侧（master 弹窗本体的计时位）。 */
.record-clock {
    position: absolute;
    right: 0;
    color: var(--t-red-primary);
    font-size: 0.95rem;
    font-weight: 700;
}

/* 底部操作区：master .button-row（重录靠左、保存靠右）。 */
.record-footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
}

.record-footer__icon {
    width: 1rem;
    height: 1rem;
    margin-right: var(--t-space-sm);
}
</style>

<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from 'vue';

import type {EmbeddedProjectData} from '@/engine';
import {AssetCache} from '@/stage/assets.ts';
import {Player, type PlayerState} from '@/stage/player.ts';

import QuestionBar from '../components/QuestionBar.vue';
import {mergeListSnapshots, type ListCache} from '../editor/monitors/monitor-model.ts';
import StageMonitors from '../editor/monitors/StageMonitors.vue';
import {
    buildStageListItems,
    buildStageMonitorItems,
    type MonitorSource
} from '../editor/monitors/monitor-view.ts';

import {decodeDataUri} from './data-uri.ts';
import {PLAYER_LOCALE, PLAYER_MESSAGES} from './messages.ts';
import fullscreenIcon from '../assets/icons/fullscreen.svg?inline';
import greenFlagIcon from '../assets/icons/green-flag.svg?inline';
import stopIcon from '../assets/icons/stop.svg?inline';
import unfullscreenIcon from '../assets/icons/unfullscreen.svg?inline';

// 舞台内在宽（监视器坐标系满幅，缩放比例按帧宽 / 此值计算）
const STAGE_UNIT_WIDTH = 480;
// 列表监视器折叠集合：播放器无折叠入口，恒为空
const NO_MINIMIZED = new Set<string>();

// 导出播放器界面：整页舞台 + 绿旗/停止/全屏 + 监视器层/问答条；
// 数据非法时显示双语错误页（master 播放器的空白舞台是登记在案的缺陷，不复刻）。
const props = defineProps<{
    /**
     * 内嵌项目数据；null 表示缺失或非法（渲染错误页）。
     */
    data: EmbeddedProjectData | null;
}>();

// 当前语言文案（与 master player.tsx 一样固定 zh-cn）
const messages = PLAYER_MESSAGES[PLAYER_LOCALE];
// 舞台画布
const canvas = ref<HTMLCanvasElement | null>(null);
// 舞台框（监视器缩放比例按它的宽度换算）
const frame = ref<HTMLDivElement | null>(null);
// 装载/运行错误
const failure = ref('');
// 是否整页全屏舞台（master 播放器初始即全屏）
const fullscreen = ref(true);
// 是否已点绿旗在跑
const running = ref(false);
// 播放器运行快照（监视器实时值与问答文案的来源）；null 表示尚未装载
const stageState = ref<PlayerState | null>(null);
// 列表快照缓存（帧 v12：全量重建 + 增量合并，与编辑器同一模型）
const listCache = ref<ListCache>(new Map());
// 监视器缩放比例（帧宽 / 480；监视器随舞台整体缩放）
const monitorScale = ref(1);
let player: Player | null = null;

// 工程 JSON 数据源（结构不合法时退到空工程，只渲染空监视器层）
const projectSource = computed<MonitorSource>(() => {
    const raw = props.data?.project;
    if (raw === null || typeof raw !== 'object') {
        return {targets: []};
    }
    const source = raw as MonitorSource;
    return Array.isArray(source.targets) ? source : {targets: []};
});

/**
 * 监视器显示名：由 wasm 按播放器固定语言出文案；引擎未就绪时回退 opcode。
 *
 * @param opcode - 监视器 opcode。
 * @param params - 监视器字段。
 * @returns 显示名。
 */
function monitorLabelOf(
    opcode: string,
    params: Readonly<Record<string, unknown>> | undefined
): string {
    const session = player?.getCoreSession() ?? null;
    if (session === null) {
        return opcode;
    }
    const strings: Record<string, string> = {};
    for (const [key, value] of Object.entries(params ?? {})) {
        strings[key] = String(value);
    }
    try {
        return session.monitorLabel(opcode, strings, PLAYER_LOCALE);
    } catch {
        return opcode;
    }
}

// 变量/opcode 监视器视图（与编辑器共用 buildStageMonitorItems 数值口径）
const monitorItems = computed(() =>
    stageState.value === null
        ? []
        : buildStageMonitorItems(projectSource.value, stageState.value, monitorLabelOf)
);
// 列表监视器视图（与编辑器共用 buildStageListItems 投影）
const listItems = computed(() =>
    stageState.value === null
        ? []
        : buildStageListItems(projectSource.value.monitors, listCache.value, NO_MINIMIZED)
);
// 当前等待回答的问题；空串表示没有
const ask = computed(() => stageState.value?.ask ?? '');

// 播放器帧回填时合并列表快照（与编辑器同一 watch 语义）
watch(stageState, snapshot => {
    if (snapshot === null) {
        return;
    }
    listCache.value = mergeListSnapshots(listCache.value, snapshot.lists, snapshot.listsFull);
});

/**
 * 按舞台框宽度重算监视器缩放比例（挂载 / resize / 全屏切换后调用）。
 */
function refreshMonitorScale(): void {
    const element = frame.value;
    if (element === null) {
        return;
    }
    const width = element.clientWidth;
    if (width > 0) {
        monitorScale.value = width / STAGE_UNIT_WIDTH;
    }
}

/**
 * 窗口尺寸变化：重算监视器缩放比例。
 */
function onWindowResize(): void {
    refreshMonitorScale();
}

onMounted(async () => {
    const element = canvas.value;
    // 数据非法时只渲染错误页，不建播放器
    if (props.data === null || element === null) {
        return;
    }
    window.addEventListener('resize', onWindowResize);
    try {
        player = new Player(element, next => {
            running.value = next.running;
            stageState.value = next;
        });
        // 素材全部来自数据块的 dataURI（零网络）
        const assets = new AssetCache(async name => {
            const uri = props.data?.assets[name];
            if (uri === undefined) {
                throw new Error(`导出包缺少素材：${name}`);
            }
            const bytes = decodeDataUri(uri);
            if (bytes === null) {
                throw new Error(`导出素材格式非法：${name}`);
            }
            return bytes;
        });
        await player.load(JSON.stringify(props.data.project), assets);
        // 与 master 一致：装载完成后不自动开始，等用户点绿旗
        refreshMonitorScale();
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
});

onBeforeUnmount(() => {
    window.removeEventListener('resize', onWindowResize);
    player?.dispose();
    player = null;
});

/**
 * 绿旗：开始播放。
 */
function start(): void {
    player?.start();
}

/**
 * 停止全部脚本，保留当前画面。
 */
function stop(): void {
    player?.stop();
}

/**
 * 全屏舞台 ↔ 固定尺寸舞台切换；画布 CSS 尺寸变了要手动重设渲染器。
 */
function toggleFullscreen(): void {
    fullscreen.value = !fullscreen.value;
    player?.resize();
    // 布局落定后重算监视器缩放比例。
    void nextTick(refreshMonitorScale);
}

/**
 * 滑杆拖动：写回播放器变量（与编辑器同一 setVariable 通道）。
 *
 * @param id - 变量 ID。
 * @param value - 滑杆新值。
 */
function onSliderInput(id: string, value: number): void {
    player?.setVariable(id, value);
}

/**
 * 提交问答（QuestionBar 的 answer 事件；空回答也提交）。
 *
 * @param value - 用户输入的回答文本。
 */
function onAnswer(value: string): void {
    player?.answer(value);
}
</script>

<template>
    <section v-if="props.data === null" class="player-broken">
        <p>{{ messages.brokenZh }}</p>
        <p>{{ messages.brokenEn }}</p>
    </section>
    <section v-else class="player-shell">
        <div class="player-stage" :class="{'player-stage--fullscreen': fullscreen}">
            <div ref="frame" class="player-stage__frame">
                <canvas ref="canvas" />
                <!-- 监视器层：与编辑器共用 StageMonitors（只读 + 滑杆可拖） -->
                <div class="player-monitors" data-player-monitors>
                    <StageMonitors
                        :monitors="monitorItems"
                        :list-monitors="listItems"
                        :scale="monitorScale"
                        :interactive="false"
                        @slider-input="onSliderInput"
                    />
                </div>
                <!-- 舞台底部覆盖层（master stage.css .stage-bottom-wrapper）：问答条贴底 -->
                <div class="stage-bottom-wrapper">
                    <div v-if="ask !== ''" class="scratch-question">
                        <QuestionBar :question="ask" @answer="onAnswer" />
                    </div>
                </div>
            </div>
            <div class="player-controls">
                <div class="player-controls__group">
                    <button
                        type="button"
                        class="player-button player-button--flag"
                        :title="messages.go"
                        :aria-label="messages.go"
                        @click="start"
                    >
                        <img class="player-button__icon" :src="greenFlagIcon" alt="" />
                    </button>
                    <button
                        type="button"
                        class="player-button player-button--stop"
                        :title="messages.stop"
                        :aria-label="messages.stop"
                        @click="stop"
                    >
                        <img class="player-button__icon" :src="stopIcon" alt="" />
                    </button>
                </div>
                <div class="player-controls__group">
                    <button
                        type="button"
                        class="player-button"
                        :title="fullscreen ? messages.unfullscreen : messages.fullscreen"
                        :aria-label="fullscreen ? messages.unfullscreen : messages.fullscreen"
                        @click="toggleFullscreen"
                    >
                        <img
                            class="player-button__icon"
                            :src="fullscreen ? unfullscreenIcon : fullscreenIcon"
                            alt=""
                        />
                    </button>
                </div>
            </div>
        </div>
        <p v-if="failure !== ''" class="player-failure">{{ failure }}</p>
    </section>
</template>

<style scoped lang="scss">
/* 整页播放器：对齐 master player.css（全屏视口、舞台居中）与全屏播放器的
   悬浮控制条形态；颜色一律取令牌（底色对应 master 骨架的 #4d97ff）。 */
.player-shell {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    width: 100vw;
    height: 100vh;
    background: var(--t-motion-primary);
}

/* 全屏态：舞台取视口内最大的 4:3 矩形（宽高双约束，避免 aspect-ratio
   被内容撑破）；非全屏态：固定 480×360 居中。 */
.player-stage {
    position: relative;
    width: 30rem;
    height: 22.5rem;
}

.player-stage--fullscreen {
    width: min(100vw, calc(100vh * 4 / 3));
    height: min(100vh, calc(100vw * 3 / 4));
}

.player-stage__frame {
    position: relative;
    width: 100%;
    height: 100%;
    overflow: hidden;
    border-radius: var(--t-radius-lg);
    background: var(--t-ui-white);
}

.player-stage__frame canvas {
    display: block;
    width: 100%;
    height: 100%;
    touch-action: none;
}

/* 气泡/画笔覆盖画布：Player 构造时把 .stage-panel__overlay 追加进 frame。 */
.player-stage__frame .stage-panel__overlay {
    position: absolute;
    inset: 0;
    background: transparent;
    pointer-events: none;
}

/* 控制条悬浮在舞台上方（master 全屏播放器的 overlay 形态）；
   容器不拦截指针，点击穿透到舞台，按钮单独可点。 */
.player-controls {
    position: absolute;
    top: 0.5rem;
    right: 0;
    left: 0;
    z-index: var(--t-z-sticky);
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0 0.5rem;
    pointer-events: none;
}

.player-controls__group {
    display: flex;
    gap: var(--t-space-sm);
    pointer-events: auto;
}

.player-button {
    @include icon-button-base(2.5rem);

    /* 定值宽高：只靠 min 约束时 SVG 图标会按固有尺寸把按钮撑破 */
    width: 2.5rem;
    height: 2.5rem;
    padding: 0.5rem;
}

.player-button--flag {
    color: var(--t-flag-green);
}

.player-button--stop {
    color: var(--t-red-primary);
}

.player-button__icon {
    width: 100%;
    height: 100%;
    pointer-events: none;
}

/* 监视器层容器：不拦截指针，StageMonitors 的监视器个体自行恢复指针。 */
.player-monitors {
    position: absolute;
    inset: 0;
    pointer-events: none;
}

/* 舞台底部覆盖层（master stage.css .stage-bottom-wrapper）：问答条贴底、
   不拦指针；问答条单独恢复指针并压在监视器层之上（同编辑器的层级口径）。 */
.stage-bottom-wrapper {
    position: absolute;
    inset: 0;
    z-index: calc(var(--t-z-popover) + 1);
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
    overflow: hidden;
    pointer-events: none;
}

/* 问答条包裹层（master .question-wrapper）：恢复指针事件。 */
.scratch-question {
    pointer-events: auto;
}

.player-failure {
    margin: var(--t-space) 0 0;
    color: var(--t-ui-white);
    font-size: var(--t-font-size-md);
}

/* 数据非法错误页：双语两行固定同显（PM-P04）。 */
.player-broken {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--t-space-sm);
    box-sizing: border-box;
    width: 100vw;
    height: 100vh;
    padding: 1.5rem;
    background: var(--t-motion-primary);
    color: var(--t-ui-white);
    font: var(--t-font-size-md) / 1.7 var(--t-font-family);
    text-align: center;
    white-space: pre-line;
}
</style>

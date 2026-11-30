<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';

import {Player, type PlayerState} from '../stage/player.ts';
import type {AssetCache} from '../stage/assets.ts';

/** 工程 JSON 里与本页编辑有关的字段。 */
interface TargetJson {
    id?: string;
    name?: string;
    isStage?: boolean;
    x?: number;
    y?: number;
    direction?: number;
    size?: number;
    visible?: boolean;
    currentCostume?: number;
    costumes?: ReadonlyArray<{name?: string}>;
}

/** 工程 JSON（其余字段原样保留）。 */
interface ProjectJson {
    targets: TargetJson[];
    [key: string]: unknown;
}

// 当前打开的作品由父组件装配；组件负责跑、呈现与最小编辑
const props = defineProps<{
    name: string;
    projectJson: string;
    assets: AssetCache;
    canSave: boolean;
    savedLabel: string;
    exportPath: string;
    hostError: string;
}>();

const emit = defineEmits<{
    back: [];
    save: [];
    export: [];
    update: [projectJson: string];
}>();

// 舞台画布
const canvas = ref<HTMLCanvasElement | null>(null);
// 播放器状态
const state = ref<PlayerState>({
    running: false,
    steps: 0,
    threads: 0,
    targets: [],
    soundsPlayed: 0,
    audioError: '',
    error: ''
});
// 载入错误
const failure = ref('');
// 正在编辑的工程副本
const working = ref<ProjectJson>(JSON.parse(props.projectJson) as ProjectJson);
// 当前选中的目标下标
const selectedIndex = ref(0);
// 播放器实例
let player: Player | null = null;

/** 目标列表（带稳定 key 与原始下标）。 */
const targets = computed(() => working.value.targets.map((target, index) => ({
    key: target.id ?? `target-${index}`,
    index,
    name: target.name ?? `目标 ${index + 1}`,
    isStage: target.isStage === true,
    visible: target.visible !== false
})));

/** 当前选中的目标。 */
const selected = computed<TargetJson | undefined>(() => working.value.targets[selectedIndex.value]);

/** 当前目标的造型名。 */
const costumes = computed(() => (selected.value?.costumes ?? []).map(
    (costume, index) => costume.name ?? `造型 ${index + 1}`
));

/** 当前目标是否舞台。 */
const isStage = computed(() => selected.value?.isStage === true);

onMounted(async () => {
    const firstSprite = working.value.targets.findIndex(target => target.isStage !== true);
    selectedIndex.value = firstSprite >= 0 ? firstSprite : 0;
    const element = canvas.value;
    if (element === null) {
        failure.value = '舞台画布未就绪';
        return;
    }
    try {
        player = new Player(element, next => {
            state.value = next;
        });
        await player.load(props.projectJson, props.assets);
        player.start();
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    }
});

onBeforeUnmount(() => {
    player?.dispose();
    player = null;
});

/** 绿旗。 */
const start = (): void => {
    failure.value = '';
    player?.start();
};

/** 停止全部。 */
const stop = (): void => {
    player?.stop();
};

/** 保存当前工程（含本页编辑）。 */
const save = (): void => {
    emit('save');
};

/**
 * 修改当前目标并刷新舞台。
 *
 * @param mutate - 对目标 JSON 的修改。
 */
const apply = (mutate: (target: TargetJson) => void): void => {
    // working 是 Vue 代理，structuredClone 不能克隆；工程 JSON 本身是 JSON-safe。
    const project = JSON.parse(JSON.stringify(working.value)) as ProjectJson;
    const target = project.targets[selectedIndex.value];
    if (target === undefined) {
        return;
    }
    mutate(target);
    working.value = project;
    const text = JSON.stringify(project);
    emit('update', text);
    player?.reload(text);
};

/** 读数输入（非法/空值忽略）。 */
const readNumber = (event: Event): number | null => {
    const value = Number((event.target as HTMLInputElement).value);
    return Number.isFinite(value) ? value : null;
};

/** 改名。 */
const rename = (event: Event): void => {
    const value = (event.target as HTMLInputElement).value.trim();
    if (value === '') {
        return;
    }
    apply(target => {
        target.name = value;
    });
};

/** 改坐标。 */
const moveTo = (axis: 'x' | 'y', event: Event): void => {
    const value = readNumber(event);
    if (value === null) {
        return;
    }
    apply(target => {
        target[axis] = value;
    });
};

/** 改方向。 */
const turnTo = (event: Event): void => {
    const value = readNumber(event);
    if (value === null) {
        return;
    }
    apply(target => {
        target.direction = value;
    });
};

/** 改大小。 */
const resizeTo = (event: Event): void => {
    const value = readNumber(event);
    if (value === null) {
        return;
    }
    apply(target => {
        target.size = Math.min(1000, Math.max(1, value));
    });
};

/** 显示 / 隐藏。 */
const setVisible = (event: Event): void => {
    const visible = (event.target as HTMLInputElement).checked;
    apply(target => {
        target.visible = visible;
    });
};

/** 切换造型 / 背景。 */
const switchCostume = (event: Event): void => {
    const index = Number((event.target as HTMLSelectElement).value);
    if (!Number.isInteger(index)) {
        return;
    }
    apply(target => {
        target.currentCostume = index;
    });
};
</script>

<template>
    <main class="shell">
        <header class="shell__bar">
            <h1 class="tesslo-wordmark">
                TESSLO
            </h1>
            <div class="shell__actions">
                <span class="shell__project">{{ props.name }}</span>
                <button
                    v-if="props.canSave"
                    type="button"
                    class="shell__button"
                    @click="save"
                >
                    保存
                </button>
                <button
                    v-if="props.canSave"
                    type="button"
                    class="shell__button"
                    @click="emit('export')"
                >
                    导出
                </button>
                <button
                    v-if="props.canSave"
                    type="button"
                    class="shell__button"
                    @click="emit('back')"
                >
                    作品库
                </button>
            </div>
        </header>

        <section class="workspace">
            <div class="stage-panel">
                <div class="stage-toolbar">
                    <button
                        type="button"
                        class="stage-toolbar__flag"
                        aria-label="绿旗"
                        @click="start"
                    >
                        <span aria-hidden="true">⚑</span>
                    </button>
                    <button
                        type="button"
                        class="stage-toolbar__stop"
                        aria-label="停止"
                        @click="stop"
                    >
                        <span aria-hidden="true">■</span>
                    </button>
                    <span class="stage-toolbar__status">
                        {{ state.running ? '运行中' : '已停止' }}
                    </span>
                    <span
                        v-if="props.savedLabel"
                        class="stage-toolbar__status"
                    >
                        {{ props.savedLabel }}
                    </span>
                </div>
                <div class="stage-panel__canvas">
                    <canvas ref="canvas" />
                </div>
                <p
                    v-if="failure"
                    class="stage-panel__error"
                >
                    {{ failure }}
                </p>
            </div>

            <aside class="sidebar">
                <h2>角色</h2>
                <ul class="sprite-list">
                    <li
                        v-for="target in targets"
                        :key="target.key"
                    >
                        <button
                            type="button"
                            :class="[
                                'sprite-list__item',
                                {'sprite-list__item--stage': target.isStage},
                                {'sprite-list__item--active': target.index === selectedIndex}
                            ]"
                            @click="selectedIndex = target.index"
                        >
                            <span class="sprite-list__name">{{ target.name }}</span>
                            <span
                                v-if="!target.visible"
                                class="sprite-list__hidden"
                            >
                                隐藏
                            </span>
                        </button>
                    </li>
                </ul>

                <div
                    v-if="selected"
                    class="inspector"
                >
                    <h2>{{ isStage ? '背景' : '角色属性' }}</h2>
                    <label class="inspector__field">
                        <span>名字</span>
                        <input
                            type="text"
                            :value="selected.name ?? ''"
                            maxlength="120"
                            @change="rename"
                        >
                    </label>
                    <label class="inspector__field">
                        <span>{{ isStage ? '背景' : '造型' }}</span>
                        <select
                            :value="String(selected.currentCostume ?? 0)"
                            @change="switchCostume"
                        >
                            <option
                                v-for="(costume, index) in costumes"
                                :key="`${costume}-${index}`"
                                :value="String(index)"
                            >
                                {{ costume }}
                            </option>
                        </select>
                    </label>
                    <template v-if="!isStage">
                        <div class="inspector__row">
                            <label class="inspector__field">
                                <span>X</span>
                                <input
                                    type="number"
                                    step="1"
                                    :value="selected.x ?? 0"
                                    @change="moveTo('x', $event)"
                                >
                            </label>
                            <label class="inspector__field">
                                <span>Y</span>
                                <input
                                    type="number"
                                    step="1"
                                    :value="selected.y ?? 0"
                                    @change="moveTo('y', $event)"
                                >
                            </label>
                        </div>
                        <div class="inspector__row">
                            <label class="inspector__field">
                                <span>方向</span>
                                <input
                                    type="number"
                                    step="1"
                                    :value="selected.direction ?? 90"
                                    @change="turnTo"
                                >
                            </label>
                            <label class="inspector__field">
                                <span>大小 %</span>
                                <input
                                    type="number"
                                    step="1"
                                    :value="selected.size ?? 100"
                                    @change="resizeTo"
                                >
                            </label>
                        </div>
                        <label class="inspector__check">
                            <input
                                type="checkbox"
                                :checked="selected.visible !== false"
                                @change="setVisible"
                            >
                            <span>显示</span>
                        </label>
                    </template>
                </div>

                <dl class="stats">
                    <div>
                        <dt>步数</dt>
                        <dd>{{ state.steps }}</dd>
                    </div>
                    <div>
                        <dt>线程</dt>
                        <dd>{{ state.threads }}</dd>
                    </div>
                    <div>
                        <dt>声音</dt>
                        <dd>{{ state.soundsPlayed }}</dd>
                    </div>
                </dl>
                <p
                    v-if="props.exportPath"
                    class="sidebar__hint"
                >
                    已导出：{{ props.exportPath }}
                </p>
                <p
                    v-if="props.hostError"
                    class="sidebar__error"
                >
                    {{ props.hostError }}
                </p>
                <p
                    v-if="state.error"
                    class="sidebar__error"
                >
                    {{ state.error }}
                </p>
                <p
                    v-if="state.audioError"
                    class="sidebar__error"
                >
                    {{ state.audioError }}
                </p>
            </aside>
        </section>
    </main>
</template>

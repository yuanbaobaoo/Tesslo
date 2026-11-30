<script setup lang="ts">
import {onBeforeUnmount, onMounted, ref} from 'vue';

import {Player, type PlayerState} from '../stage/player.ts';
import type {AssetCache} from '../stage/assets.ts';

// 当前打开的作品由父组件装配；组件只负责跑与呈现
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
// 播放器实例
let player: Player | null = null;

onMounted(async () => {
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

/** 保存当前工程（没有编辑时保存的是原始 JSON，用来验证持久化链路）。 */
const save = (): void => {
    emit('save');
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
                        v-for="target in state.targets"
                        :key="target.id"
                        :class="['sprite-list__item', { 'sprite-list__item--stage': target.isStage }]"
                    >
                        <span class="sprite-list__name">{{ target.name }}</span>
                        <span
                            v-if="!target.visible"
                            class="sprite-list__hidden"
                        >
                            隐藏
                        </span>
                    </li>
                </ul>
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

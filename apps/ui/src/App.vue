<script setup lang="ts">
import {onBeforeUnmount, onMounted, ref} from 'vue';

import {hostInfo, isTauriHost} from '@tesslo/platform-adapter';

import {Player, type PlayerState} from './stage/player.ts';

// 舞台画布；播放器在挂载后接管
const canvas = ref<HTMLCanvasElement | null>(null);
// 壳名称（浏览器里显示 ArkWeb / 浏览器）
const host = ref<string>('浏览器');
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
// 作品加载状态
const loading = ref(true);
// 启动错误（载入失败时显示）
const failure = ref('');
// 播放器实例（卸载时释放）
let player: Player | null = null;

onMounted(async () => {
    if (isTauriHost()) {
        try {
            host.value = (await hostInfo()).name;
        } catch {
            host.value = 'Tauri';
        }
    }
    const element = canvas.value;
    if (element === null) {
        failure.value = '舞台画布未就绪';
        loading.value = false;
        return;
    }
    try {
        player = new Player(element, next => {
            state.value = next;
        });
        const response = await fetch(new URL('demo/project.json', document.baseURI));
        if (!response.ok) {
            throw new Error(`读取示例作品失败：${response.status}`);
        }
        await player.load(await response.text(), new URL('demo/', document.baseURI).href);
        player.start();
    } catch (cause) {
        failure.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
        loading.value = false;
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
</script>

<template>
    <main class="shell">
        <header class="shell__bar">
            <h1 class="tesslo-wordmark">
                TESSLO
            </h1>
            <span class="shell__host">{{ host }}</span>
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
                    v-if="state.error"
                    class="sidebar__error"
                >
                    {{ state.error }}
                </p>
                <p
                    v-if="loading"
                    class="sidebar__hint"
                >
                    正在载入示例作品…
                </p>
            </aside>
        </section>
    </main>
</template>

<script setup lang="ts">
import {onBeforeUnmount, onMounted, ref} from 'vue';

import type {AssetCache} from '../stage/assets.ts';
import {Player, type PlayerState} from '../stage/player.ts';

// 独立播放器：整屏舞台 + 绿旗/停止，不含编辑器面板。
const props = defineProps<{
    name: string;
    projectJson: string;
    assets: AssetCache;
    standalone?: boolean;
}>();

const emit = defineEmits<{
    close: [];
}>();

const canvas = ref<HTMLCanvasElement | null>(null);
const state = ref<PlayerState | null>(null);
const failure = ref('');
let player: Player | null = null;

onMounted(async () => {
    const element = canvas.value;
    if (element === null) {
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
    player?.start();
};

/** 停止。 */
const stop = (): void => {
    player?.stop();
};
</script>

<template>
    <section class="player-view">
        <header class="player-view__bar">
            <h2>{{ props.name }}</h2>
            <div class="player-view__actions">
                <button
                    type="button"
                    class="player-view__button player-view__button--start"
                    @click="start"
                >
                    绿旗
                </button>
                <button
                    type="button"
                    class="player-view__button player-view__button--stop"
                    @click="stop"
                >
                    停止
                </button>
                <button
                    v-if="props.standalone !== true"
                    type="button"
                    class="player-view__button player-view__button--exit"
                    @click="emit('close')"
                >
                    退出
                </button>
            </div>
        </header>
        <p
            v-if="failure !== ''"
            class="player-view__error"
        >
            {{ failure }}
        </p>
        <div class="player-view__stage">
            <div class="player-view__frame">
                <canvas ref="canvas" />
            </div>
        </div>
    </section>
</template>

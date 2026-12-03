<script setup lang="ts">
import {onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';

import type {AssetCache} from '../stage/assets.ts';
import {Player, type PlayerState} from '../stage/player.ts';

// 导出 HTML 的运行期播放器：整屏舞台 + 绿旗/停止；只在 __TESSLO_EMBED__ 存在时渲染。
const props = defineProps<{
    name: string;
    projectJson: string;
    assets: AssetCache;
}>();

// 当前语言与翻译函数。
const {t} = useI18n();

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

/**
 * 绿旗。
 */
function start(): void {
    player?.start();
}

/**
 * 停止。
 */
function stop(): void {
    player?.stop();
}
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
                    {{ t('dialog.player.greenFlag') }}
                </button>
                <button
                    type="button"
                    class="player-view__button player-view__button--stop"
                    @click="stop"
                >
                    {{ t('dialog.player.stop') }}
                </button>
            </div>
        </header>
        <p v-if="failure !== ''" class="player-view__error">
            {{ failure }}
        </p>
        <div class="player-view__stage">
            <div class="player-view__frame">
                <canvas ref="canvas" />
            </div>
        </div>
    </section>
</template>

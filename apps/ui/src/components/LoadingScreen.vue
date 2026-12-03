<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue';

import {t, type MessageKey} from '@/i18n';

import bottomBlock from '../assets/bottom-block.svg?inline';
import middleBlock from '../assets/middle-block.svg?inline';
import topBlock from '../assets/top-block.svg?inline';

/**
 * 趣味文案条目（master loader.jsx 的权重原样迁移，重复项代表更高出现概率； 文本为 i18n 键，展示时经 t() 求值）。
 */
interface LoaderMessage {
    /**
     * 展示文案键（master scratch-l10n gui.loader.message1..8）。
     */
    key: MessageKey;
    /**
     * 抽中权重（master 原值）。
     */
    weight: number;
}

// 轮播间隔（master loader.jsx 每 5 秒换一条）
const MESSAGE_ROTATE_MS = 5000;
// 行进步长照 master loader.css 的 translate 计算（20px 行高 + 5px 行距的 master 原值）
const MESSAGE_STEP_PX = 25;

// master loader.jsx 的 9 项消息与权重（文本键见 i18n/messages/zh-cn.ts 的 loader 命名空间）
const LOADER_MESSAGES: readonly LoaderMessage[] = [
    {key: 'loader.message1', weight: 50},
    {key: 'loader.message2', weight: 50},
    {key: 'loader.message3', weight: 50},
    {key: 'loader.message4', weight: 50},
    {key: 'loader.message1', weight: 20},
    {key: 'loader.message5', weight: 1},
    {key: 'loader.message6', weight: 1},
    {key: 'loader.message7', weight: 1},
    {key: 'loader.message8', weight: 1}
];

const props = withDefaults(
    defineProps<{
        /**
         * 是否显示（false 时整层不渲染）。
         */
        visible: boolean;
        /**
         * 主标题文案；缺省「载入作品」（loader.headline），打开作品外的场景可传「新建作品」等。
         */
        message?: string;
    }>(),
    {
        message: undefined
    }
);

// 主标题：缺省取当前语言的 loader.headline。
const headline = computed(() => props.message ?? t('loader.headline'));

// 当前展示的消息下标（首条按权重随机，与 master 一致）
const messageIndex = ref(chooseRandomIndex());
// 轮播定时器句柄（null = 未启动）
let rotateTimer: ReturnType<typeof setInterval> | null = null;

// 纵向轮播位移照 master：translate(0, -index * 25px)，尺寸单位收敛在样式里
const messageTrackStyle = computed(() => ({
    transform: `translate(0, -${messageIndex.value * MESSAGE_STEP_PX}px)`
}));

/**
 * 按权重随机选一条趣味文案下标（master chooseRandomMessage 的等价实现）。
 *
 * @returns LOADER_MESSAGES 的下标。
 */
function chooseRandomIndex(): number {
    const total = LOADER_MESSAGES.reduce((sum, item) => sum + item.weight, 0);
    let cursor = total * Math.random();
    for (let index = 0; index < LOADER_MESSAGES.length; index += 1) {
        const item = LOADER_MESSAGES[index];
        if (item === undefined) {
            break;
        }
        cursor -= item.weight;
        if (cursor <= 0) {
            return index;
        }
    }
    return 0;
}

/**
 * 启动趣味文案轮播；已有定时器时直接返回，避免叠加。
 */
function startRotate(): void {
    if (rotateTimer !== null) {
        return;
    }
    rotateTimer = setInterval(() => {
        messageIndex.value = chooseRandomIndex();
    }, MESSAGE_ROTATE_MS);
}

/**
 * 停止轮播并清掉定时器。
 */
function stopRotate(): void {
    if (rotateTimer !== null) {
        clearInterval(rotateTimer);
        rotateTimer = null;
    }
}

watch(
    () => props.visible,
    visible => {
        if (visible) {
            startRotate();
        } else {
            stopRotate();
        }
    }
);

onMounted(() => {
    if (props.visible) {
        startRotate();
    }
});

onBeforeUnmount(() => {
    stopRotate();
});
</script>

<template>
    <div v-if="props.visible" class="loading-screen">
        <!-- master loader.jsx 有一层无样式的 .container 块级包裹，纵向堆叠靠它成立 -->
        <div class="loading-screen__container">
            <div class="loading-screen__blocks" aria-hidden="true">
                <img
                    class="loading-screen__block loading-screen__block--top"
                    :src="topBlock"
                    alt=""
                />
                <img
                    class="loading-screen__block loading-screen__block--middle"
                    :src="middleBlock"
                    alt=""
                />
                <img
                    class="loading-screen__block loading-screen__block--bottom"
                    :src="bottomBlock"
                    alt=""
                />
            </div>
            <div class="loading-screen__title">{{ headline }}</div>
            <div class="loading-screen__messages" role="status" aria-live="polite">
                <div class="loading-screen__track" :style="messageTrackStyle">
                    <div
                        v-for="(item, index) in LOADER_MESSAGES"
                        :key="index"
                        class="loading-screen__message"
                    >
                        {{ t(item.key) }}
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<style lang="scss" scoped>
/* 加载画面（master loader.css）：motion-primary 蓝底白字，fixed 覆盖整屏。
   RTL 动画变体（PM-V11）本任务不做。 */
.loading-screen {
    position: fixed;
    inset: 0;
    display: flex;
    justify-content: center;
    align-items: center;
    background: var(--t-motion-primary);
    color: var(--t-ui-white);
    font-family: var(--t-font-family);
    text-align: center;
    z-index: var(--t-z-toast);
}

/* master .block-animation：125×150，三块积木依次滑入的循环动画 */
.loading-screen__blocks {
    width: 125px;
    height: 150px;
    margin: 50px auto 0;
}

.loading-screen__block {
    display: block;
    position: relative;
    height: 30%;
    width: auto;
    margin-top: -4px;
}

.loading-screen__block--top {
    animation: loader-top-slide-in 1.5s ease infinite;
}

.loading-screen__block--middle {
    animation: loader-middle-slide-in 1.5s ease infinite;
}

.loading-screen__block--bottom {
    animation: loader-bottom-slide-in 1.5s ease infinite;
}

@keyframes loader-top-slide-in {
    0% {
        transform: translateY(50px);
        opacity: 0;
    }

    33% {
        transform: translateY(0);
        opacity: 1;
    }
}

@keyframes loader-middle-slide-in {
    0% {
        transform: translateY(50px);
        opacity: 0;
    }

    33% {
        transform: translateY(50px);
        opacity: 0;
    }

    66% {
        transform: translateY(0);
        opacity: 1;
    }
}

@keyframes loader-bottom-slide-in {
    0% {
        transform: translateY(50px);
        opacity: 0;
    }

    66% {
        transform: translateY(50px);
        opacity: 0;
    }

    100% {
        transform: translateY(0);
        opacity: 1;
    }
}

/* master .title：2rem 加粗 */
.loading-screen__title {
    margin: 0.75rem 0;
    font-size: 2rem;
    font-weight: bold;
}

/* master .message-container-outer：30px 高的轮播窗口 */
.loading-screen__messages {
    height: 30px;
    overflow: hidden;
}

.loading-screen__track {
    transition: transform 0.5s;
}

/* master .message：20px 行高 + 5px 上下外距 */
.loading-screen__message {
    height: 20px;
    margin: 5px 0;
}
</style>

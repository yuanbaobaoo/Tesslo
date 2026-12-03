<script setup lang="ts">
import {onErrorCaptured} from 'vue';

import {useI18n} from '@/i18n';

import reloadIcon from '../assets/reload.svg?inline';

import {fatalErrorState, reportFatalError} from './fatal-error.ts';

// 文案对齐 master zh-cn / en + tesslo-brand 覆盖（gui.crashMessage.*）。
const {t} = useI18n();

/**
 * 「重新载入」按钮：整页刷新回到初始状态（master handleReload 的简化版， 不改写地址，仅重载当前 URL）。
 */
function reloadPage(): void {
    window.location.reload();
}

// 子树内的渲染/事件错误在这里截停并渲染崩溃页；返回 false 阻止继续冒泡
onErrorCaptured(error => {
    reportFatalError(error);
    return false;
});
</script>

<template>
    <div v-if="fatalErrorState.entry !== null" class="crash-boundary">
        <div class="crash-boundary__body">
            <img class="crash-boundary__icon" :src="reloadIcon" alt="" aria-hidden="true" />
            <h2 class="crash-boundary__title">{{ t('dialog.crash.title') }}</h2>
            <p class="crash-boundary__message">{{ t('dialog.crash.message') }}</p>
            <button type="button" class="crash-boundary__reload" @click="reloadPage">
                {{ t('dialog.crash.reload') }}
            </button>
        </div>
    </div>
    <slot v-else></slot>
</template>

<style lang="scss" scoped>
/* 崩溃兜底页（master crash-message.css）：整屏 motion-primary 蓝底白字居中；
   用 fixed 覆盖视口，因为 #app 不保证有整页高度。 */
.crash-boundary {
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

/* master .body：宽度 35%，白字居中 */
.crash-boundary__body {
    width: 35%;
    color: var(--t-ui-white);

    /* master：防止外层样式覆盖崩溃页文字颜色 */
    h2,
    p {
        color: inherit;
    }
}

.crash-boundary__icon {
    width: 2.5rem;
    height: auto;
}

.crash-boundary__title {
    margin: var(--t-space) 0;
    font-size: 1.5rem;
    font-weight: bold;
}

.crash-boundary__message {
    margin: 0 0 var(--t-space-lg);
    font-size: var(--t-font-size-lg);
    line-height: 1.5em;
}

/* master .reload-button：白底蓝字加粗，蓝描边圆角按钮 */
.crash-boundary__reload {
    padding: 0.5rem 2rem;
    border: 1px solid var(--t-motion-primary);
    border-radius: var(--t-radius);
    background: var(--t-ui-white);
    color: var(--t-motion-primary);
    font-family: inherit;
    font-weight: bold;
    font-size: var(--t-font-size-md);
    cursor: pointer;

    &:focus-visible {
        @include focus-ring(2px);
    }
}
</style>

<script setup lang="ts">
import {onBeforeUnmount, ref} from 'vue';

// 成功 Toast 展示时长（master TOAST_MS）。
const TOAST_DURATION_MS = 2400;

// 轻量成功提示（master ui/toast.tsx 对齐）：底部居中深色胶囊 + 绿色对勾。
// 宿主在页面级挂载一个实例，经 show(message) 弹出；同一时间只显示一条，
// 重复调用替换文案并重置倒计时。错误提示不归它管（走 AlertDialog）。
const visible = ref(false);
const message = ref('');
// 自动消失定时器。
let hideTimer: number | null = null;

/**
 * 弹出一条提示：替换当前内容并重新计时。
 *
 * @param text - 提示文案（如 exportSuccessMessage 的返回值）。
 */
function show(text: string): void {
    if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
    }
    message.value = text;
    visible.value = true;
    hideTimer = window.setTimeout(() => {
        hideTimer = null;
        visible.value = false;
    }, TOAST_DURATION_MS);
}

defineExpose({show});

onBeforeUnmount(() => {
    if (hideTimer !== null) {
        window.clearTimeout(hideTimer);
        hideTimer = null;
    }
});
</script>

<template>
    <Teleport to="body">
        <div v-if="visible" class="toast toast-host" role="status" aria-live="polite">
            <span class="toast-host__check" aria-hidden="true">✓</span>
            {{ message }}
        </div>
    </Teleport>
</template>

<style lang="scss" scoped>
/* 在全局 .toast 基座上覆写 master toast.css 细节：底色、投影、字重、
   底部安全区偏移、入场动画与绿色对勾圆钮。 */
.toast-host {
    bottom: calc(1.5rem + env(safe-area-inset-bottom));
    background: var(--t-toast-bg);
    box-shadow: var(--t-toast-shadow);
    font-weight: 600;
    animation: toast-host-in 0.18s ease-out;
    pointer-events: none;
}

.toast-host__check {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.125rem;
    height: 1.125rem;
    border-radius: 50%;
    background: var(--t-toast-check-green);
    color: var(--t-ui-white);
    font-size: var(--t-font-size-sm);
    line-height: 1;
}

@keyframes toast-host-in {
    from {
        opacity: 0;
        transform: translate(-50%, 0.5rem);
    }

    to {
        opacity: 1;
        transform: translate(-50%, 0);
    }
}
</style>

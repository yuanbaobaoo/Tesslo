<script setup lang="ts">
import {useI18n} from '@/i18n';

// 告警类别：视觉同为 master warn 橙系，只区分按钮文案（保存失败「重试」/ 连接断开「重新连接」）
type AlertKind = 'save-failed' | 'connection-lost';

// 当前语言与翻译函数（按钮文案键见 i18n/messages/zh-cn.ts 的 feedback 命名空间）。
const {t} = useI18n();

const props = withDefaults(
    defineProps<{
        /**
         * 告警类别：save-failed 显示「重试」，connection-lost 显示「重新连接」。
         */
        kind: AlertKind;
        /**
         * 提示文案；保存失败用「作品未能保存。」类文案， 连接断开用 tesslo-brand 版「Tesslo 与 {extensionName} 的连接已断开。」。
         */
        message: string;
        /**
         * 是否显示关闭圆钮。
         */
        closable?: boolean;
    }>(),
    {
        closable: true
    }
);

const emit = defineEmits<{
    retry: [];
    close: [];
}>();

// 重试按钮文案键照 master：gui.alerts.tryAgain / gui.connection.reconnect
const ACTION_LABEL_KEYS = {
    'save-failed': 'feedback.retry',
    'connection-lost': 'feedback.reconnect'
} as const;

/**
 * 点击「重试 / 重新连接」。
 */
function handleRetry(): void {
    emit('retry');
}

/**
 * 点击关闭圆钮。
 */
function handleClose(): void {
    emit('close');
}
</script>

<template>
    <div :class="['alert-bar', `alert-bar--${props.kind}`]" role="alert">
        <span class="alert-bar__icon-section" aria-hidden="true">
            <svg class="alert-bar__icon" viewBox="0 0 24 24">
                <path class="alert-bar__icon-stroke" d="M12 3.5 21.5 20H2.5Z" />
                <line class="alert-bar__icon-stroke" x1="12" y1="9.5" x2="12" y2="14" />
                <circle class="alert-bar__icon-dot" cx="12" cy="16.8" r="1.2" />
            </svg>
        </span>
        <p class="alert-bar__message">{{ props.message }}</p>
        <button type="button" class="alert-bar__action" @click="handleRetry">
            {{ t(ACTION_LABEL_KEYS[props.kind]) }}
        </button>
        <button
            v-if="props.closable"
            type="button"
            class="alert-bar__close"
            :aria-label="t('common.close')"
            @click="handleClose"
        >
            ✕
        </button>
    </div>
</template>

<style lang="scss" scoped>
/* 告警条（master scratch-gui alerts/alert.css 的 warn 形态）：全宽横条。
   master 对告警条没有进入/退出过渡，这里同样不加。 */
.alert-bar {
    display: flex;
    box-sizing: border-box;
    align-items: center;
    justify-content: flex-start;
    width: 100%;
    min-height: 1.5rem;
    padding: 0.875rem 1rem;
    margin-bottom: 7px;
    overflow: hidden;
    border-radius: var(--t-space);
    font-family: var(--t-font-family);
}

/* 两类告警同用 master warn（橙描边 + 橙 25% 外环）：master 告警条只有橙系，
   类别只区分按钮文案（重试 / 重新连接）。 */
.alert-bar--connection-lost,
.alert-bar--save-failed {
    border: 1px solid var(--t-data-primary);
    background: var(--t-alert-warn-bg);
    box-shadow: var(--t-alert-warn-shadow);
}

/* master .icon-section：图标位最小 1.25rem */
.alert-bar__icon-section {
    display: flex;
    flex-shrink: 0;
    min-width: 1.25rem;
    min-height: 1.25rem;
    padding-right: 1rem;
    color: var(--t-alert-message);
}

.alert-bar__icon {
    width: 1.25rem;
    height: 1.25rem;
}

/* 图标用 currentColor 描边，避免在模板/样式里写死颜色 */
.alert-bar__icon-stroke {
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linejoin: round;
    stroke-linecap: round;
}

.alert-bar__icon-dot {
    fill: currentColor;
}

/* master .alert-message：灰加粗小字 */
.alert-bar__message {
    display: flex;
    align-items: center;
    flex: 1;
    margin: 0;
    padding-right: 0.5rem;
    color: var(--t-alert-message);
    font-weight: bold;
    font-size: 0.8125rem;
    line-height: 0.875rem;
}

/* master .alert-connection-button：橙底白字胶囊按钮，宽度照 master 6.5rem */
.alert-bar__action {
    display: flex;
    justify-content: center;
    align-items: center;
    align-self: stretch;
    min-height: 2rem;
    width: 6.5rem;
    padding: 0.55rem 0.9rem;
    margin-right: 13px;
    border: none;
    border-radius: 0.35rem;
    color: var(--t-ui-white);
    font-family: inherit;
    font-weight: 700;
    font-size: 0.77rem;
    cursor: pointer;
}

.alert-bar--connection-lost .alert-bar__action,
.alert-bar--save-failed .alert-bar__action {
    background: var(--t-data-primary);
}

/* master CloseButton large：1.75rem 圆钮，橙 20% 半透明底与外环 */
.alert-bar__close {
    display: flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    width: 1.75rem;
    height: 1.75rem;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: var(--t-alert-close-bg);
    box-shadow: 0 0 0 2px var(--t-alert-close-bg);
    color: var(--t-ui-white);
    cursor: pointer;
    transition: transform 0.15s ease-out;
}

.alert-bar__close:hover {
    transform: scale(1.1);
}

.alert-bar__action:focus-visible,
.alert-bar__close:focus-visible {
    @include focus-ring(2px);
}
</style>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted} from 'vue';

import {useI18n} from '@/i18n';

import {
    busyTextForStage,
    EXPORT_FORMATS,
    type ExportBusyStage,
    type ExportFormatId
} from './export-dialog-model';

// 导出格式选择对话框（master launcher/export-dialog.tsx 对齐）：
// 点格式项 = 立即确认导出（无独立「导出」按钮）；底部只有「取消」。
// busy 阶段由父组件经 busyStage prop 事件驱动（「请选择位置」只在等待系统
// 保存框时出现）；遮罩/取消按钮仍可关框，但关闭不中断已开始的导出
// （cancel 只表示关框，宿主不得据此中止导出 Promise）。
const props = defineProps<{
    projectName: string;
    /**
     * 当前导出阶段；null = 未在导出（对话框可交互）。
     */
    busyStage: ExportBusyStage | null;
}>();

const emit = defineEmits<{
    confirm: [format: ExportFormatId];
    cancel: [];
}>();

// 当前语言与翻译函数。
const {t} = useI18n();

// 导出请求进行中：由父组件的 busyStage 驱动（宿主完成 / 中止后置回 null）。
const busy = computed(() => props.busyStage !== null);

// 当前 busy 文案（按阶段映射；非 busy 时不渲染）。
const busyText = computed(() =>
    props.busyStage === null ? '' : busyTextForStage(props.busyStage)
);

/**
 * 点击格式项：立即把格式交给宿主。 busy 期间忽略重复点击（宿主 Promise 未返回前不可能再次触发）。
 *
 * @param format - 选中的导出格式。
 */
function handleChoose(format: ExportFormatId): void {
    if (busy.value) {
        return;
    }
    emit('confirm', format);
}

/**
 * 关框：遮罩 / 取消按钮统一走这里；busy 中关框也允许 （master 文件头注释：选择器打开后关框不中断导出）。
 */
function handleClose(): void {
    emit('cancel');
}

/**
 * Esc 关框；busy 期间不响应（遮罩与取消按钮仍可关，见 handleClose）。
 *
 * @param event - 键盘事件。
 */
function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape' && !busy.value) {
        handleClose();
    }
}

onMounted(() => {
    document.addEventListener('keydown', handleKeydown);
});

onBeforeUnmount(() => {
    document.removeEventListener('keydown', handleKeydown);
});
</script>

<template>
    <Teleport to="body">
        <div
            class="dialog-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="export-dialog-title"
            @click.self="handleClose"
        >
            <div class="dialog lib-dialog">
                <div class="lib-dialog__body">
                    <h2 id="export-dialog-title" class="lib-dialog__title">
                        {{ t('export.title', {name: props.projectName}) }}
                    </h2>
                    <div class="export-dialog__options">
                        <button
                            v-for="format in EXPORT_FORMATS"
                            :key="format.id"
                            type="button"
                            class="export-dialog__option"
                            :disabled="busy"
                            @click="handleChoose(format.id)"
                        >
                            <span class="export-dialog__option-name">
                                {{ t(format.labelKey) }}
                            </span>
                            <span class="export-dialog__option-desc">
                                {{ t(format.descriptionKey) }}
                            </span>
                        </button>
                    </div>
                    <p v-if="busy" class="export-dialog__busy" role="status" aria-live="polite">
                        <span class="export-dialog__spinner" aria-hidden="true" />
                        {{ busyText }}
                    </p>
                </div>
                <div class="lib-dialog__actions">
                    <button type="button" class="btn btn--secondary" @click="handleClose">
                        {{ t('common.cancel') }}
                    </button>
                </div>
            </div>
        </div>
    </Teleport>
</template>

<style lang="scss" scoped>
/* 三个格式项：浅蓝底大按钮，名 + 说明两行（master tesslo-export-option）。 */
.export-dialog__options {
    display: flex;
    flex-direction: column;
    gap: var(--t-space);
    margin-top: var(--t-space-md);
}

.export-dialog__option {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--t-space-sm);
    min-height: var(--t-touch-target);
    padding: var(--t-space-md) var(--t-space-lg);
    border: 1px solid transparent;
    border-radius: var(--t-radius-lg);
    background: var(--t-ui-secondary);
    font-family: inherit;
    text-align: left;
    cursor: pointer;
    @include transition-base(120ms);

    &:hover:not(:disabled) {
        border-color: var(--t-motion-primary);
        background: var(--t-ui-primary);
    }

    &:focus-visible {
        @include focus-ring(2px);
    }

    &:disabled {
        opacity: 0.6;
        cursor: default;
    }
}

.export-dialog__option-name {
    color: var(--t-text-primary);
    font-size: var(--t-font-size-md);
    font-weight: 700;
}

.export-dialog__option-desc {
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

/* busy 行：spinner + 两段文案（master tesslo-export-busy）。 */
.export-dialog__busy {
    display: flex;
    align-items: center;
    gap: var(--t-space);
    margin: var(--t-space-md) 0 0;
    color: var(--t-text-primary);
    font-size: var(--t-font-size-sm);
    font-weight: 600;
}

.export-dialog__spinner {
    width: var(--t-space-lg);
    height: var(--t-space-lg);
    border: 2px solid var(--t-ui-tertiary);
    border-top-color: var(--t-motion-primary);
    border-radius: 50%;
    animation: export-dialog-spin 0.8s linear infinite;
}

@keyframes export-dialog-spin {
    to {
        transform: rotate(360deg);
    }
}
</style>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';

// 删除确认：作品名以「」包裹，附加“同时删除/清空作品文件”勾选；
// 勾选文案按存储位置切换（master：沙箱删文件夹 / 外部清空内容保留文件夹）。
const props = defineProps<{
    name: string;
    location: 'sandbox' | 'external';
    submit: (deleteFolder: boolean) => Promise<void>;
}>();

const emit = defineEmits<{
    close: [];
}>();

// 当前语言与翻译函数。
const {t} = useI18n();

// 勾选文案：沙箱 = 删除文件夹；外部 = 清空内容（文件夹保留）。
const checkLabel = computed(() =>
    props.location === 'external' ? t('dialog.delete.clearFolder') : t('dialog.delete.deleteFolder')
);

// 是否同时删除/清空作品目录（宿主 project_delete 的 deleteDir 参数）。
const deleteFolder = ref(false);
// 删除进行中。
const busy = ref(false);
// 删除失败文案。
const error = ref('');

/**
 * 关闭对话框；删除期间忽略关闭请求。
 */
function handleClose(): void {
    if (busy.value) {
        return;
    }
    emit('close');
}

/**
 * 确认删除并把失败留在对话框内。
 */
async function handleConfirm(): Promise<void> {
    if (busy.value) {
        return;
    }
    busy.value = true;
    error.value = '';
    try {
        await props.submit(deleteFolder.value);
        emit('close');
    } catch (cause) {
        error.value = cause instanceof Error ? cause.message : String(cause);
    } finally {
        busy.value = false;
    }
}

/**
 * Esc 关闭。
 *
 * @param event - 键盘事件。
 */
function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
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
    <div
        class="dialog-overlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-project-title"
        @click.self="handleClose"
    >
        <div class="dialog lib-dialog">
            <div class="lib-dialog__body">
                <h2 id="delete-project-title" class="lib-dialog__title">
                    {{ t('dialog.delete.title') }}
                </h2>
                <p class="lib-dialog__text">{{ t('dialog.delete.confirm', {name: props.name}) }}</p>
                <label class="lib-dialog__check">
                    <input v-model="deleteFolder" type="checkbox" :disabled="busy" />
                    {{ checkLabel }}
                </label>
                <p v-if="error !== ''" class="field__error">
                    {{ error }}
                </p>
            </div>
            <div class="lib-dialog__actions">
                <button
                    type="button"
                    class="btn btn--secondary"
                    :disabled="busy"
                    @click="handleClose"
                >
                    {{ t('common.cancel') }}
                </button>
                <button
                    type="button"
                    class="btn btn--danger"
                    :disabled="busy"
                    @click="handleConfirm"
                >
                    {{ busy ? t('common.deleting') : t('common.delete') }}
                </button>
            </div>
        </div>
    </div>
</template>

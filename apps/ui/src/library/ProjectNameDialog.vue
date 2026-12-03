<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';

import {validateProjectName} from './project-name';

// 重命名 / 复制共用的名称对话框：预填原名或「{原名} 副本」。
const props = defineProps<{
    mode: 'rename' | 'duplicate';
    initialName: string;
    submit: (name: string) => Promise<void>;
}>();

const emit = defineEmits<{
    close: [];
}>();

// 当前语言与翻译函数。
const {t} = useI18n();

// 面板标题。
const title = computed(() =>
    props.mode === 'rename' ? t('dialog.name.renameTitle') : t('dialog.name.duplicateTitle')
);
// 确认按钮文案。
const confirmLabel = computed(() =>
    props.mode === 'rename' ? t('common.rename') : t('common.duplicate')
);
// 当前名称。
const name = ref(props.initialName);
// 校验或提交失败文案。
const error = ref('');
// 提交进行中。
const busy = ref(false);
// 名称输入框。
const input = ref<HTMLInputElement | null>(null);

/**
 * 关闭对话框；提交期间忽略关闭请求。
 */
function handleClose(): void {
    if (busy.value) {
        return;
    }
    emit('close');
}

/**
 * 校验并提交名称。
 */
async function handleSubmit(): Promise<void> {
    if (busy.value) {
        return;
    }
    const result = validateProjectName(name.value);
    if (!result.ok) {
        error.value = result.message;
        return;
    }
    busy.value = true;
    error.value = '';
    try {
        await props.submit(result.name);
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

onMounted(async () => {
    await nextTick();
    input.value?.focus();
    input.value?.select();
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
        aria-labelledby="project-name-title"
        @click.self="handleClose"
    >
        <form class="dialog lib-dialog" @submit.prevent="handleSubmit">
            <div class="lib-dialog__body">
                <h2 id="project-name-title" class="lib-dialog__title">{{ title }}</h2>
                <input
                    ref="input"
                    v-model="name"
                    class="lib-dialog__input"
                    type="text"
                    :placeholder="t('common.projectName')"
                    :disabled="busy"
                />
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
                <button type="submit" class="btn btn--primary" :disabled="busy">
                    {{ busy ? t('common.working') : confirmLabel }}
                </button>
            </div>
        </form>
    </div>
</template>

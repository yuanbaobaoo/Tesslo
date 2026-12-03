<script setup lang="ts">
import {onBeforeUnmount, onMounted} from 'vue';

import {useI18n} from '@/i18n';

// 保存失败/保存门控的统一提示弹层：标题 + 正文 + 单按钮确认。
// 传入 cancelLabel 时渲染「取消 + 确认」，可复用为危险操作确认框；
// 单按钮态确认按钮发 close，双按钮态确认按钮发 confirm。
const {t} = useI18n();

const props = withDefaults(
    defineProps<{
        open: boolean;
        title: string;
        message: string;
        cancelLabel?: string;
        confirmLabel?: string;
        danger?: boolean;
    }>(),
    {
        cancelLabel: '',
        // 空串表示「未指定」，模板里回退到当前语言的「确定」；
        // withDefaults 是编译期宏，不能引用 setup 作用域的 t。
        confirmLabel: '',
        danger: false
    }
);

const emit = defineEmits<{
    close: [];
    confirm: [];
}>();

/**
 * 确认按钮点击：单按钮态等于关闭，双按钮态发 confirm。
 */
function confirm(): void {
    if (props.cancelLabel === '') {
        emit('close');
        return;
    }
    emit('confirm');
}

/**
 * Esc 关闭弹层（仅打开时响应）。
 *
 * @param event - 键盘事件。
 */
function onKeydown(event: KeyboardEvent): void {
    if (props.open && event.key === 'Escape') {
        emit('close');
    }
}

onMounted(() => {
    window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
    <Teleport to="body">
        <div
            v-if="props.open"
            class="dialog-overlay dialog-overlay--alert"
            role="alertdialog"
            aria-modal="true"
            :aria-label="props.title"
            @click.self="emit('close')"
        >
            <div class="dialog dialog--sm">
                <header class="dialog__header">
                    <h2 class="dialog__title">{{ props.title }}</h2>
                    <button
                        type="button"
                        class="dialog__close"
                        :aria-label="t('common.close')"
                        @click="emit('close')"
                    >
                        ✕
                    </button>
                </header>
                <div class="dialog__body">
                    <p class="alert-dialog__message">{{ props.message }}</p>
                </div>
                <footer class="dialog__footer">
                    <button
                        v-if="props.cancelLabel !== ''"
                        type="button"
                        class="btn btn--secondary"
                        @click="emit('close')"
                    >
                        {{ props.cancelLabel }}
                    </button>
                    <button
                        type="button"
                        :class="['btn', props.danger ? 'btn--danger' : 'btn--primary']"
                        @click="confirm"
                    >
                        {{ props.confirmLabel !== '' ? props.confirmLabel : t('common.ok') }}
                    </button>
                </footer>
            </div>
        </div>
    </Teleport>
</template>

<style lang="scss" scoped>
.alert-dialog__message {
    margin: 0;
    line-height: 1.6;
    white-space: pre-wrap;
}
</style>

<script setup lang="ts">
import {nextTick, onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';

import {formatSliderInput, parseSliderRange, type SliderRange} from './monitor-model.ts';

// 翻译函数（标题与字段标签随语言切换）
const {t} = useI18n();

/**
 * 最小值输入框引用（打开即聚焦）。
 */
const minInputRef = ref<HTMLInputElement | null>(null);

/**
 * 最小值输入文本。
 */
const minText = ref('');

/**
 * 最大值输入文本。
 */
const maxText = ref('');

const props = withDefaults(
    defineProps<{
        /**
         * 当前滑杆最小值。
         */
        sliderMin?: number;
        /**
         * 当前滑杆最大值。
         */
        sliderMax?: number;
        /**
         * 当前是否整数档（决定初始文本的小数位）。
         */
        isDiscrete?: boolean;
    }>(),
    {
        sliderMin: 0,
        sliderMax: 100,
        isDiscrete: true
    }
);

const emit = defineEmits<{
    (e: 'cancel'): void;
    (e: 'submit', range: SliderRange): void;
}>();

// 初始文本按官方口径：整数档 toFixed(0)，小数档 toFixed(2)
minText.value = formatSliderInput(props.sliderMin, props.isDiscrete);
maxText.value = formatSliderInput(props.sliderMax, props.isDiscrete);

/**
 * 确定：非法输入按官方语义直接取消（master slider-prompt.jsx validates 失败走 onCancel）； 合法则把 min/max 按大小归位后随 discrete
 * 一并提交。
 */
function submit(): void {
    const range = parseSliderRange(minText.value, maxText.value);
    if (range === null) {
        emit('cancel');
        return;
    }
    emit('submit', range);
}

/**
 * Esc 关闭对话框。
 *
 * @param event - 键盘事件。
 */
function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
        emit('cancel');
    }
}

onMounted(() => {
    void nextTick(() => minInputRef.value?.focus());
    window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
    window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
    <Teleport to="body">
        <div
            class="dialog-overlay"
            role="dialog"
            aria-modal="true"
            :aria-label="t('editor.sliderRange.title')"
            @pointerdown.self="emit('cancel')"
        >
            <form class="dialog dialog--prompt slider-range" @submit.prevent="submit">
                <header class="dialog__header dialog__header--center">
                    <h2 class="dialog__title">{{ t('editor.sliderRange.title') }}</h2>
                    <button
                        type="button"
                        class="dialog__close"
                        :aria-label="t('editor.sliderRange.close')"
                        @click="emit('cancel')"
                    >
                        ✕
                    </button>
                </header>
                <div class="dialog__body slider-range__body">
                    <label class="slider-range__label">
                        <span>{{ t('editor.sliderRange.min') }}</span>
                        <input
                            ref="minInputRef"
                            v-model="minText"
                            class="slider-range__input"
                            type="text"
                            inputmode="decimal"
                            @keydown.enter.prevent="submit"
                        />
                    </label>
                    <label class="slider-range__label">
                        <span>{{ t('editor.sliderRange.max') }}</span>
                        <input
                            v-model="maxText"
                            class="slider-range__input"
                            type="text"
                            inputmode="decimal"
                            @keydown.enter.prevent="submit"
                        />
                    </label>
                </div>
                <footer class="dialog__footer">
                    <button type="button" class="btn btn--secondary" @click="emit('cancel')">
                        {{ t('editor.sliderRange.cancel') }}
                    </button>
                    <button type="submit" class="btn btn--primary">
                        {{ t('editor.sliderRange.confirm') }}
                    </button>
                </footer>
            </form>
        </div>
    </Teleport>
</template>

<style lang="scss" scoped>
/* master slider-prompt.css：360px 面板、标签加粗在输入框上方、通栏高输入框。 */
.slider-range {
    width: min(22.5rem, 92vw);
}

.slider-range__body {
    display: flex;
    flex-direction: column;
    padding: var(--t-space-lg) var(--t-space-lg) 0;
}

.slider-range__label {
    display: flex;
    flex-direction: column;
    color: var(--t-text-primary);
    font-size: var(--t-font-size-md);
    font-weight: 500;
}

.slider-range__label + .slider-range__label {
    margin-top: var(--t-space-lg);
}

/* 输入框：通栏 3rem 高、黑透明描边，文字用主文字 75% 透明（master 口径）。 */
.slider-range__input {
    width: 100%;
    min-height: 3rem;
    margin-top: var(--t-space-sm);
    padding: 0 var(--t-space-lg);
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: var(--t-radius-lg);
    background: var(--t-ui-white);
    color: var(--t-text-primary-transparent);
    font-family: inherit;
    font-size: var(--t-font-size-md);

    &:focus-visible {
        @include focus-ring(2px);
    }
}

/* master ok-button：紫底白字；取消为白底描边（.btn--secondary 提供）。 */
.slider-range .btn--primary {
    background: var(--t-looks-secondary);

    &:hover:not(:disabled) {
        background: var(--t-looks-secondary);
        filter: brightness(1.06);
    }
}
</style>

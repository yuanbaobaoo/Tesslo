<script setup lang="ts">
import {onMounted, ref, watch} from 'vue';

import {useI18n} from '@/i18n';

import enterIcon from '../assets/icons/icon--enter.svg?inline';

// 翻译函数（问答条无障碍标签随语言切换）
const {t} = useI18n();

const props = defineProps<{
    /**
     * 当前问题文本；空串不渲染标签（master question.jsx 的 question 判空）。
     */
    question: string;
}>();

const emit = defineEmits<{
    /**
     * 提交回答（空回答也提交，master handleSubmit 不做非空校验）。
     */
    (e: 'answer', value: string): void;
}>();

// 输入草稿（master containers/question.jsx 的 state.answer）
const answer = ref('');
// 输入框引用（打开即聚焦，master forms/input 的 autoFocus）
const inputEl = ref<HTMLInputElement | null>(null);

watch(
    () => props.question,
    () => {
        // 每次出现新问题都清空上一轮输入。
        answer.value = '';
    }
);

/**
 * 提交回答。
 */
function submit(): void {
    emit('answer', answer.value);
}

/**
 * 键盘处理：Enter 提交（master handleKeyPress）。
 *
 * @param event - 键盘事件。
 */
function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Enter') {
        event.preventDefault();
        submit();
    }
}

onMounted(() => {
    inputEl.value?.focus();
});
</script>

<template>
    <div class="question-bar">
        <label v-if="props.question !== ''" class="question-bar__label">
            {{ props.question }}
        </label>
        <div class="question-bar__input">
            <input
                ref="inputEl"
                v-model="answer"
                type="text"
                spellcheck="false"
                :aria-label="t('editor.question.answer')"
                @keydown="handleKeydown"
            />
            <button
                type="button"
                class="question-bar__submit"
                :aria-label="t('editor.question.submit')"
                @click="submit"
            >
                <img class="question-bar__submit-icon" :src="enterIcon" alt="" draggable="false" />
            </button>
        </div>
    </div>
</template>

<style lang="scss" scoped>
/* 白底问题卡片（master question.css .question-container）：
   margin 0.5rem、2px 黑 15% 边框、圆角 0.5rem、内边距 1rem。 */
.question-bar {
    margin: var(--t-space);
    padding: var(--t-space-lg);
    border: 2px solid var(--t-ui-black-transparent);
    border-radius: var(--t-radius-lg);
    background: var(--t-ui-white);
}

/* 问题标签（master .question-label）：0.75rem 粗体、下边距 0.5rem。 */
.question-bar__label {
    display: block;
    margin: 0;
    padding-bottom: var(--t-space);
    color: var(--t-text-primary);
    font-family: var(--t-font-family);
    font-size: var(--t-font-size-sm);
    font-weight: bold;
}

/* 输入行（master .question-input）：flex 防止输入框越界。 */
.question-bar__input {
    position: relative;
    display: flex;
}

/* 输入框（forms/input.css 基座 + question.css 覆盖）：整宽、右侧让位提交钮。 */
.question-bar__input input {
    width: 100%;
    height: 2rem;
    padding: 0 2rem 0 0.75rem;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: 2rem;
    outline: none;
    color: var(--t-text-primary);
    font-family: var(--t-font-family);
    font-size: 0.625rem;
    font-weight: normal;
    cursor: text;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
    transition: 0.25s ease-out;

    &:hover {
        border-color: var(--t-looks-secondary);
    }

    &:focus {
        border-color: var(--t-looks-secondary);
        box-shadow: 0 0 0 3px var(--t-looks-transparent);
    }
}

/* 紫色圆形提交钮（master .question-submit-button）：1.5rem、右下角内衬 0.25rem。 */
.question-bar__submit {
    position: absolute;
    top: 0.25rem;
    right: 0.25rem;
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.5rem;
    height: 1.5rem;
    padding: 0;
    border: none;
    border-radius: 100%;
    background: var(--t-looks-secondary);
    color: var(--t-ui-white);
    cursor: pointer;

    &:focus-visible {
        @include focus-ring(2px);
    }
}

/* 对勾图标（master 20px 图标在 24px 圆内居中） */
.question-bar__submit-icon {
    width: 1.25rem;
    height: 1.25rem;
    pointer-events: none;
}
</style>

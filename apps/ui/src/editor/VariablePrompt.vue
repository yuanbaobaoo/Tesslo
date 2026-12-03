<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';

// 变量/列表共用的命名对话框：创建时带作用域，重命名时显示原名。
const {t} = useI18n();
const props = withDefaults(
    defineProps<{
        kind: 'variable' | 'list';
        mode?: 'create' | 'rename';
        initialName?: string;
        isStage?: boolean;
        existingNames?: readonly string[];
    }>(),
    {
        mode: 'create',
        initialName: '',
        isStage: false,
        existingNames: () => []
    }
);

const emit = defineEmits<{
    (e: 'cancel'): void;
    (e: 'submit', payload: {name: string; scope: 'global' | 'local'}): void;
}>();

// 输入框引用（打开即聚焦）
const inputRef = ref<HTMLInputElement | null>(null);
// 输入的名称
const name = ref(props.initialName);
// 作用域：默认适用于所有角色
const scope = ref<'global' | 'local'>('global');
// 校验错误
const error = ref('');

// 标题：新建变量 / 新建列表 / 修改变量名 / 修改列表名
const title = computed(() => {
    if (props.mode === 'rename') {
        return props.kind === 'variable'
            ? t('editor.variablePrompt.renameVariableTitle')
            : t('editor.variablePrompt.renameListTitle');
    }
    return props.kind === 'variable'
        ? t('editor.variablePrompt.createVariableTitle')
        : t('editor.variablePrompt.createListTitle');
});

// 名称标签：创建用官方文案，重命名显示「将所有的「原名」…改为：」
const label = computed(() => {
    if (props.mode === 'rename') {
        return props.kind === 'variable'
            ? t('editor.variablePrompt.renameAllVariable', {name: props.initialName})
            : t('editor.variablePrompt.renameAllList', {name: props.initialName});
    }
    return props.kind === 'variable'
        ? t('editor.variablePrompt.newVariableName')
        : t('editor.variablePrompt.newListName');
});

// 重名提示文案
const duplicateMessage = computed(() =>
    props.kind === 'variable'
        ? t('editor.variablePrompt.duplicateVariable', {name: name.value.trim()})
        : t('editor.variablePrompt.duplicateList', {name: name.value.trim()})
);

/**
 * 提交：空名与重名留在对话框内提示。
 */
function submit(): void {
    const value = name.value.trim();
    if (value === '') {
        error.value =
            props.kind === 'variable'
                ? t('editor.variablePrompt.emptyVariable')
                : t('editor.variablePrompt.emptyList');
        return;
    }
    const duplicate = props.existingNames.some(existing => existing === value);
    if (duplicate) {
        error.value = duplicateMessage.value;
        return;
    }
    emit('submit', {name: value, scope: scope.value});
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
    void nextTick(() => inputRef.value?.focus());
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
            :aria-label="title"
            @pointerdown.self="emit('cancel')"
        >
            <form class="dialog dialog--prompt" @submit.prevent="submit">
                <header class="dialog__header dialog__header--center">
                    <h2 class="dialog__title">{{ title }}</h2>
                    <button
                        type="button"
                        class="dialog__close"
                        :aria-label="t('common.close')"
                        @click="emit('cancel')"
                    >
                        ✕
                    </button>
                </header>
                <div class="dialog__body variable-prompt">
                    <p class="variable-prompt__label">{{ label }}</p>
                    <input
                        ref="inputRef"
                        v-model="name"
                        class="variable-prompt__input"
                        type="text"
                        maxlength="100"
                        @input="error = ''"
                    />
                    <div v-if="mode === 'create'" class="variable-prompt__scope">
                        <label class="variable-prompt__option">
                            <input v-model="scope" type="radio" value="global" />
                            <span>{{ t('editor.variablePrompt.allSprites') }}</span>
                        </label>
                        <label
                            :class="[
                                'variable-prompt__option',
                                {'variable-prompt__option--disabled': isStage}
                            ]"
                        >
                            <input v-model="scope" type="radio" value="local" :disabled="isStage" />
                            <span>{{ t('editor.variablePrompt.thisSpriteOnly') }}</span>
                        </label>
                        <p v-if="isStage" class="variable-prompt__hint">
                            {{
                                t('editor.variablePrompt.stageOnlyGlobal', {
                                    kind:
                                        kind === 'variable'
                                            ? t('editor.variablePrompt.variable')
                                            : t('editor.variablePrompt.list')
                                })
                            }}
                        </p>
                    </div>
                    <p v-if="error !== ''" class="variable-prompt__error" role="alert">
                        {{ error }}
                    </p>
                </div>
                <footer class="dialog__footer">
                    <button type="button" class="btn btn--secondary" @click="emit('cancel')">
                        {{ t('editor.variablePrompt.cancel') }}
                    </button>
                    <button type="submit" class="btn btn--primary">
                        {{ t('editor.variablePrompt.confirm') }}
                    </button>
                </footer>
            </form>
        </div>
    </Teleport>
</template>

<style lang="scss" scoped>
.variable-prompt {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-lg);
}

.variable-prompt__label {
    margin: 0;
    color: var(--t-text-primary);
    font-size: var(--t-font-size-md);
    font-weight: 500;
}

/* 输入框：master 13 的通栏 3rem 输入、黑透明描边。 */
.variable-prompt__input {
    width: 100%;
    min-height: 3rem;
    padding: 0 var(--t-space);
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: var(--t-radius);
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font-family: inherit;
    font-size: var(--t-font-size-md);

    &:focus-visible {
        @include focus-ring(2px);
    }
}

/* 作用域单选：master 13 的单行两个选项。 */
.variable-prompt__scope {
    display: flex;
    flex-wrap: wrap;
    gap: var(--t-space) var(--t-space-lg);
}

.variable-prompt__option {
    display: flex;
    align-items: center;
    gap: var(--t-space-sm);
    color: var(--t-text-primary);
    font-size: var(--t-font-size-md);
    cursor: pointer;

    input {
        accent-color: var(--t-looks-secondary);
    }
}

.variable-prompt__option--disabled {
    color: var(--t-text-secondary);
    cursor: default;
}

.variable-prompt__hint {
    flex-basis: 100%;
    margin: 0;
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

.variable-prompt__error {
    margin: 0;
    color: var(--t-red-primary);
    font-size: var(--t-font-size-sm);
}

/* master prompt.css 的 ok-button 为紫底白字（$looks-secondary）。 */
.dialog__footer .btn--primary {
    background: var(--t-looks-secondary);

    &:hover:not(:disabled) {
        background: var(--t-looks-secondary);
        filter: brightness(1.06);
    }
}
</style>

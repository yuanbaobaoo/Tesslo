<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, reactive, ref} from 'vue';

import {useI18n} from '@/i18n';

import {
    buildProcedureInfo,
    createArgumentId,
    defaultArgumentName,
    emptyProcedureDraft,
    parseProcedureDraft,
    procedureName,
    type ProcedureArgumentType,
    type ProcedureInfo
} from './procedure-model.ts';

/**
 * 可编辑输入项。
 */
interface EditableInput {
    kind: 'input';
    id: string;
    name: string;
    type: ProcedureArgumentType;
}

/**
 * 可编辑文本标签。
 */
interface EditableLabel {
    kind: 'label';
    text: string;
}

/**
 * 可编辑片段。
 */
type EditablePart = EditableInput | EditableLabel;

// 制作/编辑自制积木的对话框：名称、输入项、文本标签、预览与 warp。
const {t} = useI18n();
const props = withDefaults(
    defineProps<{
        existing?: ProcedureInfo | null;
        existingProccodes?: readonly string[];
    }>(),
    {
        existing: null,
        existingProccodes: () => []
    }
);

const emit = defineEmits<{
    (e: 'cancel'): void;
    (e: 'ok', info: ProcedureInfo): void;
    (e: 'delete'): void;
}>();

// 名称输入框引用（打开即全选，方便直接改名）
const nameRef = ref<HTMLInputElement | null>(null);
// 对话框状态：名称/片段/运行时不刷新/错误
const state = reactive({
    name: '',
    parts: [] as EditablePart[],
    warp: false,
    error: ''
});

const initial =
    props.existing === null ? emptyProcedureDraft() : parseProcedureDraft(props.existing);
state.name = initial.name;
state.parts = initial.parts.map(part => ({...part}));
state.warp = initial.warp;

// 标题：制作新的积木 / 编辑积木
const title = computed(() =>
    props.existing === null
        ? t('editor.procedureDialog.createTitle')
        : t('editor.procedureDialog.editTitle')
);

// 是否已有同名程序（编辑时排除自己）
const duplicate = computed(() => {
    const proccode = buildProcedureInfo({
        name: state.name,
        parts: state.parts,
        warp: state.warp
    })?.proccode;
    if (proccode === undefined) {
        return false;
    }
    return props.existingProccodes.some(
        existing => existing === proccode && existing !== props.existing?.proccode
    );
});

/**
 * 添加数字/文本输入项。
 */
function addStringInput(): void {
    state.parts.push({
        kind: 'input',
        id: createArgumentId(),
        name: defaultArgumentName('string'),
        type: 'string'
    });
    state.error = '';
}

/**
 * 添加布尔输入项。
 */
function addBooleanInput(): void {
    state.parts.push({
        kind: 'input',
        id: createArgumentId(),
        name: defaultArgumentName('boolean'),
        type: 'boolean'
    });
    state.error = '';
}

/**
 * 添加文本标签。
 */
function addLabel(): void {
    state.parts.push({kind: 'label', text: t('editor.procedureDialog.labelText')});
    state.error = '';
}

/**
 * 清空全部输入项与标签（预览区垃圾桶）。
 */
function clearParts(): void {
    state.parts = [];
    state.error = '';
}

/**
 * 删除一个片段。
 *
 * @param index - 片段下标。
 */
function removePart(index: number): void {
    state.parts.splice(index, 1);
    state.error = '';
}

/**
 * 修改输入项名称。
 *
 * @param part - 输入片段。
 * @param event - 输入事件。
 */
function renameInput(part: EditablePart, event: Event): void {
    if (part.kind !== 'input') {
        return;
    }
    part.name = (event.target as HTMLInputElement).value;
    state.error = '';
}

/**
 * 修改标签文字。
 *
 * @param part - 标签片段。
 * @param event - 输入事件。
 */
function renameLabel(part: EditablePart, event: Event): void {
    if (part.kind !== 'label') {
        return;
    }
    part.text = (event.target as HTMLInputElement).value;
    state.error = '';
}

/**
 * 提交：校验名称与重名后把签名交给父组件。
 */
function submit(): void {
    if (state.name.trim() === '') {
        state.error = t('editor.procedureDialog.emptyName');
        return;
    }
    const info = buildProcedureInfo({
        name: state.name,
        parts: state.parts,
        warp: state.warp
    });
    if (info === null) {
        state.error = t('editor.procedureDialog.emptyName');
        return;
    }
    if (duplicate.value) {
        state.error = t('editor.procedureDialog.duplicateName', {
            name: procedureName(info.proccode)
        });
        return;
    }
    emit('ok', info);
}

/**
 * Esc 关闭对话框（编辑态不丢弃任何工程数据）。
 *
 * @param event - 键盘事件。
 */
function onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
        emit('cancel');
    }
}

onMounted(() => {
    void nextTick(() => {
        nameRef.value?.focus();
        nameRef.value?.select();
    });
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
            <form class="dialog dialog--procedure" @submit.prevent="submit">
                <header class="dialog__header dialog__header--center">
                    <h2 class="dialog__title">{{ title }}</h2>
                    <button
                        type="button"
                        class="dialog__close"
                        :aria-label="t('editor.procedureDialog.close')"
                        @click="emit('cancel')"
                    >
                        ✕
                    </button>
                </header>
                <div class="dialog__body procedure-dialog">
                    <div class="procedure-dialog__workspace">
                        <button
                            type="button"
                            class="procedure-dialog__trash"
                            :aria-label="t('editor.procedureDialog.clear')"
                            :disabled="state.parts.length === 0"
                            @click="clearParts"
                        >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                                <path
                                    d="M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9zm4 2v8h2v-8h-2zm4 0v8h2v-8h-2z"
                                    fill="currentColor"
                                />
                            </svg>
                        </button>
                        <div class="procedure-dialog__block">
                            <input
                                ref="nameRef"
                                v-model="state.name"
                                class="procedure-dialog__name"
                                type="text"
                                maxlength="80"
                                :aria-label="t('editor.procedureDialog.blockName')"
                                @input="state.error = ''"
                            />
                            <span
                                v-for="(part, index) in state.parts"
                                :key="`part-${index}`"
                                class="procedure-dialog__part"
                                :class="{
                                    'procedure-dialog__part--boolean':
                                        part.kind === 'input' && part.type === 'boolean'
                                }"
                            >
                                <input
                                    v-if="part.kind === 'input'"
                                    class="procedure-dialog__part-input"
                                    type="text"
                                    :value="part.name"
                                    maxlength="60"
                                    :aria-label="
                                        t('editor.procedureDialog.argumentName', {index: index + 1})
                                    "
                                    @input="renameInput(part, $event)"
                                />
                                <input
                                    v-else
                                    class="procedure-dialog__part-input procedure-dialog__part-input--label"
                                    type="text"
                                    :value="part.text"
                                    maxlength="60"
                                    :aria-label="
                                        t('editor.procedureDialog.labelTextAria', {
                                            index: index + 1
                                        })
                                    "
                                    @input="renameLabel(part, $event)"
                                />
                                <button
                                    type="button"
                                    class="procedure-dialog__part-remove"
                                    :aria-label="
                                        t('editor.procedureDialog.removeItem', {index: index + 1})
                                    "
                                    @click="removePart(index)"
                                >
                                    ✕
                                </button>
                            </span>
                        </div>
                    </div>
                    <div class="procedure-dialog__options">
                        <button
                            type="button"
                            class="procedure-dialog__option"
                            @click="addStringInput"
                        >
                            <span
                                class="procedure-dialog__option-icon procedure-dialog__option-icon--text"
                                aria-hidden="true"
                            />
                            <span class="procedure-dialog__option-title">{{
                                t('editor.procedureDialog.addTextInput')
                            }}</span>
                            <span class="procedure-dialog__option-hint">{{
                                t('editor.procedureDialog.addNumberOrText')
                            }}</span>
                        </button>
                        <button
                            type="button"
                            class="procedure-dialog__option"
                            @click="addBooleanInput"
                        >
                            <span
                                class="procedure-dialog__option-icon procedure-dialog__option-icon--boolean"
                                aria-hidden="true"
                            />
                            <span class="procedure-dialog__option-title">{{
                                t('editor.procedureDialog.addTextInput')
                            }}</span>
                            <span class="procedure-dialog__option-hint">{{
                                t('editor.procedureDialog.addBoolean')
                            }}</span>
                        </button>
                        <button type="button" class="procedure-dialog__option" @click="addLabel">
                            <span
                                class="procedure-dialog__option-icon procedure-dialog__option-icon--label"
                                aria-hidden="true"
                            />
                            <span class="procedure-dialog__option-title">{{
                                t('editor.procedureDialog.addLabel')
                            }}</span>
                            <span class="procedure-dialog__option-hint">{{
                                t('editor.procedureDialog.addLabelHint')
                            }}</span>
                        </button>
                    </div>
                    <label class="procedure-dialog__warp">
                        <input v-model="state.warp" type="checkbox" />
                        <span>{{ t('editor.procedureDialog.warp') }}</span>
                    </label>
                    <p v-if="state.error !== ''" class="procedure-dialog__error" role="alert">
                        {{ state.error }}
                    </p>
                </div>
                <footer class="dialog__footer procedure-dialog__footer">
                    <button
                        v-if="props.existing !== null"
                        type="button"
                        class="btn btn--danger"
                        @click="emit('delete')"
                    >
                        {{ t('editor.procedureDialog.deleteBlock') }}
                    </button>
                    <span v-else aria-hidden="true" />
                    <div class="procedure-dialog__footer-group">
                        <button type="button" class="btn btn--secondary" @click="emit('cancel')">
                            {{ t('editor.procedureDialog.cancel') }}
                        </button>
                        <button type="submit" class="btn btn--primary">
                            {{ t('editor.procedureDialog.done') }}
                        </button>
                    </div>
                </footer>
            </form>
        </div>
    </Teleport>
</template>

<style lang="scss" scoped>
.procedure-dialog {
    display: flex;
    flex-direction: column;
    gap: var(--t-space-md);
}

/* 预览区：master 14 的通栏浅蓝工作区，垃圾桶居中在上、红色积木居中。 */
.procedure-dialog__workspace {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--t-space);
    min-height: 9rem;
    padding: var(--t-space-lg);
    border-radius: var(--t-radius);
    background: var(--t-ui-primary);
    overflow-x: auto;
}

.procedure-dialog__trash {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 2rem;
    height: 2rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--t-text-primary);
    cursor: pointer;
    @include transition-base(120ms);

    svg {
        width: 1.25rem;
        height: 1.25rem;
    }

    &:hover:not(:disabled) {
        background: var(--t-ui-secondary);
    }

    &:disabled {
        opacity: 0.4;
        cursor: default;
    }

    &:focus-visible {
        @include focus-ring(2px);
    }
}

/* 红色积木：官方 procedures_declaration 的圆角块身。 */
.procedure-dialog__block {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--t-space-sm);
    min-height: 2.75rem;
    padding: var(--t-space) var(--t-space-md);
    border-radius: var(--t-radius-lg);
    background: var(--t-block-procedures);
    box-shadow: var(--t-shadow-inset);
}

.procedure-dialog__name {
    width: 9rem;
    min-height: 1.75rem;
    padding: 0 var(--t-space);
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: 999px;
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font-family: inherit;
    font-size: var(--t-font-size-sm);
    font-weight: 700;

    &:focus-visible {
        @include focus-ring(2px);
    }
}

.procedure-dialog__part {
    display: inline-flex;
    align-items: center;
    gap: 2px;
}

.procedure-dialog__part-input {
    min-height: 1.75rem;
    padding: 0 var(--t-space);
    border: 0;
    border-radius: 999px;
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font-family: inherit;
    font-size: var(--t-font-size-sm);
    font-weight: 700;
    min-width: 5rem;

    &:focus-visible {
        @include focus-ring(2px);
    }
}

/* 文本标签：块内白字，透明底。 */
.procedure-dialog__part-input--label {
    background: transparent;
    color: var(--t-ui-white);
    min-width: 4rem;
}

/* 布尔输入项：六边形意象用方角胶囊区分。 */
.procedure-dialog__part--boolean .procedure-dialog__part-input {
    border-radius: var(--t-radius);
}

.procedure-dialog__part-remove {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.25rem;
    height: 1.25rem;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: var(--t-ui-white-transparent-15);
    color: inherit;
    font-size: var(--t-font-size-sm);
    line-height: 1;
    cursor: pointer;

    &:hover {
        background: var(--t-ui-white-transparent);
    }

    &:focus-visible {
        @include focus-ring(2px);
    }
}

/* 选项卡：master 14 的一行三张白卡。 */
.procedure-dialog__options {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: var(--t-space);
}

.procedure-dialog__option {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--t-space-sm);
    min-height: 7rem;
    padding: var(--t-space-md);
    border: 2px solid var(--t-ui-black-transparent);
    border-radius: var(--t-radius);
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font-family: inherit;
    text-align: center;
    cursor: pointer;
    @include transition-base(120ms);

    &:hover {
        border-color: var(--t-looks-secondary);
    }

    &:focus-visible {
        @include focus-ring(2px);
    }
}

.procedure-dialog__option-title {
    font-size: var(--t-font-size-md);
    font-weight: 700;
}

.procedure-dialog__option-hint {
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-sm);
}

/* 粉色图标：圆角方块 / 布尔菱形 / text 方块（master 14）。 */
.procedure-dialog__option-icon {
    width: 2.5rem;
    height: 2.5rem;
    background: var(--t-block-procedures);
}

.procedure-dialog__option-icon--text {
    border-radius: 30%;
}

.procedure-dialog__option-icon--boolean {
    border-radius: 15%;
    transform: rotate(45deg) scale(0.82);
}

.procedure-dialog__option-icon--label {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 15%;
    color: var(--t-ui-white);
    font-size: var(--t-font-size-sm);
    font-weight: 700;

    &::after {
        content: 'text';
    }
}

.procedure-dialog__warp {
    display: flex;
    align-items: center;
    gap: var(--t-space-sm);
    color: var(--t-text-primary);
    font-size: var(--t-font-size-md);
    cursor: pointer;
}

.procedure-dialog__error {
    margin: 0;
    color: var(--t-red-primary);
    font-size: var(--t-font-size-sm);
}

.procedure-dialog__footer {
    justify-content: space-between;
}

.procedure-dialog__footer-group {
    display: flex;
    gap: var(--t-space);
}

/* master custom-procedures.css 的 ok-button 为紫底白字（$looks-secondary）。 */
.dialog__footer .btn--primary {
    background: var(--t-looks-secondary);

    &:hover:not(:disabled) {
        background: var(--t-looks-secondary);
        filter: brightness(1.06);
    }
}
</style>

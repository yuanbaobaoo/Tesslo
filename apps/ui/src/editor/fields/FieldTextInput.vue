<template>
    <Teleport to="body">
        <div ref="rootEl" class="field-text-input" :style="coverStyle">
            <input
                ref="inputEl"
                v-model="draft"
                class="field-text-input__box"
                :class="{'field-text-input__box--invalid': invalid}"
                type="text"
                spellcheck="false"
                @keydown="handleKeydown"
            />
        </div>
    </Teleport>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';

import {coverAnchorRect, OVERLAY_PAD, type AnchorRect} from './anchor';

// 覆盖框的最小宽度（px）：单字符槽位也能容纳光标与内边距
const MIN_EDITOR_WIDTH = 32;
// Enter 键名常量（KeyboardEvent.key）
const KEY_ENTER = 'Enter';
// Esc 键名常量（KeyboardEvent.key）
const KEY_ESCAPE = 'Escape';

// 根元素：判定「点击外部」用
const rootEl = ref<HTMLElement | null>(null);
// 输入框：打开时聚焦并全选
const inputEl = ref<HTMLInputElement | null>(null);
// 草稿非法标记（保留与数值编辑器一致的红底反馈位；文本字段总是合法）
const invalid = ref(false);

const props = defineProps<{
    /**
     * 当前字段文本。
     */
    value: string;
    /**
     * 槽位的视口矩形。
     */
    anchor: AnchorRect;
}>();

const emit = defineEmits<{
    /**
     * 提交新文本。
     */
    (e: 'commit', text: string): void;
    /**
     * 取消编辑（恢复旧值）。
     */
    (e: 'cancel'): void;
}>();

// 编辑中的草稿文本
const draft = ref(props.value);

// 覆盖框定位：宽度随锚点伸缩、以锚点中心对齐并夹进视口
const coverStyle = computed(() => {
    const cover = coverAnchorRect(
        props.anchor,
        OVERLAY_PAD,
        OVERLAY_PAD,
        MIN_EDITOR_WIDTH,
        window.innerWidth,
        window.innerHeight
    );
    return {
        left: `${cover.left}px`,
        top: `${cover.top}px`,
        width: `${cover.width}px`,
        height: `${cover.height}px`
    };
});

/**
 * 提交草稿：文本字段接受任意内容（含空串），直接回传。
 */
function commitDraft(): void {
    invalid.value = false;
    emit('commit', draft.value);
}

/**
 * 键盘处理：Enter 提交、Esc 取消；其余键留给输入框。
 *
 * @param event - 键盘事件。
 */
function handleKeydown(event: KeyboardEvent): void {
    if (event.key === KEY_ENTER) {
        event.preventDefault();
        commitDraft();
    } else if (event.key === KEY_ESCAPE) {
        event.preventDefault();
        emit('cancel');
    }
}

/**
 * 全局指针按下：点击编辑器外部 = 提交后关闭。
 *
 * @param event - 指针事件。
 */
function handleDocumentPointerDown(event: PointerEvent): void {
    const root = rootEl.value;
    if (root === null || (event.target instanceof Node && root.contains(event.target))) {
        return;
    }
    commitDraft();
}

onMounted(() => {
    // 打开即聚焦并全选（Blockly 内联编辑器行为）。
    inputEl.value?.focus();
    inputEl.value?.select();
    document.addEventListener('pointerdown', handleDocumentPointerDown, true);
});

onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
});
</script>

<style lang="scss" scoped>
/* 白色圆角小框：对齐 Blockly 内联编辑器（无边框、圆角 4px、居中加粗文字） */
.field-text-input {
    position: fixed;
    z-index: var(--t-z-popover);
    display: flex;
    align-items: center;
    padding: 0 var(--t-space-sm);
    background: var(--t-ui-white);
    border-radius: var(--t-radius);
    box-shadow: var(--t-shadow-popover);
}

.field-text-input__box {
    width: 100%;
    height: 100%;
    min-width: 0;
    font-family: var(--t-font-family);
    font-size: var(--t-font-size-sm);
    font-weight: 500;
    color: var(--t-text-primary);
    text-align: center;
    background: transparent;
    border: none;
    outline: none;

    /* 非法草稿红底（Blockly .blocklyInvalidInput） */
    &--invalid {
        background: var(--t-field-invalid);
    }
}
</style>

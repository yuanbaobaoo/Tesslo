<template>
    <Teleport to="body">
        <div ref="rootEl" class="field-number" :style="coverStyle">
            <span
                class="field-number__handle"
                :aria-label="t('editor.field.dragToAdjust')"
                @pointerdown="handleHandlePointerDown"
                @pointermove="handleHandlePointerMove"
                @pointerup="endHandleDrag"
                @pointercancel="endHandleDrag"
            >
                <svg class="field-number__handle-icon" viewBox="0 0 16 16" aria-hidden="true">
                    <line x1="5.33" y1="12" x2="12" y2="5.33" />
                    <line x1="10.67" y1="12" x2="12" y2="10.67" />
                </svg>
            </span>
            <input
                ref="inputEl"
                v-model="draft"
                class="field-number__input"
                :class="{'field-number__input--invalid': invalid}"
                type="text"
                inputmode="decimal"
                spellcheck="false"
                @keydown="handleKeydown"
            />
            <span v-if="hasBounds" class="field-number__spinners">
                <button
                    type="button"
                    class="field-number__spinner"
                    :disabled="atMax"
                    :aria-label="t('editor.field.increment')"
                    @click="stepBy(1)"
                >
                    <svg class="field-number__chevron" viewBox="0 0 10 6" aria-hidden="true">
                        <path d="M1 5 L5 1 L9 5" />
                    </svg>
                </button>
                <button
                    type="button"
                    class="field-number__spinner"
                    :disabled="atMin"
                    :aria-label="t('editor.field.decrement')"
                    @click="stepBy(-1)"
                >
                    <svg class="field-number__chevron" viewBox="0 0 10 6" aria-hidden="true">
                        <path d="M1 1 L5 5 L9 1" />
                    </svg>
                </button>
            </span>
        </div>
    </Teleport>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref, watch} from 'vue';

import {useI18n} from '@/i18n';

import {coverAnchorRect, OVERLAY_PAD, type AnchorRect} from './anchor';
import {constrainNumber, parseFiniteNumber} from './field-model';

// 翻译函数（数值编辑器无障碍标签随语言切换）
const {t} = useI18n();

// 左侧拖动手柄的宽度（px）
const HANDLE_WIDTH = 18;
// 右侧上下箭头列的宽度（px），仅在配置了 min/max 时出现
const SPINNER_WIDTH = 20;
// 覆盖框的最小宽度（px）
const MIN_EDITOR_WIDTH = 56;
// Enter 键名常量（KeyboardEvent.key）
const KEY_ENTER = 'Enter';
// Esc 键名常量（KeyboardEvent.key）
const KEY_ESCAPE = 'Escape';
// 上/下方向键名常量（KeyboardEvent.key）
const KEY_ARROW_UP = 'ArrowUp';
const KEY_ARROW_DOWN = 'ArrowDown';
// 方向键按住 Shift 时的步长（±10）
const ARROW_SHIFT_STEP = 10;
// 步进箭头的步长（Blockly 数值字段的上下箭头按 1 步进）
const STEP = 1;

// 根元素：判定「点击外部」用
const rootEl = ref<HTMLElement | null>(null);
// 输入框：打开时聚焦并全选
const inputEl = ref<HTMLInputElement | null>(null);
// 草稿非法标记：Enter 非法输入时红底并保持打开
const invalid = ref(false);
// 拖动手柄的指针捕获状态（null = 未在拖动）
const dragging = ref<{startY: number; startValue: number} | null>(null);

const props = defineProps<{
    /**
     * 当前字段文本（数字）。
     */
    value: string;
    /**
     * 槽位的视口矩形。
     */
    anchor: AnchorRect;
    /**
     * 允许的最小值。
     */
    min?: number;
    /**
     * 允许的最大值。
     */
    max?: number;
    /**
     * 数值精度步长。
     */
    precision?: number;
}>();

const emit = defineEmits<{
    /**
     * 提交数值（文本形式）。
     */
    (e: 'commit', value: string): void;
    /**
     * 取消编辑（恢复旧值）。
     */
    (e: 'cancel'): void;
    /**
     * 拖动手柄/箭头过程中的实时数值（文本形式），供父级预览。
     */
    (e: 'live-change', value: string): void;
}>();

// 编辑中的草稿文本
const draft = ref(props.value);

// 是否配置了任一侧边界（决定是否显示上下箭头）
const hasBounds = computed(() => props.min !== undefined || props.max !== undefined);

// 覆盖框定位：左侧给手柄、右侧给箭头留出外扩宽度
const coverStyle = computed(() => {
    const padRight = hasBounds.value ? SPINNER_WIDTH : OVERLAY_PAD;
    const cover = coverAnchorRect(
        props.anchor,
        HANDLE_WIDTH,
        padRight,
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

// 当前草稿是否已到上界/下界（禁用对应箭头）
const atMax = computed(() => {
    const parsed = parseFiniteNumber(draft.value);
    return parsed !== null && props.max !== undefined && parsed >= props.max;
});
const atMin = computed(() => {
    const parsed = parseFiniteNumber(draft.value);
    return parsed !== null && props.min !== undefined && parsed <= props.min;
});

watch(draft, () => {
    // 用户重新输入后清掉上一轮的非法红底。
    invalid.value = false;
});

/**
 * 把草稿应用数值约束并返回文本形式；草稿非法时返回 null。
 *
 * @returns 约束后的数值文本；草稿不是数字时 null。
 */
function constrainedDraft(): string | null {
    const parsed = parseFiniteNumber(draft.value);
    if (parsed === null) {
        return null;
    }
    return String(constrainNumber(parsed, props.min, props.max, props.precision));
}

/**
 * 提交草稿：非法输入红底并保持打开（master：校验失败不关编辑器）。
 */
function commitDraft(): void {
    const constrained = constrainedDraft();
    if (constrained === null) {
        invalid.value = true;
        return;
    }
    invalid.value = false;
    emit('commit', constrained);
}

/**
 * 键盘处理：Enter 提交、Esc 取消。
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
    } else if (event.key === KEY_ARROW_UP || event.key === KEY_ARROW_DOWN) {
        // 方向键 ±1（Shift ±10）步进预览，提交仍走 Enter/点击外部。
        event.preventDefault();
        const direction = event.key === KEY_ARROW_UP ? STEP : -STEP;
        const magnitude = event.shiftKey === true ? ARROW_SHIFT_STEP : STEP;
        stepPreview(direction * magnitude);
    }
}

/**
 * 方向键步进：只更新草稿并实时预览，不落盘（提交交给 Enter/点击外部）。
 *
 * @param delta - 步进量（带方向）。
 */
function stepPreview(delta: number): void {
    const parsed = parseFiniteNumber(draft.value) ?? 0;
    draft.value = String(constrainNumber(parsed + delta, props.min, props.max, props.precision));
    emit('live-change', draft.value);
}

/**
 * 按下拖动手柄：记录起始纵坐标与起始值，指针捕获到手柄上， 拖动全程的 move/up 事件都会落在手柄元素上。
 *
 * @param event - 指针事件。
 */
function handleHandlePointerDown(event: PointerEvent): void {
    const parsed = parseFiniteNumber(draft.value) ?? 0;
    dragging.value = {startY: event.clientY, startValue: parsed};
    const target = event.currentTarget;
    if (target instanceof Element) {
        target.setPointerCapture(event.pointerId);
    }
    event.preventDefault();
}

/**
 * 拖动中：按像素累加 ±1（向上为加），实时回报 live-change。
 *
 * @param event - 指针事件。
 */
function handleHandlePointerMove(event: PointerEvent): void {
    const state = dragging.value;
    if (state === null) {
        return;
    }
    // 向上拖 dy 为负 → 增量取正；按整像素取整，±1/px。
    const delta = Math.round(state.startY - event.clientY);
    const value = constrainNumber(state.startValue + delta, props.min, props.max, props.precision);
    draft.value = String(value);
    emit('live-change', draft.value);
}

/**
 * 松手结束拖动：提交最终值。
 */
function endHandleDrag(): void {
    if (dragging.value === null) {
        return;
    }
    dragging.value = null;
    emit('commit', constrainedDraft() ?? props.value);
}

/**
 * 上下箭头：按 1 步进，实时回报并提交。
 *
 * @param direction - +1 加 / -1 减。
 */
function stepBy(direction: number): void {
    const parsed = parseFiniteNumber(draft.value) ?? 0;
    const value = constrainNumber(parsed + direction, props.min, props.max, props.precision);
    draft.value = String(value);
    emit('live-change', draft.value);
    emit('commit', draft.value);
}

/**
 * 全局指针按下：点击编辑器外部 = 草稿合法则提交，非法则回退关闭。
 *
 * @param event - 指针事件。
 */
function handleDocumentPointerDown(event: PointerEvent): void {
    const root = rootEl.value;
    if (root === null || (event.target instanceof Node && root.contains(event.target))) {
        return;
    }
    const constrained = constrainedDraft();
    if (constrained === null) {
        // 非法输入回退旧值：不改动字段，直接关闭。
        emit('cancel');
        return;
    }
    emit('commit', constrained);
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
/* 白色圆角小框：手柄 + 输入框 + 上下箭头，覆盖在槽位上 */
.field-number {
    position: fixed;
    z-index: var(--t-z-popover);
    display: flex;
    align-items: stretch;
    background: var(--t-ui-white);
    border-radius: var(--t-radius);
    box-shadow: var(--t-shadow-popover);
}

/* 左侧拖动手柄：两道斜刻线（master resize-handle.svg） */
.field-number__handle {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 18px;
    flex: none;
    color: var(--t-field-handle);
    cursor: ns-resize;
    touch-action: none;
}

.field-number__handle-icon {
    width: 14px;
    height: 14px;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
}

.field-number__input {
    min-width: 0;
    flex: 1;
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

.field-number__spinners {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 2px;
    width: 20px;
    flex: none;
    padding: 0 3px;
}

.field-number__spinner {
    display: flex;
    align-items: center;
    justify-content: center;
    height: 11px;
    padding: 0;
    color: var(--t-field-handle);
    background: transparent;
    border: none;
    cursor: pointer;

    &:disabled {
        opacity: 0.35;
        cursor: default;
    }
}

.field-number__chevron {
    width: 10px;
    height: 6px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.5;
    stroke-linecap: round;
    stroke-linejoin: round;
}
</style>

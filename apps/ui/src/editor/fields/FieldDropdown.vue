<template>
    <Teleport to="body">
        <div
            ref="rootEl"
            class="field-dropdown"
            :class="{'field-dropdown--flipped': flipped}"
            :style="panelStyle"
            tabindex="-1"
            role="listbox"
            @keydown="handleKeydown"
        >
            <button
                v-for="(option, index) in options"
                :key="option.value"
                type="button"
                role="option"
                class="field-dropdown__item"
                :class="{
                    'field-dropdown__item--active': index === activeIndex,
                    'field-dropdown__item--selected': option.value === value
                }"
                :aria-selected="option.value === value"
                @pointerenter="activeIndex = index"
                @click="choose(option.value)"
            >
                <svg
                    v-if="option.value === value"
                    class="field-dropdown__check"
                    viewBox="0 0 16 16"
                    aria-hidden="true"
                >
                    <path d="M6.5 11.5 L3 8 l1.3-1.3 L6.5 8.9 L11.7 3.7 L13 5 Z" />
                </svg>
                <span class="field-dropdown__label">{{ option.label }}</span>
            </button>
        </div>
    </Teleport>
</template>

<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';

import {placePanelNearAnchor, type AnchorRect} from './anchor';
import {fieldPalette} from './field-model';

// Enter 键名常量（KeyboardEvent.key）
const KEY_ENTER = 'Enter';
// Esc 键名常量（KeyboardEvent.key）
const KEY_ESCAPE = 'Escape';
// ↑ 键名常量（KeyboardEvent.key）
const KEY_UP = 'ArrowUp';
// ↓ 键名常量（KeyboardEvent.key）
const KEY_DOWN = 'ArrowDown';

// 根元素：判定「点击外部」用
const rootEl = ref<HTMLElement | null>(null);
// 键盘高亮项的下标（初始落在当前选中项上）
const activeIndex = ref(0);

const props = defineProps<{
    /**
     * 可选项列表。
     */
    options: readonly {value: string; label: string}[];
    /**
     * 当前选中的值。
     */
    value: string;
    /**
     * 槽位的视口矩形。
     */
    anchor: AnchorRect;
    /**
     * 面板底色（积木主色）；缺省读主题令牌 --t-block-motion。
     */
    accent?: string;
}>();

const emit = defineEmits<{
    /**
     * 选中某项（点击或 Enter）。
     */
    (e: 'select', value: string): void;
    /**
     * 关闭面板且不改动选中值（Esc / 点击外部）。
     */
    (e: 'close'): void;
}>();

// 面板摆放：面板高度按「项数 × 32px 行高 + 面板内边距」估算，足够定位翻转判断用
const placement = computed(() =>
    placePanelNearAnchor(
        props.anchor,
        panelWidth.value,
        props.options.length * ITEM_HEIGHT + PANEL_PADDING * 2,
        window.innerWidth,
        window.innerHeight
    )
);

// 是否翻到锚点上方
const flipped = computed(() => placement.value.flipped);

// 面板配色：底色用积木色，描边用同色相加深；缺省时走 CSS 令牌
const panelStyle = computed(() => {
    const palette = fieldPalette(props.accent, FIELD_ACCENT_TOKEN);
    const style: Record<string, string> = {
        left: `${placement.value.left}px`,
        top: `${placement.value.top}px`,
        '--field-arrow-left': `${placement.value.arrowOffset}px`
    };
    if (props.accent !== undefined) {
        style.background = palette.bg;
        style.borderColor = palette.border;
    }
    return style;
});

// 面板宽度：由最长选项文本估算（Blockly 菜单项右留白按 em 计算，逐项测宽开销大）
const panelWidth = computed(() => {
    const widest = props.options.reduce((max, option) => Math.max(max, option.label.length), 0);
    return Math.max(widest * CHAR_WIDTH + ITEM_TEXT_SPACING, MIN_PANEL_WIDTH);
});

/**
 * 选中并关闭：先 select 再 close，父级以 close 收尾。
 *
 * @param value - 选中的值。
 */
function choose(value: string): void {
    emit('select', value);
    emit('close');
}

/**
 * 键盘导航：↑/↓ 移动高亮（循环）、Enter 选中、Esc 关闭。
 *
 * @param event - 键盘事件。
 */
function handleKeydown(event: KeyboardEvent): void {
    if (event.key === KEY_DOWN) {
        event.preventDefault();
        activeIndex.value = (activeIndex.value + 1) % props.options.length;
    } else if (event.key === KEY_UP) {
        event.preventDefault();
        activeIndex.value = (activeIndex.value - 1 + props.options.length) % props.options.length;
    } else if (event.key === KEY_ENTER) {
        event.preventDefault();
        const option = props.options[activeIndex.value];
        if (option !== undefined) {
            choose(option.value);
        }
    } else if (event.key === KEY_ESCAPE) {
        event.preventDefault();
        emit('close');
    }
}

/**
 * 全局指针按下：点击面板外部 = 关闭且不改动选中值。
 *
 * @param event - 指针事件。
 */
function handleDocumentPointerDown(event: PointerEvent): void {
    const root = rootEl.value;
    if (root === null || (event.target instanceof Node && root.contains(event.target))) {
        return;
    }
    emit('close');
}

onMounted(() => {
    // 高亮初始落在当前选中项；找不到则落在第一项。
    const current = props.options.findIndex(option => option.value === props.value);
    activeIndex.value = current >= 0 ? current : 0;
    // 键盘焦点交给面板本体（↑/↓/Enter 直接生效）。
    rootEl.value?.focus();
    document.addEventListener('pointerdown', handleDocumentPointerDown, true);
});

onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', handleDocumentPointerDown, true);
});

// 菜单行高（px，master .blocklyMenuItem min-height 32）
const ITEM_HEIGHT = 32;
// 面板内边距（px，master .blocklyDropDownDiv padding 4）
const PANEL_PADDING = 4;
// 估算字宽（px）：13px 加粗中文按 13px 计
const CHAR_WIDTH = 13;
// 单项左右的固定留白（px）：左 28 + 右 7em(13px) + 圆角余量
const ITEM_TEXT_SPACING = 130;
// 面板最小宽度（px）
const MIN_PANEL_WIDTH = 120;
// 面板底色缺省时读取的令牌名
const FIELD_ACCENT_TOKEN = '--t-block-motion';
</script>

<style lang="scss" scoped>
/* DropDownDiv：白色（缺省令牌）圆角面板 + 顶部指向字段的小三角 + 投影 */
.field-dropdown {
    position: fixed;
    z-index: var(--t-z-popover);
    min-width: 120px;
    padding: var(--t-space-sm);
    font-family: var(--t-font-family);
    background: var(--t-motion-primary);
    border: 1px solid var(--t-motion-tertiary);
    border-radius: var(--t-radius);
    box-shadow: var(--t-shadow-popover);
    outline: none;

    /* 顶部小三角：旋转 45° 的正方形，压在字段上（z-index -1 藏进面板底色后）；
       绝对定位相对 padding box，故在 border-box 口径的 arrowOffset 上回补 1px 边框 */
    &::before {
        content: '';
        position: absolute;
        top: -8px;
        left: calc(var(--field-arrow-left, 0px) - 7px);
        width: 16px;
        height: 16px;
        background: inherit;
        border: inherit;
        border-width: 1px;
        transform: rotate(45deg);
        z-index: -1;
    }

    /* 翻转时三角挪到底部 */
    &--flipped::before {
        top: auto;
        bottom: -8px;
    }
}

.field-dropdown__item {
    position: relative;
    display: block;
    width: 100%;
    min-height: 32px;
    padding: var(--t-space-sm) 5.5em var(--t-space-sm) 28px;
    text-align: left;
    font-size: 13px;
    font-weight: 700;
    color: var(--t-ui-white);
    background: transparent;
    border: none;
    border-radius: var(--t-radius);
    cursor: pointer;
}

/* 高亮行：黑 20% 叠加（master menuHover），与真机 19 的深蓝选中行一致 */
.field-dropdown__item--active {
    background: var(--t-field-menu-hover);
}

.field-dropdown__check {
    position: absolute;
    top: 50%;
    left: 8px;
    width: 14px;
    height: 14px;
    transform: translateY(-50%);
    fill: var(--t-ui-white);
}

.field-dropdown__label {
    user-select: none;
}
</style>

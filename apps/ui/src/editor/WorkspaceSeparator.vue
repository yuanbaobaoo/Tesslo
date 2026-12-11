<script setup lang="ts">
import {ref, watch} from 'vue';

import {clampWidth} from './workspace-layout.ts';

/**
 * 键盘调整步长（px）：方向键一次移动 16px，Shift 加速到 64px。
 */
const KEYBOARD_STEP = 16;

const props = withDefaults(
    defineProps<{
        /**
         * 无障碍名称（本地化文案）。
         */
        label: string;
        /**
         * 所在边界：palette = 调色板与画布之间，code = 画布与代码列之间。
         */
        placement: 'palette' | 'code';
        /**
         * 与另一条分隔条共用同一条列边界（覆盖模式下面板盖满画布区）。
         */
        shared?: boolean;
        /**
         * 当前宽度（px）：用于拖拽起点。
         */
        value: number;
        /**
         * 宽度下限（px）。
         */
        min: number;
        /**
         * 宽度上限（px）。
         */
        max: number;
    }>(),
    {
        shared: false,
        min: 0,
        max: Number.POSITIVE_INFINITY
    }
);

const emit = defineEmits<{
    /**
     * 拖拽过程中上报新宽度：父级只写容器自定义属性，不要落响应式状态（编辑器组件很大，逐帧落状态会卡）。
     */
    (e: 'resize', value: number): void;
    /**
     * 拖拽结束上报最终宽度（父级落到状态并持久化）。
     */
    (e: 'commit', value: number): void;
}>();

// 是否正在拖拽（用于高亮与指针捕获状态）
const dragging = ref(false);
// 拖拽中对外展示的宽度（px）：父级在拖拽期间不落状态，这里自己跟手，aria-valuenow 才是准的
const currentValue = ref(props.value);
// 当前捕获的指针 id；null 表示没有拖拽在进行
let pointerId: number | null = null;
// 拖拽起点的指针横坐标（px）
let startX = 0;
// 拖拽起点的宽度（px）
let startValue = 0;
// 最近一次算出的宽度（px）：抬手时用它提交
let lastValue = 0;

// 父级改了宽度（非拖拽中）就同步过来。
watch(
    () => props.value,
    value => {
        if (!dragging.value) {
            currentValue.value = value;
        }
    }
);

/**
 * 位移换算成宽度增量：代码列在画布右侧，向左拖才是变宽，所以取反。
 *
 * @param delta - 指针横移量（px）。
 * @returns 宽度增量（px）。
 */
function deltaToWidth(delta: number): number {
    return props.placement === 'code' ? -delta : delta;
}

/**
 * 指针按下：开始一次拖拽并捕获指针（鼠标与触屏同一套 Pointer Events）。
 *
 * @param event - 指针事件。
 */
function onPointerDown(event: PointerEvent): void {
    // 鼠标只认左键；其它按键（右键菜单等）不启动拖拽。
    if (event.pointerType === 'mouse' && event.button !== 0) {
        return;
    }
    // 阻止默认行为：避免拖拽被当成文本选择或页面滚动。
    event.preventDefault();
    pointerId = event.pointerId;
    startX = event.clientX;
    startValue = props.value;
    lastValue = props.value;
    currentValue.value = props.value;
    dragging.value = true;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

/**
 * 指针移动：按位移换算新宽度并夹到合法区间。
 *
 * @param event - 指针事件。
 */
function onPointerMove(event: PointerEvent): void {
    if (!dragging.value || event.pointerId !== pointerId) {
        return;
    }
    lastValue = clampWidth(startValue + deltaToWidth(event.clientX - startX), props.min, props.max);
    currentValue.value = lastValue;
    emit('resize', lastValue);
}

/**
 * 指针抬起或取消：结束拖拽并把最终宽度交回状态层。
 *
 * @param event - 指针事件。
 */
function onPointerUp(event: PointerEvent): void {
    if (!dragging.value || event.pointerId !== pointerId) {
        return;
    }
    dragging.value = false;
    pointerId = null;
    emit('commit', lastValue);
}

/**
 * 键盘调整：左右方向键按步进改宽度，Home / End 到最小 / 最大。
 *
 * @param event - 键盘事件。
 */
function onKeyDown(event: KeyboardEvent): void {
    const step =
        (event.shiftKey ? KEYBOARD_STEP * 4 : KEYBOARD_STEP) *
        (props.placement === 'code' ? -1 : 1);
    let next: number | null = null;
    if (event.key === 'ArrowLeft') {
        next = clampWidth(props.value - step, props.min, props.max);
    } else if (event.key === 'ArrowRight') {
        next = clampWidth(props.value + step, props.min, props.max);
    } else if (event.key === 'Home') {
        next = props.min;
    } else if (event.key === 'End') {
        next = props.max;
    }
    if (next === null) {
        return;
    }
    event.preventDefault();
    currentValue.value = next;
    emit('resize', next);
    emit('commit', next);
}
</script>

<template>
    <div
        :class="[
            'workspace-separator',
            `workspace-separator--${props.placement}`,
            {'workspace-separator--shared': props.shared, 'workspace-separator--dragging': dragging}
        ]"
        role="separator"
        aria-orientation="vertical"
        :aria-label="props.label"
        :aria-valuenow="Math.round(currentValue)"
        :aria-valuemin="props.min"
        :aria-valuemax="props.max === Number.POSITIVE_INFINITY ? undefined : Math.round(props.max)"
        tabindex="0"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @keydown="onKeyDown"
    ></div>
</template>

<style lang="scss" scoped>
/* 分隔条：视觉是一条 1px 线，命中区比线宽得多（手指能抓住）。
   位置由父级栅格决定，宽度取自 --palette-track / --code-width。 */
.workspace-separator {
    /* 命中区总宽 */
    --workspace-separator-hit: 0.75rem;
    /* 命中区在线左侧 / 右侧各占多少：线落在列边界上，左侧只留 2px 压住边界线 */
    --workspace-separator-pad-left: 2px;
    --workspace-separator-pad-right: calc(var(--workspace-separator-hit) - 2px);

    position: absolute;
    top: 0;
    bottom: 0;
    /* 必须高于覆盖态代码面板（--t-z-popover），否则整条被面板盖住抓不到。 */
    z-index: calc(var(--t-z-popover) + 1);
    width: var(--workspace-separator-hit);
    background: transparent;
    cursor: col-resize;
    /* 浏览器不许用横向手势平移页面，否则拖拽会被滚动抢走。 */
    touch-action: none;
    user-select: none;

    /* 1px 视觉线：复用相邻列边框的颜色令牌，与原来的分割线同色。
       线的落位由各变体给出（整数像素，不落在半像素上免得发虚）。 */
    &::before {
        content: '';
        position: absolute;
        top: 0;
        bottom: 0;
        width: 1px;
        background: var(--t-ui-black-transparent);
    }

    /* 拖拽 / 聚焦时把线提亮，给出可拖动的视觉反馈。 */
    &:hover::before,
    &:focus-visible::before,
    &--dragging::before {
        background: var(--t-motion-primary);
    }

    &:focus-visible {
        outline: 2px solid var(--t-motion-primary);
        outline-offset: -1px;
    }
}

/* 调色板分隔条：左 = 调色板侧，右 = 画布侧。
   命中区主要铺在画布侧，调色板侧只留 2px：调色板右缘有 8px 滚动条，
   压太多就抓不住滚动条了。 */
.workspace-separator--palette {
    left: calc(3.75rem + var(--palette-track) - var(--workspace-separator-pad-left));
}

/* 视觉线占调色板右边框那 1px（与 .scratch-palette 的 border-right 重合）。 */
.workspace-separator--palette::before {
    left: calc(var(--workspace-separator-pad-left) - 1px);
}

/* 代码分隔条：左 = 画布侧，右 = 代码面板侧。 */
.workspace-separator--code {
    right: calc(var(--code-width) - var(--workspace-separator-pad-right));
}

/* 视觉线占代码面板左边框那 1px（与 .code-panel 的 border-left 重合）。 */
.workspace-separator--code::before {
    left: auto;
    right: calc(var(--workspace-separator-pad-right) - 1px);
}

/* 触屏模式：命中区放大到 3rem（B26 的独立触摸项下限 48px），
   手指不必精准按在 1px 线上。 */
.editor--touch .workspace-separator {
    --workspace-separator-hit: var(--t-touch-float);
}

/* 触屏 + 调色板分隔条：命中区铺在调色板一侧，画布左缘的积木不能因此抓不住。 */
.editor--touch .workspace-separator--palette {
    --workspace-separator-pad-left: calc(var(--workspace-separator-hit) - 2px);
    --workspace-separator-pad-right: 2px;
}

/* 触屏 + 与另一条分隔条共用同一条列边界：左半落在调色板上，居中好抓。 */
.editor--touch .workspace-separator--shared {
    --workspace-separator-pad-left: calc(var(--workspace-separator-hit) / 2);
    --workspace-separator-pad-right: calc(var(--workspace-separator-hit) / 2);
}
</style>

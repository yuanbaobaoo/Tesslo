<script setup lang="ts">
import {ref} from 'vue';

/**
 * 滑杆把手宽度（与官方 slider.css 的 HANDLE_WIDTH 一致，像素）。
 */
const HANDLE_WIDTH = 26;

const props = defineProps<{
    /**
     * 当前值（0..100）。
     */
    value: number;
    /**
     * 滑杆背景（CSS background 值，通常为渐变）。
     */
    background: string;
    /**
     * 无障碍标签。
     */
    label: string;
}>();

const emit = defineEmits<{
    input: [value: number];
    dragstart: [];
    dragend: [];
}>();

// 滑杆轨道 DOM（量宽度与指针捕获用）。
const track = ref<HTMLDivElement | null>(null);
// 拖拽中：按下后指针捕获到轨道。
const dragging = ref(false);

/**
 * 把指针 X 换算成 0..100 的滑杆值。
 *
 * @param clientX - 指针横坐标。
 * @returns 限位后的滑杆值。
 */
const valueFromClientX = (clientX: number): number => {
    const element = track.value;
    if (element === null) {
        return props.value;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width <= HANDLE_WIDTH) {
        return props.value;
    }
    // 官方口径：把手圆心在轨道两端各收进半个把手宽。
    const ratio = (clientX - rect.left - HANDLE_WIDTH / 2) / (rect.width - HANDLE_WIDTH);
    return Math.min(100, Math.max(0, ratio * 100));
};

/**
 * 按下：开始拖拽并直接跳到按点。
 *
 * @param event - 指针事件。
 */
const onPointerDown = (event: PointerEvent): void => {
    dragging.value = true;
    track.value?.setPointerCapture(event.pointerId);
    emit('dragstart');
    emit('input', valueFromClientX(event.clientX));
};

/**
 * 拖动：按指针位置更新值。
 *
 * @param event - 指针事件。
 */
const onPointerMove = (event: PointerEvent): void => {
    if (!dragging.value) {
        return;
    }
    emit('input', valueFromClientX(event.clientX));
};

/**
 * 抬起：结束拖拽。
 */
const onPointerUp = (): void => {
    if (!dragging.value) {
        return;
    }
    dragging.value = false;
    emit('dragend');
};
</script>

<template>
    <div
        ref="track"
        class="paint-slider"
        role="slider"
        :aria-label="props.label"
        :aria-valuemin="0"
        :aria-valuemax="100"
        :aria-valuenow="Math.round(props.value)"
        :style="{background: props.background}"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
    >
        <span
            class="paint-slider__handle"
            :class="{'paint-slider__handle--dragging': dragging}"
            :style="{left: `${(props.value / 100) * (100 - HANDLE_WIDTH)}%`}"
        />
    </div>
</template>

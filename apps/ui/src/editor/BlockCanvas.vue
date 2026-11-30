<script setup lang="ts">
// 积木工作区：只读渲染 Rust 布局结果。
//
// 几何全部来自 `packages/blocks` 的显示列表；本组件只把矩形/文本画成 SVG。
// 拖拽、吸附与调色板在后续迭代加。
import {computed} from 'vue';

import type {BlockElement} from '@tesslo/runtime';

const props = defineProps<{
    elements: readonly BlockElement[];
}>();

/** 0xRRGGBBAA → CSS 颜色。 */
const cssColor = (value: number): string => {
    const r = (value >>> 24) & 0xff;
    const g = (value >>> 16) & 0xff;
    const b = (value >>> 8) & 0xff;
    return `#${[r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
};

/** 画布范围（留 24 边距，最小 480×360）。 */
const bounds = computed(() => {
    let minX = 0;
    let minY = 0;
    let maxX = 480;
    let maxY = 360;
    for (const element of props.elements) {
        minX = Math.min(minX, element.x);
        minY = Math.min(minY, element.y);
        maxX = Math.max(maxX, element.x + element.w);
        maxY = Math.max(maxY, element.y + element.h);
    }
    return {
        x: minX - 24,
        y: minY - 24,
        width: maxX - minX + 48,
        height: maxY - minY + 48
    };
});

/** viewBox 字符串。 */
const viewBox = computed(() => `${bounds.value.x} ${bounds.value.y} ${bounds.value.width} ${bounds.value.height}`);
</script>

<template>
    <div class="block-canvas">
        <svg
            :viewBox="viewBox"
            :width="bounds.width"
            :height="bounds.height"
            xmlns="http://www.w3.org/2000/svg"
        >
            <g
                v-for="(element, index) in props.elements"
                :key="index"
            >
                <text
                    v-if="element.kind === 'text'"
                    :x="element.x"
                    :y="element.y"
                    :fill="cssColor(element.textColor)"
                    :font-size="element.fontSize"
                    dominant-baseline="hanging"
                >
                    {{ element.text }}
                </text>
                <template v-else>
                    <rect
                        :x="element.x"
                        :y="element.y"
                        :width="element.w"
                        :height="element.h"
                        :rx="element.kind === 'slot' ? 12 : 6"
                        :fill="cssColor(element.fill)"
                    />
                    <text
                        v-if="element.kind === 'slot' && element.text !== ''"
                        :x="element.x + 8"
                        :y="element.y + element.h / 2"
                        :fill="cssColor(element.textColor)"
                        :font-size="element.fontSize"
                        dominant-baseline="middle"
                    >
                        {{ element.text }}
                    </text>
                </template>
            </g>
        </svg>
    </div>
</template>

<script setup lang="ts">
// 积木预览：把 Rust 布局结果画成不可交互的 SVG，用于调色板。
import {computed} from 'vue';

import type {BlockElement} from '@tesslo/runtime';

const props = defineProps<{elements: readonly BlockElement[]}>();

/** 0xRRGGBBAA → CSS 颜色。 */
const cssColor = (value: number): string => {
    const r = (value >>> 24) & 0xff;
    const g = (value >>> 16) & 0xff;
    const b = (value >>> 8) & 0xff;
    return `#${[r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
};

const bounds = computed(() => {
    let maxX = 0;
    let maxY = 0;
    for (const element of props.elements) {
        maxX = Math.max(maxX, element.x + element.w);
        maxY = Math.max(maxY, element.y + element.h);
    }
    return {width: Math.max(1, maxX + 4), height: Math.max(1, maxY + 4)};
});

const viewBox = computed(() => `0 0 ${bounds.value.width} ${bounds.value.height}`);
</script>

<template>
    <svg
        class="block-preview"
        :viewBox="viewBox"
        :width="bounds.width"
        :height="bounds.height"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
    >
        <g
            v-for="(element, index) in elements"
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
</template>

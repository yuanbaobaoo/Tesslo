<script setup lang="ts">
// 积木预览：把 Rust 布局结果画成不可交互的 SVG，用于调色板。
import {computed} from 'vue';

import type {BlockElement} from '@tesslo/runtime';

import {blockPath, type BlockShape} from './block-shape';

const props = defineProps<{
    elements: readonly BlockElement[];
    hat?: boolean;
}>();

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

/** C 形块左竖梁。 */
interface Bar {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly fill: number;
}

const bars = computed<readonly Bar[]>(() => {
    const groups = new Map<string, BlockElement[]>();
    for (const element of props.elements) {
        if (element.kind !== 'block') continue;
        const list = groups.get(element.blockId) ?? [];
        list.push(element);
        groups.set(element.blockId, list);
    }
    const result: Bar[] = [];
    for (const list of groups.values()) {
        if (list.length < 2) continue;
        const [head, foot] = [...list].sort((left, right) => left.y - right.y);
        if (head === undefined || foot === undefined || foot.y <= head.y + head.h) continue;
        result.push({
            x: head.x,
            y: head.y + head.h,
            w: Math.min(16, head.w),
            h: foot.y - (head.y + head.h) + foot.h,
            fill: head.fill
        });
    }
    return result;
});

/**
 * 取积木轮廓类型。
 *
 * @param element - 积木元素。
 * @returns 轮廓。
 */
const shapeOf = (element: BlockElement): BlockShape => {
    // 开放 C 形（重复执行）的竖梁收尾：底部圆角、无凹槽。
    if (element.kind === 'c-open-foot') {
        return 'c-open-foot';
    }
    // 同一积木画了多段（头 + 底栏 / 头 + 竖梁收尾）即为 C 形。
    const siblings = props.elements
        .filter(item =>
            (item.kind === 'block' || item.kind === 'c-open-foot')
            && item.blockId === element.blockId
        )
        .sort((left, right) => left.y - right.y);
    if (siblings.length >= 2) {
        return siblings[0] === element ? 'c-head' : 'c-foot';
    }
    return props.hat === true ? 'hat' : 'stack';
};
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
        <rect
            v-for="(bar, index) in bars"
            :key="`bar-${index}`"
            :x="bar.x"
            :y="bar.y"
            :width="bar.w"
            :height="bar.h"
            :fill="cssColor(bar.fill)"
        />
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
                <path
                    v-if="element.kind === 'block'"
                    :d="blockPath(element.x, element.y, element.w, element.h, shapeOf(element))"
                    :fill="cssColor(element.fill)"
                />
                <rect
                    v-else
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

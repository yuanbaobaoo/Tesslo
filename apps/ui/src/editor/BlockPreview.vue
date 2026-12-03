<script setup lang="ts">
// 积木预览：把 Rust 布局结果画成不可交互的 SVG，用于调色板。
// 显示列表是内在单位，SVG 尺寸乘 ZOOM_BASE（0.675），与工作区同比例。
import {computed} from 'vue';

import type {BlockElement} from '@/engine';

import {ZOOM_BASE} from './workspace-model';

import {
    blockFillFallback,
    blockFillStyle,
    blockQuaternaryStyle,
    blockStrokeStyle,
    blockTextColorStyle
} from './block-color';
import {activeColorMode} from './preferences.ts';
import {
    blockIconSrc,
    blockPath,
    slotArrowPoints,
    slotRadius,
    BLOCK_BEAM_WIDTH,
    BLOCK_ICON_SEPARATOR_WIDTH,
    BLOCK_ICON_SIZE,
    type BlockShape
} from './block-shape';

const props = defineProps<{
    elements: readonly BlockElement[];
    hat?: boolean;
    reporter?: boolean;
    boolean?: boolean;
}>();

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

/**
 * C 形块左竖梁。
 */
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
            w: Math.min(BLOCK_BEAM_WIDTH, head.w),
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
function shapeOf(element: BlockElement): BlockShape {
    // 开放 C 形（重复执行）的竖梁收尾：底部圆角、无凹槽。
    if (element.kind === 'c-open-foot') {
        return 'c-open-foot';
    }
    // 报告器在调色板里画成胶囊 / 六边形；不影响工作区（报告器只能进槽位）。
    if (props.boolean === true) {
        return 'boolean';
    }
    if (props.reporter === true) {
        return 'reporter';
    }
    // 同一积木画了多段（头 + 底栏 / 头 + 竖梁收尾）即为 C 形。
    const siblings = props.elements
        .filter(
            item =>
                (item.kind === 'block' || item.kind === 'c-open-foot') &&
                item.blockId === element.blockId
        )
        .sort((left, right) => left.y - right.y);
    if (siblings.length >= 2) {
        return siblings[0] === element ? 'c-head' : 'c-foot';
    }
    return props.hat === true ? 'hat' : 'stack';
}

/**
 * 是否是颜色槽（字面量类型 9，值为 `#rrggbb`）。
 *
 * @param element - 积木元素。
 * @returns 颜色槽返回 true。
 */
function isColorSlot(element: BlockElement): boolean {
    return (
        element.kind === 'slot' && element.inputType === 9 && /^#[0-9a-f]{6}$/i.test(element.text)
    );
}

/**
 * 是否是选项菜单槽。
 *
 * @param element - 积木元素。
 * @returns 菜单槽返回 true。
 */
function isMenuSlot(element: BlockElement): boolean {
    return element.kind === 'slot' && element.inputKind === 'menu';
}

/**
 * 槽位底色的分色样式：文本/数字槽白底、菜单槽分类 quaternary、 报告器文字槽沿用 darken 近似（display list 只给拍平的文本）。
 *
 * @param element - 积木元素。
 * @returns CSS 颜色。
 */
function slotFillStyle(element: BlockElement): string {
    if (isMenuSlot(element)) {
        return blockQuaternaryStyle(element.fill);
    }
    if (element.inputKind === 'reporter') {
        return blockFillStyle(element.fill);
    }
    return 'var(--t-block-slot-bg)';
}

/**
 * 槽位文字颜色：文本/数字槽用深灰，菜单/报告器槽保持白字。
 *
 * @param element - 积木元素。
 * @returns CSS 颜色。
 */
function slotTextFill(element: BlockElement): string {
    if (element.inputKind === 'literal') {
        return 'var(--t-block-slot-text)';
    }
    // 菜单槽文字主题化（默认白、高对比黑）；其它槽位的默认白字也走
    // --t-block-text 令牌，否则高对比下会因直读 hex 留成白字。
    return isMenuSlot(element)
        ? 'var(--t-block-menu-text)'
        : blockTextColorStyle(element.textColor);
}

/**
 * 积木文字颜色：默认白字，高对比主题换黑字（--t-block-text 令牌）。
 *
 * @returns CSS 颜色。
 */
function blockTextFill(): string {
    return 'var(--t-block-text)';
}

/**
 * 积木本体的左侧图标地址（music/pen；无图标返回 null）。 高对比主题换 SVG 变体文件（CSS 改不了 `<image href>`）， 依赖 activeColorMode
 * 让图标随主题切换重渲染。
 *
 * @param element - 积木元素。
 * @returns 图标 URL 或 null。
 */
function iconSrcOf(element: BlockElement): string | null {
    if (element.kind !== 'block') {
        return null;
    }
    return blockIconSrc(element.icon, activeColorMode.value === 'high-contrast');
}
</script>

<template>
    <svg
        class="block-preview"
        :viewBox="viewBox"
        :width="bounds.width * ZOOM_BASE"
        :height="bounds.height * ZOOM_BASE"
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
            :fill="blockFillFallback(bar.fill)"
            :style="{fill: blockFillStyle(bar.fill)}"
        />
        <g v-for="(element, index) in elements" :key="index">
            <text
                v-if="element.kind === 'text'"
                :x="element.x"
                :y="element.y"
                :fill="blockTextFill()"
                :font-size="element.fontSize"
                dominant-baseline="hanging"
            >
                {{ element.text }}
            </text>
            <template v-else>
                <path
                    v-if="element.kind === 'block'"
                    :d="blockPath(element.x, element.y, element.w, element.h, shapeOf(element))"
                    :fill="blockFillFallback(element.fill)"
                    :stroke="blockStrokeStyle(element.fill)"
                    stroke-width="1"
                    vector-effect="non-scaling-stroke"
                    :style="{fill: blockFillStyle(element.fill)}"
                />
                <image
                    v-if="iconSrcOf(element) !== null"
                    :href="iconSrcOf(element) ?? undefined"
                    :x="element.x"
                    :y="element.y"
                    :width="BLOCK_ICON_SIZE"
                    :height="BLOCK_ICON_SIZE"
                />
                <rect
                    v-if="iconSrcOf(element) !== null"
                    :x="element.x + BLOCK_ICON_SIZE"
                    :y="element.y"
                    :width="BLOCK_ICON_SEPARATOR_WIDTH"
                    :height="BLOCK_ICON_SIZE"
                    :fill="blockStrokeStyle(element.fill)"
                />
                <rect
                    v-else
                    :x="element.x"
                    :y="element.y"
                    :width="element.w"
                    :height="element.h"
                    :rx="
                        element.kind === 'slot'
                            ? slotRadius(element.inputKind, element.h)
                            : element.kind === 'else-row'
                              ? 0
                              : 4
                    "
                    :fill="isColorSlot(element) ? element.text : blockFillFallback(element.fill)"
                    :style="
                        isColorSlot(element)
                            ? undefined
                            : {
                                  fill:
                                      element.kind === 'slot'
                                          ? slotFillStyle(element)
                                          : blockFillStyle(element.fill)
                              }
                    "
                />
                <polygon
                    v-if="isMenuSlot(element)"
                    :points="slotArrowPoints(element.x, element.y, element.w, element.h)"
                    :fill="'var(--t-block-menu-text)'"
                />
                <text
                    v-if="element.kind === 'slot' && element.text !== '' && !isColorSlot(element)"
                    :x="element.x + 8"
                    :y="element.y + element.h / 2"
                    :fill="slotTextFill(element)"
                    :font-size="element.fontSize"
                    dominant-baseline="middle"
                >
                    {{ element.text }}
                </text>
            </template>
        </g>
    </svg>
</template>

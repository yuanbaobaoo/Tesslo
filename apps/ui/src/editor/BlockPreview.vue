<script setup lang="ts">
// 积木预览：把 Rust 布局结果画成不可交互的 SVG，用于调色板。
// 显示列表是内在单位，SVG 尺寸乘 ZOOM_BASE（0.675），与工作区同比例。
import {computed} from 'vue';

import type {BlockElement} from '@/engine';

import {ZOOM_BASE} from './workspace-model';

import {
    blockFillFallback,
    blockFillStyle,
    blockSeparatorStyle,
    blockStrokeStyle
} from './block-color';
import {
    hasSlotArrow,
    isColorSlot,
    isGetterSlot,
    slotColourFill,
    slotFillStyle,
    slotRadiusOf,
    slotStrokeStyle,
    slotTextFill
} from './block-slot';
import {isBooleanSlotElement, type SlotAwareElement} from './block-check';
import {activeColorMode} from './preferences.ts';
import {
    blockIconSrc,
    blockImageFieldSrc,
    blockPath,
    hasBottomNotch,
    slotArrowRect,
    slotArrowSrc,
    slotHexPath,
    slotTextOffset,
    BLOCK_BEAM_WIDTH,
    BLOCK_ELEMENT_GAP,
    BLOCK_ICON_ROW_TOP,
    BLOCK_ICON_SEPARATOR_WIDTH,
    BLOCK_ICON_SIZE,
    BLOCK_ICON_TOP_OFFSET,
    BLOCK_ROW_PADDING,
    BLOCK_NOTCH_DEPTH,
    type BlockShape
} from './block-shape';

const props = defineProps<{
    elements: readonly SlotAwareElement[];
    hat?: boolean;
    reporter?: boolean;
    boolean?: boolean;
}>();

// 预览四周的对称留白（内在单位）：块不贴 SVG 左上角。
const PREVIEW_PADDING = 4;

/**
 * 预览盒的绘制外框。
 *
 * 按**实际绘制几何**取上下界：块的底部凸榫画在块底沿之下，也要算进来； 元素坐标可能有负值（工作区里块摆在原点左侧），所以上下界都取。
 */
const bounds = computed(() => {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const element of props.elements) {
        minX = Math.min(minX, element.x);
        minY = Math.min(minY, element.y);
        maxX = Math.max(maxX, element.x + element.w);
        maxY = Math.max(maxY, element.y + element.h);
        // 底部凸榫在块底沿之下 8（内在单位），绘制外框要把它算进去，
        // 否则 SVG 盒比真实外形矮，凸榫会溢出盒外。
        if (element.kind === 'block' && hasBottomNotch(shapeOf(element))) {
            maxY = Math.max(maxY, element.y + element.h + BLOCK_NOTCH_DEPTH);
        }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(minY)) {
        return {minX: 0, minY: 0, width: 1, height: 1};
    }
    return {
        minX: minX - PREVIEW_PADDING,
        minY: minY - PREVIEW_PADDING,
        width: maxX - minX + PREVIEW_PADDING * 2,
        height: maxY - minY + PREVIEW_PADDING * 2
    };
});

const viewBox = computed(
    () => `${bounds.value.minX} ${bounds.value.minY} ${bounds.value.width} ${bounds.value.height}`
);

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
    // 显示列表带形状字段（Rust 布局按积木规格写入）：按形状判定，
    // 布尔块画六边形、报告器画胶囊、C 形块画连续路径。
    if (element.shape !== '') {
        return element.shape;
    }
    // 兜底：形状字段缺失时按调色板条目的类别推断。
    if (props.boolean === true) {
        return 'boolean';
    }
    if (props.reporter === true) {
        return 'reporter';
    }
    return props.hat === true ? 'hat' : 'stack';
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

/**
 * 图片字段的资源地址（上游 `field_image` 的 `src` 文件名；无对应资源返回 null）。
 *
 * @param id - 显示列表里图片字段元素存的图片 id。
 * @returns 图片 URL 或 null。
 */
function imageFieldSrc(id: string): string | null {
    return blockImageFieldSrc(id, activeColorMode.value === 'high-contrast');
}

/**
 * 下拉箭头图片的属性：上游 zelos 的 SVG 资源（高对比主题换黑色变体）。
 *
 * @param element - 积木元素。
 * @returns SVG `<image>` 的属性。
 */
function slotArrowAttrs(element: BlockElement): {
    href: string;
    x: number;
    y: number;
    width: number;
    height: number;
} {
    const rect = slotArrowRect(element.x, element.y, element.w, element.h, element.inputKind);
    return {href: slotArrowSrc(), ...rect};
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
            <!-- 图片字段（上游 field_image）：按元素给的 24 × 24 位置画，不画分隔线。 -->
            <image
                v-else-if="element.kind === 'image-field'"
                :href="imageFieldSrc(element.text) ?? undefined"
                :x="element.x"
                :y="element.y"
                :width="element.w"
                :height="element.h"
            />
            <template v-else>
                <path
                    v-if="element.kind === 'block'"
                    :d="
                        blockPath(
                            element.x,
                            element.y,
                            element.w,
                            element.h,
                            shapeOf(element),
                            element.cavities
                        )
                    "
                    :fill="blockFillFallback(element.fill)"
                    :stroke="blockStrokeStyle(element.fill)"
                    stroke-width="1"
                    vector-effect="non-scaling-stroke"
                    :style="{fill: blockFillStyle(element.fill)}"
                />
                <!-- 扩展块图标与分隔线是行内元素（上游 `args0` 的 `field_image`
                     与 `field_vertical_separator`）：图标落在行内容起点（块左缘 +
                     `BLOCK_ROW_PADDING`），分隔线在图标右侧一个行内间距处；纵向两者
                     都落在图标行里（行顶 = 块顶 + `BLOCK_ICON_ROW_TOP`）。 -->
                <image
                    v-if="iconSrcOf(element) !== null"
                    :href="iconSrcOf(element) ?? undefined"
                    :x="element.x + BLOCK_ROW_PADDING"
                    :y="element.y + BLOCK_ICON_ROW_TOP + BLOCK_ICON_TOP_OFFSET"
                    :width="BLOCK_ICON_SIZE"
                    :height="BLOCK_ICON_SIZE"
                />
                <rect
                    v-if="iconSrcOf(element) !== null"
                    :x="element.x + BLOCK_ROW_PADDING + BLOCK_ICON_SIZE + BLOCK_ELEMENT_GAP"
                    :y="element.y + BLOCK_ICON_ROW_TOP"
                    :width="BLOCK_ICON_SEPARATOR_WIDTH"
                    :height="BLOCK_ICON_SIZE"
                    :fill="blockSeparatorStyle(element.fill)"
                />
                <!-- 声明了 Boolean 检查的空槽画六边形（上游 zelos makeHexagonal）。 -->
                <path
                    v-else-if="isBooleanSlotElement(element)"
                    :d="slotHexPath(element.x, element.y, element.w, element.h)"
                    :fill="blockFillFallback(element.fill)"
                    :stroke="slotStrokeStyle(element)"
                    stroke-width="1"
                    :style="{fill: slotFillStyle(element)}"
                />
                <!-- 只有需要底色的元素才铺矩形：积木本体的轮廓由 blockPath()
                     独占，否则矩形会盖掉凹口与圆角。 -->
                <rect
                    v-else-if="element.kind !== 'block' && !isGetterSlot(element)"
                    :x="element.x"
                    :y="element.y"
                    :width="element.w"
                    :height="element.h"
                    :rx="
                        element.kind === 'slot'
                            ? slotRadiusOf(element)
                            : element.kind === 'else-row'
                              ? 0
                              : 4
                    "
                    :fill="
                        isColorSlot(element)
                            ? slotColourFill(element)
                            : blockFillFallback(element.fill)
                    "
                    :stroke="element.kind === 'slot' ? slotStrokeStyle(element) : 'none'"
                    stroke-width="1"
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
                <image v-if="hasSlotArrow(element)" v-bind="slotArrowAttrs(element)" />
                <text
                    v-if="element.kind === 'slot' && element.text !== '' && !isColorSlot(element)"
                    :x="element.x + slotTextOffset(element.inputKind)"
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

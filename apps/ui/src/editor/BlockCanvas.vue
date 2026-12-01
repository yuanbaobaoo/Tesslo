<script setup lang="ts">
// 积木工作区：渲染 Rust 布局结果，并支持拖动整段脚本。
//
// 拖拽只改脚本顶层块的 `(x, y)`；吸附/插入到其它堆叠在后续迭代加。
import {computed, ref} from 'vue';

import type {BlockElement} from '@tesslo/runtime';

import {blockPath, type BlockShape} from './block-shape';

const props = defineProps<{
    elements: readonly BlockElement[];
    selectedBlockId?: string;
    hatBlockIds?: ReadonlySet<string>;
}>();

const emit = defineEmits<{
    'move-script': [scriptId: string, x: number, y: number];
    'insert-script': [scriptId: string, blockId: string, role: 'next' | 'substack' | 'before'];
    'select-block': [blockId: string, scriptId: string, x: number, y: number];
    'select-slot': [
        slot: {
            blockId: string;
            input: string;
            kind: 'literal' | 'menu' | 'reporter' | '';
            text: string;
            inputType: number;
            childBlockId: string;
        }
    ];
    'clear-selection': [];
}>();

/**
 * 吸附目标：连接点所属积木与类型。
 */
interface ConnectorTarget {
    readonly blockId: string;
    readonly role: 'next' | 'substack' | 'before';
    readonly x: number;
    readonly y: number;
    readonly width: number;
}

// 当前拖拽状态；null 表示没在拖
const drag = ref<{
    scriptId: string;
    originX: number;
    originY: number;
    startX: number;
    startY: number;
    blockId: string;
    hitX: number;
    hitY: number;
    dx: number;
    dy: number;
    target: ConnectorTarget | null;
} | null>(null);
// SVG 根节点（坐标换算用）
const svg = ref<SVGSVGElement | null>(null);
// 滚动容器（空白处拖动平移用）
const container = ref<HTMLDivElement | null>(null);
// 平移状态；null 表示没在平移
const pan = ref<{startX: number; startY: number; left: number; top: number} | null>(null);

/**
 * 0xRRGGBBAA → CSS 颜色。
 */
const cssColor = (value: number): string => {
    const r = (value >>> 24) & 0xff;
    const g = (value >>> 16) & 0xff;
    const b = (value >>> 8) & 0xff;
    return `#${[r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('')}`;
};

/**
 * 画布范围（留 24 边距，最小 480×360）。
 */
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

/**
 * ViewBox 字符串。
 */
const viewBox = computed(
    () => `${bounds.value.x} ${bounds.value.y} ${bounds.value.width} ${bounds.value.height}`
);

/**
 * 拖拽时给匹配脚本的所有元素加位移。
 */
const rendered = computed<readonly BlockElement[]>(() => {
    const state = drag.value;
    if (state === null) {
        return props.elements;
    }
    return props.elements.map(element =>
        element.scriptId === state.scriptId
            ? {...element, x: element.x + state.dx, y: element.y + state.dy}
            : element
    );
});

/**
 * 找离指针最近的连接点（排除正在拖的脚本自身）。
 *
 * @param x - 工作区 X。
 * @param y - 工作区 Y。
 * @param scriptId - 正在拖的脚本。
 * @returns 连接点；阈值内没有为 null。
 */
const nearestConnector = (x: number, y: number, scriptId: string): ConnectorTarget | null => {
    let best: ConnectorTarget | null = null;
    let bestDistance = 36;
    for (const element of props.elements) {
        if (element.scriptId === scriptId) {
            continue;
        }
        let role: 'next' | 'substack';
        if (element.kind === 'next-connector') {
            role = 'next';
        } else if (element.kind === 'substack-connector') {
            role = 'substack';
        } else {
            continue;
        }
        const distance = Math.hypot(element.x - x, element.y - y);
        if (distance < bestDistance) {
            bestDistance = distance;
            best = {blockId: element.text, role, x: element.x, y: element.y, width: 0};
        }
    }
    return best;
};

/**
 * 积木本体元素（含开放 C 形的竖梁收尾）。
 */
const isBlockBody = (element: BlockElement): boolean =>
    element.kind === 'block' || element.kind === 'c-open-foot';

/**
 * 当前选中积木的外框。
 */
const selectedBounds = computed(() => {
    const id = props.selectedBlockId;
    if (id === undefined || id === '') {
        return null;
    }
    const blocks = props.elements.filter(element => isBlockBody(element) && element.blockId === id);
    if (blocks.length === 0) {
        return null;
    }
    const minX = Math.min(...blocks.map(element => element.x));
    const minY = Math.min(...blocks.map(element => element.y));
    const maxX = Math.max(...blocks.map(element => element.x + element.w));
    const maxY = Math.max(...blocks.map(element => element.y + element.h));
    return {x: minX - 3, y: minY - 3, width: maxX - minX + 6, height: maxY - minY + 6};
});

/**
 * 指针下的积木（用于“插到它前面”）。
 *
 * @param x - 工作区 X。
 * @param y - 工作区 Y。
 * @param scriptId - 正在拖的脚本。
 * @returns 目标；没有为 null。
 */
const blockBefore = (x: number, y: number, scriptId: string): ConnectorTarget | null => {
    for (const element of [...props.elements].reverse()) {
        if (element.kind !== 'block' || element.scriptId === scriptId || element.scriptId === '') {
            continue;
        }
        if (
            x >= element.x &&
            x <= element.x + element.w &&
            y >= element.y &&
            y <= element.y + element.h
        ) {
            return {
                blockId: element.blockId,
                role: 'before',
                x: element.x,
                y: element.y,
                width: element.w
            };
        }
    }
    return null;
};

/**
 * 屏幕坐标 → 工作区坐标。
 */
const pointOf = (event: PointerEvent): {x: number; y: number} => {
    const element = svg.value;
    const matrix = element?.getScreenCTM();
    if (element === null || matrix == null) {
        return {x: 0, y: 0};
    }
    const point = element.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const local = point.matrixTransform(matrix.inverse());
    return {x: local.x, y: local.y};
};

/**
 * 命中一个积木元素。
 */
const hitTest = (x: number, y: number): BlockElement | undefined =>
    [...props.elements]
        .reverse()
        .find(
            element =>
                isBlockBody(element) &&
                element.scriptId !== '' &&
                x >= element.x &&
                x <= element.x + element.w &&
                y >= element.y &&
                y <= element.y + element.h
        );

/**
 * 按下：开始拖动整段脚本。
 */
const onPointerDown = (event: PointerEvent): void => {
    const point = pointOf(event);
    // 槽位优先：点输入直接进入编辑，不触发拖拽。
    const slot = [...props.elements]
        .reverse()
        .find(
            element =>
                element.kind === 'slot' &&
                point.x >= element.x &&
                point.x <= element.x + element.w &&
                point.y >= element.y &&
                point.y <= element.y + element.h
        );
    if (slot !== undefined) {
        emit('select-slot', {
            blockId: slot.blockId,
            input: slot.input,
            kind: slot.inputKind,
            text: slot.text,
            inputType: slot.inputType,
            childBlockId: slot.inputBlockId
        });
        return;
    }
    const hit = hitTest(point.x, point.y);
    if (hit === undefined) {
        // 空白处拖动 = 平移画布（触摸设备没有滚轮）。
        emit('clear-selection');
        const element = container.value;
        if (element !== null) {
            pan.value = {
                startX: event.clientX,
                startY: event.clientY,
                left: element.scrollLeft,
                top: element.scrollTop
            };
            svg.value?.setPointerCapture(event.pointerId);
            event.preventDefault();
        }
        return;
    }
    const scriptElements = props.elements.filter(
        element => element.kind === 'block' && element.scriptId === hit.scriptId
    );
    const originX = Math.min(...scriptElements.map(element => element.x));
    const originY = Math.min(...scriptElements.map(element => element.y));
    drag.value = {
        scriptId: hit.scriptId,
        originX,
        originY,
        blockId: hit.blockId,
        hitX: hit.x,
        hitY: hit.y,
        startX: point.x,
        startY: point.y,
        dx: 0,
        dy: 0,
        target: null
    };
    svg.value?.setPointerCapture(event.pointerId);
    event.preventDefault();
};

/**
 * 移动：更新预览位移。
 */
const onPointerMove = (event: PointerEvent): void => {
    const panning = pan.value;
    if (panning !== null) {
        const element = container.value;
        if (element !== null) {
            element.scrollLeft = panning.left - (event.clientX - panning.startX);
            element.scrollTop = panning.top - (event.clientY - panning.startY);
        }
        return;
    }
    const state = drag.value;
    if (state === null) {
        return;
    }
    const point = pointOf(event);
    state.dx = point.x - state.startX;
    state.dy = point.y - state.startY;
    state.target =
        nearestConnector(point.x, point.y, state.scriptId) ??
        blockBefore(point.x, point.y, state.scriptId);
};

/**
 * 抬起：位移足够时提交。
 */
const onPointerUp = (event: PointerEvent): void => {
    if (pan.value !== null) {
        pan.value = null;
        svg.value?.releasePointerCapture(event.pointerId);
        return;
    }
    const state = drag.value;
    if (state === null) {
        return;
    }
    drag.value = null;
    svg.value?.releasePointerCapture(event.pointerId);
    if (state.target !== null) {
        emit('insert-script', state.scriptId, state.target.blockId, state.target.role);
        return;
    }
    if (Math.abs(state.dx) < 3 && Math.abs(state.dy) < 3) {
        emit('select-block', state.blockId, state.scriptId, state.hitX, state.hitY);
        return;
    }
    emit(
        'move-script',
        state.scriptId,
        Math.round(state.originX + state.dx),
        Math.round(state.originY + state.dy)
    );
};
/**
 * C 形块竖向连接条。
 */
interface Decoration {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
    readonly fill: number;
}

/**
 * 按 blockId 分组后补 C 形左竖梁，并记录头/底栏。
 */
const decorations = computed<readonly Decoration[]>(() => {
    const groups = new Map<string, BlockElement[]>();
    for (const element of props.elements) {
        if (element.kind !== 'block') {
            continue;
        }
        const list = groups.get(element.blockId) ?? [];
        list.push(element);
        groups.set(element.blockId, list);
    }
    const bars: Decoration[] = [];
    for (const list of groups.values()) {
        if (list.length < 2) {
            continue;
        }
        const [head, foot] = [...list].sort((left, right) => left.y - right.y);
        if (head === undefined || foot === undefined || foot.y <= head.y + head.h) {
            continue;
        }
        bars.push({
            x: head.x,
            y: head.y + head.h,
            w: Math.min(16, head.w),
            h: foot.y - (head.y + head.h) + foot.h,
            fill: head.fill
        });
    }
    return bars;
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
        .filter(
            item =>
                (item.kind === 'block' || item.kind === 'c-open-foot') &&
                item.blockId === element.blockId
        )
        .sort((left, right) => left.y - right.y);
    if (siblings.length >= 2) {
        return siblings[0] === element ? 'c-head' : 'c-foot';
    }
    return props.hatBlockIds?.has(element.blockId) === true ? 'hat' : 'stack';
};
</script>

<template>
    <div ref="container" class="block-canvas">
        <svg
            ref="svg"
            :viewBox="viewBox"
            :width="bounds.width"
            :height="bounds.height"
            xmlns="http://www.w3.org/2000/svg"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerUp"
        >
            <rect
                v-for="(bar, index) in decorations"
                :key="`bar-${index}`"
                :x="bar.x"
                :y="bar.y"
                :width="bar.w"
                :height="bar.h"
                :fill="cssColor(bar.fill)"
            />
            <g
                v-for="(element, index) in rendered"
                :key="index"
                :data-script="element.scriptId"
                :data-block="element.blockId"
                :data-kind="element.kind"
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
            <rect
                v-if="selectedBounds !== null"
                :x="selectedBounds.x"
                :y="selectedBounds.y"
                :width="selectedBounds.width"
                :height="selectedBounds.height"
                rx="8"
                class="block-canvas__selection"
            />
            <circle
                v-if="drag !== null && drag.target !== null && drag.target.role !== 'before'"
                :cx="drag.target.x"
                :cy="drag.target.y"
                r="9"
                class="block-canvas__drop"
            />
            <line
                v-else-if="drag !== null && drag.target !== null"
                :x1="drag.target.x"
                :x2="drag.target.x + drag.target.width"
                :y1="drag.target.y"
                :y2="drag.target.y"
                class="block-canvas__insert"
            />
        </svg>
    </div>
</template>

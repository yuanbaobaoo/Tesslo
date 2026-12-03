<script setup lang="ts">
import {onBeforeUnmount, onMounted, ref, watch} from 'vue';

import {readTokenColor} from '../../../styles/token-color.ts';
import {canvasPointFromClient} from './coordinates.ts';
import {HELPER_ATTRIBUTE, type Selection, type UndoStack, type VectorDocument} from './document.ts';
import {
    applyToBBox,
    ARTBOARD_CENTER,
    parseTransformMatrix,
    unionBBox,
    type BBox,
    type Vec2
} from './geometry.ts';
import type {
    VectorKeyEvent,
    VectorPointerEvent,
    VectorTool,
    VectorToolContext
} from './tools/types.ts';
import type {GradientType} from './gradient.ts';

/**
 * SVG 命名空间（辅助层元素创建用；与 document.ts 一致）。
 */
const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

/**
 * 辅助层分组标记值：选中框层（本组件维护）。
 */
const SELECTION_LAYER_FLAG = 'selection';

/**
 * 辅助层分组标记值：手柄层挂载点（选择/变形工具的手柄挂这里）。
 */
const HANDLES_LAYER_FLAG = 'handles';

/**
 * 辅助层分组标记值：旋转中心标记层（十字标记，画在叠加物最上层）。
 */
const CENTER_LAYER_FLAG = 'center';

/**
 * 中心标记命中/拖拽半径（画板单位；master 十字标记视觉宽约 16，命中圈略大便于抓取）。
 */
const CENTER_MARKER_HIT_RADIUS = 12;

/**
 * 中心标记十字半长（画板单位；master CROSSHAIR_SIZE=16 按其 bounds≈20 缩放后十字半长 5.6）。
 */
const CENTER_MARKER_CROSS_HALF = 5.6;

/**
 * 中心标记中心圈半径（画板单位；master 圆 r=5.5 × 0.8 缩放）。
 */
const CENTER_MARKER_RING_RADIUS = 4.4;

/**
 * 中心标记白色线宽（画板单位；master 白 6 × 0.8）。
 */
const CENTER_MARKER_WHITE_WIDTH = 4.8;

/**
 * 中心标记黑色线宽（画板单位；master 黑 2 × 0.8）。
 */
const CENTER_MARKER_BLACK_WIDTH = 1.6;

/**
 * 中心标记整组不透明度（master CROSSHAIR_FULL_OPACITY = 0.75）。
 */
const CENTER_MARKER_OPACITY = 0.75;

/**
 * 选中框描边宽（屏幕像素；vector-effect 固定不随缩放）。
 */
const SELECTION_BOX_STROKE_WIDTH = 1;

/**
 * 画板宽（SVG viewBox 单位；与 VectorDocument 一致）。
 */
const ARTBOARD_WIDTH = 480;

/**
 * 画板高。
 */
const ARTBOARD_HEIGHT = 360;

const props = defineProps<{
    /**
     * 矢量文档（root 由本组件挂载渲染）。
     */
    doc: VectorDocument;
    /**
     * 当前激活工具。
     */
    activeTool: VectorTool;
    /**
     * 选中集（与父组件共享实例）。
     */
    selection: Selection;
    /**
     * 撤销栈（与父组件共享实例）。
     */
    undo: UndoStack;
    /**
     * 当前填充色（null = 无填充）。
     */
    fillColor: string | null;
    /**
     * 渐变次色（null = 透明；仅 fillGradientType 非 solid 时参与落色）。
     */
    fillColor2: string | null;
    /**
     * 当前填充渐变类型（solid 走纯色路径）。
     */
    fillGradientType: GradientType;
    /**
     * 当前轮廓色（null = 无描边）。
     */
    strokeColor: string | null;
    /**
     * 轮廓渐变次色（null = 透明；仅 strokeGradientType 非 solid 时参与落色）。
     */
    strokeColor2: string | null;
    /**
     * 当前轮廓渐变类型（solid 走纯色路径）。
     */
    strokeGradientType: GradientType;
    /**
     * 描边宽度（画板单位）。
     */
    strokeWidth: number;
    /**
     * 旋转中心（画板坐标；缺省画板中心，拖动标记后 emit set-rotation-center）。
     */
    rotationCenter?: Vec2;
}>();

const emit = defineEmits<{
    /**
     * 工具产生了文档改动（父组件排程自动提交）。
     */
    commit: [];
    /**
     * 旋转中心标记拖动落定（载荷为画板坐标；与位图画布同名事件同口径）。
     */
    'set-rotation-center': [x: number, y: number];
}>();

// 画布宿主（doc.root 挂载点；指针事件挂它）。
const host = ref<HTMLDivElement | null>(null);

// 工具上下文（非响应式：文档/撤销栈是类实例，颜色经 getter 转发 props）。
let context: VectorToolContext | null = null;

// 辅助层与子层（挂进 doc.root，随 viewBox 变换，坐标即画板单位）。
let helperLayer: SVGGElement | null = null;
let selectionLayer: SVGGElement | null = null;
let handlesLayer: SVGGElement | null = null;
let centerLayer: SVGGElement | null = null;

// 选中框元素（render 时更新属性，避免每帧重建节点）。
let selectionBox: SVGRectElement | null = null;

// 当前挂载的文档引用（detach 时摘除它而非 props.doc，修复换文档旧 root 残留）。
let mountedDoc: VectorDocument | null = null;

// 旋转中心（拖动时的本地工作值；prop 传入时随 watch 同步）。
let centerValue: Vec2 = [...ARTBOARD_CENTER] as Vec2;

// 中心标记拖拽会话（进行中不把指针事件转发给工具）。
let centerDragging = false;

/**
 * 选中集的画板包围盒：逐项 getBBox × 自身 transform 再并集。 旋转图元取变换后 AABB（spike-1 坑：手柄框必须按变换后 bbox 重算）。
 *
 * @returns 并集包围盒；无选中项为 null。
 */
function selectionBBox(): BBox | null {
    let union: BBox | null = null;
    for (const id of props.selection.ids()) {
        const item = props.doc.getItem(id);
        if (item === null) {
            continue;
        }
        const measurable = item as SVGGraphicsElement;
        if (typeof measurable.getBBox !== 'function') {
            continue;
        }
        const raw = measurable.getBBox();
        const local: BBox = {
            minX: raw.x,
            minY: raw.y,
            maxX: raw.x + raw.width,
            maxY: raw.y + raw.height
        };
        const matrix = parseTransformMatrix(item.getAttribute('transform'));
        union = unionBBox(union, applyToBBox(matrix, local));
    }
    return union;
}

/**
 * 重绘选中框与中心标记（工具与父组件共用的叠加层刷新入口；由 defineExpose 暴露）。 末尾通知当前工具重绘自己的叠加物（VectorTool.onRender，P3b）。
 */
function render(): void {
    if (selectionLayer !== null && selectionBox !== null) {
        const box = selectionBBox();
        if (box === null || props.selection.isEmpty) {
            selectionBox.setAttribute('visibility', 'hidden');
        } else {
            selectionBox.setAttribute('visibility', 'visible');
            selectionBox.setAttribute('x', String(box.minX));
            selectionBox.setAttribute('y', String(box.minY));
            selectionBox.setAttribute('width', String(box.maxX - box.minX));
            selectionBox.setAttribute('height', String(box.maxY - box.minY));
        }
    }
    drawCenterMarker();
    props.activeTool.onRender?.();
}

defineExpose({render});

/**
 * 指针事件 → 画板坐标快照；画布未布局时返回 null。
 *
 * @param event - DOM 指针事件。
 * @returns 画板坐标事件快照；null 表示画布未就绪。
 */
function toPointerEvent(event: PointerEvent): VectorPointerEvent | null {
    const element = host.value;
    if (element === null) {
        return null;
    }
    const rect = element.getBoundingClientRect();
    const point = canvasPointFromClient(
        event.clientX,
        event.clientY,
        rect,
        ARTBOARD_WIDTH,
        ARTBOARD_HEIGHT
    );
    if (point === null) {
        return null;
    }
    return {
        point,
        shift: event.shiftKey,
        alt: event.altKey,
        ctrl: event.ctrlKey || event.metaKey,
        buttons: event.buttons
    };
}

/**
 * 画布按下：中心标记命中优先（拖中心不转发工具），其余转发工具 （捕获指针保证拖出画布仍收到 move/up）。
 *
 * @param event - DOM 指针事件。
 */
function onPointerDown(event: PointerEvent): void {
    const translated = toPointerEvent(event);
    if (translated === null) {
        return;
    }
    if (hitsCenterMarker(translated.point)) {
        centerDragging = true;
        host.value?.focus();
        try {
            host.value?.setPointerCapture(event.pointerId);
        } catch {
            // 合成事件或指针已释放时没有活动指针：捕获失败可安全忽略。
        }
        return;
    }
    if (!props.activeTool.isAvailable()) {
        return;
    }
    host.value?.focus();
    try {
        host.value?.setPointerCapture(event.pointerId);
    } catch {
        // 合成事件或指针已释放时没有活动指针：捕获失败可安全忽略。
    }
    props.activeTool.onPointerDown?.(translated);
}

/**
 * 画布移动：中心标记拖拽中更新其位置，其余转发工具。
 *
 * @param event - DOM 指针事件。
 */
function onPointerMove(event: PointerEvent): void {
    const translated = toPointerEvent(event);
    if (translated === null) {
        return;
    }
    if (centerDragging) {
        centerValue = [...translated.point] as Vec2;
        drawCenterMarker();
        return;
    }
    props.activeTool.onPointerMove?.(translated);
}

/**
 * 画布抬起/取消：中心标记拖拽落定 emit 画板坐标，其余转发工具。
 *
 * @param event - DOM 指针事件。
 */
function onPointerUp(event: PointerEvent): void {
    const translated = toPointerEvent(event);
    if (centerDragging) {
        centerDragging = false;
        const target: Vec2 = translated === null ? centerValue : translated.point;
        const x = Math.min(ARTBOARD_WIDTH, Math.max(0, Math.round(target[0])));
        const y = Math.min(ARTBOARD_HEIGHT, Math.max(0, Math.round(target[1])));
        centerValue = [x, y];
        drawCenterMarker();
        emit('set-rotation-center', x, y);
        return;
    }
    if (translated !== null) {
        props.activeTool.onPointerUp?.(translated);
    }
}

/**
 * 画布键盘：转发工具（输入框内的按键不归画布）。
 *
 * @param event - DOM 键盘事件。
 */
function onKeyDown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    if (target !== null && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
    }
    props.activeTool.onKeyDown?.({
        key: event.key,
        shift: event.shiftKey,
        ctrl: event.ctrlKey || event.metaKey
    });
}

/**
 * 创建带 data-tesslo-helper 标记的辅助层分组（导出时 exportDocument 整层剔除）。
 *
 * @param flag - 分组标记值（selection/handles/center；空串为总层）。
 * @returns 分组元素。
 */
function createHelperGroup(flag: string): SVGGElement {
    const group = document.createElementNS(SVG_NAMESPACE, 'g');
    group.setAttribute(HELPER_ATTRIBUTE, flag);
    return group;
}

/**
 * 画板点是否命中中心标记（几何距离判定，与工具的覆盖物命中同一口径）。
 *
 * @param point - 画板坐标点。
 * @returns 命中为真。
 */
function hitsCenterMarker(point: Vec2): boolean {
    return (
        Math.hypot(point[0] - centerValue[0], point[1] - centerValue[1]) <= CENTER_MARKER_HIT_RADIUS
    );
}

/**
 * 重绘旋转中心十字标记（样式对拍 master layer.js 的 _makeCrosshair： 白底黑线十字 + 圆圈，整组 0.75 不透明度，缩放到 16 尺寸）。
 */
function drawCenterMarker(): void {
    if (centerLayer === null) {
        return;
    }
    while (centerLayer.firstChild !== null) {
        centerLayer.removeChild(centerLayer.firstChild);
    }
    centerLayer.setAttribute('opacity', String(CENTER_MARKER_OPACITY));
    const white = readTokenColor('--t-ui-white');
    const black = readTokenColor('--t-ui-black');
    // 白色衬底十字与圈（粗），黑色主十字与圈（细）叠其上——master 同构双层。
    appendCenterLine(white, CENTER_MARKER_WHITE_WIDTH, 'vertical');
    appendCenterLine(white, CENTER_MARKER_WHITE_WIDTH, 'horizontal');
    appendCenterRing(white, CENTER_MARKER_WHITE_WIDTH);
    appendCenterLine(black, CENTER_MARKER_BLACK_WIDTH, 'vertical');
    appendCenterLine(black, CENTER_MARKER_BLACK_WIDTH, 'horizontal');
    appendCenterRing(black, CENTER_MARKER_BLACK_WIDTH);
}

/**
 * 中心标记的单条十字线。
 *
 * @param color - 线色。
 * @param width - 线宽（画板单位）。
 * @param orientation - 竖线或横线。
 */
function appendCenterLine(
    color: string,
    width: number,
    orientation: 'vertical' | 'horizontal'
): void {
    if (centerLayer === null) {
        return;
    }
    const line = document.createElementNS(SVG_NAMESPACE, 'line');
    const vertical = orientation === 'vertical';
    const x1 = String(vertical ? centerValue[0] : centerValue[0] - CENTER_MARKER_CROSS_HALF);
    const y1 = String(vertical ? centerValue[1] - CENTER_MARKER_CROSS_HALF : centerValue[1]);
    const x2 = String(vertical ? centerValue[0] : centerValue[0] + CENTER_MARKER_CROSS_HALF);
    const y2 = String(vertical ? centerValue[1] + CENTER_MARKER_CROSS_HALF : centerValue[1]);
    line.setAttribute('x1', x1);
    line.setAttribute('y1', y1);
    line.setAttribute('x2', x2);
    line.setAttribute('y2', y2);
    line.setAttribute('stroke', color);
    line.setAttribute('stroke-width', String(width));
    line.setAttribute('stroke-linecap', 'round');
    centerLayer.appendChild(line);
}

/**
 * 中心标记的中心圆圈。
 *
 * @param color - 描边色。
 * @param width - 描边宽（画板单位）。
 */
function appendCenterRing(color: string, width: number): void {
    if (centerLayer === null) {
        return;
    }
    const circle = document.createElementNS(SVG_NAMESPACE, 'circle');
    circle.setAttribute('cx', String(centerValue[0]));
    circle.setAttribute('cy', String(centerValue[1]));
    circle.setAttribute('r', String(CENTER_MARKER_RING_RADIUS));
    circle.setAttribute('fill', 'none');
    circle.setAttribute('stroke', color);
    circle.setAttribute('stroke-width', String(width));
    centerLayer.appendChild(circle);
}

/**
 * 挂载当前文档：root 进宿主、构建辅助层与工具上下文、激活当前工具。
 */
function mountDocument(): void {
    detachDocument();
    const element = host.value;
    if (element === null) {
        return;
    }
    helperLayer = createHelperGroup('');
    selectionLayer = createHelperGroup(SELECTION_LAYER_FLAG);
    handlesLayer = createHelperGroup(HANDLES_LAYER_FLAG);
    centerLayer = createHelperGroup(CENTER_LAYER_FLAG);
    selectionBox = document.createElementNS(SVG_NAMESPACE, 'rect');
    selectionBox.setAttribute('fill', 'none');
    // 紫色细虚线：浅色内容上可见；vector-effect 固定屏幕像素宽不随缩放。
    selectionBox.setAttribute('stroke', readTokenColor('--t-looks-secondary'));
    selectionBox.setAttribute('stroke-dasharray', '4 3');
    selectionBox.setAttribute('stroke-width', String(SELECTION_BOX_STROKE_WIDTH));
    selectionBox.setAttribute('vector-effect', 'non-scaling-stroke');
    selectionBox.setAttribute('visibility', 'hidden');
    selectionLayer.appendChild(selectionBox);
    helperLayer.appendChild(selectionLayer);
    helperLayer.appendChild(handlesLayer);
    helperLayer.appendChild(centerLayer);
    // 辅助层追加在 root 末尾（content 之后）：选中框画在内容之上，中心标记最上层。
    props.doc.root.appendChild(helperLayer);
    element.appendChild(props.doc.root);
    // 记录本次挂载的文档：detach 用它摘 root（watch doc 时 props.doc 已是新文档）。
    mountedDoc = props.doc;
    context = {
        document: props.doc,
        selection: props.selection,
        undo: props.undo,
        get fillColor(): string | null {
            return props.fillColor;
        },
        get fillColor2(): string | null {
            return props.fillColor2;
        },
        get fillGradientType(): GradientType {
            return props.fillGradientType;
        },
        get strokeColor(): string | null {
            return props.strokeColor;
        },
        get strokeColor2(): string | null {
            return props.strokeColor2;
        },
        get strokeGradientType(): GradientType {
            return props.strokeGradientType;
        },
        get strokeWidth(): number {
            return props.strokeWidth;
        },
        // 画布暂无缩放，恒 1（工具按 strokeEpsilon(zoom) 换算抽稀容差）。
        get zoom(): number {
            return 1;
        },
        helperLayer,
        commitChange(mergeKey?: string): void {
            props.undo.push(props.doc.snapshotContent(), mergeKey);
            emit('commit');
        },
        requestRender(): void {
            render();
        },
        contentBBox(): BBox | null {
            return props.doc.contentBBox();
        }
    };
    props.activeTool.activate?.(context);
    render();
}

/**
 * 卸载文档：停用工具、摘掉辅助层与本次挂载的 root （记录 mountedDoc 摘除，修复换文档时旧 root 残留宿主造成双重渲染的缺陷）。
 */
function detachDocument(): void {
    props.activeTool.deactivate?.();
    context = null;
    if (helperLayer !== null) {
        helperLayer.remove();
        helperLayer = null;
    }
    selectionLayer = null;
    handlesLayer = null;
    centerLayer = null;
    selectionBox = null;
    if (mountedDoc !== null) {
        mountedDoc.root.remove();
        mountedDoc = null;
    }
    centerDragging = false;
}

watch(
    () => props.activeTool,
    (tool, previous) => {
        previous?.deactivate?.();
        if (context !== null) {
            tool.activate?.(context);
        }
        render();
    }
);

watch(
    () => props.doc,
    () => {
        // 文档实例被替换（切造型重建会话）：重新挂载 root 并重建辅助层。
        mountDocument();
    }
);

watch(
    () => props.rotationCenter,
    center => {
        // 父组件传入旋转中心时同步本地工作值（拖拽中的会话不被覆盖）。
        if (center !== undefined && !centerDragging) {
            centerValue = [...center] as Vec2;
            drawCenterMarker();
        }
    }
);

onMounted(() => {
    mountDocument();
});

onBeforeUnmount(() => {
    detachDocument();
});
</script>

<template>
    <div
        ref="host"
        class="paint-vector-canvas"
        tabindex="0"
        :data-tool="activeTool.id"
        @pointerdown="onPointerDown"
        @pointermove="onPointerMove"
        @pointerup="onPointerUp"
        @pointercancel="onPointerUp"
        @keydown="onKeyDown"
    />
</template>

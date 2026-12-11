<script setup lang="ts">
// 积木工作区：渲染 Rust 布局结果，支持拖动整段脚本、缩放、右键/长按菜单与注释便签。
//
// 拖拽只改脚本顶层块的 `(x, y)`；缩放只影响显示，不进工程 JSON（与 Scratch 一致）。
import {computed, nextTick, onMounted, ref} from 'vue';

import {useI18n} from '@/i18n';

import type {BlockElement} from '@/engine';

import type {AnchorRect} from './fields/anchor';

import {shiftedBlockIds} from './block-tree.ts';
import {useTouchMode} from './touch/touch-mode.ts';
import {
    DELETE_ZONE_NEAR_PX,
    deleteZoneRect,
    isInDeleteZone,
    resolveThresholds,
    type InteractionThresholds
} from './touch/thresholds.ts';

import {
    ZOOM_BASE,
    ZOOM_WHEEL_STEP,
    ZOOM_SPEED,
    GRID_SIZE,
    COMMENT_MINIMIZED_WIDTH,
    clientToWorkspace,
    collectSubtreeIds,
    nextZoom,
    type BlankContextPayload,
    type BlockContextPayload,
    type CommentItem,
    type ConnectorRole,
    type ConnectorTarget,
    type GhostSnapTarget
} from './workspace-model';

import {
    HAT_ROLES,
    collectSnapCandidates,
    isHatShape,
    nearestEmbeddableSlot,
    nearestSnapCandidate,
    type SnapAnchor,
    type SnapCandidate
} from './block-snap';

import {
    blockFillFallback,
    blockFillStyle,
    blockPrimaryOf,
    blockSeparatorStyle,
    blockStrokeStyle,
    cssColor
} from './block-color';
import {isBooleanSlotElement, type SlotAwareElement} from './block-check';
import {translateBlockElement} from './block-layout';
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
import {activeColorMode} from './preferences.ts';
import {
    blockIconSrc,
    blockImageFieldSrc,
    blockPath,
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
    BLOCK_ROW_HEIGHT,
    type BlockShape
} from './block-shape';

// 翻译函数（注释与缩放按钮的无障碍文案随语言切换）
const {t} = useI18n();

// 触屏开关与对应阈值表（触屏宽松 / 鼠标基线；数值集中见 touch/thresholds.ts）
const {touchEnabled} = useTouchMode();
// 当前生效的交互阈值（随开关切换响应式更新）
const thresholds = computed<InteractionThresholds>(() => resolveThresholds(touchEnabled.value));
/**
 * 注释顶栏高度（屏幕 px，CSS 固定值，随缩放不换算；见 _canvas.scss）。
 */
const COMMENT_BAR_PX = 24;
/**
 * 注释文本区底部留白（屏幕 px）。
 */
const COMMENT_BOTTOM_PAD_PX = 8;
const props = defineProps<{
    elements: readonly SlotAwareElement[];
    /**
     * 当前目标的积木表（工程 JSON 的 blocks 对象）：拖拽拆开与插入要按它算父子关系。
     */
    blocks: Readonly<Record<string, Record<string, unknown>>>;
    selectedBlockId?: string;
    hatBlockIds?: ReadonlySet<string>;
    comments?: readonly CommentItem[];
    /**
     * 正打开下拉面板的槽（块 ID + 输入名）：该槽按打开态绘制（底色换成 tertiary）。
     */
    openField?: {blockId: string; input: string} | null;
    /**
     * 调色板拖影的吸附目标：拖影不在画布内拖拽，目标由编辑器算好传进来；null 表示没有。
     */
    ghostSnap?: GhostSnapTarget | null;
}>();

const emit = defineEmits<{
    /**
     * 拖拽松手在空白处：被拖的那一段（头块 + 下家链）落成独立顶层脚本。
     */
    'drag-move': [headId: string, x: number, y: number];
    /**
     * 拖拽松手吸附到连接点：先拆开再插入（同一次提交 = 一步撤销）。
     */
    'drag-insert': [headId: string, target: ConnectorTarget];
    'select-block': [blockId: string, scriptId: string, x: number, y: number];
    'select-slot': [
        slot: {
            blockId: string;
            input: string;
            kind: 'literal' | 'colour' | 'menu' | 'reporter' | 'dropdown' | 'getter' | '';
            text: string;
            inputType: number;
            childBlockId: string;
            rect: AnchorRect;
            accent: string;
        }
    ];
    'clear-selection': [];
    'blank-context': [payload: BlankContextPayload];
    'block-context': [payload: BlockContextPayload];
    /**
     * 拖回调色板删除：被拖那一段的头块 ID（顶层脚本头或堆叠中段或槽位子块）。
     */
    'drag-delete': [headId: string];
    /**
     * 槽位子块拖出到工作区：子块 ID、落点与槽位回退的字面量类型。
     */
    'detach-block': [blockId: string, x: number, y: number, restoreType: number];
    /**
     * 报告器松手嵌入槽位：目标积木、输入名、子块 ID 与影子默认类型。
     */
    'embed-slot': [ownerBlockId: string, input: string, childBlockId: string, shadowType: number];
    'comment-text': [id: string, text: string];
    'comment-move': [id: string, x: number, y: number];
    'comment-resize': [id: string, width: number, height: number];
    'comment-minimize': [id: string, minimized: boolean];
    'comment-delete': [id: string];
    'comment-context': [payload: {id: string; screenX: number; screenY: number}];
}>();

// 当前拖拽状态；null 表示没在拖
const drag = ref<{
    /**
     * 被拖那一段的头块 ID（拆开后它就是新的顶层脚本头）。
     */
    blockId: string;
    /**
     * 被拖那一段的全部积木 ID（头块 + 下家链 + 各自输入槽里的报告器）。
     */
    segmentIds: ReadonlySet<string>;
    /**
     * 被拖段尾块的连接点（工作区坐标，尾块左下角）：顶部候选（before）用它比。
     */
    tailX: number;
    tailY: number;
    /**
     * 会被挤下去的积木 ID 集合（插入点在堆叠中段时，下方那一段整体下移）。
     */
    shiftIds: ReadonlySet<string>;
    /**
     * 让位高度（工作区单位）：被拖头块的高度。
     */
    shiftHeight: number;
    /**
     * 所属顶层脚本 ID（点选积木时回传用）。
     */
    scriptId: string;
    originX: number;
    originY: number;
    startX: number;
    startY: number;
    hitX: number;
    hitY: number;
    dx: number;
    dy: number;
    /**
     * 是否已越过拖拽起始阈值（dragRadius）：没越过时积木还不跟指针走。
     */
    started: boolean;
    target: ConnectorTarget | null;
    /**
     * 拖拽头是否报告器/布尔（只进槽位，不进堆叠口）。
     */
    isReporter: boolean;
    /**
     * 槽位子块拖出：来源槽位与回退字面量类型；普通拖拽为 null。
     */
    fromSlot: {blockId: string; input: string; inputType: number} | null;
    /**
     * 槽位子块拖出时一起移动的积木 ID 集合。
     */
    childIds: ReadonlySet<string>;
    /**
     * 报告器悬停的可嵌入槽位（替换发光 + 松手嵌入；inputType 作影子默认值）。
     */
    slotTarget: {blockId: string; input: string; inputType: number} | null;
    /**
     * 本次拖拽的吸附候选点（拖拽开始时算一次：显示列表在拖拽期间不变）。
     */
    candidates: readonly SnapCandidate[];
} | null>(null);
// SVG 根节点（坐标换算用）
const svg = ref<SVGSVGElement | null>(null);
// 滚动容器（空白处拖动平移、滚轮缩放用）
const container = ref<HTMLDivElement | null>(null);
// 工作区根节点（菜单关闭后焦点回到这里）
const root = ref<HTMLDivElement | null>(null);
// 平移状态；null 表示没在平移
const pan = ref<{startX: number; startY: number; left: number; top: number} | null>(null);
// 当前缩放级别；只在组件内保存，不进工程 JSON
const scale = ref(ZOOM_BASE);
// 长按计时器与起点；null 表示没有待决的长按
const longPress = ref<{timer: number; clientX: number; clientY: number} | null>(null);
// 长按待决时按住的积木 ID（触屏按压态反馈）；null 表示无
const pressedBlockId = ref<string | null>(null);
// 删除区是否高亮（触屏拖拽中指针进入热区外扩范围）
const deleteZoneHot = ref(false);
// 活动指针表（双指捏合/平移用；键为 pointerId）；抬起/取消时移除
const activePointers = new Map<number, {x: number; y: number}>();
// 捏合状态（两指距离与中点屏幕坐标）；null 表示没在捏合
const pinch = ref<{dist: number; midX: number; midY: number} | null>(null);
// 注释拖拽状态；null 表示没在拖注释
const commentDrag = ref<{
    id: string;
    pointerId: number;
    originX: number;
    originY: number;
    startX: number;
    startY: number;
    dx: number;
    dy: number;
} | null>(null);
// 注释缩放状态；null 表示没在缩放（预览尺寸用工作区单位）
const commentResize = ref<{
    id: string;
    pointerId: number;
    startWidth: number;
    startHeight: number;
    startX: number;
    startY: number;
    width: number;
    height: number;
} | null>(null);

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
 * 内容层（SVG + 注释层）的尺寸：随缩放同步放大缩小。
 */
const contentStyle = computed(() => ({
    width: `${Math.round(bounds.value.width * scale.value)}px`,
    height: `${Math.round(bounds.value.height * scale.value)}px`
}));

/**
 * 视口滚动位置（点阵锚定与平移补偿的依据）。
 */
const scrollPos = ref({left: 0, top: 0});
/**
 * 视口内衬（.block-canvas__viewport 的 padding，运行时读取避免与 CSS 双写）。
 */
const viewportPad = ref({x: 8, y: 8});

/**
 * 同步视口滚动位置与内衬（挂载、滚动、缩放后调用，点阵锚定据此重算）。
 */
function syncViewportScroll(): void {
    const element = container.value;
    if (element === null) {
        return;
    }
    scrollPos.value = {left: element.scrollLeft, top: element.scrollTop};
    const style = window.getComputedStyle(element);
    viewportPad.value = {
        x: Number.parseFloat(style.paddingLeft) || 0,
        y: Number.parseFloat(style.paddingTop) || 0
    };
}

/**
 * 点阵背景：间距随缩放（40 内在网格 × 缩放级别），偏移锚定工作区原点。 master workspace_grid_drawer 的网格画在工作区坐标系里、随滚动平移；这里背景挂在根节点上，
 * 用「视口内衬 − 滚动量 − 内容原点偏移」按间距取余补偿， 使点阵与积木一起移动。
 */
const gridSizeStyle = computed(() => {
    const gap = Math.max(1, Math.round(GRID_SIZE * scale.value));
    const originX = viewportPad.value.x - scrollPos.value.left - bounds.value.x * scale.value;
    const originY = viewportPad.value.y - scrollPos.value.top - bounds.value.y * scale.value;
    const offsetX = ((originX % gap) + gap) % gap;
    const offsetY = ((originY % gap) + gap) % gap;
    return {
        backgroundSize: `${gap}px ${gap}px`,
        backgroundPosition: `${offsetX}px ${offsetY}px`
    };
});

/**
 * 缩放钮的可用态：到上/下限后禁用；100% 时重置禁用。
 */
const canZoomIn = computed(() => nextZoom(scale.value, 1) > scale.value + 1e-9);
const canZoomOut = computed(() => nextZoom(scale.value, -1) < scale.value - 1e-9);
const canZoomReset = computed(() => Math.abs(scale.value - ZOOM_BASE) > 1e-9);

/**
 * 删除区是否显示：仅触屏模式下拖拽工作区积木时出现（N2-A）。
 */
const deleteZoneVisible = computed(() => touchEnabled.value && drag.value !== null);

/**
 * 空集合（没有积木参与时复用）。
 */
const EMPTY_BLOCK_IDS: ReadonlySet<string> = new Set<string>();

/**
 * 拖拽时给跟随指针的元素加位移：普通拖拽按被拖的那一段，槽位子块拖拽按子树集合。
 */
const rendered = computed<readonly SlotAwareElement[]>(() => {
    const state = drag.value;
    if (state === null) {
        // 调色板拖影：插入点下方的那一段让位（拖影本身不在画布内渲染）。
        const ghost = props.ghostSnap ?? null;
        if (ghost === null || ghost.shiftIds.size === 0) {
            return props.elements;
        }
        return props.elements.map(element =>
            ghost.shiftIds.has(element.blockId)
                ? translateBlockElement(element, 0, ghost.height || BLOCK_ROW_HEIGHT)
                : element
        );
    }
    // 没越过拖拽起始阈值时积木不跟指针走（避免点击时积木先抖一下）。
    const dx = state.started ? state.dx : 0;
    const dy = state.started ? state.dy : 0;
    return props.elements.map(element => {
        if (state.fromSlot === null) {
            if (state.segmentIds.has(element.blockId)) {
                // 平移必须连内腔一起搬：cavities 是绝对坐标，只搬 x/y 会让 C 形块外框与内腔脱开。
                return translateBlockElement(element, dx, dy);
            }
            if (state.shiftIds.has(element.blockId)) {
                // 插入点下方的那一段整体下移一个头块高度（Scratch 的插入让位）。
                return translateBlockElement(element, 0, state.shiftHeight);
            }
            return element;
        }
        return state.childIds.has(element.blockId)
            ? translateBlockElement(element, dx, dy)
            : element;
    });
});

/**
 * 注释视图：拖拽中的加位移，缩放中的改尺寸，其余原样。
 */
const renderedComments = computed<readonly CommentItem[]>(() => {
    const moving = commentDrag.value;
    const sizing = commentResize.value;
    return (props.comments ?? []).map(entry => {
        if (moving !== null && entry.id === moving.id) {
            return {...entry, x: entry.x + moving.dx, y: entry.y + moving.dy};
        }
        if (sizing !== null && entry.id === sizing.id) {
            return {...entry, width: sizing.width, height: sizing.height};
        }
        return entry;
    });
});

/**
 * 注释便签的定位样式：工作区坐标 × 缩放，再减去内容外接框原点； 折叠态只保留顶栏高度。
 *
 * @param entry - 注释视图。
 * @returns 绝对定位样式。
 */
function commentBoxStyle(entry: CommentItem): Record<string, string> {
    const style: Record<string, string> = {
        left: `${Math.round((entry.x - bounds.value.x) * scale.value)}px`,
        top: `${Math.round((entry.y - bounds.value.y) * scale.value)}px`,
        width: `${Math.round((entry.minimized ? COMMENT_MINIMIZED_WIDTH : entry.width) * scale.value)}px`
    };
    if (entry.minimized !== true) {
        style.height = `${Math.round(entry.height * scale.value)}px`;
    }
    return style;
}

/**
 * 取本页图标（public/icons 下的官方 SVG）。
 *
 * @param name - 图标文件名。
 * @returns 图标 URL。
 */
function iconUrl(name: string): string {
    return new URL(`icons/${name}`, document.baseURI).href;
}

/**
 * 槽位是否正处于打开态（字段编辑器正开着这个槽）：打开时底色换成 tertiary。
 *
 * @param element - 积木元素。
 * @returns 打开中返回 true。
 */
function isOpenSlot(element: BlockElement): boolean {
    const open = props.openField;
    return (
        open !== undefined &&
        open !== null &&
        element.kind === 'slot' &&
        element.blockId === open.blockId &&
        element.input === open.input
    );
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

/**
 * 把吸附候选点转成落点目标（剪影宽度留空，由调用方按拖拽头块补）。
 *
 * @param candidate - 候选点。
 * @returns 落点目标。
 */
function connectorTargetOf(candidate: SnapCandidate): ConnectorTarget {
    return {
        blockId: candidate.blockId,
        role: candidate.role,
        input: candidate.input,
        x: candidate.x,
        y: candidate.y,
        width: 0,
        height: 0
    };
}

/**
 * 积木本体元素（含开放 C 形的竖梁收尾）。
 */
function isBlockBody(element: BlockElement): boolean {
    return element.kind === 'block' || element.kind === 'c-open-foot';
}

/**
 * 拖拽头部块的外接框（插入标记剪影用）；未拖拽时为 0。
 */
const dragHeadSize = computed(() => {
    const state = drag.value;
    if (state === null) {
        return {w: 0, h: BLOCK_ROW_HEIGHT};
    }
    const head = props.elements.find(
        element => element.kind === 'block' && element.blockId === state.blockId
    );
    return {w: head?.w ?? 0, h: head?.h ?? BLOCK_ROW_HEIGHT};
});

/**
 * 拖拽悬停槽位的元素（报告器替换发光用）。
 */
const slotTargetElement = computed<BlockElement | null>(() => {
    const state = drag.value;
    if (state === null || state.slotTarget === null) {
        return null;
    }
    return (
        props.elements.find(
            element =>
                element.kind === 'slot' &&
                element.blockId === state.slotTarget?.blockId &&
                element.input === state.slotTarget?.input
        ) ?? null
    );
});

/**
 * 拖拽吸附的指示图形：stack/replacement 发光底 + 黑色 20% 插入剪影 （master colours.ts 的
 * stackGlow/replacementGlow/insertionMarker）；报告器悬停槽位时在槽位上给替换发光。
 */
const dropIndicator = computed<{
    glow: {x: number; y: number; w: number; h: number; replacement: boolean};
    marker: {x: number; y: number; w: number; h: number};
    connector: {x: number; y: number} | null;
} | null>(() => {
    const state = drag.value;
    // 调色板拖影不经过画布内拖拽，吸附目标由编辑器经 props 传进来。
    const ghost = state === null ? (props.ghostSnap ?? null) : null;
    if (state === null && ghost === null) {
        return null;
    }
    // 报告器拖到槽位上方：白色发光包住槽位，剪影落在同一位置。
    const slot = state === null ? null : slotTargetElement.value;
    if (slot !== null) {
        return {
            glow: {x: slot.x - 2, y: slot.y - 2, w: slot.w + 4, h: slot.h + 4, replacement: true},
            marker: {x: slot.x, y: slot.y, w: slot.w, h: slot.h},
            connector: null
        };
    }
    const target = state === null ? ghost : state.target;
    if (target === null) {
        return null;
    }
    // 堆叠类落点（追加 / 插到中间 / 放进嘴 / 接到之前）都是「插入」：
    // 黄色堆叠发光 + 插入标记画在连接点上，连接点本身再画一圈高亮。
    const headWidth = state === null ? target.width : dragHeadSize.value.w;
    const headHeight = (state === null ? target.height : dragHeadSize.value.h) || BLOCK_ROW_HEIGHT;
    return {
        glow: {
            x: target.x - 4,
            y: target.y - 4,
            w: headWidth + 8,
            h: headHeight + 8,
            replacement: false
        },
        marker: {x: target.x, y: target.y, w: headWidth, h: headHeight},
        connector: {x: target.x, y: target.y}
    };
});

/**
 * 调色板拖影的吸附目标：按拖影的连接点找最近的连接点。
 *
 * 候选点覆盖所有位置（任意块底部、任意 C 形嘴、任意顶层脚本头块顶部）， 拖影本身不在显示列表里，所以不需要排除集合。参照点与画布内拖拽同口径：头块左上角比 next /
 * 嘴候选，尾块左下角比顶部候选。
 *
 * @param x - 拖影头部左上角的工作区 X。
 * @param y - 拖影头部左上角的工作区 Y。
 * @param tailOffset - 拖影尾块左下角相对头块左上角的偏移（缺省与头块同点）。
 * @param roles - 参与的连接角色集合（缺省全部）。
 * @param current - 上一帧命中的候选（缺省没有；带它候选切换才有粘滞）。
 * @returns 目标；阈值内没有为 null。
 */
function snapTargetAt(
    x: number,
    y: number,
    tailOffset?: {x: number; y: number},
    roles?: ReadonlySet<ConnectorRole>,
    current?: SnapAnchor | null
): ConnectorTarget | null {
    const candidates = collectSnapCandidates(props.elements, new Set<string>(), roles);
    const tail = tailOffset === undefined ? {x, y} : {x: x + tailOffset.x, y: y + tailOffset.y};
    const hit = nearestSnapCandidate(
        candidates,
        {x, y},
        tail,
        thresholds.value.SNAP_RADIUS,
        current ?? null,
        thresholds.value.CONNECTION_PREFERENCE
    );
    return hit === null ? null : connectorTargetOf(hit);
}

/**
 * 屏幕坐标 → 工作区坐标（含缩放）。
 *
 * @param event - 带客户端坐标的事件。
 * @returns 工作区坐标。
 */
function pointOf(event: {clientX: number; clientY: number}): {x: number; y: number} {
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
}

/**
 * 点是否落在矩形内。
 */
function insideRect(
    x: number,
    y: number,
    left: number,
    top: number,
    width: number,
    height: number
): boolean {
    return x >= left && x <= left + width && y >= top && y <= top + height;
}

/**
 * 命中一个积木元素。
 *
 * C 形块的外接矩形盖住了嘴里的内容，但它的轮廓在嘴的位置是挖空的：点在嘴里时命中的是嘴里的积木，不是 C
 * 形块自己。这里按「谁真的画在那儿」判定：命中点落在某块的内腔里就不算它命中；真的没命中任何块时（点在空的嘴部），退回包住该点的最内层 C 形块（点嘴部也能选中 C 形块的老行为）。
 */
function hitTest(x: number, y: number): BlockElement | undefined {
    const bodies = props.elements.filter(
        element =>
            isBlockBody(element) &&
            element.scriptId !== '' &&
            insideRect(x, y, element.x, element.y, element.w, element.h)
    );
    if (bodies.length === 0) {
        return undefined;
    }
    const covering = bodies.filter(
        element =>
            !element.cavities.some(cavity =>
                insideRect(x, y, cavity.x, cavity.y, cavity.w, cavity.h)
            )
    );
    if (covering.length > 0) {
        // 显示列表里后画的在上层（上游的绘制顺序）。
        return covering[covering.length - 1];
    }
    const inMouth = bodies.filter(element =>
        element.cavities.some(cavity => insideRect(x, y, cavity.x, cavity.y, cavity.w, cavity.h))
    );
    if (inMouth.length === 0) {
        return bodies[bodies.length - 1];
    }
    // 嘴里的积木按缩进排布（每层缩进竖梁宽），x 最大的就是最内层。
    return inMouth.reduce((inner, element) => (element.x >= inner.x ? element : inner));
}

/**
 * 命中一个输入槽。
 */
function slotTest(x: number, y: number): BlockElement | undefined {
    return [...props.elements]
        .reverse()
        .find(
            element =>
                element.kind === 'slot' &&
                x >= element.x &&
                x <= element.x + element.w &&
                y >= element.y &&
                y <= element.y + element.h
        );
}

/**
 * 槽位的视口矩形（字段编辑器锚点）：显示列表坐标 × 缩放映射回屏幕。
 *
 * @param element - 槽位元素。
 * @returns 视口矩形。
 */
function slotRectOf(element: BlockElement): AnchorRect {
    const box = svg.value?.getBoundingClientRect();
    if (box === undefined) {
        return {left: 0, top: 0, width: 0, height: 0};
    }
    return {
        left: box.left + (element.x - bounds.value.x) * scale.value,
        top: box.top + (element.y - bounds.value.y) * scale.value,
        width: element.w * scale.value,
        height: element.h * scale.value
    };
}

/**
 * 从显示列表收集一个积木及其输入子树的 ID（槽位 inputBlockId 逐层展开）。
 *
 * @param rootId - 起始积木 ID。
 * @returns 子树 ID 集合（含起始积木）。
 */
function childSubtreeIds(rootId: string): ReadonlySet<string> {
    const ids = new Set<string>([rootId]);
    let changed = true;
    while (changed) {
        changed = false;
        for (const element of props.elements) {
            if (
                element.kind === 'slot' &&
                ids.has(element.blockId) &&
                element.inputBlockId !== '' &&
                !ids.has(element.inputBlockId)
            ) {
                ids.add(element.inputBlockId);
                changed = true;
            }
        }
    }
    return ids;
}

/**
 * 被拖那一段的积木 ID 集合：抓到的块 + 它下面的链（含各自输入槽里的报告器）。
 *
 * @param headId - 抓到的积木 ID。
 * @param scriptId - 所属顶层脚本 ID（没有积木表时按整段脚本兜底）。
 * @returns 积木 ID 集合。
 */
function segmentIdsOf(headId: string, scriptId: string): ReadonlySet<string> {
    const ids = collectSubtreeIds(props.blocks, headId, true);
    if (ids.size > 0) {
        return ids;
    }
    // 兜底：没有积木表时按整段脚本跟走（与旧行为一致）。
    const scriptIds = new Set<string>();
    for (const element of props.elements) {
        if (element.kind === 'block' && element.scriptId === scriptId) {
            scriptIds.add(element.blockId);
        }
    }
    return scriptIds;
}

/**
 * 判断一个积木元素是否是报告器/布尔（上游口径：带输出连接点的块）。
 *
 * 用形状名判定而不是按高度猜：布尔块里嵌了 40 高的报告器时整块高 48， 与普通堆叠块的行高相同，按高度判定会漏判。
 *
 * @param element - 积木元素。
 * @returns 报告器形状返回 true。
 */
function isReporterElement(element: BlockElement): boolean {
    return (
        element.kind === 'block' && (element.shape === 'reporter' || element.shape === 'boolean')
    );
}

/**
 * 被拖段的尾块连接点（尾块左下角，工作区坐标）：顶部候选（before）用它比距离。
 *
 * 尾块沿积木表的 next 链走；查不到时兜底取被拖集合里底边最低的块。
 *
 * @param headId - 被拖段的头块 ID。
 * @param segmentIds - 被拖段的积木 ID 集合。
 * @returns 尾块连接点坐标。
 */
function segmentTailPoint(headId: string, segmentIds: ReadonlySet<string>): {x: number; y: number} {
    let cursor = headId;
    const seen = new Set<string>();
    while (!seen.has(cursor)) {
        seen.add(cursor);
        const next = props.blocks[cursor]?.['next'];
        if (typeof next !== 'string' || props.blocks[next] === undefined) {
            break;
        }
        cursor = next;
    }
    const tail = props.elements.find(
        element => element.kind === 'block' && element.blockId === cursor
    );
    if (tail !== undefined) {
        return {x: tail.x, y: tail.y + tail.h};
    }
    let lowest: BlockElement | null = null;
    for (const element of props.elements) {
        if (element.kind !== 'block' || !segmentIds.has(element.blockId)) {
            continue;
        }
        if (lowest === null || element.y + element.h > lowest.y + lowest.h) {
            lowest = element;
        }
    }
    return lowest === null ? {x: 0, y: 0} : {x: lowest.x, y: lowest.y + lowest.h};
}

/**
 * 指针是否悬停在调色板上（拖回调色板删除的判定）。
 *
 * @param clientX - 视口 X。
 * @param clientY - 视口 Y。
 * @returns 调色板上返回 true。
 */
function paletteHoverAt(clientX: number, clientY: number): boolean {
    const hit = document.elementFromPoint(clientX, clientY);
    return hit !== null && hit.closest('.scratch-palette') !== null;
}

/**
 * 命中积木或积木上的槽位：右键/长按菜单把槽位归到所属积木。
 */
function contextHitAt(x: number, y: number): {element: BlockElement; viaSlot: boolean} | undefined {
    const hit = hitTest(x, y);
    if (hit !== undefined) {
        return {element: hit, viaSlot: false};
    }
    const slot = slotTest(x, y);
    if (slot === undefined) {
        return undefined;
    }
    const owner = [...props.elements]
        .reverse()
        .find(element => isBlockBody(element) && element.blockId === slot.blockId);
    return owner === undefined ? undefined : {element: owner, viaSlot: true};
}

/**
 * 按 Blockly 语义应用一步缩放，并以工作区点为锚修正滚动（指针处内容不动）。
 *
 * @param anchor - 锚点（工作区坐标）。
 * @param amount - 缩放步数。
 */
function zoomAt(anchor: {x: number; y: number}, amount: number): void {
    const next = nextZoom(scale.value, amount);
    const delta = next - scale.value;
    if (Math.abs(delta) < 1e-9) {
        return;
    }
    scale.value = next;
    // 等内容尺寸写入 DOM 后再改滚动，才能把锚点钉在原来的屏幕位置。
    void nextTick(() => {
        const element = container.value;
        if (element === null) {
            return;
        }
        element.scrollLeft += (anchor.x - bounds.value.x) * delta;
        element.scrollTop += (anchor.y - bounds.value.y) * delta;
        // 滚动量变了，点阵锚定同步重算（滚动事件兜底，这里即时刷新避免闪一帧）。
        syncViewportScroll();
    });
}

/**
 * 以视口中心为锚缩放（+/− 圆钮走这里，对齐 Blockly zoomCenter）。
 *
 * @param amount - 缩放步数。
 */
function zoomAtCenter(amount: number): void {
    const element = container.value;
    if (element === null) {
        return;
    }
    const padding = Number.parseFloat(window.getComputedStyle(element).paddingLeft) || 0;
    // 内容层原点 = 内边距；从滚动位置反推视口中心的工作区坐标。
    const centerX =
        (element.scrollLeft + element.clientWidth / 2 - padding - bounds.value.x * scale.value) /
        scale.value;
    const centerY =
        (element.scrollTop + element.clientHeight / 2 - padding - bounds.value.y * scale.value) /
        scale.value;
    zoomAt({x: centerX, y: centerY}, amount);
}

/**
 * 重置到 100% 并把内容居中（对齐 Blockly resetZoom + scrollCenter）。
 */
function zoomReset(): void {
    if (!canZoomReset.value) {
        return;
    }
    scale.value = ZOOM_BASE;
    void nextTick(() => {
        const element = container.value;
        if (element === null) {
            return;
        }
        element.scrollLeft = Math.max(0, (element.scrollWidth - element.clientWidth) / 2);
        element.scrollTop = Math.max(0, (element.scrollHeight - element.clientHeight) / 2);
        // 同上：居中后立即重算点阵锚定。
        syncViewportScroll();
    });
}

/**
 * 放大钮。
 */
function handleZoomIn(): void {
    zoomAtCenter(1);
}

/**
 * 缩小钮。
 */
function handleZoomOut(): void {
    zoomAtCenter(-1);
}

/**
 * 重置钮。
 */
function handleZoomReset(): void {
    zoomReset();
}

/**
 * 滚轮缩放：Ctrl/Cmd + 滚轮（触控板捏合同型）以指针为中心；普通滚轮保留容器滚动。
 *
 * @param event - 滚轮事件。
 */
function onWheel(event: WheelEvent): void {
    if (event.ctrlKey !== true && event.metaKey !== true) {
        return;
    }
    const target = event.target as HTMLElement | null;
    if (target !== null && target.closest('.block-canvas__comment') !== null) {
        // 注释内滚轮滚动文本，不缩放（对齐 master 注释气泡的 wheel 处理）。
        return;
    }
    event.preventDefault();
    // 行/页滚轮单位换算成像素（Blockly 同策略）。
    const multiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1;
    const amount = (-event.deltaY * multiplier) / ZOOM_WHEEL_STEP;
    zoomAt(pointOf(event), amount);
}

/**
 * 取消待决长按（连同按压态反馈）。
 */
function cancelLongPress(): void {
    const pending = longPress.value;
    if (pending !== null) {
        window.clearTimeout(pending.timer);
        longPress.value = null;
    }
    pressedBlockId.value = null;
}

/**
 * 呼出右键/长按菜单：命中积木发积木菜单事件，否则发空白菜单事件。
 *
 * @param point - 工作区坐标。
 * @param screenX - 屏幕坐标 X。
 * @param screenY - 屏幕坐标 Y。
 */
function emitContextMenu(point: {x: number; y: number}, screenX: number, screenY: number): void {
    const hit = contextHitAt(point.x, point.y);
    if (hit === undefined) {
        emit('blank-context', {x: point.x, y: point.y, screenX, screenY});
        return;
    }
    emit('block-context', {
        blockId: hit.element.blockId,
        scriptId: hit.element.scriptId,
        x: point.x,
        y: point.y,
        blockX: hit.element.x,
        blockY: hit.element.y,
        blockW: hit.element.w,
        blockH: hit.element.h,
        screenX,
        screenY
    });
}

/**
 * 长按到点：取消拖拽/平移并呼出菜单。
 */
function fireLongPress(): void {
    const pending = longPress.value;
    longPress.value = null;
    pressedBlockId.value = null;
    if (pending === null) {
        return;
    }
    // 长按成立：本次手势不再触发拖拽/平移/点选。
    pan.value = null;
    drag.value = null;
    const point = pointOf(pending);
    emitContextMenu(point, pending.clientX, pending.clientY);
}

/**
 * 拖拽元素的样式：拖拽中给投影，长按待决给按压态（亮度压暗，与 .scratch-block:active 同语言）；其余无额外样式。
 *
 * @param element - 积木元素。
 * @returns 样式对象或 undefined。
 */
function elementStyle(element: BlockElement): Record<string, string> | undefined {
    const state = drag.value;
    if (state !== null) {
        const follows =
            state.fromSlot === null
                ? state.segmentIds.has(element.blockId)
                : state.childIds.has(element.blockId);
        if (follows) {
            return {filter: 'var(--t-shadow-drag)'};
        }
    }
    if (pressedBlockId.value !== null && element.blockId === pressedBlockId.value) {
        return {filter: 'brightness(0.8)'};
    }
    return undefined;
}

/**
 * 删除区高亮态刷新：拖拽移动时按指针与热区（含提前量）的位置关系更新。
 *
 * @param clientX - 视口 X。
 * @param clientY - 视口 Y。
 */
function updateDeleteZoneHot(clientX: number, clientY: number): void {
    const element = container.value;
    if (element === null || deleteZoneVisible.value !== true) {
        deleteZoneHot.value = false;
        return;
    }
    const zone = deleteZoneRect(element.getBoundingClientRect());
    deleteZoneHot.value = isInDeleteZone(clientX, clientY, zone, DELETE_ZONE_NEAR_PX);
}

/**
 * 双指落下即进入捏合：放弃进行中的单指手势（积木留在原位，不提交编辑）， 以两指初始中点与距离作为捏合基准。
 */
function beginPinch(): void {
    cancelLongPress();
    drag.value = null;
    pan.value = null;
    const points = [...activePointers.values()];
    const first = points[0];
    const second = points[1];
    if (first === undefined || second === undefined) {
        return;
    }
    pinch.value = {
        dist: Math.max(1, Math.hypot(first.x - second.x, first.y - second.y)),
        midX: (first.x + second.x) / 2,
        midY: (first.y + second.y) / 2
    };
}

/**
 * 捏合移动：以两指中点为锚缩放（距离比折算成 Blockly 缩放步数，范围与 缩放按钮一致），中点位移同时转成画布滚动（双指平移）。
 */
function onPinchMove(): void {
    const state = pinch.value;
    const points = [...activePointers.values()];
    const first = points[0];
    const second = points[1];
    if (state === null || first === undefined || second === undefined) {
        return;
    }
    const dist = Math.max(1, Math.hypot(first.x - second.x, first.y - second.y));
    const midX = (first.x + second.x) / 2;
    const midY = (first.y + second.y) / 2;
    zoomAt(
        pointOf({clientX: midX, clientY: midY}),
        Math.log(dist / state.dist) / Math.log(ZOOM_SPEED)
    );
    const element = container.value;
    if (element !== null) {
        element.scrollLeft -= midX - state.midX;
        element.scrollTop -= midY - state.midY;
    }
    pinch.value = {dist, midX, midY};
}

/**
 * 按下：开始拖动整段脚本 / 平移，并布下长按计时器。
 */
function onPointerDown(event: PointerEvent): void {
    // 右键交给 contextmenu 处理，不进入拖拽。
    if (event.button !== 0) {
        return;
    }
    // 指针登记（双指手势用）；第二指落下且触屏开启 → 捏合并放弃单指手势。
    activePointers.set(event.pointerId, {x: event.clientX, y: event.clientY});
    if (touchEnabled.value && activePointers.size >= 2) {
        beginPinch();
        return;
    }
    const point = pointOf(event);
    // 槽位优先：点输入进入编辑；槽位里的报告器按下 = 开始拖出该子块。
    const slot = slotTest(point.x, point.y);
    if (slot !== undefined) {
        if (slot.inputKind === 'reporter' && slot.inputBlockId !== '') {
            const head = props.elements.find(
                element => element.kind === 'block' && element.blockId === slot.inputBlockId
            );
            const childIds = childSubtreeIds(slot.inputBlockId);
            drag.value = {
                scriptId: slot.scriptId,
                originX: head?.x ?? slot.x,
                originY: head?.y ?? slot.y,
                blockId: slot.inputBlockId,
                segmentIds: childIds,
                tailX: head?.x ?? slot.x,
                tailY: (head?.y ?? slot.y) + (head?.h ?? 0),
                shiftIds: EMPTY_BLOCK_IDS,
                shiftHeight: 0,
                hitX: slot.x,
                hitY: slot.y,
                startX: point.x,
                startY: point.y,
                dx: 0,
                dy: 0,
                started: false,
                target: null,
                isReporter: true,
                fromSlot: {blockId: slot.blockId, input: slot.input, inputType: slot.inputType},
                childIds,
                slotTarget: null,
                candidates: []
            };
            if (svg.value !== null) {
                capturePointer(svg.value, event.pointerId);
            }
            event.preventDefault();
            return;
        }
        emit('select-slot', {
            blockId: slot.blockId,
            input: slot.input,
            kind: slot.inputKind,
            text: slot.text,
            inputType: slot.inputType,
            childBlockId: slot.inputBlockId,
            rect: slotRectOf(slot),
            accent: cssColor(blockPrimaryOf(slot.fill))
        });
        return;
    }
    // 长按未移动过容差则呼出菜单（右键/长按对齐 master D-W02；时长/容差见阈值表）。
    cancelLongPress();
    longPress.value = {
        timer: window.setTimeout(fireLongPress, thresholds.value.LONG_PRESS_MS),
        clientX: event.clientX,
        clientY: event.clientY
    };
    const hit = hitTest(point.x, point.y);
    // 触屏：长按待决期间给被按积木按压态反馈
    if (touchEnabled.value && hit !== undefined) {
        pressedBlockId.value = hit.blockId;
    }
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
            if (svg.value !== null) {
                capturePointer(svg.value, event.pointerId);
            }
            event.preventDefault();
        }
        return;
    }
    // 被拖的那一段 = 抓到的块 + 它下面的链（含各自子栈与输入槽里的报告器）；
    // 上方的部分原地保留（拆开由编辑器在松手时落模型）。
    const segmentIds = segmentIdsOf(hit.blockId, hit.scriptId);
    const headElement = props.elements.find(
        element => element.kind === 'block' && element.blockId === hit.blockId
    );
    const tail = segmentTailPoint(hit.blockId, segmentIds);
    // 帽子块只能接到别的顶层脚本头上：候选只看 before。
    const candidates = collectSnapCandidates(
        props.elements,
        segmentIds,
        isHatShape(headElement?.shape ?? '') ? HAT_ROLES : undefined
    );
    drag.value = {
        scriptId: hit.scriptId,
        originX: headElement?.x ?? hit.x,
        originY: headElement?.y ?? hit.y,
        blockId: hit.blockId,
        segmentIds,
        tailX: tail.x,
        tailY: tail.y,
        shiftIds: EMPTY_BLOCK_IDS,
        shiftHeight: headElement?.h ?? BLOCK_ROW_HEIGHT,
        hitX: hit.x,
        hitY: hit.y,
        startX: point.x,
        startY: point.y,
        dx: 0,
        dy: 0,
        started: false,
        target: null,
        // 报告器拖拽只找槽位；堆叠块只找连接点（Scratch 语义互斥）。
        isReporter: isReporterElement(hit),
        fromSlot: null,
        childIds: new Set<string>(),
        slotTarget: null,
        candidates
    };
    if (svg.value !== null) {
        capturePointer(svg.value, event.pointerId);
    }
    event.preventDefault();
}

/**
 * 移动：更新预览位移；长按期间位移过大则取消长按。
 */
function onPointerMove(event: PointerEvent): void {
    // 更新指针登记（捏合用）
    const tracked = activePointers.get(event.pointerId);
    if (tracked !== undefined) {
        tracked.x = event.clientX;
        tracked.y = event.clientY;
    }
    // 捏合进行中：只处理双指手势
    if (pinch.value !== null) {
        onPinchMove();
        return;
    }
    const pending = longPress.value;
    if (pending !== null) {
        const moved = Math.hypot(event.clientX - pending.clientX, event.clientY - pending.clientY);
        if (moved > thresholds.value.LONG_PRESS_MAX_PX) {
            cancelLongPress();
        }
    }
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
    updateDeleteZoneHot(event.clientX, event.clientY);
    const point = pointOf(event);
    state.dx = point.x - state.startX;
    state.dy = point.y - state.startY;
    // 越过拖拽起始阈值（dragRadius）才算真的在拖。
    if (state.started !== true && Math.hypot(state.dx, state.dy) >= thresholds.value.DRAG_RADIUS) {
        state.started = true;
    }
    if (state.started !== true) {
        state.slotTarget = null;
        state.target = null;
        return;
    }
    // 报告器拖拽只找可嵌入槽位；堆叠块拖拽只找连接点（Scratch 语义互斥）。
    if (state.isReporter) {
        // 被拖报告器自己的槽位不能成为候选（否则松手会把它嵌进自己的输入）。
        const exclude = state.fromSlot === null ? state.segmentIds : state.childIds;
        const slot = nearestEmbeddableSlot(
            props.elements,
            exclude,
            point.x,
            point.y,
            thresholds.value.SNAP_SLOT_RADIUS
        );
        state.slotTarget =
            slot === null
                ? null
                : {blockId: slot.blockId, input: slot.input, inputType: slot.inputType};
        state.target = null;
        return;
    }
    // 吸附按被拖段的连接点判定（Blockly 口径）：头部 previous 连接点比 next /
    // 嘴候选，尾部 next 连接点比顶部候选；当前候选带粘滞，不会在两个候选间跳。
    const head = {x: state.originX + state.dx, y: state.originY + state.dy};
    const tail = {x: state.tailX + state.dx, y: state.tailY + state.dy};
    const hit = nearestSnapCandidate(
        state.candidates,
        head,
        tail,
        thresholds.value.SNAP_RADIUS,
        state.target,
        thresholds.value.CONNECTION_PREFERENCE
    );
    state.target = hit === null ? null : connectorTargetOf(hit);
    // 插入点下方的那一段让位（Scratch 的插入标记会把下面的积木挤下去）。
    state.shiftIds =
        state.target === null ? EMPTY_BLOCK_IDS : shiftedBlockIds(props.blocks, state.target);
}

/**
 * 抬起：位移足够时提交；阈值按屏幕像素换算（随缩放不变）。
 */
function onPointerUp(event: PointerEvent): void {
    activePointers.delete(event.pointerId);
    // 捏合收尾：任一指抬起即结束双指手势，剩余指针不再进入拖拽判定。
    if (pinch.value !== null) {
        if (activePointers.size < 2) {
            pinch.value = null;
        }
        return;
    }
    cancelLongPress();
    if (pan.value !== null) {
        pan.value = null;
        if (svg.value !== null) {
            releasePointer(svg.value, event.pointerId);
        }
        return;
    }
    const state = drag.value;
    if (state === null) {
        return;
    }
    drag.value = null;
    deleteZoneHot.value = false;
    if (svg.value !== null) {
        releasePointer(svg.value, event.pointerId);
    }
    // 点击 vs 拖拽：工作区位移 × 缩放小于点击阈值（屏幕像素）按点击处理。
    // 先判点击：点一下不能顺手删块或提交空操作。
    const movedPx = Math.max(Math.abs(state.dx), Math.abs(state.dy)) * scale.value;
    if (movedPx < thresholds.value.CLICK_MAX_PX) {
        emit('select-block', state.blockId, state.scriptId, state.hitX, state.hitY);
        return;
    }
    // 触屏删除区：拖入右上角热区松手 = 删除（与拖回调色板同一删除函数）。
    // 只有真的拖起来了才删：点一下热区里的积木不该删掉它。
    if (state.started && touchEnabled.value) {
        const element = container.value;
        if (
            element !== null &&
            isInDeleteZone(
                event.clientX,
                event.clientY,
                deleteZoneRect(element.getBoundingClientRect())
            )
        ) {
            emit('drag-delete', state.blockId);
            return;
        }
    }
    // 拖回调色板：master 行为是删除（只删被拖的那一段，上方保留）。
    if (state.started && paletteHoverAt(event.clientX, event.clientY)) {
        emit('drag-delete', state.blockId);
        return;
    }
    // 报告器松手在槽位上：嵌入该槽位（从槽位换槽也走这里），影子默认值用槽位类型。
    if (state.slotTarget !== null) {
        emit(
            'embed-slot',
            state.slotTarget.blockId,
            state.slotTarget.input,
            state.blockId,
            state.slotTarget.inputType
        );
        return;
    }
    // 槽位子块拖到工作区：成为独立积木，来源槽位回退字面量。
    if (state.fromSlot !== null) {
        emit(
            'detach-block',
            state.blockId,
            Math.max(0, Math.round(state.originX + state.dx)),
            Math.max(0, Math.round(state.originY + state.dy)),
            state.fromSlot.inputType === 4 ? 4 : 10
        );
        return;
    }
    // 吸附到连接点：先拆开再插入（编辑器一次提交 = 一步撤销）。
    if (state.target !== null) {
        emit('drag-insert', state.blockId, state.target);
        return;
    }
    // 落在空白处：被拖的那一段成为独立顶层脚本（位置 = 原位置 + 位移）。
    emit(
        'drag-move',
        state.blockId,
        Math.round(state.originX + state.dx),
        Math.round(state.originY + state.dy)
    );
}

/**
 * 右键：呼出积木/空白菜单（屏蔽系统菜单）。
 */
function onContextMenu(event: MouseEvent): void {
    event.preventDefault();
    cancelLongPress();
    const point = pointOf(event);
    emitContextMenu(point, event.clientX, event.clientY);
}

/**
 * 注释头栏按下：开始拖动注释（不触发积木拖拽/平移）。
 *
 * @param event - 指针事件。
 * @param entry - 注释视图。
 */
function startCommentDrag(event: PointerEvent, entry: CommentItem): void {
    event.preventDefault();
    cancelLongPress();
    const bar = event.currentTarget as HTMLElement;
    commentDrag.value = {
        id: entry.id,
        pointerId: event.pointerId,
        originX: entry.x,
        originY: entry.y,
        startX: event.clientX,
        startY: event.clientY,
        dx: 0,
        dy: 0
    };
    capturePointer(bar, event.pointerId);
}

/**
 * 注释头栏移动：更新预览位移。
 */
function onCommentDragMove(event: PointerEvent): void {
    const state = commentDrag.value;
    if (state === null || state.pointerId !== event.pointerId) {
        return;
    }
    state.dx = (event.clientX - state.startX) / scale.value;
    state.dy = (event.clientY - state.startY) / scale.value;
}

/**
 * 注释头栏抬起：提交移动。
 */
function onCommentDragEnd(event: PointerEvent): void {
    const state = commentDrag.value;
    if (state === null || state.pointerId !== event.pointerId) {
        return;
    }
    const {id, originX, originY, dx, dy} = state;
    commentDrag.value = null;
    if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) {
        return;
    }
    emit(
        'comment-move',
        id,
        Math.max(0, Math.round(originX + dx)),
        Math.max(0, Math.round(originY + dy))
    );
}

/**
 * 注释文本输入时自适应增高（master 注释文本域随内容撑开；尺寸待提交时落盘）。
 */
function onCommentTextInput(event: Event): void {
    const area = event.target as HTMLTextAreaElement;
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight}px`;
}

/**
 * 注释文本提交时把增高后的尺寸写回模型（工作区单位，按缩放折算）。
 */
function onCommentTextCommit(entry: CommentItem, event: Event): void {
    const area = event.target as HTMLTextAreaElement;
    area.style.height = 'auto';
    area.style.height = `${area.scrollHeight}px`;
    // 顶栏 24px（CSS 固定）+ 文本高度 + 底部留白 8px，按缩放折回工作区单位。
    const height = Math.max(
        entry.height,
        Math.round((COMMENT_BAR_PX + area.scrollHeight + COMMENT_BOTTOM_PAD_PX) / scale.value)
    );
    if (height !== entry.height) {
        emit('comment-resize', entry.id, entry.width, height);
    }
    emit('comment-text', entry.id, area.value);
}

/**
 * 折叠钮：切换 minimized（折叠后只留顶栏，图标转向）。
 */
function onCommentFold(entry: CommentItem): void {
    emit('comment-minimize', entry.id, entry.minimized !== true);
}

/**
 * 注释缩放手柄按下：开始缩放（右下角，按屏幕位移 ÷ 缩放折算）。
 */
function startCommentResize(event: PointerEvent, entry: CommentItem): void {
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget as HTMLElement;
    commentResize.value = {
        id: entry.id,
        pointerId: event.pointerId,
        startWidth: entry.width,
        startHeight: entry.height,
        startX: event.clientX,
        startY: event.clientY,
        width: entry.width,
        height: entry.height
    };
    capturePointer(handle, event.pointerId);
}

/**
 * 注释缩放移动：更新预览尺寸（工作区单位）。
 */
function onCommentResizeMove(event: PointerEvent): void {
    const state = commentResize.value;
    if (state === null || state.pointerId !== event.pointerId) {
        return;
    }
    state.width = state.startWidth + (event.clientX - state.startX) / scale.value;
    state.height = state.startHeight + (event.clientY - state.startY) / scale.value;
}

/**
 * 注释缩放抬起：提交尺寸（夹取在 workspace-model.withCommentSize 内）。
 */
function onCommentResizeEnd(event: PointerEvent): void {
    const state = commentResize.value;
    if (state === null || state.pointerId !== event.pointerId) {
        return;
    }
    const {id, width, height} = state;
    commentResize.value = null;
    emit('comment-resize', id, width, height);
}

/**
 * 注释文本域按键：Delete/Backspace（无修饰键）删除注释，其余按键正常输入。
 */
function onCommentTextKeydown(entry: CommentItem, event: KeyboardEvent): void {
    if (event.key !== 'Delete' && event.key !== 'Backspace') {
        return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
    }
    event.preventDefault();
    emit('comment-delete', entry.id);
}

/**
 * 注释右键：呼出「删除注释」菜单（不冒泡到工作区空白菜单）。
 */
function onCommentContextMenu(entry: CommentItem, event: MouseEvent): void {
    event.preventDefault();
    event.stopPropagation();
    emit('comment-context', {id: entry.id, screenX: event.clientX, screenY: event.clientY});
}

/**
 * 注释删除钮。
 */
function onCommentDelete(entry: CommentItem): void {
    emit('comment-delete', entry.id);
}

/**
 * 指针换算成工作区坐标（调色板拖出落点用；不裁剪边界，越界交给调用方夹取）。
 *
 * @param clientX - 视口 X。
 * @param clientY - 视口 Y。
 * @returns 工作区坐标；画布未就绪时为 null。
 */
function workspacePointAt(clientX: number, clientY: number): {x: number; y: number} | null {
    const content = svg.value;
    const box = content?.getBoundingClientRect();
    if (content === null || content === undefined || box === undefined) {
        return null;
    }
    return clientToWorkspace(
        clientX,
        clientY,
        box.left,
        box.top,
        bounds.value.x,
        bounds.value.y,
        scale.value
    );
}

/**
 * 指针是否落在工作区视口内（调色板拖出落点判定）。
 *
 * @param clientX - 视口 X。
 * @param clientY - 视口 Y。
 * @returns 视口内返回 true。
 */
function viewportContains(clientX: number, clientY: number): boolean {
    const element = container.value;
    if (element === null) {
        return false;
    }
    const box = element.getBoundingClientRect();
    return (
        clientX >= box.left && clientX <= box.right && clientY >= box.top && clientY <= box.bottom
    );
}

/**
 * 当前缩放级别（调色板拖影按工作区缩放渲染用）。
 */
function getScale(): number {
    return scale.value;
}

/**
 * 给元素设指针捕获：合成事件/指针已失效时浏览器会抛 NotFoundError， 兜底吞掉（拖拽靠窗口级监听仍能收尾）。
 *
 * @param element - 目标元素。
 * @param pointerId - 指针 ID。
 */
function capturePointer(element: Element, pointerId: number): void {
    try {
        element.setPointerCapture(pointerId);
    } catch {
        // 指针已失效（自动化合成事件、pointercancel 竞态）：忽略即可。
    }
}

/**
 * 释放指针捕获：同一套兜底（未捕获时释放也会抛）。
 *
 * @param element - 目标元素。
 * @param pointerId - 指针 ID。
 */
function releasePointer(element: Element, pointerId: number): void {
    try {
        element.releasePointerCapture(pointerId);
    } catch {
        // 未捕获或指针已失效：忽略即可。
    }
}

/**
 * 菜单/弹层关闭后把焦点交回工作区容器（hideChaff 收尾）。
 *
 * 焦点落在内层 `<svg>` 而不是根 `<div>`：master 的 Blockly 工作区本身就是 SVG， 舞台按键转发（vm-listener-hoc）只放行
 * document/body/SVGElement 目标；焦点停在 div 上会让积木页的游戏按键被整段丢弃。两处目标都保留 keydown 冒泡语义。
 */
function focusWorkspace(): void {
    (svg.value ?? root.value)?.focus({preventScroll: true});
}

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
 *
 * 读的是拖拽位移后的列表：竖梁是独立于轮廓路径的矩形，只读 `props.elements` 会让它在拖拽时留在原地，与跟着走的头臂/底栏脱开。
 */
const decorations = computed<readonly Decoration[]>(() => {
    const groups = new Map<string, BlockElement[]>();
    for (const element of rendered.value) {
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
            w: Math.min(BLOCK_BEAM_WIDTH, head.w),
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
function shapeOf(element: BlockElement): BlockShape {
    // 显示列表带形状字段（Rust 布局按积木规格写入）：按形状判定，
    // 布尔块画六边形、报告器画胶囊、C 形块画连续路径。
    if (element.shape !== '') {
        return element.shape;
    }
    // 兜底：形状字段缺失时按旧规则推断。
    if (element.kind === 'c-open-foot') {
        return 'c-open-foot';
    }
    return props.hatBlockIds?.has(element.blockId) === true ? 'hat' : 'stack';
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
 * 注释引线尾巴（master dropAnchor）：从挂靠积木右缘连到注释顶中下方 16 单位处， 描边用积木分类 secondary（与图标分隔线同口径）。
 */
const commentTails = computed<
    ReadonlyArray<{x1: number; y1: number; x2: number; y2: number; color: string}>
>(() => {
    const tails: {x1: number; y1: number; x2: number; y2: number; color: string}[] = [];
    for (const entry of props.comments ?? []) {
        if (entry.blockId === null || entry.minimized === true) {
            continue;
        }
        const block = rendered.value.find(
            element => element.kind === 'block' && element.blockId === entry.blockId
        );
        if (block === undefined) {
            continue;
        }
        tails.push({
            x1: block.x + block.w,
            y1: block.y + 8,
            x2: entry.x + entry.width / 2,
            y2: entry.y + 16,
            color: blockSeparatorStyle(block.fill)
        });
    }
    return tails;
});

onMounted(() => {
    // 初始读取滚动位置与视口内衬，点阵背景按工作区原点锚定。
    syncViewportScroll();
});

defineExpose({focusWorkspace, workspacePointAt, viewportContains, getScale, snapTargetAt});
</script>

<template>
    <div ref="root" class="block-canvas" tabindex="-1" :style="gridSizeStyle">
        <div
            ref="container"
            class="block-canvas__viewport"
            @pointerdown="onPointerDown"
            @pointermove="onPointerMove"
            @pointerup="onPointerUp"
            @pointercancel="onPointerUp"
            @wheel="onWheel"
            @scroll="syncViewportScroll"
            @contextmenu="onContextMenu"
        >
            <div class="block-canvas__content" :style="contentStyle">
                <svg
                    ref="svg"
                    tabindex="-1"
                    :viewBox="viewBox"
                    :width="Math.round(bounds.width * scale)"
                    :height="Math.round(bounds.height * scale)"
                    xmlns="http://www.w3.org/2000/svg"
                >
                    <rect
                        v-for="(bar, index) in decorations"
                        :key="`bar-${index}`"
                        :x="bar.x"
                        :y="bar.y"
                        :width="bar.w"
                        :height="bar.h"
                        :fill="blockFillFallback(bar.fill)"
                        :style="{fill: blockFillStyle(bar.fill)}"
                    />
                    <!-- 挂靠积木的注释引线尾巴（master dropAnchor 的 anchorChain） -->
                    <line
                        v-for="(tail, index) in commentTails"
                        :key="`tail-${index}`"
                        :x1="tail.x1"
                        :y1="tail.y1"
                        :x2="tail.x2"
                        :y2="tail.y2"
                        :stroke="tail.color"
                        stroke-width="1"
                    />
                    <g
                        v-for="(element, index) in rendered"
                        :key="index"
                        :data-script="element.scriptId"
                        :data-block="element.blockId"
                        :data-kind="element.kind"
                        :style="elementStyle(element)"
                    >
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
                            <!-- 扩展块图标与分隔线是行内元素（上游 `args0` 的
                                 `field_image` 与 `field_vertical_separator`）：图标落在行
                                 内容起点（块左缘 + `BLOCK_ROW_PADDING`），分隔线在图标
                                 右侧一个行内间距处；纵向两者都落在图标行里
                                 （行顶 = 块顶 + `BLOCK_ICON_ROW_TOP`）。 -->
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
                                :x="
                                    element.x +
                                    BLOCK_ROW_PADDING +
                                    BLOCK_ICON_SIZE +
                                    BLOCK_ELEMENT_GAP
                                "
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
                                :style="{fill: slotFillStyle(element, isOpenSlot(element))}"
                            />
                            <!-- 只有需要底色的元素才铺矩形：积木本体的轮廓由
                                 blockPath() 独占，否则矩形会盖掉凹口与圆角。 -->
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
                                :stroke="
                                    element.kind === 'slot' ? slotStrokeStyle(element) : 'none'
                                "
                                stroke-width="1"
                                :style="
                                    isColorSlot(element)
                                        ? undefined
                                        : {
                                              fill:
                                                  element.kind === 'slot'
                                                      ? slotFillStyle(element, isOpenSlot(element))
                                                      : blockFillStyle(element.fill)
                                          }
                                "
                            />
                            <image v-if="hasSlotArrow(element)" v-bind="slotArrowAttrs(element)" />
                            <text
                                v-if="
                                    element.kind === 'slot' &&
                                    element.text !== '' &&
                                    !isColorSlot(element)
                                "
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
                    <!-- 拖拽吸附：发光底 + 黑色 20% 插入剪影（无蓝色虚线选中框） -->
                    <rect
                        v-if="dropIndicator !== null"
                        :x="dropIndicator.glow.x"
                        :y="dropIndicator.glow.y"
                        :width="dropIndicator.glow.w"
                        :height="dropIndicator.glow.h"
                        rx="6"
                        :class="
                            dropIndicator.glow.replacement
                                ? 'block-canvas__glow block-canvas__glow--replacement'
                                : 'block-canvas__glow'
                        "
                    />
                    <rect
                        v-if="dropIndicator !== null"
                        :x="dropIndicator.marker.x"
                        :y="dropIndicator.marker.y"
                        :width="dropIndicator.marker.w"
                        :height="dropIndicator.marker.h"
                        rx="6"
                        class="block-canvas__insertion"
                    />
                    <!-- 连接点高亮（master css.ts：#fc3、宽 4px、无填充） -->
                    <circle
                        v-if="dropIndicator !== null && dropIndicator.connector !== null"
                        :cx="dropIndicator.connector.x"
                        :cy="dropIndicator.connector.y"
                        :r="2"
                        class="block-canvas__connector"
                        vector-effect="non-scaling-stroke"
                    />
                </svg>
                <!-- 注释便签层：黄色便签随工作区一起缩放；折叠态只留顶栏 -->
                <div
                    v-for="entry in renderedComments"
                    :key="entry.id"
                    :class="[
                        'block-canvas__comment',
                        {'block-canvas__comment--min': entry.minimized === true}
                    ]"
                    :style="commentBoxStyle(entry)"
                    @pointerdown.stop
                    @contextmenu="onCommentContextMenu(entry, $event)"
                >
                    <div
                        class="block-canvas__comment-bar"
                        @pointerdown="startCommentDrag($event, entry)"
                        @pointermove="onCommentDragMove"
                        @pointerup="onCommentDragEnd"
                        @pointercancel="onCommentDragEnd"
                    >
                        <button
                            type="button"
                            class="block-canvas__comment-fold"
                            :aria-label="
                                entry.minimized === true
                                    ? t('editor.comment.expand')
                                    : t('editor.comment.collapse')
                            "
                            @click.stop="onCommentFold(entry)"
                        >
                            <img :src="iconUrl('dropdown-arrow.svg')" alt="" />
                        </button>
                        <button
                            type="button"
                            class="block-canvas__comment-delete"
                            :aria-label="t('editor.comment.delete')"
                            @pointerdown.stop
                            @click.stop="onCommentDelete(entry)"
                        >
                            <img :src="iconUrl('delete-x.svg')" alt="" />
                        </button>
                    </div>
                    <textarea
                        v-if="entry.minimized !== true"
                        class="block-canvas__comment-text"
                        :value="entry.text"
                        :placeholder="t('editor.comment.placeholder')"
                        @input="onCommentTextInput"
                        @change="onCommentTextCommit(entry, $event)"
                        @keydown="onCommentTextKeydown(entry, $event)"
                    />
                    <div
                        v-if="entry.minimized !== true"
                        class="block-canvas__comment-handle"
                        @pointerdown="startCommentResize($event, entry)"
                        @pointermove="onCommentResizeMove"
                        @pointerup="onCommentResizeEnd"
                        @pointercancel="onCommentResizeEnd"
                    />
                </div>
            </div>
        </div>
        <!-- 右上角删除区（仅触屏拖拽中出现；拖入松手删除，N2-A） -->
        <div
            v-if="deleteZoneVisible"
            :class="['block-canvas__delete', {'block-canvas__delete--hot': deleteZoneHot}]"
        >
            <img :src="iconUrl('icon--delete.svg')" alt="" />
        </div>
        <!-- 右下缩放三钮：master scratch_zoom_controls（+ 上、− 中、重置 下） -->
        <div class="block-canvas__zoom">
            <button
                type="button"
                class="block-canvas__zoom-btn"
                :aria-label="t('editor.comment.zoomIn')"
                :disabled="!canZoomIn"
                @pointerdown.stop
                @click="handleZoomIn"
            >
                <img :src="iconUrl('zoom-in.svg')" alt="" />
            </button>
            <button
                type="button"
                class="block-canvas__zoom-btn"
                :aria-label="t('editor.comment.zoomOut')"
                :disabled="!canZoomOut"
                @pointerdown.stop
                @click="handleZoomOut"
            >
                <img :src="iconUrl('zoom-out.svg')" alt="" />
            </button>
            <button
                type="button"
                class="block-canvas__zoom-btn block-canvas__zoom-btn--reset"
                :aria-label="t('editor.comment.resetZoom')"
                :disabled="!canZoomReset"
                @pointerdown.stop
                @click="handleZoomReset"
            >
                <img :src="iconUrl('zoom-reset.svg')" alt="" />
            </button>
        </div>
    </div>
</template>

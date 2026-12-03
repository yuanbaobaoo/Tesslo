<script setup lang="ts">
import {computed, onBeforeUnmount, onMounted, ref} from 'vue';

import {useI18n, type MessageKey} from '@/i18n';
import type {AnchorRect} from '../fields/anchor.ts';

/**
 * 触屏长按呼出菜单的时长（毫秒）。
 */
const LONG_PRESS_MS = 500;

/**
 * 长按位移阈值（像素，超出视为滚动/拖拽并取消长按）。
 */
const LONG_PRESS_MOVE_PX = 10;

/**
 * 新建弹层悬停离开后的延迟关闭时长（毫秒；master action-menu CLOSE_DELAY）。
 */
const ADD_MENU_CLOSE_DELAY = 300;

/**
 * 素材种类（决定无障碍文案与列表语义：造型/背景/声音共用同一卡列形态）。
 */
export type AssetSelectorKind = 'costume' | 'backdrop' | 'sound';

/**
 * 素材条目投影（父组件从各自的工程数据派生，卡列只渲染这些字段）。
 */
export interface AssetSelectorEntry {
    /**
     * 素材名。
     */
    name: string;
    /**
     * 素材键（列表 key 用）。
     */
    md5ext: string;
    /**
     * 缩略图地址（objectURL 或图标地址）；缺省显示名称首字符。
     */
    thumbUrl?: string;
    /**
     * 第二行小字（造型「宽 x 高」、声音时长）；缺省不渲染该行。
     */
    details?: string | null;
}

/**
 * 新建菜单项（内容随页不同，由父层定义后传入）。
 */
export interface AssetSelectorAddItem {
    /**
     * 动作标识（emit add 的载荷）。
     */
    mode: string;
    /**
     * 菜单文案。
     */
    label: string;
    /**
     * 菜单图标地址；缺省无图标。
     */
    icon?: string;
    /**
     * 禁用态。
     */
    disabled?: boolean;
    /**
     * 禁用原因提示。
     */
    title?: string;
}

const props = defineProps<{
    /**
     * 素材种类。
     */
    kind: AssetSelectorKind;
    /**
     * 素材条目列表。
     */
    entries: ReadonlyArray<AssetSelectorEntry>;
    /**
     * 当前选中下标。
     */
    selectedIndex: number;
    /**
     * 新建主按钮图标地址。
     */
    addButtonIcon: string;
    /**
     * 新建主按钮标题。
     */
    addButtonTitle: string;
    /**
     * 新建弹出菜单项。
     */
    addItems: ReadonlyArray<AssetSelectorAddItem>;
    /**
     * 空列表提示文案；缺省不显示。
     */
    emptyText?: string;
}>();

const emit = defineEmits<{
    /**
     * 点击/回车选中卡片。
     */
    select: [index: number];
    /**
     * 删除角标点击（确认弹层由父层决定；随事件透传删除钮的视口矩形供气泡锚定）。
     */
    delete: [index: number, origin: AnchorRect];
    /**
     * 右键/触屏长按呼出卡片菜单。
     */
    context: [index: number, clientX: number, clientY: number];
    /**
     * 拖拽排序落定。
     */
    reorder: [from: number, to: number];
    /**
     * 新建菜单项点击。
     */
    add: [mode: string];
}>();

// 种类 → i18n 键（删除确认/无障碍标签用）。
const KIND_LABEL_KEYS: Readonly<Record<AssetSelectorKind, MessageKey>> = {
    costume: 'assetPanel.kind.costume',
    backdrop: 'assetPanel.kind.backdrop',
    sound: 'assetPanel.kind.sound'
};

const {t} = useI18n();

/**
 * 删除角标图标地址（两页共用官方 delete-button 图标）。
 */
const DELETE_ICON = new URL('icons/paint/icon--delete.svg', document.baseURI).href;

// 新建菜单展开态。
const addMenuOpen = ref(false);

// 悬停离开后的延迟关闭计时器（跨过间隙移动指针时保持弹层不闪没）。
let addMenuCloseTimer: number | null = null;

// 拖拽排序的来源下标；null 表示不在拖拽中（落点卡片高亮占位形态）。
const dragIndex = ref<number | null>(null);

// 触屏长按计时器与按下坐标。
let pressTimer: number | null = null;
let pressStart: {x: number; y: number} | null = null;

/**
 * 种类文案（随语言切换）。
 */
const kindLabel = computed(() => t(KIND_LABEL_KEYS[props.kind]));

/**
 * 卡片点击（含键盘回车）：转发选中。
 *
 * @param index - 卡片下标。
 */
function onCardClick(index: number): void {
    emit('select', index);
}

/**
 * 卡片右键：呼出菜单。
 *
 * @param index - 卡片下标。
 * @param event - 右键事件。
 */
function onCardContextMenu(index: number, event: MouseEvent): void {
    emit('context', index, event.clientX, event.clientY);
}

/**
 * 删除角标点击：随事件透传删除钮的视口矩形（父层用它锚定确认气泡）。
 *
 * @param index - 卡片下标。
 * @param event - 点击事件。
 */
function onCardDelete(index: number, event: MouseEvent): void {
    const target = event.currentTarget;
    const origin =
        target instanceof HTMLElement
            ? target.getBoundingClientRect()
            : {left: 0, top: 0, width: 0, height: 0};
    emit('delete', index, origin);
}

/**
 * 卡片触屏按下：开始长按计时（鼠标走右键与拖拽，不计时）。
 *
 * @param index - 卡片下标。
 * @param event - 指针事件。
 */
function onCardPointerDown(index: number, event: PointerEvent): void {
    if (event.pointerType === 'mouse') {
        return;
    }
    pressStart = {x: event.clientX, y: event.clientY};
    pressTimer = window.setTimeout(() => {
        pressTimer = null;
        const start = pressStart;
        if (start !== null) {
            emit('context', index, start.x, start.y);
        }
    }, LONG_PRESS_MS);
}

/**
 * 卡片指针移动：位移超阈值取消长按（视为滚动）。
 *
 * @param event - 指针事件。
 */
function onCardPointerMove(event: PointerEvent): void {
    if (pressTimer === null || pressStart === null) {
        return;
    }
    const moved =
        Math.abs(event.clientX - pressStart.x) > LONG_PRESS_MOVE_PX ||
        Math.abs(event.clientY - pressStart.y) > LONG_PRESS_MOVE_PX;
    if (moved) {
        window.clearTimeout(pressTimer);
        pressTimer = null;
    }
}

/**
 * 卡片指针抬起/取消：结束长按计时。
 */
function onCardPointerUp(): void {
    if (pressTimer !== null) {
        window.clearTimeout(pressTimer);
        pressTimer = null;
    }
}

/**
 * 拖拽排序开始。
 *
 * @param index - 来源下标。
 * @param event - 拖拽事件。
 */
function onCardDragStart(index: number, event: DragEvent): void {
    dragIndex.value = index;
    event.dataTransfer?.setData('text/plain', String(index));
}

/**
 * 拖拽排序：允许放置。
 *
 * @param event - 拖拽事件。
 */
function onCardDragOver(event: DragEvent): void {
    event.preventDefault();
}

/**
 * 拖拽排序：落到目标卡片。
 *
 * @param index - 目标下标。
 */
function onCardDrop(index: number): void {
    const from = dragIndex.value;
    dragIndex.value = null;
    if (from === null || from === index) {
        return;
    }
    emit('reorder', from, index);
}

/**
 * 拖拽中断：清占位态。
 */
function onCardDragEnd(): void {
    dragIndex.value = null;
}

/**
 * 新建主按钮点击/悬停：展开弹层（已展开时幂等；收起走外点/选项点击/移出延迟）。
 */
function openAddMenu(): void {
    cancelAddMenuClose();
    addMenuOpen.value = true;
}

/**
 * 悬停离开：延迟关闭（指针跨过按钮与弹层间隙时不闪没）。
 */
function scheduleCloseAddMenu(): void {
    if (addMenuCloseTimer !== null) {
        return;
    }
    addMenuCloseTimer = window.setTimeout(() => {
        addMenuCloseTimer = null;
        addMenuOpen.value = false;
    }, ADD_MENU_CLOSE_DELAY);
}

/**
 * 取消延迟关闭计时器。
 */
function cancelAddMenuClose(): void {
    if (addMenuCloseTimer !== null) {
        window.clearTimeout(addMenuCloseTimer);
        addMenuCloseTimer = null;
    }
}

/**
 * 新建菜单项点击：转发动作并收起菜单。
 *
 * @param mode - 动作标识。
 */
function onAddClick(mode: string): void {
    cancelAddMenuClose();
    addMenuOpen.value = false;
    emit('add', mode);
}

/**
 * 文档按下：点在新建区之外时收起菜单（卡片菜单由父层自行管理）。
 *
 * @param event - 指针事件。
 */
function onDocumentPointerDown(event: PointerEvent): void {
    const target = event.target as HTMLElement | null;
    if (target !== null && target.closest('.asset-selector__add-wrap') !== null) {
        return;
    }
    addMenuOpen.value = false;
}

onMounted(() => {
    document.addEventListener('pointerdown', onDocumentPointerDown);
});

onBeforeUnmount(() => {
    document.removeEventListener('pointerdown', onDocumentPointerDown);
    cancelAddMenuClose();
    onCardPointerUp();
});
</script>

<template>
    <aside class="asset-selector" :aria-label="t('assetPanel.ariaList', {kind: kindLabel})">
        <div class="asset-selector__list-area">
            <div
                v-for="(entry, index) in entries"
                :key="`${entry.md5ext}-${index}`"
                :data-index="index"
                :class="[
                    'asset-selector__card',
                    {
                        'asset-selector__card--active': index === selectedIndex,
                        'asset-selector__card--placeholder': dragIndex === index
                    }
                ]"
                role="button"
                tabindex="0"
                draggable="true"
                @click="onCardClick(index)"
                @keydown.enter.prevent="onCardClick(index)"
                @contextmenu.prevent="onCardContextMenu(index, $event)"
                @pointerdown="onCardPointerDown(index, $event)"
                @pointermove="onCardPointerMove"
                @pointerup="onCardPointerUp"
                @pointercancel="onCardPointerUp"
                @dragstart="onCardDragStart(index, $event)"
                @dragover="onCardDragOver"
                @drop.prevent="onCardDrop(index)"
                @dragend="onCardDragEnd"
            >
                <span class="asset-selector__number">{{ index + 1 }}</span>
                <span class="asset-selector__image">
                    <img
                        v-if="entry.thumbUrl"
                        class="asset-selector__thumb"
                        :src="entry.thumbUrl"
                        :alt="entry.name"
                    />
                    <span v-else class="asset-selector__thumb asset-selector__thumb--empty">
                        {{ entry.name.slice(0, 1) }}
                    </span>
                </span>
                <span class="asset-selector__info">
                    <span class="asset-selector__name">{{ entry.name }}</span>
                    <span v-if="entry.details" class="asset-selector__details">
                        {{ entry.details }}
                    </span>
                </span>
                <button
                    v-if="index === selectedIndex && entries.length > 1"
                    type="button"
                    class="asset-selector__delete"
                    :title="t('assetPanel.deleteAria', {kind: kindLabel})"
                    :aria-label="t('assetPanel.deleteAria', {kind: kindLabel})"
                    @click.stop="onCardDelete(index, $event)"
                >
                    <img :src="DELETE_ICON" alt="" />
                </button>
            </div>
            <p v-if="emptyText !== undefined && entries.length === 0" class="asset-selector__empty">
                {{ emptyText }}
            </p>
        </div>
        <div class="asset-selector__add-wrap">
            <button
                type="button"
                class="asset-selector__add-main"
                :title="addButtonTitle"
                :aria-label="addButtonTitle"
                :aria-expanded="addMenuOpen"
                @click.stop="openAddMenu"
                @mouseenter="openAddMenu"
                @mouseleave="scheduleCloseAddMenu"
            >
                <img class="asset-selector__add-main__icon" :src="addButtonIcon" alt="" />
            </button>
            <!-- 新建弹层：紫底圆角面板，图标 + 白字行（悬停/点击主按钮展开） -->
            <div
                v-if="addMenuOpen"
                class="asset-selector__add-menu"
                role="menu"
                @click.stop
                @mouseenter="openAddMenu"
                @mouseleave="scheduleCloseAddMenu"
            >
                <button
                    v-for="item in addItems"
                    :key="item.mode"
                    type="button"
                    class="asset-selector__add-item"
                    role="menuitem"
                    :disabled="item.disabled === true"
                    :title="item.title"
                    @click="onAddClick(item.mode)"
                >
                    <img
                        v-if="item.icon"
                        class="asset-selector__add-item__icon"
                        :src="item.icon"
                        alt=""
                    />
                    <span class="asset-selector__add-item__label">{{ item.label }}</span>
                </button>
            </div>
        </div>
    </aside>
</template>

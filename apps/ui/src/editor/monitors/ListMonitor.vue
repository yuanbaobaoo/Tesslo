<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, ref, watch} from 'vue';

import {useI18n} from '@/i18n';

import {
    LIST_MONITOR_MAX_HEIGHT,
    LIST_MONITOR_MAX_WIDTH,
    LIST_MONITOR_MIN_HEIGHT,
    LIST_MONITOR_MIN_WIDTH
} from './monitor-model.ts';
import collapseArrow from '../../assets/icons/dropdown-arrow.svg?inline';

// 翻译函数（列表监视器文案随语言切换）
const {t} = useI18n();

/**
 * 折叠箭头图标（assets/icons 下的官方下拉箭头，内联 data URI）。
 */
const COLLAPSE_ARROW_ICON = collapseArrow;

/**
 * 舞台逻辑宽（拖动范围换算基准，与舞台 480×360 一致）。
 */
const STAGE_WIDTH = 480;

/**
 * 舞台逻辑高。
 */
const STAGE_HEIGHT = 360;

/**
 * 拖动落点 X 上限（与 EditorView 现有监视器拖动的夹取一致）。
 */
const DRAG_MAX_X = 440;

/**
 * 拖动落点 Y 上限。
 */
const DRAG_MAX_Y = 320;

/**
 * 编辑输入的查询选择器（nextTick 后聚焦用）。
 */
const EDIT_INPUT_SELECTOR = '.list-monitor__input';

const props = withDefaults(
    defineProps<{
        /**
         * 列表名（标题行）。
         */
        name: string;
        /**
         * 条目（逐项字符串化）。
         */
        items: readonly string[];
        /**
         * 舞台坐标 X（0..480）。
         */
        x: number;
        /**
         * 舞台坐标 Y（0..360）。
         */
        y: number;
        /**
         * 显示宽（px）。
         */
        width: number;
        /**
         * 显示高（px）。
         */
        height: number;
        /**
         * 帧被截断时只拿到了部分条目。
         */
        truncated?: boolean;
        /**
         * 折叠态（只显示标题行）。
         */
        minimized?: boolean;
        /**
         * 是否允许行内编辑/增删（导出播放器只读）。
         */
        editable?: boolean;
    }>(),
    {
        truncated: false,
        minimized: false,
        editable: true
    }
);

const emit = defineEmits<{
    (e: 'move', x: number, y: number): void;
    (e: 'resize', width: number, height: number): void;
    (e: 'toggle-minimized'): void;
    (e: 'update-item', index: number, value: string): void;
    /**
     * 回车：提交当前行并在 insertAt（0 基）插入空行（master Enter / Shift+Enter）。
     */
    (e: 'commit-insert', index: number, value: string, insertAt: number): void;
    (e: 'remove-item', index: number): void;
    (e: 'add'): void;
    (e: 'close'): void;
    (e: 'menu', x: number, y: number): void;
}>();

// 正在就地编辑的条目下标；null 表示没有编辑
const editingIndex = ref<number | null>(null);
// 编辑中的文本
const editingValue = ref('');
// 回车插行后等待新行出现再进入编辑的下标；null 表示没有待续编辑
const pendingEditIndex = ref<number | null>(null);
// 根元素引用（聚焦编辑输入框用）
const rootRef = ref<HTMLElement | null>(null);
// 当前窗口级手势监听的清理函数；null 表示没有进行中的手势
let detachGesture: (() => void) | null = null;

/**
 * 根元素定位样式：单位在 JS 侧拼好，模板不写带单位的内联样式。
 */
const rootStyle = computed(() => {
    const style: Record<string, string> = {
        left: `${(props.x / STAGE_WIDTH) * 100}%`,
        top: `${(props.y / STAGE_HEIGHT) * 100}%`,
        width: `${props.width}px`
    };
    if (!props.minimized) {
        style.height = `${props.height}px`;
    }
    return style;
});

/**
 * 条目变化时收拢越界的编辑态（运行中脚本可能缩短列表）。
 *
 * 只处理"行消失"：仍在编辑的行即使运行帧刷新了内容也不覆盖输入框， 编辑锁是 `editingIndex`（组件与列表一一对应，等价于「列表 ID + 下标」）。
 */
watch(
    () => props.items.length,
    length => {
        // 回车插行是异步生效的（运行态等下一帧、停止态等工程重载），
        // 新行真正出现后再进入编辑，避免对旧索引聚焦。
        if (pendingEditIndex.value !== null && pendingEditIndex.value < length) {
            const target = pendingEditIndex.value;
            pendingEditIndex.value = null;
            void startEdit(target);
        }
        if (editingIndex.value !== null && editingIndex.value >= length) {
            editingIndex.value = null;
            editingValue.value = '';
        }
    }
);

/**
 * 挂窗口级 pointermove/pointerup 手势；pointerup 或组件卸载时移除。
 *
 * @param onMove - 指针移动回调。
 */
function beginGesture(onMove: (event: PointerEvent) => void): void {
    const up = (): void => {
        if (detachGesture !== null) {
            detachGesture();
        }
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', up, {once: true});
    detachGesture = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', up);
        detachGesture = null;
    };
}

/**
 * 提交正在编辑的条目（回车与失焦都会走这里，防重复提交）。
 */
function commitEdit(): void {
    if (editingIndex.value === null) {
        return;
    }
    const index = editingIndex.value;
    const value = editingValue.value;
    editingIndex.value = null;
    editingValue.value = '';
    emit('update-item', index, value);
}

/**
 * 回车提交并在下/上方插入空行（master `handleKeyPress` 语义）。
 *
 * Enter 插到当前行下方，Shift+Enter 插到当前行上方（原内容下移）。
 *
 * @param event - 键盘事件（读 shiftKey）。
 */
function handleEnter(event: KeyboardEvent): void {
    if (editingIndex.value === null) {
        return;
    }
    const index = editingIndex.value;
    const value = editingValue.value;
    editingIndex.value = null;
    editingValue.value = '';
    const insertAt = event.shiftKey ? index : index + 1;
    pendingEditIndex.value = insertAt;
    emit('commit-insert', index, value, insertAt);
}

/**
 * 取消正在编辑的条目（Esc）：不提交，直接丢弃输入。
 */
function cancelEdit(): void {
    pendingEditIndex.value = null;
    editingIndex.value = null;
    editingValue.value = '';
}

/**
 * 点击条目进入就地编辑，并选中文本方便整体替换。
 *
 * 运行中与停止态同一入口：运行中由父层走 wasm 热改，停止态回写工程 JSON。
 *
 * @param index - 条目下标。
 */
async function startEdit(index: number): Promise<void> {
    if (!props.editable) {
        return;
    }
    if (editingIndex.value === index) {
        return;
    }
    commitEdit();
    editingIndex.value = index;
    editingValue.value = props.items[index] ?? '';
    await nextTick();
    const input = rootRef.value?.querySelector<HTMLInputElement>(EDIT_INPUT_SELECTOR);
    if (input !== null && input !== undefined) {
        input.focus();
        input.select();
    }
}

/**
 * 删除正在编辑的条目（✖ 按钮；pointerdown 抢在失焦提交之前）。
 *
 * @param index - 条目下标。
 */
function removeRow(index: number): void {
    editingIndex.value = null;
    editingValue.value = '';
    emit('remove-item', index);
}

/**
 * 开始拖动监视器（标题行与列表主体都可拖；输入框等 no-drag 元素除外）。 拖动中持续发 move，由父层回写位置。
 *
 * @param event - 指针事件。
 */
function startDrag(event: PointerEvent): void {
    if (event.button !== 0) {
        return;
    }
    const source = event.target as HTMLElement;
    if (source.closest('.no-drag') !== null) {
        return;
    }
    const rect = rootRef.value?.getBoundingClientRect();
    if (rect === undefined || rect === null) {
        return;
    }
    // 编辑中的条目先提交，避免拖动与文本输入叠加
    commitEdit();
    const startX = event.clientX;
    const startY = event.clientY;
    const originX = props.x;
    const originY = props.y;
    beginGesture(moveEvent => {
        const nextX = Math.max(
            0,
            Math.min(
                DRAG_MAX_X,
                originX + ((moveEvent.clientX - startX) / rect.width) * STAGE_WIDTH
            )
        );
        const nextY = Math.max(
            0,
            Math.min(
                DRAG_MAX_Y,
                originY + ((moveEvent.clientY - startY) / rect.height) * STAGE_HEIGHT
            )
        );
        emit('move', nextX, nextY);
    });
    event.preventDefault();
}

/**
 * 右下角拖柄改尺寸（master 语义：宽 100..480、高 60..360）；拖动中持续发 resize。
 *
 * @param event - 指针事件。
 */
function startResize(event: PointerEvent): void {
    if (event.button !== 0) {
        return;
    }
    const startX = event.clientX;
    const startY = event.clientY;
    const originWidth = props.width;
    const originHeight = props.height;
    beginGesture(moveEvent => {
        const nextWidth = Math.max(
            LIST_MONITOR_MIN_WIDTH,
            Math.min(LIST_MONITOR_MAX_WIDTH, originWidth + (moveEvent.clientX - startX))
        );
        const nextHeight = Math.max(
            LIST_MONITOR_MIN_HEIGHT,
            Math.min(LIST_MONITOR_MAX_HEIGHT, originHeight + (moveEvent.clientY - startY))
        );
        emit('resize', nextWidth, nextHeight);
    });
    event.preventDefault();
    event.stopPropagation();
}

/**
 * 右键呼出监视器菜单（父层渲染，位置用屏幕坐标）。
 *
 * @param event - 鼠标事件。
 */
function openMenu(event: MouseEvent): void {
    emit('menu', event.clientX, event.clientY);
}

onBeforeUnmount(() => {
    // 兜底清掉进行中的窗口级手势监听
    if (detachGesture !== null) {
        detachGesture();
    }
});
</script>

<template>
    <div
        ref="rootRef"
        :class="['list-monitor', {'list-monitor--minimized': minimized}]"
        :style="rootStyle"
        @pointerdown="startDrag"
        @dblclick="emit('toggle-minimized')"
        @contextmenu.prevent="openMenu"
    >
        <div class="list-monitor__header">
            <span class="list-monitor__name">{{ name }}</span>
            <button
                type="button"
                class="list-monitor__collapse no-drag"
                :aria-label="
                    minimized ? t('editor.listMonitor.expand') : t('editor.listMonitor.collapse')
                "
                @click="emit('toggle-minimized')"
            >
                <img class="list-monitor__collapse-icon" :src="COLLAPSE_ARROW_ICON" alt="" />
            </button>
        </div>
        <template v-if="!minimized">
            <div class="list-monitor__body">
                <div v-if="items.length === 0" class="list-monitor__empty">
                    {{ t('editor.listMonitor.empty') }}
                </div>
                <template v-else>
                    <div v-for="(item, index) in items" :key="index" class="list-monitor__row">
                        <span class="list-monitor__index">{{ index + 1 }}</span>
                        <div
                            class="list-monitor__value"
                            :class="{'list-monitor__value--editing': editingIndex === index}"
                            tabindex="0"
                            @click.stop="startEdit(index)"
                            @dblclick.stop="startEdit(index)"
                            @keydown.enter.stop.prevent="startEdit(index)"
                        >
                            <div v-if="editingIndex === index" class="list-monitor__editor">
                                <input
                                    v-model="editingValue"
                                    class="list-monitor__input no-drag"
                                    type="text"
                                    spellcheck="false"
                                    @keydown.enter.stop.prevent="handleEnter($event)"
                                    @keydown.esc.stop.prevent="cancelEdit"
                                    @blur="commitEdit"
                                />
                                <button
                                    type="button"
                                    class="list-monitor__remove no-drag"
                                    :aria-label="t('editor.listMonitor.deleteItem')"
                                    @pointerdown.prevent="removeRow(index)"
                                >
                                    ✖︎
                                </button>
                            </div>
                            <span v-else class="list-monitor__text">{{ item }}</span>
                        </div>
                    </div>
                    <div v-if="truncated" class="list-monitor__truncated">
                        {{ t('editor.listMonitor.truncated', {count: items.length}) }}
                    </div>
                </template>
            </div>
            <div class="list-monitor__footer">
                <button
                    type="button"
                    class="list-monitor__add no-drag"
                    :aria-label="t('editor.listMonitor.addItem')"
                    :disabled="!editable"
                    @click="emit('add')"
                >
                    +
                </button>
                <span class="list-monitor__length">{{
                    t('editor.listMonitor.length', {count: items.length})
                }}</span>
                <span
                    class="list-monitor__resize no-drag"
                    :aria-label="t('editor.listMonitor.resize')"
                    @pointerdown="startResize"
                >
                    =
                </span>
            </div>
        </template>
    </div>
</template>

<style lang="scss" scoped>
/* master monitor.css 的 list-monitor 系列：白头栏/白脚栏 + 浅蓝底 + 橙色条目格。 */
.list-monitor {
    position: absolute;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: var(--t-radius);
    background: var(--t-ui-primary);
    color: var(--t-text-primary);
    font-size: var(--t-font-size-sm);
    font-family: var(--t-font-family);
    cursor: move;
    touch-action: none;
    user-select: none;
}

.list-monitor--minimized {
    height: auto;
}

/* 标题行：白底粗体居中；折叠箭头按钮靠右。 */
.list-monitor__header {
    position: relative;
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: center;
    width: 100%;
    padding: 3px;
    background: var(--t-ui-white);
    border-bottom: 1px solid var(--t-ui-black-transparent);
    color: var(--t-text-primary);
    font-weight: bold;
}

.list-monitor__name {
    overflow: hidden;
    padding: 0 var(--t-space-lg);
    text-overflow: ellipsis;
    white-space: nowrap;
}

.list-monitor__collapse {
    position: absolute;
    right: 2px;
    top: 50%;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1rem;
    height: 1rem;
    padding: 0;
    border: 0;
    background: none;
    cursor: pointer;
    transform: translateY(-50%);
    rotate: 0deg;

    &:focus-visible {
        @include focus-ring(2px);
    }
}

.list-monitor__collapse-icon {
    width: 0.8rem;
    height: auto;
}

/* 折叠态箭头翻转指向上 */
.list-monitor--minimized .list-monitor__collapse {
    rotate: 180deg;
}

/* 条目区：flex 撑满并滚动（master 为虚拟滚动列表，这里用原生滚动）。 */
.list-monitor__body {
    flex: 1;
    min-height: 0;
    width: 100%;
    overflow-x: hidden;
    overflow-y: auto;
}

.list-monitor__row {
    display: flex;
    flex-direction: row;
    flex-shrink: 0;
    align-items: center;
    justify-content: space-around;
    padding: 2px;
}

.list-monitor__index {
    margin: 0 3px;
    color: var(--t-text-primary);
    font-weight: bold;
}

.list-monitor__value {
    flex-grow: 1;
    min-width: 2.5rem;
    height: 1.375rem;
    margin: 0 3px;
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: var(--t-radius);
    background: var(--t-monitor-list-value-bg);
    color: var(--t-monitor-list-value-text);
    text-align: left;
    cursor: pointer;

    &:focus-visible {
        @include focus-ring(2px);
    }
}

.list-monitor__value--editing {
    padding: 0;
}

.list-monitor__text {
    display: block;
    min-height: 1.375rem;
    padding: 3px 5px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: pre;
}

/* 编辑态：黑 10% 底的行内输入 + 删除按钮（master input-wrapper）。 */
.list-monitor__editor {
    position: relative;
    display: flex;
    overflow: hidden;
    align-items: center;
    height: 100%;
    background: var(--t-ui-black-transparent-10);
}

.list-monitor__input {
    flex: 1 1 auto;
    width: 0;
    padding: 3px 5px;
    border: 0;
    background: none;
    color: var(--t-monitor-list-value-text);
    font: inherit;
    font-size: var(--t-font-size-sm);
    user-select: text;

    &:focus {
        outline: none;
    }
}

.list-monitor__remove {
    padding: 0 5px 0 0;
    border: 0;
    background: none;
    color: var(--t-monitor-list-value-text);
    cursor: pointer;
    font-size: var(--t-font-size-sm);
}

.list-monitor__empty {
    width: 100%;
    padding: 5px;
    text-align: center;
}

/* 截断提示：置底弱化文案（帧协议 100_000 条上限的展示态）。 */
.list-monitor__truncated {
    padding: 3px 5px;
    color: var(--t-text-secondary);
    font-weight: normal;
    text-align: center;
}

/* 底栏：+ 添加 / 长度 N / = 调整大小（master list-footer）。 */
.list-monitor__footer {
    display: flex;
    flex-shrink: 0;
    align-items: center;
    justify-content: space-between;
    width: 100%;
    padding: 3px;
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font-weight: bold;
}

.list-monitor__add {
    margin-right: 3px;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    cursor: pointer;
    font: inherit;
    font-weight: bold;

    &:focus-visible {
        @include focus-ring(2px);
    }
}

.list-monitor__length {
    text-align: center;
}

.list-monitor__resize {
    margin-left: 3px;
    cursor: nwse-resize;
}
</style>

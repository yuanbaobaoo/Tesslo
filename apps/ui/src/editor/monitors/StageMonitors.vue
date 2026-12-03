<script setup lang="ts">
import {computed, ref} from 'vue';

import {getActiveCoreSession} from '@/engine';
import {useI18n} from '@/i18n';

import ListMonitor from './ListMonitor.vue';
import type {StageListItem, StageMonitorItem} from './monitor-view.ts';

// 翻译函数（监视器右键菜单随语言切换）
const {t} = useI18n();
// 舞台内在宽（480 单位，监视器坐标系的满幅）
const STAGE_WIDTH_UNITS = 480;
// 舞台内在高（360 单位，监视器坐标系的满幅）
const STAGE_HEIGHT_UNITS = 360;
// 监视器可拖动的 X 上限（master monitor-list 拖柄夹取，保持编辑器现状）
const DRAG_MAX_X = 440;
// 监视器可拖动的 Y 上限
const DRAG_MAX_Y = 320;

const props = withDefaults(
    defineProps<{
        /**
         * 变量/opcode 监视器视图（monitor-view buildStageMonitorItems 的输出）。
         */
        monitors: ReadonlyArray<StageMonitorItem>;
        /**
         * 列表监视器视图（monitor-view buildStageListItems 的输出）。
         */
        listMonitors: ReadonlyArray<StageListItem>;
        /**
         * 舞台缩放比例（monitor-list scaler 语义；1 表示不缩放）。
         */
        scale: number;
        /**
         * 当前打开右键菜单的监视器 ID；空串表示全部关闭（受控状态）。
         */
        openMenuId?: string;
        /**
         * 是否启用拖动/双击/右键交互（导出播放器只保留滑杆）。
         */
        interactive?: boolean;
    }>(),
    {
        openMenuId: '',
        interactive: true
    }
);

const emit = defineEmits<{
    /**
     * 拖动中：舞台单位坐标已变化（父级写回工程 JSON）。
     */
    (e: 'monitor-move', id: string, x: number, y: number): void;
    /**
     * 拖动结束（父级在此回写宿主）。
     */
    (e: 'monitor-move-end'): void;
    /**
     * 双击：在大字/默认两态间切换。
     */
    (e: 'monitor-dblclick', id: string): void;
    /**
     * 右键：打开该监视器的菜单。
     */
    (e: 'monitor-menu', id: string): void;
    /**
     * 滑杆拖动。
     */
    (e: 'slider-input', id: string, value: number): void;
    /**
     * 菜单：切换显示模式。
     */
    (e: 'menu-mode', id: string, mode: 'default' | 'large' | 'slider'): void;
    /**
     * 菜单：打开「改变滑块范围」。
     */
    (e: 'menu-range', id: string): void;
    /**
     * 菜单：隐藏监视器。
     */
    (e: 'menu-hide', id: string): void;
    /**
     * 列表监视器拖动/改尺寸。
     */
    (
        e: 'list-geometry',
        id: string,
        geometry: {x?: number; y?: number; width?: number; height?: number}
    ): void;
    /**
     * 列表监视器折叠切换。
     */
    (e: 'list-toggle-minimized', id: string): void;
    /**
     * 列表条目就地编辑。
     */
    (e: 'list-update-item', id: string, index: number, value: string): void;
    /**
     * 列表回车提交 + 指定位置插空行（index / insertAt 均为 0 基）。
     */
    (e: 'list-commit-insert', id: string, index: number, value: string, insertAt: number): void;
    /**
     * 列表条目删除。
     */
    (e: 'list-remove-item', id: string, index: number): void;
    /**
     * 列表追加空条目。
     */
    (e: 'list-add', id: string): void;
    /**
     * 列表右键菜单（fixed 屏幕坐标）。
     */
    (e: 'list-menu', id: string, x: number, y: number): void;
}>();

// 拖动会话（起点屏幕坐标 + 起点舞台坐标 + 监视器矩形）；null 表示没在拖动
const dragSession = ref<{
    id: string;
    startX: number;
    startY: number;
    x: number;
    y: number;
    rect: DOMRect;
} | null>(null);

/**
 * 监视器层的缩放样式（master stageSizeToTransform：比例 1 时不加 transform）。
 */
const scalerStyle = computed(() => {
    if (props.scale === 1) {
        return {};
    }
    return {transform: `scale(${props.scale}, ${props.scale})`};
});

/**
 * 监视器的百分比定位样式（舞台单位 → 480×360 百分比）。
 *
 * @param monitor - 监视器视图。
 * @returns 定位样式。
 */
function monitorPosStyle(monitor: StageMonitorItem): Record<string, string> {
    return {
        left: `${(monitor.x / STAGE_WIDTH_UNITS) * 100}%`,
        top: `${(monitor.y / STAGE_HEIGHT_UNITS) * 100}%`
    };
}

/**
 * 数值胶囊底色样式（opcode 报告器按分类色，变量用默认令牌色）。
 *
 * @param monitor - 监视器视图。
 * @returns 背景样式；默认色时 undefined。
 */
function valueStyle(monitor: StageMonitorItem): Record<string, string> | undefined {
    return monitor.color !== null ? {background: monitor.color} : undefined;
}

/**
 * 开始拖动变量监视器：位移按监视器矩形映射回 480×360 舞台单位并夹取。 交互关闭（播放器形态）时不启动。
 *
 * @param event - 指针事件。
 * @param monitor - 监视器视图。
 */
function startMonitorDrag(event: PointerEvent, monitor: StageMonitorItem): void {
    if (!props.interactive || event.button !== 0) {
        return;
    }
    const target = event.currentTarget as HTMLElement;
    const rect = target.parentElement?.getBoundingClientRect() ?? target.getBoundingClientRect();
    dragSession.value = {
        id: monitor.id,
        startX: event.clientX,
        startY: event.clientY,
        x: monitor.x,
        y: monitor.y,
        rect
    };
    const move = (moveEvent: PointerEvent): void => {
        const session = dragSession.value;
        if (session === null) {
            return;
        }
        const nextX = Math.max(
            0,
            Math.min(
                DRAG_MAX_X,
                session.x + ((moveEvent.clientX - session.startX) / rect.width) * STAGE_WIDTH_UNITS
            )
        );
        const nextY = Math.max(
            0,
            Math.min(
                DRAG_MAX_Y,
                session.y +
                    ((moveEvent.clientY - session.startY) / rect.height) * STAGE_HEIGHT_UNITS
            )
        );
        emit('monitor-move', session.id, nextX, nextY);
    };
    const up = (): void => {
        dragSession.value = null;
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        emit('monitor-move-end');
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up, {once: true});
    event.preventDefault();
}

/**
 * 滑杆输入换算成数值后上报。
 *
 * @param id - 监视器 ID。
 * @param event - 输入事件。
 */
function onSliderInput(id: string, event: Event): void {
    const value = Number((event.target as HTMLInputElement).value);
    if (Number.isFinite(value)) {
        emit('slider-input', id, value);
    }
}

/**
 * 列表条目就地编辑：运行中走 wasm 热改，停止态回写工程 JSON。
 *
 * 运行中不回写工程是有意的：工程回写会触发播放器重载并停掉线程， 热改只改运行时，监视器内容由下一帧的脏列表刷新。
 *
 * @param id - 列表监视器 ID（= 列表 ID）。
 * @param index - 条目下标（0 基，wasm ABI 用 1 基）。
 * @param value - 新文本。
 */
function updateListItem(id: string, index: number, value: string): void {
    if (!props.interactive) {
        return;
    }
    const session = getActiveCoreSession();
    if (session !== null && session.isRunning() && session.setListItem(id, index + 1, value)) {
        return;
    }
    emit('list-update-item', id, index, value);
}

/**
 * 回车提交并在指定位置插空行：运行中两次 wasm 调用，停止态一次工程回写。
 *
 * 两种写入必须成组处理：先提交当前行，再在 `insertAt` 插空行；拆成两个 工程事件会用同一份旧快照互相覆盖。
 *
 * @param id - 列表监视器 ID（= 列表 ID）。
 * @param index - 被提交行的下标（0 基）。
 * @param value - 提交的文本。
 * @param insertAt - 空行插入位置（0 基；下移/上插由列表组件决定）。
 */
function commitInsertListItem(id: string, index: number, value: string, insertAt: number): void {
    if (!props.interactive) {
        return;
    }
    const session = getActiveCoreSession();
    if (
        session !== null &&
        session.isRunning() &&
        session.setListItem(id, index + 1, value) &&
        session.insertListItem(id, insertAt + 1, '')
    ) {
        return;
    }
    emit('list-commit-insert', id, index, value, insertAt);
}

/**
 * 删除列表条目：运行中走 wasm 热改，停止态回写工程 JSON。
 *
 * @param id - 列表监视器 ID（= 列表 ID）。
 * @param index - 条目下标（0 基）。
 */
function removeListItem(id: string, index: number): void {
    if (!props.interactive) {
        return;
    }
    const session = getActiveCoreSession();
    if (session !== null && session.isRunning() && session.deleteListItem(id, index + 1)) {
        return;
    }
    emit('list-remove-item', id, index);
}

/**
 * 末尾追加空条目：运行中走 wasm 热改，停止态回写工程 JSON。
 *
 * @param id - 列表监视器 ID（= 列表 ID）。
 */
function addListItem(id: string): void {
    if (!props.interactive) {
        return;
    }
    const session = getActiveCoreSession();
    if (session !== null && session.isRunning()) {
        const length = session.listLength(id);
        if (length >= 0 && session.insertListItem(id, length + 1, '')) {
            return;
        }
    }
    emit('list-add', id);
}
</script>

<template>
    <div class="scratch-monitors">
        <!-- 监视器层按舞台比例整体缩放（monitor-list.css scaler 语义） -->
        <div class="scratch-monitors__scaler" :style="scalerStyle">
            <div
                v-for="monitor in monitors"
                :key="monitor.id"
                :class="['scratch-monitor', `scratch-monitor--${monitor.mode}`]"
                :style="monitorPosStyle(monitor)"
                @pointerdown="startMonitorDrag($event, monitor)"
                @dblclick.stop="emit('monitor-dblclick', monitor.id)"
                @contextmenu.prevent.stop="emit('monitor-menu', monitor.id)"
            >
                <span>
                    {{ monitor.name }}
                    <template v-if="monitor.mode === 'slider'">· {{ monitor.value }}</template>
                </span>
                <b v-if="monitor.mode !== 'slider'" :style="valueStyle(monitor)">
                    {{ monitor.value }}
                </b>
                <input
                    v-else-if="monitor.variableMonitor"
                    type="range"
                    :min="monitor.min"
                    :max="monitor.max"
                    :value="Number(monitor.value)"
                    @input="onSliderInput(monitor.id, $event)"
                />
                <div
                    v-if="openMenuId === monitor.id"
                    class="scratch-monitor-menu menu"
                    @pointerdown.stop
                >
                    <button
                        type="button"
                        class="menu__item"
                        @click="emit('menu-mode', monitor.id, 'default')"
                    >
                        {{ t('editor.monitorMenu.normal') }}
                    </button>
                    <button
                        type="button"
                        class="menu__item"
                        @click="emit('menu-mode', monitor.id, 'large')"
                    >
                        {{ t('editor.monitorMenu.large') }}
                    </button>
                    <button
                        v-if="monitor.variableMonitor"
                        type="button"
                        class="menu__item"
                        @click="emit('menu-mode', monitor.id, 'slider')"
                    >
                        {{ t('editor.monitorMenu.slider') }}
                    </button>
                    <button
                        v-if="monitor.variableMonitor && monitor.mode === 'slider'"
                        type="button"
                        class="menu__item"
                        @click="emit('menu-range', monitor.id)"
                    >
                        {{ t('editor.monitorMenu.changeRange') }}
                    </button>
                    <button type="button" class="menu__item" @click="emit('menu-hide', monitor.id)">
                        {{ t('editor.monitorMenu.hide') }}
                    </button>
                </div>
            </div>
            <!-- 列表监视器（master list-monitor） -->
            <ListMonitor
                v-for="listMonitor in listMonitors"
                :key="listMonitor.id"
                :name="listMonitor.name"
                :items="listMonitor.items"
                :x="listMonitor.x"
                :y="listMonitor.y"
                :width="listMonitor.width"
                :height="listMonitor.height"
                :truncated="listMonitor.truncated"
                :minimized="listMonitor.minimized"
                :editable="interactive"
                @move="(x, y) => emit('list-geometry', listMonitor.id, {x, y})"
                @resize="(width, height) => emit('list-geometry', listMonitor.id, {width, height})"
                @toggle-minimized="emit('list-toggle-minimized', listMonitor.id)"
                @update-item="(index, value) => updateListItem(listMonitor.id, index, value)"
                @commit-insert="
                    (index, value, insertAt) =>
                        commitInsertListItem(listMonitor.id, index, value, insertAt)
                "
                @remove-item="index => removeListItem(listMonitor.id, index)"
                @add="addListItem(listMonitor.id)"
                @menu="(x, y) => emit('list-menu', listMonitor.id, x, y)"
            />
        </div>
    </div>
</template>

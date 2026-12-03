// 监视器纯逻辑模型：列表快照合并（帧 v12）、project.monitors 里列表监视器
// 记录的读写、滑块范围输入解析。不碰 DOM 与播放器，所有函数保持可单测。
// 口径对照：monitor id = 列表 ID（master sb3.js deserializeMonitor 对
// data_listcontents 直接用 monitorData.id 查 target.variables）、opcode
// `data_listcontents`、params.LIST = 列表名、mode 'list'。

import type {ListSnapshot} from '../../engine/wasm/frame.ts';

/**
 * 列表监视器的 opcode（与官方 sb3 的 monitor.opcode 一致）。
 */
export const LIST_MONITOR_OPCODE = 'data_listcontents';

/**
 * 列表监视器的模式（sb3 monitor.mode = 'list'）。
 */
export const LIST_MONITOR_MODE = 'list';

/**
 * 列表监视器 params 里的列表名字段（sb3 params.LIST）。
 */
export const LIST_MONITOR_PARAM = 'LIST';

/**
 * 列表监视器默认显示宽（master list-monitor.jsx defaultProps width 110）。
 */
export const LIST_MONITOR_DEFAULT_WIDTH = 110;

/**
 * 列表监视器默认显示高（master list-monitor.jsx defaultProps height 200）。
 */
export const LIST_MONITOR_DEFAULT_HEIGHT = 200;

/**
 * 列表监视器宽度可调范围（master containers/list-monitor.jsx 拖柄夹取 100..480）。
 */
export const LIST_MONITOR_MIN_WIDTH = 100;
export const LIST_MONITOR_MAX_WIDTH = 480;

/**
 * 列表监视器高度可调范围（master 同上，60..360）。
 */
export const LIST_MONITOR_MIN_HEIGHT = 60;
export const LIST_MONITOR_MAX_HEIGHT = 360;

/**
 * Project.monitors 里一条监视器记录（与 EditorView 内联 ProjectJson 口径一致， 字段全可选以兼容存量工程）。
 */
export interface MonitorRecordJson {
    readonly id?: string;
    readonly opcode?: string;
    readonly params?: Readonly<Record<string, unknown>>;
    readonly value?: unknown;
    readonly mode?: string;
    readonly visible?: boolean;
    readonly x?: number;
    readonly y?: number;
    readonly variable?: string;
    readonly spriteName?: string | null;
    readonly sliderMin?: number;
    readonly sliderMax?: number;
    readonly isDiscrete?: boolean;
    readonly width?: number;
    readonly height?: number;
}

/**
 * 列表监视器缓存：键为 (targetId, listId) 组合键，值是最新快照。
 */
export type ListCache = ReadonlyMap<string, ListSnapshot>;

/**
 * 滑块范围解析结果（min/max 已按大小归位）。
 */
export interface SliderRange {
    /**
     * 最小值（两者中较小者）。
     */
    readonly min: number;
    /**
     * 最大值（两者中较大者）。
     */
    readonly max: number;
    /**
     * 是否整数档（两个输入都不含小数点）；false 时滑杆按 0.01 步进。
     */
    readonly discrete: boolean;
}

/**
 * 滑块范围对话框的初始输入文本。
 */
export interface SliderRangeInputs {
    /**
     * 最小值输入文本。
     */
    readonly minText: string;
    /**
     * 最大值输入文本。
     */
    readonly maxText: string;
}

/**
 * 列表监视器勾选/取消的写入负载（与现有变量监视器 toggleDataMonitor 同口径）。
 */
export interface ListMonitorToggle {
    /**
     * 列表 ID（同时作为监视器 ID）。
     */
    readonly listId: string;
    /**
     * 列表名（写入 params.LIST 与 variable 展示字段）。
     */
    readonly listName: string;
    /**
     * 局部列表所属角色名；全局列表为 null。
     */
    readonly spriteName: string | null;
    /**
     * 是否勾选（显示）。
     */
    readonly checked: boolean;
    /**
     * 新建记录的舞台坐标 X。
     */
    readonly x: number;
    /**
     * 新建记录的舞台坐标 Y。
     */
    readonly y: number;
}

/**
 * 缓存键分隔符：控制字符，ID 不会出现，避免 targetId/listId 拼接歧义。
 */
const CACHE_KEY_SEPARATOR = '\u001f';

/**
 * 生成列表缓存键。
 *
 * @param targetId - 所属目标 ID。
 * @param listId - 列表 ID。
 * @returns 组合键。
 */
export function listCacheKey(targetId: string, listId: string): string {
    return `${targetId}${CACHE_KEY_SEPARATOR}${listId}`;
}

/**
 * 按 M4-core 约定合并列表快照：全量帧整体重建，增量帧按 (targetId, listId) 覆盖， 其余保留。空表保留；truncated 随帧透传；不修改传入缓存。
 *
 * @param cache - 上次合并后的缓存。
 * @param frameLists - 本帧携带的列表快照。
 * @param listsFull - 本帧是否全量快照。
 * @returns 新缓存。
 */
export function mergeListSnapshots(
    cache: ListCache,
    frameLists: readonly ListSnapshot[],
    listsFull: boolean
): ListCache {
    if (listsFull) {
        const rebuilt = new Map<string, ListSnapshot>();
        for (const snapshot of frameLists) {
            rebuilt.set(listCacheKey(snapshot.targetId, snapshot.listId), snapshot);
        }
        return rebuilt;
    }
    const merged = new Map(cache);
    for (const snapshot of frameLists) {
        merged.set(listCacheKey(snapshot.targetId, snapshot.listId), snapshot);
    }
    return merged;
}

/**
 * 从缓存里取一个列表的快照；给了 targetId 时优先精确匹配。
 *
 * @param cache - 列表缓存。
 * @param listId - 列表 ID。
 * @param targetId - 可选的所属目标 ID。
 * @returns 命中的快照；没有为 undefined。
 */
export function findListSnapshot(
    cache: ListCache,
    listId: string,
    targetId?: string
): ListSnapshot | undefined {
    if (targetId !== undefined) {
        const exact = cache.get(listCacheKey(targetId, listId));
        if (exact !== undefined) {
            return exact;
        }
    }
    for (const snapshot of cache.values()) {
        if (snapshot.listId === listId) {
            return snapshot;
        }
    }
    return undefined;
}

/**
 * 是否列表监视器记录（opcode data_listcontents + mode list）。
 *
 * @param monitor - 监视器记录。
 * @returns 是列表监视器。
 */
export function isListMonitorRecord(monitor: MonitorRecordJson): boolean {
    return monitor.opcode === LIST_MONITOR_OPCODE && monitor.mode === LIST_MONITOR_MODE;
}

/**
 * 选出舞台上应显示的列表监视器记录（可见的列表模式记录，按数组顺序）。
 *
 * @param monitors - Project.monitors。
 * @returns 可见列表监视器记录。
 */
export function selectVisibleListMonitors(
    monitors: readonly MonitorRecordJson[] | undefined
): readonly MonitorRecordJson[] {
    return (monitors ?? []).filter(
        monitor => monitor.mode === LIST_MONITOR_MODE && monitor.visible !== false
    );
}

/**
 * 列表监视器是否已勾选（存在 visible 不为 false 的记录）。
 *
 * @param monitors - Project.monitors。
 * @param listId - 列表 ID。
 * @returns 已勾选。
 */
export function isListMonitored(
    monitors: readonly MonitorRecordJson[] | undefined,
    listId: string
): boolean {
    return (monitors ?? []).some(monitor => monitor.id === listId && monitor.visible !== false);
}

/**
 * 勾选/取消勾选列表监视器：勾选立即新增（缺记录时），取消只写 visible=false， 已有记录同步列表名与作用域；返回新数组，不修改入参。
 *
 * @param monitors - Project.monitors。
 * @param request - 勾选负载。
 * @returns 新的监视器记录数组。
 */
export function toggleListMonitor(
    monitors: readonly MonitorRecordJson[],
    request: ListMonitorToggle
): readonly MonitorRecordJson[] {
    const result = [...monitors];
    const index = result.findIndex(monitor => monitor.id === request.listId);
    if (index === -1) {
        result.push({
            id: request.listId,
            opcode: LIST_MONITOR_OPCODE,
            params: {[LIST_MONITOR_PARAM]: request.listName},
            value: [],
            mode: LIST_MONITOR_MODE,
            visible: request.checked,
            x: request.x,
            y: request.y,
            variable: request.listName,
            spriteName: request.spriteName
        });
        return result;
    }
    const existing = result[index];
    if (existing === undefined) {
        return result;
    }
    result[index] = {
        ...existing,
        visible: request.checked,
        variable: request.listName,
        spriteName: request.spriteName,
        params: {
            ...(existing.params ?? {}),
            [LIST_MONITOR_PARAM]: request.listName
        }
    };
    return result;
}

/**
 * 更新列表监视器几何（拖动落点与拖柄改尺寸）；记录缺失时原样返回。 其余字段保持不变，返回新数组。
 *
 * @param monitors - Project.monitors。
 * @param listId - 列表 ID（监视器 ID）。
 * @param patch - 要覆盖的 x/y/width/height。
 * @returns 新的监视器记录数组。
 */
export function updateListMonitorGeometry(
    monitors: readonly MonitorRecordJson[],
    listId: string,
    patch: {x?: number; y?: number; width?: number; height?: number}
): readonly MonitorRecordJson[] {
    const index = monitors.findIndex(monitor => monitor.id === listId);
    if (index === -1) {
        return monitors;
    }
    const existing = monitors[index];
    if (existing === undefined) {
        return monitors;
    }
    const result = [...monitors];
    result[index] = {
        ...existing,
        ...(patch.x === undefined ? {} : {x: patch.x}),
        ...(patch.y === undefined ? {} : {y: patch.y}),
        ...(patch.width === undefined ? {} : {width: patch.width}),
        ...(patch.height === undefined ? {} : {height: patch.height})
    };
    return result;
}

/**
 * 解析滑块范围输入（master containers/slider-prompt.jsx 语义）： 两者都必须是有限数，非法返回 null（官方此时直接取消）； min > max
 * 自动互换；两输入都不含小数点才按整数档。
 *
 * @param minText - 最小值输入文本。
 * @param maxText - 最大值输入文本。
 * @returns 归位后的范围；非法输入为 null。
 */
export function parseSliderRange(minText: string, maxText: string): SliderRange | null {
    const min = Number.parseFloat(minText);
    const max = Number.parseFloat(maxText);
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
        return null;
    }
    const discrete = minText.indexOf('.') === -1 && maxText.indexOf('.') === -1;
    return {min: Math.min(min, max), max: Math.max(min, max), discrete};
}

/**
 * 把当前范围值转成对话框输入文本（master：整数档 toFixed(0)，否则 toFixed(2)）。
 *
 * @param value - 范围值。
 * @param discrete - 是否整数档。
 * @returns 输入文本。
 */
export function formatSliderInput(value: number, discrete: boolean): string {
    return discrete ? value.toFixed(0) : value.toFixed(2);
}

/**
 * 打开滑块范围对话框时的初始输入（默认范围 0..100、整数档，与 MonitorRecord 默认一致）。
 *
 * @param monitor - 监视器记录。
 * @returns 两个输入框的初始文本。
 */
export function initialSliderRangeInputs(monitor: MonitorRecordJson): SliderRangeInputs {
    const discrete = monitor.isDiscrete ?? true;
    return {
        minText: formatSliderInput(monitor.sliderMin ?? 0, discrete),
        maxText: formatSliderInput(monitor.sliderMax ?? 100, discrete)
    };
}

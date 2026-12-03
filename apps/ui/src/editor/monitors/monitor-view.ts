/**
 * 监视器层视图模型：把工程 JSON 的 monitors 记录 + 播放器运行快照投影成 StageMonitors 组件的数据。编辑器与导出播放器共用同一套数值口径
 * （变量名解析、实时值、opcode 报告器文案/配色、列表快照合并）， 不碰 DOM，node:test 可测。
 */

import type {PlayerState} from '../../stage/player.ts';
import {t} from '../../i18n/index.ts';

import {
    LIST_MONITOR_DEFAULT_HEIGHT,
    LIST_MONITOR_DEFAULT_WIDTH,
    findListSnapshot,
    selectVisibleListMonitors,
    type ListCache,
    type MonitorRecordJson
} from './monitor-model.ts';

/**
 * 变量/滑杆监视器在 StageMonitors 里的一条视图。
 */
export interface StageMonitorItem {
    /**
     * 监视器 ID（= 变量 ID 或 opcode）。
     */
    id: string;
    /**
     * 显示名（变量名或积木文案）。
     */
    name: string;
    /**
     * 当前值文本。
     */
    value: string;
    /**
     * 数值胶囊底色；null 用默认色。
     */
    color: string | null;
    /**
     * 是否变量监视器（opcode 报告器没有滑杆）。
     */
    variableMonitor: boolean;
    /**
     * 显示模式：default / large / slider。
     */
    mode: string;
    /**
     * 滑杆下限。
     */
    min: number;
    /**
     * 滑杆上限。
     */
    max: number;
    /**
     * 舞台坐标 X（0..480）。
     */
    x: number;
    /**
     * 舞台坐标 Y（0..360）。
     */
    y: number;
}

/**
 * 列表监视器在 StageMonitors 里的一条视图。
 */
export interface StageListItem {
    /**
     * 监视器 ID（= 列表 ID）。
     */
    id: string;
    /**
     * 列表名。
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
    truncated: boolean;
    /**
     * 折叠态（只显示标题行）。
     */
    minimized: boolean;
}

/**
 * 构建视图模型的工程数据源（编辑器 ProjectJson 与播放器嵌入数据同构）。
 */
export interface MonitorSource {
    readonly targets: readonly {
        readonly name?: string;
        readonly isStage?: boolean;
        readonly variables?: Readonly<Record<string, unknown>>;
    }[];
    readonly monitors?: readonly MonitorRecordJson[];
}

/**
 * Opcode 监视器显示名的提供者（编辑器按当前语言查 wasm；播放器固定 zh-cn）。
 */
export type OpcodeLabelProvider = (
    opcode: string,
    params: Readonly<Record<string, unknown>> | undefined
) => string;

/**
 * 变量监视器的 opcode（官方 sb3 的 monitor.opcode；与列表的 data_listcontents 配对）。带这个 opcode 的监视器按变量名与实时值渲染，
 * 不按「积木文案」渲染。
 */
export const VARIABLE_MONITOR_OPCODE = 'data_variable';

/**
 * Opcode 报告器监视器的数值底色（monitor.jsx categoryColor 语义，按扩展分类色）。
 */
export const MONITOR_OPCODE_COLORS: Readonly<Record<string, string>> = {
    music_getTempo: 'var(--t-block-music)'
};

/**
 * Opcode 报告器监视器的实时值；未知 opcode 报 0。
 *
 * @param opcode - 报告器 opcode。
 * @param state - 播放器运行快照（tempo 在帧尾回填）。
 * @returns 当前值文本。
 */
export function opcodeMonitorValue(opcode: string, state: PlayerState): string {
    if (opcode === 'music_getTempo') {
        return String(state.tempo);
    }
    return '0';
}

/**
 * 把工程 monitors + 运行快照投影成变量/滑杆监视器视图（可见、非列表）。
 *
 * @param project - 工程 JSON（monitors 记录 + 目标变量表）。
 * @param state - 播放器运行快照（实时变量值与 tempo）。
 * @param opcodeLabel - Opcode 显示名提供者；缺省回退 opcode 原文。
 * @returns 监视器视图数组。
 */
export function buildStageMonitorItems(
    project: MonitorSource,
    state: PlayerState,
    opcodeLabel?: OpcodeLabelProvider
): StageMonitorItem[] {
    const monitors = project.monitors ?? [];
    const stage = project.targets.find(target => target.isStage === true);
    // 局部监视器按 spriteName 找角色，全局监视器固定取舞台变量。
    const variablesOf = (spriteName: string | null | undefined): Record<string, unknown> => {
        const target =
            spriteName === null || spriteName === undefined
                ? stage
                : project.targets.find(item => item.name === spriteName);
        return (target?.variables ?? {}) as Record<string, unknown>;
    };
    const liveOf = (spriteName: string | null | undefined): Readonly<Record<string, string>> => {
        // 运行期快照的变量值都是字符串；TargetJson 的 variables 结构松散，这里统一收窄。
        const live =
            spriteName === null || spriteName === undefined
                ? state.targets.find(item => item.isStage)
                : state.targets.find(item => item.name === spriteName);
        return live?.variables ?? {};
    };
    return monitors
        .filter(monitor => monitor.visible !== false && monitor.mode !== 'list')
        .map(monitor => {
            const id = monitor.id ?? '';
            // 变量监视器在 sb3 里同样带 opcode = data_variable，不能只看
            // 「有 opcode」就当成报告器；只有非变量 opcode 才走报告器分支。
            const opcode = monitor.opcode;
            if (opcode !== undefined && opcode !== VARIABLE_MONITOR_OPCODE) {
                return {
                    id,
                    name: opcodeLabel?.(opcode, monitor.params) ?? opcode,
                    value: opcodeMonitorValue(opcode, state),
                    color: MONITOR_OPCODE_COLORS[opcode] ?? null,
                    variableMonitor: false,
                    mode: monitor.mode === 'large' ? 'large' : 'default',
                    min: monitor.sliderMin ?? 0,
                    max: monitor.sliderMax ?? 100,
                    x: monitor.x ?? 5,
                    y: monitor.y ?? 5
                };
            }
            const spriteName = monitor.spriteName ?? null;
            const entry = variablesOf(spriteName)[id];
            const live = liveOf(spriteName);
            const name =
                Array.isArray(entry) && typeof entry[0] === 'string'
                    ? entry[0]
                    : (monitor.variable ?? t('editor.defaults.variableFallback'));
            const fallback = Array.isArray(entry) ? entry[1] : 0;
            return {
                id,
                name,
                value: live[id] ?? String(fallback ?? 0),
                color: 'var(--t-block-variables)',
                variableMonitor: true,
                mode: monitor.mode ?? 'default',
                min: monitor.sliderMin ?? 0,
                max: monitor.sliderMax ?? 100,
                x: monitor.x ?? 5,
                y: monitor.y ?? 5
            };
        });
}

/**
 * 把工程 monitors 的列表记录 + 列表快照缓存投影成列表监视器视图。
 *
 * @param monitors - 工程 JSON 的 monitors 记录。
 * @param listCache - 列表快照缓存（mergeListSnapshots 维护）。
 * @param minimized - 折叠中的列表 ID 集合（UI 态，不落盘）。
 * @returns 列表监视器视图数组。
 */
export function buildStageListItems(
    monitors: readonly MonitorRecordJson[] | undefined,
    listCache: ListCache,
    minimized: ReadonlySet<string>
): StageListItem[] {
    return selectVisibleListMonitors(monitors).map(record => {
        const id = record.id ?? '';
        const entries = findListSnapshot(listCache, id);
        const paramsName = typeof record.params?.LIST === 'string' ? record.params.LIST : '';
        return {
            id,
            name: entries?.name ?? record.variable ?? paramsName,
            items: entries?.items ?? [],
            truncated: entries?.truncated ?? false,
            width: record.width ?? LIST_MONITOR_DEFAULT_WIDTH,
            height: record.height ?? LIST_MONITOR_DEFAULT_HEIGHT,
            minimized: minimized.has(id),
            x: record.x ?? 5,
            y: record.y ?? 5
        };
    });
}

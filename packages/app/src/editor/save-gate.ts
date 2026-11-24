// 保存闸门：只有作品处于"已加载并显示"状态时，才允许把编辑器状态写回工作区。
// 项目加载失败（编辑器显示错误页）或仍在加载时，VM 里是空 / 不完整的状态——此时保存
// （含点 logo 返回的自动保存、导出前保存）会把空作品写进工作区。旧版本虽在保存前转存
// 快照，但用户不知情就等于作品被清空。真机复现（2026-11-24）：加载失败后点保存 →
// 宿主日志 project=220B assets+0。
// 状态取值与引擎 reducers/project-state 的 LoadingState（keyMirror，值即键名）对齐；
// 引擎选择器不经嵌入面导出，这里以字符串常量镜像。

// 已加载并显示（可保存）
const SHOWING_STATES: ReadonlySet<string> = new Set(['SHOWING_WITH_ID', 'SHOWING_WITHOUT_ID']);
// 加载失败
const ERROR_STATE = 'ERROR';

// 闸门判定：allowed = 可保存；blocked = 拒绝，并附带面向孩子的说明
export type SaveGate =
    | {readonly kind: 'allowed'}
    | {readonly kind: 'blocked'; readonly title: string; readonly text: string};

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null;

/**
 * 从引擎 store 的未知状态里取 projectState.loadingState（跨边界：逐层校验形状）。
 *
 * @param state - store.getState() 的返回值。
 * @returns loadingState；形状不符时返回 undefined（闸门按"未就绪"处理）。
 */
export const readLoadingState = (state: unknown): string | undefined => {
    if (!isRecord(state) || !isRecord(state.scratchGui)) {
        return undefined;
    }
    const projectState: unknown = state.scratchGui.projectState;
    if (!isRecord(projectState)) {
        return undefined;
    }
    const loadingState: unknown = projectState.loadingState;
    return typeof loadingState === 'string' ? loadingState : undefined;
};

/**
 * 判断当前能否保存。
 *
 * @param loadingState - 引擎 projectState.loadingState（取不到时视为未就绪）。
 * @returns 闸门判定。
 */
export const gateSave = (loadingState: string | null | undefined): SaveGate => {
    if (loadingState !== null && loadingState !== undefined && SHOWING_STATES.has(loadingState)) {
        return {kind: 'allowed'};
    }
    if (loadingState === ERROR_STATE) {
        return {
            kind: 'blocked',
            title: '这次没有保存',
            text: '这个作品没有成功加载，为避免把原作品覆盖成空的，这次没有保存。' +
                '请重新打开作品；如果内容已经不对，可以在列表的「历史版本」里回滚。'
        };
    }
    return {
        kind: 'blocked',
        title: '作品还没加载好',
        text: '作品还在加载中，等加载完成后再保存。'
    };
};

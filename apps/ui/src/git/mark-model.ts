// 「由 Git 管理」标记的界面状态（纯函数）：作品文件夹弹窗与 node:test 共用。

import type {DesktopGitInfo, DesktopGitMarkState} from '@/platform';

/**
 * 作品文件夹弹窗里「版本控制」区域的状态。
 */
export interface GitMarkView {
    /**
     * 是否显示标记区域（目录内已有 `.git` 时不显示）。
     */
    readonly visible: boolean;
    /**
     * 是否已标记「由 Git 管理」。
     */
    readonly managed: boolean;
    /**
     * 向上查找到的仓库根；未标记或查找失败时为空串。
     */
    readonly repoRoot: string;
    /**
     * 已标记但当前找不到上级仓库（目录被移动 / 仓库被删）。
     */
    readonly stale: boolean;
}

/**
 * 由 Git 识别结果与注册表标记计算「版本控制」区域状态。
 *
 * @param info - `project_git_info` 的结果；null 表示非仓库或标记过期。
 * @param state - `project_git_mark_state` 的结果（标记本身与仓库根）。
 * @returns 区域显示状态。
 */
export function readGitMarkView(
    info: DesktopGitInfo | null,
    state: DesktopGitMarkState
): GitMarkView {
    // 目录自身有 `.git`：是普通 Git 仓库，不需要「由 Git 管理」标记。
    if (info !== null && info.isRepo && info.managed !== true) {
        return {visible: false, managed: false, repoRoot: '', stale: false};
    }
    const repoRoot = state.managed ? (state.root ?? '') : '';
    return {
        visible: true,
        managed: state.managed,
        repoRoot,
        stale: state.managed && repoRoot === ''
    };
}

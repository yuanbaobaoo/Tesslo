// Git 组件的刷新信号：作品文件夹弹窗改标记后，经版本面板已接好的
// `refresh → refreshGit → App 重读识别结果` 链路刷新导航条徽标。

/**
 * 刷新监听器。
 */
export type GitRefreshListener = () => void;

// 已注册的监听器（组件卸载时自行移除）。
const LISTENERS = new Set<GitRefreshListener>();

/**
 * 请求刷新 Git 识别结果。
 */
export function requestGitRefresh(): void {
    for (const listener of [...LISTENERS]) {
        listener();
    }
}

/**
 * 注册刷新监听器。
 *
 * @param listener - 收到刷新信号时调用。
 * @returns 取消注册函数（组件卸载时调用）。
 */
export function onGitRefresh(listener: GitRefreshListener): () => void {
    LISTENERS.add(listener);
    return () => {
        LISTENERS.delete(listener);
    };
}

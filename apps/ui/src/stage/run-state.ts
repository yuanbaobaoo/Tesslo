// 舞台头部绿旗/停止按钮的激活态判定（对拍上游 scratch-gui 的 vmStatus.running 口径）。
//
// 上游 scratch-gui `src/containers/controls.jsx` 用同一个 `projectRunning` 同时喂给
// GreenFlag 与 StopAll；该值由 scratch-vm 的 PROJECT_RUN_START / PROJECT_RUN_STOP 驱动，
// 语义是「存在未结束的脚本线程」。
//
// 本仓库 core 没有监视器线程：`core/src/engine/scheduler/**` 全量检索 `monitor|Monitor`
// 无命中，core 侧 monitor 只出现在 `core/src/engine/blocks/locale.rs:157`（monitor_label
// 文案）与 `core/src/abi/l10n.rs:30`（tesslo_monitor_label）。runtime.threads 天然只装
// 脚本线程，上游「排除监视器线程」这一步在本仓库自动成立。
//
// 纯判定零内部依赖：不 import Vue、不读 DOM，node:test 可直接 import。

/**
 * 绿旗与停止按钮的激活态。
 */
export interface ControlState {
    /**
     * 绿旗是否处于激活态（运行中）。
     */
    readonly flagActive: boolean;
    /**
     * 停止按钮是否处于激活态（运行中）。
     */
    readonly stopActive: boolean;
}

/**
 * 判定绿旗与停止按钮的激活态。
 *
 * @param activeThreadCount - 未结束的非监视器脚本线程数；未加载工程时为 -1。
 * @returns 绿旗与停止按钮的激活态；两者同源，故始终一致。
 */
export function resolveControlState(activeThreadCount: number): ControlState {
    // 非正数（含未加载工程的 -1）与非法输入一律按空闲处理。
    const running = Number.isFinite(activeThreadCount) && activeThreadCount > 0;
    return {flagActive: running, stopActive: running};
}

import {reactive} from 'vue';

/**
 * 崩溃兜底页记录的错误条目（master error-boundary.jsx 的 error/errorInfo 摘要形态）。
 */
export interface FatalErrorEntry {
    /**
     * 错误消息；非 Error 抛出值取字符串化结果。
     */
    message: string;
    /**
     * 错误堆栈；拿不到堆栈时与 message 同值占位。
     */
    stack: string;
}

/**
 * 模块级崩溃状态：ErrorBoundary 的渲染层与全局上报入口（app.config.errorHandler） 共享同一份状态，任何一处记录错误都会让挂载着的兜底页接管渲染。
 */
export const fatalErrorState = reactive<{entry: FatalErrorEntry | null}>({entry: null});

/**
 * 把任意抛出值归一成崩溃条目；非 Error 抛出值（字符串、对象等）取字符串化结果， 对齐 master 的 Unknown stack 兜底思路。
 *
 * @param error - 任意抛出值。
 * @returns 归一后的条目。
 */
function normalizeError(error: unknown): FatalErrorEntry {
    if (error instanceof Error) {
        return {message: error.message, stack: error.stack ?? error.message};
    }
    const message = String(error);
    return {message: message === '' ? 'Unknown error' : message, stack: message};
}

/**
 * 上报一次致命错误并触发崩溃兜底页：只保留第一条（后续错误多为首错的副作用， 与 master error-boundary.jsx 的「只记首错」策略一致），并把原始错误输出到
 * 控制台便于排查；不挂 window 调试对象。
 *
 * @param error - 任意抛出值（onErrorCaptured / app.config.errorHandler 收到的原始值）。
 */
export function reportFatalError(error: unknown): void {
    console.error(error);
    if (fatalErrorState.entry !== null) {
        return;
    }
    fatalErrorState.entry = normalizeError(error);
}

// 平台错误模型：宿主命令失败以 `[稳定码] 中文文本` 传递（码值与 master 同名）。
// UI 层先解析码再映射文案；桥层不自动重试。
export type PlatformErrorCode =
    | 'E_NO_AUTH' // 外部目录授权失效 / 无权限操作（清空目录失败等）
    | 'E_DIR_MISSING' // 项目目录缺失（被删 / 移动 / 无可认领工作区 → relink 流程）
    | 'E_DIR_NOT_EMPTY' // 自定义目录必须为空目录
    | 'E_DIR_IN_USE' // 目录已被另一个作品登记（打开已有目录 / relink）
    | 'E_PROJECT_MISMATCH' // 目录里的作品身份与记录不一致（应改走「打开已有目录」）
    | 'E_PICKER_FAILED' // 系统对话框启动或执行失败
    | 'E_BUSY' // 已有一个系统对话框在等待（重入拒绝）
    | 'E_CANCELLED' // 用户在系统选择器里取消（不是错误，不提示）
    | 'E_IO' // 读写失败（目录不可读 / 磁盘满 / 解析失败）
    | 'E_INVALID' // 参数非法（ID / 项目名 / 素材名）
    | 'E_UNSUPPORTED' // 当前实现不支持该能力
    | 'E_CONFLICT_MARKERS' // project.json 含未解决的 Git 冲突标记（拒绝加载）
    | 'E_GIT_MISSING' // 系统中找不到 Git 可执行文件（版本面板置灰）
    | 'E_GIT_TIMEOUT' // Git 命令超过 12 秒未完成，已被终止
    | 'E_NOT_REPO' // 作品目录不是 Git 仓库
    | 'E_BAD_BRANCH' // 分支名不合法（白名单校验失败）
    | 'E_MERGE_DIRTY' // 工作区有未提交更改，不能开始合并
    | 'E_MERGE_CONFLICT' // 合并留下未解决冲突（project.json 需积木级裁决）
    | 'E_MERGE_STATE' // 合并状态不满足前置条件（没有进行中的合并 / 缺阶段 / 双删）
    | 'E_MERGE_INVALID' // 合并产物没通过结构校验（未写任何文件）
    | 'E_MERGE_MANUAL' // 还有作品文件以外的冲突需在 Git 工具里解决
    | 'E_NO_UPSTREAM'; // 当前分支没有设置 upstream

export interface PlatformError extends Error {
    readonly code: PlatformErrorCode;
    readonly retryable: boolean;
}

// PlatformError 构造器：readonly 字段只能在构造期赋值
class PlatformErrorImpl extends Error implements PlatformError {
    readonly code: PlatformErrorCode;
    readonly retryable: boolean;

    constructor(code: PlatformErrorCode, message: string, retryable: boolean) {
        super(`[${code}] ${message}`);
        this.code = code;
        this.retryable = retryable;
    }
}

// 宿主错误文本里的稳定码前缀（`[E_DIR_NOT_EMPTY] 中文…`）
const ERROR_CODE_PATTERN = /^\[([A-Z][A-Z0-9_]*)\]/;

/**
 * 构造平台错误；code 决定 UI 层的文案与恢复动作映射。
 *
 * @param code - 稳定错误码（协议字段，不得随意改名）。
 * @param message - 面向日志的诊断信息。
 * @param retryable - UI 是否可引导重试。
 * @returns 结构化的 PlatformError。
 */
export function platformError(
    code: PlatformErrorCode,
    message: string,
    retryable: boolean = false
): PlatformError {
    return new PlatformErrorImpl(code, message, retryable);
}

/**
 * 判断码文本是否为契约内的稳定错误码。
 *
 * @param code - 待验证的码文本。
 * @returns 在码表内时为 true。
 */
function isKnownCode(code: string): code is PlatformErrorCode {
    const KNOWN_CODES: readonly string[] = [
        'E_NO_AUTH',
        'E_DIR_MISSING',
        'E_DIR_NOT_EMPTY',
        'E_DIR_IN_USE',
        'E_PROJECT_MISMATCH',
        'E_PICKER_FAILED',
        'E_BUSY',
        'E_CANCELLED',
        'E_IO',
        'E_INVALID',
        'E_UNSUPPORTED',
        'E_CONFLICT_MARKERS',
        'E_GIT_MISSING',
        'E_GIT_TIMEOUT',
        'E_NOT_REPO',
        'E_BAD_BRANCH',
        'E_MERGE_DIRTY',
        'E_MERGE_CONFLICT',
        'E_MERGE_STATE',
        'E_MERGE_INVALID',
        'E_MERGE_MANUAL',
        'E_NO_UPSTREAM'
    ];
    return KNOWN_CODES.includes(code);
}

/**
 * 从宿主错误解析稳定错误码：接受 `[码] 文本` 字符串或带 code 字段的 Error （Tauri invoke 的拒绝值是字符串）。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 已知稳定码；解析不出或不在码表内时为 null。
 */
export function parsePlatformErrorCode(cause: unknown): PlatformErrorCode | null {
    const raw =
        typeof cause === 'string'
            ? cause
            : cause instanceof Error
              ? ((cause as {code?: unknown}).code ?? cause.message)
              : '';
    if (typeof raw !== 'string') {
        return null;
    }
    const match = ERROR_CODE_PATTERN.exec(raw);
    const code = match?.[1] ?? '';
    return isKnownCode(code) ? code : null;
}

/**
 * 判断异常是否为用户取消（E_CANCELLED）；按约定取消不弹错误提示。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 用户取消时为 true。
 */
export function isCancelledError(cause: unknown): boolean {
    return parsePlatformErrorCode(cause) === 'E_CANCELLED';
}

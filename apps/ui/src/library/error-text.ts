// 平台错误码 → 用户文案 + 恢复动作（文案键与 master `error-text.ts` 的 zh-cn 文案一致）。
// UI 层统一经 AlertDialog 呈现；空文案 = 用户取消，不弹窗。
// 英文对照见 i18n/messages/en.ts 的 error 命名空间。
import {isCancelledError, parsePlatformErrorCode, type PlatformErrorCode} from '@/platform';
import {t, type MessageKey} from '../i18n/index.ts';

/**
 * 错误呈现信息。
 */
interface ErrorPresentation {
    /**
     * 弹窗标题。
     */
    readonly title: string;
    /**
     * 弹窗正文；空文案表示用户取消，不弹窗。
     */
    readonly text: string;
    /**
     * 建议的恢复动作（relink / reauth 供入口层决定后续引导）。
     */
    readonly action: 'retry' | 'relink' | 'reauth' | 'none';
}

/**
 * 稳定错误码 → 文案键对；null 表示用户取消（E_CANCELLED），呈现为空文案。
 */
const ERROR_KEY_TABLE: Readonly<
    Record<PlatformErrorCode, {readonly title: MessageKey; readonly text: MessageKey} | null>
> = {
    E_NO_AUTH: {title: 'error.noAuth.title', text: 'error.noAuth.text'},
    E_DIR_MISSING: {title: 'error.dirMissing.title', text: 'error.dirMissing.text'},
    E_DIR_NOT_EMPTY: {title: 'error.dirNotEmpty.title', text: 'error.dirNotEmpty.text'},
    E_DIR_IN_USE: {title: 'error.dirInUse.title', text: 'error.dirInUse.text'},
    E_PROJECT_MISMATCH: {title: 'error.projectMismatch.title', text: 'error.projectMismatch.text'},
    E_PICKER_FAILED: {title: 'error.pickerFailed.title', text: 'error.pickerFailed.text'},
    E_BUSY: {title: 'error.busy.title', text: 'error.busy.text'},
    // 用户在系统选择器里取消：不展示错误
    E_CANCELLED: null,
    E_IO: {title: 'error.io.title', text: 'error.io.text'},
    E_INVALID: {title: 'error.invalid.title', text: 'error.invalid.text'},
    E_UNSUPPORTED: {title: 'error.unsupported.title', text: 'error.unsupported.text'},
    E_CONFLICT_MARKERS: {title: 'git.conflict.title', text: 'git.conflict.text'},
    E_GIT_MISSING: {title: 'git.panel.unavailableTitle', text: 'git.panel.unavailable'},
    E_GIT_TIMEOUT: {title: 'git.panel.timeoutTitle', text: 'git.panel.timeout'},
    E_NOT_REPO: {title: 'git.panel.notRepoTitle', text: 'git.panel.notRepo'},
    E_BAD_BRANCH: {title: 'git.panel.badBranchTitle', text: 'git.panel.badBranch'},
    E_MERGE_DIRTY: {title: 'git.merge.dirtyTitle', text: 'git.merge.dirty'},
    E_MERGE_CONFLICT: {title: 'git.merge.title', text: 'git.merge.conflict'},
    E_MERGE_STATE: {title: 'git.merge.stateTitle', text: 'git.merge.state'},
    E_MERGE_INVALID: {title: 'git.merge.invalidTitle', text: 'git.merge.invalid'},
    E_MERGE_MANUAL: {title: 'git.merge.manualTitle', text: 'git.merge.manualText'},
    E_NO_UPSTREAM: {title: 'git.merge.noUpstreamTitle', text: 'git.merge.noUpstream'}
};

// 键表之外的兜底文案键（与 master default 分支一致）
const FALLBACK_KEYS: {readonly title: MessageKey; readonly text: MessageKey} = {
    title: 'error.fallback.title',
    text: 'error.fallback.text'
};

// 用户取消的空呈现（title/text 为空串，调用方按空文案不弹窗）。
const CANCELLED_PRESENTATION: ErrorPresentation = {title: '', text: '', action: 'none'};

/**
 * 把任意异常映射为面向用户的当前语言标题、文案与恢复动作。
 *
 * @param cause - 任意捕获到的异常（宿主错误文本 / Error / 其它）。
 * @returns 展示信息；text 为空表示用户取消，不弹窗。
 */
export function presentError(cause: unknown): ErrorPresentation {
    const code = parsePlatformErrorCode(cause);
    if (code === null) {
        return {title: t(FALLBACK_KEYS.title), text: t(FALLBACK_KEYS.text), action: 'retry'};
    }
    const keys = ERROR_KEY_TABLE[code] ?? FALLBACK_KEYS;
    if (keys === null) {
        return CANCELLED_PRESENTATION;
    }
    return {title: t(keys.title), text: t(keys.text), action: codeToAction(code)};
}

/**
 * 目录场景（打开已有目录 / 重新关联）的错误呈现。
 *
 * 与通用文案表的差异：E_DIR_IN_USE 的占用作品名从宿主诊断提取后按本地化 模板重组；E_UNSUPPORTED 且诊断含 `.tess` 时走「旧版作品暂不支持」专用 文案，其它
 * E_UNSUPPORTED 表示设备没有系统文件夹选择器（鸿蒙壳），给出 「改用默认位置」的可操作提示；用户取消返回空文案（调用方不弹窗）。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 展示信息；text 为空表示用户取消，不弹窗。
 */
export function presentDirError(cause: unknown): {readonly title: string; readonly text: string} {
    if (isCancelledError(cause)) {
        return {title: '', text: ''};
    }
    const code = parsePlatformErrorCode(cause);
    if (code === 'E_DIR_IN_USE') {
        const name = extractOccupyingName(cause) ?? '';
        return {title: t('error.dirInUse.title'), text: t('error.dirInUse.text', {name})};
    }
    if (code === 'E_UNSUPPORTED' && rawMessage(cause).includes('.tess')) {
        return {title: t('error.legacyTess.title'), text: t('error.legacyTess.text')};
    }
    if (code === 'E_UNSUPPORTED') {
        // 宿主没有系统文件夹选择器（鸿蒙壳）：给出「改用默认位置/升级宿主」的
        // 可操作提示，而不是笼统的「当前环境不支持这个操作」
        return {title: t('error.pickerUnsupported.title'), text: t('error.pickerUnsupported.text')};
    }
    const presented = presentError(cause);
    return {title: presented.title, text: presented.text};
}

/**
 * 目录选择器场景的错误呈现（新建作品「自定义目录」）。
 *
 * 与通用文案表的差异：E_UNSUPPORTED 表示当前设备不提供系统文件夹选择器， 给出可操作提示而不是笼统的「暂不支持」；用户取消返回空文案（调用方不弹窗）。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 展示信息；text 为空表示用户取消，不弹窗。
 */
export function presentPickerError(cause: unknown): {
    readonly title: string;
    readonly text: string;
} {
    if (isCancelledError(cause)) {
        return {title: '', text: ''};
    }
    if (parsePlatformErrorCode(cause) === 'E_UNSUPPORTED') {
        return {title: t('error.pickerUnsupported.title'), text: t('error.pickerUnsupported.text')};
    }
    const presented = presentError(cause);
    return {title: presented.title, text: presented.text};
}

/**
 * 取异常的原始消息文本（宿主拒绝值是字符串，前端错误是 Error）。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 原始消息；取不到时为空串。
 */
function rawMessage(cause: unknown): string {
    return typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : '';
}

/**
 * 错误码 → 恢复动作（master 同款分流）。
 *
 * @param code - 稳定错误码。
 * @returns 建议的恢复动作。
 */
function codeToAction(code: PlatformErrorCode): ErrorPresentation['action'] {
    const ACTION_TABLE: Readonly<Record<PlatformErrorCode, ErrorPresentation['action']>> = {
        E_NO_AUTH: 'reauth',
        E_DIR_MISSING: 'relink',
        E_DIR_NOT_EMPTY: 'none',
        // 目录被占用 / 身份不符都要用户换目录或换入口，不自动重试。
        E_DIR_IN_USE: 'none',
        E_PROJECT_MISMATCH: 'none',
        // 对话框失败多为环境问题（工具缺失 / 权限），可引导重试；忙等需先
        // 处理已弹出的窗口。
        E_PICKER_FAILED: 'retry',
        E_BUSY: 'retry',
        E_CANCELLED: 'none',
        E_IO: 'retry',
        E_INVALID: 'retry',
        E_UNSUPPORTED: 'none',
        // 冲突需要在 Git 里手工解决：不引导自动重试。
        E_CONFLICT_MARKERS: 'none',
        // 未安装 Git 无法自动恢复；超时可重试；非仓库 / 非法分支需用户处理。
        E_GIT_MISSING: 'none',
        E_GIT_TIMEOUT: 'retry',
        E_NOT_REPO: 'none',
        E_BAD_BRANCH: 'none',
        // 合并类：脏工作区先提交；其余在版本面板内裁决或放弃，不自动重试。
        E_MERGE_DIRTY: 'retry',
        E_MERGE_CONFLICT: 'none',
        E_MERGE_STATE: 'retry',
        E_MERGE_INVALID: 'none',
        E_MERGE_MANUAL: 'none',
        E_NO_UPSTREAM: 'none'
    };
    return ACTION_TABLE[code];
}

// E_DIR_IN_USE 原始诊断里的作品名捕获（宿主文本形如「…已被作品「X」使用」）。
const DIR_IN_USE_NAME_PATTERN = /「([^「」]+)」/;

/**
 * 从 E_DIR_IN_USE / E_PROJECT_MISMATCH 的宿主诊断里提取作品名。
 *
 * 宿主错误文本是 zh 基线（名字夹在「」内）；提取后由调用方用本地化模板 重新组句（英文界面也能显示正确文案）。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 提取到的作品名；没有时为 null。
 */
export function extractOccupyingName(cause: unknown): string | null {
    const raw = typeof cause === 'string' ? cause : cause instanceof Error ? cause.message : '';
    const match = DIR_IN_USE_NAME_PATTERN.exec(raw);
    return match?.[1] ?? null;
}

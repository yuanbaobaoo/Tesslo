// Git 识别与外部改动的纯函数：不碰 DOM/宿主，浏览器与 node:test 共用。
// 识别结果只决定展示与提示，不改变存储；宿主命令见 platform/desktop.ts。
import type {DesktopFileStamp, DesktopGitInfo, DesktopProjectFileStat} from '@/platform';

// 行首即视为 Git 冲突标记的三类文本（与 core/src/host/git.rs 同口径）。
const CONFLICT_MARKERS = ['<<<<<<<', '=======', '>>>>>>>'] as const;

/**
 * 判断识别结果是否应显示 Git 徽标。
 *
 * @param info - 宿主返回的 Git 识别结果；null 表示未识别到仓库。
 * @returns 需要展示徽标时为 true。
 */
export function isGitRepo(info: DesktopGitInfo | null | undefined): boolean {
    return info !== null && info !== undefined && info.isRepo;
}

/**
 * 取徽标上展示的分支文本：优先分支名，detached HEAD 回退短 SHA。
 *
 * @param info - 宿主返回的 Git 识别结果。
 * @returns 分支名 / 短 SHA；都没有时为空串（徽标只显示「Git」）。
 */
export function gitBranchLabel(info: DesktopGitInfo | null | undefined): string {
    if (info === null || info === undefined) {
        return '';
    }
    return info.branch ?? info.head ?? '';
}

/**
 * 判断两个磁盘指纹是否有差异（mtime 或大小任一不同）。
 *
 * @param previous - 上次读取 / 保存后的基线；null 表示未建立基线。
 * @param current - 当前磁盘指纹。
 * @returns 需要提示外部改动时为 true。
 */
export function hasExternalChange(
    previous: DesktopProjectFileStat | null,
    current: DesktopProjectFileStat | null
): boolean {
    if (previous === null || current === null) {
        return false;
    }
    return !sameStamp(previous.project, current.project) || !sameStamp(previous.meta, current.meta);
}

/**
 * 文本是否含行首 Git 冲突标记（只认列 0，避免把字符串内容误报成冲突）。
 *
 * @param text - 文件全文。
 * @returns 命中任一标记时为 true。
 */
export function containsConflictMarkers(text: string): boolean {
    return text
        .split(/\r?\n/)
        .some(line => CONFLICT_MARKERS.some(marker => line.startsWith(marker)));
}

/**
 * 比较单个文件的 mtime 与大小。
 *
 * @param left - 基线指纹。
 * @param right - 当前指纹。
 * @returns 完全一致时为 true。
 */
function sameStamp(left: DesktopFileStamp, right: DesktopFileStamp): boolean {
    return left.mtimeMs === right.mtimeMs && left.size === right.size;
}

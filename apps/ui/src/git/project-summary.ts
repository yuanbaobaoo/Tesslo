// 孩子可读的工程差异摘要：解析 HEAD 与工作区的 project.json，比较角色 /
// 积木 / 造型 / 声音数量。纯函数，不碰 DOM/宿主，node:test 与浏览器共用。

/**
 * 工程的可读规模指标。
 */
export interface ProjectShape {
    /**
     * 角色数（targets 去掉舞台）。
     */
    readonly roles: number;
    /**
     * 积木总数（所有 target 的 blocks 键数）。
     */
    readonly blocks: number;
    /**
     * 造型总数（所有 target 的 costumes 数量）。
     */
    readonly costumes: number;
    /**
     * 声音总数（所有 target 的 sounds 数量）。
     */
    readonly sounds: number;
}

/**
 * 两个版本的规模对比结果。
 */
export interface ProjectShapeDiff {
    /**
     * 版本库版本；无法解析时为 null。
     */
    readonly before: ProjectShape | null;
    /**
     * 工作区版本；无法解析时为 null。
     */
    readonly after: ProjectShape | null;
    /**
     * 任一版本解析失败。
     */
    readonly parseFailed: boolean;
    /**
     * 四项指标是否有变化。
     */
    readonly changed: boolean;
}

/**
 * 从 project.json 文本读取规模指标。
 *
 * @param text - 工程 JSON 文本；null 表示文件不存在。
 * @returns 规模指标；JSON 非法或缺少 targets 数组时为 null。
 */
export function readProjectShape(text: string | null): ProjectShape | null {
    if (text === null) {
        return null;
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(text);
    } catch {
        return null;
    }
    if (parsed === null || typeof parsed !== 'object') {
        return null;
    }
    const targets = (parsed as {targets?: unknown}).targets;
    if (!Array.isArray(targets)) {
        return null;
    }
    let roles = 0;
    let blocks = 0;
    let costumes = 0;
    let sounds = 0;
    for (const target of targets) {
        if (target === null || typeof target !== 'object') {
            continue;
        }
        const record = target as {
            isStage?: unknown;
            blocks?: unknown;
            costumes?: unknown;
            sounds?: unknown;
        };
        if (record.isStage !== true) {
            roles += 1;
        }
        if (record.blocks !== null && typeof record.blocks === 'object') {
            blocks += Object.keys(record.blocks).length;
        }
        costumes += Array.isArray(record.costumes) ? record.costumes.length : 0;
        sounds += Array.isArray(record.sounds) ? record.sounds.length : 0;
    }
    return {roles, blocks, costumes, sounds};
}

/**
 * 比较 HEAD 与工作区的工程规模。
 *
 * @param headText - `HEAD:project.json` 文本。
 * @param workText - 工作区 `project.json` 文本。
 * @returns 对比结果；两版都缺失时 before/after 均为 null、changed 为 false。
 */
export function compareProjectShapes(
    headText: string | null,
    workText: string | null
): ProjectShapeDiff {
    const before = readProjectShape(headText);
    const after = readProjectShape(workText);
    if (before === null || after === null) {
        return {
            before,
            after,
            parseFailed: true,
            changed: false
        };
    }
    const changed =
        before.roles !== after.roles ||
        before.blocks !== after.blocks ||
        before.costumes !== after.costumes ||
        before.sounds !== after.sounds;
    return {before, after, parseFailed: false, changed};
}

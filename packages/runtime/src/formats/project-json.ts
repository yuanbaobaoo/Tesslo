// project.json 的落盘与读入检查（Git 阶段 0）。
//
// - 保存时缩进输出：用户自己的 Git 里 diff 可读、冲突范围更小；内容不变，
//   官方 Scratch 读取不受影响（兼容矩阵验证）。
// - 读入前检查 Git 冲突标记：带标记的文件不是合法作品，不能加载、更不能
//   原样保存回去。

/**
 * 冲突标记行数。
 */
export interface ConflictReport {
    /**
     * 是否含未解决的合并冲突。
     */
    readonly conflicted: boolean;
    /**
     * 命中的标记行数（`<<<<<<<` / `=======` / `>>>>>>>`）。
     */
    readonly markers: number;
}

/**
 * 冲突标记正则：Git 在冲突块里写入的行首标记。
 */
const CONFLICT_MARKER = /^(?:<{7}(?: .*)?|={7}|>{7}(?: .*)?)$/gm;

/**
 * 序列化 project.json：两空格缩进、末尾换行。
 *
 * @param project - 作品内容（纯 Scratch project.json 结构）。
 * @returns JSON 文本。
 */
export const serializeProjectJson = (project: unknown): string =>
    `${JSON.stringify(project, null, 2)}\n`;

/**
 * 检查文本里的 Git 冲突标记。
 *
 * @param text - 文件文本。
 * @returns 冲突报告。
 */
export const scanConflicts = (text: string): ConflictReport => {
    const markers = text.match(CONFLICT_MARKER)?.length ?? 0;
    return {conflicted: markers > 0, markers};
};

/**
 * 解析 project.json：先查冲突标记，再解析；两者都不通过时给出原因。
 *
 * @param text - 文件文本。
 * @returns 作品内容；`conflict` 为真时 `project` 为 `null`。
 */
export const parseProjectJson = (
    text: string
): {
    readonly project: Record<string, unknown> | null;
    readonly conflict: ConflictReport;
    readonly error: string | null;
} => {
    const conflict = scanConflicts(text);
    if (conflict.conflicted) {
        return {project: null, conflict, error: '作品文件里有未解决的合并冲突'};
    }
    try {
        const parsed: unknown = JSON.parse(text);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            return {project: null, conflict, error: 'project.json 顶层不是对象'};
        }
        return {project: parsed as Record<string, unknown>, conflict, error: null};
    } catch (cause) {
        return {project: null, conflict, error: `project.json 解析失败：${String(cause)}`};
    }
};

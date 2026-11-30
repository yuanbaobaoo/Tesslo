// 作品文件的指纹与外部改动检测（Git 阶段 A）。
//
// Git 项目的历史由用户自己的 Git 管理，Tesslo 不写快照；但用户可能在
// Tesslo 之外 `pull` / `checkout` / 还原文件。这里用文件指纹比对"打开时"
// 与"回到前台/保存前"的磁盘状态，发现外部改动后由产品层提示重新加载。

/** 相对路径 → 文件文本。 */
export type WorkspaceTexts = Readonly<Record<string, string>>;

/** 工作区指纹：相对路径 → 内容指纹。 */
export type WorkspaceFingerprint = Readonly<Record<string, string>>;

/** 外部改动报告。 */
export interface ChangeReport {
    /** 内容变化的文件。 */
    readonly changed: readonly string[];
    /** 新增的文件。 */
    readonly added: readonly string[];
    /** 被删除的文件。 */
    readonly removed: readonly string[];
    /** 是否有任何改动。 */
    readonly any: boolean;
}

/**
 * 文本指纹：FNV-1a 64 位。
 *
 * 只用于"文件是否变过"的判断，不做安全用途；同步、浏览器/宿主都能跑。
 *
 * @param text - 文本。
 * @returns 16 位十六进制指纹。
 */
export const fingerprintText = (text: string): string => {
    // 逐 UTF-16 码元处理：同一文本在任何宿主上得到同一指纹。
    let hash = 0xcbf29ce484222325n;
    const prime = 0x100000001b3n;
    for (let index = 0; index < text.length; index += 1) {
        hash ^= BigInt(text.charCodeAt(index));
        hash = (hash * prime) & 0xffffffffffffffffn;
    }
    return hash.toString(16).padStart(16, '0');
};

/**
 * 给工作区文件打指纹。
 *
 * @param files - 相对路径 → 文本。
 * @returns 指纹表（键排序，便于比较与输出）。
 */
export const fingerprintWorkspace = (files: WorkspaceTexts): WorkspaceFingerprint => {
    const result: Record<string, string> = {};
    for (const path of Object.keys(files).sort()) {
        result[path] = fingerprintText(files[path] ?? '');
    }
    return result;
};

/**
 * 比对两次指纹，找出外部改动。
 *
 * @param before - 打开时的指纹。
 * @param after - 现在的指纹。
 * @returns 改动报告。
 */
export const diffFingerprints = (before: WorkspaceFingerprint, after: WorkspaceFingerprint): ChangeReport => {
    const changed: string[] = [];
    const added: string[] = [];
    const removed: string[] = [];
    for (const path of Object.keys(after).sort()) {
        const previous = before[path];
        if (previous === undefined) {
            added.push(path);
            continue;
        }
        if (previous !== after[path]) {
            changed.push(path);
        }
    }
    for (const path of Object.keys(before).sort()) {
        if (after[path] === undefined) {
            removed.push(path);
        }
    }
    return {changed, added, removed, any: changed.length + added.length + removed.length > 0};
};

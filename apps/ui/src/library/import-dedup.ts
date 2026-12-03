// 导入去重判定（PM-L12）：projectId 是作品的权威身份，内容指纹只作兜底。
// 口径对齐 master packages/app/src/launcher/project-list.tsx：
// 带真实 projectId 的 .tess / Tesslo 导出的 sb3 先按 ID 查重，官方 sb3 退回指纹。
// 纯函数，不碰 DOM 与宿主，node:test 可直接引用。

// 未落身份的占位 projectId（master 的 'pending'）；不参与身份匹配。
const PENDING_PROJECT_ID = 'pending';

/**
 * 待导入文件携带的身份（来自 .tess / sb3 内的 tesslo.json）。
 */
export interface ImportIdentity {
    /**
     * 文件里的项目 ID；官方 sb3 导入时是新生成的 UUID。
     */
    readonly projectId: string;
    /**
     * 工程内容指纹（双 FNV-1a 拼接）。
     */
    readonly fingerprint: string;
}

/**
 * 作品库里的候选工程（去重比对的另一侧）。
 */
export interface ExistingProjectIdentity {
    /**
     * 注册表项目 ID（作品库列表项的主键）。
     */
    readonly id: string;
    /**
     * 作品名（命中时展示给用户）。
     */
    readonly name: string;
    /**
     * 工程元数据里的 projectId（`tesslo.json` 的口径）。
     */
    readonly projectId: string;
    /**
     * 现有工程的内容指纹。
     */
    readonly fingerprint: string;
}

/**
 * 去重查询输入。
 */
export interface ImportDedupQuery {
    /**
     * 待导入文件。
     */
    readonly incoming: ImportIdentity;
    /**
     * 作品库现有工程。
     */
    readonly existing: readonly ExistingProjectIdentity[];
}

/**
 * 重复命中结果。
 */
export interface ImportDuplicate {
    /**
     * 已在作品库中的同名作品。
     */
    readonly name: string;
}

/**
 * 判断 projectId 是否可作身份：空串与 'pending' 都表示「尚未分配」。
 *
 * @param projectId - 候选项目 ID。
 * @returns 可参与精确匹配时为 true。
 */
function isIdentifiable(projectId: string): boolean {
    return projectId.length > 0 && projectId !== PENDING_PROJECT_ID;
}

/**
 * 查找重复导入：先按 projectId 精确匹配，再退回内容指纹匹配。
 *
 * 身份命中优先于指纹命中——projectId 比内容更强，避免「同一作品改动后再导出」 因内容指纹不同而漏拦；空串 / 'pending' 一律不参与身份匹配。
 *
 * @param query - 待导入身份与作品库候选列表。
 * @returns 命中的已有作品（只含展示名）；未命中时为 null。
 */
export function findDuplicate(query: ImportDedupQuery): ImportDuplicate | null {
    const {incoming, existing} = query;
    if (isIdentifiable(incoming.projectId)) {
        const byId = existing.find(
            item => isIdentifiable(item.projectId) && item.projectId === incoming.projectId
        );
        if (byId !== undefined) {
            return {name: byId.name};
        }
    }
    if (incoming.fingerprint.length > 0) {
        const byFingerprint = existing.find(
            item => item.fingerprint.length > 0 && item.fingerprint === incoming.fingerprint
        );
        if (byFingerprint !== undefined) {
            return {name: byFingerprint.name};
        }
    }
    return null;
}

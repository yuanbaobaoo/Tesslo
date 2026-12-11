/**
 * 工作区布局偏好：调色板列宽、代码列宽与两列的折叠状态。
 *
 * 本模块只放纯逻辑（夹紧 / 解析 / 序列化）；指针事件在 editor/WorkspaceSeparator.vue，DOM 写入与响应式状态在编辑器视图里，因此可以直接被 node:test
 * 引用（不依赖 DOM 与 Vue）。
 */

/**
 * 分类栏列宽（px）：与 _editor.scss 的 3.75rem 同口径。
 */
export const CATEGORY_COLUMN_WIDTH = 60;

/**
 * 调色板默认列宽（px）：master flyout 的 250px（15.625rem）。
 */
export const PALETTE_DEFAULT_WIDTH = 250;

/**
 * 调色板最小列宽（px）：1:1 恒定量（GAP-P01 / GAP-P07），任何断点都不得更窄。
 */
export const PALETTE_MIN_WIDTH = 250;

/**
 * 调色板最大列宽占编辑列宽的比例：再宽就把积木画布挤没了。
 */
export const PALETTE_MAX_RATIO = 0.4;

/**
 * 代码列最小列宽（px）：18rem，与 minmax(18rem, 38%) 的下限一致。
 */
export const CODE_MIN_WIDTH = 288;

/**
 * 代码列默认占编辑列宽的比例：与 minmax(18rem, 38%) 的上限一致。
 */
export const CODE_DEFAULT_RATIO = 0.38;

/**
 * 积木画布最小列宽（px）：18rem，低于此值画布放不下常用积木。
 */
export const MIN_CANVAS_WIDTH = 288;

/**
 * 边界重合的判定容差（px）：两条分隔条抢同一条列边界时按重合处理。
 */
export const BOUNDARY_SHARED_TOLERANCE_PX = 2;

/**
 * 工作区布局偏好。
 */
export interface WorkspaceLayout {
    /**
     * 调色板列宽（px）：恒 ≥ PALETTE_MIN_WIDTH。
     */
    paletteWidth: number;
    /**
     * 代码列宽（px）；null 表示用户没拖过，沿用样式表里的默认宽度。
     */
    codeWidth: number | null;
    /**
     * 调色板列是否收起。
     */
    paletteCollapsed: boolean;
    /**
     * 舞台列是否收起。
     */
    stageCollapsed: boolean;
}

/**
 * 默认布局：与样式表里的默认列宽一致（调色板 250px，代码列走 CSS 默认）。
 *
 * @returns 默认布局。
 */
export function createDefaultWorkspaceLayout(): WorkspaceLayout {
    return {
        paletteWidth: PALETTE_DEFAULT_WIDTH,
        codeWidth: null,
        paletteCollapsed: false,
        stageCollapsed: false
    };
}

/**
 * 把宽度夹到合法区间；上限小于下限时以空间约束为准（窗口太窄时宁可窄也不能溢出）。
 *
 * @param value - 期望宽度（px）。
 * @param min - 下限（px）。
 * @param max - 上限（px）。
 * @returns 夹紧后的宽度（px）。
 */
export function clampWidth(value: number, min: number, max: number): number {
    if (!Number.isFinite(value)) {
        return min;
    }
    if (max < min) {
        return max;
    }
    return Math.min(Math.max(value, min), max);
}

/**
 * 解析调色板列宽：只接受有限数字，并按绝对下限夹紧；与编辑列宽相关的比例上限要等列宽实测后才算得出，留给 resolvePaletteWidth。
 *
 * @param raw - 原始值。
 * @returns 合法宽度；原始值非法时返回 null（表示用默认值）。
 */
export function parseWidth(raw: unknown, min: number): number | null {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
        return null;
    }
    return Math.max(min, raw);
}

/**
 * 代码列当前宽度（px）：用户拖过就用拖过的值；没拖过按样式表默认换算（分栏 38%，覆盖模式盖住整块画布区）。
 *
 * @param codeWidth - 用户拖出的宽度（px）；null 表示没拖过。
 * @param editorWidth - 编辑列宽（px）。
 * @param paletteWidth - 调色板列宽（px）。
 * @param overlay - 是否覆盖模式。
 * @returns 当前宽度（px）。
 */
export function resolveCurrentCodeWidth(
    codeWidth: number | null,
    editorWidth: number,
    paletteWidth: number,
    overlay: boolean
): number {
    if (codeWidth !== null) {
        return codeWidth;
    }
    if (editorWidth <= 0) {
        return CODE_MIN_WIDTH;
    }
    const available = editorWidth - CATEGORY_COLUMN_WIDTH - paletteWidth;
    return overlay ? available : Math.round(editorWidth * CODE_DEFAULT_RATIO);
}

/**
 * 解析折叠状态：只接受布尔值，其它取值回落到缺省。
 *
 * @param raw - 原始值。
 * @param fallback - 缺省值。
 * @returns 折叠状态。
 */
export function parseCollapsedFlag(raw: unknown, fallback: boolean): boolean {
    return typeof raw === 'boolean' ? raw : fallback;
}

/**
 * 调色板列宽上限：编辑列宽的 40%，且不低于 250px 下限。
 *
 * @param editorWidth - 编辑列宽（px）；≤0 表示未知。
 * @returns 上限（px）；编辑列宽未知时为 Infinity。
 */
export function paletteWidthLimit(editorWidth: number): number {
    if (editorWidth <= 0) {
        return Number.POSITIVE_INFINITY;
    }
    return Math.max(PALETTE_MIN_WIDTH, Math.round(editorWidth * PALETTE_MAX_RATIO));
}

/**
 * 算出调色板列宽的合法值：下限 250px（1:1 恒定量），上限为编辑列宽的 40%；编辑列宽未知（尚未实测）时只保下限，不按比例收窄。
 *
 * @param requested - 期望宽度（px）。
 * @param editorWidth - 编辑列宽（px）；≤0 表示未知。
 * @returns 合法宽度（px）。
 */
export function resolvePaletteWidth(requested: number, editorWidth: number): number {
    return clampWidth(requested, PALETTE_MIN_WIDTH, paletteWidthLimit(editorWidth));
}

/**
 * 算出代码列宽的合法值：下限 18rem，上限为编辑列宽减去分类栏、调色板与最小画布宽；空间不够放下 18rem 时下限随空间一起收紧，保证不横向溢出。
 *
 * @param requested - 期望宽度（px）。
 * @param editorWidth - 编辑列宽（px）；≤0 表示未知。
 * @param paletteWidth - 当前调色板列宽（px）。
 * @param minCanvasWidth - 画布至少要留的宽度（px）；覆盖模式下可传 0。
 * @returns 合法宽度（px）。
 */
export function resolveCodeWidth(
    requested: number,
    editorWidth: number,
    paletteWidth: number,
    minCanvasWidth: number
): number {
    const max = codeWidthLimit(editorWidth, paletteWidth, minCanvasWidth);
    return clampWidth(requested, Math.min(CODE_MIN_WIDTH, max), max);
}

/**
 * 代码列宽上限：编辑列宽减去分类栏、调色板与画布至少要留的宽度。
 *
 * @param editorWidth - 编辑列宽（px）；≤0 表示未知。
 * @param paletteWidth - 当前调色板列宽（px）。
 * @param minCanvasWidth - 画布至少要留的宽度（px）；覆盖模式下可传 0。
 * @returns 上限（px）；编辑列宽未知时为 Infinity。
 */
export function codeWidthLimit(
    editorWidth: number,
    paletteWidth: number,
    minCanvasWidth: number
): number {
    if (editorWidth <= 0) {
        return Number.POSITIVE_INFINITY;
    }
    const available = editorWidth - CATEGORY_COLUMN_WIDTH - paletteWidth;
    return Math.max(0, available - minCanvasWidth);
}

/**
 * 有效调色板列宽（px）：收起时整列不占位，按 0 算。
 *
 * @param paletteWidth - 调色板列宽（px）。
 * @param paletteCollapsed - 调色板列是否收起。
 * @returns 参与布局计算的调色板列宽（px）。
 */
export function effectivePaletteWidth(paletteWidth: number, paletteCollapsed: boolean): number {
    return paletteCollapsed ? 0 : paletteWidth;
}

/**
 * 代码面板左缘是否与调色板右缘重合。
 *
 * 覆盖模式下面板盖满画布区时，它的面板左缘就是调色板右缘：两条分隔条抢同一条边界，只留代码分隔条。
 *
 * @param input - 判定输入。
 * @returns 重合返回 true。
 */
export function isCodeBoundaryShared(input: {
    editorWidth: number;
    codeWidthCurrent: number;
    paletteWidth: number;
    paletteCollapsed: boolean;
    codeOpen: boolean;
    overlay: boolean;
}): boolean {
    if (!input.codeOpen || !input.overlay || input.paletteCollapsed || input.editorWidth <= 0) {
        return false;
    }
    const paletteEdge = CATEGORY_COLUMN_WIDTH + input.paletteWidth;
    return input.editorWidth - input.codeWidthCurrent - paletteEdge < BOUNDARY_SHARED_TOLERANCE_PX;
}

/**
 * 解析持久化的布局 JSON：字段逐个校验，非法输入回落到默认布局。
 *
 * @param raw - 存储里的原始字符串。
 * @returns 合法布局。
 */
export function parseWorkspaceLayout(raw: string | null | undefined): WorkspaceLayout {
    const layout = createDefaultWorkspaceLayout();
    if (typeof raw !== 'string' || raw.trim() === '') {
        return layout;
    }
    let parsed: unknown;
    try {
        parsed = JSON.parse(raw);
    } catch {
        return layout;
    }
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return layout;
    }
    const source = parsed as Record<string, unknown>;
    const paletteWidth = parseWidth(source.paletteWidth, PALETTE_MIN_WIDTH);
    if (paletteWidth !== null) {
        layout.paletteWidth = paletteWidth;
    }
    const codeWidth = parseWidth(source.codeWidth, CODE_MIN_WIDTH);
    if (codeWidth !== null) {
        layout.codeWidth = codeWidth;
    }
    layout.paletteCollapsed = parseCollapsedFlag(source.paletteCollapsed, false);
    layout.stageCollapsed = parseCollapsedFlag(source.stageCollapsed, false);
    return layout;
}

/**
 * 序列化布局：宽度取整，代码列宽为 null 时原样写出（表示沿用默认）。
 *
 * @param layout - 布局。
 * @returns JSON 字符串。
 */
export function serializeWorkspaceLayout(layout: WorkspaceLayout): string {
    return JSON.stringify({
        paletteWidth: Math.round(layout.paletteWidth),
        codeWidth: layout.codeWidth === null ? null : Math.round(layout.codeWidth),
        paletteCollapsed: layout.paletteCollapsed,
        stageCollapsed: layout.stageCollapsed
    });
}

/**
 * 规范化布局：按绝对上下限夹紧并取整，供写入偏好前使用。
 *
 * @param layout - 布局。
 * @returns 规范化后的布局。
 */
export function normalizeWorkspaceLayout(layout: WorkspaceLayout): WorkspaceLayout {
    return {
        paletteWidth: Math.max(PALETTE_MIN_WIDTH, Math.round(layout.paletteWidth)),
        codeWidth:
            layout.codeWidth === null
                ? null
                : Math.max(CODE_MIN_WIDTH, Math.round(layout.codeWidth)),
        paletteCollapsed: layout.paletteCollapsed,
        stageCollapsed: layout.stageCollapsed
    };
}

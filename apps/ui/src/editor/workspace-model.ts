// 工作区手感的纯函数模型：缩放级别、整理积木布局、注释数据模型。
// 不碰 DOM / 工程 JSON 以外的运行时；所有函数保持可单测。

/**
 * 工程 JSON 里的一条注释（与官方 sb3 的 comment 字段一一对应）。
 */
export interface WorkspaceComment {
    /**
     * 挂靠的积木 ID；工作区独立注释为 null。
     */
    blockId: string | null;
    /**
     * 工作区坐标 X。
     */
    x: number;
    /**
     * 工作区坐标 Y。
     */
    y: number;
    /**
     * 宽度（工作区单位）。
     */
    width: number;
    /**
     * 高度（工作区单位）。
     */
    height: number;
    /**
     * 是否折叠。
     */
    minimized: boolean;
    /**
     * 文本内容。
     */
    text: string;
}

/**
 * 画布收到的注释视图：sb3 字段 + 稳定 ID。
 */
export type CommentItem = WorkspaceComment & {id: string};

/**
 * 空白处菜单事件负载：工作区坐标 + 屏幕坐标。
 */
export interface BlankContextPayload {
    /**
     * 工作区坐标 X。
     */
    readonly x: number;
    /**
     * 工作区坐标 Y。
     */
    readonly y: number;
    /**
     * 屏幕坐标 X。
     */
    readonly screenX: number;
    /**
     * 屏幕坐标 Y。
     */
    readonly screenY: number;
}

/**
 * 积木菜单事件负载：命中积木与屏幕坐标。
 */
export interface BlockContextPayload {
    /**
     * 命中积木 ID。
     */
    readonly blockId: string;
    /**
     * 所属脚本顶层块 ID。
     */
    readonly scriptId: string;
    /**
     * 指针处的工作区坐标。
     */
    readonly x: number;
    readonly y: number;
    /**
     * 命中积木的外接框（注释锚点与复制落点用）。
     */
    readonly blockX: number;
    readonly blockY: number;
    readonly blockW: number;
    readonly blockH: number;
    /**
     * 屏幕坐标。
     */
    readonly screenX: number;
    readonly screenY: number;
}

/**
 * 注释默认宽度（内在单位）：真机 18 图便签 ≈128px ÷ 0.675 缩放（120×100 的 Blockly 默认值 是 1:1 屏幕口径，换算到内在坐标系后取整）。
 */
export const COMMENT_DEFAULT_WIDTH = 190;
/**
 * 注释默认高度（内在单位）：真机 ≈125px ÷ 0.675。
 */
export const COMMENT_DEFAULT_HEIGHT = 185;
/**
 * 积木注释与积木右缘的水平间距（真机 18 图量得约 28，取 Blockly 粘连留白的近值）。
 */
export const COMMENT_BLOCK_GAP = 24;

/**
 * 缩放下限：Blockly 核心默认 `minScale`。
 */
export const ZOOM_MIN = 0.3;
/**
 * 缩放上限：Blockly 核心默认 `maxScale`。
 */
export const ZOOM_MAX = 3;
/**
 * 每级缩放倍率：Blockly 核心默认 `scaleSpeed`。
 */
export const ZOOM_SPEED = 1.2;
/**
 * 初始/重置缩放：master `layout-constants.js` 的 `BLOCKS_DEFAULT_SCALE`， 显示列表是内在单位，屏幕尺寸 = 内在 × 0.675（调色板
 * flyout 同值， 见 master `checkable_continuous_flyout.ts` 的 `getFlyoutScale()`）。
 */
export const ZOOM_BASE = 0.675;
/**
 * 工作区点阵的内在间距：真机默认缩放下 ≈26.6px ÷ 0.675（上游 grid 配置未入库，按反推值取 40）。
 */
export const GRID_SIZE = 40;
/**
 * 滚轮一格对应的像素步长：Blockly `PIXELS_PER_ZOOM_STEP`。
 */
export const ZOOM_WHEEL_STEP = 50;
/**
 * 整理积木后的垂直间距：上游 zelos `MIN_BLOCK_HEIGHT` = 12 × `GRID_UNIT` = 48 （`core/workspace_svg.ts` 的
 * `cleanUp()` 用它作为相邻顶层脚本的顶边间距）。
 */
export const CLEANUP_GAP = 48;
/**
 * 复制落点相对原件的偏移：Blockly 粘贴防重叠位移（snapRadius, snapRadius*2）。
 */
export const DUPLICATE_OFFSET_X = 28;
export const DUPLICATE_OFFSET_Y = 56;
/**
 * 注释可缩小的最小宽度（工作区单位）：小于默认尺寸仍允许收紧，参考 Blockly 注释的最小可用宽度。
 */
export const COMMENT_MIN_WIDTH = 80;
/**
 * 注释可缩小的最小高度（工作区单位）。
 */
export const COMMENT_MIN_HEIGHT = 48;
/**
 * 折叠注释的宽度（工作区单位）：折叠后只剩顶栏，取顶栏图标的舒适宽度。
 */
export const COMMENT_MINIMIZED_WIDTH = 76;
/**
 * 调色板拖出建脚本的抓取点（鼠标基线值）：拖影按工作区缩放渲染， 落点 = 指针工作区坐标 − 抓取偏移（内在单位）。 触屏路径改用 `touch/thresholds.ts`
 * 的阈值表（本值仅作为鼠标表的数据源保留）。
 */
export const PALETTE_DRAG_RADIUS = 4;

/**
 * 把一次缩放（Blockly 的 amount 步数）应用到当前级别并夹在上下限内。
 *
 * @param scale - 当前缩放级别。
 * @param amount - 缩放步数；正数放大，可为小数（滚轮按像素折算）。
 * @returns 目标缩放级别；越界时夹紧为 ZOOM_MIN/ZOOM_MAX。
 */
export function nextZoom(scale: number, amount: number): number {
    const raw = scale * Math.pow(ZOOM_SPEED, amount);
    return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, raw));
}

/**
 * 落点类型：`next` 追加到堆叠、`substack` 放进 C 形嘴部、`before` 插到目标之前。
 */
export type ConnectorRole = 'next' | 'substack' | 'before';

/**
 * 吸附目标：连接点所属积木与落点类型。
 */
export interface ConnectorTarget {
    /**
     * 目标连接点所属积木。
     */
    readonly blockId: string;
    /**
     * 落点类型：`next` 追加到堆叠、`substack` 放进 C 形嘴部、`before` 插到目标之前。
     */
    readonly role: ConnectorRole;
    /**
     * 嘴部输入名（`substack` 时有效：`SUBSTACK` / `SUBSTACK2`；其它落点为空串）。
     */
    readonly input: string;
    /**
     * 落点 X（工作区坐标）。
     */
    readonly x: number;
    /**
     * 落点 Y（工作区坐标）。
     */
    readonly y: number;
    /**
     * 落点处要显示的剪影宽（工作区单位）。
     */
    readonly width: number;
    /**
     * 被拖头块的高度（工作区单位）：插入标记与让位高度用；0 表示未知。
     */
    readonly height: number;
}

/**
 * 调色板拖影的吸附目标：在落点之外还要带上头块高度与让位集合（拖影不在画布内渲染）。
 */
export interface GhostSnapTarget extends ConnectorTarget {
    /**
     * 会被挤下去的积木 ID 集合（插入点在堆叠中段时，下方那一段整体下移）。
     */
    readonly shiftIds: ReadonlySet<string>;
}

/**
 * 工作区里一段顶层脚本的布局快照（整理前采集）。
 */
export interface CleanupScript {
    /**
     * 脚本顶层块 ID。
     */
    readonly id: string;
    /**
     * 当前 X（工作区坐标）。
     */
    readonly x: number;
    /**
     * 当前 Y（工作区坐标）。
     */
    readonly y: number;
    /**
     * 脚本整体高度（含输入行），工作区单位。
     */
    readonly height: number;
}

/**
 * 整理积木（Blockly `cleanUp` 语义）：按 Y 排序后排成单列。
 *
 * @param scripts - 顶层脚本快照。
 * @returns 每个脚本的新坐标；输入顺序不影响结果（内部按 y→x 排序）。
 */
export function cleanUpLayout(
    scripts: readonly CleanupScript[]
): ReadonlyMap<string, {x: number; y: number}> {
    const positions = new Map<string, {x: number; y: number}>();
    const ordered = [...scripts].sort((left, right) => left.y - right.y || left.x - right.x);
    // Blockly 把整列移到最左（boundingRect.left → 0）；这里取现有脚本的最左 X，避免跳到画布外。
    const left =
        ordered.length === 0 ? 0 : Math.max(0, Math.min(...ordered.map(script => script.x)));
    let cursorY = 0;
    for (const script of ordered) {
        positions.set(script.id, {x: left, y: cursorY});
        cursorY += script.height + CLEANUP_GAP;
    }
    return positions;
}

/**
 * 创建一条注释条目（官方 sb3 字段全集，折叠等扩展渲染留给后续迭代）。
 *
 * @param x - 工作区坐标 X。
 * @param y - 工作区坐标 Y。
 * @param blockId - 挂靠积木；独立注释传 null。
 * @returns 注释条目。
 */
export function createCommentEntry(x: number, y: number, blockId: string | null): WorkspaceComment {
    return {
        blockId,
        x,
        y,
        width: COMMENT_DEFAULT_WIDTH,
        height: COMMENT_DEFAULT_HEIGHT,
        minimized: false,
        text: ''
    };
}

/**
 * 修改一条注释的文本。
 *
 * @param comments - 注释表（原表不变）。
 * @param id - 注释 ID。
 * @param text - 新文本。
 * @returns 新注释表。
 */
export function withCommentText(
    comments: Readonly<Record<string, WorkspaceComment>>,
    id: string,
    text: string
): Record<string, WorkspaceComment> {
    const entry = comments[id];
    if (entry === undefined) {
        return {...comments};
    }
    return {...comments, [id]: {...entry, text}};
}

/**
 * 移动一条注释。
 *
 * @param comments - 注释表（原表不变）。
 * @param id - 注释 ID。
 * @param x - 新 X。
 * @param y - 新 Y。
 * @returns 新注释表。
 */
export function withCommentPosition(
    comments: Readonly<Record<string, WorkspaceComment>>,
    id: string,
    x: number,
    y: number
): Record<string, WorkspaceComment> {
    const entry = comments[id];
    if (entry === undefined) {
        return {...comments};
    }
    return {...comments, [id]: {...entry, x, y}};
}

/**
 * 删除一条注释。
 *
 * @param comments - 注释表（原表不变）。
 * @param id - 注释 ID。
 * @returns 新注释表。
 */
export function withoutComment(
    comments: Readonly<Record<string, WorkspaceComment>>,
    id: string
): Record<string, WorkspaceComment> {
    if (comments[id] === undefined) {
        return {...comments};
    }
    const next = {...comments};
    delete next[id];
    return next;
}

/**
 * 删除挂在给定积木上的全部注释（删除积木时同步清理）。
 *
 * @param comments - 注释表（原表不变）。
 * @param blockIds - 被删除的积木 ID 集合。
 * @returns 新注释表。
 */
export function withoutCommentsForBlocks(
    comments: Readonly<Record<string, WorkspaceComment>>,
    blockIds: ReadonlySet<string>
): Record<string, WorkspaceComment> {
    const next: Record<string, WorkspaceComment> = {};
    let changed = false;
    for (const [id, entry] of Object.entries(comments)) {
        if (entry.blockId !== null && blockIds.has(entry.blockId)) {
            changed = true;
            continue;
        }
        next[id] = entry;
    }
    return changed ? next : {...comments};
}

/**
 * 从积木表递归收集一个积木及其全部输入子树的 ID（不含 next 链）。
 *
 * @param blocks - 积木表。
 * @param rootId - 起始积木 ID。
 * @param includeNext - True 时连同 next 链一起收集（删除整段/复制整段用）。
 * @returns 子树 ID 集合（含起始积木）。
 */
export function collectSubtreeIds(
    blocks: Readonly<Record<string, Record<string, unknown>>>,
    rootId: string,
    includeNext = false
): Set<string> {
    const subtree = new Set<string>();
    const collect = (id: string): void => {
        if (subtree.has(id) || blocks[id] === undefined) {
            return;
        }
        subtree.add(id);
        const inputs = blocks[id]?.['inputs'] as Record<string, unknown> | undefined;
        for (const value of Object.values(inputs ?? {})) {
            if (Array.isArray(value) && typeof value[1] === 'string') {
                collect(value[1]);
            }
        }
        const next = blocks[id]?.['next'];
        if (includeNext && typeof next === 'string') {
            collect(next);
        }
    };
    collect(rootId);
    return subtree;
}

/**
 * 工作区可删除积木总数（影子块不计，对齐 Blockly 删除计数）。
 *
 * @param blocks - 积木表。
 * @returns 非影子积木数。
 */
export function countDeletableBlocks(
    blocks: Readonly<Record<string, Record<string, unknown>>>
): number {
    return Object.values(blocks).filter(block => block['shadow'] !== true).length;
}

/**
 * 判断一个积木是否是顶层脚本头。
 *
 * @param block - 积木 JSON。
 * @returns 顶层脚本头返回 true。
 */
export function isTopLevelBlock(block: Readonly<Record<string, unknown>>): boolean {
    return block['topLevel'] === true || (block['parent'] ?? null) === null;
}

/**
 * 屏幕坐标 → 工作区坐标（调色板拖出落点换算，纯函数可单测）。
 *
 * 内容层（SVG + 注释）的屏幕外接框随缩放与滚动变化， 工作区坐标 = (屏幕坐标 − 内容层原点) / 缩放 + 画布内在原点。
 *
 * @param clientX - 视口 X。
 * @param clientY - 视口 Y。
 * @param contentLeft - 内容层元素的视口左缘。
 * @param contentTop - 内容层元素的视口上缘。
 * @param boundsX - 画布内在原点 X（display list 外接框左缘）。
 * @param boundsY - 画布内在原点 Y。
 * @param scale - 工作区缩放级别。
 * @returns 工作区坐标。
 */
export function clientToWorkspace(
    clientX: number,
    clientY: number,
    contentLeft: number,
    contentTop: number,
    boundsX: number,
    boundsY: number,
    scale: number
): {x: number; y: number} {
    if (scale <= 0) {
        return {x: boundsX, y: boundsY};
    }
    return {
        x: (clientX - contentLeft) / scale + boundsX,
        y: (clientY - contentTop) / scale + boundsY
    };
}

/**
 * 调色板条目的抓取偏移换算：把拖影里按下的屏幕偏移折成内在单位， 落点 = 指针工作区坐标 − 抓取偏移（纯函数可单测）。
 *
 * @param offsetX - 指针相对调色板积木左缘的屏幕偏移 X。
 * @param offsetY - 指针相对调色板积木左缘的屏幕偏移 Y。
 * @param previewScale - 调色板预览的渲染缩放（与工作区同值 ZOOM_BASE）。
 * @returns 内在单位抓取偏移。
 */
export function grabOffsetInWorkspace(
    offsetX: number,
    offsetY: number,
    previewScale: number
): {x: number; y: number} {
    if (previewScale <= 0) {
        return {x: 0, y: 0};
    }
    return {x: offsetX / previewScale, y: offsetY / previewScale};
}

/**
 * 修改一条注释的尺寸（缩放手柄提交）。
 *
 * @param comments - 注释表（原表不变）。
 * @param id - 注释 ID。
 * @param width - 新宽度（工作区单位，夹最小值）。
 * @param height - 新高度（工作区单位，夹最小值）。
 * @returns 新注释表。
 */
export function withCommentSize(
    comments: Readonly<Record<string, WorkspaceComment>>,
    id: string,
    width: number,
    height: number
): Record<string, WorkspaceComment> {
    const entry = comments[id];
    if (entry === undefined) {
        return {...comments};
    }
    return {
        ...comments,
        [id]: {
            ...entry,
            width: Math.max(COMMENT_MIN_WIDTH, Math.round(width)),
            height: Math.max(COMMENT_MIN_HEIGHT, Math.round(height))
        }
    };
}

/**
 * 切换一条注释的折叠状态（顶栏钮）。
 *
 * @param comments - 注释表（原表不变）。
 * @param id - 注释 ID。
 * @param minimized - 折叠为 true。
 * @returns 新注释表。
 */
export function withCommentMinimized(
    comments: Readonly<Record<string, WorkspaceComment>>,
    id: string,
    minimized: boolean
): Record<string, WorkspaceComment> {
    const entry = comments[id];
    if (entry === undefined) {
        return {...comments};
    }
    return {...comments, [id]: {...entry, minimized}};
}

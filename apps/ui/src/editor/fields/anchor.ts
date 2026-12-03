/**
 * 字段编辑器的公共锚点类型与定位算法（纯函数，不碰 DOM，node:test 可测）。
 *
 * 锚点是槽位在视口坐标系下的矩形（接线方由 getBoundingClientRect 提供）； 字段编辑器全部 Teleport 到 body 用 `position: fixed`
 * 摆放，因此这里的 坐标一律按视口像素计算。
 */

/**
 * 槽位在视口坐标系下的矩形。
 */
export interface AnchorRect {
    /**
     * 锚点左边缘的视口 x（px）。
     */
    left: number;
    /**
     * 锚点上边缘的视口 y（px）。
     */
    top: number;
    /**
     * 锚点宽度（px）。
     */
    width: number;
    /**
     * 锚点高度（px）。
     */
    height: number;
}

/**
 * 面板与视口边缘的最小留白（px）。
 */
export const VIEWPORT_MARGIN = 8;

/**
 * 面板与锚点之间的间隙（px）；Blockly DropDownDiv 的面板贴着字段边缘， 小三角压在字段上，因此间隙取 0。
 */
export const PANEL_GAP = 0;

/**
 * 面板小三角（旋转 45° 的正方形）的边长（px），Blockly DropDownDiv 规格。
 */
export const PANEL_ARROW_SIZE = 16;

/**
 * 小三角离面板左右边缘的最小距离（px），避免贴边时三角被裁掉一半。
 */
export const PANEL_ARROW_INSET = 4;

/**
 * 覆盖式编辑器（数值/文本）相对锚点四周外扩的留白（px）， 让白色小框略微盖住槽位边缘，对齐 Blockly 的内联编辑器手感。
 */
export const OVERLAY_PAD = 4;

/**
 * 覆盖式编辑器的最小高度（px）：低于此高度的槽位（如单字符）也要能容下一行文字。
 */
export const OVERLAY_MIN_HEIGHT = 24;

/**
 * 面板摆放结果。
 */
export interface PanelPlacement {
    /**
     * 面板左边缘的视口 x（px）。
     */
    left: number;
    /**
     * 面板上边缘的视口 y（px）。
     */
    top: number;
    /**
     * True = 面板翻到锚点上方（下方空间不足）。
     */
    flipped: boolean;
    /**
     * 小三角相对面板左边缘的偏移（px），指向锚点水平中心。
     */
    arrowOffset: number;
}

/**
 * 把数值夹进 [min, max]；区间非法（min > max）时返回 min。
 *
 * @param value - 待夹取的数值。
 * @param min - 下界。
 * @param max - 上界。
 * @returns 夹取后的数值。
 */
function clampToRange(value: number, min: number, max: number): number {
    if (min > max) {
        return min;
    }
    return Math.min(Math.max(value, min), max);
}

/**
 * 把面板摆在锚点正下（下方空间不足时翻到上方），水平以锚点中心对齐并夹进视口。 小三角始终指向锚点中心；面板比视口还宽时贴左缘，三角夹到面板内。
 *
 * @param anchor - 槽位的视口矩形。
 * @param panelWidth - 面板宽度（px）。
 * @param panelHeight - 面板高度（px）。
 * @param viewportWidth - 视口宽度（px）。
 * @param viewportHeight - 视口高度（px）。
 * @returns 面板位置、翻转标记与小三角偏移。
 */
export function placePanelNearAnchor(
    anchor: AnchorRect,
    panelWidth: number,
    panelHeight: number,
    viewportWidth: number,
    viewportHeight: number
): PanelPlacement {
    // 水平：先按锚点中心对齐，再夹进视口留白内。
    const anchorCenter = anchor.left + anchor.width / 2;
    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - VIEWPORT_MARGIN - panelWidth);
    const left = clampToRange(anchorCenter - panelWidth / 2, VIEWPORT_MARGIN, maxLeft);
    // 小三角对准锚点中心；夹取后仍要留在面板范围内。
    const maxArrow = Math.max(PANEL_ARROW_INSET, panelWidth - PANEL_ARROW_SIZE - PANEL_ARROW_INSET);
    const arrowOffset = clampToRange(
        anchorCenter - left - PANEL_ARROW_SIZE / 2,
        PANEL_ARROW_INSET,
        maxArrow
    );
    // 垂直：优先放下方；放不下且上方够高时翻到上方，否则仍放下（允许越界由视口滚动兜底）。
    const spaceBelow = viewportHeight - VIEWPORT_MARGIN - (anchor.top + anchor.height);
    const flipped =
        spaceBelow < panelHeight && anchor.top - PANEL_GAP - panelHeight >= VIEWPORT_MARGIN;
    const top = flipped
        ? anchor.top - PANEL_GAP - panelHeight
        : anchor.top + anchor.height + PANEL_GAP;
    return {left, top, flipped, arrowOffset};
}

/**
 * 覆盖式编辑器摆放结果。
 */
export interface CoverPlacement {
    /**
     * 编辑器左边缘的视口 x（px）。
     */
    left: number;
    /**
     * 编辑器上边缘的视口 y（px）。
     */
    top: number;
    /**
     * 编辑器宽度（px）。
     */
    width: number;
    /**
     * 编辑器高度（px）。
     */
    height: number;
}

/**
 * 计算覆盖式编辑器（数值/文本白色小框）的几何：宽度 = 锚点宽 + 左右外扩， 不小于最小宽度；高度 = 锚点高 + 上下外扩，不小于最小高度；整体以锚点
 * 中心对齐并夹进视口（极窄视口时贴左/上缘）。
 *
 * @param anchor - 槽位的视口矩形。
 * @param padLeft - 左侧外扩（px），数值编辑器给拖动手柄预留宽度。
 * @param padRight - 右侧外扩（px），数值编辑器给步进箭头预留宽度。
 * @param minWidth - 最小宽度（px）。
 * @param viewportWidth - 视口宽度（px）。
 * @param viewportHeight - 视口高度（px）。
 * @returns 覆盖框的位置与尺寸。
 */
export function coverAnchorRect(
    anchor: AnchorRect,
    padLeft: number,
    padRight: number,
    minWidth: number,
    viewportWidth: number,
    viewportHeight: number
): CoverPlacement {
    // 宽度先按锚点伸缩，再把整体框夹进视口。
    const width = Math.max(anchor.width + padLeft + padRight, minWidth);
    const height = Math.max(anchor.height + OVERLAY_PAD * 2, OVERLAY_MIN_HEIGHT);
    const anchorCenterX = anchor.left + anchor.width / 2;
    const anchorCenterY = anchor.top + anchor.height / 2;
    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - VIEWPORT_MARGIN - width);
    const left = clampToRange(anchorCenterX - width / 2, VIEWPORT_MARGIN, maxLeft);
    const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - VIEWPORT_MARGIN - height);
    const top = clampToRange(anchorCenterY - height / 2, VIEWPORT_MARGIN, maxTop);
    return {left, top, width, height};
}

// 触屏/鼠标两套交互阈值（N2-A §9.3）：把散在画布与调色板的
// 拖拽启动、吸附、长按阈值集中定义，触屏取更宽松值。
// 依据：手指命中范围约 40–48 CSS px（项目令牌 --t-touch-target = 2.5rem = 40px）；
// 鼠标侧数值与历史行为逐位一致（原 BlockCanvas.vue / workspace-model.ts 常量），
// 开关关闭时走鼠标表，行为不变。
// 本模块不碰 DOM，node:test 可直接引用。

import {PALETTE_DRAG_RADIUS} from '../workspace-model.ts';

/**
 * 一套交互阈值（单位见各字段注释；屏幕 px 指视口像素，工作区单位指内在坐标系）。
 */
export interface InteractionThresholds {
    /**
     * 点击与拖拽的分界（屏幕 px）：位移小于此值按点击处理。
     */
    readonly CLICK_MAX_PX: number;
    /**
     * 调色板拖出的启动阈值（屏幕 px）：超过才生成拖影。
     */
    readonly PALETTE_DRAG_RADIUS_PX: number;
    /**
     * 拖拽起始阈值（工作区单位）：位移小于此值不算拖拽（上游 dragRadius）。
     */
    readonly DRAG_RADIUS: number;
    /**
     * 块级吸附半径（工作区单位）：连接点距参照点小于此值才吸附（上游 snapRadius）。
     */
    readonly SNAP_RADIUS: number;
    /**
     * 槽位吸附半径（工作区单位）：报告器进输入槽的吸附半径（上游 connectingSnapRadius）。
     */
    readonly SNAP_SLOT_RADIUS: number;
    /**
     * 候选切换粘滞量（工作区单位）：当前命中的候选距离先减这个量再比较， 两个候选距离相近时不至于每帧来回跳（上游 currentConnectionPreference）。
     */
    readonly CONNECTION_PREFERENCE: number;
    /**
     * 长按呼出菜单的等待时长（ms）。
     */
    readonly LONG_PRESS_MS: number;
    /**
     * 长按期间的位移容差（屏幕 px）：超过视为拖拽，取消长按。
     */
    readonly LONG_PRESS_MAX_PX: number;
    /**
     * 双击的最大间隔（ms）：两次抬起间隔小于此值判定为双击。
     */
    readonly DOUBLE_TAP_MS: number;
    /**
     * 双击的位移容差（屏幕 px）：两次落点距离小于此值判定为双击。
     */
    readonly DOUBLE_TAP_MAX_PX: number;
}

/**
 * 鼠标阈值表：点击/长按参数沿用历史行为（原 BlockCanvas.vue 的 CLICK_MAX_PX=3 / LONG_PRESS_MS=500 /
 * LONG_PRESS_MAX_PX=5、workspace-model.ts 的 PALETTE_DRAG_RADIUS=4）； 拖拽与吸附半径按 1:1
 * 规格的内在单位口径（dragRadius=3、snapRadius=48、 connectingSnapRadius=68、 currentConnectionPreference=20，见
 * docs/plans/block-1to1-spec.md 的 A6）。
 */
export const MOUSE_THRESHOLDS: InteractionThresholds = {
    CLICK_MAX_PX: 3,
    PALETTE_DRAG_RADIUS_PX: PALETTE_DRAG_RADIUS,
    DRAG_RADIUS: 3,
    SNAP_RADIUS: 48,
    SNAP_SLOT_RADIUS: 68,
    CONNECTION_PREFERENCE: 20,
    LONG_PRESS_MS: 500,
    LONG_PRESS_MAX_PX: 5,
    DOUBLE_TAP_MS: 300,
    DOUBLE_TAP_MAX_PX: 24
};

/**
 * 触屏阈值表：按手指命中范围（40–48 px）放宽 —— 点击/拖拽分界与长按容差 放大到 10px、调色板拖出阈值放大到 14px（启动后另有滚动/拖拽方向判定）、 长按缩短到
 * 400ms（触屏约定俗成 300–500ms，取中）； 拖拽与吸附半径不随档位放宽：块级 48、槽位 68、拖拽起始 3，与鼠标表同口径（内在单位，1:1 规格 A6）。
 */
export const TOUCH_THRESHOLDS: InteractionThresholds = {
    CLICK_MAX_PX: 10,
    PALETTE_DRAG_RADIUS_PX: 14,
    DRAG_RADIUS: 3,
    SNAP_RADIUS: 48,
    SNAP_SLOT_RADIUS: 68,
    CONNECTION_PREFERENCE: 20,
    LONG_PRESS_MS: 400,
    LONG_PRESS_MAX_PX: 10,
    DOUBLE_TAP_MS: 300,
    DOUBLE_TAP_MAX_PX: 24
};

/**
 * 按开关取阈值表（触屏宽松 / 鼠标基线）。
 *
 * @param touch - 触屏模式是否开启。
 * @returns 对应的阈值表。
 */
export function resolveThresholds(touch: boolean): InteractionThresholds {
    return touch ? TOUCH_THRESHOLDS : MOUSE_THRESHOLDS;
}

/**
 * 删除区边长（屏幕 px）：≥ 56px 的角落热区（任务书下限）。
 */
export const DELETE_ZONE_SIZE_PX = 56;
/**
 * 删除区距工作区视口边缘的内衬（屏幕 px）。
 */
export const DELETE_ZONE_INSET_PX = 12;
/**
 * 删除区高亮的提前量（屏幕 px）：指针进入热区外扩此值即高亮。
 */
export const DELETE_ZONE_NEAR_PX = 32;

/**
 * 视口矩形（屏幕坐标，用于删除区定位）。
 */
export interface ViewportRect {
    readonly left: number;
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
}

/**
 * 删除区热区矩形：工作区视口的右上角。
 *
 * @param viewport - 工作区视口矩形。
 * @param sizePx - 边长（默认 DELETE_ZONE_SIZE_PX）。
 * @param insetPx - 内衬（默认 DELETE_ZONE_INSET_PX）。
 * @returns 热区矩形。
 */
export function deleteZoneRect(
    viewport: ViewportRect,
    sizePx: number = DELETE_ZONE_SIZE_PX,
    insetPx: number = DELETE_ZONE_INSET_PX
): ViewportRect {
    return {
        right: viewport.right - insetPx,
        bottom: viewport.top + insetPx + sizePx,
        left: viewport.right - insetPx - sizePx,
        top: viewport.top + insetPx
    };
}

/**
 * 点是否落在删除区内（可外扩用于高亮的提前判定）。
 *
 * @param clientX - 视口 X。
 * @param clientY - 视口 Y。
 * @param zone - 删除区矩形。
 * @param expandPx - 外扩像素（高亮提前量；判定落点时传 0）。
 * @returns 命中返回 true。
 */
export function isInDeleteZone(
    clientX: number,
    clientY: number,
    zone: ViewportRect,
    expandPx: number = 0
): boolean {
    return (
        clientX >= zone.left - expandPx &&
        clientX <= zone.right + expandPx &&
        clientY >= zone.top - expandPx &&
        clientY <= zone.bottom + expandPx
    );
}

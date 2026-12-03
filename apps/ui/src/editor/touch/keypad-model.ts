// 触屏参数软键盘（N2-B §9.3）的纯逻辑：按键 → 草稿演算、草稿合法性与
// 提交文本、面板定位钳位与可见性判定。不碰 DOM，node:test 直接引用
// （tests/touch-keypad.test.ts）；组件只负责把草稿渲染成键帽并派发事件。

import {constrainNumber, normalizeAngle, parseFiniteNumber} from '../fields/field-model.ts';

/**
 * 软键盘按键：数字 0–9、小数点、负号与两个编辑键。
 */
export type KeypadKey =
    | '0'
    | '1'
    | '2'
    | '3'
    | '4'
    | '5'
    | '6'
    | '7'
    | '8'
    | '9'
    | '.'
    | '-'
    | 'backspace'
    | 'clear';

/**
 * 键盘模式：普通数字 / 角度（角度在预览与提交时按 (-180, 180] 归一）。
 */
export type KeypadMode = 'number' | 'angle';

/**
 * 草稿允许的最大数字位数（不含负号与小数点）：儿童场景 8 位足够， 也避免草稿无限增长撑破显示区。
 */
export const KEYPAD_MAX_DIGITS = 8;

/**
 * 面板与视口边缘的留白（px）。
 */
export const KEYPAD_MARGIN = 8;

/**
 * 面板与槽位之间的间隙（px）。
 */
export const KEYPAD_GAP = 6;

/**
 * 数字键帽的取值集合（3 列 × 4 行：7 8 9 / 4 5 6 / 1 2 3 / . 0 −）。
 */
export const KEYPAD_DIGIT_KEYS: readonly KeypadKey[] = [
    '7',
    '8',
    '9',
    '4',
    '5',
    '6',
    '1',
    '2',
    '3',
    '.',
    '0',
    '-'
];

/**
 * 统计草稿里的数字位数（负号与小数点不计）。
 *
 * @param draft - 当前草稿。
 * @returns 数字字符个数。
 */
export function keypadDigitCount(draft: string): number {
    return (draft.match(/\d/g) ?? []).length;
}

/**
 * 输入一个数字：处理前导零与位数上限。
 *
 * @param draft - 当前草稿。
 * @param digit - 单个数字字符（'0'–'9'）。
 * @returns 新草稿；达到位数上限时原样返回。
 */
function appendDigit(draft: string, digit: string): string {
    if (keypadDigitCount(draft) >= KEYPAD_MAX_DIGITS) {
        return draft;
    }
    // 空草稿或只有负号：直接接上（'' → '0'、'-' → '-5'）。
    if (draft === '' || draft === '-') {
        return draft + digit;
    }
    // 前导零不保留（05 → 5、00 → 0）；但负号后的 0 仍按前导零处理。
    if (draft === '0') {
        return digit;
    }
    if (draft === '-0') {
        return `-${digit}`;
    }
    return draft + digit;
}

/**
 * 输入小数点：全局只允许一个；空草稿自动补前导零。
 *
 * @param draft - 当前草稿。
 * @returns 新草稿；已含小数点时原样返回。
 */
function appendDecimal(draft: string): string {
    if (draft.includes('.')) {
        return draft;
    }
    if (draft === '') {
        return '0.';
    }
    if (draft === '-') {
        return '-0.';
    }
    return draft + '.';
}

/**
 * 切换负号：只允许出现在开头，再按一次取消。
 *
 * @param draft - 当前草稿。
 * @returns 新草稿。
 */
function toggleSign(draft: string): string {
    if (draft.startsWith('-')) {
        return draft.slice(1);
    }
    return `-${draft}`;
}

/**
 * 按键的纯函数入口：返回按下某个键之后的新草稿。
 *
 * @param draft - 当前草稿。
 * @param key - 被按下的键。
 * @returns 新草稿。
 */
export function applyKeypadKey(draft: string, key: KeypadKey): string {
    if (key === 'clear') {
        return '';
    }
    if (key === 'backspace') {
        return draft.slice(0, -1);
    }
    if (key === '.') {
        return appendDecimal(draft);
    }
    if (key === '-') {
        return toggleSign(draft);
    }
    return appendDigit(draft, key);
}

/**
 * 软键盘的编辑状态：草稿 + 下一次数字键是否整段替换。
 */
export interface KeypadDraftState {
    /**
     * 当前草稿。
     */
    draft: string;
    /**
     * True = 下一次数字/小数点键从空草稿开始（对齐文本编辑器「打开即全选」）。
     */
    replaceNext: boolean;
}

/**
 * 带整段替换语义的按键入口：打开键盘时草稿是字段旧值且 replaceNext 为 true， 第一次按数字或小数点会替换整个旧值（点 2、5 得到「25」而不是「1025」）；
 * 退格/清空/负号始终按当前草稿编辑，按任意键后替换标记清除。
 *
 * @param state - 当前编辑状态。
 * @param key - 被按下的键。
 * @returns 新的编辑状态。
 */
export function applyKeypadEntry(state: KeypadDraftState, key: KeypadKey): KeypadDraftState {
    const isEntryKey = key !== 'backspace' && key !== 'clear' && key !== '-';
    const base = state.replaceNext && isEntryKey ? '' : state.draft;
    return {draft: applyKeypadKey(base, key), replaceNext: false};
}

/**
 * 把草稿解析成数值：空草稿、孤立负号、孤立小数点等中间态返回 null。
 *
 * @param draft - 当前草稿。
 * @returns 有限数值；草稿不完整或非法时 null。
 */
export function keypadDraftValue(draft: string): number | null {
    if (draft === '' || draft === '-' || draft === '.' || draft === '-.') {
        return null;
    }
    const value = Number(draft);
    return Number.isFinite(value) ? value : null;
}

/**
 * 草稿的槽位实时预览文本：数字模式按数值规范化（1. → 1），角度模式按 (-180, 180] 归一（270 → -90），与提交后的显示一致。
 *
 * @param draft - 当前草稿。
 * @param mode - 键盘模式。
 * @returns 预览文本；草稿不合法时 null（槽位保持原值）。
 */
export function keypadPreviewText(draft: string, mode: KeypadMode = 'number'): string | null {
    const value = keypadDraftValue(draft);
    if (value === null) {
        return null;
    }
    return String(mode === 'angle' ? normalizeAngle(value) : value);
}

/**
 * 草稿 → 提交文本：数字模式按 min/precision 约束（与 FieldNumberEditor 同 口径），角度模式走 (-180, 180] 归一；草稿非法时返回
 * null（调用方回退原值）。
 *
 * @param draft - 当前草稿。
 * @param mode - 键盘模式。
 * @param min - 允许的最小值（数字模式）。
 * @param precision - 精度步长（数字模式）。
 * @returns 可提交的文本；草稿非法时 null。
 */
export function keypadCommitText(
    draft: string,
    mode: KeypadMode = 'number',
    min?: number,
    precision?: number
): string | null {
    const value = keypadDraftValue(draft);
    if (value === null) {
        return null;
    }
    if (mode === 'angle') {
        return String(normalizeAngle(value));
    }
    return String(constrainNumber(value, min, undefined, precision));
}

/**
 * 打开键盘时的初始草稿：把字段当前值规范化成可继续按的草稿； 字段值非法（空串）时从空草稿开始。
 *
 * @param text - 字段当前文本。
 * @returns 初始草稿。
 */
export function initialKeypadDraft(text: string): string {
    const value = parseFiniteNumber(text);
    return value === null ? '' : String(value);
}

/**
 * 软键盘面板的摆放结果（视口坐标，position: fixed）。
 */
export interface KeypadPlacement {
    /**
     * 面板左边缘的视口 x（px）。
     */
    left: number;
    /**
     * 面板上边缘的视口 y（px）。
     */
    top: number;
    /**
     * 面板宽度（px，已按视口钳制）。
     */
    width: number;
    /**
     * 面板高度（px，已按视口钳制）。
     */
    height: number;
    /**
     * True = 面板翻到槽位上方（下方空间不足）。
     */
    flipped: boolean;
    /**
     * True = 面板与槽位矩形相交（需要先把槽位滚进视口）。
     */
    overlapsAnchor: boolean;
}

/**
 * 把数值夹进 [min, max]。
 *
 * @param value - 待夹取的数值。
 * @param min - 下界。
 * @param max - 上界。
 * @returns 夹取后的数值。
 */
function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

/**
 * 把软键盘摆在槽位下方（空间不足翻到上方），水平以槽位中心对齐，整体 钳制在视口留白内；面板比视口还大时收缩到视口尺寸，保证小屏不溢出。
 *
 * @param anchor - 槽位的视口矩形。
 * @param panelWidth - 面板期望宽度（px）。
 * @param panelHeight - 面板期望高度（px）。
 * @param viewportWidth - 视口宽度（px）。
 * @param viewportHeight - 视口高度（px）。
 * @returns 面板位置、翻转标记与是否遮挡槽位。
 */
export function placeKeypadNearAnchor(
    anchor: {left: number; top: number; width: number; height: number},
    panelWidth: number,
    panelHeight: number,
    viewportWidth: number,
    viewportHeight: number
): KeypadPlacement {
    const width = Math.max(1, Math.min(panelWidth, viewportWidth - KEYPAD_MARGIN * 2));
    const height = Math.max(1, Math.min(panelHeight, viewportHeight - KEYPAD_MARGIN * 2));
    const anchorCenterX = anchor.left + anchor.width / 2;
    const maxLeft = Math.max(KEYPAD_MARGIN, viewportWidth - KEYPAD_MARGIN - width);
    const left = clamp(anchorCenterX - width / 2, KEYPAD_MARGIN, maxLeft);

    const below = anchor.top + anchor.height + KEYPAD_GAP;
    const above = anchor.top - KEYPAD_GAP - height;
    const spaceBelow = viewportHeight - KEYPAD_MARGIN - below;
    const spaceAbove = above - KEYPAD_MARGIN;
    const flipped = spaceBelow < height && spaceAbove > spaceBelow;
    const desiredTop = flipped ? above : below;
    const maxTop = Math.max(KEYPAD_MARGIN, viewportHeight - KEYPAD_MARGIN - height);
    const top = clamp(desiredTop, KEYPAD_MARGIN, maxTop);

    const overlapsAnchor =
        left < anchor.left + anchor.width &&
        left + width > anchor.left &&
        top < anchor.top + anchor.height &&
        top + height > anchor.top;
    return {left, top, width, height, flipped, overlapsAnchor};
}

/**
 * 槽位是否完整落在视口留白内（用于决定打开键盘前是否滚动工作区）。
 *
 * @param anchor - 槽位的视口矩形。
 * @param viewportWidth - 视口宽度（px）。
 * @param viewportHeight - 视口高度（px）。
 * @returns 完整可见返回 true。
 */
export function isAnchorVisible(
    anchor: {left: number; top: number; width: number; height: number},
    viewportWidth: number,
    viewportHeight: number
): boolean {
    return (
        anchor.left >= 0 &&
        anchor.top >= 0 &&
        anchor.left + anchor.width <= viewportWidth &&
        anchor.top + anchor.height <= viewportHeight
    );
}

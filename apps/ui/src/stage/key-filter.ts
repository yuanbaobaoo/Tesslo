// 键盘注入过滤（PM-S13）：判定按键事件目标是否应转发给引擎。
//
// 口径照 master `scratch-gui/src/lib/vm-listener-hoc.jsx#handleKeyDown`：
// 只有 `document`、`document.body` 或 `SVGElement`（含 SVG 内部元素）目标的
// keydown 才注入 VM；其余 HTML 目标一律跳过（不抢输入框，同时让 SVG 渲染的
// 积木工作区按键始终可用）。输入框/字段弹层/普通按钮因此自然被覆盖。
//
// 纯判定零内部依赖：document/SVGElement 经 globalThis 取（node:test 挂极简替身）。

/**
 * 判断按键事件目标是否应转发给引擎（等价 master handleKeyDown 的前置判定）。
 *
 * @param target - 事件的 `event.target`。
 * @returns 应转发为真；null、其他 HTML 元素（含 canvas）与非元素目标为假。
 */
export function shouldForwardKey(target: EventTarget | null): boolean {
    if (target === null) {
        return false;
    }
    const documentRef = globalThis.document;
    if (documentRef !== undefined && (target === documentRef || target === documentRef.body)) {
        return true;
    }
    const svgCtor = globalThis.SVGElement as unknown | undefined;
    return typeof svgCtor === 'function' && target instanceof svgCtor;
}

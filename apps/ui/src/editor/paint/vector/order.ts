// 图层顺序操作：前置/后置/上移/下移（对拍 master helper/order.js:5-67）。
//
// 语义口径（content 子元素 DOM 顺序 = 视觉从后到前，与 paper 层序同构）：
// - bringToFront（前置）：选中组整体移到最顶（官方逐个 bringToFront）；
// - sendToBack（后置）：选中组整体移到最底（官方倒序 sendToBack，组内顺序保持）；
// - bringForward（上移一层）：选中组整体跨过紧邻的未选中项前移一步
//   （官方以最后选中项的 nextSibling 为锚逐个 insertAbove，多选整体跨一步）；
// - sendBackward（下移一层）：对称，以第一个选中项的 previousSibling 为锚。
// canBringForward / canSendBackward 对拍官方 shouldShow*（按钮可用性判断）。
//
// 只依赖 Element 的 children/nextSibling/insertBefore/appendChild 标准接口，
// node:test 用极简 mock Element 覆盖顺序语义（官方源码无 paper 依赖的部分即此逻辑）。

import {ITEM_ID_ATTRIBUTE, type Selection, type VectorDocument} from './document.ts';

/**
 * 按文档顺序取选中项列表（辅助层挂在 root 上、不在 content 子元素里， 天然不参与排序；无 id 的裸元素不视为图元）。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 选中的图元元素（DOM 顺序）。
 */
function selectedItems(doc: VectorDocument, selection: Selection): Element[] {
    return doc.items().filter(item => selection.has(item.getAttribute(ITEM_ID_ATTRIBUTE) ?? ''));
}

/**
 * 前置（bringToFront）：选中组移到最顶层。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 是否发生移动（无选中项为 false）。
 */
export function bringToFront(doc: VectorDocument, selection: Selection): boolean {
    const items = selectedItems(doc, selection);
    for (const item of items) {
        doc.content.appendChild(item);
    }
    return items.length > 0;
}

/**
 * 后置（sendToBack）：选中组移到最底层（组内相对顺序保持）。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 是否发生移动。
 */
export function sendToBack(doc: VectorDocument, selection: Selection): boolean {
    const items = selectedItems(doc, selection);
    for (let index = items.length - 1; index >= 0; index -= 1) {
        const item = items[index];
        if (item !== undefined) {
            doc.content.insertBefore(item, doc.content.firstChild);
        }
    }
    return items.length > 0;
}

/**
 * 能否上移一层：选中组之后存在未选中项（对拍官方 shouldShowBringForward）。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 可上移为真。
 */
export function canBringForward(doc: VectorDocument, selection: Selection): boolean {
    const items = selectedItems(doc, selection);
    const last = items[items.length - 1];
    return last !== undefined && last.nextSibling !== null;
}

/**
 * 上移一层（bringForward）：选中组整体前移一步，组内顺序保持。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 是否发生移动（已在顶层为 false）。
 */
export function bringForward(doc: VectorDocument, selection: Selection): boolean {
    const items = selectedItems(doc, selection);
    const last = items[items.length - 1];
    if (last === undefined || last.nextSibling === null) {
        return false;
    }
    // 与官方「以最后选中项的 nextSibling 为锚、从后往前逐个 insertAbove」等价：
    // 整组插到锚之后、组内顺序不变（after 保持传参顺序）。
    last.nextSibling.after(...items);
    return true;
}

/**
 * 能否下移一层：选中组之前存在未选中项（对拍官方 shouldShowSendBackward）。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 可下移为真。
 */
export function canSendBackward(doc: VectorDocument, selection: Selection): boolean {
    const items = selectedItems(doc, selection);
    const first = items[0];
    return first !== undefined && first.previousSibling !== null;
}

/**
 * 下移一层（sendBackward）：选中组整体后移一步，组内顺序保持。
 *
 * @param doc - 矢量文档。
 * @param selection - 选中集。
 * @returns 是否发生移动（已在底层为 false）。
 */
export function sendBackward(doc: VectorDocument, selection: Selection): boolean {
    const items = selectedItems(doc, selection);
    const first = items[0];
    if (first === undefined || first.previousSibling === null) {
        return false;
    }
    // 与官方「以第一个选中项的 previousSibling 为锚、正序逐个 insertBelow」等价：
    // 整组插到锚之前、组内顺序不变（before 保持传参顺序）。
    first.previousSibling.before(...items);
    return true;
}

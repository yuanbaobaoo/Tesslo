// 空槽的外形判定：声明了 `check: 'Boolean'` 的输入槽画六边形，其余画圆头。
//
// 上游 master `scratch-blocks/src/renderer/constants.ts` 覆写了 `shapeFor()`：
// 输入槽一律按 check 判定外形，不再看父块的输出形状。check 登记表由 wasm
// 提供（`tesslo_blocks_input_checks*`，见 `core/src/engine/blocks/input_check.rs`）。
//
// 显示列表里**没有 opcode**（元素只带积木实例 id 与输入名），所以判定分两步：
// 1. 编辑器层用工程 JSON（工作区）或调色板条目（预览）把「积木 id → opcode」补上；
// 2. 用登记表查 (opcode, input)，命中就是六边形空槽。

import type {BlockElement, BlockInputCheck} from '@/engine';

/**
 * 带空槽外形标记的显示元素。
 */
export interface SlotAwareElement extends BlockElement {
    /**
     * 该元素是声明了 Boolean 检查的空槽（画六边形而不是圆头）。
     */
    readonly booleanSlot: boolean;
}

/**
 * 是否是「空内联输入槽」。
 *
 * 空槽在显示列表里的样子（core `collect_slots()` 的无值分支）： `kind = 'slot'`、`inputKind = 'literal'`、`inputType =
 * 10`（文本类型码）、 `inputBlockId = ''`、`text = ''`。
 *
 * @param element - 显示元素。
 * @returns 是空槽返回 true。
 */
export function isEmptyInlineSlot(element: BlockElement): boolean {
    return (
        element.kind === 'slot' &&
        element.inputKind === 'literal' &&
        element.inputType === 10 &&
        element.inputBlockId === '' &&
        element.text === ''
    );
}

/**
 * 是否是声明了 Boolean 检查的空槽（要画六边形）。
 *
 * @param element - 显示元素。
 * @returns 是六边形空槽返回 true。
 */
export function isBooleanSlotElement(element: SlotAwareElement): boolean {
    return element.booleanSlot;
}

/**
 * 给显示列表标出声明了 Boolean 检查的空槽。
 *
 * @param elements - 显示列表。
 * @param opcodeOf - 积木实例 id → opcode；查不到时按「不是 Boolean 槽」处理。
 * @param checks - 上游 check 登记表（wasm ABI 给出）。
 * @returns 标好空槽外形的显示列表。
 */
export function markBooleanSlots(
    elements: readonly BlockElement[],
    opcodeOf: (blockId: string) => string | undefined,
    checks: readonly BlockInputCheck[]
): readonly SlotAwareElement[] {
    const registry = new Set(checks.map(check => `${check.opcode}\u0000${check.input}`));
    return elements.map(element => {
        if (!isEmptyInlineSlot(element) || element.blockId === '') {
            return {...element, booleanSlot: false};
        }
        const opcode = opcodeOf(element.blockId);
        const booleanSlot = opcode !== undefined && registry.has(`${opcode}\u0000${element.input}`);
        return {...element, booleanSlot};
    });
}

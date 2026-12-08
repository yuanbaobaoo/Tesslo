// 槽位外观：形状、底色、描边与文字色。工作区与调色板共用同一套判定，
// 保证同一个槽在两处长得一样。
//
// 外观类别由 core 按 (opcode, field) 判定（core/src/engine/blocks/field_class.rs），
// 显示列表用 inputKind 传过来：
// - literal：数字/文本字面量输入，白底胶囊（两端半径 = 高/2）+ tertiary 描边 + 深灰字。
// - colour：颜色槽（inputType 9），纯色内接框 + 白描边（上游是影子块
//   `colour_picker`，颜色字段把整块填成纯色并描 `#fff` 白边）。
// - menu：菜单型（上游的菜单影子块），secondary 底胶囊 + tertiary 描边 + 白字 + 白 ▾。
//   影子块在上游按 colourSecondary 填充，描边取**父块**的 colourTertiary
//   （upstream core/renderers/zelos/path_object.ts 的 applyColour()）。
// - dropdown：字段型下拉（上游 field_dropdown / field_variable 落在普通块上），
//   块主色底 + tertiary 描边 + 白字 + 白 ▾；打开时底色换成 tertiary
//   （upstream scratch_field_dropdown 的 showEditor_）。
// - getter：纯文字 getter（上游 field_variable_getter / field_label_serializable），
//   无底色、无描边、无箭头。
// - reporter：槽里接的报告器子块，块主色底。

import type {BlockElement} from '@/engine';

import {
    blockFillStyle,
    blockPrimaryOf,
    blockSeparatorStyle,
    blockStrokeStyle,
    blockTertiaryFillStyle,
    blockTextColorStyle
} from './block-color.ts';
import {parseHex} from './fields/field-model.ts';
import {slotRadius, SLOT_RADIUS} from './block-shape.ts';

/**
 * 是否是颜色槽（core 按 inputType 9 判定的独立类别）。
 *
 * @param element - 积木元素。
 * @returns 颜色槽返回 true。
 */
export function isColorSlot(element: BlockElement): boolean {
    return element.kind === 'slot' && element.inputKind === 'colour';
}

/**
 * 是否是菜单型下拉槽（上游的菜单影子块）。
 *
 * @param element - 积木元素。
 * @returns 菜单型返回 true。
 */
export function isMenuSlot(element: BlockElement): boolean {
    return element.kind === 'slot' && element.inputKind === 'menu';
}

/**
 * 是否是字段型下拉槽（field_dropdown / field_variable 落在普通块上）。
 *
 * @param element - 积木元素。
 * @returns 字段型返回 true。
 */
export function isDropdownSlot(element: BlockElement): boolean {
    return element.kind === 'slot' && element.inputKind === 'dropdown';
}

/**
 * 是否是纯文字 getter 槽（上游 field_variable_getter / field_label_serializable）。
 *
 * @param element - 积木元素。
 * @returns Getter 槽返回 true。
 */
export function isGetterSlot(element: BlockElement): boolean {
    return element.kind === 'slot' && element.inputKind === 'getter';
}

/**
 * 槽位是否要画 ▾ 箭头：菜单型与字段型下拉都画。
 *
 * @param element - 积木元素。
 * @returns 需要箭头返回 true。
 */
export function hasSlotArrow(element: BlockElement): boolean {
    return isMenuSlot(element) || isDropdownSlot(element);
}

/**
 * 颜色槽的填充色：槽值归一化成 `#rrggbb`（命名色 `red` → `#ff0000`）， 解析不出时回退到黑色令牌。
 *
 * @param element - 积木元素。
 * @returns CSS 颜色。
 */
export function slotColourFill(element: BlockElement): string {
    return parseHex(element.text) ?? 'var(--t-ui-black)';
}

/**
 * 槽位底色。
 *
 * 打开态（字段编辑器正开着这个槽）时：菜单影子块与字段型下拉都换成 tertiary —— 上游菜单影子块走 `setStyle(style +
 * '_selected')`，字段型下拉把边框矩形填成 `colourQuaternary ?? colourTertiary`（默认盘里两者同值）。
 *
 * @param element - 积木元素。
 * @param open - 该槽的下拉面板是否正打开。
 * @returns CSS 颜色。
 */
export function slotFillStyle(element: BlockElement, open = false): string {
    if (isMenuSlot(element)) {
        // 菜单影子块是上游的 shadow block：填充 secondary 且描边取父块 tertiary
        // （upstream core/renderers/common/path_object.ts 的 updateShadow_() 与
        // core/renderers/zelos/path_object.ts 的 applyColour()）。
        return open ? blockTertiaryFillStyle(element.fill) : blockSeparatorStyle(element.fill);
    }
    if (isDropdownSlot(element)) {
        // 字段型下拉是块内字段：底色 = 块主色（槽元素带的是 darken 过的分类色）。
        return open
            ? blockTertiaryFillStyle(element.fill)
            : blockFillStyle(blockPrimaryOf(element.fill));
    }
    if (element.inputKind === 'reporter') {
        // 报告器槽是已连接报告器块的拍平表示，底色取块主色（同上游
        // applyColour()：非影子块 fill = colourPrimary）。
        return blockFillStyle(blockPrimaryOf(element.fill));
    }
    return 'var(--t-block-slot-bg)';
}

/**
 * 槽位描边色：数字/文本槽、字段型下拉与报告器槽描 tertiary 环（≈1 内在单位）； 菜单影子块也描边，但取的是**父块**的 tertiary（上游 zelos
 * path_object.ts 的 applyColour()：影子块 stroke = parent.getColourTertiary()）； 颜色槽描**白**环（上游
 * `@blockly/field-colour` 的 field_colour.ts applyColour()： 整块 fill = 颜色、stroke = `#fff`，白环落在纯色外侧）。
 *
 * @param element - 积木元素。
 * @returns CSS 颜色。
 */
export function slotStrokeStyle(element: BlockElement): string {
    if (isColorSlot(element)) {
        return 'var(--t-ui-white)';
    }
    return blockStrokeStyle(element.fill);
}

/**
 * 槽位文字色：字面量槽深灰；下拉槽白字（高对比主题换黑字）；getter 用块文字色。
 *
 * @param element - 积木元素。
 * @returns CSS 颜色。
 */
export function slotTextFill(element: BlockElement): string {
    if (element.inputKind === 'literal') {
        return 'var(--t-block-slot-text)';
    }
    if (hasSlotArrow(element)) {
        return 'var(--t-block-menu-text)';
    }
    return blockTextColorStyle(element.textColor);
}

/**
 * 槽位圆角半径：数字/文本、颜色与菜单型是胶囊（两端半径 = 高/2），字段型下拉 与报告器文字槽是圆角矩形。
 *
 * @param element - 积木元素。
 * @returns 圆角半径。
 */
export function slotRadiusOf(element: BlockElement): number {
    if (element.kind !== 'slot') {
        return SLOT_RADIUS;
    }
    return slotRadius(element.inputKind, element.h);
}

// 空槽外形判定测试：声明了 `check: 'Boolean'` 的空槽画六边形，其余画圆头。
//
// 显示列表里没有 opcode，判定靠「积木实例 id → opcode」+ 上游 check 登记表。

import test from 'node:test';
import assert from 'node:assert/strict';

import type {BlockElement} from '../apps/ui/src/engine/wasm/blocks.ts';

import {isEmptyInlineSlot, markBooleanSlots} from '../apps/ui/src/editor/block-check.ts';

/**
 * 造一个槽位元素。
 *
 * @param overrides - 要覆盖的字段。
 * @returns 显示元素。
 */
function slot(overrides: Partial<BlockElement> = {}): BlockElement {
    return {
        kind: 'slot',
        x: 0,
        y: 0,
        w: 48,
        h: 32,
        fill: 0,
        textColor: 0,
        fontSize: 16,
        text: '',
        scriptId: '',
        blockId: 'block-1',
        input: 'CONDITION',
        inputKind: 'literal',
        inputType: 10,
        inputBlockId: '',
        icon: '',
        shape: '',
        cavities: [],
        ...overrides
    };
}

/**
 * 造一个文字元素。
 *
 * @param text - 文本。
 * @returns 显示元素。
 */
function text(text: string): BlockElement {
    return {...slot(), kind: 'text', text, input: ''};
}

test('空槽识别：无值、无子块、文本类型码', () => {
    assert.equal(isEmptyInlineSlot(slot()), true);
    // 接了子块：不是空槽。
    assert.equal(isEmptyInlineSlot(slot({inputBlockId: 'child-1'})), false);
    // 有字面量内容：不是空槽。
    assert.equal(isEmptyInlineSlot(slot({text: '50'})), false);
    // 菜单型 / 报告器型：不是空槽。
    assert.equal(isEmptyInlineSlot(slot({inputKind: 'menu'})), false);
    assert.equal(isEmptyInlineSlot(slot({inputKind: 'reporter'})), false);
    // 不是槽位元素：不是空槽。
    assert.equal(isEmptyInlineSlot(text('移动')), false);
});

test('空槽外形：登记表命中的空槽标成六边形', () => {
    const elements = markBooleanSlots(
        [slot({blockId: 'if-1', input: 'CONDITION'})],
        () => 'control_if',
        [{opcode: 'control_if', input: 'CONDITION'}]
    );

    assert.equal(elements[0].booleanSlot, true);
});

test('空槽外形：登记表没命中的空槽保持圆头', () => {
    const elements = markBooleanSlots(
        [slot({blockId: 'gt-1', input: 'OPERAND1'})],
        () => 'operator_gt',
        [{opcode: 'control_if', input: 'CONDITION'}]
    );

    assert.equal(elements[0].booleanSlot, false);
});

test('空槽外形：查不到 opcode 时按圆头处理', () => {
    const elements = markBooleanSlots(
        [slot({blockId: 'ghost-1', input: 'CONDITION'})],
        () => undefined,
        [{opcode: 'control_if', input: 'CONDITION'}]
    );

    assert.equal(elements[0].booleanSlot, false);
});

test('空槽外形：接了子块的槽不标六边形', () => {
    const elements = markBooleanSlots(
        [slot({blockId: 'if-1', input: 'CONDITION', inputBlockId: 'child-1'})],
        () => 'control_if',
        [{opcode: 'control_if', input: 'CONDITION'}]
    );

    assert.equal(elements[0].booleanSlot, false);
});

test('空槽外形：同一积木的不同输入名分别判定', () => {
    const elements = markBooleanSlots(
        [slot({blockId: 'and-1', input: 'OPERAND1'}), slot({blockId: 'and-1', input: 'OPERAND2'})],
        () => 'operator_and',
        [{opcode: 'operator_and', input: 'OPERAND1'}]
    );

    assert.equal(elements[0].booleanSlot, true);
    assert.equal(elements[1].booleanSlot, false);
});

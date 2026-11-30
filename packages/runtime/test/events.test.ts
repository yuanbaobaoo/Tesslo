// Blockly 编辑事件：create / change / move / delete 对积木表的增量改动。
import test from 'node:test';
import assert from 'node:assert/strict';

import {applyBlocklyEvent, blockXmlOf, type BlocklyEvent} from '../src/bridge/events.ts';
import {blocksToXml, type BlockMap} from '../src/bridge/blocks-xml.ts';

// 帽子 → 重复执行 → 赋值 → 移动。
const base = (): BlockMap => ({
    hat: {
        opcode: 'event_whenflagclicked', next: 'repeat', parent: null,
        inputs: {}, fields: {}, topLevel: true, x: 0, y: 0
    },
    repeat: {
        opcode: 'control_repeat', next: null, parent: 'hat',
        inputs: {TIMES: [1, [4, '3']], SUBSTACK: [2, 'set']}, fields: {}
    },
    set: {
        opcode: 'data_setvariableto', next: 'move', parent: 'repeat',
        inputs: {VALUE: [1, [10, '0']]}, fields: {VARIABLE: ['计数', 'v1']}
    },
    move: {
        opcode: 'motion_movesteps', next: null, parent: 'set',
        inputs: {STEPS: [1, [4, '10']]}, fields: {}
    }
});

test('create：新积木连同 next 链一起并入', () => {
    const blocks = base();
    applyBlocklyEvent(blocks, {
        type: 'create',
        xml: '<block id="say" type="looks_say" x="10" y="20">'
            + '<value name="MESSAGE"><shadow type="text"><field name="TEXT">你好</field></shadow></value>'
            + '<next><block id="after" type="motion_turnright">'
            + '<value name="DEGREES"><shadow type="math_number"><field name="NUM">15</field></shadow></value>'
            + '</block></next></block>'
    });
    assert.equal(blocks['say']?.opcode, 'looks_say');
    assert.equal(blocks['say']?.topLevel, true);
    assert.equal(blocks['say']?.next, 'after');
    assert.equal(blocks['after']?.parent, 'say');
    assert.deepEqual(blocks['say']?.inputs?.['MESSAGE'], [1, [10, '你好']]);
});

test('change：字段值就地更新，id 保留', () => {
    const blocks = base();
    applyBlocklyEvent(blocks, {
        type: 'change', blockId: 'set', element: 'field', name: 'VARIABLE', newValue: '总数'
    });
    assert.deepEqual(blocks['set']?.fields?.['VARIABLE'], ['总数', 'v1']);
});

test('change：输入里的原始值随编辑更新', () => {
    const blocks = base();
    applyBlocklyEvent(blocks, {
        type: 'change', blockId: 'move', element: 'input', name: 'STEPS', newValue: '42'
    });
    assert.deepEqual(blocks['move']?.inputs?.['STEPS'], [1, [4, '42']]);
});

test('move：拖到顶层会成为新脚本，旧父积木的 next 被清空', () => {
    const blocks = base();
    applyBlocklyEvent(blocks, {
        type: 'move', blockId: 'move', oldParentId: 'set',
        newParentId: null, newCoordinate: {x: 100, y: 200}
    });
    assert.equal(blocks['set']?.next, null);
    assert.equal(blocks['move']?.parent, null);
    assert.equal(blocks['move']?.topLevel, true);
    assert.equal(blocks['move']?.x, 100);
});

test('move：挂到另一个积木的 next 上会重建双向引用', () => {
    const blocks = base();
    applyBlocklyEvent(blocks, {
        type: 'move', blockId: 'move', oldParentId: 'set',
        newParentId: 'hat', newInputName: null
    });
    assert.equal(blocks['set']?.next, null);
    assert.equal(blocks['hat']?.next, 'move');
    assert.equal(blocks['move']?.parent, 'hat');
    assert.equal(blocks['move']?.topLevel, false);
});

test('delete：连同子树删除，并清掉父积木上的输入引用', () => {
    const blocks = base();
    applyBlocklyEvent(blocks, {type: 'delete', blockId: 'set'});
    assert.equal(blocks['set'], undefined);
    assert.equal(blocks['move'], undefined, 'set 的 next 子树应当一起删除');
    assert.equal(blocks['repeat']?.inputs?.['SUBSTACK'], undefined);
    assert.equal(blocks['hat']?.next, 'repeat');
});

test('create + move + delete 之后仍可导出合法 XML', () => {
    const blocks = base();
    const events: BlocklyEvent[] = [
        {type: 'move', blockId: 'move', newParentId: 'hat', newInputName: null, oldParentId: 'set'},
        {type: 'delete', blockId: 'repeat'}
    ];
    for (const event of events) applyBlocklyEvent(blocks, event);
    const xml = blocksToXml(blocks);
    assert.ok(xml.includes('id="hat"'));
    assert.ok(xml.includes('id="move"'));
    assert.ok(!xml.includes('id="repeat"'));
    assert.ok(blockXmlOf(blocks, 'hat').startsWith('<block'));
});

// Blockly 桥：sb3 积木 JSON ↔ 工程 XML 的往返与结构。
//
// 只用我们自己的实现（无 DOM）验证格式；与官方 `blocks.toXML()` 的对齐
// 放在 `tests/blockly-bridge.test.ts`。
import test from 'node:test';
import assert from 'node:assert/strict';

import {blocksToXml, xmlToBlocks, type BlockMap} from '../src/index.ts';
import {parseXml, serializeXml} from '../src/bridge/xml.ts';

// 一个覆盖主要形态的脚本：帽子 + 循环 + 变量赋值 + 报告器 + 动作。
const SAMPLE: BlockMap = {
    hat: {
        opcode: 'event_whenflagclicked',
        next: 'repeat',
        parent: null,
        inputs: {},
        fields: {},
        shadow: false,
        topLevel: true,
        x: 0,
        y: 0
    },
    repeat: {
        opcode: 'control_repeat',
        next: null,
        parent: 'hat',
        inputs: {
            TIMES: [1, [4, '3']],
            SUBSTACK: [2, 'set']
        },
        fields: {}
    },
    set: {
        opcode: 'data_setvariableto',
        next: 'move',
        parent: 'repeat',
        inputs: {VALUE: [3, 'add', [10, '']]},
        fields: {VARIABLE: ['计数', 'v1']}
    },
    add: {
        opcode: 'operator_add',
        next: null,
        parent: 'set',
        inputs: {NUM1: [1, [4, '1']], NUM2: [1, [4, '2']]},
        fields: {}
    },
    move: {
        opcode: 'motion_movesteps',
        next: null,
        parent: 'set',
        inputs: {STEPS: [1, [4, '10']]},
        fields: {}
    }
};

// 把"缺省字段"补齐成同一形态再比，避免把省略写法当成语义差异。
const canonical = (blocks: BlockMap): BlockMap => {
    const result: BlockMap = {};
    for (const [id, block] of Object.entries(blocks)) {
        const entry: Record<string, unknown> = {
            opcode: block.opcode,
            next: block.next ?? null,
            parent: block.parent ?? null,
            inputs: block.inputs ?? {},
            fields: block.fields ?? {}
        };
        if (block.shadow === true) entry['shadow'] = true;
        if (block.topLevel === true) {
            entry['topLevel'] = true;
            entry['x'] = block.x ?? 0;
            entry['y'] = block.y ?? 0;
        }
        if (block.mutation !== undefined) entry['mutation'] = block.mutation;
        result[id] = entry as never;
    }
    return result;
};

test('往返：sb3 积木 → XML → sb3 积木逐字段一致', () => {
    const xml = `<xml>${blocksToXml(SAMPLE)}</xml>`;
    const parsed = xmlToBlocks(xml);
    assert.deepEqual(canonical(parsed), canonical(SAMPLE));
});

test('结构：C 形分支用 statement，普通输入用 value 且带影子', () => {
    const xml = blocksToXml(SAMPLE);
    assert.match(xml, /<statement name="SUBSTACK">/);
    assert.match(xml, /<value name="TIMES"><shadow type="math_number"><field name="NUM">3<\/field><\/shadow><\/value>/);
    assert.match(xml, /<field name="VARIABLE" id="v1" variabletype="">计数<\/field>/);
});

test('结构：被积木覆盖的输入带主块与尾部影子', () => {
    const xml = blocksToXml(SAMPLE);
    assert.match(
        xml,
        /<value name="VALUE"><block id="add" type="operator_add">.*<\/block><shadow type="text"><field name="TEXT"\s*(?:\/>|><\/field>)<\/shadow><\/value>/
    );
});

test('XML 解析：属性、实体与自闭合', () => {
    const node = parseXml('<xml a="1&amp;2"><field name="X">a&lt;b</field><empty/></xml>');
    assert.equal(node.attrs['a'], '1&2');
    assert.equal(node.children[0]?.text, 'a<b');
    assert.equal(node.children[1]?.name, 'empty');
    assert.equal(serializeXml(node), '<xml a="1&amp;2"><field name="X">a&lt;b</field><empty/></xml>');
});

test('解析：未知影子块降级成普通积木而不是丢掉', () => {
    const xml = '<xml><block id="b1" type="looks_costume" x="0" y="0">'
        + '<value name="COSTUME"><shadow id="s1" type="looks_costume_menu">'
        + '<field name="COSTUME">costume1</field></shadow></value></block></xml>';
    const parsed = xmlToBlocks(xml);
    assert.equal(parsed['b1']?.opcode, 'looks_costume');
    assert.deepEqual(parsed['b1']?.inputs?.['COSTUME'], [2, 's1']);
    assert.equal(parsed['s1']?.shadow, true);
    assert.equal(parsed['s1']?.fields?.['COSTUME']?.[0], 'costume1');
});

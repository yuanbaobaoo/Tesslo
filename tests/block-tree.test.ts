// 积木树纯函数单测：拆开（堆叠中段 / C 形嘴）、插入（追加 / 中间插入 /
// 非空嘴 / 接到之前）、删除一段，以及各类边界（自环、成环、帽子块、放回原处）。
//
// block-tree.ts 是纯模块（不碰 DOM/工程提交），node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    deleteSegment,
    insertSegment,
    isHatBlock,
    isSameConnection,
    nextOf,
    restoreSlotShadows,
    shiftedBlockIds,
    splitStackHead,
    stackTail,
    type BlockTable
} from '../apps/ui/src/editor/block-tree.ts';

/**
 * 造一个堆叠块。
 *
 * @param next - 下家 ID。
 * @param parent - 父积木 ID。
 * @param opcode - Opcode。
 * @returns 积木 JSON。
 */
function stack(
    next: string | null,
    parent: string | null,
    opcode = 'motion_movesteps'
): Record<string, unknown> {
    return {opcode, next, parent, inputs: {}, fields: {}, shadow: false};
}

/**
 * 造一个带语句输入的 C 形块。
 *
 * @param input - 语句输入名。
 * @param child - 嘴里的头块 ID。
 * @param parent - 父积木 ID。
 * @returns 积木 JSON。
 */
function cBlock(
    input: string,
    child: string | null,
    parent: string | null,
    opcode = 'control_repeat'
): Record<string, unknown> {
    const inputs: Record<string, unknown> = {};
    if (child !== null) {
        inputs[input] = [2, child];
    }
    return {
        opcode,
        next: null,
        parent,
        inputs,
        fields: {},
        shadow: false,
        topLevel: parent === null
    };
}

/**
 * 造一张积木表。
 *
 * @param blocks - 积木集合。
 * @returns 积木表。
 */
function table(blocks: Record<string, Record<string, unknown>>): BlockTable {
    return blocks;
}

test('拆开：堆叠中段脱钩，上方保留成独立脚本，被拖段带走自己的下家链', () => {
    // a → b → c；拖 b：a 留在原地，b 与 c 一起走。
    const blocks = table({
        a: stack('b', null),
        b: stack('c', 'a'),
        c: stack(null, 'b')
    });
    assert.equal(splitStackHead(blocks, 'b'), true);
    assert.equal(blocks['a']?.['next'], null, '上方的部分到此为止');
    assert.equal(blocks['b']?.['next'], 'c', '被拖段保留自己的下家链');
    assert.equal(blocks['b']?.['topLevel'], true);
    assert.equal(blocks['b']?.['parent'], null);
});

test('拆开：整段脚本的头块脱钩不改变结构', () => {
    const blocks = table({
        a: stack('b', null),
        b: stack(null, 'a')
    });
    assert.equal(splitStackHead(blocks, 'a'), true);
    assert.equal(blocks['a']?.['next'], 'b');
    assert.equal(blocks['a']?.['parent'], null);
});

test('拆开：C 形嘴里的块脱钩，嘴腾空，被拖段带走嘴里的下家链', () => {
    // loop 的嘴里是 b → c；拖 b：嘴空掉，b 与 c 一起走。
    const blocks = table({
        loop: cBlock('SUBSTACK', 'b', null),
        b: stack('c', 'loop'),
        c: stack(null, 'b')
    });
    assert.equal(splitStackHead(blocks, 'b'), true);
    assert.deepEqual(blocks['loop']?.['inputs'], {}, '嘴被腾空');
    assert.equal(blocks['b']?.['next'], 'c');
    assert.equal(blocks['b']?.['parent'], null);
});

test('拆开：C 形嘴里的中段脱钩，嘴里的上方保留', () => {
    // 嘴里 b → c → d；拖 c：嘴里剩 b，被拖段是 c → d。
    const blocks = table({
        loop: cBlock('SUBSTACK', 'b', null),
        b: stack('c', 'loop'),
        c: stack('d', 'b'),
        d: stack(null, 'c')
    });
    assert.equal(splitStackHead(blocks, 'c'), true);
    assert.deepEqual(blocks['loop']?.['inputs'], {SUBSTACK: [2, 'b']}, '嘴里保留 b');
    assert.equal(blocks['b']?.['next'], null);
    assert.equal(blocks['c']?.['next'], 'd');
});

test('插入：接到目标后面（目标没有下家）', () => {
    const blocks = table({
        a: stack(null, null),
        b: stack(null, null)
    });
    assert.equal(insertSegment(blocks, 'b', {blockId: 'a', role: 'next', input: ''}), true);
    assert.equal(blocks['a']?.['next'], 'b');
    assert.equal(blocks['b']?.['parent'], 'a');
    assert.equal(blocks['b']?.['topLevel'], false);
    assert.equal('x' in (blocks['b'] ?? {}), false, '不再是顶层：没有坐标');
});

test('插入：中间插入（目标已有下家），被拖段末尾接到原有下家', () => {
    const blocks = table({
        a: stack('c', null),
        c: stack(null, 'a'),
        b: stack(null, null)
    });
    assert.equal(insertSegment(blocks, 'b', {blockId: 'a', role: 'next', input: ''}), true);
    assert.equal(blocks['a']?.['next'], 'b');
    assert.equal(blocks['b']?.['next'], 'c', '原有下家接到被拖段末尾');
    assert.equal(blocks['c']?.['parent'], 'b');
});

test('插入：被拖段自己带下家链时，中间插入仍不丢块', () => {
    // 被拖段 b → b2；插到 a 与 c 之间：a → b → b2 → c。
    const blocks = table({
        a: stack('c', null),
        c: stack(null, 'a'),
        b: stack('b2', null),
        b2: stack(null, 'b')
    });
    assert.equal(insertSegment(blocks, 'b', {blockId: 'a', role: 'next', input: ''}), true);
    assert.equal(blocks['a']?.['next'], 'b');
    assert.equal(blocks['b']?.['next'], 'b2');
    assert.equal(blocks['b2']?.['next'], 'c');
    assert.equal(blocks['c']?.['parent'], 'b2');
});

test('插入：放进空的 C 形嘴', () => {
    const blocks = table({
        loop: cBlock('SUBSTACK', null, null),
        b: stack(null, null)
    });
    assert.equal(
        insertSegment(blocks, 'b', {blockId: 'loop', role: 'substack', input: 'SUBSTACK'}),
        true
    );
    assert.deepEqual(blocks['loop']?.['inputs'], {SUBSTACK: [2, 'b']});
    assert.equal(blocks['b']?.['parent'], 'loop');
});

test('插入：非空嘴插到最上面，原有子栈接到被拖段末尾', () => {
    const blocks = table({
        loop: cBlock('SUBSTACK', 'x', null),
        x: stack('y', 'loop'),
        y: stack(null, 'x'),
        b: stack(null, null)
    });
    assert.equal(
        insertSegment(blocks, 'b', {blockId: 'loop', role: 'substack', input: 'SUBSTACK'}),
        true
    );
    assert.deepEqual(blocks['loop']?.['inputs'], {SUBSTACK: [2, 'b']});
    assert.equal(blocks['b']?.['next'], 'x', '原有子栈接到被拖段末尾');
    assert.equal(blocks['x']?.['parent'], 'b');
    assert.equal(blocks['x']?.['next'], 'y', '原有子栈内部顺序不变');
});

test('插入：第二个嘴（SUBSTACK2）单独存放', () => {
    const blocks = table({
        branch: cBlock('SUBSTACK', 'x', null),
        x: stack(null, 'branch'),
        b: stack(null, null)
    });
    const inputs = blocks['branch']?.['inputs'] as Record<string, unknown>;
    inputs['SUBSTACK2'] = [2, 'x2'];
    blocks['x2'] = stack(null, 'branch');
    assert.equal(
        insertSegment(blocks, 'b', {blockId: 'branch', role: 'substack', input: 'SUBSTACK2'}),
        true
    );
    const after = blocks['branch']?.['inputs'] as Record<string, unknown>;
    assert.deepEqual(after['SUBSTACK'], [2, 'x'], '第一个嘴不受影响');
    assert.deepEqual(after['SUBSTACK2'], [2, 'b'], '第二个嘴换成被拖段');
});

test('插入：接到顶层脚本头块之前（被拖段顶替成为新的顶层头）', () => {
    const blocks = table({
        head: stack('body', null),
        body: stack(null, 'head'),
        b: stack(null, null)
    });
    const head = blocks['head'];
    if (head === undefined) {
        throw new Error('缺少测试积木 head');
    }
    head['x'] = 40;
    head['y'] = 80;
    assert.equal(insertSegment(blocks, 'b', {blockId: 'head', role: 'before', input: ''}), true);
    assert.equal(blocks['b']?.['topLevel'], true);
    assert.equal(blocks['b']?.['parent'], null);
    assert.equal(blocks['b']?.['x'], 40, '位置继承被顶替的脚本头');
    assert.equal(blocks['b']?.['y'], 80);
    assert.equal(blocks['b']?.['next'], 'head');
    assert.equal(blocks['head']?.['parent'], 'b');
    assert.equal(blocks['head']?.['topLevel'], undefined, '不再是顶层脚本头');
});

test('边界：拖回原处（目标的当前下家就是被拖块本身）不产生自环或重复', () => {
    // a → b → c；把 b 拖回 a 的下面：先拆开（a.next 置空）再插回，结果与原来一致。
    const blocks = table({
        a: stack('b', null),
        b: stack('c', 'a'),
        c: stack(null, 'b')
    });
    assert.equal(splitStackHead(blocks, 'b'), true);
    assert.equal(insertSegment(blocks, 'b', {blockId: 'a', role: 'next', input: ''}), true);
    assert.equal(blocks['a']?.['next'], 'b');
    assert.equal(blocks['b']?.['next'], 'c');
    assert.equal(blocks['c']?.['parent'], 'b');
    assert.equal(Object.keys(blocks).length, 3, '没有多出或丢掉积木');
});

test('边界：帽子块不能被插到别的积木下面，帽子块上面也不能接东西', () => {
    const blocks = table({
        hat: stack(null, null, 'event_whenflagclicked'),
        a: stack(null, null),
        b: stack(null, null)
    });
    assert.equal(isHatBlock(blocks['hat']), true);
    assert.equal(isHatBlock(blocks['a']), false);
    assert.equal(insertSegment(blocks, 'hat', {blockId: 'a', role: 'next', input: ''}), false);
    assert.equal(insertSegment(blocks, 'b', {blockId: 'hat', role: 'before', input: ''}), false);
    assert.equal(blocks['a']?.['next'], null, '失败的插入不改结构');
});

test('边界：自己接自己与成环都拒绝', () => {
    const blocks = table({
        a: stack('b', null),
        b: stack(null, 'a')
    });
    assert.equal(insertSegment(blocks, 'a', {blockId: 'a', role: 'next', input: ''}), false);
    // b 是 a 的下家，把 a 接到 b 后面会成环。
    assert.equal(insertSegment(blocks, 'a', {blockId: 'b', role: 'next', input: ''}), false);
});

test('删除一段：只删被拖的那一段，上方保留', () => {
    const blocks = table({
        a: stack('b', null),
        b: stack('c', 'a'),
        c: stack(null, 'b')
    });
    const removed = deleteSegment(blocks, 'b');
    assert.deepEqual(removed, new Set(['b', 'c']));
    assert.deepEqual(Object.keys(blocks), ['a']);
    assert.equal(blocks['a']?.['next'], null, '上方那段保留且自成一段');
});

test('删除一段：嘴里的块删掉后嘴腾空', () => {
    const blocks = table({
        loop: cBlock('SUBSTACK', 'b', null),
        b: stack('c', 'loop'),
        c: stack(null, 'b')
    });
    const removed = deleteSegment(blocks, 'b');
    assert.deepEqual(removed, new Set(['b', 'c']));
    assert.deepEqual(blocks['loop']?.['inputs'], {});
});

test('插入：帽子块只允许接到顶层非帽子脚本头的上面', () => {
    const blocks = table({
        hat: stack(null, null, 'event_whenflagclicked'),
        plain: stack(null, null),
        body: stack(null, 'plain')
    });
    // 帽子接 next / substack 一律拒绝。
    assert.equal(insertSegment(blocks, 'hat', {blockId: 'plain', role: 'next', input: ''}), false);
    assert.equal(
        insertSegment(blocks, 'hat', {blockId: 'plain', role: 'substack', input: 'SUBSTACK'}),
        false
    );
    // 帽子接到顶层非帽子脚本头的上面：成立（Scratch 的「帽子带一串」）。
    assert.equal(insertSegment(blocks, 'hat', {blockId: 'plain', role: 'before', input: ''}), true);
    assert.equal(blocks['hat']?.['next'], 'plain');
    assert.equal(blocks['plain']?.['parent'], 'hat');
    assert.equal(blocks['hat']?.['topLevel'], true);
    assert.equal(blocks['plain']?.['topLevel'], undefined);
});

test('插入：帽子块的目标是帽子或非顶层时拒绝', () => {
    const blocks = table({
        hat: stack(null, null, 'event_whenflagclicked'),
        other: stack(null, null, 'event_whenkeypressed'),
        plain: stack(null, null),
        body: stack(null, 'plain')
    });
    // 目标是帽子：帽子上面不能接东西。
    assert.equal(
        insertSegment(blocks, 'hat', {blockId: 'other', role: 'before', input: ''}),
        false
    );
    // 目标不是顶层脚本头（还在堆叠里）：拒绝。
    assert.equal(insertSegment(blocks, 'hat', {blockId: 'body', role: 'before', input: ''}), false);
});

test('空操作判定：接回原处不算改动（撤销栈不留空步骤）', () => {
    const blocks = table({
        a: stack('b', null),
        b: stack('c', 'a'),
        c: stack(null, 'b'),
        loop: cBlock('SUBSTACK', 'm', null),
        m: stack(null, 'loop')
    });
    // next：头块当前就是目标的下家。
    assert.equal(isSameConnection(blocks, 'b', {blockId: 'a', role: 'next', input: ''}), true);
    assert.equal(isSameConnection(blocks, 'c', {blockId: 'a', role: 'next', input: ''}), false);
    // substack：目标嘴当前的头块就是被拖头块。
    assert.equal(
        isSameConnection(blocks, 'm', {blockId: 'loop', role: 'substack', input: 'SUBSTACK'}),
        true
    );
    assert.equal(
        isSameConnection(blocks, 'b', {blockId: 'loop', role: 'substack', input: 'SUBSTACK'}),
        false
    );
    // before：头块已经是顶层脚本头，且下一个就是目标。
    const blocks2 = table({
        head: stack('target', null),
        target: stack(null, 'head')
    });
    assert.equal(
        isSameConnection(blocks2, 'head', {blockId: 'target', role: 'before', input: ''}),
        true
    );
    // before：a 已经就排在 b 上面（a 的下一个就是 b）。
    assert.equal(isSameConnection(blocks, 'a', {blockId: 'b', role: 'before', input: ''}), true);
    // b 不是顶层脚本头，接不到 a 前面算改动。
    assert.equal(isSameConnection(blocks, 'b', {blockId: 'a', role: 'before', input: ''}), false);
});

test('让位集合：目标已有下家时下家那段让位，顶部插入时目标整段让位，嘴内不让位', () => {
    const blocks = table({
        a: stack('b', null),
        b: stack('c', 'a'),
        c: stack(null, 'b'),
        loop: cBlock('SUBSTACK', 'm', null),
        m: stack(null, 'loop')
    });
    const shifted = shiftedBlockIds(blocks, {blockId: 'a', role: 'next'});
    assert.deepEqual([...shifted].sort(), ['b', 'c']);
    const top = shiftedBlockIds(blocks, {blockId: 'a', role: 'before'});
    assert.deepEqual([...top].sort(), ['a', 'b', 'c']);
    const mouth = shiftedBlockIds(blocks, {blockId: 'loop', role: 'substack'});
    assert.deepEqual([...mouth], []);
});

test('槽位影子回退：删掉槽位子块前先把宿主输入还原成影子', () => {
    const blocks = table({
        owner: stack(null, null)
    });
    const inputs = blocks['owner']?.['inputs'] as Record<string, unknown>;
    inputs['NUM'] = [3, 'child', [4, '0']];
    inputs['TEXT'] = [3, 'child2', [10, '']];
    assert.equal(restoreSlotShadows(blocks, 'child'), 1);
    assert.deepEqual(blocks['owner']?.['inputs'], {NUM: [4, '0'], TEXT: [3, 'child2', [10, '']]});
    assert.equal(restoreSlotShadows(blocks, 'child2'), 1);
    assert.deepEqual(blocks['owner']?.['inputs'], {NUM: [4, '0'], TEXT: [10, '']});
});

test('槽位影子回退：标记 1 的无影子输入（布尔条件）直接删掉输入', () => {
    const blocks = table({
        owner: stack(null, null)
    });
    const inputs = blocks['owner']?.['inputs'] as Record<string, unknown>;
    // 布尔条件这类输入是 [1, 积木 ID]：没有影子可回退，输入本身要删掉。
    inputs['CONDITION'] = [1, 'child'];
    // 普通影子输入是 [1, [类型, 值]]：值是数组，不能当成积木 ID 删掉。
    inputs['TEXT'] = [1, [10, 'hi']];
    assert.equal(restoreSlotShadows(blocks, 'child'), 1);
    assert.deepEqual(blocks['owner']?.['inputs'], {TEXT: [1, [10, 'hi']]});
});

test('工具函数：下家与链尾', () => {
    const blocks = table({
        a: stack('b', null),
        b: stack('c', 'a'),
        c: stack(null, 'b')
    });
    assert.equal(nextOf(blocks, 'a'), 'b');
    assert.equal(nextOf(blocks, 'c'), null);
    assert.equal(stackTail(blocks, 'a'), 'c');
    assert.equal(stackTail(blocks, 'c'), 'c');
});

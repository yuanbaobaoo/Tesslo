// 代码视图覆盖率测试：遍历运行时 165 个唯一 opcode（N3-C0 §1.1 口径），
// 按方言表构造最小积木发射，断言 ≥ 90% 无 TODO，并打印未覆盖清单。

import test from 'node:test';
import assert from 'node:assert/strict';

import {dialectOf, RUNTIME_OPCODES} from '../apps/ui/src/codeview/dialect.ts';
import {emitTargetFile, type EmitTargetInput} from '../apps/ui/src/codeview/emit-ts.ts';
import {
    blockInput,
    bodyOf,
    minimalBlocksFor,
    numberInput,
    textInput
} from './support/codeview-blocks.ts';

/**
 * TODO 标记前缀（与 emit-ts.ts 的 TODO_PREFIX 一致）。
 */
const TODO_PREFIX = 'TODO 未支持的积木：';

/**
 * 发射最小积木表。
 *
 * 只取正文：覆盖率与调用行断言都不该依赖固定头（头已拆成独立的运行时模块）。
 *
 * @param opcode - Opcode。
 * @returns 生成正文。
 */
function emitFor(opcode: string): string {
    const input: EmitTargetInput = {
        name: 'Sprite',
        blocks: minimalBlocksFor(opcode) as Record<string, unknown>,
        variables: {vid: ['n', 0]},
        lists: {lid: ['清单', []]},
        stage: {variables: {gid: ['n', 0]}, lists: {glid: ['清单', []]}}
    };
    return bodyOf(emitTargetFile(input).text);
}

test('方言表覆盖全部 165 个运行时 opcode', () => {
    const missing: string[] = [];
    for (const opcode of RUNTIME_OPCODES) {
        if (dialectOf(opcode) === undefined) {
            missing.push(opcode);
        }
    }
    assert.deepEqual(missing, [], `方言表缺条目：${missing.join(', ')}`);
    assert.equal(RUNTIME_OPCODES.length, 165);
    // 无重复。
    assert.equal(new Set(RUNTIME_OPCODES).size, 165);
});

test('覆盖率：165 个 opcode 的最小积木 ≥ 90% 无 TODO', () => {
    const uncovered: string[] = [];
    for (const opcode of RUNTIME_OPCODES) {
        const text = emitFor(opcode);
        if (text.includes(`${TODO_PREFIX}${opcode}`)) {
            uncovered.push(opcode);
        }
    }
    const covered = RUNTIME_OPCODES.length - uncovered.length;
    const ratio = covered / RUNTIME_OPCODES.length;
    // 打印清单（覆盖率报告用）。
    console.log(
        `[codeview] 覆盖率 ${covered}/${RUNTIME_OPCODES.length} = ${(ratio * 100).toFixed(1)}%` +
            (uncovered.length > 0 ? `；未覆盖：${uncovered.join(', ')}` : '；未覆盖：无')
    );
    assert.ok(
        ratio >= 0.9,
        `覆盖率 ${(ratio * 100).toFixed(1)}% 低于 90%：${uncovered.join(', ')}`
    );
});

test('procedures_call 的调用行带过程函数名', () => {
    const text = emitFor('procedures_call');
    assert.match(text, /await proc_\w+_\w+\(rt, 1\);/);
    // 定义与调用都在正文里（头部已拆走）。
    assert.match(
        text,
        /async function proc_\w+_\w+\(rt: TessloRuntime(?:, \w+: Value)?\): Promise<void> \{/
    );
});

test('输入槽覆盖：文本输入构造可被方言表读取', () => {
    // 防御：textInput / blockInput 形状与 sb3 一致。
    assert.deepEqual(textInput(''), [1, [10, '']]);
    assert.deepEqual(blockInput('x'), [2, 'x']);
    assert.deepEqual(numberInput('1'), [1, [4, '1']]);
});

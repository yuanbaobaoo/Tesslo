// 代码视图覆盖率测试：遍历运行时 165 个唯一 opcode（N3-C0 §1.1 口径），
// 按方言表构造最小积木发射，断言 ≥ 90% 无 TODO，并打印未覆盖清单。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    dialectOf,
    isHatEntry,
    isSpecialEntry,
    RUNTIME_OPCODES
} from '../apps/ui/src/codeview/dialect.ts';
import {emitTargetFile, type EmitTargetInput} from '../apps/ui/src/codeview/emit-ts.ts';
import type {Sb3Blocks} from '../apps/ui/src/codeview/script-graph.ts';
import {
    blockInput,
    flagReporterScript,
    flagScript,
    hatProject,
    numberInput,
    procedureProject,
    specialBlock,
    textInput
} from './support/codeview-blocks.ts';

/**
 * TODO 标记前缀（与 emit-ts.ts 的 TODO_PREFIX 一致）。
 */
const TODO_PREFIX = 'TODO 未支持的积木：';

/**
 * 按方言表构造一个 opcode 的最小积木表；返回 null 表示该 opcode 需要 专用构造（过程 / 参数报告器）。
 *
 * @param opcode - Opcode。
 * @returns 积木表。
 */
function minimalBlocksFor(opcode: string): Sb3Blocks | null {
    const entry = dialectOf(opcode);
    if (entry === undefined) {
        // 表外 opcode 本来就该打 TODO（用于守住「未支持不静默」的行为）。
        return flagScript(opcode);
    }
    if (isHatEntry(entry)) {
        return hatProject(opcode);
    }
    if (isSpecialEntry(entry)) {
        switch (entry.form) {
            case 'procedureDefinition':
            case 'procedureCall':
                return procedureProject({proccode: '我的积木 %s'});
            case 'argumentReporter': {
                // 参数报告器放在过程体内。
                const blocks = procedureProject({proccode: '我的积木 %s', bodyFirst: 'arg'});
                blocks['arg'] = specialBlockAsObject(opcode, 'def', {
                    fields: {VALUE: ['参数', null]}
                });
                return blocks;
            }
            case 'stop':
                return {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'stmt',
                        parent: null,
                        inputs: {},
                        fields: {},
                        shadow: false,
                        topLevel: true
                    },
                    stmt: specialBlock('control_stop', {fields: {STOP_OPTION: ['all', null]}})
                };
            default:
                return {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'stmt',
                        parent: null,
                        inputs: {},
                        fields: {},
                        shadow: false,
                        topLevel: true
                    },
                    stmt: specialBlock(opcode)
                };
        }
    }
    // 调用类：报告器形态挂 VALUE 上，语句形态挂链上。
    const reporterOpcodes = new Set([
        'motion_xposition',
        'motion_yposition',
        'motion_direction',
        'looks_costumenumbername',
        'looks_backdropnumbername',
        'looks_size',
        'sound_volume',
        'control_get_counter',
        'sensing_touchingobject',
        'sensing_touchingcolor',
        'sensing_coloristouchingcolor',
        'sensing_distanceto',
        'sensing_answer',
        'sensing_keypressed',
        'sensing_mousedown',
        'sensing_mousex',
        'sensing_mousey',
        'sensing_loudness',
        'sensing_loud',
        'sensing_timer',
        'sensing_of',
        'sensing_current',
        'sensing_dayssince2000',
        'sensing_online',
        'sensing_userid',
        'sensing_username',
        'operator_add',
        'operator_subtract',
        'operator_multiply',
        'operator_divide',
        'operator_random',
        'operator_gt',
        'operator_lt',
        'operator_equals',
        'operator_and',
        'operator_or',
        'operator_not',
        'operator_join',
        'operator_letter_of',
        'operator_length',
        'operator_contains',
        'operator_mod',
        'operator_round',
        'operator_mathop',
        'data_variable',
        'data_listcontents',
        'data_itemoflist',
        'data_itemnumoflist',
        'data_lengthoflist',
        'data_listcontainsitem',
        'music_getTempo',
        'sound_sounds_menu',
        'sound_beats_menu',
        'sound_effects_menu',
        'music_menu_DRUM',
        'music_menu_INSTRUMENT'
    ]);
    if (reporterOpcodes.has(opcode)) {
        return flagReporterScript(opcode);
    }
    return flagScript(opcode);
}

/**
 * 构造挂在链上的积木对象（process 定义体内）。
 *
 * @param opcode - Opcode。
 * @param parent - 父块 ID。
 * @param overrides - 覆盖项。
 * @returns 积木对象。
 */
function specialBlockAsObject(
    opcode: string,
    parent: string,
    overrides: {readonly fields?: Record<string, unknown>}
): Record<string, unknown> {
    const block = specialBlock(opcode, overrides);
    return {...block, parent};
}

/**
 * 发射最小积木表。
 *
 * @param opcode - Opcode。
 * @returns 生成文本。
 */
function emitFor(opcode: string): string {
    const blocks = minimalBlocksFor(opcode);
    if (blocks === null) {
        return '';
    }
    const input: EmitTargetInput = {
        name: 'Sprite',
        blocks: blocks as Record<string, unknown>,
        variables: {vid: ['n', 0]},
        lists: {lid: ['清单', []]},
        stage: {variables: {gid: ['n', 0]}, lists: {glid: ['清单', []]}}
    };
    return emitTargetFile(input).text;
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
});

test('输入槽覆盖：文本输入构造可被方言表读取', () => {
    // 防御：textInput / blockInput 形状与 sb3 一致。
    assert.deepEqual(textInput(''), [1, [10, '']]);
    assert.deepEqual(blockInput('x'), [2, 'x']);
    assert.deepEqual(numberInput('1'), [1, [4, '1']]);
});

// 代码视图测试共享：按方言表自动构造「最小积木项目」，并统一剥掉生成文本的头部。
//
// 构造规则从 dialect.ts 的槽位推导（数值 0 / 文本 "" / 下拉原始值），
// 保证覆盖测试与映射表同步：表里加了槽位，构造器自动跟上。

import assert from 'node:assert/strict';

import {
    dialectOf,
    isHatEntry,
    isSpecialEntry,
    type DialectSlot
} from '../../apps/ui/src/codeview/dialect.ts';
import type {Sb3Block, Sb3Blocks} from '../../apps/ui/src/codeview/script-graph.ts';

/**
 * 构造一个数字输入。
 *
 * @param text - 数值文本。
 * @returns 压缩输入。
 */
export function numberInput(text: string): unknown[] {
    return [1, [4, text]];
}

/**
 * 构造一个文本输入。
 *
 * @param text - 文本。
 * @returns 压缩输入。
 */
export function textInput(text: string): unknown[] {
    return [1, [10, text]];
}

/**
 * 构造一个积木引用输入。
 *
 * @param id - 子积木 ID。
 * @returns 压缩输入。
 */
export function blockInput(id: string): unknown[] {
    return [2, id];
}

/**
 * 按槽位口径给默认输入 / 字段值。
 *
 * @param slot - 槽位。
 * @returns [输入或字段默认值]。
 */
function defaultForSlot(slot: DialectSlot): {input?: unknown; field?: unknown} {
    if (slot.from === 'field') {
        // 分叉字段给真实的分支键，普通字段给占位原始值。
        const branchValues: Readonly<Record<string, string>> = {
            FRONT_BACK: 'front',
            FORWARD_BACKWARD: 'forward',
            STOP_OPTION: 'all'
        };
        return {field: [branchValues[slot.key] ?? 'x', null]};
    }
    switch (slot.cast) {
        case 'text':
            return {input: textInput('')};
        case 'index':
            return {input: numberInput('1')};
        default:
            return {input: numberInput('0')};
    }
}

/**
 * 构造一个普通积木（输入 / 字段按方言表补默认）。
 *
 * @param opcode - Opcode。
 * @param overrides - 覆盖项（inputs / fields / next / parent）。
 * @returns 积木 JSON。
 */
export function buildBlock(
    opcode: string,
    overrides: {
        readonly inputs?: Sb3Block['inputs'];
        readonly fields?: Sb3Block['fields'];
        readonly next?: string | null;
        readonly parent?: string | null;
        readonly shadow?: boolean;
        readonly topLevel?: boolean;
    } = {}
): Sb3Block {
    const entry = dialectOf(opcode);
    const inputs: Record<string, unknown> = {};
    const fields: Record<string, unknown> = {};
    if (entry !== undefined && !isHatEntry(entry) && !isSpecialEntry(entry)) {
        for (const slot of entry.slots) {
            const fallback = defaultForSlot(slot);
            if (fallback.input !== undefined && inputs[slot.key] === undefined) {
                inputs[slot.key] = fallback.input;
            }
            if (fallback.field !== undefined && fields[slot.key] === undefined) {
                fields[slot.key] = fallback.field;
            }
        }
    }
    return {
        opcode,
        next: overrides.next ?? null,
        parent: overrides.parent ?? null,
        inputs: {...inputs, ...overrides.inputs},
        fields: {...fields, ...overrides.fields},
        shadow: overrides.shadow ?? false,
        topLevel: overrides.topLevel ?? false
    };
}

/**
 * 构造「绿旗帽子 + 一条语句」的最小项目积木表。
 *
 * @param opcode - 语句 opcode。
 * @param overrides - 语句覆盖项。
 * @returns 积木表。
 */
export function flagScript(
    opcode: string,
    overrides: {
        readonly inputs?: Sb3Block['inputs'];
        readonly fields?: Sb3Block['fields'];
    } = {}
): Sb3Blocks {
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
        stmt: buildBlock(opcode, {parent: 'hat', ...overrides})
    };
}

/**
 * 构造「绿旗帽子 + 设变量 + 被测报告器」的最小项目积木表。
 *
 * @param opcode - 报告器 opcode（挂在 VALUE 上）。
 * @param overrides - 报告器覆盖项。
 * @returns 积木表。
 */
export function flagReporterScript(
    opcode: string,
    overrides: {
        readonly inputs?: Sb3Block['inputs'];
        readonly fields?: Sb3Block['fields'];
        readonly shadow?: boolean;
    } = {}
): Sb3Blocks {
    return {
        hat: {
            opcode: 'event_whenflagclicked',
            next: 'setv',
            parent: null,
            inputs: {},
            fields: {},
            shadow: false,
            topLevel: true
        },
        setv: buildBlock('data_setvariableto', {
            parent: 'hat',
            inputs: {...overrides.inputs, VALUE: blockInput('rpt')},
            fields: {VARIABLE: ['score', 'varId']}
        }),
        rpt: buildBlock(opcode, {
            parent: 'setv',
            inputs: overrides.inputs,
            fields: overrides.fields,
            shadow: overrides.shadow
        })
    };
}

/**
 * 构造自定义积木定义 + 调用的项目积木表（body 下的额外块由调用方给）。
 *
 * @param options - Proccode 与体内链首。
 * @returns 积木表。
 */
export function procedureProject(options: {
    readonly proccode?: string;
    readonly bodyFirst?: string | null;
    readonly callInputs?: Sb3Block['inputs'];
}): Sb3Blocks {
    const proccode = options.proccode ?? '我的积木 %s';
    return {
        hat: {
            opcode: 'event_whenflagclicked',
            next: 'call',
            parent: null,
            inputs: {},
            fields: {},
            shadow: false,
            topLevel: true
        },
        call: {
            opcode: 'procedures_call',
            next: null,
            parent: 'hat',
            inputs: options.callInputs ?? {a1: numberInput('1')},
            fields: {},
            shadow: false,
            topLevel: false,
            mutation: {
                tagName: 'mutation',
                children: [],
                proccode,
                argumentids: '["a1"]',
                argumentnames: '["参数"]',
                argumentdefaults: '[""]',
                warp: 'false'
            }
        },
        def: {
            opcode: 'procedures_definition',
            next: options.bodyFirst ?? null,
            parent: null,
            inputs: {custom_block: blockInput('proto')},
            fields: {},
            shadow: false,
            topLevel: true
        },
        proto: {
            opcode: 'procedures_prototype',
            next: null,
            parent: 'def',
            inputs: {a1: textInput('')},
            fields: {},
            shadow: true,
            topLevel: false,
            mutation: {
                tagName: 'mutation',
                children: [],
                proccode,
                argumentids: '["a1"]',
                argumentnames: '["参数"]',
                argumentdefaults: '[""]',
                warp: 'false'
            }
        }
    };
}

/**
 * 构造一个帽子项目（帽子带字段 / 输入默认）。
 *
 * @param opcode - 帽子 opcode。
 * @param overrides - 覆盖项。
 * @returns 积木表。
 */
export function hatProject(
    opcode: string,
    overrides: {
        readonly inputs?: Sb3Block['inputs'];
        readonly fields?: Sb3Block['fields'];
    } = {}
): Sb3Blocks {
    const entry = dialectOf(opcode);
    const inputs: Record<string, unknown> = {};
    const fields: Record<string, unknown> = {};
    if (entry !== undefined && isHatEntry(entry)) {
        for (const slot of entry.slots) {
            const fallback = defaultForSlot(slot);
            if (fallback.input !== undefined) {
                inputs[slot.key] = fallback.input;
            }
            if (fallback.field !== undefined) {
                fields[slot.key] = fallback.field;
            }
        }
    }
    return {
        hat: {
            opcode,
            next: null,
            parent: null,
            inputs: {...inputs, ...overrides.inputs},
            fields: {...fields, ...overrides.fields},
            shadow: false,
            topLevel: true
        }
    };
}

/**
 * 构造特殊语句形式的最小积木。
 *
 * @param opcode - 特殊形式 opcode。
 * @param overrides - 覆盖项。
 * @returns 积木。
 */
export function specialBlock(
    opcode: string,
    overrides: {
        readonly inputs?: Sb3Block['inputs'];
        readonly fields?: Sb3Block['fields'];
        readonly next?: string | null;
    } = {}
): Sb3Block {
    const entry = dialectOf(opcode);
    const inputs: Record<string, unknown> = {};
    const fields: Record<string, unknown> = {};
    if (entry !== undefined && isSpecialEntry(entry)) {
        // 特殊形式按编译器读取键给默认：CONDITION / TIMES / VALUE / SUBSTACK 等。
        const defaults: Readonly<Record<string, unknown>> = {
            CONDITION: numberInput('0'),
            TIMES: numberInput('3'),
            VALUE: numberInput('5'),
            DURATION: numberInput('1')
        };
        for (const [key, value] of Object.entries(defaults)) {
            inputs[key] = value;
        }
        fields['VARIABLE'] = ['n', 'vid'];
        if (opcode === 'control_stop') {
            fields['STOP_OPTION'] = ['all', null];
        }
    }
    return {
        opcode,
        next: overrides.next ?? null,
        parent: 'hat',
        inputs: {...inputs, ...overrides.inputs},
        fields: {...fields, ...overrides.fields},
        shadow: false,
        topLevel: false
    };
}

/**
 * 报告器形态的 opcode：调用类，但语义上返回值，构造时挂进变量槽。
 */
const REPORTER_OPCODES: ReadonlySet<string> = new Set([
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

/**
 * 「绿旗帽子 + 一条语句」的积木表。
 *
 * @param statement - 语句积木。
 * @returns 积木表。
 */
function hatWithStatement(statement: Sb3Block): Sb3Blocks {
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
        stmt: statement
    };
}

/**
 * 按方言表构造一个 opcode 的最小积木表。
 *
 * 覆盖测试与「全 opcode 合成工程」共用这一套构造：方言表加了槽位，构造器自动跟上。
 *
 * @param opcode - Opcode。
 * @returns 积木表。
 */
export function minimalBlocksFor(opcode: string): Sb3Blocks {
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
                return {
                    ...blocks,
                    arg: {
                        ...specialBlock(opcode, {fields: {VALUE: ['参数', null]}}),
                        parent: 'def'
                    }
                };
            }
            case 'stop':
                return hatWithStatement(
                    specialBlock('control_stop', {fields: {STOP_OPTION: ['all', null]}})
                );
            default:
                return hatWithStatement(specialBlock(opcode));
        }
    }
    if (REPORTER_OPCODES.has(opcode)) {
        return flagReporterScript(opcode);
    }
    return flagScript(opcode);
}

/**
 * 剥掉生成文本的头部（横幅 + import 行），只取正文。
 *
 * 正文从第一条块锚点行开始：锚点之前只有固定头与分区注释（自定义积木 / 事件脚本等）。
 *
 * @param emitted - 发射结果或文本。
 * @returns 正文。
 */
export function bodyOf(emitted: string | {readonly text: string}): string {
    const text = typeof emitted === 'string' ? emitted : emitted.text;
    const lines = text.split('\n');
    const anchorIndex = lines.findIndex(line => line.includes('// @b:'));
    assert.ok(anchorIndex >= 0, '正文应包含块锚点');
    return `${lines.slice(anchorIndex).join('\n').replace(/\n+$/, '\n')}`;
}

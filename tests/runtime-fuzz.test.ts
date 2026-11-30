// C1 差分模糊测试：随机生成覆盖九类积木的项目，两个引擎逐拍比对。
//
// 生成器只用已实现且**确定性**的积木（无随机数、无外设、无声音），
// 用固定种子保证可复现。种子失败时打印项目 JSON，便于最小化。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {sb3ToTess} from '../packages/formats/src/index.ts';
import {CORPUS_DIR, TICKS, compareFrame, coreTrace, officialTrace} from './support/diff-harness.ts';

// 官方 schema 要求完整的 sb3 结构：以 default.sb3 为底，替换角色脚本。
const BASE_PROJECT = await (async (): Promise<Record<string, unknown>> => {
    const raw: Buffer = readFileSync(join(CORPUS_DIR, 'default.sb3'));
    const bytes: ArrayBuffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
    const staged = await sb3ToTess(bytes, 'default.sb3', 'fuzz');
    return JSON.parse(JSON.stringify(staged.project)) as Record<string, unknown>;
})();

// mulberry32：小、快、可复现。
const makeRng = (seed: number): (() => number) => {
    let state = seed >>> 0;
    return (): number => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
};

// 生成器状态。
class Builder {
    public readonly blocks: Record<string, unknown> = {};
    private counter = 0;
    private readonly rng: () => number;

    public constructor(rng: () => number) {
        this.rng = rng;
    }

    public nextId(): string {
        const id = `b${this.counter}`;
        this.counter += 1;
        return id;
    }

    public int(min: number, max: number): number {
        return min + Math.floor(this.rng() * (max - min + 1));
    }

    public chance(probability: number): boolean {
        return this.rng() < probability;
    }

    public pick<T>(items: readonly T[]): T {
        const item = items[Math.floor(this.rng() * items.length)];
        assert.ok(item !== undefined, '待选项不能为空');
        return item;
    }
}

// 语句。
type Stmt =
    | {kind: 'changex' | 'changey' | 'setx' | 'sety' | 'turn' | 'wait'; value: number}
    | {kind: 'setvar' | 'changevar'; variable: string; value: number}
    | {kind: 'listadd'; value: number}
    | {kind: 'listdelete'; index: number}
    | {kind: 'switchcostume'; costume: number}
    | {kind: 'nextcostume' | 'show' | 'hide'}
    | {kind: 'repeat'; times: number; body: Stmt[]}
    | {kind: 'if'; compare: 'gt' | 'lt' | 'eq'; variable: string; value: number; body: Stmt[]; otherwise: Stmt[]}
    | {kind: 'broadcast'}
    | {kind: 'createclone'}
    | {kind: 'deleteclone'}
    | {kind: 'switchbackdrop'}
    | {kind: 'callproc'; proccode: string; warp: boolean}
    | {kind: 'pendown' | 'penup' | 'penclear'}
    | {kind: 'pensize'; value: number}
    | {kind: 'rotation'; style: string}
    | {kind: 'layerfront' | 'layerback'}
    | {kind: 'layerforward' | 'layerbackward'; value: number}
    | {kind: 'seteffect'; effect: string; value: number}
    | {kind: 'changeeffect'; effect: string; value: number}
    | {kind: 'setvar_expr'; variable: string; expr: ExprKind};

// 报告器种类（覆盖常见表达式求值）。
type ExprKind =
    | 'x'
    | 'y'
    | 'direction'
    | 'costume'
    | 'timer'
    | 'listlength'
    | 'listitem'
    | 'dist_mouse'
    | 'sensing_x'
    | 'sensing_costume';

// 广播名 / 广播 ID：舞台注册表里必须有它，官方才会真的启动接收脚本。
const BROADCAST_NAME = 'go';
const BROADCAST_ID = 'b1';

// 自定义积木签名。
const PROCEDURE_CODE = 'do %s';
const PROCEDURE_ARG_ID = 'argA';
const PROCEDURE_ARG_NAME = 'x';

const generateStmt = (builder: Builder, depth: number): Stmt => {
    const roll = builder.int(0, 19);
    switch (roll) {
    case 0:
        return {kind: 'changex', value: builder.int(-10, 10)};
    case 1:
        return {kind: 'changey', value: builder.int(-10, 10)};
    case 2:
        return {kind: 'setx', value: builder.int(-50, 50)};
    case 3:
        return {kind: 'turn', value: builder.int(-90, 90)};
    case 4:
        return {kind: 'setvar', variable: builder.pick(['v1', 'v2']), value: builder.int(0, 5)};
    case 5:
        return {kind: 'changevar', variable: builder.pick(['v1', 'v2']), value: builder.int(-3, 3)};
    case 6:
        return {kind: 'listadd', value: builder.int(0, 9)};
    case 7:
        return {kind: 'listdelete', index: builder.int(1, 3)};
    case 8:
        return {kind: 'switchcostume', costume: builder.int(1, 2)};
    case 9:
        return {kind: builder.pick(['nextcostume', 'show', 'hide'] as const)};
    case 10:
        return {kind: 'wait', value: builder.int(1, 4) / 100};
    case 11:
        return {kind: builder.pick(['pendown', 'penup', 'penclear'] as const)};
    case 12:
        return {kind: 'pensize', value: builder.int(1, 40)};
    case 13:
        return {kind: 'rotation', style: builder.pick(['all around', 'left-right', "don't rotate"])};
    case 14:
        return {kind: builder.pick(['layerfront', 'layerback'] as const)};
    case 15:
        return {
            kind: builder.pick(['layerforward', 'layerbackward'] as const),
            value: builder.int(1, 2)
        };
    case 16:
        return {
            kind: builder.pick(['seteffect', 'changeeffect'] as const),
            effect: builder.pick(['color', 'ghost', 'brightness', 'mosaic']),
            value: builder.int(-200, 200)
        };
    case 17:
        return {
            kind: 'setvar_expr',
            variable: builder.pick(['v1', 'v2']),
            expr: builder.pick([
                'x', 'y', 'direction', 'costume', 'timer',
                'listlength', 'listitem', 'dist_mouse', 'sensing_x', 'sensing_costume'
            ] as const)
        };
    case 18:
        if (depth >= 2) {
            return {kind: 'wait', value: builder.int(1, 3) / 100};
        }
        return {
            kind: 'repeat',
            times: builder.int(1, 3),
            body: [generateStmt(builder, depth + 1), generateStmt(builder, depth + 1)]
        };
    default:
        if (depth >= 2) {
            return {kind: 'wait', value: builder.int(1, 3) / 100};
        }
        return {
            kind: 'if',
            compare: builder.pick(['gt', 'lt', 'eq'] as const),
            variable: builder.pick(['v1', 'v2']),
            value: builder.int(0, 4),
            body: [generateStmt(builder, depth + 1)],
            otherwise: [generateStmt(builder, depth + 1)]
        };
    }
};

// 生成一个报告器块，返回块 ID。
const emitExpr = (builder: Builder, expr: ExprKind): string => {
    const id = builder.nextId();
    const base = {next: null, parent: null, inputs: {}, fields: {}, topLevel: false};
    switch (expr) {
    case 'x':
        builder.blocks[id] = {...base, opcode: 'motion_xposition'};
        break;
    case 'y':
        builder.blocks[id] = {...base, opcode: 'motion_yposition'};
        break;
    case 'direction':
        builder.blocks[id] = {...base, opcode: 'motion_direction'};
        break;
    case 'costume':
        builder.blocks[id] = {...base, opcode: 'looks_costumenumbername', fields: {NUMBER_NAME: ['number', null]}};
        break;
    case 'timer':
        builder.blocks[id] = {...base, opcode: 'sensing_timer'};
        break;
    case 'listlength':
        builder.blocks[id] = {...base, opcode: 'data_lengthoflist', fields: {LIST: ['l1', 'l1']}};
        break;
    case 'listitem':
        builder.blocks[id] = {
            ...base,
            opcode: 'data_itemoflist',
            inputs: {INDEX: [1, [4, '1']]},
            fields: {LIST: ['l1', 'l1']}
        };
        break;
    case 'dist_mouse':
        builder.blocks[id] = {
            ...base,
            opcode: 'sensing_distanceto',
            inputs: {DISTANCETOMENU: [1, `${id}-menu`]}
        };
        builder.blocks[`${id}-menu`] = {
            opcode: 'sensing_distancetomenu', next: null, parent: id,
            inputs: {}, fields: {DISTANCETOMENU: ['_mouse_', null]}, shadow: true, topLevel: false
        };
        break;
    case 'sensing_x':
    case 'sensing_costume':
        builder.blocks[id] = {
            ...base,
            opcode: 'sensing_of',
            inputs: {OBJECT: [1, `${id}-obj`]},
            fields: {PROPERTY: [expr === 'sensing_x' ? 'x position' : 'costume name', null]}
        };
        builder.blocks[`${id}-obj`] = {
            opcode: 'sensing_of_object_menu', next: null, parent: id,
            inputs: {}, fields: {OBJECT: ['Sprite2', null]}, shadow: true, topLevel: false
        };
        break;
    }
    return id;
};

// 把语句树写成 sb3 积木，返回入口块 ID（帽子之后的第一块）。
const emitStatements = (builder: Builder, statements: readonly Stmt[]): string | null => {
    let next: string | null = null;
    // 从后往前拼，便于设置 next。
    for (let index = statements.length - 1; index >= 0; index -= 1) {
        const statement = statements[index];
        assert.ok(statement, '语句下标越界');
        next = emitStatement(builder, statement, next);
    }
    return next;
};

// 单条语句 → 积木，返回该积木 ID。
const emitStatement = (builder: Builder, statement: Stmt, next: string | null): string => {
    const id = builder.nextId();
    const base: Record<string, unknown> = {next, parent: null, inputs: {}, fields: {}, topLevel: false};
    switch (statement.kind) {
    case 'changex':
    case 'changey':
        builder.blocks[id] = {
            ...base,
            opcode: statement.kind === 'changex' ? 'motion_changexby' : 'motion_changeyby',
            inputs: {[statement.kind === 'changex' ? 'DX' : 'DY']: [1, [4, String(statement.value)]]}
        };
        break;
    case 'setx':
    case 'sety':
        builder.blocks[id] = {
            ...base,
            opcode: statement.kind === 'setx' ? 'motion_setx' : 'motion_sety',
            inputs: {[statement.kind === 'setx' ? 'X' : 'Y']: [1, [4, String(statement.value)]]}
        };
        break;
    case 'turn':
        builder.blocks[id] = {
            ...base,
            opcode: 'motion_turnright',
            inputs: {DEGREES: [1, [4, String(statement.value)]]}
        };
        break;
    case 'wait':
        builder.blocks[id] = {
            ...base,
            opcode: 'control_wait',
            inputs: {DURATION: [1, [4, String(statement.value)]]}
        };
        break;
    case 'setvar':
    case 'changevar':
        builder.blocks[id] = {
            ...base,
            opcode: statement.kind === 'setvar' ? 'data_setvariableto' : 'data_changevariableby',
            inputs: {VALUE: [1, [4, String(statement.value)]]},
            fields: {VARIABLE: [statement.variable, statement.variable]}
        };
        break;
    case 'listadd':
        builder.blocks[id] = {...base, opcode: 'data_addtolist', inputs: {ITEM: [1, [4, String(statement.value)]]}, fields: {LIST: ['l1', 'l1']}};
        break;
    case 'listdelete':
        builder.blocks[id] = {...base, opcode: 'data_deleteoflist', inputs: {INDEX: [1, [4, String(statement.index)]]}, fields: {LIST: ['l1', 'l1']}};
        break;
    case 'switchcostume':
        builder.blocks[id] = {
            ...base,
            opcode: 'looks_switchcostumeto',
            inputs: {COSTUME: [1, `${id}-menu`]}
        };
        builder.blocks[`${id}-menu`] = {
            opcode: 'looks_costume', next: null, parent: id,
            inputs: {}, fields: {COSTUME: [String(statement.costume), null]}, shadow: true, topLevel: false
        };
        break;
    case 'nextcostume':
        builder.blocks[id] = {...base, opcode: 'looks_nextcostume'};
        break;
    case 'broadcast':
        builder.blocks[id] = {
            ...base,
            opcode: 'event_broadcast',
            inputs: {BROADCAST_INPUT: [1, [11, BROADCAST_NAME, BROADCAST_ID]]}
        };
        break;
    case 'createclone':
        builder.blocks[id] = {
            ...base,
            opcode: 'control_create_clone_of',
            inputs: {CLONE_OPTION: [1, `${id}-menu`]}
        };
        builder.blocks[`${id}-menu`] = {
            opcode: 'control_create_clone_of_menu', next: null, parent: id,
            inputs: {}, fields: {CLONE_OPTION: ['_myself_', null]}, shadow: true, topLevel: false
        };
        break;
    case 'deleteclone':
        builder.blocks[id] = {...base, opcode: 'control_delete_this_clone'};
        break;
    case 'switchbackdrop':
        builder.blocks[id] = {
            ...base,
            opcode: 'looks_switchbackdropto',
            inputs: {BACKDROP: [1, `${id}-menu`]}
        };
        builder.blocks[`${id}-menu`] = {
            opcode: 'looks_backdrops', next: null, parent: id,
            inputs: {}, fields: {BACKDROP: ['1', null]}, shadow: true, topLevel: false
        };
        break;
    case 'callproc':
        builder.blocks[id] = {
            ...base,
            opcode: 'procedures_call',
            inputs: {[PROCEDURE_ARG_ID]: [1, [4, String(builder.int(0, 3))]]},
            mutation: {
                tagName: 'mutation', children: [],
                proccode: statement.proccode,
                argumentids: JSON.stringify([PROCEDURE_ARG_ID]),
                argumentnames: JSON.stringify([PROCEDURE_ARG_NAME]),
                argumentdefaults: JSON.stringify(['']),
                warp: String(statement.warp)
            }
        };
        break;
    case 'show':
    case 'hide':
        builder.blocks[id] = {...base, opcode: statement.kind === 'show' ? 'looks_show' : 'looks_hide'};
        break;
    case 'pendown':
    case 'penup':
    case 'penclear':
        builder.blocks[id] = {
            ...base,
            opcode: statement.kind === 'pendown' ? 'pen_penDown' : statement.kind === 'penup' ? 'pen_penUp' : 'pen_clear'
        };
        break;
    case 'pensize':
        builder.blocks[id] = {...base, opcode: 'pen_setPenSizeTo', inputs: {SIZE: [1, [4, String(statement.value)]]}};
        break;
    case 'rotation':
        builder.blocks[id] = {
            ...base,
            opcode: 'motion_setrotationstyle',
            fields: {STYLE: [statement.style, null]}
        };
        break;
    case 'layerfront':
    case 'layerback':
        builder.blocks[id] = {
            ...base,
            opcode: 'looks_gotofrontback',
            fields: {FRONT_BACK: [statement.kind === 'layerfront' ? 'front' : 'back', null]}
        };
        break;
    case 'layerforward':
    case 'layerbackward':
        builder.blocks[id] = {
            ...base,
            opcode: 'looks_goforwardbackwardlayers',
            inputs: {NUM: [1, [4, String(statement.value)]]},
            fields: {FORWARD_BACKWARD: [statement.kind === 'layerforward' ? 'forward' : 'backward', null]}
        };
        break;
    case 'setvar_expr': {
        const reporter = emitExpr(builder, statement.expr);
        builder.blocks[id] = {
            ...base,
            opcode: 'data_setvariableto',
            inputs: {VALUE: [3, reporter]},
            fields: {VARIABLE: [statement.variable, statement.variable]}
        };
        break;
    }
    case 'seteffect':
    case 'changeeffect':
        builder.blocks[id] = {
            ...base,
            opcode: statement.kind === 'seteffect' ? 'looks_seteffectto' : 'looks_changeeffectby',
            inputs: {[statement.kind === 'seteffect' ? 'VALUE' : 'CHANGE']: [1, [4, String(statement.value)]]},
            fields: {EFFECT: [statement.effect, null]}
        };
        break;
    case 'repeat': {
        const bodyStart = emitStatements(builder, statement.body);
        builder.blocks[id] = {
            ...base,
            opcode: 'control_repeat',
            inputs: {
                TIMES: [1, [4, String(statement.times)]],
                ...(bodyStart !== null ? {SUBSTACK: [2, bodyStart]} : {})
            }
        };
        break;
    }
    case 'if': {
        const bodyStart = emitStatements(builder, statement.body);
        const elseStart = emitStatements(builder, statement.otherwise);
        const conditionId = `${id}-cond`;
        builder.blocks[conditionId] = {
            opcode: `operator_${statement.compare === 'gt' ? 'gt' : statement.compare === 'lt' ? 'lt' : 'equals'}`,
            next: null,
            parent: id,
            inputs: {
                OPERAND1: [3, [12, statement.variable, statement.variable], [4, '0']],
                OPERAND2: [1, [4, String(statement.value)]]
            },
            fields: {}
        };
        builder.blocks[id] = {
            ...base,
            opcode: 'control_if_else',
            inputs: {
                CONDITION: [2, conditionId],
                ...(bodyStart !== null ? {SUBSTACK: [2, bodyStart]} : {}),
                ...(elseStart !== null ? {SUBSTACK2: [2, elseStart]} : {})
            }
        };
        break;
    }
    }
    return id;
};

// 挂一段脚本：帽子 + 语句链。
const addScript = (
    builder: Builder,
    hatId: string,
    hat: Record<string, unknown>,
    statements: readonly Stmt[],
    y: number
): void => {
    const bodyStart = emitStatements(builder, statements);
    builder.blocks[hatId] = {
        next: bodyStart, parent: null, inputs: {}, fields: {}, topLevel: true, x: 0, y, ...hat
    };
    if (bodyStart !== null) {
        (builder.blocks[bodyStart] as {parent?: string | null}).parent = hatId;
    }
};

// 一段随机语句（含嵌套）。
const randomStatements = (builder: Builder, count: number): Stmt[] => {
    const statements: Stmt[] = [];
    for (let index = 0; index < count; index += 1) {
        statements.push(generateStmt(builder, 0));
    }
    return statements;
};

// 自定义积木定义：带一个参数，warp 可选。
const addProcedure = (builder: Builder, warp: boolean, y: number): string => {
    const definitionId = `${builder.nextId()}-def`;
    const prototypeId = `${definitionId}-proto`;
    const body = [
        {kind: 'changex' as const, value: builder.int(-5, 5)},
        {kind: 'changevar' as const, variable: 'v1', value: builder.int(-2, 2)}
    ];
    const bodyStart = emitStatements(builder, body);
    builder.blocks[definitionId] = {
        opcode: 'procedures_definition', next: bodyStart, parent: null,
        inputs: {custom_block: [1, prototypeId]}, fields: {},
        topLevel: true, x: 0, y
    };
    if (bodyStart !== null) {
        (builder.blocks[bodyStart] as {parent?: string | null}).parent = definitionId;
    }
    builder.blocks[prototypeId] = {
        opcode: 'procedures_prototype', next: null, parent: definitionId,
        inputs: {[PROCEDURE_ARG_ID]: [1, `${prototypeId}-arg`]}, fields: {},
        shadow: true, topLevel: false,
        mutation: {
            tagName: 'mutation', children: [],
            proccode: PROCEDURE_CODE,
            argumentids: JSON.stringify([PROCEDURE_ARG_ID]),
            argumentnames: JSON.stringify([PROCEDURE_ARG_NAME]),
            argumentdefaults: JSON.stringify(['']),
            warp: String(warp)
        }
    };
    builder.blocks[`${prototypeId}-arg`] = {
        opcode: 'argument_reporter_string_number', next: null, parent: prototypeId,
        inputs: {}, fields: {VALUE: [PROCEDURE_ARG_NAME, null]}, shadow: true, topLevel: false
    };
    return PROCEDURE_CODE;
};

// 生成一个项目：舞台 + 一个角色，按随机特性拼 1–3 段脚本。
const generateProject = (seed: number): {project: Record<string, unknown>; scripts: number} => {
    const rng = makeRng(seed);
    const builder = new Builder(rng);
    const features = ['plain'];
    if (rng() < 0.65) {
        features.push(builder.pick(['broadcast', 'clone', 'procedure', 'edge'] as const));
    }
    if (rng() < 0.3) {
        features.push(builder.pick(['broadcast', 'clone', 'procedure', 'edge'] as const));
    }
    let slot = 0;
    const nextY = (): number => {
        const y = slot * 400;
        slot += 1;
        return y;
    };
    for (const feature of features) {
        switch (feature) {
        case 'plain':
            addScript(builder, `hat-${feature}-${slot}`, {opcode: 'event_whenflagclicked'},
                randomStatements(builder, 2 + builder.int(0, 3)), nextY());
            break;
        case 'broadcast':
            addScript(builder, `hat-recv-${slot}`,
                {opcode: 'event_whenbroadcastreceived', fields: {BROADCAST_OPTION: [BROADCAST_NAME, BROADCAST_ID]}},
                randomStatements(builder, 1 + builder.int(0, 2)), nextY());
            addScript(builder, `hat-send-${slot}`, {opcode: 'event_whenflagclicked'},
                [{kind: 'broadcast'}, ...randomStatements(builder, builder.int(0, 2))], nextY());
            break;
        case 'clone': {
            addScript(builder, `hat-maker-${slot}`, {opcode: 'event_whenflagclicked'},
                [{kind: 'createclone'}, ...randomStatements(builder, builder.int(0, 1))], nextY());
            const cloneBody: Stmt[] = randomStatements(builder, 1 + builder.int(0, 2));
            if (builder.chance(0.5)) {
                cloneBody.push({kind: 'deleteclone'});
            }
            addScript(builder, `hat-clone-${slot}`, {opcode: 'control_start_as_clone'}, cloneBody, nextY());
            break;
        }
        case 'procedure': {
            const warp = builder.chance(0.5);
            const proccode = addProcedure(builder, warp, nextY());
            addScript(builder, `hat-call-${slot}`, {opcode: 'event_whenflagclicked'},
                [{kind: 'callproc', proccode, warp}, ...randomStatements(builder, builder.int(0, 1))], nextY());
            break;
        }
        case 'edge':
            addScript(builder, `hat-edge-${slot}-menu`,
                {
                    opcode: 'event_whengreaterthan',
                    inputs: {
                        WHENGREATERTHANMENU: [1, `hat-edge-${slot}-menu-block`],
                        VALUE: [1, [4, String(builder.int(1, 4) / 100)]]
                    }
                },
                randomStatements(builder, 1 + builder.int(0, 2)),
                nextY());
            builder.blocks[`hat-edge-${slot}-menu-block`] = {
                opcode: 'event_whengreaterthanmenu', next: null, parent: `hat-edge-${slot}-menu`,
                inputs: {}, fields: {WHENGREATERTHANMENU: ['TIMER', null]}, shadow: true, topLevel: false
            };
            break;
        }
    }

    const project = JSON.parse(JSON.stringify(BASE_PROJECT)) as {
        targets: Array<Record<string, unknown>>;
    };
    const stage = project.targets.find(target => target['isStage'] === true);
    const sprite = project.targets.find(target => target['isStage'] !== true);
    assert.ok(stage, '底稿应当有舞台');
    assert.ok(sprite, '底稿应当有角色');
    // 广播注册表缺失时官方不会启动任何接收脚本。
    stage['broadcasts'] = {[BROADCAST_ID]: BROADCAST_NAME};
    project.extensions = ['pen'];
    sprite['x'] = 0;
    sprite['y'] = 0;
    sprite['direction'] = 90;
    sprite['size'] = 100;
    sprite['visible'] = true;
    sprite['variables'] = {v1: ['a', 0], v2: ['b', 0]};
    sprite['lists'] = {l1: ['列表', []]};
    sprite['blocks'] = builder.blocks;
    // 第二个角色（无脚本）：让层序积木有可观察的移动空间。
    const second = JSON.parse(JSON.stringify(sprite)) as Record<string, unknown>;
    second['name'] = 'Sprite2';
    second['x'] = 50;
    second['y'] = -20;
    second['layerOrder'] = 2;
    second['blocks'] = {};
    project.targets.push(second);
    return {project, scripts: slot};
};

// 种子列表：固定，可复现；失败时可单独重跑。
const SEEDS: readonly number[] = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 13, 21, 34, 55, 89, 144, 233, 377, 610, 987,
    1597, 2584, 4181, 6765, 10946, 17711, 28657, 46368, 75025, 121393
];

for (const seed of SEEDS) {
    test(`随机程序差分 seed=${seed}`, async () => {
        const {project} = generateProject(seed);
        const official = await officialTrace(project);
        const core = coreTrace(project);
        assert.equal(core.length, official.length);
        for (let tick = 0; tick < TICKS; tick += 1) {
            try {
                if (tick === 0 && seed === 13) {
                    console.error('CORE0', JSON.stringify((core[0] as {targets: unknown[]}).targets));
                    console.error('OFF0', JSON.stringify((official[0] as {targets: unknown[]}).targets));
                }
                compareFrame(core[tick], official[tick], tick, `seed=${seed}`);
            } catch (error) {
                console.error(`seed=${seed} 失败，项目 JSON：\n${JSON.stringify(project)}`);
                throw error;
            }
        }
    });
}

test('生成器覆盖：新增语义确实被生成', () => {
    const opcodes = new Set<string>();
    for (const seed of SEEDS) {
        const {project} = generateProject(seed);
        const targets = (project['targets'] as Array<Record<string, unknown>>) ?? [];
        for (const target of targets) {
            const blocks = (target['blocks'] ?? {}) as Record<string, {opcode?: string}>;
            for (const block of Object.values(blocks)) {
                if (block.opcode !== undefined) {
                    opcodes.add(block.opcode);
                }
            }
        }
    }
    for (const expected of [
        'pen_penDown',
        'pen_setPenSizeTo',
        'motion_setrotationstyle',
        'looks_gotofrontback',
        'looks_goforwardbackwardlayers',
        'looks_seteffectto',
        'looks_changeeffectby'
    ]) {
        assert.ok(opcodes.has(expected), `生成器应当覆盖 ${expected}`);
    }
});

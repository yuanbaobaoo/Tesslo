// 代码回环：积木 → TS → 积木，结构必须一致（C2 的双射起点）。
import test from 'node:test';
import assert from 'node:assert/strict';

import {emitTs, parseTs, ParseError, type Sb3Project} from '../src/index.ts';
import {CASES, patchedProject} from '../../../tests/support/cases.ts';

/** 积木的树形结构（忽略块 ID、变量 ID 与字段的 id 部分）。 */
interface TreeNode {
    opcode: string;
    fields: Record<string, string>;
    inputs: Record<string, unknown>;
    body: TreeNode[];
    otherwise: TreeNode[];
}

const PROJECT: Sb3Project = {
    targets: [
        {
            name: 'Sprite1',
            blocks: {
                hat: {
                    opcode: 'event_whenflagclicked', next: 'wait', parent: null,
                    inputs: {}, fields: {}, topLevel: true
                },
                wait: {
                    opcode: 'control_wait', next: 'repeat', parent: 'hat',
                    inputs: {DURATION: [1, [4, '0.5']]}, fields: {}
                },
                repeat: {
                    opcode: 'control_repeat', next: 'if', parent: 'wait',
                    inputs: {TIMES: [1, [4, '3']], SUBSTACK: [2, 'set']}, fields: {}
                },
                set: {
                    opcode: 'data_setvariableto', next: 'say', parent: 'repeat',
                    inputs: {VALUE: [3, 'add']}, fields: {VARIABLE: ['计数', 'v1']}
                },
                add: {
                    opcode: 'operator_add', next: null, parent: 'set',
                    inputs: {NUM1: [3, [12, '计数', 'v1'], [4, '0']], NUM2: [1, [4, '1']]}, fields: {}
                },
                say: {
                    opcode: 'looks_say', next: 'hide', parent: 'set',
                    inputs: {MESSAGE: [1, [10, '你好']]}, fields: {}
                },
                hide: {
                    opcode: 'looks_hide', next: null, parent: 'say',
                    inputs: {}, fields: {}
                },
                if: {
                    opcode: 'control_if_else', next: null, parent: 'repeat',
                    inputs: {CONDITION: [2, 'gt'], SUBSTACK: [2, 'turn'], SUBSTACK2: [2, 'move']},
                    fields: {}
                },
                gt: {
                    opcode: 'operator_gt', next: null, parent: 'if',
                    inputs: {NUM1: [1, [4, '3']], NUM2: [1, [4, '2']]}, fields: {}
                },
                turn: {
                    opcode: 'motion_turnright', next: null, parent: 'if',
                    inputs: {DEGREES: [1, [4, '15']]}, fields: {}
                },
                move: {
                    opcode: 'motion_movesteps', next: null, parent: 'if',
                    inputs: {STEPS: [1, [4, '10']]}, fields: {}
                }
            }
        }
    ]
};

// 积木表 → 树（从每个顶层块展开，语句用数组表示链）。
const treeOf = (blocks: BlockMap): TreeNode[][] => {
    const hats = Object.entries(blocks)
        .filter(([, block]) => block.topLevel === true && block.shadow !== true)
        .map(([id]) => id);
    return hats.map(id => chainOf(blocks, id));
};

// 链首块 ID → 节点数组。
const chainOf = (blocks: BlockMap, start: string | null | undefined): TreeNode[] => {
    const out: TreeNode[] = [];
    let current = start ?? null;
    let guard = 0;
    while (current !== null && guard < 1000) {
        guard += 1;
        const block = blocks[current];
        if (block === undefined) {
            break;
        }
        out.push(nodeOf(blocks, block));
        current = block.next ?? null;
    }
    return out;
};

// 单块 → 节点（不含 next）。
const nodeOf = (blocks: BlockMap, block: BlockShape): TreeNode => {
    const fields: Record<string, string> = {};
    for (const [name, field] of Object.entries(block.fields ?? {})) {
        fields[name] = field[0];
    }
    const inputs: Record<string, unknown> = {};
    for (const [name, input] of Object.entries(block.inputs ?? {})) {
        if (name === 'SUBSTACK' || name === 'SUBSTACK2') {
            continue;
        }
        inputs[name] = inputOf(blocks, input);
    }
    return {
        opcode: block.opcode,
        fields,
        inputs,
        body: chainOf(blocks, inputBlockId(block.inputs?.['SUBSTACK'])),
        otherwise: chainOf(blocks, inputBlockId(block.inputs?.['SUBSTACK2']))
    };
};

// 输入 → 规范化值（引用块时递归展开；变量/列表只留名字）。
const inputOf = (blocks: BlockMap, input: unknown[]): unknown => {
    const payload = input[1];
    if (typeof payload === 'string') {
        const block = blocks[payload];
        return block === undefined ? {missing: payload} : nodeOf(blocks, block);
    }
    if (Array.isArray(payload)) {
        const [kind, ...rest] = payload as unknown[];
        if (typeof kind === 'number' && kind >= 4 && kind <= 8) {
            return {num: String(rest[0])};
        }
        if (kind === 10 || kind === 11) {
            return {str: String(rest[0])};
        }
        if (kind === 12) {
            return {var: String(rest[0])};
        }
        if (kind === 13) {
            return {list: String(rest[0])};
        }
    }
    return {unknown: payload};
};

interface BlockShape {
    opcode: string;
    next?: string | null;
    inputs?: Record<string, unknown[]>;
    fields?: Record<string, [string, string | null]>;
    topLevel?: boolean;
    shadow?: boolean;
}

type BlockMap = Record<string, BlockShape>;

const inputBlockId = (input: unknown[] | undefined): string | null => {
    const payload = input?.[1];
    return typeof payload === 'string' ? payload : null;
};

test('回环：积木 → TS → 积木结构一致', () => {
    const files = emitTs(PROJECT);
    const source = files[0]?.text ?? '';
    const scripts = parseTs(source);
    assert.equal(scripts.length, 1, '应当解析出一个脚本');
    const script = scripts[0];
    assert.ok(script);
    const parsedBlocks = {...script.blocks};
    // 帽子是顶层；解析器给它的 next 链就是脚本体。
    const parsed = treeOf(parsedBlocks as unknown as Parameters<typeof treeOf>[0]);
    const original = treeOf(PROJECT.targets[0]?.blocks ?? {});
    assert.deepEqual(parsed, original);
});

test('解析失败给出可读错误', () => {
    const source = [
        "import type {TessloRuntime} from './runtime';",
        'export async function greenFlag(rt: TessloRuntime): Promise<void> {',
        '    rt.flyToTheMoon(1);',
        '}'
    ].join('\n');
    assert.throws(() => parseTs(source), (error: unknown) => {
        assert.ok(error instanceof ParseError);
        assert.equal(error.line, 3);
        assert.match(error.message, /不支持的调用/);
        return true;
    });
});

test('回环：重复执行里的让出不产生积木', () => {
    const source = [
        "import type {TessloRuntime} from './runtime';",
        'export async function greenFlag(rt: TessloRuntime): Promise<void> {',
        '    for (let i = 0; i < toNumber(2); i += 1) {',
        '        rt.moveSteps(1);',
        '        await rt.yield();',
        '    }',
        '}'
    ].join('\n');
    const scripts = parseTs(source);
    const script = scripts[0];
    assert.ok(script);
    const blocks = script.blocks;
    const repeat = Object.values(blocks).find(block => block.opcode === 'control_repeat');
    assert.ok(repeat, '应当解析出重复执行');
    const substack = repeat.inputs?.['SUBSTACK'];
    assert.ok(Array.isArray(substack));
    const childId = substack[1] as string;
    assert.equal(blocks[childId]?.opcode, 'motion_movesteps');
    assert.equal(blocks[childId]?.next, null, '没有把 yield 变成积木');
});

test('回环：广播原名、文本拼接、列表与数学函数', () => {
    const project: Sb3Project = {
        targets: [
            {
                name: 'Sprite1',
                blocks: {
                    recv: {
                        opcode: 'event_whenbroadcastreceived', next: 'say', parent: null,
                        inputs: {}, fields: {BROADCAST_OPTION: ['开始 游戏', 'b1']}, topLevel: true
                    },
                    say: {
                        opcode: 'looks_say', next: null, parent: 'recv',
                        inputs: {MESSAGE: [3, 'join']}, fields: {}
                    },
                    join: {
                        opcode: 'operator_join', next: null, parent: 'say',
                        inputs: {STRING1: [1, [10, '分数']], STRING2: [3, 'item']}, fields: {}
                    },
                    item: {
                        opcode: 'data_itemoflist', next: null, parent: 'join',
                        inputs: {INDEX: [1, [4, '1']]}, fields: {LIST: ['l1', 'l1']}
                    },
                    flag: {
                        opcode: 'event_whenflagclicked', next: 'setSqrt', parent: null,
                        inputs: {}, fields: {}, topLevel: true
                    },
                    setSqrt: {
                        opcode: 'data_setvariableto', next: null, parent: 'flag',
                        inputs: {VALUE: [3, 'sqrt']}, fields: {VARIABLE: ['结果', 'v2']}
                    },
                    sqrt: {
                        opcode: 'operator_mathop', next: null, parent: 'setSqrt',
                        inputs: {NUM: [3, [12, 'x', 'x'], [4, '0']]},
                        fields: {OPERATOR: ['sqrt', null]}
                    }
                }
            }
        ]
    };
    const source = emitTs(project)[0]?.text ?? '';
    assert.match(source, /rt\.join\("分数", rt\.lists\.item\("l1", 1\)\)/);
    assert.match(source, /Math\.sqrt\(toNumber\(rt\.variables\.get\("x"\)\)\)/);
    assert.match(source, /当接收到广播「开始 游戏」/);
    const scripts = parseTs(source);
    assert.equal(scripts.length, 2, '应当解析出两段脚本');
    const merged: Record<string, unknown> = {};
    for (const script of scripts) {
        Object.assign(merged, script.blocks);
    }
    const parsed = treeOf(merged as unknown as BlockMap);
    const original = treeOf(project.targets[0]?.blocks ?? {});
    assert.deepEqual(parsed, original, '广播原名与报告器结构都应还原');
});

// 生成物里的块 ID 注释每次不同；定点比较时去掉。
const stripIds = (text: string): string => text.replace(/\/\/ [A-Za-z0-9_-]+ /g, '// ');

// 把解析出的积木重新生成，检查"生成 → 解析 → 再生成"稳定。
const fixedPoint = (name: string, blocks: Record<string, unknown>): string => {
    const files = emitTs({targets: [{name, blocks: blocks as never}]});
    return files[0]?.text ?? '';
};

test('定点：生成 → 解析 → 再生成，文本稳定（去掉块 ID）', async () => {
    let covered = 0;
    for (const [index, testCase] of CASES.entries()) {
        const project = (await patchedProject(testCase)) as unknown as Sb3Project;
        const first = emitTs(project);
        if (first.some(file => file.text.includes('TODO'))) {
            // 未支持的积木会变成 TODO 注释（目标位置等），解析器不认：这一轮跳过。
            continue;
        }
        for (const file of first) {
            const scripts = parseTs(file.text);
            const merged: Record<string, unknown> = {};
            for (const script of scripts) {
                Object.assign(merged, script.blocks);
            }
            const targetName = file.name.replace(/\.ts$/, '');
            const again = fixedPoint(targetName, merged);
            assert.equal(
                stripIds(again),
                stripIds(file.text),
                `用例 ${index}（${testCase.name}）重新生成后文本不一致`
            );
        }
        covered += 1;
    }
    assert.ok(covered >= 5, `应当覆盖至少 5 个全支持用例，实际 ${covered}`);
    console.log(`定点覆盖：${covered}/${CASES.length} 个用例`);
});

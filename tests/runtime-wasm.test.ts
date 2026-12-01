// wasm 通路（P3 阶段 R4）：核心以 wasm32 交付，Node 里用二进制帧读出状态。
//
// 这一条验"能加载、能跑、能取帧、帧能解码"，不验渲染与 GUI。
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {CoreSession, FRAME_VERSION} from '../packages/runtime/src/index.ts';
import {SoundWasm} from '../apps/ui/src/editor/sound/audio-wasm.ts';

const repoRoot: string = dirname(dirname(fileURLToPath(import.meta.url)));
const wasmPath: string = join(
    repoRoot,
    'packages',
    'target',
    'wasm32-unknown-unknown',
    'release',
    'tesslo_engine.wasm'
);

if (!existsSync(wasmPath)) {
    throw new Error(
        `缺少 wasm 产物：${wasmPath}\n` +
            '请先执行 `pnpm build:core-wasm`（需要 rustup target wasm32-unknown-unknown）。'
    );
}

const PROJECT = JSON.stringify({
    targets: [
        {
            isStage: true,
            name: 'Stage',
            id: 'stage',
            variables: {g1: ['全局', 0]},
            lists: {},
            blocks: {},
            currentCostume: 0,
            volume: 100,
            layerOrder: 0
        },
        {
            isStage: false,
            name: 'Sprite1',
            id: 'sprite1',
            x: 0,
            y: 0,
            direction: 90,
            size: 100,
            visible: true,
            currentCostume: 0,
            volume: 100,
            layerOrder: 1,
            costumes: [
                {name: 'costume1', md5ext: 'abc.svg', rotationCenterX: 0, rotationCenterY: 0}
            ],
            blocks: {
                hat: {
                    opcode: 'event_whenflagclicked',
                    next: 'set',
                    parent: null,
                    inputs: {},
                    fields: {},
                    topLevel: true
                },
                set: {
                    opcode: 'data_setvariableto',
                    next: 'move',
                    parent: 'hat',
                    inputs: {VALUE: [1, [4, '7']]},
                    fields: {VARIABLE: ['全局', 'g1']}
                },
                move: {
                    opcode: 'motion_movesteps',
                    next: null,
                    parent: 'set',
                    inputs: {STEPS: [1, [4, '10']]},
                    fields: {}
                }
            }
        }
    ]
});

// 生成一条 N 块的直线脚本，用来量 wasm 侧的原语吞吐。
const chainProject = (blocks: number): string => {
    const chain: Record<string, unknown> = {
        hat: {
            opcode: 'event_whenflagclicked',
            next: 'b0',
            parent: null,
            inputs: {},
            fields: {},
            topLevel: true
        }
    };
    for (let index = 0; index < blocks; index += 1) {
        chain[`b${index}`] = {
            opcode: 'motion_changexby',
            next: index + 1 < blocks ? `b${index + 1}` : null,
            parent: index === 0 ? 'hat' : `b${index - 1}`,
            inputs: {DX: [1, [4, '1']]},
            fields: {}
        };
    }
    return JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                visible: true,
                currentCostume: 0,
                volume: 100,
                layerOrder: 1,
                blocks: chain
            }
        ]
    });
};

test('wasm 通路：加载项目 → 绿旗 → 推进一拍 → 解码二进制帧', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    assert.equal(session.version, 1, 'ABI 版本应为 1');

    session.loadProject(PROJECT);
    session.registerSkin('abc.svg', {
        id: 7,
        width: 100,
        height: 100,
        rotationX: 50,
        rotationY: 50,
        resolution: 1
    });
    session.greenFlag();
    session.tick(0);

    const frame = session.frame();
    assert.equal(frame.version, FRAME_VERSION);
    assert.equal(frame.targets.length, 2);
    const sprite = frame.targets.find(target => target.id === 'sprite1');
    assert.ok(sprite, '帧里应当有角色');
    assert.equal(sprite.x, 10, '移动 10 步后 X 应为 10');
    assert.equal(sprite.visible, true);
    assert.equal(sprite.isClone, false);
    assert.equal(sprite.costumeMd5, 'abc.svg', '帧里应当带当前造型的素材键');
    const stage = frame.targets.find(target => target.id === 'stage');
    assert.equal(stage?.variables['g1'], '7', '舞台变量应当被脚本改写');

    // 渲染器在核心里：显示列表由 Rust 生成，命中测试也在 Rust 侧。
    const ops = session.renderOps();
    assert.equal(ops.length, 1, '没有舞台造型时只画角色');
    assert.equal(ops[0]?.targetId, 'sprite1');
    assert.equal(ops[0]?.skin, 7);
    assert.equal(ops[0]?.x, 10);
    assert.equal(session.hitTest(10, 0), 'sprite1');
    assert.equal(session.hitTest(300, 300), 'stage', '未命中角色时回退到舞台');

    // 积木布局也在 Rust：只读工作区拿显示列表。
    const project = JSON.parse(PROJECT) as {
        targets: Array<{id?: string; blocks?: Record<string, unknown>}>;
    };
    const spriteBlocks = project.targets.find(target => target.id === 'sprite1')?.blocks ?? {};
    const elements = session.layoutBlocks(JSON.stringify(spriteBlocks));
    assert.ok(elements.some(element => element.kind === 'text' && element.text.includes('移动')));
    assert.ok(elements.some(element => element.kind === 'slot' && element.text === '10'));
});

test('wasm 吞吐：5 万步直线脚本的单拍耗时', async () => {
    const blocks = 50_000;
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(chainProject(blocks));
    session.greenFlag();

    const started = performance.now();
    session.tick(0);
    const elapsedMs = performance.now() - started;

    assert.equal(session.steps(), blocks, '应当执行完全部积木');
    // 宽松上限：只拦"数量级不对"，不把机器抖动写进测试。
    assert.ok(elapsedMs < 500, `5 万步耗时过长：${elapsedMs.toFixed(1)}ms`);
    console.log(`wasm 吞吐：${blocks} 步 / ${elapsedMs.toFixed(1)}ms`);
});

test('询问并等待：宿主作答后线程继续', async () => {
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                visible: true,
                currentCostume: 0,
                volume: 100,
                layerOrder: 1,
                variables: {v: ['v', '']},
                costumes: [{name: 'c1', md5ext: 'a.svg', rotationCenterX: 0, rotationCenterY: 0}],
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'ask',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    ask: {
                        opcode: 'sensing_askandwait',
                        next: 'set',
                        parent: 'hat',
                        inputs: {QUESTION: [1, [10, '名字？']]},
                        fields: {}
                    },
                    set: {
                        opcode: 'data_setvariableto',
                        next: null,
                        parent: 'ask',
                        inputs: {VALUE: [3, 'rep']},
                        fields: {VARIABLE: ['v', 'v']}
                    },
                    rep: {
                        opcode: 'sensing_answer',
                        next: null,
                        parent: 'set',
                        inputs: {},
                        fields: {}
                    }
                }
            }
        ]
    });
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(project);
    session.greenFlag();
    session.tick(0);
    const firstFrame = session.frame();
    const before = firstFrame.targets.find(target => target.id === 'sprite1');
    assert.equal(before?.variables['v'], '', '没有回答前不该继续');
    const waiting = firstFrame.threads.find(thread => thread.targetId === 'sprite1');
    assert.ok(waiting, '等待回答时线程应当还在');
    assert.equal(waiting?.glowBlock, 'ask', '线程的当前块应当是询问积木');

    session.setAnswer('小明');
    session.tick(20);
    const after = session.frame().targets.find(target => target.id === 'sprite1');
    assert.equal(after?.variables['v'], '小明', '作答后应当把回答写进变量');
});

test('询问并等待：空回答也应当唤醒线程', async () => {
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                visible: true,
                currentCostume: 0,
                volume: 100,
                layerOrder: 1,
                variables: {v: ['v', '']},
                costumes: [{name: 'c1', md5ext: 'a.svg', rotationCenterX: 0, rotationCenterY: 0}],
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'ask',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    ask: {
                        opcode: 'sensing_askandwait',
                        next: 'set',
                        parent: 'hat',
                        inputs: {QUESTION: [1, [10, '名字？']]},
                        fields: {}
                    },
                    set: {
                        opcode: 'data_setvariableto',
                        next: null,
                        parent: 'ask',
                        inputs: {VALUE: [3, 'rep']},
                        fields: {VARIABLE: ['v', 'v']}
                    },
                    rep: {
                        opcode: 'sensing_answer',
                        next: null,
                        parent: 'set',
                        inputs: {},
                        fields: {}
                    }
                }
            }
        ]
    });
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(project);
    session.greenFlag();
    session.tick(0);
    assert.ok(session.askQuestion(), '询问应当处于等待状态');

    // 空串作答：覆盖层关闭、线程继续（变量保持空串）。
    session.setAnswer('');
    session.tick(20);
    assert.equal(session.askQuestion(), null, '空回答后问题应当清除');
    const target = session.frame().targets.find(item => item.id === 'sprite1');
    assert.equal(target?.variables['v'], '', '空回答写进变量仍是空串');
    assert.equal(session.frame().threads.length, 0, '脚本应当执行完毕');
});

test('wasm 通路：说…秒气泡写进帧（sb3 TEXT 与编辑器 MESSAGE 两种输入名）', async () => {
    const makeProject = (textInputName: 'TEXT' | 'MESSAGE'): string =>
        JSON.stringify({
            targets: [
                {
                    isStage: true,
                    name: 'Stage',
                    id: 'stage',
                    blocks: {},
                    currentCostume: 0,
                    volume: 100,
                    layerOrder: 0
                },
                {
                    isStage: false,
                    name: 'Sprite1',
                    id: 'sprite1',
                    x: 0,
                    y: 0,
                    direction: 90,
                    size: 100,
                    visible: true,
                    currentCostume: 0,
                    volume: 100,
                    layerOrder: 1,
                    costumes: [
                        {name: 'c1', md5ext: 'a.svg', rotationCenterX: 0, rotationCenterY: 0}
                    ],
                    blocks: {
                        hat: {
                            opcode: 'event_whenflagclicked',
                            next: 'say',
                            parent: null,
                            inputs: {},
                            fields: {},
                            topLevel: true
                        },
                        say: {
                            opcode: 'looks_sayforsecs',
                            next: null,
                            parent: 'hat',
                            inputs: {[textInputName]: [1, [10, '嗨']], SECS: [1, [4, '5']]},
                            fields: {}
                        }
                    }
                }
            ]
        });
    for (const inputName of ['TEXT', 'MESSAGE'] as const) {
        const session = await CoreSession.create(readFileSync(wasmPath));
        session.loadProject(makeProject(inputName));
        session.greenFlag();
        session.tick(0);
        const sprite = session.frame().targets.find(target => target.id === 'sprite1');
        assert.equal(sprite?.say, '嗨', `${inputName} 输入名的气泡文本应当进帧`);
        session.stopAll();
    }
});

test('wasm 通路：重复执行是开放 C 形（无底栏），重复执行 10 次仍有底栏', async () => {
    const makeProject = (opcode: string): string =>
        JSON.stringify({
            targets: [
                {
                    isStage: true,
                    name: 'Stage',
                    id: 'stage',
                    blocks: {},
                    currentCostume: 0,
                    volume: 100,
                    layerOrder: 0
                },
                {
                    isStage: false,
                    name: 'Sprite1',
                    id: 'sprite1',
                    x: 0,
                    y: 0,
                    direction: 90,
                    size: 100,
                    visible: true,
                    currentCostume: 0,
                    volume: 100,
                    layerOrder: 1,
                    costumes: [
                        {name: 'c1', md5ext: 'a.svg', rotationCenterX: 0, rotationCenterY: 0}
                    ],
                    blocks: {
                        loop: {
                            opcode,
                            next: null,
                            parent: null,
                            topLevel: true,
                            x: 0,
                            y: 0,
                            inputs: {TIMES: [1, [4, '10']], SUBSTACK: [2, 'move']},
                            fields: {}
                        },
                        move: {
                            opcode: 'motion_movesteps',
                            next: null,
                            parent: 'loop',
                            inputs: {STEPS: [1, [4, '5']]},
                            fields: {}
                        }
                    }
                }
            ]
        });
    const session = await CoreSession.create(readFileSync(wasmPath));
    const FOOTER_HEIGHT = 16; // C_FOOTER（packages/blocks）
    const BEAM_WIDTH = 16; // BEAM_WIDTH（packages/blocks）
    for (const [opcode, hasFooter] of [
        ['control_forever', false],
        ['control_repeat', true]
    ] as const) {
        const spriteBlocks: unknown = (
            JSON.parse(makeProject(opcode)) as {
                targets: Array<{blocks?: unknown}>;
            }
        ).targets[1]?.blocks;
        const elements = session.layoutBlocks(JSON.stringify(spriteBlocks));
        const footers = elements.filter(
            element =>
                element.kind === 'block' &&
                element.h === FOOTER_HEIGHT &&
                element.blockId === 'loop'
        );
        assert.equal(
            footers.length > 0,
            hasFooter,
            `${opcode} 的底栏应为 ${hasFooter ? '有' : '无'}`
        );
        const beam = elements.find(element => element.kind === 'c-open-foot');
        if (opcode === 'control_forever') {
            assert.ok(beam, '重复执行应有竖梁收尾元素');
            assert.equal(beam.w, BEAM_WIDTH, '竖梁收尾宽度应等于竖梁宽');
            assert.equal(beam.y, 40, '竖梁收尾应从头部底下开始');
            assert.ok(
                !elements.some(
                    element => element.kind === 'next-connector' && element.blockId === 'loop'
                ),
                '重复执行底部不应有连接点'
            );
        } else {
            assert.equal(beam, undefined, '重复执行 10 次不应有竖梁收尾元素');
        }
        // 两种 C 形块的循环体子块定位一致。
        const body = elements.find(element => element.kind === 'block' && element.y === 40);
        assert.ok(body, '循环体子块缺失');
        assert.equal(body.x, BEAM_WIDTH, '循环体子块应缩进竖梁宽');
    }
});

test('wasm 通路：调色板同款“说…秒”（TEXT）能出槽位且气泡进帧', async () => {
    // 与 EditorView.vue 调色板定义一致：文本输入名是官方的 TEXT。
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                visible: true,
                currentCostume: 0,
                volume: 100,
                layerOrder: 1,
                costumes: [{name: 'c1', md5ext: 'a.svg', rotationCenterX: 0, rotationCenterY: 0}],
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'say',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    say: {
                        opcode: 'looks_sayforsecs',
                        next: null,
                        parent: 'hat',
                        inputs: {TEXT: [1, [10, '你好！']], SECS: [1, [4, '2']]},
                        fields: {}
                    }
                }
            }
        ]
    });
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(project);

    // 布局：TEXT 槽位应当带出“你好！”，秒数槽位带出“2”。
    const spriteBlocks = JSON.parse(project).targets.find(
        (target: {id?: string}) => target.id === 'sprite1'
    ).blocks;
    const elements = session.layoutBlocks(JSON.stringify(spriteBlocks));
    const slots = elements.filter(element => element.kind === 'slot' && element.blockId === 'say');
    assert.deepEqual(
        slots.map(slot => [slot.input, slot.text]),
        [
            ['TEXT', '你好！'],
            ['SECS', '2']
        ],
        '调色板同款积木的槽位应当按 TEXT 输出名带出文本'
    );

    // 运行：气泡文本进帧。
    session.greenFlag();
    session.tick(0);
    const sprite = session.frame().targets.find(target => target.id === 'sprite1');
    assert.equal(sprite?.say, '你好！', 'TEXT 输入的气泡文本应当进帧');
});

test('扩展宿主：wasm 导入回调把未知 opcode 交给 JS', async () => {
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                visible: true,
                currentCostume: 0,
                volume: 100,
                layerOrder: 1,
                variables: {num: ['num', 0], text: ['text', '']},
                costumes: [{name: 'c1', md5ext: 'a.svg', rotationCenterX: 0, rotationCenterY: 0}],
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'setNum',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    setNum: {
                        opcode: 'data_setvariableto',
                        next: 'setText',
                        parent: 'hat',
                        inputs: {VALUE: [3, 'sum']},
                        fields: {VARIABLE: ['num', 'num']}
                    },
                    sum: {
                        opcode: 'fake_add',
                        next: null,
                        parent: 'setNum',
                        inputs: {A: [1, [4, '20']], B: [1, [4, '22']]},
                        fields: {}
                    },
                    setText: {
                        opcode: 'data_setvariableto',
                        next: 'shout',
                        parent: 'setNum',
                        inputs: {VALUE: [3, 'name']},
                        fields: {VARIABLE: ['text', 'text']}
                    },
                    name: {
                        opcode: 'fake_name',
                        next: null,
                        parent: 'setText',
                        inputs: {},
                        fields: {}
                    },
                    shout: {
                        opcode: 'fake_shout',
                        next: null,
                        parent: 'setText',
                        inputs: {WHAT: [1, [10, 'hi']]},
                        fields: {}
                    }
                }
            }
        ]
    });
    const calls: Array<{opcode: string; args: Record<string, unknown>}> = [];
    const session = await CoreSession.create(readFileSync(wasmPath), {
        host: {
            call: (opcode, args) => {
                calls.push({opcode, args});
                if (opcode === 'fake_add') {
                    return Number(args['A']) + Number(args['B']);
                }
                if (opcode === 'fake_name') {
                    return '来自 JS';
                }
                if (opcode === 'fake_shout') {
                    return true;
                }
                return undefined;
            }
        }
    });
    session.loadProject(project);
    session.greenFlag();
    session.tick(0);

    const sprite = session.frame().targets.find(target => target.id === 'sprite1');
    assert.equal(sprite?.variables['num'], '42', '表达式结果应当回到核心');
    assert.equal(sprite?.variables['text'], '来自 JS', '字符串结果应当回到核心');
    assert.deepEqual(
        calls.map(entry => entry.opcode),
        ['fake_add', 'fake_name', 'fake_shout'],
        '三次扩展调用都应当到 JS'
    );
    assert.deepEqual(calls[0]?.args, {A: 20, B: 22}, '实参应当按名字与类型传过去');
});

test('点击帽子：宿主注入点击后脚本运行', async () => {
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                visible: true,
                currentCostume: 0,
                volume: 100,
                layerOrder: 1,
                variables: {hits: ['hits', 0]},
                costumes: [{name: 'c1', md5ext: 'a.svg', rotationCenterX: 0, rotationCenterY: 0}],
                blocks: {
                    hat: {
                        opcode: 'event_whenthisspriteclicked',
                        next: 'add',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    add: {
                        opcode: 'data_changevariableby',
                        next: null,
                        parent: 'hat',
                        inputs: {VALUE: [1, [4, '1']]},
                        fields: {VARIABLE: ['hits', 'hits']}
                    }
                }
            }
        ]
    });
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(project);
    session.greenFlag();
    session.tick(0);
    const before = session.frame().targets.find(target => target.id === 'sprite1');
    assert.equal(before?.variables['hits'], '0', '没点之前不该跑');

    session.click('sprite1');
    session.tick(20);
    const after = session.frame().targets.find(target => target.id === 'sprite1');
    assert.equal(after?.variables['hits'], '1', '点击后应当跑一次点击帽子');
});

test('wasm 通过 Rust 音频引擎解码 WAV', async () => {
    const samples = [0, 16384];
    const dataLength = samples.length * 2;
    const bytes = new Uint8Array(44 + dataLength);
    const view = new DataView(bytes.buffer);
    const ascii = (offset: number, text: string): void => {
        for (let index = 0; index < text.length; index += 1) {
            view.setUint8(offset + index, text.charCodeAt(index));
        }
    };
    ascii(0, 'RIFF');
    view.setUint32(4, 36 + dataLength, true);
    ascii(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, 48_000, true);
    view.setUint32(28, 96_000, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    ascii(36, 'data');
    view.setUint32(40, dataLength, true);
    samples.forEach((sample, index) => view.setInt16(44 + index * 2, sample, true));

    const session = await CoreSession.create(readFileSync(wasmPath));
    const decoded = session.decodeWav(bytes);
    assert.notEqual(decoded, null);
    assert.equal(decoded?.sampleRate, 48_000);
    assert.equal(decoded?.channels, 1);
    assert.equal(decoded?.frames, 2);
    assert.ok(Math.abs((decoded?.samples[1] ?? 0) - 0.5) < 1e-4, '第二个采样应为 0.5');
    assert.equal(session.decodeWav(new Uint8Array([1, 2, 3])), null, '非 WAV 应失败');
});

test('wasm 画板：画线并取像素', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    assert.equal(session.paintNew(8, 8), true);
    session.paintLine(0, 4, 7, 4, 1, 0xff0000ff);
    const pixels = session.paintPixels();
    assert.notEqual(pixels, null);
    const index = (4 * 8 + 4) * 4;
    assert.deepEqual([...(pixels?.data.slice(index, index + 4) ?? [])], [255, 0, 0, 255]);
    session.paintClear();
    const cleared = session.paintPixels();
    assert.deepEqual([...(cleared?.data.slice(index, index + 4) ?? [])], [0, 0, 0, 0]);
});

test('wasm 画板：吸管读像素', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    assert.equal(session.paintNew(8, 8), true);
    session.paintRect(0, 0, 2, 1, 0x00ff00ff);
    assert.equal(session.paintPixel(1, 0), 0x00ff00ff, '命中绿色像素');
    assert.equal(session.paintPixel(5, 5), 0, '透明像素返回 0');
    assert.equal(session.paintPixel(99, 99), 0, '越界返回 0');
});

test('wasm 画板：选区平移与擦除', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    assert.equal(session.paintNew(8, 8), true);
    session.paintRect(0, 0, 2, 1, 0xff0000ff);
    session.paintMark();
    session.paintMoveRegion(0, 0, 2, 1, 4, 3);
    assert.equal(session.paintPixel(0, 0), 0, '原位应清空');
    assert.equal(session.paintPixel(4, 3), 0xff0000ff, '像素应平移到新位置');
    // 拖拽开始只 mark 一次，撤销应整体回到移动前。
    assert.equal(session.paintUndo(), true, '撤销选区移动');
    assert.equal(session.paintPixel(0, 0), 0xff0000ff, '撤销后像素回到原位');
    session.paintMark();
    session.paintEraseRegion(0, 0, 2, 1);
    assert.equal(session.paintPixel(0, 0), 0, '区域应被擦除');
    assert.equal(session.paintUndo(), true, '撤销擦除');
    assert.equal(session.paintPixel(0, 0), 0xff0000ff, '撤销后像素恢复');
});

test('wasm 通路：原地补丁角色位置且不重置步数', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(PROJECT);
    session.registerSkin('abc.svg', {
        id: 7,
        width: 100,
        height: 100,
        rotationX: 50,
        rotationY: 50,
        resolution: 1
    });
    session.greenFlag();
    session.tick(0);
    const before = session.frame();
    assert.equal(session.patchPosition('sprite1', 42, -7), true);
    const after = session.frame();
    const sprite = after.targets.find(target => target.id === 'sprite1');
    assert.ok(sprite);
    assert.equal(sprite.x, 42);
    assert.equal(sprite.y, -7);
    assert.equal(sprite.steps, before.targets.find(target => target.id === 'sprite1')?.steps);
});

test('wasm 通路：原地补丁大小/显示且不重置步数', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(PROJECT);
    session.registerSkin('abc.svg', {
        id: 7,
        width: 100,
        height: 100,
        rotationX: 50,
        rotationY: 50,
        resolution: 1
    });
    session.greenFlag();
    session.tick(0);
    assert.equal(session.patchTarget('sprite1', 'size', 50), true);
    assert.equal(session.patchTarget('sprite1', 'visible', 0), true);
    const sprite = session.frame().targets.find(target => target.id === 'sprite1');
    assert.ok(sprite);
    assert.equal(sprite.size, 50);
    assert.equal(sprite.visible, false);
});

test('wasm 通路：监视器滑杆设置变量', async () => {
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                blocks: {},
                variables: {v: ['分数', 0]},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                visible: true,
                currentCostume: 0,
                volume: 100,
                layerOrder: 1,
                blocks: {}
            }
        ]
    });
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(project);
    assert.equal(session.setVariable('v', 42), true);
    const stage = session.frame().targets.find(target => target.id === 'stage');
    assert.ok(stage);
    assert.equal(stage.variables['v'], '42');
    assert.equal(session.setVariable('missing', 1), false);
});

test('wasm 通路：询问问题、回答后继续', async () => {
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                x: 0,
                y: 0,
                direction: 90,
                size: 100,
                visible: true,
                currentCostume: 0,
                volume: 100,
                layerOrder: 1,
                variables: {v: ['v', '']},
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'ask',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    ask: {
                        opcode: 'sensing_askandwait',
                        next: 'set',
                        parent: 'hat',
                        inputs: {QUESTION: [1, [10, '名字？']]},
                        fields: {}
                    },
                    set: {
                        opcode: 'data_setvariableto',
                        next: null,
                        parent: 'ask',
                        inputs: {VALUE: [3, 'rep']},
                        fields: {VARIABLE: ['v', 'v']}
                    },
                    rep: {
                        opcode: 'sensing_answer',
                        next: null,
                        parent: 'set',
                        inputs: {},
                        fields: {}
                    }
                }
            }
        ]
    });
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(project);
    session.greenFlag();
    session.tick(0);
    assert.equal(session.askQuestion(), '名字？');
    session.setAnswer('小明');
    session.tick(0);
    const sprite = session.frame().targets.find(target => target.id === 'sprite1');
    assert.ok(sprite);
    assert.equal(sprite.variables['v'], '小明');
    assert.equal(session.askQuestion(), null);
});

test('wasm 通路：原地切换旋转方式且不重置步数', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(PROJECT);
    session.registerSkin('abc.svg', {
        id: 7,
        width: 100,
        height: 100,
        rotationX: 50,
        rotationY: 50,
        resolution: 1
    });
    session.greenFlag();
    session.tick(0);
    const before = session.frame();
    assert.equal(session.patchRotationStyle('sprite1', "don't rotate"), true);
    const sprite = session.frame().targets.find(target => target.id === 'sprite1');
    assert.ok(sprite);
    assert.equal(sprite.rotationStyle, "don't rotate");
    assert.equal(sprite.steps, before.targets.find(target => target.id === 'sprite1')?.steps);
    assert.equal(session.patchRotationStyle('sprite1', 'invalid'), false);
});

test('wasm 通路：原地切换造型且不重置步数', async () => {
    const project = JSON.parse(PROJECT) as {
        targets: Array<{costumes?: Array<Record<string, unknown>>}>;
    };
    project.targets[1]?.costumes?.push({
        name: 'costume2',
        md5ext: 'def.svg',
        rotationCenterX: 0,
        rotationCenterY: 0
    });
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(JSON.stringify(project));
    session.registerSkin('abc.svg', {
        id: 7,
        width: 100,
        height: 100,
        rotationX: 50,
        rotationY: 50,
        resolution: 1
    });
    session.registerSkin('def.svg', {
        id: 8,
        width: 100,
        height: 100,
        rotationX: 50,
        rotationY: 50,
        resolution: 1
    });
    session.greenFlag();
    session.tick(0);
    assert.equal(session.patchTarget('sprite1', 'costume', 1), true);
    const sprite = session.frame().targets.find(target => target.id === 'sprite1');
    assert.ok(sprite);
    assert.equal(sprite.costumeMd5, 'def.svg');
});

test('wasm 通路：舞台背景切换走原位补丁', async () => {
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                variables: {},
                lists: {},
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0,
                costumes: [
                    {name: 'b1', md5ext: 'b1.svg', rotationCenterX: 240, rotationCenterY: 180},
                    {name: 'b2', md5ext: 'b2.svg', rotationCenterX: 240, rotationCenterY: 180}
                ]
            }
        ]
    });
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(project);
    session.registerSkin('b1.svg', {
        id: 1,
        width: 480,
        height: 360,
        rotationX: 240,
        rotationY: 180,
        resolution: 1
    });
    session.registerSkin('b2.svg', {
        id: 2,
        width: 480,
        height: 360,
        rotationX: 240,
        rotationY: 180,
        resolution: 1
    });
    assert.equal(session.patchTarget('stage', 'costume', 1), true);
    const stage = session.frame().targets.find(target => target.id === 'stage');
    assert.ok(stage);
    assert.equal(stage.costumeMd5, 'b2.svg');
});

test('声音编辑 wasm：反向 → 编码 → 再解码首样本等于原末样本', async () => {
    const editor = SoundWasm.create(readFileSync(wasmPath));
    assert.ok(editor, '核心 wasm 应可实例化');
    const original = new Float32Array([0.125, -0.5, 0.75, -0.875]);
    const reversed = editor.effect(0, {sampleRate: 48_000, channels: 1, samples: original}, 0, 1);
    assert.ok(reversed, '反向应成功');
    assert.deepEqual([...(reversed?.samples ?? [])], [-0.875, 0.75, -0.5, 0.125], '采样应镜像');
    const wav = editor.encodeWav({
        sampleRate: 48_000,
        channels: 1,
        samples: reversed?.samples ?? []
    });
    assert.ok(wav, '编码应成功');
    const session = await CoreSession.create(readFileSync(wasmPath));
    const decoded = session.decodeWav(new Uint8Array(wav ?? []));
    assert.ok(decoded, '编码结果应可被 Rust 解码');
    assert.equal(decoded?.sampleRate, 48_000);
    assert.equal(decoded?.channels, 1);
    assert.equal(decoded?.frames, 4);
    assert.ok(Math.abs((decoded?.samples[0] ?? 0) - -0.875) < 1e-4, '解码后首样本应等于原末样本');
    assert.ok(Math.abs((decoded?.samples[3] ?? 0) - 0.125) < 1e-4, '解码后末样本应等于原首样本');
});

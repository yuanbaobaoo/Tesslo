// wasm 通路（P3 阶段 R4）：核心以 wasm32 交付，Node 里用二进制帧读出状态。
//
// 这一条验"能加载、能跑、能取帧、帧能解码"，不验渲染与 GUI。
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {CoreSession, FRAME_VERSION} from '../apps/ui/src/engine/index.ts';
import {SoundWasm} from '../apps/ui/src/editor/sound/audio-wasm.ts';

const repoRoot: string = dirname(dirname(fileURLToPath(import.meta.url)));
const wasmPath: string = join(
    repoRoot,
    'core',
    'target',
    'wasm32-unknown-unknown',
    'release',
    'tesslo_core.wasm'
);

if (!existsSync(wasmPath)) {
    throw new Error(
        `缺少 wasm 产物：${wasmPath}\n` +
            '请先执行 `pnpm build:ui`（需要 rustup target wasm32-unknown-unknown）。'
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

test('wasm 通路：重复执行与重复执行 10 次都有底栏，重复执行无底部凸榫无尾部连接点', async () => {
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
    const BEAM_WIDTH = 16; // 内腔左竖梁宽（上游 zelos `BEAM_WIDTH`）
    for (const [opcode, shape] of [
        ['control_forever', 'c-end'],
        ['control_repeat', 'c']
    ] as const) {
        const spriteBlocks: unknown = (
            JSON.parse(makeProject(opcode)) as {
                targets: Array<{blocks?: unknown}>;
            }
        ).targets[1]?.blocks;
        const elements = session.layoutBlocks(JSON.stringify(spriteBlocks));
        const loop = elements.find(
            element => element.kind === 'block' && element.blockId === 'loop'
        );
        assert.ok(loop, `${opcode} 的积木本体缺失`);
        // 轮廓形状：重复执行是 c-end（上游 `shape_end`：有底栏、无底部凸榫），
        // 重复执行 10 次是 c（有底栏、有底部凸榫）。
        assert.equal(loop.shape, shape, `${opcode} 的轮廓形状`);
        assert.equal(loop.cavities.length, 1, 'C 形块应有一个内腔');
        // 开放 C 形（Rust `Shape::COpen`）当前无使用者，不应有竖梁收尾元素。
        assert.equal(
            elements.find(element => element.kind === 'c-open-foot'),
            undefined,
            `${opcode} 不应有开放 C 形竖梁收尾元素`
        );
        // 底栏：内腔下沿到块底之间的全宽横条；尾部图片字段落在底栏内的一条
        // 哑输入行上（不占满整条底栏）。
        const cavity = loop.cavities[0];
        assert.ok(cavity, `${opcode} 的内腔缺失`);
        assert.equal(loop.h - (cavity.y + cavity.h), 32, '底栏厚应为 32');
        const tailImage = elements.find(
            element => element.kind === 'image-field' && element.blockId === 'loop'
        );
        assert.ok(tailImage, `${opcode} 的尾部图标缺失`);
        assert.equal(tailImage.text, 'repeat', '尾部图标应是 repeat');
        // 上游几何：图片字段上报的字段高 = 图像高 + `FieldImage.Y_PADDING`(=1)，
        // 绘制时图像顶 = 行中线 − 字段高 / 2（上游
        // `core/renderers/common/drawer.ts`），输入行的行中线 =
        // `row.yPos + row.height / 2`。尾部图片所在的哑输入行是「非首行 +
        // 行内只有单个 FieldImage」⇒ 上游 zelos `finalizeVerticalAlignment_()`
        // 把上下间隔行各收紧 `SMALL_PADDING`(=4)、行高收紧 `MEDIUM_PADDING`(=8)：
        // 行顶 = 腔底沿 + 4、行高 = 哑输入下限 32 − 8 = 24 ⇒ 行中线 = 腔底沿 + 16。
        // 于是图像顶 = 腔底沿 + 16 − 12.5 = 腔底沿 + 3.5、图像底 = 块底沿 − 4.5。
        assert.equal(tailImage.y, cavity.y + cavity.h + 3.5, '尾部图标顶离底栏上沿 3.5 内在');
        assert.equal(tailImage.y + tailImage.h, loop.h - 4.5, '尾部图标底离块底 4.5 内在');
        // 尾部连接点：重复执行没有（上游 `setPreviousStatement(true, null)` 不设 next），
        // 重复执行 10 次有。
        const tail = elements.find(
            element => element.kind === 'next-connector' && element.blockId === 'loop'
        );
        if (opcode === 'control_forever') {
            assert.equal(tail, undefined, '重复执行底部不应有连接点');
        } else {
            assert.ok(tail, '重复执行 10 次底部应有连接点');
            assert.equal(tail.y, loop.h, '尾部连接点应贴在块底');
        }
        // 两种 C 形块的循环体子块定位一致。
        const body = elements.find(
            element => element.kind === 'block' && element.blockId === 'move'
        );
        assert.ok(body, '循环体子块缺失');
        assert.equal(body.x, BEAM_WIDTH, '循环体子块应缩进竖梁宽');
        assert.equal(body.y, 48, '循环体子块应从头部底下开始');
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

test('音乐扩展 wasm：击打鼓的帧带 music 命令与 tempo（v11）', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                tempo: 60,
                blocks: {},
                currentCostume: 0,
                volume: 100,
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                volume: 60,
                currentCostume: 0,
                layerOrder: 1,
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'drum',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    drum: {
                        opcode: 'music_playDrumForBeats',
                        next: 'note',
                        parent: 'hat',
                        inputs: {DRUM: [1, 'menu'], BEATS: [1, [4, '0.25']]},
                        fields: {}
                    },
                    menu: {
                        opcode: 'music_menu_DRUM',
                        next: null,
                        parent: 'drum',
                        inputs: {},
                        fields: {DRUM: ['1']},
                        shadow: true
                    },
                    note: {
                        opcode: 'music_playNoteForBeats',
                        next: null,
                        parent: 'drum',
                        inputs: {NOTE: [1, 'nshadow'], BEATS: [1, [4, '0.25']]},
                        fields: {}
                    },
                    nshadow: {
                        opcode: 'note',
                        next: null,
                        parent: 'note',
                        inputs: {},
                        fields: {NOTE: [80]},
                        shadow: true
                    }
                }
            }
        ],
        extensions: ['music']
    });
    session.loadProject(project);
    session.greenFlag();
    // 首拍：只发一条鼓命令，音符还没轮到。
    session.tick(0);
    let frame = session.frame();
    assert.equal(frame.version, FRAME_VERSION);
    assert.equal(frame.tempo, 60, '帧尾应带 tempo');
    assert.equal(frame.music.length, 1);
    assert.deepEqual(frame.music[0], {
        kind: 'drum',
        targetId: 'sprite1',
        sample: 'drums/1-snare',
        volume: 0.6,
        durationMs: 250
    });
    // 250ms 后鼓完成、音符首访：命令段换成音符。
    session.tick(250);
    frame = session.frame();
    assert.equal(frame.music.length, 1);
    assert.deepEqual(frame.music[0], {
        kind: 'note',
        targetId: 'sprite1',
        sample: 'instruments/1-piano/72',
        playbackRate: Math.pow(2, 8 / 12),
        volume: 0.6,
        durationMs: 250,
        releaseMs: 500
    });
    // 再过 250ms 音符完成，脚本结束，音乐段清空。
    session.tick(500);
    frame = session.frame();
    assert.deepEqual(frame.music, []);
});

test('音乐扩展 wasm：未启用时积木 no-op 且无 music 命令', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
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
                currentCostume: 0,
                layerOrder: 1,
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'drum',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    drum: {
                        opcode: 'music_playDrumForBeats',
                        next: null,
                        parent: 'hat',
                        inputs: {DRUM: [1, 'menu'], BEATS: [1, [4, '0.25']]},
                        fields: {}
                    },
                    menu: {
                        opcode: 'music_menu_DRUM',
                        next: null,
                        parent: 'drum',
                        inputs: {},
                        fields: {DRUM: ['1']},
                        shadow: true
                    }
                }
            }
        ],
        extensions: []
    });
    session.loadProject(project);
    session.greenFlag();
    session.tick(0);
    const frame = session.frame();
    assert.deepEqual(frame.music, []);
    // 脚本一拍跑完（没有等待），tempo 用缺省 60。
    assert.equal(frame.tempo, 60);
    assert.ok(frame.threads.length === 0, '扩展未启用时不等待');
});

test('音乐扩展 wasm：菜单 18 鼓 / 21 乐器，标签取自 labels 单一事实源', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    const drums = await session.musicMenu(0);
    assert.equal(drums.length, 18);
    assert.deepEqual(drums[0], {value: '1', label: '(1) 小军鼓'});
    assert.deepEqual(drums[17], {value: '18', label: '(18) 锯加鼓'});
    const instruments = await session.musicMenu(1);
    assert.equal(instruments.length, 21);
    assert.deepEqual(instruments[0], {value: '1', label: '(1) 钢琴'});
    assert.deepEqual(instruments[20], {value: '21', label: '(21) 合成柔音'});
    // kind 非法返回空数组。
    assert.deepEqual(await session.musicMenu(2), []);
});

test('音乐扩展 wasm：采样键清单共 61 个（预加载用）', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    const keys = await session.musicSamples();
    assert.equal(keys.length, 61);
    assert.equal(keys[0], 'drums/1-snare');
    assert.ok(keys.includes('instruments/1-piano/60'));
});

test('音乐扩展 wasm：预览三种 kind 的采样键与倍速', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(
        JSON.stringify({
            targets: [
                {
                    isStage: true,
                    name: 'Stage',
                    id: 'stage',
                    tempo: 96,
                    blocks: {},
                    currentCostume: 0,
                    volume: 100,
                    layerOrder: 0
                },
                {
                    isStage: false,
                    name: 'Sprite1',
                    id: 'sprite1',
                    volume: 60,
                    currentCostume: 0,
                    layerOrder: 1,
                    blocks: {}
                }
            ],
            extensions: ['music']
        })
    );
    // kind 0：当前乐器（缺省钢琴）奏 80 号，落在采样 72，倍速 2^(8/12)；
    // 时长固定 250ms（master 预览的 0.25 是秒，不随 tempo=96 换算）。
    const note = await session.musicPreview('sprite1', 0, 80);
    assert.deepEqual(note, {
        kind: 'note',
        targetId: 'sprite1',
        sample: 'instruments/1-piano/72',
        playbackRate: Math.pow(2, 8 / 12),
        volume: 0.6,
        durationMs: 250,
        releaseMs: 500
    });
    // kind 1：击 1 号鼓（越界 19 环绕回首项）。
    const drum = await session.musicPreview('sprite1', 1, 1);
    assert.deepEqual(drum, {
        kind: 'drum',
        targetId: 'sprite1',
        sample: 'drums/1-snare',
        volume: 0.6,
        durationMs: 250
    });
    assert.deepEqual(await session.musicPreview('sprite1', 1, 19), {
        kind: 'drum',
        targetId: 'sprite1',
        sample: 'drums/1-snare',
        volume: 0.6,
        durationMs: 250
    });
    // kind 2：6 号贝斯奏预览音 60，落在采样 48，倍速 2。
    const bass = await session.musicPreview('sprite1', 2, 6);
    assert.deepEqual(bass, {
        kind: 'note',
        targetId: 'sprite1',
        sample: 'instruments/6-bass/48',
        playbackRate: 2,
        volume: 0.6,
        durationMs: 250,
        releaseMs: 250
    });
    // kind 非法：null。
    assert.equal(await session.musicPreview('sprite1', 9, 1), null);
});

test('音乐扩展 wasm：未启用扩展时预览返回 null', async () => {
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(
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
                    currentCostume: 0,
                    layerOrder: 1,
                    blocks: {}
                }
            ],
            extensions: []
        })
    );
    assert.equal(await session.musicPreview('sprite1', 1, 1), null);
});

test('帧 v12 列表段：建列表 → 加两项 → 帧里带内容，增量只发脏列表', async () => {
    const project = JSON.stringify({
        extensions: [],
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                variables: {},
                lists: {g1: ['清单', []]},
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
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'add1',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    add1: {
                        opcode: 'data_addtolist',
                        next: 'add2',
                        parent: 'hat',
                        inputs: {ITEM: [1, [10, '苹果']]},
                        fields: {LIST: ['清单', 'g1']}
                    },
                    add2: {
                        opcode: 'data_addtolist',
                        next: null,
                        parent: 'add1',
                        inputs: {ITEM: [1, [10, '梨']]},
                        fields: {LIST: ['清单', 'g1']}
                    }
                }
            }
        ]
    });
    const session = await CoreSession.create(readFileSync(wasmPath));
    session.loadProject(project);
    session.greenFlag();
    session.tick(0);

    // 绿旗后首帧是全量快照：包含（此时已加完两项的）列表。
    const first = session.frame();
    assert.equal(first.listsFull, true, '绿旗后首帧应全量');
    const entry = first.lists.find(item => item.listId === 'g1');
    assert.ok(entry, '全量帧应包含列表');
    assert.equal(entry.targetId, 'stage');
    assert.equal(entry.name, '清单');
    assert.deepEqual(entry.items, ['苹果', '梨']);
    assert.equal(entry.truncated, false);

    // 无改动的下一拍：增量空段。
    session.tick(16);
    const second = session.frame();
    assert.equal(second.listsFull, false);
    assert.deepEqual(second.lists, []);

    // 再点绿旗：全量快照恢复；官方语义下列表不被重置，脚本重跑会在
    // 尾部再追加两项。
    session.greenFlag();
    session.tick(32);
    const third = session.frame();
    assert.equal(third.listsFull, true, '再次绿旗重新全量');
    assert.deepEqual(third.lists.find(item => item.listId === 'g1')?.items, [
        '苹果',
        '梨',
        '苹果',
        '梨'
    ]);
});

test('帧 v12 图章：pen_stamp 产出一条 stamp 画笔命令，pen_clear 清层', async () => {
    const project = JSON.stringify({
        extensions: ['pen'],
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
                layerOrder: 0
            },
            {
                isStage: false,
                name: 'Sprite1',
                id: 'sprite1',
                x: 10,
                y: -20,
                direction: -90,
                size: 70,
                rotationStyle: 'left-right',
                visible: true,
                currentCostume: 0,
                volume: 100,
                layerOrder: 1,
                costumes: [{name: 'c1', md5ext: 'abc.svg', rotationCenterX: 0, rotationCenterY: 0}],
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'stamp',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    stamp: {
                        opcode: 'pen_stamp',
                        next: null,
                        parent: 'hat',
                        inputs: {},
                        fields: {}
                    }
                }
            }
        ]
    });
    // 盖章要求宿主已接渲染器（官方 `_getPenLayerID` 语义）。
    const session = await CoreSession.create(readFileSync(wasmPath), {renderer: true});
    session.loadProject(project);
    session.registerSkin('abc.svg', {
        id: 3,
        width: 100,
        height: 100,
        rotationX: 0,
        rotationY: 0,
        resolution: 1
    });
    session.greenFlag();
    session.tick(0);

    const first = session.frame();
    const stamp = first.commands.find(command => command.kind === 'stamp');
    assert.ok(stamp, '一拍内应当产出一条 stamp 命令');
    assert.equal(stamp.kind, 'stamp');
    if (stamp.kind === 'stamp') {
        assert.equal(stamp.targetId, 'sprite1');
        assert.equal(stamp.costumeMd5, 'abc.svg');
        assert.equal(stamp.x, 10);
        assert.equal(stamp.y, -20);
        assert.equal(stamp.direction, -90);
        assert.equal(stamp.size, 70);
        assert.equal(stamp.rotationStyle, 'left-right');
        assert.equal(stamp.ghost, 0);
        assert.equal(stamp.brightness, 0);
    }

    // 下一拍不重复盖章。
    session.tick(16);
    assert.equal(
        session.frame().commands.some(command => command.kind === 'stamp'),
        false,
        '下一拍不应重复盖章'
    );

    // 全部擦除：Clear 是普通画笔命令，宿主清整层后图章随之消失。
    // 用第二个工程验证：stamp 后接 pen_clear。
    const withClear = JSON.stringify({
        extensions: ['pen'],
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
                costumes: [{name: 'c1', md5ext: 'abc.svg', rotationCenterX: 0, rotationCenterY: 0}],
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked',
                        next: 'stamp',
                        parent: null,
                        inputs: {},
                        fields: {},
                        topLevel: true
                    },
                    stamp: {
                        opcode: 'pen_stamp',
                        next: 'clear',
                        parent: 'hat',
                        inputs: {},
                        fields: {}
                    },
                    clear: {
                        opcode: 'pen_clear',
                        next: null,
                        parent: 'stamp',
                        inputs: {},
                        fields: {}
                    }
                }
            }
        ]
    });
    const session2 = await CoreSession.create(readFileSync(wasmPath), {renderer: true});
    session2.loadProject(withClear);
    session2.registerSkin('abc.svg', {
        id: 4,
        width: 100,
        height: 100,
        rotationX: 0,
        rotationY: 0,
        resolution: 1
    });
    session2.greenFlag();
    session2.tick(0);
    const commands = session2.frame().commands;
    assert.deepEqual(
        commands.map(command => command.kind),
        ['stamp', 'clear'],
        '同拍先盖章后擦除'
    );
    // 显示列表不再含图章项。
    const ops = session2.renderOps();
    assert.ok(ops.every(op => !op.targetId.startsWith('pen-stamp:')));
});

test('wasm 通路：音乐/画笔积木显示列表带左侧图标，核心积木不带', async () => {
    // 与 master 一致：music_* / pen_* 每个积木（含隐藏 midi 变体）带 blockIconURI，
    // 运动等核心积木不带；带图标块的文本从图标区（图标 40 + 间距 8 + 分隔线 1 + 间距 8）之后开始。
    // 图标区宽度：Rust `ICON_SIZE`（40）+ `ELEMENT_GAP`（8）+ `ICON_SEPARATOR`（1）+ `ELEMENT_GAP`（8）。
    const ICON_RESERVED = 40 + 8 + 1 + 8;
    // 堆叠块行首 / 行尾留白：上游 zelos `MEDIUM_PADDING`（Rust `STACK_ROW_PADDING`）。
    const STACK_ROW_PADDING = 8;
    // 行内相邻元素的间距：上游 zelos `MEDIUM_PADDING`（Rust `ELEMENT_GAP`）。
    const ELEMENT_GAP = 8;
    const spriteBlocks = {
        drum: {
            opcode: 'music_playDrumForBeats',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 0,
            inputs: {DRUM: [1, 'drumMenu'], BEATS: [1, [4, '0.25']]},
            fields: {}
        },
        drumMenu: {
            opcode: 'music_menu_DRUM',
            next: null,
            parent: 'drum',
            inputs: {},
            fields: {DRUM: ['1', null]},
            shadow: true
        },
        midi: {
            opcode: 'music_midiPlayDrumForBeats',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 60,
            inputs: {DRUM: [1, 'midiMenu'], BEATS: [1, [4, '1']]},
            fields: {}
        },
        midiMenu: {
            opcode: 'music_menu_DRUM',
            next: null,
            parent: 'midi',
            inputs: {},
            fields: {DRUM: ['1', null]},
            shadow: true
        },
        stamp: {
            opcode: 'pen_stamp',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 120,
            inputs: {},
            fields: {}
        },
        move: {
            opcode: 'motion_movesteps',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 180,
            inputs: {STEPS: [1, [4, '10']]},
            fields: {}
        }
    };
    const session = await CoreSession.create(readFileSync(wasmPath));
    const elements = session.layoutBlocks(JSON.stringify(spriteBlocks));
    const bodyOf = (id: string) => {
        const element = elements.find(item => item.kind === 'block' && item.blockId === id);
        assert.ok(element, `${id} 的积木本体缺失`);
        return element;
    };
    assert.equal(bodyOf('drum').icon, 'music', '击打块应带音乐图标');
    assert.equal(bodyOf('midi').icon, 'music', '隐藏 midi 变体也应带音乐图标');
    assert.equal(bodyOf('stamp').icon, 'pen', '图章块应带画笔图标');
    assert.equal(bodyOf('move').icon, '', '移动块不应带图标');
    // 文本/槽位元素不带图标。
    assert.ok(
        elements.filter(element => element.kind !== 'block').every(element => element.icon === ''),
        '只有积木本体带图标'
    );
    // 文本宽估算：ASCII 按 0.56 × 16、CJK 按 1.0 × 16（与 Rust 的退回口径一致）。
    const textWidth = (text: string): number =>
        [...text].reduce((sum, ch) => sum + (/[\x20-\x7e]/.test(ch) ? 0.56 : 1) * 16, 0);
    // 带图标块：文案从图标区之后开始。
    const label = elements.find(
        element => element.kind === 'text' && element.blockId === 'drum' && element.text === '击打'
    );
    assert.ok(label, '击打块文案缺失');
    assert.equal(label.x, STACK_ROW_PADDING + ICON_RESERVED, '带图标块的文案应从图标区之后开始');
    // 带图标块的槽位在文案之后：行首留白 + 图标区 + 文案宽 + 行内间距
    // （同 Rust 用例 `icon_blocks_reserve_icon_room_before_text`）。
    const slot = elements.find(element => element.kind === 'slot' && element.blockId === 'drum');
    assert.ok(slot, '击打块槽位缺失');
    assert.equal(
        slot.x,
        STACK_ROW_PADDING + ICON_RESERVED + textWidth('击打') + ELEMENT_GAP,
        '带图标块的槽位应从图标区之后开始'
    );
});

test('wasm 通路：宿主注入麦克风响度后「响度」积木读到该读数', async () => {
    // 最小工程：绿旗 → 把响度写进变量，再从帧里读变量。
    const project = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                id: 'stage',
                variables: {g1: ['响度', 0]},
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
                costumes: [{name: 'c1', md5ext: 'abc.svg', rotationCenterX: 0, rotationCenterY: 0}],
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
                        next: null,
                        parent: 'hat',
                        inputs: {VALUE: [3, 'loud']},
                        fields: {VARIABLE: ['响度', 'g1']}
                    },
                    loud: {
                        opcode: 'sensing_loudness',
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
    session.setLoudness(77);
    session.greenFlag();
    session.tick(0);
    const stage = session.frame().targets.find(target => target.id === 'stage');
    assert.equal(stage?.variables['g1'], '77', '响度积木应读到宿主注入的读数');
});

test('wasm 通路：显示列表几何按上游 zelos 行结构（1:1 口径）', async () => {
    // 逐项钉住本波次敲定的几何口径（数值来源见 docs/architecture.md 的积木高度小节）：
    // 堆叠块 48 = 顶行 8 + 间隔 0 + 输入行 32 + 间隔 4 + 底行 4；
    // 报告器/布尔 4 + 32 + 4 = 40；C 形 头臂 48 + 空腔 24 + 可见底栏 32 = 104；
    // 有子块时内腔 = 子块链高 − 8；帽块相对堆叠块 +16.5；
    // 有 statement input 的块路径宽 ≥ 160、内腔宽 = 块宽 − 竖梁 16。
    const spriteBlocks = {
        move: {
            opcode: 'motion_movesteps',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 0,
            inputs: {STEPS: [1, [4, '10']]},
            fields: {}
        },
        add: {
            opcode: 'operator_add',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 100,
            inputs: {},
            fields: {}
        },
        gt: {
            opcode: 'operator_gt',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 200,
            inputs: {},
            fields: {}
        },
        gtNested: {
            opcode: 'operator_gt',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 300,
            inputs: {OPERAND1: [3, 'add']},
            fields: {}
        },
        hat: {
            opcode: 'event_whenflagclicked',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 400,
            inputs: {},
            fields: {}
        },
        repeat: {
            opcode: 'control_repeat',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 500,
            inputs: {TIMES: [1, [4, '10']], SUBSTACK: [2, 'child']},
            fields: {}
        },
        child: {
            opcode: 'motion_movesteps',
            next: null,
            parent: 'repeat',
            inputs: {STEPS: [1, [4, '5']]},
            fields: {}
        },
        ifBlock: {
            opcode: 'control_if',
            next: null,
            parent: null,
            topLevel: true,
            x: 0,
            y: 700,
            inputs: {CONDITION: [1, [2, '']]},
            fields: {}
        }
    };
    const session = await CoreSession.create(readFileSync(wasmPath));
    const elements = session.layoutBlocks(JSON.stringify(spriteBlocks));
    const bodyOf = (id: string) => {
        const element = elements.find(item => item.kind === 'block' && item.blockId === id);
        assert.ok(element, id + ' 的积木本体缺失');
        return element;
    };
    // 堆叠块 48（底部凸舌 8 不计入块体高）。
    assert.equal(bodyOf('move').h, 48, '堆叠块块体高应为 48');
    // 报告器 / 布尔块 40。
    assert.equal(bodyOf('add').h, 40, '报告器块高应为 40');
    assert.equal(bodyOf('gt').h, 40, '布尔块块高应为 40');
    // 布尔块里嵌一个 40 高的报告器：输入行 = 子积木总高 → 整块 48。
    assert.equal(bodyOf('gtNested').h, 48, '内嵌报告器的布尔块块高应为 48');
    // 帽块 = 堆叠块 + 16.5 = 64.5。
    assert.equal(bodyOf('hat').h, 64.5, '帽块块体高应为 64.5');
    // C 形块：头臂 48 + 内腔（子块链高 48 − 8 = 40）+ 可见底栏 32 = 120。
    const repeat = bodyOf('repeat');
    assert.equal(repeat.h, 120, '有子块的 C 形块块体高应为 120');
    assert.equal(repeat.cavities.length, 1, 'C 形块应有一个内腔');
    assert.equal(repeat.cavities[0].y - repeat.y, 48, '内腔顶在头臂之下');
    assert.equal(repeat.cavities[0].h, 40, '内腔高应为子块链高减 8');
    assert.equal(repeat.cavities[0].x - repeat.x, 16, '内腔左缘是竖梁右侧');
    assert.ok(repeat.w >= 160, 'C 形块路径宽应不小于 160');
    assert.equal(repeat.cavities[0].w, repeat.w - 16, '内腔宽 = 块宽 − 竖梁');
    assert.ok(repeat.cavities[0].w >= 144, '内腔宽应不小于 144');
    // 内容窄的 C 形块（「如果…那么」）走 160 的宽度下限。
    const ifBlock = bodyOf('ifBlock');
    assert.equal(ifBlock.w, 160, '「如果…那么」块宽应为 160');
});

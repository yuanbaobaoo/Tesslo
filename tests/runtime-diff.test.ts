// 差分基线（P3 阶段 R0/R2）：自研核心 vs 官方 scratch-vm，逐拍比对。
//
// 驱动逻辑（时钟、官方 VM 装配、轨迹比对）在 `tests/support/diff-harness.ts`；
// 这里只放用例与打补丁。
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

import {sb3ToTess} from '../packages/formats/src/index.ts';
import {
    CORPUS_DIR,
    TICKS,
    compareFrame,
    coreTrace,
    officialTrace
} from './support/diff-harness.ts';

import {CASES, patchedProject} from './support/cases.ts';


test('R0 差分：侦测「属性 of 目标」与列表内容', async () => {
    const raw: Buffer = readFileSync(join(CORPUS_DIR, 'default.sb3'));
    const bytes: ArrayBuffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
    const staged = await sb3ToTess(bytes, 'default.sb3', 'sensing');
    const project = JSON.parse(JSON.stringify(staged.project)) as {targets: Array<Record<string, unknown>>};
    const sprite = project.targets.find(target => target['isStage'] !== true);
    assert.ok(sprite, '底稿应当有角色');
    const second = JSON.parse(JSON.stringify(sprite)) as Record<string, unknown>;
    second['name'] = 'Sprite2';
    second['id'] = 'sprite2';
    second['x'] = 42;
    second['y'] = 42;
    second['currentCostume'] = 1;
    second['blocks'] = {};
    project.targets.push(second);

    sprite['variables'] = {vx: ['vx', 0], vc: ['vc', ''], vb: ['vb', ''], vj: ['vj', ''], vd: ['vd', 0], vg: ['vg', 0]};
    sprite['lists'] = {l1: ['L', ['a', 'b']]};
    sprite['blocks'] = {
        hat: {opcode: 'event_whenflagclicked', next: 'setX', parent: null, inputs: {}, fields: {}, topLevel: true, x: 0, y: 0},
        setX: {
            opcode: 'data_setvariableto', next: 'setC', parent: 'hat',
            inputs: {VALUE: [3, 'ofX']}, fields: {VARIABLE: ['vx', 'vx']}
        },
        ofX: {
            opcode: 'sensing_of', next: null, parent: 'setX',
            inputs: {OBJECT: [1, 'objMenu']}, fields: {PROPERTY: ['x position', null]}
        },
        objMenu: {opcode: 'sensing_of_object_menu', next: null, parent: 'ofX', inputs: {}, fields: {OBJECT: ['Sprite2', null]}, shadow: true},
        setC: {
            opcode: 'data_setvariableto', next: 'setB', parent: 'setX',
            inputs: {VALUE: [3, 'ofC']}, fields: {VARIABLE: ['vc', 'vc']}
        },
        ofC: {
            opcode: 'sensing_of', next: null, parent: 'setC',
            inputs: {OBJECT: [1, 'objMenu2']}, fields: {PROPERTY: ['costume name', null]}
        },
        objMenu2: {opcode: 'sensing_of_object_menu', next: null, parent: 'ofC', inputs: {}, fields: {OBJECT: ['Sprite2', null]}, shadow: true},
        setB: {
            opcode: 'data_setvariableto', next: 'setJ', parent: 'setC',
            inputs: {VALUE: [3, 'ofB']}, fields: {VARIABLE: ['vb', 'vb']}
        },
        ofB: {
            opcode: 'sensing_of', next: null, parent: 'setB',
            inputs: {OBJECT: [1, 'objMenu3']}, fields: {PROPERTY: ['backdrop name', null]}
        },
        objMenu3: {opcode: 'sensing_of_object_menu', next: null, parent: 'ofB', inputs: {}, fields: {OBJECT: ['_stage_', null]}, shadow: true},
        setJ: {
            opcode: 'data_setvariableto', next: 'point', parent: 'setB',
            inputs: {VALUE: [3, 'listRep']}, fields: {VARIABLE: ['vj', 'vj']}
        },
        listRep: {opcode: 'data_listcontents', next: null, parent: 'setJ', inputs: {}, fields: {LIST: ['L', 'l1']}},
        point: {
            opcode: 'motion_pointtowards', next: 'setD', parent: 'setJ',
            inputs: {TOWARDS: [1, 'towardsMenu']}, fields: {}
        },
        towardsMenu: {
            opcode: 'motion_pointtowards_menu', next: null, parent: 'point',
            inputs: {}, fields: {TOWARDS: ['Sprite2', null]}, shadow: true
        },
        setD: {
            opcode: 'data_setvariableto', next: 'glideTo', parent: 'point',
            inputs: {VALUE: [3, 'dirRep']}, fields: {VARIABLE: ['vd', 'vd']}
        },
        glideTo: {
            opcode: 'motion_glideto', next: 'setG', parent: 'setD',
            inputs: {SECS: [1, [4, '0.05']], TO: [1, 'glideMenu']}, fields: {}
        },
        glideMenu: {
            opcode: 'motion_glideto_menu', next: null, parent: 'glideTo',
            inputs: {}, fields: {TO: ['Sprite2', null]}, shadow: true
        },
        setG: {
            opcode: 'data_setvariableto', next: null, parent: 'glideTo',
            inputs: {VALUE: [3, 'xRep']}, fields: {VARIABLE: ['vg', 'vg']}
        },
        xRep: {opcode: 'motion_xposition', next: null, parent: 'setG', inputs: {}, fields: {}},
        dirRep: {
            opcode: 'motion_direction', next: null, parent: 'setD',
            inputs: {}, fields: {}
        }
    };

    const official = await officialTrace(project);
    const core = coreTrace(project);
    for (let tick = 0; tick < 8; tick += 1) {
        compareFrame(core[tick], official[tick], tick, 'sensing');
    }
});

// 在 default.sb3 上再挂一个 Sprite2，用于多角色场景。
const twoSpriteProject = async (
    firstBlocks: Record<string, unknown>,
    secondBlocks: Record<string, unknown>
): Promise<Record<string, unknown>> => {
    const raw: Buffer = readFileSync(join(CORPUS_DIR, 'default.sb3'));
    const bytes: ArrayBuffer = raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer;
    const staged = await sb3ToTess(bytes, 'default.sb3', 'twosprite');
    const project = JSON.parse(JSON.stringify(staged.project)) as {targets: Array<Record<string, unknown>>};
    const stage = project.targets.find(target => target['isStage'] === true);
    const sprite = project.targets.find(target => target['isStage'] !== true);
    assert.ok(stage, '底稿应当有舞台');
    assert.ok(sprite, '底稿应当有角色');
    stage['lists'] = {shared: ['共享', []]};
    sprite['x'] = 0;
    sprite['y'] = 0;
    sprite['blocks'] = firstBlocks;
    const second = JSON.parse(JSON.stringify(sprite)) as Record<string, unknown>;
    second['name'] = 'Sprite2';
    second['id'] = 'sprite2';
    second['x'] = 100;
    second['blocks'] = secondBlocks;
    project.targets.push(second);
    return project;
};

test('R0 差分：层序：移到最前 / 后移一层', async () => {
    const project = await twoSpriteProject({
        hat: {opcode: 'event_whenflagclicked', next: 'front', parent: null, inputs: {}, fields: {}, topLevel: true, x: 0, y: 0},
        front: {opcode: 'looks_gotofrontback', next: 'wait', parent: 'hat', inputs: {}, fields: {FRONT_BACK: ['front', null]}},
        wait: {opcode: 'control_wait', next: 'back', parent: 'front', inputs: {DURATION: [1, [4, '0.05']]}, fields: {}},
        back: {
            opcode: 'looks_goforwardbackwardlayers', next: null, parent: 'wait',
            inputs: {NUM: [1, [4, '1']]}, fields: {FORWARD_BACKWARD: ['backward', null]}
        }
    }, {});
    const official = await officialTrace(project);
    const core = coreTrace(project);
    for (let tick = 0; tick < TICKS; tick += 1) {
        compareFrame(core[tick], official[tick], tick, 'layer');
    }
    const first = (core[0] as {targets: Array<Record<string, unknown>>}).targets
        .find(target => target['name'] === 'Sprite1');
    const second = (core[0] as {targets: Array<Record<string, unknown>>}).targets
        .find(target => target['name'] === 'Sprite2');
    assert.ok(first && second);
    assert.ok((first['layer'] as number) > (second['layer'] as number), '移到最前后 sprite1 层序更大');
});

test('R0 差分：多角色的帽子启动顺序（层序反向）', async () => {
    const project = await twoSpriteProject({
        hat: {opcode: 'event_whenflagclicked', next: 'append', parent: null, inputs: {}, fields: {}, topLevel: true, x: 0, y: 0},
        append: {opcode: 'data_addtolist', next: null, parent: 'hat', inputs: {ITEM: [1, [10, '1']]}, fields: {LIST: ['共享', 'shared']}}
    }, {
        hat: {opcode: 'event_whenflagclicked', next: 'append', parent: null, inputs: {}, fields: {}, topLevel: true, x: 0, y: 0},
        append: {opcode: 'data_addtolist', next: null, parent: 'hat', inputs: {ITEM: [1, [10, '2']]}, fields: {LIST: ['共享', 'shared']}}
    });
    const official = await officialTrace(project);
    const core = coreTrace(project);
    for (let tick = 0; tick < 4; tick += 1) {
        compareFrame(core[tick], official[tick], tick, 'hat-order');
    }
    const stage = (core[0] as {targets: Array<Record<string, unknown>>}).targets
        .find(target => target['name'] === 'Stage');
    assert.ok(stage);
    assert.deepEqual(
        (stage['lists'] as Record<string, string[]>)['shared'],
        ['2', '1'],
        '官方从层序末尾往前启动：sprite2 先'
    );
});

test('R0 差分：背景切换帽子', async () => {
    const costume = (name: string): Record<string, unknown> => ({
        name,
        assetId: 'a'.repeat(32),
        md5ext: `${'a'.repeat(32)}.svg`,
        dataFormat: 'svg',
        rotationCenterX: 0,
        rotationCenterY: 0
    });
    const project = {
        targets: [
            {
                isStage: true, name: 'Stage', id: 'stage',
                variables: {switched: ['switched', 0]}, lists: {}, broadcasts: {}, comments: {},
                blocks: {
                    hat: {
                        opcode: 'event_whenbackdropswitchesto', next: 'change', parent: null,
                        inputs: {}, fields: {BACKDROP: ['bg2', null]}, topLevel: true
                    },
                    change: {
                        opcode: 'data_changevariableby', next: null, parent: 'hat',
                        inputs: {VALUE: [1, [4, '1']]}, fields: {VARIABLE: ['switched', 'switched']}
                    }
                },
                costumes: [costume('bg1'), costume('bg2')],
                sounds: [], currentCostume: 0, volume: 100, layerOrder: 0
            },
            {
                isStage: false, name: 'Sprite1', id: 'sprite1',
                x: 0, y: 0, direction: 90, size: 100, visible: true,
                currentCostume: 0, volume: 100, layerOrder: 1,
                variables: {}, lists: {}, broadcasts: {}, comments: {},
                costumes: [costume('c1')], sounds: [],
                blocks: {
                    hat: {
                        opcode: 'event_whenflagclicked', next: 'switch', parent: null,
                        inputs: {}, fields: {}, topLevel: true
                    },
                    switch: {
                        opcode: 'looks_switchbackdropto', next: 'wait1', parent: 'hat',
                        inputs: {BACKDROP: [1, [10, 'bg2']]}, fields: {}
                    },
                    wait1: {
                        opcode: 'control_wait', next: 'next', parent: 'switch',
                        inputs: {DURATION: [1, [4, '0.05']]}, fields: {}
                    },
                    next: {
                        opcode: 'looks_nextbackdrop', next: 'wait2', parent: 'wait1',
                        inputs: {}, fields: {}
                    },
                    wait2: {
                        opcode: 'control_wait', next: 'again', parent: 'next',
                        inputs: {DURATION: [1, [4, '0.05']]}, fields: {}
                    },
                    again: {
                        opcode: 'looks_switchbackdropto', next: null, parent: 'wait2',
                        inputs: {BACKDROP: [1, [10, 'bg2']]}, fields: {}
                    }
                }
            }
        ],
        monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'diff'}
    };
    const official = await officialTrace(project);
    const core = coreTrace(project);
    for (let tick = 0; tick < TICKS; tick += 1) {
        compareFrame(core[tick], official[tick], tick, 'backdrop-hat');
    }
    const stageFrame = (core[10] as {targets: Array<Record<string, unknown>>}).targets
        .find(target => target['name'] === 'Stage');
    assert.equal(stageFrame?.['variables']?.['switched'], '2', '两次切到 bg2 应当触发两次帽子');
});

test('R0 差分：点击帽子只在被点的目标上启动', async () => {
    const costume = (name: string): Record<string, unknown> => ({
        name,
        assetId: 'a'.repeat(32),
        md5ext: `${'a'.repeat(32)}.svg`,
        dataFormat: 'svg',
        rotationCenterX: 0,
        rotationCenterY: 0
    });
    const project = {
        targets: [
            {
                isStage: true, name: 'Stage', id: 'stage',
                variables: {stageClicks: ['stageClicks', 0]}, lists: {}, broadcasts: {}, comments: {},
                blocks: {
                    hat: {
                        opcode: 'event_whenstageclicked', next: 'add', parent: null,
                        inputs: {}, fields: {}, topLevel: true
                    },
                    add: {
                        opcode: 'data_changevariableby', next: null, parent: 'hat',
                        inputs: {VALUE: [1, [4, '1']]},
                        fields: {VARIABLE: ['stageClicks', 'stageClicks']}
                    }
                },
                costumes: [costume('bg1')], sounds: [], currentCostume: 0, volume: 100, layerOrder: 0
            },
            {
                isStage: false, name: 'Sprite1', id: 'sprite1',
                x: 0, y: 0, direction: 90, size: 100, visible: true,
                currentCostume: 0, volume: 100, layerOrder: 1,
                variables: {hits: ['hits', 0]}, lists: {}, broadcasts: {}, comments: {},
                costumes: [costume('c1')], sounds: [],
                blocks: {
                    hat: {
                        opcode: 'event_whenthisspriteclicked', next: 'add', parent: null,
                        inputs: {}, fields: {}, topLevel: true
                    },
                    add: {
                        opcode: 'data_changevariableby', next: null, parent: 'hat',
                        inputs: {VALUE: [1, [4, '2']]},
                        fields: {VARIABLE: ['hits', 'hits']}
                    }
                }
            }
        ],
        monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'diff'}
    };
    const clicks = [
        {tick: 1, target: 'Sprite1'},
        {tick: 3, target: 'Stage'},
        {tick: 5, target: 'Sprite1'}
    ];
    const official = await officialTrace(project, clicks);
    const core = coreTrace(project, TICKS, clicks);
    for (let tick = 0; tick < 8; tick += 1) {
        compareFrame(core[tick], official[tick], tick, 'click');
    }
    const final = (core[7] as {targets: Array<Record<string, unknown>>}).targets;
    assert.equal(final.find(t => t['name'] === 'Sprite1')?.['variables']?.['hits'], '4', '两次点击 → 2 次 ×2');
    assert.equal(final.find(t => t['name'] === 'Stage')?.['variables']?.['stageClicks'], '1');
});

test('R0 差分：按键帽子（具体键与 any）', async () => {
    const costume = (name: string): Record<string, unknown> => ({
        name,
        assetId: 'a'.repeat(32),
        md5ext: `${'a'.repeat(32)}.svg`,
        dataFormat: 'svg',
        rotationCenterX: 0,
        rotationCenterY: 0
    });
    const project = {
        targets: [
            {
                isStage: true, name: 'Stage', id: 'stage', blocks: {},
                variables: {}, lists: {}, broadcasts: {}, comments: {},
                costumes: [costume('bg1')], sounds: [], currentCostume: 0, volume: 100, layerOrder: 0
            },
            {
                isStage: false, name: 'Sprite1', id: 'sprite1',
                x: 0, y: 0, direction: 90, size: 100, visible: true,
                currentCostume: 0, volume: 100, layerOrder: 1,
                variables: {a: ['a', 0], any: ['any', 0]}, lists: {}, broadcasts: {}, comments: {},
                costumes: [costume('c1')], sounds: [],
                blocks: {
                    hatA: {
                        opcode: 'event_whenkeypressed', next: 'addA', parent: null,
                        inputs: {}, fields: {KEY_OPTION: ['a', null]}, topLevel: true
                    },
                    addA: {
                        opcode: 'data_changevariableby', next: null, parent: 'hatA',
                        inputs: {VALUE: [1, [4, '1']]}, fields: {VARIABLE: ['a', 'a']}
                    },
                    hatAny: {
                        opcode: 'event_whenkeypressed', next: 'addAny', parent: null,
                        inputs: {}, fields: {KEY_OPTION: ['any', null]}, topLevel: true
                    },
                    addAny: {
                        opcode: 'data_changevariableby', next: null, parent: 'hatAny',
                        inputs: {VALUE: [1, [4, '10']]}, fields: {VARIABLE: ['any', 'any']}
                    }
                }
            }
        ],
        monitors: [], extensions: [], meta: {semver: '3.0.0', vm: '0.2.0', agent: 'diff'}
    };
    const officialKeys = [
        {tick: 1, key: 'a'},
        {tick: 3, key: 'a'},
        {tick: 5, key: ' '}
    ];
    const coreKeys = [
        {tick: 1, key: 'a'},
        {tick: 3, key: 'a'},
        {tick: 5, key: 'space'}
    ];
    const official = await officialTrace(project, [], officialKeys);
    const core = coreTrace(project, TICKS, [], coreKeys);
    for (let tick = 0; tick < 8; tick += 1) {
        compareFrame(core[tick], official[tick], tick, 'key');
    }
    const final = (core[7] as {targets: Array<Record<string, unknown>>}).targets
        .find(target => target['name'] === 'Sprite1');
    assert.equal(final?.['variables']?.['a'], '2', '按两次 a 应当触发两次具体键帽子');
    assert.equal(final?.['variables']?.['any'], '30', '每次按键都触发 any 帽子');
});

for (const testCase of CASES) {
    test(`R0 差分：${testCase.name}`, async () => {
        const project = await patchedProject(testCase);
        const official = await officialTrace(project);
        const core = coreTrace(project);
        assert.equal(core.length, official.length);
        for (let tick = 0; tick < TICKS; tick += 1) {
            compareFrame(core[tick], official[tick], tick, testCase.name);
        }
    });
}

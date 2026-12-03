// 合并裁决单测：视图模型（角色配对 / 冲突卡片 / 裁决收集 / 规模摘要）与
// mock 宿主新增合并命令的形状。纯逻辑不碰 DOM；mock 部分在假 window 上
// 求值后按真实命令名调用。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    buildMergeModel,
    collectChoices,
    formatShapeDiff,
    isChoiceAllowed,
    parseStageProject
} from '../apps/ui/src/git/merge-model.ts';
import {compareProjectShapes} from '../apps/ui/src/git/project-summary.ts';
import {MOCK_TAURI_HOST_COMMANDS, MOCK_TAURI_HOST_SOURCE} from './support/mock-tauri-host.mjs';

/**
 * 构造带指定角色的工程文本。
 *
 * @param {readonly string[]} roles - 非舞台角色名（每个带一块积木）。
 * @param {number} [steps] - 角色 Cat 的步数（用于制造内容差异）。
 * @returns {string} 工程文本。
 */
function projectText(roles, steps = 10) {
    const targets = [
        {isStage: true, name: 'Stage', blocks: {}, costumes: [], sounds: []},
        ...roles.map(name => ({
            isStage: false,
            name,
            blocks: blockTable(name, steps),
            costumes: [{name: `${name}-costume`, md5ext: `${name}.svg`}],
            sounds: []
        }))
    ];
    return JSON.stringify({targets});
}

/**
 * 角色的积木表（a → b 一条脚本，步数可参数化）。
 *
 * @param {string} name - 角色名（仅用于区分脚本位置）。
 * @param {number} steps - 步数。
 * @returns {Record<string, unknown>} 积木表。
 */
function blockTable(name, steps) {
    return {
        a: {
            opcode: 'event_whenflagclicked',
            next: 'b',
            parent: null,
            inputs: {},
            topLevel: true,
            x: name.length,
            y: 0
        },
        b: {
            opcode: 'motion_movesteps',
            next: null,
            parent: 'a',
            inputs: {STEPS: [1, [4, String(steps)]]}
        }
    };
}

/**
 * 形状标签（测试用固定中文）。
 */
const SHAPE_LABELS = {roles: '角色', blocks: '积木', costumes: '造型', sounds: '声音'};

test('合并模型：一边改、另一边没改 → 自动合并，不产生卡片', () => {
    const base = projectText(['Cat'], 10);
    const ours = projectText(['Cat'], 10);
    const theirs = projectText(['Cat'], 20);
    const model = buildMergeModel({base, ours, theirs});
    assert.equal(model.cards.length, 0);
    assert.equal(model.mergedRoles, 1);
    assert.equal(model.mergedBlocks, 2);
    assert.equal(model.complete, true);
});

test('合并模型：两边改成不同 → 该角色一张冲突卡片，三版本规模都在', () => {
    const base = projectText(['Cat'], 10);
    const ours = projectText(['Cat'], 20);
    const theirs = projectText(['Cat'], 30);
    const model = buildMergeModel({base, ours, theirs});
    assert.equal(model.cards.length, 1);
    const card = model.cards[0];
    assert.equal(card.name, 'Cat');
    assert.equal(card.isStage, false);
    assert.deepEqual(card.ours, {roles: 1, blocks: 2, costumes: 1, sounds: 0});
    assert.deepEqual(card.theirs, {roles: 1, blocks: 2, costumes: 1, sounds: 0});
    assert.deepEqual(card.base, {roles: 1, blocks: 2, costumes: 1, sounds: 0});
    // 摘要只算各自相对基线的改动：积木数量没变，但内容变了，所以不标记 changed。
    assert.equal(card.oursVsBase.changed, false);
    assert.equal(model.complete, false);
});

test('合并模型：键顺序不同不算改动（稳定序列化口径）', () => {
    const base = projectText(['Cat'], 10);
    const reordered = JSON.stringify({
        targets: JSON.parse(base).targets.map(target => {
            const keys = Object.keys(target).reverse();
            const sorted = {};
            for (const key of keys) {
                sorted[key] = target[key];
            }
            return sorted;
        })
    });
    const model = buildMergeModel({base, ours: reordered, theirs: base});
    assert.equal(model.cards.length, 0);
    assert.equal(model.mergedRoles, 1);
});

test('合并模型：一边删、另一边没改 → 一致删除；另一边改过 → 冲突卡片', () => {
    const base = projectText(['Cat', 'Dog'], 10);
    const oursDeleted = projectText(['Dog'], 10);
    const theirsDeleted = projectText(['Cat'], 10);
    const model = buildMergeModel({
        base,
        ours: theirsDeleted,
        theirs: oursDeleted
    });
    assert.equal(
        model.cards.some(card => card.name === 'Cat'),
        false,
        'Cat 两边一致删除，不应有卡片'
    );
    assert.equal(
        model.cards.some(card => card.name === 'Dog'),
        false,
        'Dog 两边一致删除，不应有卡片'
    );
    assert.equal(model.mergedRoles, 0);
});

test('合并模型：我删了角色、对方改了 → 冲突卡片（我的版本为空）', () => {
    const base = projectText(['Cat'], 10);
    const ours = projectText([], 10);
    const theirs = projectText(['Cat'], 30);
    const model = buildMergeModel({base, ours, theirs});
    assert.equal(model.cards.length, 1);
    assert.equal(model.cards[0].name, 'Cat');
    assert.equal(model.cards[0].ours, null);
    assert.notEqual(model.cards[0].theirs, null);
});

test('合并模型：只在一边新增 → 自动合并（保留）', () => {
    const model = buildMergeModel({
        base: projectText([], 10),
        ours: projectText(['Mine'], 10),
        theirs: projectText(['Theirs'], 10)
    });
    assert.equal(model.cards.length, 0);
    assert.equal(model.mergedRoles, 2);
});

test('合并模型：舞台冲突只允许前两项，且 hasConflicts 走 complete=false', () => {
    const ours = JSON.stringify({
        targets: [
            {isStage: true, name: 'Stage', blocks: {}, variables: {}, costumes: [], sounds: []},
            {isStage: false, name: 'Cat', blocks: blockTable('Cat', 10), costumes: [], sounds: []}
        ]
    });
    const theirs = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                blocks: {},
                variables: {},
                costumes: [{name: 'bg', md5ext: 'bg.svg'}],
                sounds: []
            },
            {isStage: false, name: 'Cat', blocks: blockTable('Cat', 10), costumes: [], sounds: []}
        ]
    });
    const baseStageChanged = JSON.stringify({
        targets: [
            {
                isStage: true,
                name: 'Stage',
                blocks: {},
                variables: {v: ['计数', 1]},
                costumes: [],
                sounds: []
            },
            {isStage: false, name: 'Cat', blocks: blockTable('Cat', 10), costumes: [], sounds: []}
        ]
    });
    const model = buildMergeModel({base: baseStageChanged, ours, theirs});
    const stageCard = model.cards.find(card => card.isStage === true);
    assert.ok(stageCard, '舞台应形成冲突卡片');
    assert.equal(isChoiceAllowed({isStage: true}, 'both'), false);
    assert.equal(isChoiceAllowed({isStage: true}, 'ours'), true);
    assert.deepEqual(collectChoices(model, {Stage: 'both'}), null, '舞台选「两份都留」不算完成');
    assert.notEqual(collectChoices(model, {Stage: 'theirs'}), null);

    // 非舞台卡片三项都允许。
    const spriteModel = buildMergeModel({
        base: projectText(['Cat'], 10),
        ours: projectText(['Cat'], 20),
        theirs: projectText(['Cat'], 30)
    });
    assert.equal(isChoiceAllowed({isStage: false}, 'both'), true);
    assert.deepEqual(collectChoices(spriteModel, {Cat: 'both'}), {Cat: 'both'});
});

test('合并模型：缺失裁决时 collectChoices 返回 null', () => {
    const model = buildMergeModel({
        base: projectText(['Cat'], 10),
        ours: projectText(['Cat'], 20),
        theirs: projectText(['Cat'], 30)
    });
    assert.equal(model.complete, false);
    assert.equal(collectChoices(model, {}), null);
});

test('合并模型：三阶段文本非法时退化为空模型', () => {
    const model = buildMergeModel({base: 'not-json', ours: '{', theirs: null});
    assert.equal(model.cards.length, 0);
    assert.equal(model.mergedRoles, 0);
    assert.equal(model.mergedBlocks, 0);
    assert.equal(model.complete, true);
    assert.equal(parseStageProject('{"targets":[]}')?.targets.length, 0);
    assert.equal(parseStageProject('{"name":"no-targets"}'), null);
});

test('规模摘要：formatShapeDiff 输出标签与增量', () => {
    const diff = compareProjectShapes(projectText(['Cat'], 10), projectText(['Cat', 'Dog'], 10));
    const parts = formatShapeDiff(diff, SHAPE_LABELS, (sign, n) => `（${sign}${n}）`);
    assert.equal(parts[0], '角色 2（+1）');
    assert.equal(parts[1], '积木 4（+2）');
    assert.equal(parts[2], '造型 2（+1）');
    assert.equal(parts[3], '声音 0');

    const empty = formatShapeDiff(
        {before: null, after: null, parseFailed: true, changed: false},
        SHAPE_LABELS,
        (sign, n) => `${sign}${n}`
    );
    assert.deepEqual(empty, []);
});

test('mock 宿主：合并命令在命令表内', () => {
    const commands: readonly string[] = MOCK_TAURI_HOST_COMMANDS;
    for (const name of [
        'project_git_merge',
        'project_git_conflict_stages',
        'project_git_merge_resolve',
        'project_git_merge_abort'
    ]) {
        assert.ok(commands.includes(name), `缺少命令 ${name}`);
    }
});

test('mock 宿主：合并状态 / 干净合并 / 裁决改写工程 / 放弃', async () => {
    const fakeWindow: Record<string, unknown> = {};
    (globalThis as {window?: unknown}).window = fakeWindow;
    try {
        new Function(MOCK_TAURI_HOST_SOURCE)();
        const internals = fakeWindow.__TAURI_INTERNALS__ as {
            invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
        };
        const control = fakeWindow.__TESSLO_MOCK__ as {
            setGitStatus: (status: unknown) => void;
            setMergeStages: (stages: unknown) => void;
            setMergeResult: (result: unknown) => void;
            setMergeResolveResult: (result: unknown) => void;
            setMergeAbortResult: (result: unknown) => void;
            lastGitAction: () => {
                command: string;
                choices?: Record<string, string>;
                message?: string;
            } | null;
            projectJson: (id: string) => Record<string, unknown>;
        };
        const summary = (await internals.invoke('project_create', {
            name: '合并用例',
            project: JSON.parse(projectText(['Cat'], 10)),
            options: null
        })) as {id: string};
        const id = summary.id;

        // 默认：没有合并中。
        const idle = (await internals.invoke('project_git_conflict_stages', {id})) as {
            merging: boolean;
            conflicts: unknown[];
        };
        assert.equal(idle.merging, false);
        assert.equal(idle.conflicts.length, 0);

        // 干净合并：返回 conflicted=false 并清空 ahead / behind。
        control.setGitStatus({branch: 'main', ahead: 2, behind: 3, entries: []});
        const clean = (await internals.invoke('project_git_merge', {id, refName: null})) as {
            conflicted: boolean;
            refName: string;
        };
        assert.equal(clean.conflicted, false);
        assert.equal(clean.refName, 'origin/main');
        assert.equal(control.lastGitAction()?.command, 'project_git_merge');

        // 冲突：钩子给三阶段，裁决后工程被改写（角色 +1）。
        control.setMergeStages({
            merging: true,
            conflicts: [{code: 'UU', path: 'project.json'}],
            base: projectText(['Cat'], 10),
            ours: projectText(['Cat'], 20),
            theirs: projectText(['Cat'], 30)
        });
        const stages = (await internals.invoke('project_git_conflict_stages', {id})) as {
            merging: boolean;
            conflicts: {path: string}[];
            ours: string | null;
        };
        assert.equal(stages.merging, true);
        assert.equal(stages.conflicts[0].path, 'project.json');
        assert.equal(typeof stages.ours, 'string');

        const mergedProject = JSON.parse(projectText(['Cat', 'Cat (2)'], 20));
        const resolved = (await internals.invoke('project_git_merge_resolve', {
            id,
            choices: {Cat: 'both'},
            message: '合并远端改动'
        })) as {result: {code: number} | null; manualPaths: string[]};
        assert.equal(resolved.manualPaths.length, 0);
        assert.equal(control.lastGitAction()?.command, 'project_git_merge_resolve');
        assert.deepEqual(control.lastGitAction()?.choices, {Cat: 'both'});
        // 默认裁决不写工程；带 project 的强制结果才会改写。
        control.setMergeResolveResult({
            result: {code: 0, stdout: '', stderr: ''},
            project: mergedProject
        });
        control.setMergeStages({
            merging: true,
            conflicts: [{code: 'UU', path: 'project.json'}],
            base: null,
            ours: null,
            theirs: null
        });
        await internals.invoke('project_git_merge_resolve', {
            id,
            choices: {Cat: 'both'},
            message: '合并远端改动'
        });
        const project = control.projectJson(id) as {targets: unknown[]};
        assert.equal(project.targets.length, 3, '舞台 + Cat + Cat (2)');

        // 放弃合并：清空合并状态。
        control.setMergeStages({
            merging: true,
            conflicts: [{code: 'UU', path: 'project.json'}],
            base: null,
            ours: null,
            theirs: null
        });
        control.setMergeAbortResult({code: 0, stdout: '', stderr: ''});
        await internals.invoke('project_git_merge_abort', {id});
        const after = (await internals.invoke('project_git_conflict_stages', {id})) as {
            merging: boolean;
        };
        assert.equal(after.merging, false);

        // 强制合并冲突结果：钩子按真宿主语义原样回传。
        control.setMergeResult({
            result: {code: 1, stdout: '', stderr: 'CONFLICT (content): project.json'},
            conflicted: true,
            refName: 'origin/main'
        });
        const conflicted = (await internals.invoke('project_git_merge', {
            id,
            refName: null
        })) as {conflicted: boolean; result: {code: number}};
        assert.equal(conflicted.conflicted, true);
        assert.equal(conflicted.result.code, 1);
    } finally {
        delete (globalThis as {window?: unknown}).window;
    }
});

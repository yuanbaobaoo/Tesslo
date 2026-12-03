// 版本面板单测：孩子可读摘要的解析 / 对比，以及 mock 宿主新增 Git 命令的
// 返回形状与钩子。纯逻辑不碰 DOM；mock 部分在假 window 上求值后按真实命令名调用。

import test from 'node:test';
import assert from 'node:assert/strict';

import {compareProjectShapes, readProjectShape} from '../apps/ui/src/git/project-summary.ts';
import {MOCK_TAURI_HOST_COMMANDS, MOCK_TAURI_HOST_SOURCE} from './support/mock-tauri-host.mjs';

// 版本库版本的样例工程：2 个角色 / 3 块积木 / 5 个造型 / 1 个声音。
const HEAD_PROJECT = JSON.stringify({
    targets: [
        {isStage: true, blocks: {}, costumes: [{}, {}], sounds: [{}]},
        {name: 'A', blocks: {a: {}, b: {}}, costumes: [{}, {}], sounds: []},
        {name: 'B', blocks: {c: {}}, costumes: [{}], sounds: []}
    ]
});

// 工作区版本：3 个角色（+1）/ 10 块积木（+7）/ 3 个造型（-2）/ 1 个声音（0）。
const WORK_PROJECT = JSON.stringify({
    targets: [
        {isStage: true, blocks: {}, costumes: [{}, {}], sounds: [{}]},
        {name: 'A', blocks: {a: {}, b: {}, c: {}, d: {}}, costumes: [{}], sounds: []},
        {name: 'B', blocks: {e: {}, f: {}, g: {}}, costumes: [], sounds: []},
        {name: 'C', blocks: {h: {}, i: {}, j: {}}, costumes: [], sounds: []}
    ]
});

test('工程规模：角色 / 积木 / 造型 / 声音计数', () => {
    assert.deepEqual(readProjectShape(HEAD_PROJECT), {
        roles: 2,
        blocks: 3,
        costumes: 5,
        sounds: 1
    });
});

test('工程规模：非法 JSON 与缺 targets 返回 null', () => {
    assert.equal(readProjectShape('{invalid'), null);
    assert.equal(readProjectShape('{"name":"no-targets"}'), null);
    assert.equal(readProjectShape('[]'), null);
    assert.equal(readProjectShape(null), null);
});

test('工程对比：四项指标分别增减', () => {
    const comparison = compareProjectShapes(HEAD_PROJECT, WORK_PROJECT);
    assert.equal(comparison.parseFailed, false);
    assert.equal(comparison.changed, true);
    assert.deepEqual(comparison.before, {roles: 2, blocks: 3, costumes: 5, sounds: 1});
    assert.deepEqual(comparison.after, {roles: 3, blocks: 10, costumes: 3, sounds: 1});
});

test('工程对比：内容相同不标记变化', () => {
    const comparison = compareProjectShapes(HEAD_PROJECT, HEAD_PROJECT);
    assert.equal(comparison.changed, false);
    assert.equal(comparison.parseFailed, false);
});

test('工程对比：任一侧解析失败回退文件级差异', () => {
    const comparison = compareProjectShapes(HEAD_PROJECT, 'not-json');
    assert.equal(comparison.parseFailed, true);
    assert.equal(comparison.changed, false);
    assert.equal(comparison.after, null);
});

test('工程对比：两版都缺失时没有可比较版本', () => {
    const comparison = compareProjectShapes(null, null);
    assert.equal(comparison.before, null);
    assert.equal(comparison.after, null);
    assert.equal(comparison.changed, false);
});

test('mock 宿主：版本命令在命令表内', () => {
    const commands: readonly string[] = MOCK_TAURI_HOST_COMMANDS;
    for (const name of [
        'project_git_available',
        'project_git_status',
        'project_git_log',
        'project_git_diff_stat',
        'project_git_diff_project',
        'project_git_branches',
        'project_git_add_commit',
        'project_git_checkout',
        'project_git_pull',
        'project_git_push'
    ]) {
        assert.ok(commands.includes(name), `缺少命令 ${name}`);
    }
});

test('mock 宿主：四块数据 / 提交 / 拉取推送的返回形状与钩子', async () => {
    const fakeWindow: Record<string, unknown> = {};
    (globalThis as {window?: unknown}).window = fakeWindow;
    try {
        new Function(MOCK_TAURI_HOST_SOURCE)();
        const internals = fakeWindow.__TAURI_INTERNALS__ as {
            invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
        };
        const control = fakeWindow.__TESSLO_MOCK__ as {
            setGitAvailable: (available: boolean, version?: string) => void;
            setGitStatus: (status: unknown) => void;
            setGitLog: (entries: unknown[]) => void;
            setGitBranches: (branches: unknown[]) => void;
            setGitDiffProject: (payload: unknown) => void;
            setGitCommitResult: (result: unknown) => void;
            setGitActionResult: (command: string, result: unknown) => void;
            lastGitAction: () => {command: string; message?: string; branch?: string} | null;
        };
        const summary = (await internals.invoke('project_create', {
            name: '版本用例',
            project: {targets: [{isStage: true, name: 'Stage'}]},
            options: null
        })) as {id: string};
        const id = summary.id;

        assert.deepEqual(await internals.invoke('project_git_available'), {
            available: true,
            version: '2.43.0 (mock)'
        });
        control.setGitAvailable(true, '2.40.0');
        // 作品文件夹位置：非仓库也可查（沙箱走假库根）。
        assert.deepEqual(await internals.invoke('project_location', {id}), {
            path: `/mock/projects/${id}`
        });

        control.setGitStatus({
            branch: 'main',
            ahead: 2,
            behind: 1,
            entries: [{xy: ' M', path: 'project.json'}]
        });
        control.setGitLog([
            {hash: 'a', shortHash: 'a', date: '2026-12-03', author: 'Mock', subject: '初始化'}
        ]);
        control.setGitBranches([
            {name: 'main', current: true},
            {name: 'feat/x', current: false}
        ]);
        control.setGitDiffProject({
            head: HEAD_PROJECT,
            work: WORK_PROJECT,
            diff: '@@ -1 +1 @@',
            truncated: false
        });

        const status = (await internals.invoke('project_git_status', {id})) as {
            branch: string;
            ahead: number;
            entries: unknown[];
        };
        assert.equal(status.branch, 'main');
        assert.equal(status.ahead, 2);
        assert.equal(status.behind, 1);
        assert.equal(status.entries.length, 1);
        assert.equal(((await internals.invoke('project_git_log', {id})) as unknown[]).length, 1);
        assert.equal(
            ((await internals.invoke('project_git_branches', {id})) as unknown[]).length,
            2
        );
        const diff = (await internals.invoke('project_git_diff_project', {id})) as {
            head: string;
            truncated: boolean;
        };
        assert.equal(diff.truncated, false);
        assert.equal(compareProjectShapes(diff.head, WORK_PROJECT).changed, true);

        // 空提交说明：宿主拒绝（前端也会拦截）。
        await assert.rejects(
            () => internals.invoke('project_git_add_commit', {id, message: '   '}),
            /E_INVALID/
        );
        // 强制失败：原样返回非零结果。
        control.setGitCommitResult({code: 1, stdout: '', stderr: 'nothing to commit'});
        const failed = (await internals.invoke('project_git_add_commit', {
            id,
            message: '空提交'
        })) as {code: number; stderr: string};
        assert.equal(failed.code, 1);
        assert.match(failed.stderr, /nothing to commit/);
        // 成功：记录 message 并追加到日志。
        const ok = (await internals.invoke('project_git_add_commit', {
            id,
            message: '更新作品'
        })) as {code: number};
        assert.equal(ok.code, 0);
        assert.equal(control.lastGitAction()?.command, 'project_git_add_commit');
        assert.equal(control.lastGitAction()?.message, '更新作品');
        assert.equal(((await internals.invoke('project_git_log', {id})) as unknown[]).length, 2);

        // 拉取失败：原样返回 stderr，供 UI 折叠展示。
        control.setGitActionResult('pull', {
            code: 1,
            stdout: '',
            stderr: 'fatal: Not possible to fast-forward'
        });
        const pull = (await internals.invoke('project_git_pull', {id})) as {
            code: number;
            stderr: string;
        };
        assert.equal(pull.code, 1);
        assert.match(pull.stderr, /fast-forward/);

        // 推送成功 + 切换分支的当前标记。
        const push = (await internals.invoke('project_git_push', {id})) as {code: number};
        assert.equal(push.code, 0);
        const checkout = (await internals.invoke('project_git_checkout', {
            id,
            branch: 'feat/x'
        })) as {code: number};
        assert.equal(checkout.code, 0);
        assert.equal(control.lastGitAction()?.branch, 'feat/x');
        const after = (await internals.invoke('project_git_status', {id})) as {branch: string};
        assert.equal(after.branch, 'feat/x');

        // 不可用：只读命令按真宿主语义报 E_GIT_MISSING。
        control.setGitAvailable(false);
        assert.deepEqual(await internals.invoke('project_git_available'), {
            available: false,
            version: ''
        });
        await assert.rejects(() => internals.invoke('project_git_status', {id}), /E_GIT_MISSING/);
    } finally {
        delete (globalThis as {window?: unknown}).window;
    }
});

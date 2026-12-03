// 「由 Git 管理」标记单测：mock 宿主命令形状 + 弹窗在标记 / 取消 / 找不到
// 三条路径下的视图状态（纯函数，不碰 DOM）。

import test from 'node:test';
import assert from 'node:assert/strict';

import {readGitMarkView} from '../apps/ui/src/git/mark-model.ts';
import {MOCK_TAURI_HOST_COMMANDS, MOCK_TAURI_HOST_SOURCE} from './support/mock-tauri-host.mjs';

/**
 * 在假 window 上安装 mock 宿主并返回 invoke 与测试钩子。
 *
 * @returns {Promise<{invoke: Function; control: Record<string, Function>}>} 调用入口。
 */
async function installMockHost() {
    const fakeWindow = {};
    globalThis.window = fakeWindow;
    new Function(MOCK_TAURI_HOST_SOURCE)();
    const internals = fakeWindow.__TAURI_INTERNALS__;
    return {invoke: internals.invoke, control: fakeWindow.__TESSLO_MOCK__};
}

test('mock 宿主：标记命令在命令表内', () => {
    const commands = MOCK_TAURI_HOST_COMMANDS;
    for (const name of ['project_git_mark', 'project_git_mark_state']) {
        assert.ok(commands.includes(name), `缺少命令 ${name}`);
    }
});

test('视图：目录自身有 .git 时不显示标记区', () => {
    const view = readGitMarkView(
        {isRepo: true, branch: 'main', worktree: false, managed: false},
        {managed: false, root: null}
    );
    assert.deepEqual(view, {visible: false, managed: false, repoRoot: '', stale: false});
});

test('视图：未标记 → 标记成功 → 取消标记', () => {
    const before = readGitMarkView(null, {managed: false, root: null});
    assert.deepEqual(before, {visible: true, managed: false, repoRoot: '', stale: false});

    const marked = readGitMarkView(
        {isRepo: true, branch: 'main', worktree: false, managed: true},
        {managed: true, root: '/tmp/repo'}
    );
    assert.deepEqual(marked, {
        visible: true,
        managed: true,
        repoRoot: '/tmp/repo',
        stale: false
    });

    const cancelled = readGitMarkView(null, {managed: false, root: null});
    assert.deepEqual(cancelled, {visible: true, managed: false, repoRoot: '', stale: false});
});

test('视图：已标记但找不到上级仓库时提示过期', () => {
    const view = readGitMarkView(null, {managed: true, root: null});
    assert.deepEqual(view, {visible: true, managed: true, repoRoot: '', stale: true});
});

test('mock 宿主：标记 / 取消的命令参数与状态流转', async () => {
    const {invoke, control} = await installMockHost();
    const summary = await invoke('project_create', {
        name: '标记用例',
        project: {targets: [{isStage: true, name: 'Stage'}]},
        options: null
    });
    const id = summary.id;

    assert.equal(await invoke('project_git_info', {id}), null);
    assert.deepEqual(await invoke('project_git_mark_state', {id}), {
        managed: false,
        root: null
    });

    control.setGitManagedRoot('/mock/scratch-repo');
    const marked = await invoke('project_git_mark', {id, enabled: true});
    assert.equal(marked.id, id);
    assert.deepEqual(control.lastGitMark(), {id, enabled: true});
    assert.deepEqual(await invoke('project_git_info', {id}), {
        isRepo: true,
        branch: 'main',
        worktree: false,
        managed: true
    });
    assert.deepEqual(await invoke('project_git_mark_state', {id}), {
        managed: true,
        root: '/mock/scratch-repo'
    });

    await invoke('project_git_mark', {id, enabled: false});
    assert.deepEqual(control.lastGitMark(), {id, enabled: false});
    assert.equal(await invoke('project_git_info', {id}), null);
    assert.deepEqual(await invoke('project_git_mark_state', {id}), {
        managed: false,
        root: null
    });
});

test('mock 宿主：上级找不到 .git 时拒绝且不落标记', async () => {
    const {invoke, control} = await installMockHost();
    const summary = await invoke('project_create', {
        name: '找不到仓库',
        project: {targets: [{isStage: true, name: 'Stage'}]},
        options: null
    });
    const id = summary.id;
    control.setGitMarkNotFound(true);

    await assert.rejects(() => invoke('project_git_mark', {id, enabled: true}), /E_NOT_REPO/);
    assert.deepEqual(await invoke('project_git_mark_state', {id}), {
        managed: false,
        root: null
    });
    assert.equal(await invoke('project_git_info', {id}), null);
    assert.equal(control.lastGitMark(), null);
});

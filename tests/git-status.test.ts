// Git 识别与外部改动的纯函数单测 + mock 宿主的 Git 信息返回形状。
//
// git-status.ts 不碰 DOM/宿主；mock 宿主经 `MOCK_TAURI_HOST_SOURCE` 在
// 假 window 上求值后按真实命令名调用，验证新增命令与钩子可用。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    containsConflictMarkers,
    gitBranchLabel,
    hasExternalChange,
    isGitRepo
} from '../apps/ui/src/library/git-status.ts';
import {MOCK_TAURI_HOST_COMMANDS, MOCK_TAURI_HOST_SOURCE} from './support/mock-tauri-host.mjs';
import type {DesktopFileStamp, DesktopProjectFileStat} from '../apps/ui/src/platform/desktop.ts';

/**
 * 造一份磁盘指纹。
 *
 * @param mtimeMs - 修改时间。
 * @param size - 文件字节数。
 * @returns 指纹。
 */
function stamp(mtimeMs: number, size: number): DesktopFileStamp {
    return {mtimeMs, size};
}

/**
 * 造一份作品文件指纹。
 *
 * @param projectMtime - Project.json 的 mtime。
 * @param projectSize - Project.json 的大小。
 * @returns 作品指纹。
 */
function fileStat(projectMtime: number, projectSize: number): DesktopProjectFileStat {
    return {project: stamp(projectMtime, projectSize), meta: stamp(1, 10)};
}

test('冲突标记：三种行首标记任一命中', () => {
    assert.equal(containsConflictMarkers('{\n<<<<<<< HEAD\n}\n'), true);
    assert.equal(containsConflictMarkers('=======\n'), true);
    assert.equal(containsConflictMarkers('{\n>>>>>>> theirs\n}\n'), true);
    // CRLF 同样按行首判断
    assert.equal(containsConflictMarkers('{\r\n<<<<<<< HEAD\r\n}\r\n'), true);
});

test('冲突标记：正常 JSON 与字符串内容不误报', () => {
    assert.equal(containsConflictMarkers('{\n  "name": "======="\n}\n'), false);
    assert.equal(containsConflictMarkers('{"targets": []}'), false);
    assert.equal(containsConflictMarkers('{\n  "name": "tesslo"\n}\n'), false);
});

test('外部改动：mtime 与大小都相同视为无变化', () => {
    const baseline = fileStat(100, 2048);
    assert.equal(hasExternalChange(baseline, fileStat(100, 2048)), false);
});

test('外部改动：mtime 或大小不同都视为变化', () => {
    const baseline = fileStat(100, 2048);
    assert.equal(hasExternalChange(baseline, fileStat(101, 2048)), true);
    assert.equal(hasExternalChange(baseline, fileStat(100, 2049)), true);
});

test('外部改动：tesslo.json 变化同样命中', () => {
    const baseline = fileStat(100, 2048);
    const changed: DesktopProjectFileStat = {
        project: baseline.project,
        meta: stamp(2, 10)
    };
    assert.equal(hasExternalChange(baseline, changed), true);
});

test('外部改动：未建立基线时不提示', () => {
    assert.equal(hasExternalChange(null, fileStat(100, 2048)), false);
    assert.equal(hasExternalChange(fileStat(100, 2048), null), false);
});

test('Git 徽标：isRepo / 分支与 detached 短 SHA', () => {
    assert.equal(isGitRepo(null), false);
    assert.equal(isGitRepo({isRepo: false, worktree: false}), false);
    assert.equal(isGitRepo({isRepo: true, branch: 'main', worktree: false}), true);
    assert.equal(gitBranchLabel({isRepo: true, branch: 'main', worktree: false}), 'main');
    assert.equal(gitBranchLabel({isRepo: true, head: '0123456', worktree: false}), '0123456');
    assert.equal(gitBranchLabel({isRepo: true, worktree: false}), '');
});

test('mock 宿主：git 命令在命令表内并返回约定形状', async () => {
    const commands: readonly string[] = MOCK_TAURI_HOST_COMMANDS;
    assert.ok(commands.includes('project_git_info'));
    assert.ok(commands.includes('project_file_stat'));

    const fakeWindow: Record<string, unknown> = {};
    (globalThis as {window?: unknown}).window = fakeWindow;
    try {
        new Function(MOCK_TAURI_HOST_SOURCE)();
        const internals = fakeWindow.__TAURI_INTERNALS__ as {
            invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
        };
        const control = fakeWindow.__TESSLO_MOCK__ as {
            setGitInfo: (idOrInfo: unknown, info?: unknown) => void;
            setExternalChange: (id?: string) => void;
            setConflict: (id: string, on?: boolean) => void;
            lastSave: () => {id: string; project: Record<string, unknown>} | null;
        };
        const summary = (await internals.invoke('project_create', {
            name: 'Git 用例',
            project: {targets: [{isStage: true, name: 'Stage'}]},
            options: null
        })) as {id: string};

        // 非仓库：null。
        assert.equal(await internals.invoke('project_git_info', {id: summary.id}), null);
        control.setGitInfo({isRepo: true, branch: 'main', head: null, worktree: false});
        assert.deepEqual(await internals.invoke('project_git_info', {id: summary.id}), {
            isRepo: true,
            branch: 'main',
            head: null,
            worktree: false
        });
        control.setGitInfo(null);
        assert.equal(await internals.invoke('project_git_info', {id: summary.id}), null);

        // 磁盘指纹：shape = {project, meta}，外部改动后不同。
        const before = (await internals.invoke('project_file_stat', {
            id: summary.id
        })) as DesktopProjectFileStat;
        assert.equal(typeof before.project.mtimeMs, 'number');
        assert.ok((before.project.size ?? 0) > 0);
        control.setExternalChange(summary.id);
        const after = (await internals.invoke('project_file_stat', {
            id: summary.id
        })) as DesktopProjectFileStat;
        assert.equal(hasExternalChange(before, after), true);

        // 保存记录 + 冲突标记。
        await internals.invoke('project_save', {
            id: summary.id,
            project: {targets: [{isStage: true, name: 'Saved'}]},
            thumbnail: null
        });
        assert.equal(control.lastSave()?.id, summary.id);
        control.setConflict(summary.id);
        await assert.rejects(
            () => internals.invoke('project_read', {id: summary.id}),
            /E_CONFLICT_MARKERS/
        );
    } finally {
        delete (globalThis as {window?: unknown}).window;
    }
});

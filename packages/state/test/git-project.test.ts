// Git 项目识别（Git 阶段 0）。
import test from 'node:test';
import assert from 'node:assert/strict';

import {detectGitProject, type GitProbe} from '../src/git-project.ts';

// 用内存树模拟文件系统。
const makeProbe = (tree: Record<string, string | null>): GitProbe => ({
    readText: (path: string) => tree[path] ?? null,
    isDirectory: (path: string) => Object.keys(tree).some(key => key.startsWith(`${path}/`))
});

test('作品目录本身是仓库：读出分支', () => {
    const probe = makeProbe({
        '/work/project/.git/HEAD': 'ref: refs/heads/main\n',
        '/work/project/project.json': '{}'
    });
    assert.deepEqual(detectGitProject('/work/project', probe), {
        kind: 'git',
        root: '/work/project',
        branch: 'main',
        pointer: 'directory'
    });
});

test('向上查找：作品是班级仓库里的子目录', () => {
    const probe = makeProbe({
        '/work/class/.git/HEAD': 'ref: refs/heads/2026-spring\n',
        '/work/class/students/alice/project.json': '{}'
    });
    const result = detectGitProject('/work/class/students/alice', probe);
    assert.equal(result.kind, 'git');
    assert.equal(result.kind === 'git' ? result.root : null, '/work/class');
    assert.equal(result.kind === 'git' ? result.branch : null, '2026-spring');
});

test('.git 是文件（工作树 / 子模块）也算 Git 项目', () => {
    const probe = makeProbe({'/work/wt/.git': 'gitdir: /repo/.git/worktrees/wt\n'});
    const result = detectGitProject('/work/wt', probe);
    assert.equal(result.kind, 'git');
    assert.equal(result.kind === 'git' ? result.pointer : null, 'file');
    assert.equal(result.kind === 'git' ? result.branch : null, null);
});

test('分离 HEAD：认仓库但没有分支名', () => {
    const probe = makeProbe({'/work/p/.git/HEAD': '1234567890abcdef\n'});
    const result = detectGitProject('/work/p', probe);
    assert.equal(result.kind, 'git');
    assert.equal(result.kind === 'git' ? result.branch : null, null);
});

test('边界：stopAt 之外仓库不认', () => {
    const probe = makeProbe({'/work/.git/HEAD': 'ref: refs/heads/main\n'});
    assert.deepEqual(detectGitProject('/work/project', probe, {stopAt: '/work/project'}), {kind: 'none'});
});

test('没有仓库：返回 none', () => {
    const probe = makeProbe({'/work/project/project.json': '{}'});
    assert.deepEqual(detectGitProject('/work/project', probe), {kind: 'none'});
});

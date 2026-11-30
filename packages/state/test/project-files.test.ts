// 外部改动检测与 Git 项目历史策略（Git 阶段 A）。
import test from 'node:test';
import assert from 'node:assert/strict';

// 直接引子模块：index 会连带加载对 node ESM 不友好的 scratch-storage。
import {diffFingerprints, fingerprintText, fingerprintWorkspace} from '../src/project-files.ts';
import {projectMode, shouldShowHistory, shouldWriteSnapshots} from '../src/project-mode.ts';

test('指纹：同一文本稳定，不同文本不同', () => {
    assert.equal(fingerprintText('{"a":1}'), fingerprintText('{"a":1}'));
    assert.notEqual(fingerprintText('{"a":1}'), fingerprintText('{"a":2}'));
    assert.match(fingerprintText(''), /^[0-9a-f]{16}$/);
});

test('工作区比对：改、增、删各自归类', () => {
    const before = fingerprintWorkspace({
        'tesslo.json': '{"name":"a"}',
        'project.json': '{"targets":[]}',
        'assets/a.svg': '<svg/>'
    });
    const after = fingerprintWorkspace({
        'tesslo.json': '{"name":"a"}',
        'project.json': '{"targets":[]} ',
        'assets/b.svg': '<svg/>'
    });
    const report = diffFingerprints(before, after);
    assert.deepEqual(report.changed, ['project.json']);
    assert.deepEqual(report.added, ['assets/b.svg']);
    assert.deepEqual(report.removed, ['assets/a.svg']);
    assert.equal(report.any, true);
});

test('工作区比对：没变就不打扰用户', () => {
    const files = {'tesslo.json': '{}', 'project.json': '{}'};
    const report = diffFingerprints(fingerprintWorkspace(files), fingerprintWorkspace(files));
    assert.deepEqual(report, {changed: [], added: [], removed: [], any: false});
});

test('Git 项目：不写快照、不提供历史；手动标记同样生效', () => {
    const git = {kind: 'git', root: '/w', branch: 'main', pointer: 'directory'} as const;
    assert.equal(projectMode({git}), 'git');
    assert.equal(shouldWriteSnapshots('git'), false);
    assert.equal(shouldShowHistory('git'), false);

    assert.equal(projectMode({git: {kind: 'none'}, manualGit: true}), 'git');
    assert.equal(projectMode({git: {kind: 'none'}}), 'plain');
    assert.equal(shouldWriteSnapshots('plain'), true);
    assert.equal(shouldShowHistory('plain'), true);
});

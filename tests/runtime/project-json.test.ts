// project.json 落盘与冲突检查（Git 阶段 0）。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    parseProjectJson,
    scanConflicts,
    serializeProjectJson
} from '../../apps/ui/src/engine/index.ts';

test('落盘：两空格缩进、末尾换行、内容往返不变', () => {
    const project = {targets: [{isStage: true, name: 'Stage'}]};
    const text = serializeProjectJson(project);
    assert.equal(
        text,
        '{\n  "targets": [\n    {\n      "isStage": true,\n      "name": "Stage"\n    }\n  ]\n}\n'
    );
    assert.deepEqual(JSON.parse(text), project);
});

test('冲突标记：识别未解决的合并冲突', () => {
    const text = [
        '{',
        '  "targets": [',
        '<<<<<<< HEAD',
        '    {"isStage": true}',
        '=======',
        '    {"isStage": false}',
        '>>>>>>> branch',
        '  ]',
        '}'
    ].join('\n');
    const report = scanConflicts(text);
    assert.equal(report.conflicted, true);
    assert.equal(report.markers, 3);
    const parsed = parseProjectJson(text);
    assert.equal(parsed.project, null);
    assert.match(parsed.error ?? '', /合并冲突/);
});

test('冲突标记：文件中间恰好七个等号的字符串不算冲突', () => {
    const text = '{"name": "======="}';
    assert.equal(scanConflicts(text).conflicted, false);
});

test('读入：正常文件解析成功；坏 JSON 给出原因', () => {
    const ok = parseProjectJson(serializeProjectJson({targets: []}));
    assert.deepEqual(ok.project, {targets: []});
    assert.equal(ok.error, null);
    const bad = parseProjectJson('{not json');
    assert.equal(bad.project, null);
    assert.match(bad.error ?? '', /解析失败/);
});

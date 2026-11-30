// 块 ID → 行号映射（运行高亮的基础）。
import test from 'node:test';
import assert from 'node:assert/strict';

import {emitTs, lineMapOf, lineMapsOf, type Sb3Project} from '../src/index.ts';

const PROJECT: Sb3Project = {
    targets: [
        {
            name: 'Sprite1',
            blocks: {
                hat: {
                    opcode: 'event_whenflagclicked', next: 'wait', parent: null,
                    inputs: {}, fields: {}, topLevel: true
                },
                wait: {
                    opcode: 'control_wait', next: 'repeat', parent: 'hat',
                    inputs: {DURATION: [1, [4, '0.5']]}, fields: {}
                },
                repeat: {
                    opcode: 'control_repeat', next: 'unknown', parent: 'wait',
                    inputs: {TIMES: [1, [4, '2']], SUBSTACK: [2, 'say']}, fields: {}
                },
                say: {
                    opcode: 'looks_say', next: null, parent: 'repeat',
                    inputs: {MESSAGE: [1, [10, '嗨']]}, fields: {}
                },
                unknown: {
                    opcode: 'made_up_block', next: null, parent: 'repeat',
                    inputs: {}, fields: {}
                }
            }
        }
    ]
};

test('lineMap：每条语句都能定位到自己的行', () => {
    const files = emitTs(PROJECT);
    const file = files[0];
    assert.ok(file);
    const map = lineMapOf(file);
    const lines = file.text.split('\n');
    assert.equal(map.get('wait'), lines.findIndex(line => line.includes('// wait ')) + 1);
    assert.equal(map.get('say'), lines.findIndex(line => line.includes('// say ')) + 1);
    assert.equal(map.get('repeat'), lines.findIndex(line => line.includes('// repeat ')) + 1);
    // 未支持的积木是 TODO 注释，不该被当成块 ID。
    assert.equal(map.has('TODO'), false);
});

test('lineMap：行号落在文件范围内且与生成文件一一对应', () => {
    const files = emitTs(PROJECT);
    const maps = lineMapsOf(files);
    assert.equal(maps.size, files.length);
    for (const file of files) {
        const map = maps.get(file.name);
        assert.ok(map);
        const lineCount = file.text.split('\n').length;
        for (const [, line] of map) {
            assert.ok(line >= 1 && line <= lineCount, `行号越界：${line}`);
        }
        // 每条语句注释都应有映射。
        const comments = file.text
            .split('\n')
            .filter(line => /^\s*\/\/ [A-Za-z0-9_@|.[\]-]+ /.test(line) && !line.includes('// TODO '));
        assert.equal(map.size, comments.length);
    }
});

// 导出文件名清洗单测（engine/formats/file-name.ts）。
// 逐条覆盖非法字符、控制字符、trim、60 码元截断（含代理对）、结尾点/空格、
// Windows 保留名与空名回退。
import test from 'node:test';
import assert from 'node:assert/strict';

import {sanitizeExportFileName} from '../apps/ui/src/engine/formats/file-name.ts';

test('删除路径分隔符与系统非法字符', () => {
    assert.equal(sanitizeExportFileName('a/b\\c:d*e?f"g<h>i|j'), 'abcdefghij');
});

test('删除控制字符（C0 与 DEL）', () => {
    assert.equal(sanitizeExportFileName('a\u0001b\u001fc\u007fd'), 'abcd');
});

test('trim 首尾空白', () => {
    assert.equal(sanitizeExportFileName('  作品  '), '作品');
});

test('60 码元截断，且不劈开代理对', () => {
    // 62 个 ASCII 字符 → 截到 60
    assert.equal(sanitizeExportFileName('a'.repeat(62)).length, 60);
    // 29 个 emoji（58 码元）+ 2 个 ASCII：恰 60 码元，全部字符保留（不劈开 emoji）
    const name = '🎉'.repeat(29) + 'ab';
    const result = sanitizeExportFileName(name);
    assert.equal(result.length, 60);
    assert.ok(result.endsWith('ab'));
    // 截断恰好落在代理对中间（第 60 码元是高位代理）→ 去掉半个字符
    const pairs = '😀'.repeat(30); // 60 码元，全部成对
    assert.equal(sanitizeExportFileName(pairs + '.'), pairs);
    // 末位是孤立的高位代理（截断劈开一对）→ 裁掉半字符
    assert.equal(sanitizeExportFileName('😀'.repeat(29) + '\uD83D'), '😀'.repeat(29));
});

test('剥离结尾的点与空格（含截断后再次出现）', () => {
    assert.equal(sanitizeExportFileName('作品..'), '作品');
    assert.equal(sanitizeExportFileName('作品 . '), '作品');
    // 截到 60 后剥一次结尾点还不够，代理裁剪后再剥一次
    assert.equal(sanitizeExportFileName('b'.repeat(59) + 'a..'), 'b'.repeat(59) + 'a');
});

test('Windows 保留设备名加 _ 前缀（含带扩展名形式，大小写不敏感）', () => {
    for (const base of ['con', 'prn', 'aux', 'nul', 'com1', 'com9', 'lpt1', 'lpt9']) {
        assert.equal(sanitizeExportFileName(base), `_${base}`, base);
        assert.equal(sanitizeExportFileName(base.toUpperCase()), `_${base.toUpperCase()}`, base);
        assert.equal(sanitizeExportFileName(`${base}.txt`), `_${base}.txt`, base);
    }
    // 非保留名原样通过
    assert.equal(sanitizeExportFileName('console'), 'console');
    assert.equal(sanitizeExportFileName('com10'), 'com10');
    assert.equal(sanitizeExportFileName('auxiliary'), 'auxiliary');
});

test('清洗后为空回退「未命名作品」', () => {
    assert.equal(sanitizeExportFileName(''), '未命名作品');
    assert.equal(sanitizeExportFileName('   '), '未命名作品');
    assert.equal(sanitizeExportFileName('///'), '未命名作品');
    assert.equal(sanitizeExportFileName('...'), '未命名作品');
    assert.equal(sanitizeExportFileName('\u0007'), '未命名作品');
});

test('正常中文与混合名通过', () => {
    assert.equal(sanitizeExportFileName('示例作品'), '示例作品');
    assert.equal(sanitizeExportFileName('my-作品_v2 (1)'), 'my-作品_v2 (1)');
});

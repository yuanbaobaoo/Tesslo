// 导出文件名清洗单测（跨平台合法：三平台最严口径，node:test）。
import test from 'node:test';
import assert from 'node:assert/strict';
// 深路径 import：barrel（index.ts）引到 .tsx，node 原生 strip-types 不支持
import {sanitizeExportFileName} from '../src/export/file-name.ts';

test('sanitizeExportFileName：保留中文与常规字符', () => {
    assert.equal(sanitizeExportFileName('我的游戏 2'), '我的游戏 2');
});

test('sanitizeExportFileName：去掉路径分隔符、非法字符与控制字符', () => {
    assert.equal(sanitizeExportFileName('a/b\\c:d*e?f"g<h>i|j'), 'abcdefghij');
    assert.equal(sanitizeExportFileName('坏\u0000名\u001f字\u007f'), '坏名字');
});

test('sanitizeExportFileName：剥离结尾的点与空格（Windows 会静默剥离）', () => {
    assert.equal(sanitizeExportFileName('我的作品... '), '我的作品');
    assert.equal(sanitizeExportFileName('a. . .'), 'a');
});

test('sanitizeExportFileName：避开 Windows 保留设备名', () => {
    assert.equal(sanitizeExportFileName('CON'), '_CON');
    assert.equal(sanitizeExportFileName('con'), '_con');
    assert.equal(sanitizeExportFileName('aux.html'), '_aux.html');
    assert.equal(sanitizeExportFileName('COM1'), '_COM1');
    // 仅整个主体命中才算：普通词不受影响
    assert.equal(sanitizeExportFileName('console'), 'console');
    assert.equal(sanitizeExportFileName('com0'), 'com0');
});

test('sanitizeExportFileName：空名与只剩非法字符时回退', () => {
    assert.equal(sanitizeExportFileName(''), '未命名作品');
    assert.equal(sanitizeExportFileName('   '), '未命名作品');
    assert.equal(sanitizeExportFileName('...'), '未命名作品');
    assert.equal(sanitizeExportFileName('///'), '未命名作品');
});

test('sanitizeExportFileName：限长 60 码元', () => {
    assert.equal(sanitizeExportFileName('字'.repeat(80)).length, 60);
    assert.equal(sanitizeExportFileName('字'.repeat(59)), '字'.repeat(59));
});

test('sanitizeExportFileName：截断不劈开代理对', () => {
    const emoji = '\u{1F600}';
    // 61 码元处落在半个 emoji 上：丢掉半个字符（1 + 29 × 2 = 59 码元）
    const clipped = sanitizeExportFileName(`x${emoji.repeat(61)}`);
    assert.equal(clipped.length, 59);
    assert.ok(clipped.endsWith(emoji), '以完整 emoji 结尾');
    // 截到 60 码元恰好完整：不做多余截断
    assert.equal(sanitizeExportFileName(`${emoji.repeat(30)}x`).length, 60);
});

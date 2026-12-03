// 保存门控单测：加载中/加载失败/编辑器未就绪/允许四类结论与优先级。
//
// save-gate.ts 是纯模块（不碰 DOM/宿主），node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {evaluateSaveGate} from '../apps/ui/src/editor/save-gate.ts';

test('加载中：拒绝写回并提示作品还没加载好', () => {
    const result = evaluateSaveGate({loadState: 'loading', editorReady: true});
    assert.equal(result.allowed, false);
    assert.equal(result.title, '作品还没加载好');
    assert.equal(result.message, '作品还在加载，请稍后再试。');
});

test('加载失败：拒绝写回，避免空工程覆盖原作品', () => {
    const result = evaluateSaveGate({loadState: 'failed', editorReady: true});
    assert.equal(result.allowed, false);
    assert.equal(result.title, '这次没有保存');
    assert.match(result.message, /没有成功加载/);
});

test('编辑器未就绪：加载成功但舞台尚未初始化时拒绝写回', () => {
    const result = evaluateSaveGate({loadState: 'loaded', editorReady: false});
    assert.equal(result.allowed, false);
    assert.equal(result.title, '保存失败');
    assert.equal(result.message, '编辑器还没准备好，请稍后再试。');
});

test('加载成功且编辑器就绪：允许写回', () => {
    const result = evaluateSaveGate({loadState: 'loaded', editorReady: true});
    assert.equal(result.allowed, true);
    assert.equal(result.title, '');
    assert.equal(result.message, '');
});

test('门控优先级：加载中优先于编辑器未就绪', () => {
    const result = evaluateSaveGate({loadState: 'loading', editorReady: false});
    assert.equal(result.title, '作品还没加载好');
});

test('门控优先级：加载失败优先于编辑器未就绪', () => {
    const result = evaluateSaveGate({loadState: 'failed', editorReady: false});
    assert.equal(result.title, '这次没有保存');
});

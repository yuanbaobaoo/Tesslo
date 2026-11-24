// 保存闸门单测：只有"已加载并显示"才放行；加载失败与其余未就绪状态一律拒绝。
import test from 'node:test';
import assert from 'node:assert/strict';
// 深路径 import：barrel（index.ts）引到 .tsx，node 原生 strip-types 不支持
import {gateSave, readLoadingState} from '../src/editor/save-gate.ts';

test('readLoadingState：从引擎状态里逐层取出 loadingState', () => {
    assert.equal(readLoadingState({scratchGui: {projectState: {loadingState: 'SHOWING_WITH_ID'}}}), 'SHOWING_WITH_ID');
    assert.equal(readLoadingState({}), undefined);
    assert.equal(readLoadingState({scratchGui: null}), undefined);
    assert.equal(readLoadingState({scratchGui: {projectState: {}}}), undefined);
    assert.equal(readLoadingState({scratchGui: {projectState: {loadingState: 42}}}), undefined);
    assert.equal(readLoadingState(null), undefined);
    assert.equal(readLoadingState(undefined), undefined);
});

test('gateSave：作品已加载并显示时允许保存', () => {
    assert.deepEqual(gateSave('SHOWING_WITH_ID'), {kind: 'allowed'});
    assert.deepEqual(gateSave('SHOWING_WITHOUT_ID'), {kind: 'allowed'});
});

test('gateSave：加载失败时拒绝，并提示不要覆盖与可回滚', () => {
    const gate = gateSave('ERROR');
    assert.equal(gate.kind, 'blocked');
    if (gate.kind === 'blocked') {
        assert.equal(gate.title, '这次没有保存');
        assert.ok(gate.text.includes('没有成功加载'), '说明原因');
        assert.ok(gate.text.includes('历史版本'), '给出恢复路径');
    }
});

test('gateSave：仍在加载或取不到状态时拒绝，提示稍后再保存', () => {
    for (const state of ['NOT_LOADED', 'FETCHING_WITH_ID', 'LOADING_VM_WITH_ID', 'LOADING_VM_NEW_DEFAULT',
        'FETCHING_NEW_DEFAULT', undefined, null, '']) {
        const gate = gateSave(state);
        assert.equal(gate.kind, 'blocked', `应拒绝：${String(state)}`);
        if (gate.kind === 'blocked') {
            assert.equal(gate.title, '作品还没加载好');
            assert.ok(!gate.text.includes('没有成功加载'), '不要把"加载中"说成"加载失败"');
        }
    }
});

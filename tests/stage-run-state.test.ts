// 舞台头部绿旗/停止激活态判定单测（对拍上游 scratch-gui 的 vmStatus.running 口径）：
// 「存在未结束的脚本线程」才算运行中，绿旗与停止用同一个判据同时激活。
//
// resolveControlState 是纯函数（零内部依赖、不碰 DOM），可直接 node:test import。

import test from 'node:test';
import assert from 'node:assert/strict';

import {resolveControlState} from '../apps/ui/src/stage/run-state.ts';

test('无未结束线程时绿旗与停止都不激活', () => {
    assert.deepEqual(resolveControlState(0), {flagActive: false, stopActive: false});
});

test('有未结束线程时绿旗与停止同时激活', () => {
    assert.deepEqual(resolveControlState(1), {flagActive: true, stopActive: true});
    assert.deepEqual(resolveControlState(7), {flagActive: true, stopActive: true});
});

test('未加载工程（-1）等价于空闲', () => {
    assert.deepEqual(resolveControlState(-1), {flagActive: false, stopActive: false});
});

test('非法输入按空闲处理', () => {
    assert.deepEqual(resolveControlState(Number.NaN), {flagActive: false, stopActive: false});
    assert.deepEqual(resolveControlState(Number.POSITIVE_INFINITY), {
        flagActive: false,
        stopActive: false
    });
});

test('绿旗与停止的激活态恒同源（上游 controls.jsx 传同一个 active）', () => {
    for (const count of [-1, 0, 1, 5]) {
        const state = resolveControlState(count);
        assert.equal(state.flagActive, state.stopActive);
    }
});

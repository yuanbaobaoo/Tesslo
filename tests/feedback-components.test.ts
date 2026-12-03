// 反馈组件崩溃兜底契约：fatal-error.ts 的首错保留与任意抛出值归一。
//
// 说明：三个反馈组件本体是 SFC，node:test 无法编译 .vue；组件文案与结构的
// 浏览器态验证由调试页冒烟承担（详见 docs/architecture.md 的 M7-5a 小节）。

import test from 'node:test';
import assert from 'node:assert/strict';

import {fatalErrorState, reportFatalError} from '../apps/ui/src/components/fatal-error.ts';

test('首错保留：重复上报不改写第一条记录', () => {
    fatalErrorState.entry = null;
    const first = new Error('第一条错误');
    reportFatalError(first);
    const recorded = fatalErrorState.entry;
    assert.ok(recorded !== null);
    assert.equal(recorded.message, '第一条错误');
    // 第二条（模拟首错的副作用）不覆盖
    reportFatalError(new Error('第二条错误'));
    assert.equal(fatalErrorState.entry, recorded);
    assert.equal(recorded.message, '第一条错误');
});

test('归一化：非 Error 抛出值字符串化，空串用占位文本', () => {
    fatalErrorState.entry = null;
    reportFatalError('字符串错误');
    assert.equal(fatalErrorState.entry?.message, '字符串错误');

    fatalErrorState.entry = null;
    reportFatalError(undefined);
    assert.equal(fatalErrorState.entry?.message, 'undefined');

    fatalErrorState.entry = null;
    reportFatalError('');
    assert.equal(fatalErrorState.entry?.message, 'Unknown error');
});

test('归一化：Error 保留 message，缺堆栈时回退为 message', () => {
    fatalErrorState.entry = null;
    const error = new Error('带堆栈的错误');
    reportFatalError(error);
    assert.equal(fatalErrorState.entry?.message, '带堆栈的错误');
    if (error.stack !== undefined) {
        assert.equal(fatalErrorState.entry?.stack, error.stack);
    } else {
        assert.equal(fatalErrorState.entry?.stack, '带堆栈的错误');
    }
});

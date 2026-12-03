// 角度提交纯函数单测：文本提交（master doClassValidation_）与拨盘提交（ROUND = 15）。
// angle-model.ts 是不碰 DOM 的纯模块。

import test from 'node:test';
import assert from 'node:assert/strict';

import {parseAngleText, snapDialAngle} from '../apps/ui/src/editor/fields/angle-model.ts';

test('文本提交：常见角度落在 (-180, 180]', () => {
    assert.equal(parseAngleText('90'), 90);
    assert.equal(parseAngleText('270'), -90);
    assert.equal(parseAngleText('-90'), -90);
    assert.equal(parseAngleText('180'), 180);
    assert.equal(parseAngleText('365'), 5);
    assert.equal(parseAngleText('-181'), 179);
    assert.equal(parseAngleText('0'), 0);
});

test('文本提交：-180 等价折算为 180（-180 % 360 = 180，不触发负角分支）', () => {
    assert.equal(parseAngleText('-180'), 180);
});

test('文本提交：空串按 0（master parseFloat(text || 0)）', () => {
    assert.equal(parseAngleText(''), 0);
    assert.equal(parseAngleText('   '), 0);
});

test('文本提交：非数字返回 null（调用方回退旧值）', () => {
    assert.equal(parseAngleText('abc'), null);
    assert.equal(parseAngleText('1.2.3'), null);
});

test('拨盘提交：按 15° 取整后再归一化', () => {
    assert.equal(snapDialAngle(187), 180);
    assert.equal(snapDialAngle(-100), -105);
    assert.equal(snapDialAngle(90), 90);
    assert.equal(snapDialAngle(269), -90);
    assert.equal(snapDialAngle(7), 0);
    assert.equal(snapDialAngle(8), 15);
});

test('拨盘提交：步长 ≤ 0 表示不取整，仅归一化', () => {
    assert.equal(snapDialAngle(187, 0), -173);
    assert.equal(snapDialAngle(-100, 0), -100);
});

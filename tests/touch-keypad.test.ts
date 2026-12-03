// 触屏参数软键盘（N2-B）纯逻辑单测：按键演算（数字/小数点/负号/前导零/
// 位数上限/退格/清空）、草稿合法性与实时预览、数字约束与角度归一化提交、
// 面板定位钳位与槽位可见性判定。keypad-model.ts 不碰 DOM，node:test 直接引用。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    KEYPAD_MAX_DIGITS,
    applyKeypadEntry,
    applyKeypadKey,
    initialKeypadDraft,
    isAnchorVisible,
    keypadCommitText,
    keypadDigitCount,
    keypadDraftValue,
    keypadPreviewText,
    placeKeypadNearAnchor
} from '../apps/ui/src/editor/touch/keypad-model.ts';

test('数字键：追加与位数统计', () => {
    assert.equal(applyKeypadKey('', '7'), '7');
    assert.equal(applyKeypadKey('7', '8'), '78');
    assert.equal(applyKeypadKey('78', '9'), '789');
    assert.equal(keypadDigitCount('78.9'), 3);
    assert.equal(keypadDigitCount('-78'), 2);
});

test('前导零：05 → 5，0. 保留', () => {
    assert.equal(applyKeypadKey('0', '5'), '5');
    assert.equal(applyKeypadKey('0', '0'), '0');
    assert.equal(applyKeypadKey('0', '.'), '0.');
    assert.equal(applyKeypadKey('0.', '5'), '0.5');
    assert.equal(applyKeypadKey('-0', '5'), '-5');
    // 中间与小数部分的 0 正常保留
    assert.equal(applyKeypadKey('10', '0'), '100');
    assert.equal(applyKeypadKey('1.0', '5'), '1.05');
});

test('小数点：全局只允许一个，空草稿补前导零', () => {
    assert.equal(applyKeypadKey('', '.'), '0.');
    assert.equal(applyKeypadKey('-', '.'), '-0.');
    assert.equal(applyKeypadKey('12', '.'), '12.');
    assert.equal(applyKeypadKey('12.', '.'), '12.');
    assert.equal(applyKeypadKey('1.2', '.'), '1.2');
    assert.equal(applyKeypadKey('1.2', '3'), '1.23');
});

test('负号：只在开头且可切换', () => {
    assert.equal(applyKeypadKey('', '-'), '-');
    assert.equal(applyKeypadKey('12', '-'), '-12');
    assert.equal(applyKeypadKey('12.5', '-'), '-12.5');
    assert.equal(applyKeypadKey('-12', '-'), '12');
    assert.equal(applyKeypadKey('-', '-'), '');
    // 负号后再输入数字仍是最前面
    assert.equal(applyKeypadKey('-', '5'), '-5');
    assert.equal(applyKeypadKey('-0.5', '2'), '-0.52');
});

test('位数上限：达到上限后数字键不再追加', () => {
    const fullNumber = '12345678';
    assert.equal(fullNumber.length, KEYPAD_MAX_DIGITS);
    assert.equal(applyKeypadKey(fullNumber, '9'), fullNumber);
    // 小数点与负号不计入位数，仍可操作
    assert.equal(applyKeypadKey(fullNumber, '.'), `${fullNumber}.`);
    assert.equal(applyKeypadKey(`-${fullNumber}`, '-'), fullNumber);
    // 小数部分同样计入上限
    assert.equal(applyKeypadKey('12345.678', '9'), '12345.678');
});

test('退格与清空', () => {
    assert.equal(applyKeypadKey('12', 'backspace'), '1');
    assert.equal(applyKeypadKey('1', 'backspace'), '');
    assert.equal(applyKeypadKey('', 'backspace'), '');
    assert.equal(applyKeypadKey('-12.5', 'backspace'), '-12.');
    assert.equal(applyKeypadKey('123', 'clear'), '');
    assert.equal(applyKeypadKey('', 'clear'), '');
});

test('草稿合法性：空草稿与中间态非法', () => {
    assert.equal(keypadDraftValue(''), null);
    assert.equal(keypadDraftValue('-'), null);
    assert.equal(keypadDraftValue('.'), null);
    assert.equal(keypadDraftValue('-.'), null);
    assert.equal(keypadDraftValue('12'), 12);
    assert.equal(keypadDraftValue('-3.5'), -3.5);
    // 末尾小数点视为合法数字（Number('1.') === 1）
    assert.equal(keypadDraftValue('1.'), 1);
    assert.equal(keypadDraftValue('0.'), 0);
});

test('实时预览：数字规范化、角度按 (-180, 180] 归一', () => {
    assert.equal(keypadPreviewText('25', 'number'), '25');
    assert.equal(keypadPreviewText('1.50', 'number'), '1.5');
    assert.equal(keypadPreviewText('1.', 'number'), '1');
    assert.equal(keypadPreviewText('', 'number'), null);
    // 角度：270 → -90、180 保留、-180 → 180、-270 → 90
    assert.equal(keypadPreviewText('270', 'angle'), '-90');
    assert.equal(keypadPreviewText('180', 'angle'), '180');
    assert.equal(keypadPreviewText('-180', 'angle'), '180');
    assert.equal(keypadPreviewText('-270', 'angle'), '90');
    assert.equal(keypadPreviewText('', 'angle'), null);
});

test('提交文本：数字按 min/precision 约束，角度归一化', () => {
    assert.equal(keypadCommitText('25', 'number'), '25');
    assert.equal(keypadCommitText('1.6', 'number', undefined, 1), '2');
    assert.equal(keypadCommitText('-5', 'number', 0), '0');
    assert.equal(keypadCommitText('3', 'number', 0, 1), '3');
    assert.equal(keypadCommitText('', 'number'), null);
    assert.equal(keypadCommitText('-', 'number'), null);
    assert.equal(keypadCommitText('270', 'angle'), '-90');
    assert.equal(keypadCommitText('-180', 'angle'), '180');
    assert.equal(keypadCommitText('', 'angle'), null);
});

test('初始草稿：字段值规范化，非法值从空草稿开始', () => {
    assert.equal(initialKeypadDraft('10'), '10');
    assert.equal(initialKeypadDraft('-2.50'), '-2.5');
    assert.equal(initialKeypadDraft('0'), '0');
    assert.equal(initialKeypadDraft(''), '');
    assert.equal(initialKeypadDraft('abc'), '');
});

test('整段替换：打开时旧值 10，先按 2、5 得到 25', () => {
    // 打开键盘：草稿是字段旧值，replaceNext = true（文本编辑器全选语义）
    let state = applyKeypadEntry({draft: '10', replaceNext: true}, '2');
    assert.deepEqual(state, {draft: '2', replaceNext: false});
    state = applyKeypadEntry(state, '5');
    assert.deepEqual(state, {draft: '25', replaceNext: false});
    // 小数点同样整段替换
    assert.deepEqual(applyKeypadEntry({draft: '10', replaceNext: true}, '.'), {
        draft: '0.',
        replaceNext: false
    });
    // 退格/清空/负号按当前草稿编辑，不整段替换
    assert.deepEqual(applyKeypadEntry({draft: '10', replaceNext: true}, 'backspace'), {
        draft: '1',
        replaceNext: false
    });
    assert.deepEqual(applyKeypadEntry({draft: '10', replaceNext: true}, 'clear'), {
        draft: '',
        replaceNext: false
    });
    assert.deepEqual(applyKeypadEntry({draft: '10', replaceNext: true}, '-'), {
        draft: '-10',
        replaceNext: false
    });
    // 首键替换后不再替换
    assert.deepEqual(applyKeypadEntry({draft: '25', replaceNext: false}, '5'), {
        draft: '255',
        replaceNext: false
    });
    // 空草稿打开时首键仍是正常追加
    assert.deepEqual(applyKeypadEntry({draft: '', replaceNext: true}, '7'), {
        draft: '7',
        replaceNext: false
    });
});

test('定位：下方优先、空间不足翻上方', () => {
    const anchor = {left: 100, top: 100, width: 120, height: 32};
    const below = placeKeypadNearAnchor(anchor, 240, 282, 1280, 860);
    assert.equal(below.flipped, false);
    assert.equal(below.top, 100 + 32 + 6);
    assert.equal(below.left, 100 + 60 - 120);
    assert.equal(below.overlapsAnchor, false);

    const lowAnchor = {left: 100, top: 700, width: 120, height: 40};
    const above = placeKeypadNearAnchor(lowAnchor, 240, 300, 1280, 860);
    assert.equal(above.flipped, true);
    assert.equal(above.top, 700 - 6 - 300);
    assert.equal(above.overlapsAnchor, false);
});

test('定位：水平/垂直都钳制在视口内（720×600 小屏）', () => {
    const anchor = {left: 600, top: 560, width: 100, height: 30};
    const placement = placeKeypadNearAnchor(anchor, 240, 300, 720, 600);
    assert.ok(placement.left >= 8);
    assert.ok(placement.left + placement.width <= 720 - 8);
    assert.ok(placement.top >= 8);
    assert.ok(placement.top + placement.height <= 600 - 8);
    assert.equal(placement.flipped, true);
});

test('定位：面板比视口大时收缩到视口尺寸并报告遮挡', () => {
    const anchor = {left: 50, top: 50, width: 60, height: 20};
    const placement = placeKeypadNearAnchor(anchor, 240, 300, 200, 150);
    assert.ok(placement.width <= 200 - 16);
    assert.ok(placement.height <= 150 - 16);
    assert.ok(placement.left >= 8);
    assert.ok(placement.top >= 8);
    assert.ok(placement.left + placement.width <= 200 - 8);
    assert.ok(placement.top + placement.height <= 150 - 8);
    assert.equal(placement.overlapsAnchor, true);
});

test('槽位可见性：完整落在视口内才算可见', () => {
    assert.equal(isAnchorVisible({left: 10, top: 10, width: 100, height: 30}, 720, 600), true);
    assert.equal(isAnchorVisible({left: -5, top: 10, width: 100, height: 30}, 720, 600), false);
    assert.equal(isAnchorVisible({left: 10, top: 580, width: 100, height: 30}, 720, 600), false);
});

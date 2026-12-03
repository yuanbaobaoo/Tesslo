// PM-S13 键盘转发判定单测（对拍 master `vm-listener-hoc#handleKeyDown`）：
// 只有 document / document.body / SVGElement（含 SVG 内部元素）目标放行；
// 其余 HTML 目标（输入框、按钮、div、canvas、contentEditable）一律跳过。
//
// shouldForwardKey 是纯函数，document/SVGElement 用极简替身挂 globalThis
// （jsdom-free，参照 tests/vector-select.test.ts 的做法）。

import test from 'node:test';
import assert from 'node:assert/strict';

import {shouldForwardKey} from '../apps/ui/src/stage/key-filter.ts';

/**
 * 极简元素替身：只承载标签名（判定不看标签，仅用于区分目标实例）。
 */
class FakeElement {
    /**
     * 标签名（大写，模拟 DOM 口径）。
     */
    tagName: string;

    /**
     * @param tagName - 标签名。
     */
    constructor(tagName: string) {
        this.tagName = tagName;
    }
}

/**
 * SVGElement 替身：`instanceof` 判定用（SVG 内部元素同一构造器）。
 */
class FakeSvgElement extends FakeElement {
    /**
     * @param tagName - 标签名。
     */
    constructor(tagName = 'svg') {
        super(tagName);
    }
}

/**
 * Document 替身：body 为普通对象，覆盖 `target === document.body` 的判定面。
 */
const fakeBody = new FakeElement('BODY');
const fakeDocument = {body: fakeBody};

globalThis.document = fakeDocument as unknown as Document;
globalThis.SVGElement = FakeSvgElement as unknown as typeof SVGElement;

test('document 与 document.body 放行（master 的首个分支）', () => {
    assert.equal(shouldForwardKey(fakeDocument as unknown as EventTarget), true);
    assert.equal(shouldForwardKey(fakeBody as unknown as EventTarget), true);
});

test('SVGElement 及其内部元素放行（积木工作区是 SVG）', () => {
    assert.equal(shouldForwardKey(new FakeSvgElement('svg') as unknown as EventTarget), true);
    assert.equal(shouldForwardKey(new FakeSvgElement('rect') as unknown as EventTarget), true);
    assert.equal(shouldForwardKey(new FakeSvgElement('text') as unknown as EventTarget), true);
});

test('打字控件跳过：INPUT / TEXTAREA / SELECT', () => {
    assert.equal(shouldForwardKey(new FakeElement('INPUT') as unknown as EventTarget), false);
    assert.equal(shouldForwardKey(new FakeElement('TEXTAREA') as unknown as EventTarget), false);
    assert.equal(shouldForwardKey(new FakeElement('SELECT') as unknown as EventTarget), false);
});

test('普通 HTML 元素跳过：按钮 / div / contentEditable 容器', () => {
    assert.equal(shouldForwardKey(new FakeElement('BUTTON') as unknown as EventTarget), false);
    assert.equal(shouldForwardKey(new FakeElement('DIV') as unknown as EventTarget), false);
    assert.equal(shouldForwardKey(new FakeElement('A') as unknown as EventTarget), false);
});

test('canvas 跳过（未加 tabindex 时点击后焦点仍在 body，与 master 一致）', () => {
    assert.equal(shouldForwardKey(new FakeElement('CANVAS') as unknown as EventTarget), false);
});

test('null 与非元素目标跳过', () => {
    assert.equal(shouldForwardKey(null), false);
    assert.equal(shouldForwardKey({} as unknown as EventTarget), false);
});

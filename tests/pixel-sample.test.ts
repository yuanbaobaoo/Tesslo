// 吸管像素取样单测（PM-K07）：RGBA 字节序像素数组按坐标取色，
// 越界与透明像素返回 null，非整坐标向下取整。纯函数零 DOM 直接覆盖。

import test from 'node:test';
import assert from 'node:assert/strict';

import {sampleHexAt} from '../apps/ui/src/editor/paint/pixel-sample.ts';

/**
 * 2×2 红色不透明画布的像素数组（RGBA 字节序）。
 */
function redPixels(): Uint8ClampedArray {
    return new Uint8ClampedArray([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
}

test('不透明像素返回 #rrggbb', () => {
    assert.equal(sampleHexAt(redPixels(), 2, 2, 0, 0), '#ff0000');
    assert.equal(sampleHexAt(redPixels(), 2, 2, 1, 1), '#ff0000');
});

test('透明像素（alpha 0）返回 null', () => {
    const data = redPixels();
    data[3] = 0;
    assert.equal(sampleHexAt(data, 2, 2, 0, 0), null);
    assert.equal(sampleHexAt(data, 2, 2, 1, 1), '#ff0000');
});

test('越界坐标返回 null', () => {
    const data = redPixels();
    assert.equal(sampleHexAt(data, 2, 2, -1, 0), null);
    assert.equal(sampleHexAt(data, 2, 2, 0, -1), null);
    assert.equal(sampleHexAt(data, 2, 2, 2, 0), null);
    assert.equal(sampleHexAt(data, 2, 2, 0, 2), null);
});

test('非整坐标向下取整到所在像素', () => {
    assert.equal(sampleHexAt(redPixels(), 2, 2, 0.9, 1.9), '#ff0000');
    assert.equal(sampleHexAt(redPixels(), 2, 2, 2.5, 0), null);
});

test('字节长度不足宽高声明时防御返回 null', () => {
    assert.equal(sampleHexAt(new Uint8ClampedArray(4), 2, 2, 0, 0), null);
});

test('其他颜色通道取值正确', () => {
    const data = new Uint8ClampedArray([0x12, 0x34, 0x56, 0xff]);
    assert.equal(sampleHexAt(data, 1, 1, 0, 0), '#123456');
});

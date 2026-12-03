// 位图渐变单测：位图选区颜色映射（stroke 当 fill、0 宽描边、MIXED、thickness）、
// 洪水填充遮罩与包围盒、选区取色、位图渐变几何与 rgba 串。
//
// 纯函数直接断言；画布合成函数不在此覆盖（浏览器冒烟验证）。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    bitmapGradientGeometry,
    bitmapSelectionItems,
    colorToCanvasColor,
    floodFillMask,
    maskBounds,
    readBitmapColorState,
    sampleBitmapSelectionColors,
    type BitmapColorItem
} from '../apps/ui/src/editor/paint/bitmap/gradient.ts';
import {GRADIENT_MIXED} from '../apps/ui/src/editor/paint/vector/gradient.ts';

/**
 * 断言数字近似相等。
 *
 * @param actual - 实际值。
 * @param expected - 期望值。
 * @param epsilon - 容差。
 */
function assertNear(actual: number, expected: number, epsilon = 1e-9): void {
    assert.ok(
        Math.abs(actual - expected) <= epsilon,
        `期望 ${actual} ≈ ${expected}（容差 ${epsilon}）`
    );
}

/**
 * 构造颜色条目。
 *
 * @param overrides - 覆盖字段。
 * @returns 颜色条目。
 */
function item(overrides: Partial<BitmapColorItem> = {}): BitmapColorItem {
    return {
        fillColor: null,
        fillColor2: null,
        fillGradientType: 'solid',
        strokeColor: null,
        strokeColor2: null,
        strokeGradientType: 'solid',
        strokeWidth: 0,
        ...overrides
    };
}

/**
 * 造一张 RGBA 像素图并画一个矩形色块。
 *
 * @param width - 宽。
 * @param height - 高。
 * @param rect - 色块区域（含左上、不含右下）。
 * @param color - 色块颜色 [r,g,b,a]。
 * @returns 像素数据。
 */
function pixelCanvas(
    width: number,
    height: number,
    rect: {x: number; y: number; width: number; height: number},
    color: [number, number, number, number]
): Uint8ClampedArray {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = rect.y; y < rect.y + rect.height; y += 1) {
        for (let x = rect.x; x < rect.x + rect.width; x += 1) {
            const offset = (y * width + x) * 4;
            data[offset] = color[0];
            data[offset + 1] = color[1];
            data[offset + 2] = color[2];
            data[offset + 3] = color[3];
        }
    }
    return data;
}

test('readBitmapColorState：stroke 当 fill、渐变类型与 thickness', () => {
    const state = readBitmapColorState([
        item({
            fillColor: '#111111',
            fillColor2: '#222222',
            fillGradientType: 'solid',
            strokeColor: '#ff0000',
            strokeColor2: '#00ff00',
            strokeGradientType: 'radial',
            strokeWidth: 8
        })
    ]);
    assert.equal(state.fillColor, '#ff0000');
    assert.equal(state.fillColor2, '#00ff00');
    assert.equal(state.fillGradientType, 'radial');
    assert.equal(state.thickness, 8);
});

test('readBitmapColorState：0 宽描边主色为透明、类型回落 solid、次色保留', () => {
    const state = readBitmapColorState([
        item({
            strokeColor: '#ff0000',
            strokeColor2: '#00ff00',
            strokeGradientType: 'vertical',
            strokeWidth: 0
        })
    ]);
    assert.equal(state.fillColor, null);
    assert.equal(state.fillColor2, '#00ff00');
    assert.equal(state.fillGradientType, 'solid');
    assert.equal(state.thickness, null);
});

test('readBitmapColorState：多选颜色/类型不一致 → MIXED', () => {
    const colors = readBitmapColorState([
        item({fillColor: '#111111', fillColor2: '#222222', fillGradientType: 'horizontal'}),
        item({fillColor: '#333333', fillColor2: '#222222', fillGradientType: 'horizontal'})
    ]);
    assert.equal(colors.fillColor, GRADIENT_MIXED);
    assert.equal(colors.fillColor2, '#222222');
    assert.equal(colors.fillGradientType, 'horizontal');

    const types = readBitmapColorState([
        item({fillColor: '#111111', fillGradientType: 'horizontal'}),
        item({fillColor: '#111111', fillGradientType: 'radial'})
    ]);
    assert.equal(types.fillColor, GRADIENT_MIXED);
    assert.equal(types.fillColor2, GRADIENT_MIXED);
    assert.equal(types.fillGradientType, 'solid');
});

test('readBitmapColorState：无描边时回退填充色；空选中集为透明', () => {
    const solid = readBitmapColorState([item({fillColor: '#abcdef', fillGradientType: 'solid'})]);
    assert.equal(solid.fillColor, '#abcdef');
    assert.equal(solid.fillColor2, null);
    assert.equal(solid.fillGradientType, 'solid');
    assert.deepEqual(readBitmapColorState([]), {
        fillColor: null,
        fillColor2: null,
        fillGradientType: 'solid',
        thickness: null
    });
});

test('bitmapSelectionItems：单一颜色经 stroke→fill 映射回纯色', () => {
    const state = readBitmapColorState(bitmapSelectionItems(['#3366ff']));
    assert.equal(state.fillColor, '#3366ff');
    assert.equal(state.fillGradientType, 'solid');
    const mixed = readBitmapColorState(bitmapSelectionItems(['#3366ff', '#ff6633']));
    assert.equal(mixed.fillColor, GRADIENT_MIXED);
    assert.equal(mixed.fillColor2, null);
});

test('floodFillMask：四邻域连通区域与包围盒', () => {
    const width = 6;
    const height = 5;
    // 左 2x4 红色块、右 2x2 蓝色块，其余透明。
    let data = pixelCanvas(width, height, {x: 0, y: 0, width: 2, height: 4}, [255, 0, 0, 255]);
    const blue = pixelCanvas(width, height, {x: 3, y: 1, width: 2, height: 2}, [0, 0, 255, 255]);
    for (let index = 0; index < data.length; index += 1) {
        if ((blue[index] ?? 0) !== 0) {
            data[index] = blue[index] as number;
        }
    }
    const red = floodFillMask(data, width, height, 0, 0);
    assert.equal(
        red.mask.reduce((sum, value) => sum + value, 0),
        8
    );
    assert.deepEqual(red.bounds, {x: 0, y: 0, width: 2, height: 4});
    // 透明区域也可作为种子（透明填充/渐变落色）；透明区绕过红块连通到整幅画布。
    const transparent = floodFillMask(data, width, height, 4, 0);
    assert.deepEqual(transparent.bounds, {x: 0, y: 0, width: 6, height: 5});
    // 越界返回空遮罩。
    assert.deepEqual(floodFillMask(data, width, height, -1, 0).bounds, null);
});

test('maskBounds：裁掉四周空白，空遮罩返回 null', () => {
    const mask = new Uint8Array(20);
    mask[1 * 4 + 1] = 1;
    mask[2 * 4 + 2] = 1;
    assert.deepEqual(maskBounds(mask, 4, 5), {x: 1, y: 1, width: 2, height: 2});
    assert.equal(maskBounds(new Uint8Array(20), 4, 5), null);
});

test('sampleBitmapSelectionColors：单色/多色/透明与越界裁切', () => {
    const width = 4;
    const height = 4;
    const data = pixelCanvas(width, height, {x: 0, y: 0, width: 2, height: 2}, [255, 0, 0, 255]);
    const second = pixelCanvas(width, height, {x: 2, y: 0, width: 2, height: 2}, [0, 255, 0, 255]);
    const mixedData = new Uint8ClampedArray(data);
    for (let index = 0; index < mixedData.length; index += 1) {
        if ((second[index] ?? 0) !== 0) {
            mixedData[index] = second[index] as number;
        }
    }
    const single = sampleBitmapSelectionColors(data, width, height, {
        x: 0,
        y: 0,
        width: 2,
        height: 2
    });
    assert.deepEqual(single.colors, ['#ff0000']);
    assert.equal(single.hasOpaque, true);
    assert.equal(single.overflow, false);
    const mixed = sampleBitmapSelectionColors(mixedData, width, height, {
        x: 0,
        y: 0,
        width: 4,
        height: 2
    });
    assert.equal(mixed.hasOpaque, true);
    assert.equal(mixed.colors.length, 2);
    assert.equal(mixed.overflow, false);
    const empty = sampleBitmapSelectionColors(data, width, height, {
        x: 3,
        y: 3,
        width: 9,
        height: 9
    });
    assert.equal(empty.hasOpaque, false);
    assert.deepEqual(empty.colors, []);
});

test('bitmapGradientGeometry：命中 bbox 端点与点击点圆心、minSize 外扩', () => {
    const bounds = {x: 10, y: 20, width: 100, height: 40};
    const horizontal = bitmapGradientGeometry('horizontal', bounds, null);
    assert.equal(horizontal.kind, 'linear');
    if (horizontal.kind === 'linear') {
        assertNear(horizontal.x1, 10);
        assertNear(horizontal.y1, 40);
        assertNear(horizontal.x2, 110);
        assertNear(horizontal.y2, 40);
    }
    const vertical = bitmapGradientGeometry('vertical', bounds, null);
    assert.equal(vertical.kind, 'linear');
    if (vertical.kind === 'linear') {
        assertNear(vertical.x1, 60);
        assertNear(vertical.y1, 20);
        assertNear(vertical.x2, 60);
        assertNear(vertical.y2, 60);
    }
    const radial = bitmapGradientGeometry('radial', bounds, {x: 30, y: 35});
    assert.equal(radial.kind, 'radial');
    if (radial.kind === 'radial') {
        assertNear(radial.cx, 30);
        assertNear(radial.cy, 35);
        assertNear(radial.r, 50);
    }
    const flat = bitmapGradientGeometry('horizontal', {x: 5, y: 5, width: 0, height: 0}, null, 4);
    assert.equal(flat.kind, 'linear');
    if (flat.kind === 'linear') {
        assertNear(flat.x1, 3);
        assertNear(flat.x2, 7);
    }
});

test('colorToCanvasColor：十六进制/命名色/透明度', () => {
    assert.equal(colorToCanvasColor('#ff0000', 1), '#ff0000ff');
    assert.equal(colorToCanvasColor('#0f0', 0.5), '#00ff0080');
    assert.equal(colorToCanvasColor('white', 0), '#ffffff00');
    assert.equal(colorToCanvasColor('black', 1), '#000000ff');
});

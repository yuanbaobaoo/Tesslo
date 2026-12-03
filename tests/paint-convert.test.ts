// 位图↔矢量转换单测（P5）：转换 apply 载荷构造、旋转中心折算、位图 SVG 包装与
// base64 编码。convert.ts 是零 DOM 纯模块，node:test 直跑；栅格化（rasterize.ts）
// 与会话切换走浏览器冒烟。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    BITMAP_RASTER_SCALE,
    BITMAP_RESOLUTION,
    CONVERT_ARTBOARD_HEIGHT,
    CONVERT_ARTBOARD_WIDTH,
    VECTOR_BITMAP_RESOLUTION,
    buildBitmapConvertPayload,
    buildEmptyVectorSvg,
    buildVectorConvertPayload,
    encodeBytesToBase64,
    scaleRotationCenterPoint,
    wrapBitmapAsSvg
} from '../apps/ui/src/editor/paint/convert.ts';

test('scaleRotationCenterPoint：中心按倍数折算（矢量→位图 ×2）', () => {
    const scaled = scaleRotationCenterPoint(240, 180, BITMAP_RASTER_SCALE);
    assert.deepEqual(scaled, {x: 480, y: 360});
    // 倍数 1 原样返回；负值/小数同样成立（几何纯函数无隐藏限位）。
    assert.deepEqual(scaleRotationCenterPoint(12.5, -3, 1), {x: 12.5, y: -3});
    assert.deepEqual(scaleRotationCenterPoint(2, 4, 0.5), {x: 1, y: 2});
});

test('buildBitmapConvertPayload：format/replace/bitmapResolution/中心 ×2 全部就位', () => {
    const bytes = new ArrayBuffer(8);
    const payload = buildBitmapConvertPayload({
        bytes,
        rotationCenterX: 240,
        rotationCenterY: 180
    });
    assert.equal(payload.format, 'bitmap');
    assert.equal(payload.replace, true);
    assert.equal(payload.bitmapResolution, BITMAP_RESOLUTION);
    assert.equal(payload.bitmapResolution, 2);
    assert.equal(payload.rotationCenterX, 480);
    assert.equal(payload.rotationCenterY, 360);
    assert.equal(payload.bytes, bytes);
    // 转换载荷不携带 overwrite/md5ext：由宿主的 replace 分支接管。
    assert.equal(payload.overwrite, undefined);
    assert.equal(payload.md5ext, undefined);
});

test('wrapBitmapAsSvg：包成覆盖画板的 <image href=data:…>，不做描摹', () => {
    const svg = wrapBitmapAsSvg('QUJD', 480, 360);
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'), '根节点带 xmlns');
    assert.ok(svg.includes(`width="480"`), '宽为画板逻辑宽');
    assert.ok(svg.includes(`height="360"`), '高为画板逻辑高');
    assert.ok(svg.includes('viewBox="0 0 480 360"'), 'viewBox 覆盖整画板');
    assert.ok(svg.includes('<image width="480" height="360"'), 'image 铺满画板');
    assert.ok(svg.includes('href="data:image/png;base64,QUJD"'), 'PNG 以 data: 内嵌');
    assert.ok(svg.endsWith('</svg>'), '独立 SVG 收口');
});

test('buildVectorConvertPayload：format/replace/bitmapResolution=1/中心原值', () => {
    const payload = buildVectorConvertPayload({
        svg: '<svg/>',
        rotationCenterX: 240,
        rotationCenterY: 180
    });
    assert.equal(payload.format, 'vector');
    assert.equal(payload.replace, true);
    assert.equal(payload.bitmapResolution, VECTOR_BITMAP_RESOLUTION);
    assert.equal(payload.bitmapResolution, 1);
    assert.equal(payload.svg, '<svg/>');
    assert.equal(payload.rotationCenterX, 240);
    assert.equal(payload.rotationCenterY, 180);
    assert.equal(payload.bytes.byteLength, 0);
    assert.equal(payload.overwrite, undefined);
});

test('wrapBitmapAsSvg：位图尺寸与画板常量一致（480x360）', () => {
    assert.equal(CONVERT_ARTBOARD_WIDTH, 480);
    assert.equal(CONVERT_ARTBOARD_HEIGHT, 360);
});

test('encodeBytesToBase64：小载荷与跨块大载荷都正确编码', () => {
    // "ABC" → "QUJD"（与 wrapBitmapAsSvg 示例同源）。
    const small = Uint8Array.from([65, 66, 67]);
    assert.equal(encodeBytesToBase64(small.buffer as ArrayBuffer), 'QUJD');
    // 0x8000 分块边界：构造跨块载荷，与 Buffer 版 base64 对拍。
    const large = Uint8Array.from({length: 0x8000 + 37}, (_, index) => index % 251);
    const expected = Buffer.from(large).toString('base64');
    assert.equal(encodeBytesToBase64(large.buffer as ArrayBuffer), expected);
    // 空载荷。
    assert.equal(encodeBytesToBase64(new ArrayBuffer(0)), '');
});

test('buildEmptyVectorSvg：空白位图转矢量为空根 SVG（无 image 图元）', () => {
    const svg = buildEmptyVectorSvg();
    assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"'));
    assert.ok(svg.includes(`width="${CONVERT_ARTBOARD_WIDTH}"`));
    assert.ok(svg.includes(`height="${CONVERT_ARTBOARD_HEIGHT}"`));
    assert.ok(svg.includes('viewBox="0 0 480 360"'));
    assert.ok(!svg.includes('<image'), '不包含任何图元');
    assert.ok(svg.endsWith('/>'), '自闭合空根');
});

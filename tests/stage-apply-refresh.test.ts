// 舞台素材原地覆盖链路单测：纹理复用决策与旋转中心覆盖字段。
//
// 背景：画板自动提交对同 md5ext 原地覆盖素材字节，皮肤表重载后图片对象换新；
// WebGL 纹理是否复用只能按源图片身份判定，矢量导出按内容 bbox 裁剪 viewBox 后
// 造型条目的旋转中心必须随载荷更新（否则舞台锚点与画板重进位置错位）。
// 两个决策都是纯函数（texture-cache.ts / project-skins.ts），node:test 直接覆盖。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    TEXTURE_REUSE_KEEP,
    TEXTURE_REUSE_REUPLOAD,
    textureReusePlan
} from '../apps/ui/src/stage/texture-cache.ts';
import {rotationCenterUpdate, svgHasTextElements} from '../apps/ui/src/stage/project-skins.ts';

/**
 * 字节 → ArrayBuffer 小工具（模拟素材字节）。
 */
const bytesOf = (text: string): ArrayBuffer => new TextEncoder().encode(text).buffer as ArrayBuffer;

/**
 * 纹理复用决策：源图片身份相同 → 复用缓存纹理。
 */
test('textureReusePlan：同一图片对象复用缓存', () => {
    const source = {width: 96, height: 100} as unknown as HTMLCanvasElement;
    assert.equal(textureReusePlan(source, source), TEXTURE_REUSE_KEEP);
});

/**
 * 纹理复用决策：同 md5ext 原地覆盖后皮肤表换新图片对象 → 必须重传。
 */
test('textureReusePlan：素材覆盖换新图片对象后重传', () => {
    const cached = {width: 96, height: 100} as unknown as HTMLCanvasElement;
    const next = {width: 162, height: 112} as unknown as HTMLCanvasElement;
    assert.equal(textureReusePlan(cached, next), TEXTURE_REUSE_REUPLOAD);
});

/**
 * 纹理复用决策：该素材键从未上传过 → 重传。
 */
test('textureReusePlan：无缓存时重传', () => {
    const next = {width: 2, height: 2} as unknown as HTMLCanvasElement;
    assert.equal(textureReusePlan(undefined, next), TEXTURE_REUSE_REUPLOAD);
});

/**
 * 旋转中心覆盖：条目不属于被覆盖素材键 → 不动。
 */
test('rotationCenterUpdate：素材键不匹配返回 null', () => {
    const entry = {md5ext: 'aaa.svg', rotationCenterX: 48, rotationCenterY: 57};
    assert.equal(rotationCenterUpdate(entry, 'bbb.svg', 120, 70), null);
});

/**
 * 旋转中心覆盖：载荷完全未提供中心（位图覆盖）→ 不动。
 */
test('rotationCenterUpdate：载荷未提供中心返回 null', () => {
    const entry = {md5ext: 'aaa.svg', rotationCenterX: 48, rotationCenterY: 57};
    assert.equal(rotationCenterUpdate(entry, 'aaa.svg'), null);
    assert.equal(rotationCenterUpdate(entry, 'aaa.svg', undefined, undefined), null);
});

/**
 * 旋转中心覆盖：矢量载荷双侧提供 → 成对写入。
 */
test('rotationCenterUpdate：双侧中心随载荷更新', () => {
    const entry = {md5ext: 'aaa.svg', rotationCenterX: 48, rotationCenterY: 57};
    assert.deepEqual(rotationCenterUpdate(entry, 'aaa.svg', 120, 70), {
        rotationCenterX: 120,
        rotationCenterY: 70
    });
});

/**
 * 旋转中心覆盖：载荷只提供一侧时另一侧沿用条目旧值（不写 0）。
 */
test('rotationCenterUpdate：单侧中心缺省沿用旧值', () => {
    const entry = {md5ext: 'aaa.svg', rotationCenterX: 48, rotationCenterY: 57};
    assert.deepEqual(rotationCenterUpdate(entry, 'aaa.svg', 120, undefined), {
        rotationCenterX: 120,
        rotationCenterY: 57
    });
    assert.deepEqual(rotationCenterUpdate(entry, 'aaa.svg', undefined, 70), {
        rotationCenterX: 48,
        rotationCenterY: 70
    });
});

/**
 * 旋转中心覆盖：条目缺中心字段且载荷单侧提供时，缺省侧回退 0（与渲染端缺省口径一致，仅为数值兜底）。
 */
test('rotationCenterUpdate：条目缺字段时回退 0', () => {
    const entry = {md5ext: 'aaa.svg'};
    assert.deepEqual(rotationCenterUpdate(entry, 'aaa.svg', 120, undefined), {
        rotationCenterX: 120,
        rotationCenterY: 0
    });
});

/**
 * 文本检测：含 <text> 的 SVG 需要浏览器解码（core 栅格化器无 resvg text 特性）。
 */
test('svgHasTextElements：识别文本元素', () => {
    const withText = '<svg xmlns="http://www.w3.org/2000/svg"><text x="1" y="2">T</text></svg>';
    assert.equal(svgHasTextElements(bytesOf(withText)), true);
    const withTspan =
        '<svg xmlns="http://www.w3.org/2000/svg"><text><tspan>行</tspan></text></svg>';
    assert.equal(svgHasTextElements(bytesOf(withTspan)), true);
});

/**
 * 文本检测：普通矢量造型（path/ellipse 等）不误报。
 */
test('svgHasTextElements：无文本返回 false', () => {
    const plain =
        '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0 L10 10"/><ellipse rx="4"/></svg>';
    assert.equal(svgHasTextElements(bytesOf(plain)), false);
    assert.equal(svgHasTextElements(bytesOf('')), false);
});

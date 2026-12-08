// 字段编辑器纯逻辑单测：数值约束、角度归一化/吸附/拨盘几何、颜色 HSV↔RGB、
// 面板定位算法。field-model.ts 与 anchor.ts 都是不碰 DOM 的纯模块。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    ANGLE_RADIUS,
    angleArrowRotation,
    angleFromPointer,
    angleGaugePath,
    angleHandlePoint,
    colourGradientStops,
    colourReadoutPercent,
    constrainNumber,
    darkenHex,
    hexToHsv,
    hsvToHex,
    hsvToRgb,
    normalizeAngle,
    parseFiniteNumber,
    parseHex,
    rgbToHsv,
    roundToPrecision,
    snapAngle
} from '../apps/ui/src/editor/fields/field-model.ts';
import {coverAnchorRect, placePanelNearAnchor} from '../apps/ui/src/editor/fields/anchor.ts';
import {ANGLE_HALF} from '../apps/ui/src/editor/fields/field-model.ts';

test('数值解析：合法数字与非法输入', () => {
    assert.equal(parseFiniteNumber('10'), 10);
    assert.equal(parseFiniteNumber(' 3.5 '), 3.5);
    assert.equal(parseFiniteNumber('-4'), -4);
    assert.equal(parseFiniteNumber('1e2'), 100);
    assert.equal(parseFiniteNumber(''), null);
    assert.equal(parseFiniteNumber('   '), null);
    assert.equal(parseFiniteNumber('abc'), null);
    assert.equal(parseFiniteNumber('1.2.3'), null);
});

test('精度取整：消除浮点尾巴、非法精度原样返回', () => {
    assert.equal(roundToPrecision(10.4, 1), 10);
    assert.equal(roundToPrecision(10.6, 1), 11);
    assert.equal(roundToPrecision(0.35, 0.1), 0.3);
    assert.equal(roundToPrecision(15, 15), 15);
    assert.equal(roundToPrecision(10, undefined), 10);
    assert.equal(roundToPrecision(10, 0), 10);
    assert.equal(roundToPrecision(10, Number.NaN), 10);
});

test('数值约束：precision 先取整再夹 min/max', () => {
    assert.equal(constrainNumber(150, 0, 100), 100);
    assert.equal(constrainNumber(-5, 0, 100), 0);
    assert.equal(constrainNumber(10.6, undefined, undefined, 1), 11);
    assert.equal(constrainNumber(150.4, 0, 100, 1), 100);
    assert.equal(constrainNumber(3.999, 0, undefined, 0.5), 4);
    // 缺省边界不限制。
    assert.equal(constrainNumber(7), 7);
});

test('角度归一化：值域 (-180, 180]', () => {
    assert.equal(normalizeAngle(0), 0);
    assert.equal(normalizeAngle(90), 90);
    assert.equal(normalizeAngle(180), 180);
    assert.equal(normalizeAngle(270), -90);
    assert.equal(normalizeAngle(-90), -90);
    assert.equal(normalizeAngle(-180), 180);
    assert.equal(normalizeAngle(360), 0);
    assert.equal(normalizeAngle(450), 90);
    assert.equal(normalizeAngle(359.5), -0.5);
    assert.equal(normalizeAngle(-270), 90);
});

test('角度吸附：15° 一档，round ≤ 0 关闭', () => {
    assert.equal(snapAngle(137), 135);
    assert.equal(snapAngle(8), 15);
    assert.equal(snapAngle(0), 0);
    assert.equal(snapAngle(137, 0), 137);
    assert.equal(snapAngle(90, 15), 90);
    assert.equal(snapAngle(-96, 15), -90);
});

test('指针转角度：0° 朝上、顺时针（罗盘模式）', () => {
    assert.equal(angleFromPointer(0, -1), 0);
    assert.equal(angleFromPointer(1, 0), 90);
    assert.equal(angleFromPointer(0, 1), 180);
    assert.equal(angleFromPointer(-1, 0), -90);
    assert.equal(angleFromPointer(1, -1), 45);
    assert.equal(angleFromPointer(-1, -1), -45);
    assert.equal(angleFromPointer(0, 0), null);
});

test('拨盘手柄端点：0 上 / 90 右 / 180 下 / -90 左', () => {
    const near = (actual: number, expected: number): void => {
        assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} ≈ ${expected}`);
    };
    const top = angleHandlePoint(0);
    near(top.x, ANGLE_HALF);
    near(top.y, ANGLE_HALF - ANGLE_RADIUS);
    const right = angleHandlePoint(90);
    near(right.x, ANGLE_HALF + ANGLE_RADIUS);
    near(right.y, ANGLE_HALF);
    const bottom = angleHandlePoint(180);
    near(bottom.x, ANGLE_HALF);
    near(bottom.y, ANGLE_HALF + ANGLE_RADIUS);
    const left = angleHandlePoint(-90);
    near(left.x, ANGLE_HALF - ANGLE_RADIUS);
    near(left.y, ANGLE_HALF);
});

test('拨盘箭头旋转角与量角扇形 path', () => {
    // 0°（朝上）时箭头旋转 270°，90° 时转回 0°。
    assert.equal(angleArrowRotation(0), 270);
    assert.equal(angleArrowRotation(90), 360);
    assert.equal(angleArrowRotation(-90), 180);
    // path 以圆心为起点、量角圆半径为弧半径。
    const path = angleGaugePath(0);
    assert.ok(path.startsWith(`M ${ANGLE_HALF} , ${ANGLE_HALF} l`), path);
    assert.ok(path.includes(`A ${ANGLE_RADIUS} , ${ANGLE_RADIUS} 0 `), path);
    // 90° 时顺时针扫 1/4 圈，大弧标记为 0、sweep 为 1。
    assert.ok(angleGaugePath(90).includes(' 0 1 '), angleGaugePath(90));
    // -90° 起点角低于 OFFSET，sweep 取 0。
    assert.ok(angleGaugePath(-90).includes(' 0 0 '), angleGaugePath(-90));
    // 175° 扫过不足半圈：大弧标记仍为 0、sweep 为 1。
    assert.ok(angleGaugePath(175).includes(' 0 1 '), angleGaugePath(175));
    // 未归一化的 270°：|270 + 90 - 90| > 180，大弧标记取 1。
    assert.ok(angleGaugePath(270).includes(' 1 1 '), angleGaugePath(270));
});

test('HSV → RGB：三原色与黑', () => {
    assert.deepEqual(hsvToRgb({h: 0, s: 1, v: 1}), {r: 255, g: 0, b: 0});
    assert.deepEqual(hsvToRgb({h: 120, s: 1, v: 1}), {r: 0, g: 255, b: 0});
    assert.deepEqual(hsvToRgb({h: 240, s: 1, v: 1}), {r: 0, g: 0, b: 255});
    assert.deepEqual(hsvToRgb({h: 0, s: 0, v: 0}), {r: 0, g: 0, b: 0});
    assert.deepEqual(hsvToRgb({h: 210, s: 0.5, v: 1}), {r: 128, g: 191, b: 255});
});

test('RGB → HSV：主色通道分支与灰色', () => {
    assert.deepEqual(rgbToHsv({r: 255, g: 0, b: 0}), {h: 0, s: 1, v: 1});
    assert.deepEqual(rgbToHsv({r: 0, g: 255, b: 0}), {h: 120, s: 1, v: 1});
    assert.deepEqual(rgbToHsv({r: 0, g: 0, b: 255}), {h: 240, s: 1, v: 1});
    assert.deepEqual(rgbToHsv({r: 128, g: 128, b: 128}), {h: 0, s: 0, v: 128 / 255});
    // 越界通道先夹取。
    assert.deepEqual(rgbToHsv({r: 300, g: -5, b: 0}), {h: 0, s: 1, v: 1});
});

test('hex 解析与规范化', () => {
    assert.equal(parseHex('#ff0000'), '#ff0000');
    assert.equal(parseHex('#FF0000'), '#ff0000');
    assert.equal(parseHex('4c97ff'), '#4c97ff');
    assert.equal(parseHex('abc'), '#aabbcc');
    assert.equal(parseHex('#abc'), '#aabbcc');
    assert.equal(parseHex(''), null);
    assert.equal(parseHex('#12345'), null);
    assert.equal(parseHex('zzzzzz'), null);
});

test('命名色归一化成 #rrggbb（与 core 的 color.rs 同表）', () => {
    assert.equal(parseHex('red'), '#ff0000');
    assert.equal(parseHex('RED'), '#ff0000');
    assert.equal(parseHex(' blue '), '#0000ff');
    assert.equal(parseHex('grey'), '#808080');
    assert.equal(parseHex('orange'), '#ffa500');
    // 未收录的名字仍返回 null（不静默当黑色）。
    assert.equal(parseHex('chartreuse'), null);
});

test('hex ↔ HSV 往返', () => {
    assert.equal(hsvToHex({h: 0, s: 1, v: 1}), '#ff0000');
    assert.equal(hsvToHex({h: 120, s: 1, v: 1}), '#00ff00');
    const roundTrip = hexToHsv('#ff0000');
    assert.deepEqual(roundTrip, {h: 0, s: 1, v: 1});
    assert.equal(hexToHsv('nope'), null);
});

test('darkenHex：派生深色描边', () => {
    // 明度乘 0.8：#4c97ff → 同色相更暗的蓝（接近 scratch motion-tertiary #3373cc）。
    assert.equal(darkenHex('#4c97ff', 0.8), '#3d79cc');
    // 明度 0 → 黑。
    assert.equal(darkenHex('#4c97ff', 0), '#000000');
    // 非法基准返回 null（'bad' 恰好是合法的三位十六进制，这里换真非法样本）。
    assert.equal(darkenHex('nope', 0.5), null);
});

test('取色器渐变色标与读数', () => {
    const hueStops = colourGradientStops('hue', {h: 0, s: 1, v: 1});
    assert.equal(hueStops.length, 19);
    assert.equal(hueStops[0], '#ff0000');
    const satStops = colourGradientStops('saturation', {h: 0, s: 1, v: 1});
    assert.equal(satStops[0], '#ffffff');
    assert.equal(satStops[satStops.length - 1], '#ff0000');
    const brightStops = colourGradientStops('brightness', {h: 0, s: 1, v: 1});
    assert.equal(brightStops[0], '#000000');
    // 读数：色相按 360 折算，饱和度/明度按 1 折算，floor 口径。
    assert.equal(colourReadoutPercent(270, 360), 75);
    assert.equal(colourReadoutPercent(0.65, 1), 65);
    assert.equal(colourReadoutPercent(0.679, 1), 67);
});

test('面板定位：水平居中、下方摆放、小三角对准锚点中心', () => {
    const place = placePanelNearAnchor(
        {left: 500, top: 200, width: 60, height: 24},
        200,
        100,
        1560,
        907
    );
    // 锚点中心 530，面板 200 宽 → 左缘 430，夹在留白内。
    assert.equal(place.left, 430);
    assert.equal(place.top, 224);
    assert.equal(place.flipped, false);
    // 三角指向锚点中心：530 - 430 - 8 = 92。
    assert.equal(place.arrowOffset, 92);
});

test('面板定位：贴右缘夹取、三角留在面板内', () => {
    const place = placePanelNearAnchor(
        {left: 1500, top: 100, width: 60, height: 24},
        200,
        100,
        1560,
        907
    );
    // 锚点中心 1530，居中左缘 1430 超出右界 → 夹到 1560 - 8 - 200 = 1352。
    assert.equal(place.left, 1352);
    // 三角 = 1530 - 1352 - 8 = 170，未超出面板内净宽 → 保留。
    assert.equal(place.arrowOffset, 170);
    const narrow = placePanelNearAnchor(
        {left: 10, top: 100, width: 40, height: 24},
        400,
        100,
        200,
        907
    );
    // 面板比视口宽：贴左缘；三角仍指向锚点中心（30 - 8 - 8 = 14，在面板内净宽范围内）。
    assert.equal(narrow.left, 8);
    assert.equal(narrow.arrowOffset, 14);
});

test('面板定位：下方空间不足时翻到上方', () => {
    const place = placePanelNearAnchor(
        {left: 500, top: 850, width: 60, height: 24},
        200,
        100,
        1560,
        907
    );
    assert.equal(place.flipped, true);
    assert.equal(place.top, 850 - 100);
    // 上方也不够高时仍放下方。
    const squeezed = placePanelNearAnchor(
        {left: 500, top: 60, width: 60, height: 24},
        200,
        100,
        1560,
        100
    );
    assert.equal(squeezed.flipped, false);
    assert.equal(squeezed.top, 84);
});

test('覆盖式编辑器：以锚点中心对齐并夹进视口', () => {
    const cover = coverAnchorRect(
        {left: 500, top: 200, width: 40, height: 24},
        16,
        18,
        32,
        1560,
        907
    );
    // 宽 = 40 + 16 + 18 = 74，高 = 24 + 8 = 32（不低于最小高度）。
    assert.equal(cover.width, 74);
    assert.equal(cover.height, 32);
    // 中心 520 / 212 → 左缘 483、上缘 196。
    assert.equal(cover.left, 483);
    assert.equal(cover.top, 196);
    // 极窄视口：贴左缘，不越界。
    const tight = coverAnchorRect({left: 2, top: 2, width: 30, height: 16}, 0, 0, 32, 100, 100);
    assert.equal(tight.left, 8);
    assert.equal(tight.top, 8);
});

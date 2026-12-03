// 矢量几何库单测：仿射矩阵、8 手柄变换、包围盒与画板单位换算。
//
// geometry.ts 是纯模块（零 DOM），node:test 直接跑；
// 手柄/旋转的数值口径对拍 /tmp/tesslo-parity/vector-spike/spike-1-bbox-transform.mjs。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    applyPoint,
    applyToBBox,
    ARTBOARD_CENTER,
    ARTBOARD_HEIGHT,
    ARTBOARD_WIDTH,
    bboxCenter,
    bboxIsEmpty,
    bboxOfPoints,
    bboxSize,
    composeMatrices,
    computeImportTransform,
    computeRotationCenterFromBBox,
    handleDragMatrix,
    identityMatrix,
    invertMatrix,
    matrixToTransformString,
    multiplyMatrix,
    parseTransformMatrix,
    rotateAboutPoint,
    scaleAboutPoint,
    selectionHandlePoints,
    translateMatrix,
    unionBBox,
    HANDLE_COUNT,
    HANDLE_NW,
    type BBox,
    type Vec2
} from '../apps/ui/src/editor/paint/vector/geometry.ts';

/**
 * 浮点近似比较（变换链有三角函数，比较用 1e-9 量级容差）。
 *
 * @param actual - 实际值。
 * @param expected - 期望值。
 * @param epsilon - 容差。
 */
function assertClose(actual: number, expected: number, epsilon = 1e-9): void {
    assert.ok(
        Math.abs(actual - expected) < epsilon,
        `期望 ${expected}，实际 ${actual}（容差 ${epsilon}）`
    );
}

test('矩阵乘法与作用点：先应用右矩阵再应用左矩阵', () => {
    const translate = translateMatrix(10, 20);
    const scale = {a: 2, b: 0, c: 0, d: 3, e: 0, f: 0};
    const combo = multiplyMatrix(translate, scale);
    const point = applyPoint(combo, [1, 1]);
    assertClose(point[0], 12);
    assertClose(point[1], 23);
    // composeMatrices 与 transform 属性从左到右的应用顺序一致。
    const chained = composeMatrices(translate, scale, translateMatrix(1, 1));
    const chainedPoint = applyPoint(chained, [1, 1]);
    const manual = applyPoint(
        translate,
        applyPoint(scale, applyPoint(translateMatrix(1, 1), [1, 1]))
    );
    assertClose(chainedPoint[0], manual[0]);
    assertClose(chainedPoint[1], manual[1]);
});

test('恒等矩阵与逆矩阵：可逆往返为零变换，塌缩变换不可逆', () => {
    const identity = identityMatrix();
    const point = applyPoint(identity, [7, -3]);
    assertClose(point[0], 7);
    assertClose(point[1], -3);

    const rotate = rotateAboutPoint(37, 40, 50);
    const inverse = invertMatrix(rotate);
    assert.ok(inverse !== null, '旋转矩阵必可逆');
    const roundTrip = applyPoint(inverse, applyPoint(rotate, [13, 17]));
    assertClose(roundTrip[0], 13, 1e-8);
    assertClose(roundTrip[1], 17, 1e-8);

    const collapsed = {a: 1, b: 0, c: 0, d: 0, e: 5, f: 5};
    assert.equal(invertMatrix(collapsed), null);
});

test('绕支点缩放与旋转：支点不动、旋转保距（对拍 spike-1 断言）', () => {
    const pivot: Vec2 = [100, 90];
    const scaled = scaleAboutPoint(2, 2, pivot[0], pivot[1]);
    const scaledPoint = applyPoint(scaled, [10, 10]);
    assertClose(scaledPoint[0], 100 + 2 * (10 - 100));
    assertClose(scaledPoint[1], 90 + 2 * (10 - 90));
    const scaledPivot = applyPoint(scaled, pivot);
    assertClose(scaledPivot[0], pivot[0]);
    assertClose(scaledPivot[1], pivot[1]);

    const center: Vec2 = [55, 50];
    const rotate = rotateAboutPoint(45, center[0], center[1]);
    const probe: Vec2 = [10, 10];
    const rotated = applyPoint(rotate, probe);
    const distBefore = Math.hypot(probe[0] - center[0], probe[1] - center[1]);
    const distAfter = Math.hypot(rotated[0] - center[0], rotated[1] - center[1]);
    assertClose(distBefore, distAfter, 1e-8);
});

test('角手柄等比缩放：对侧支点、sx===sy（对拍 spike-1 数值）', () => {
    const box: BBox = {minX: 10, minY: 10, maxX: 100, maxY: 90};
    const drag = handleDragMatrix(box, HANDLE_NW, [-90, -90]);
    assertClose(drag.sx, drag.sy, 1e-9);
    assertClose(drag.sx, 2.25, 1e-9);
    // 支点是对角 (100,90)，不随缩放移动。
    const pivotAfter = applyPoint(drag.matrix, drag.pivot);
    assertClose(pivotAfter[0], drag.pivot[0]);
    assertClose(pivotAfter[1], drag.pivot[1]);
    // 新包围盒：左上角被拉到支点方向 2.25 倍处。
    const nextBox = applyToBBox(drag.matrix, box);
    assertClose(nextBox.minX, 100 + 2.25 * (10 - 100), 1e-8);
    assertClose(nextBox.maxX, 100);
});

test('边手柄单轴缩放：另一轴系数恒为 1', () => {
    const box: BBox = {minX: 0, minY: 0, maxX: 100, maxY: 80};
    const northDrag = handleDragMatrix(box, 1, [50, -40]);
    assertClose(northDrag.sx, 1);
    assertClose(northDrag.sy, (-40 - 80) / (0 - 80));
    const pointAfter = applyPoint(northDrag.matrix, [30, 40]);
    assertClose(pointAfter[0], 30);
    assert.equal(HANDLE_COUNT, 8);
});

test('旋转后 AABB 逐帧重算：45° 正方形包围盒变大为 √2 倍（spike-1 坑）', () => {
    const box: BBox = {minX: 0, minY: 0, maxX: 100, maxY: 100};
    const rotate = rotateAboutPoint(45, 50, 50);
    const rotatedBox = applyToBBox(rotate, box);
    const [width, height] = bboxSize(rotatedBox);
    assertClose(width, 100 * Math.SQRT2, 1e-8);
    assertClose(height, 100 * Math.SQRT2, 1e-8);
    // 手柄必须按变换后的框取点，不能缓存旋转前的 8 锚点。
    const staleHandles = selectionHandlePoints(box);
    const freshHandles = selectionHandlePoints(rotatedBox);
    assert.notDeepEqual(staleHandles[0], freshHandles[0]);
    assert.equal(freshHandles.length, HANDLE_COUNT);
});

test('包围盒工具：点列包络、并集、尺寸、中心与空判定', () => {
    const box = bboxOfPoints([
        [3, -4],
        [10, 2],
        [-1, 5]
    ]);
    assert.ok(box !== null);
    assert.deepEqual(box, {minX: -1, minY: -4, maxX: 10, maxY: 5});
    assert.equal(bboxOfPoints([]), null);
    const other: BBox = {minX: 0, minY: 0, maxX: 5, maxY: 5};
    const merged = unionBBox(box, other);
    assert.ok(merged !== null);
    assert.deepEqual(merged, {minX: -1, minY: -4, maxX: 10, maxY: 5});
    assert.equal(unionBBox(null, other), other);
    assert.equal(unionBBox(null, null), null);
    const size = bboxSize(merged);
    assert.deepEqual(size, [11, 9]);
    const center = bboxCenter(merged);
    assert.deepEqual(center, [4.5, 0.5]);
    assert.equal(bboxIsEmpty(merged), false);
    assert.equal(bboxIsEmpty({minX: 1, minY: 1, maxX: 1, maxY: 9}), true);
});

test('transform 属性解析：matrix/translate/scale/rotate 组合与序列化往返', () => {
    const parsed = parseTransformMatrix('translate(10, 20) scale(2) rotate(90)');
    const point = applyPoint(parsed, [1, 0]);
    // rotate(90) 在 y 向下屏幕坐标系：scale 后 (2,0) 旋转得 (0,2)，再平移。
    assertClose(point[0], 10, 1e-8);
    assertClose(point[1], 22, 1e-8);
    const matrix = {a: 0.5, b: -0.5, c: 0.25, d: 1.5, e: 3.75, f: -2.25};
    const text = matrixToTransformString(matrix);
    assert.equal(text, 'matrix(0.5 -0.5 0.25 1.5 3.75 -2.25)');
    const reparsed = parseTransformMatrix(text);
    const sample: Vec2 = [12, -8];
    const direct = applyPoint(matrix, sample);
    const viaText = applyPoint(reparsed, sample);
    assertClose(direct[0], viaText[0]);
    assertClose(direct[1], viaText[1]);
    // 未知函数与空值按恒等处理；skewX/skewY 已实现（tan 分量）。
    assert.deepEqual(parseTransformMatrix(null), identityMatrix());
    assert.deepEqual(parseTransformMatrix('unknownFn(3)'), identityMatrix());
    const skewed = parseTransformMatrix('skewX(30)');
    assertClose(skewed.c, Math.tan((30 * Math.PI) / 180), 1e-9);
    assert.equal(skewed.a, 1);
    assert.equal(skewed.d, 1);
    const skewedY = parseTransformMatrix('skewY(30)');
    assertClose(skewedY.b, Math.tan((30 * Math.PI) / 180), 1e-9);
    assert.equal(skewedY.c, 0);
    // rotate(角度, cx, cy) 绕点旋转。
    const about = parseTransformMatrix('rotate(90, 10, 0)');
    const turned = applyPoint(about, [10, 0]);
    assertClose(turned[0], 10, 1e-8);
    assertClose(turned[1], 0, 1e-8);
});

test('单位换算：1x 无偏移素材 = 内容点 + (画板中心 − 旋转中心)', () => {
    // 官方导出素材口径：viewBox 从 0 起、bitmapResolution=1（update-image-hoc.jsx:142-151）。
    const matrix = computeImportTransform({
        viewBoxX: 0,
        viewBoxY: 0,
        rotationCenterX: 30,
        rotationCenterY: 40,
        bitmapResolution: 1
    });
    const placed = applyPoint(matrix, [10, 20]);
    assertClose(placed[0], 10 - 30 + ARTBOARD_CENTER[0]);
    assertClose(placed[1], 20 - 40 + ARTBOARD_CENTER[1]);
    // 旋转中心本身应落在画板中心 (240,180)。
    const centerPlaced = applyPoint(matrix, [30, 40]);
    assert.deepEqual(centerPlaced, ARTBOARD_CENTER);
});

test('单位换算：2x 素材口径与渲染端一致（bitmapResolution=2）', () => {
    // 对照口径：project-skins.ts:185 取 bitmapResolution，canvas-renderer.ts:325 /
    // webgl-renderer.ts:321 按 1/bitmapResolution 缩放并锚定 -rotationCenter×(1/br)。
    // 素材内容点 (400,300)、旋转中心 (480,360)（960×720 的 2x 画板中心），
    // 渲染端把该点画在造型中心偏上左 (-40,-30)，即画板 (200,150)。
    const matrix = computeImportTransform({
        viewBoxX: 0,
        viewBoxY: 0,
        rotationCenterX: 480,
        rotationCenterY: 360,
        bitmapResolution: 2
    });
    const placed = applyPoint(matrix, [400, 300]);
    assertClose(placed[0], 200);
    assertClose(placed[1], 150);
    // 旋转中心落在画板中心。
    const centerPlaced = applyPoint(matrix, [480, 360]);
    assert.deepEqual(centerPlaced, ARTBOARD_CENTER);
});

test('单位换算：viewBox 偏移参与补偿，非法 bitmapResolution 按视角 1 处理', () => {
    const matrix = computeImportTransform({
        viewBoxX: 50,
        viewBoxY: 25,
        rotationCenterX: 150,
        rotationCenterY: 150,
        bitmapResolution: 1
    });
    const placed = applyPoint(matrix, [150, 125]);
    assertClose(placed[0], 150 - 50 - 150 + ARTBOARD_CENTER[0]);
    assertClose(placed[1], 125 - 25 - 150 + ARTBOARD_CENTER[1]);

    const fallback = computeImportTransform({
        viewBoxX: 0,
        viewBoxY: 0,
        rotationCenterX: 0,
        rotationCenterY: 0,
        bitmapResolution: 0
    });
    // br=0 非法 → 按 1 处理：与显式 br=1 的结果完全一致。
    const expected = computeImportTransform({
        viewBoxX: 0,
        viewBoxY: 0,
        rotationCenterX: 0,
        rotationCenterY: 0,
        bitmapResolution: 1
    });
    assert.deepEqual(fallback, expected);
});

test('旋转中心换算：画板中心减内容原点，空内容特判 (0,0)', () => {
    const box: BBox = {minX: 230, minY: 170, maxX: 250, maxY: 190};
    const center = computeRotationCenterFromBBox(box);
    assert.deepEqual(center, [10, 10]);
    assert.deepEqual(computeRotationCenterFromBBox(null), [0, 0]);
    assert.deepEqual(computeRotationCenterFromBBox({minX: 5, minY: 5, maxX: 5, maxY: 9}), [0, 0]);
});

test('画板常量：480×360 与中心 (240,180)', () => {
    assert.equal(ARTBOARD_WIDTH, 480);
    assert.equal(ARTBOARD_HEIGHT, 360);
    assert.deepEqual(ARTBOARD_CENTER, [240, 180]);
});

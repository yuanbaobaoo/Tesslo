// 矢量填充渐变单测：四类型端点、minSize 外扩、透明色替换、2-stop 与 MIXED、
// 方向推断（含旋转 90°）、逐 stop 改色、切回纯色、换类型、swap 与次色生成。
//
// 纯计算部分直接断言；DOM 写回用最小 mock（只需 Element 的 attrs/children/
// ownerDocument/ownerSVGElement 与 getBBox），jsdom-free。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    GRADIENT_MIXED,
    applyGradientColorToElement,
    applyGradientToElement,
    applyGradientTypeToElement,
    buildGradientStops,
    createGradientFill,
    createGradientGeometry,
    generateSecondaryColor,
    isVerticalLinearGradient,
    lineStrokeGradientColors,
    mergeGradientStates,
    readGradientState,
    strokePanelDisplayState,
    swapGradientColorsInElement,
    type ElementGradientState,
    type GradientGeometrySpec,
    type GradientType
} from '../apps/ui/src/editor/paint/vector/gradient.ts';

/**
 * 最小 mock 文档：只实现 createElementNS。
 */
class MockDocument {
    /**
     * 创建 mock 元素。
     *
     * @param _namespace - 命名空间（忽略）。
     * @param tag - 标签名。
     * @returns 新元素。
     */
    createElementNS(_namespace: string, tag: string): MockElement {
        return new MockElement(tag, this);
    }
}

/**
 * 最小 mock SVG 元素：属性表、直接子元素、ownerSVGElement 与 getBBox 桩。
 */
class MockElement {
    /**
     * 标签（localName）。
     */
    readonly localName: string;

    /**
     * 属性表。
     */
    readonly attrs: Record<string, string> = {};

    /**
     * 子元素。
     */
    readonly children: MockElement[] = [];

    /**
     * 所属文档。
     */
    readonly ownerDocument: MockDocument;

    /**
     * 根 <svg>（图元/渐变由测试设为 root）。
     */
    ownerSVGElement: MockElement | null = null;

    /**
     * 父元素。
     */
    parent: MockElement | null = null;

    /**
     * 父元素（Element 同名接口；继承链解析用）。
     */
    get parentElement(): MockElement | null {
        return this.parent;
    }

    /**
     * GetBBox 桩。
     */
    bbox: {x: number; y: number; width: number; height: number} | null = null;

    /**
     * 构造。
     *
     * @param localName - 标签名。
     * @param ownerDocument - 所属文档。
     */
    constructor(localName: string, ownerDocument: MockDocument) {
        this.localName = localName;
        this.ownerDocument = ownerDocument;
    }

    /**
     * 读属性。
     *
     * @param name - 属性名。
     * @returns 属性值或 null。
     */
    getAttribute(name: string): string | null {
        return this.attrs[name] ?? null;
    }

    /**
     * 写属性。
     *
     * @param name - 属性名。
     * @param value - 属性值。
     */
    setAttribute(name: string, value: string): void {
        this.attrs[name] = value;
    }

    /**
     * 是否有属性。
     *
     * @param name - 属性名。
     * @returns 存在为真。
     */
    hasAttribute(name: string): boolean {
        return name in this.attrs;
    }

    /**
     * 删属性。
     *
     * @param name - 属性名。
     */
    removeAttribute(name: string): void {
        delete this.attrs[name];
    }

    /**
     * 第一个子元素。
     */
    get firstChild(): MockElement | null {
        return this.children[0] ?? null;
    }

    /**
     * 追加子元素。
     *
     * @param child - 子元素。
     * @returns 追加的子元素。
     */
    appendChild<T extends MockElement>(child: T): T {
        child.parent = this;
        this.children.push(child);
        return child;
    }

    /**
     * 插到参考节点前。
     *
     * @param child - 子元素。
     * @param reference - 参考节点（缺省追加）。
     * @returns 插入的子元素。
     */
    insertBefore<T extends MockElement>(child: T, reference: MockElement | null): T {
        if (reference === null) {
            return this.appendChild(child);
        }
        const index = this.children.indexOf(reference);
        child.parent = this;
        this.children.splice(index < 0 ? this.children.length : index, 0, child);
        return child;
    }

    /**
     * 从父节点移除。
     */
    remove(): void {
        if (this.parent === null) {
            return;
        }
        const index = this.parent.children.indexOf(this);
        if (index >= 0) {
            this.parent.children.splice(index, 1);
        }
        this.parent = null;
    }

    /**
     * GetBBox 桩（未设置时抛错，模拟未布局/非图形元素）。
     *
     * @returns 局部包围盒。
     */
    getBBox(): {x: number; y: number; width: number; height: number} {
        if (this.bbox === null) {
            throw new Error('no bbox');
        }
        return this.bbox;
    }
}

/**
 * 建立 root + 图元 +（可选）渐变的最小场景。
 *
 * @param gradient - 渐变元素（可为 null）。
 * @param fill - 图元 fill 属性值。
 * @param bbox - 图元包围盒。
 * @returns 场景对象。
 */
function makeScene(
    gradient: MockElement | null,
    fill: string | null,
    bbox = {x: 10, y: 20, width: 100, height: 60}
): {root: MockElement; element: MockElement; defs: MockElement | null} {
    const documentRef = new MockDocument();
    const root = new MockElement('svg', documentRef);
    const defs = new MockElement('defs', documentRef);
    root.appendChild(defs);
    if (gradient !== null) {
        defs.appendChild(gradient);
    }
    const element = new MockElement('rect', documentRef);
    element.ownerSVGElement = root;
    element.bbox = bbox;
    if (fill !== null) {
        element.setAttribute('fill', fill);
    }
    root.appendChild(element);
    return {root, element, defs};
}

/**
 * 构造一个 2-stop 线性渐变。
 *
 * @param root - 根元素（ownerSVGElement）。
 * @param c1 - 首 stop 颜色。
 * @param c2 - 次 stop 颜色。
 * @param vertical - 是否竖直端点。
 * @returns 渐变元素。
 */
function makeLinearGradient(
    root: MockElement,
    c1: string,
    c2: string,
    vertical = false
): MockElement {
    const doc = root.ownerDocument;
    const gradient = new MockElement('linearGradient', doc);
    gradient.setAttribute('id', 'g1');
    gradient.setAttribute('gradientUnits', 'userSpaceOnUse');
    if (vertical) {
        gradient.setAttribute('x1', '50');
        gradient.setAttribute('y1', '0');
        gradient.setAttribute('x2', '50');
        gradient.setAttribute('y2', '100');
    } else {
        gradient.setAttribute('x1', '0');
        gradient.setAttribute('y1', '50');
        gradient.setAttribute('x2', '100');
        gradient.setAttribute('y2', '50');
    }
    for (const color of [c1, c2]) {
        const stop = new MockElement('stop', doc);
        stop.setAttribute('offset', color === c1 ? '0%' : '100%');
        stop.setAttribute('stop-color', color);
        gradient.appendChild(stop);
    }
    return gradient;
}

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

test('createGradientFill：四类型端点（horizontal/vertical/radial）', () => {
    const bounds = {minX: 0, minY: 10, maxX: 20, maxY: 30};
    assert.equal(createGradientFill('#112233', '#445566', 'solid', bounds), '#112233');
    const horizontal = createGradientFill('#112233', '#445566', 'horizontal', bounds);
    assert.ok(typeof horizontal === 'object' && horizontal !== null);
    assert.equal(horizontal.kind, 'linear');
    assertNear(horizontal.x1, 0);
    assertNear(horizontal.y1, 20);
    assertNear(horizontal.x2, 20);
    assertNear(horizontal.y2, 20);
    assert.deepEqual(horizontal.stops, [
        {color: '#112233', opacity: 1},
        {color: '#445566', opacity: 1}
    ]);
    const vertical = createGradientFill('#112233', '#445566', 'vertical', bounds);
    assert.ok(typeof vertical === 'object' && vertical !== null);
    assert.equal(vertical.kind, 'linear');
    assertNear(vertical.x1, 10);
    assertNear(vertical.y1, 10);
    assertNear(vertical.x2, 10);
    assertNear(vertical.y2, 30);
    const radial = createGradientFill('#112233', '#445566', 'radial', bounds);
    assert.ok(typeof radial === 'object' && radial !== null);
    assert.equal(radial.kind, 'radial');
    assertNear(radial.cx, 10);
    assertNear(radial.cy, 20);
    assertNear(radial.r, 10);
});

test('createGradientFill：radialCenter 覆盖圆心', () => {
    const bounds = {minX: 0, minY: 0, maxX: 40, maxY: 20};
    const radial = createGradientFill('#112233', '#445566', 'radial', bounds, [5, 7]);
    assert.ok(typeof radial === 'object' && radial !== null);
    assert.equal(radial.kind, 'radial');
    assertNear(radial.cx, 5);
    assertNear(radial.cy, 7);
    assertNear(radial.r, 20);
});

test('createGradientFill：minSize 两端各外扩一半', () => {
    const flat = {minX: 5, minY: 5, maxX: 5, maxY: 5};
    const horizontal = createGradientGeometry('horizontal', flat, null, 4);
    assert.equal(horizontal.kind, 'linear');
    if (horizontal.kind === 'linear') {
        assertNear(horizontal.x1, 3);
        assertNear(horizontal.x2, 7);
    }
    const vertical = createGradientGeometry('vertical', flat, null, 4);
    assert.equal(vertical.kind, 'linear');
    if (vertical.kind === 'linear') {
        assertNear(vertical.y1, 3);
        assertNear(vertical.y2, 7);
    }
    const radial = createGradientGeometry('radial', flat, null, 4);
    assert.equal(radial.kind, 'radial');
    if (radial.kind === 'radial') {
        assertNear(radial.r, 2);
    }
    // 缺省 minSize = 1e-2。
    const defaulted = createGradientGeometry('horizontal', flat);
    assert.equal(defaulted.kind, 'linear');
    if (defaulted.kind === 'linear') {
        assertNear(defaulted.x1, 4.995);
        assertNear(defaulted.x2, 5.005);
    }
});

test('buildGradientStops：透明色替换为另一色同 RGB、alpha 0', () => {
    assert.deepEqual(buildGradientStops(null, '#abcdef'), [
        {color: '#abcdef', opacity: 0},
        {color: '#abcdef', opacity: 1}
    ]);
    assert.deepEqual(buildGradientStops('#123456', null), [
        {color: '#123456', opacity: 1},
        {color: '#123456', opacity: 0}
    ]);
    assert.deepEqual(buildGradientStops(null, null), [
        {color: 'black', opacity: 0},
        {color: 'black', opacity: 0}
    ]);
});

test('readGradientState：2-stop 水平/竖直与纯色', () => {
    const doc = new MockDocument();
    const root = new MockElement('svg', doc);
    const gradient = makeLinearGradient(root, '#111111', '#222222');
    const {element} = makeScene(gradient, 'url(#g1)');
    const state = readGradientState(element as unknown as Element);
    assert.equal(state.type, 'horizontal');
    assert.equal(state.color1, '#111111');
    assert.equal(state.color2, '#222222');
    assert.equal(state.vertical, false);
    const solid = readGradientState(
        (() => {
            const item = new MockElement('rect', doc);
            item.ownerSVGElement = root;
            item.setAttribute('fill', '#334455');
            return item;
        })() as unknown as Element
    );
    assert.deepEqual(solid, {
        type: 'solid',
        color1: '#334455',
        color2: null,
        vertical: false
    });
    const none = (() => {
        const item = new MockElement('rect', doc);
        item.ownerSVGElement = root;
        item.setAttribute('fill', 'none');
        return item;
    })();
    assert.equal(readGradientState(none as unknown as Element).color1, null);
});

test('readGradientState：stop 少于/多于 2 个 → 两色 MIXED、类型回落 solid', () => {
    const root = new MockElement('svg', new MockDocument());
    const gradient = makeLinearGradient(root, '#111111', '#222222');
    gradient.children.pop();
    const {element} = makeScene(gradient, 'url(#g1)');
    assert.deepEqual(readGradientState(element as unknown as Element), {
        type: 'solid',
        color1: GRADIENT_MIXED,
        color2: GRADIENT_MIXED,
        vertical: false
    });
    const doc = root.ownerDocument;
    const threeStops = makeLinearGradient(root, '#111111', '#222222');
    const extra = new MockElement('stop', doc);
    extra.setAttribute('stop-color', '#333333');
    threeStops.appendChild(extra);
    const scene = makeScene(threeStops, 'url(#g1)');
    assert.equal(readGradientState(scene.element as unknown as Element).color1, GRADIENT_MIXED);
});

test('readGradientState：方向推断（旋转 90° 的竖直端点）', () => {
    const root = new MockElement('svg', new MockDocument());
    const vertical = makeLinearGradient(root, '#111111', '#222222', true);
    assert.equal(isVerticalLinearGradient(vertical as unknown as Element), true);
    const {element} = makeScene(vertical, 'url(#g1)');
    const state = readGradientState(element as unknown as Element);
    assert.equal(state.type, 'horizontal');
    assert.equal(state.vertical, true);
    // 百分比坐标（对象包围盒）同样能判竖直。
    const percent = makeLinearGradient(root, '#111111', '#222222');
    percent.setAttribute('x1', '50%');
    percent.setAttribute('y1', '100%');
    percent.setAttribute('x2', '50%');
    percent.setAttribute('y2', '0%');
    assert.equal(isVerticalLinearGradient(percent as unknown as Element), true);
});

test('readGradientState：径向与透明 stop', () => {
    const root = new MockElement('svg', new MockDocument());
    const doc = root.ownerDocument;
    const radial = new MockElement('radialGradient', doc);
    radial.setAttribute('id', 'r1');
    const first = new MockElement('stop', doc);
    first.setAttribute('stop-color', '#111111');
    first.setAttribute('stop-opacity', '0');
    const second = new MockElement('stop', doc);
    second.setAttribute('stop-color', '#222222');
    radial.appendChild(first);
    radial.appendChild(second);
    const {element} = makeScene(radial, 'url(#r1)');
    const state = readGradientState(element as unknown as Element);
    assert.equal(state.type, 'radial');
    assert.equal(state.color1, null);
    assert.equal(state.color2, '#222222');
});

test('mergeGradientStates：颜色/类型不一致与首项竖直升级', () => {
    const base: ElementGradientState = {
        type: 'horizontal',
        color1: '#111111',
        color2: '#222222',
        vertical: false
    };
    assert.deepEqual(mergeGradientStates([base]), {
        type: 'horizontal',
        color1: '#111111',
        color2: '#222222'
    });
    assert.deepEqual(mergeGradientStates([base, {...base, vertical: true}]), {
        type: 'horizontal',
        color1: '#111111',
        color2: '#222222'
    });
    assert.deepEqual(mergeGradientStates([{...base, vertical: true}, base]), {
        type: 'vertical',
        color1: '#111111',
        color2: '#222222'
    });
    assert.deepEqual(mergeGradientStates([base, {...base, color2: '#333333'}]), {
        type: 'horizontal',
        color1: '#111111',
        color2: GRADIENT_MIXED
    });
    assert.deepEqual(mergeGradientStates([base, {...base, type: 'radial' as GradientType}]), {
        type: 'solid',
        color1: GRADIENT_MIXED,
        color2: GRADIENT_MIXED
    });
    assert.deepEqual(mergeGradientStates([]), {type: 'solid', color1: null, color2: null});
});

test('applyGradientColorToElement：只改对应 stop（含另一侧透明的 RGB 同步）', () => {
    const root = new MockElement('svg', new MockDocument());
    const gradient = makeLinearGradient(root, '#111111', '#222222');
    const {element} = makeScene(gradient, 'url(#g1)');
    const changed = applyGradientColorToElement(element as unknown as Element, 1, '#333333');
    assert.equal(changed, true);
    const stops = gradient.children;
    assert.equal(stops[0]?.getAttribute('stop-color'), '#111111');
    assert.equal(stops[1]?.getAttribute('stop-color'), '#333333');
    assert.equal(stops[0]?.getAttribute('offset'), '0%');
    assert.equal(stops[1]?.getAttribute('offset'), '100%');
    // 另一侧透明：改主色时透明 stop 的 RGB 跟着同步。
    const root2 = new MockElement('svg', new MockDocument());
    const gradient2 = makeLinearGradient(root2, '#111111', '#222222');
    gradient2.children[1]?.setAttribute('stop-opacity', '0');
    const scene2 = makeScene(gradient2, 'url(#g1)');
    assert.equal(
        applyGradientColorToElement(scene2.element as unknown as Element, 0, '#abcdef'),
        true
    );
    assert.equal(gradient2.children[0]?.getAttribute('stop-color'), '#abcdef');
    assert.equal(gradient2.children[1]?.getAttribute('stop-color'), '#abcdef');
    assert.equal(gradient2.children[1]?.getAttribute('stop-opacity'), '0');
});

test('applyGradientColorToElement：纯色图元按纯色写入', () => {
    const {element} = makeScene(null, '#111111');
    const changed = applyGradientColorToElement(element as unknown as Element, 1, '#222222');
    assert.equal(changed, true);
    assert.equal(element.getAttribute('fill'), '#222222');
});

test('applyGradientToElement：切回 solid 写纯色并移除渐变定义', () => {
    const root = new MockElement('svg', new MockDocument());
    const gradient = makeLinearGradient(root, '#111111', '#222222');
    const {element, defs} = makeScene(gradient, 'url(#g1)');
    const changed = applyGradientToElement(element as unknown as Element, {
        type: 'solid',
        color1: '#abcdef',
        color2: null
    });
    assert.equal(changed, true);
    assert.equal(element.getAttribute('fill'), '#abcdef');
    assert.equal(defs?.children.length, 0);
});

test('applyGradientToElement：新形状建渐变（defs + userSpaceOnUse + 两个 stop）', () => {
    const {root, element} = makeScene(null, '#111111', {x: 10, y: 20, width: 100, height: 60});
    const changed = applyGradientToElement(element as unknown as Element, {
        type: 'horizontal',
        color1: '#111111',
        color2: '#222222'
    });
    assert.equal(changed, true);
    const fill = element.getAttribute('fill') ?? '';
    assert.match(fill, /^url\(#tesslo-gradient-\d+\)$/);
    const defs = root.children.find(child => child.localName === 'defs');
    assert.ok(defs !== undefined);
    const created = defs.children[0];
    assert.ok(created !== undefined);
    assert.equal(created.localName, 'linearGradient');
    assert.equal(created.getAttribute('gradientUnits'), 'userSpaceOnUse');
    assert.equal(created.getAttribute('x1'), '10');
    assert.equal(created.getAttribute('y1'), '50');
    assert.equal(created.getAttribute('x2'), '110');
    assert.equal(created.getAttribute('y2'), '50');
    assert.equal(created.children.length, 2);
    assert.equal(created.children[0]?.getAttribute('stop-color'), '#111111');
    assert.equal(created.children[0]?.getAttribute('offset'), '0%');
    assert.equal(created.children[1]?.getAttribute('stop-color'), '#222222');
    // 改类型：同族只改端点。
    const vertical = applyGradientToElement(element as unknown as Element, {
        type: 'vertical',
        color1: '#111111',
        color2: '#222222'
    });
    assert.equal(vertical, true);
    const updated = defs.children[0];
    assert.ok(updated !== undefined);
    assert.equal(updated.getAttribute('x1'), '60');
    assert.equal(updated.getAttribute('y1'), '20');
    assert.equal(updated.getAttribute('x2'), '60');
    assert.equal(updated.getAttribute('y2'), '80');
    assert.equal(updated.children.length, 2);
    // 再切径向：换元素族。
    applyGradientToElement(element as unknown as Element, {
        type: 'radial',
        color1: '#111111',
        color2: '#222222'
    });
    const radial = defs.children[0];
    assert.ok(radial !== undefined);
    assert.equal(radial.localName, 'radialGradient');
    assert.equal(radial.getAttribute('cx'), '60');
    assert.equal(radial.getAttribute('cy'), '50');
    assert.equal(radial.getAttribute('r'), '50');
});

test('applyGradientToElement：径向点击圆心', () => {
    const {element} = makeScene(null, '#111111', {x: 0, y: 0, width: 100, height: 60});
    applyGradientToElement(element as unknown as Element, {
        type: 'radial',
        color1: '#111111',
        color2: '#222222',
        radialCenter: [12, 34]
    });
    const fill = element.getAttribute('fill') ?? '';
    assert.match(fill, /^url\(#/);
});

test('applyGradientTypeToElement：solid→gradient 自动生成次色', () => {
    const {element, root} = makeScene(null, '#ff0000');
    const changed = applyGradientTypeToElement(element as unknown as Element, 'horizontal');
    assert.equal(changed, true);
    const gradient = root.children.find(child => child.localName === 'defs')?.children[0];
    assert.ok(gradient !== undefined);
    assert.equal(gradient.children.length, 2);
    assert.equal(gradient.children[0]?.getAttribute('stop-color'), '#ff0000');
    assert.equal(gradient.children[1]?.getAttribute('stop-color'), '#cc00ff');
});

test('applyGradientTypeToElement：2-stop 渐变换类型保留两色、切 solid 压回纯色', () => {
    const root = new MockElement('svg', new MockDocument());
    const gradient = makeLinearGradient(root, '#111111', '#222222');
    const {element} = makeScene(gradient, 'url(#g1)');
    assert.equal(applyGradientTypeToElement(element as unknown as Element, 'vertical'), true);
    assert.equal(gradient.getAttribute('x1'), '60');
    assert.equal(gradient.getAttribute('y1'), '20');
    assert.equal(gradient.children[0]?.getAttribute('stop-color'), '#111111');
    assert.equal(gradient.children[1]?.getAttribute('stop-color'), '#222222');
    // 同类型重复应用不再改动。
    assert.equal(applyGradientTypeToElement(element as unknown as Element, 'vertical'), false);
    assert.equal(applyGradientTypeToElement(element as unknown as Element, 'solid'), true);
    assert.equal(element.getAttribute('fill'), '#111111');
});

test('applyGradientTypeToElement：非 2-stop 渐变保持原样', () => {
    const root = new MockElement('svg', new MockDocument());
    const gradient = makeLinearGradient(root, '#111111', '#222222');
    gradient.children.push(
        (() => {
            const stop = new MockElement('stop', root.ownerDocument);
            stop.setAttribute('stop-color', '#333333');
            return stop;
        })()
    );
    const {element} = makeScene(gradient, 'url(#g1)');
    assert.equal(applyGradientTypeToElement(element as unknown as Element, 'horizontal'), false);
    assert.equal(element.getAttribute('fill'), 'url(#g1)');
    assert.equal(gradient.children.length, 3);
});

test('swapGradientColorsInElement：两色互换；同色/纯色不动作', () => {
    const root = new MockElement('svg', new MockDocument());
    const gradient = makeLinearGradient(root, '#111111', '#222222');
    const {element} = makeScene(gradient, 'url(#g1)');
    assert.equal(swapGradientColorsInElement(element as unknown as Element), true);
    assert.equal(gradient.children[0]?.getAttribute('stop-color'), '#222222');
    assert.equal(gradient.children[1]?.getAttribute('stop-color'), '#111111');
    const same = makeLinearGradient(root, '#333333', '#333333');
    const sameScene = makeScene(same, 'url(#g1)');
    assert.equal(swapGradientColorsInElement(sameScene.element as unknown as Element), false);
    const solid = makeScene(null, '#111111');
    assert.equal(swapGradientColorsInElement(solid.element as unknown as Element), false);
});

test('generateSecondaryColor：色相 −72°、低饱和/过暗改亮度', () => {
    // 亮且饱和：色相 −72°（HSV 0..100 刻度 −20）。
    assert.equal(generateSecondaryColor('#ff0000'), '#cc00ff');
    // 低饱和（灰）→ 亮度翻到 10（亮度 60 ≥ 55）。
    assert.equal(generateSecondaryColor('#999999'), '#1a1a1a');
    // 暗（亮度 20 < 55）→ 提亮到 100，再转色相。
    assert.equal(generateSecondaryColor('#330000'), '#cc00ff');
    // 空/透明 → 兜底色。
    assert.equal(generateSecondaryColor(null, '#9966ff'), '#9966ff');
    assert.equal(generateSecondaryColor('#00000000', '#9966ff'), '#9966ff');
    // MIXED → null。
    assert.equal(generateSecondaryColor(GRADIENT_MIXED, '#9966ff'), null);
    // 命名黑白按亮度翻转结果兜底。
    assert.equal(generateSecondaryColor('black'), 'white');
    assert.equal(generateSecondaryColor('white'), 'black');
});

test('回归：导入的 2-stop 渐变选中后改色不压成纯色', () => {
    const root = new MockElement('svg', new MockDocument());
    const gradient = makeLinearGradient(root, '#111111', '#222222');
    const {element} = makeScene(gradient, 'url(#g1)');
    const read = readGradientState(element as unknown as Element);
    assert.equal(read.type, 'horizontal');
    applyGradientColorToElement(element as unknown as Element, 0, '#abcdef');
    assert.equal(element.getAttribute('fill'), 'url(#g1)');
    assert.equal(readGradientState(element as unknown as Element).type, 'horizontal');
    assert.equal(gradient.children[0]?.getAttribute('stop-color'), '#abcdef');
});

test('回归：分组继承的渐变可读回，改色只改共享 stop（子元素不写 fill）', () => {
    const root = new MockElement('svg', new MockDocument());
    const defs = new MockElement('defs', root.ownerDocument);
    root.appendChild(defs);
    const gradient = makeLinearGradient(root, '#111111', '#222222');
    defs.appendChild(gradient);
    const group = new MockElement('g', root.ownerDocument);
    group.ownerSVGElement = root;
    group.setAttribute('fill', 'url(#g1)');
    root.appendChild(group);
    const child = new MockElement('rect', root.ownerDocument);
    child.ownerSVGElement = root;
    child.bbox = {x: 0, y: 0, width: 10, height: 10};
    group.appendChild(child);
    const read = readGradientState(child as unknown as Element);
    assert.equal(read.type, 'horizontal');
    assert.equal(read.color1, '#111111');
    assert.equal(read.color2, '#222222');
    assert.equal(applyGradientColorToElement(child as unknown as Element, 1, '#abcdef'), true);
    assert.equal(child.getAttribute('fill'), null);
    assert.equal(gradient.children[0]?.getAttribute('stop-color'), '#111111');
    assert.equal(gradient.children[1]?.getAttribute('stop-color'), '#abcdef');
});

test('objectBoundingBox 导入渐变改类型：坐标切到 userSpaceOnUse', () => {
    const root = new MockElement('svg', new MockDocument());
    const gradient = makeLinearGradient(root, '#111111', '#222222');
    gradient.setAttribute('gradientUnits', 'objectBoundingBox');
    gradient.setAttribute('x1', '0');
    gradient.setAttribute('y1', '0');
    gradient.setAttribute('x2', '1');
    gradient.setAttribute('y2', '0');
    const {element, defs} = makeScene(gradient, 'url(#g1)', {x: 10, y: 20, width: 100, height: 60});
    // 只改颜色：保留 objectBoundingBox 语义，不动端点。
    applyGradientColorToElement(element as unknown as Element, 1, '#abcdef');
    assert.equal(gradient.getAttribute('gradientUnits'), 'objectBoundingBox');
    assert.equal(gradient.getAttribute('x2'), '1');
    // 改类型（水平 → 垂直）：重写端点时必须切 userSpaceOnUse。
    const changed = applyGradientToElement(element as unknown as Element, {
        type: 'vertical',
        color1: '#333333',
        color2: '#444444'
    });
    assert.equal(changed, true);
    assert.equal(gradient.getAttribute('gradientUnits'), 'userSpaceOnUse');
    assertNear(Number(gradient.getAttribute('x1')), 60);
    assertNear(Number(gradient.getAttribute('y1')), 20);
    assertNear(Number(gradient.getAttribute('x2')), 60);
    assertNear(Number(gradient.getAttribute('y2')), 80);
    assert.equal(gradient.children[0]?.getAttribute('stop-color'), '#333333');
    assert.equal(gradient.children[1]?.getAttribute('stop-color'), '#444444');
    // 跨族改建径向：新元素同样 userSpaceOnUse，圆心 = 包围盒中心。
    applyGradientToElement(element as unknown as Element, {
        type: 'radial',
        color1: '#333333',
        color2: '#444444'
    });
    const radial = defs?.children[0];
    assert.ok(radial !== undefined);
    assert.equal(radial.getAttribute('gradientUnits'), 'userSpaceOnUse');
    assertNear(Number(radial.getAttribute('cx')), 60);
    assertNear(Number(radial.getAttribute('cy')), 50);
    assertNear(Number(radial.getAttribute('r')), 50);
});

test('createGradientGeometry：径向按最长边取半径', () => {
    const wide = createGradientGeometry('radial', {minX: 0, minY: 0, maxX: 100, maxY: 20});
    const result = wide as Extract<GradientGeometrySpec, {kind: 'radial'}>;
    assertNear(result.r, 50);
});

test('readGradientState：读轮廓渐变；无 stroke 按透明（不是黑）', () => {
    const documentRef = new MockDocument();
    const root = new MockElement('svg', documentRef);
    const defs = new MockElement('defs', documentRef);
    root.appendChild(defs);
    const gradient = makeLinearGradient(root, '#ff0000', '#0000ff', true);
    defs.appendChild(gradient);
    const element = new MockElement('rect', documentRef);
    element.ownerSVGElement = root;
    element.bbox = {x: 0, y: 0, width: 40, height: 20};
    element.setAttribute('stroke', 'url(#g1)');
    root.appendChild(element);
    const state = readGradientState(element as unknown as Element, undefined, 'stroke');
    assert.equal(state.type, 'horizontal');
    assert.equal(state.vertical, true);
    assert.equal(state.color1, '#ff0000');
    assert.equal(state.color2, '#0000ff');
    const withoutStroke = new MockElement('rect', documentRef);
    withoutStroke.ownerSVGElement = root;
    const missing = readGradientState(withoutStroke as unknown as Element, undefined, 'stroke');
    assert.deepEqual(missing, {type: 'solid', color1: null, color2: null, vertical: false});
});

test('applyGradientTypeToElement：轮廓渐变写入 stroke、minSize 外扩、逐 stop 改色与 swap', () => {
    const {element, defs} = makeScene(null, '#123456', {x: 5, y: 5, width: 0, height: 0});
    element.setAttribute('stroke', 'none');
    const changed = applyGradientTypeToElement(
        element as unknown as Element,
        'vertical',
        '#00ff00',
        {paint: 'stroke', minSize: 4}
    );
    assert.equal(changed, true);
    assert.ok(String(element.getAttribute('stroke')).startsWith('url(#'));
    const gradient = defs?.children[0];
    assert.ok(gradient !== undefined);
    assert.equal(gradient.localName, 'linearGradient');
    assertNear(Number(gradient.getAttribute('x1')), 5);
    assertNear(Number(gradient.getAttribute('y1')), 3);
    assertNear(Number(gradient.getAttribute('x2')), 5);
    assertNear(Number(gradient.getAttribute('y2')), 7);
    // 无原描边的图元首次加渐变：master 用黑白保证可见。
    assert.equal(gradient.children[0]?.getAttribute('stop-color'), 'black');
    assert.equal(gradient.children[1]?.getAttribute('stop-color'), 'white');
    // 只改主 stop 颜色。
    applyGradientColorToElement(element as unknown as Element, 0, '#ff0000', 'stroke');
    assert.equal(gradient.children[0]?.getAttribute('stop-color'), '#ff0000');
    assert.equal(gradient.children[1]?.getAttribute('stop-color'), 'white');
    // swap 轮廓渐变两色。
    assert.equal(swapGradientColorsInElement(element as unknown as Element, 'stroke'), true);
    assert.equal(gradient.children[0]?.getAttribute('stop-color'), 'white');
    assert.equal(gradient.children[1]?.getAttribute('stop-color'), '#ff0000');
    // 切回 solid：stroke 写回主色，渐变定义不再被引用即移除。
    assert.equal(
        applyGradientTypeToElement(element as unknown as Element, 'solid', null, {
            paint: 'stroke'
        }),
        true
    );
    assert.equal(element.getAttribute('stroke'), 'white');
    assert.equal(defs?.children.length, 0);
});

test('strokePanelDisplayState：0 宽描边回落 SOLID 并隐藏次色（保留次色值）', () => {
    const gradient = {color1: '#112233', color2: '#445566', type: 'radial' as GradientType};
    assert.deepEqual(
        strokePanelDisplayState(gradient.color1, gradient.color2, gradient.type, 4),
        gradient
    );
    assert.deepEqual(strokePanelDisplayState(gradient.color1, gradient.color2, gradient.type, 0), {
        color1: null,
        color2: '#445566',
        type: 'solid'
    });
});

test('lineStrokeGradientColors：线工具轮廓优先、缺轮廓回退填充', () => {
    assert.deepEqual(lineStrokeGradientColors('#111111', '#222222', '#333333', '#444444'), {
        primary: '#111111',
        secondary: '#222222'
    });
    assert.deepEqual(lineStrokeGradientColors(null, null, '#333333', '#444444'), {
        primary: '#333333',
        secondary: '#444444'
    });
    assert.deepEqual(lineStrokeGradientColors(null, null, null, null), {
        primary: null,
        secondary: null
    });
});

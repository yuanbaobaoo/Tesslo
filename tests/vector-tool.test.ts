// 矢量画布与工具框架单测：坐标换算、矩形工具会话、图层顺序、skew 解析、CSS 清洗。
//
// coordinates.ts / geometry.ts / document.ts(sanitizeCssText) / rect-tool.ts(纯函数)
// 均为 DOM 无关纯模块；order.ts 用极简 mock Element 覆盖顺序语义。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    canvasPointFromClient,
    canvasPointToClient,
    pointInArtboard
} from '../apps/ui/src/editor/paint/vector/coordinates.ts';
import {
    parseTransformMatrix,
    multiplyMatrix,
    applyPoint
} from '../apps/ui/src/editor/paint/vector/geometry.ts';
import {sanitizeCssText} from '../apps/ui/src/editor/paint/vector/document.ts';
import {
    normalizeRectDrag,
    RectDragSession,
    VECTOR_RECT_MIN_SIZE
} from '../apps/ui/src/editor/paint/vector/tools/rect-tool.ts';
import {
    bringForward,
    bringToFront,
    canBringForward,
    canSendBackward,
    sendBackward,
    sendToBack
} from '../apps/ui/src/editor/paint/vector/order.ts';
import {Selection} from '../apps/ui/src/editor/paint/vector/document.ts';
import {VECTOR_TOOLS, vectorToolOf} from '../apps/ui/src/editor/paint/vector/tools/index.ts';

/**
 * 极简 mock Element：只实现 order.ts 用到的 children/nextSibling/insertBefore。
 *
 * Content 子元素顺序即文档顺序；insertBefore 移动已有节点时先从原位置摘除， 与 DOM 标准语义一致（同一节点不会被插入两次）。
 */
class MockElement {
    /**
     * 标记（测试断言用，如 'a'/'b'/'p'）。
     */
    readonly tag: string;

    /**
     * 父节点（children 维护用）。
     */
    parent: MockElement | null = null;

    /**
     * 属性表（order.ts 通过 data-tesslo-id 识别图元，测试里设为 tag）。
     */
    readonly attrs: Record<string, string> = {};

    /**
     * 构造。
     *
     * @param tag - 标记。
     */
    constructor(tag: string) {
        this.tag = tag;
    }

    /**
     * DOM 标准语义的 getAttribute。
     *
     * @param name - 属性名。
     * @returns 属性值；未设置返回 null。
     */
    getAttribute(name: string): string | null {
        return this.attrs[name] ?? null;
    }

    /**
     * DOM 标准语义的 setAttribute。
     *
     * @param name - 属性名。
     * @param value - 属性值。
     */
    setAttribute(name: string, value: string): void {
        this.attrs[name] = value;
    }

    /**
     * 第一个子节点（order.ts 的 sendToBack 锚）。
     */
    get firstChild(): MockElement | null {
        return this.children[0] ?? null;
    }

    /**
     * 下一个兄弟。
     */
    get nextSibling(): MockElement | null {
        const siblings = this.parent?.children ?? [];
        const index = siblings.indexOf(this);
        return index >= 0 ? (siblings[index + 1] ?? null) : null;
    }

    /**
     * 上一个兄弟。
     */
    get previousSibling(): MockElement | null {
        const siblings = this.parent?.children ?? [];
        const index = siblings.indexOf(this);
        return index > 0 ? (siblings[index - 1] ?? null) : null;
    }

    /**
     * 标准插入语义：reference 为 null 追加；否则插到 reference 前（先摘除自身）。
     *
     * @param node - 待插入节点。
     * @param reference - 参考节点；null 表示追加。
     * @returns 插入的节点。
     */
    insertBefore(node: MockElement, reference: MockElement | null): MockElement {
        if (node.parent !== null) {
            const siblings = node.parent.children;
            const index = siblings.indexOf(node);
            if (index >= 0) {
                siblings.splice(index, 1);
            }
        }
        node.parent = this;
        if (reference === null) {
            this.children.push(node);
        } else {
            this.children.splice(this.children.indexOf(reference), 0, node);
        }
        return node;
    }

    /**
     * DOM 标准语义的 before/after（order.ts 的锚点插入依赖）。
     *
     * @param nodes - 插入到本节点之前的节点（保持传参顺序）。
     */
    before(...nodes: MockElement[]): void {
        for (const node of nodes) {
            this.parent?.insertBefore(node, this);
        }
    }

    /**
     * DOM 标准语义的 after。
     *
     * @param nodes - 插入到本节点之后的节点（保持传参顺序）。
     */
    after(...nodes: MockElement[]): void {
        const anchor = this.nextSibling;
        for (const node of nodes) {
            this.parent?.insertBefore(node, anchor);
        }
    }

    /**
     * DOM 标准语义的 appendChild（追加到末尾）。
     *
     * @param node - 待插入节点。
     * @returns 插入的节点。
     */
    appendChild(node: MockElement): MockElement {
        return this.insertBefore(node, null);
    }

    /**
     * Children（MockElement 侧顺序表）。
     */
    readonly children: MockElement[] = [];
}

/**
 * Mock 文档外壳：提供 order.ts 需要的 content 形状。
 *
 * @param tags - 初始子元素标记序列。
 * @returns Content 与节点表。
 */
function makeContent(tags: string[]): {content: MockElement; nodes: Map<string, MockElement>} {
    const content = new MockElement('content');
    const nodes = new Map<string, MockElement>();
    for (const tag of tags) {
        const node = new MockElement(tag);
        node.setAttribute('data-tesslo-id', tag);
        nodes.set(tag, node);
        content.insertBefore(node, null);
    }
    return {content, nodes};
}

test('坐标换算：比例映射与逆变换', () => {
    // 2 倍缩放下的映射：画板 (240,180) 在显示 (480,360) 处。
    const rect = {left: 100, top: 50, width: 960, height: 720};
    const point = canvasPointFromClient(580, 410, rect);
    assert.deepEqual(point, [240, 180]);
    // 未布局（宽 0）返回 null。
    assert.equal(canvasPointFromClient(0, 0, {...rect, width: 0}), null);
    // 逆变换往返一致。
    const back = canvasPointToClient([240, 180], rect);
    assert.deepEqual(back, [480, 360]);
    // 缩小画布同样按比例。
    const small = canvasPointFromClient(110, 60, {left: 100, top: 50, width: 96, height: 72});
    assert.deepEqual(small, [50, 50]);
});

test('坐标换算：画板范围判定', () => {
    assert.equal(pointInArtboard([0, 0]), true);
    assert.equal(pointInArtboard([480, 360]), true);
    assert.equal(pointInArtboard([-1, 10]), false);
    assert.equal(pointInArtboard([10, 361]), false);
});

test('skew 解析：skewX/skewY 与矩阵组合', () => {
    const skewX = parseTransformMatrix('skewX(45)');
    // tan(45°) = 1 → c 分量为 1。
    assert.ok(Math.abs(skewX.c - 1) < 1e-9);
    assert.equal(skewX.a, 1);
    assert.equal(skewX.d, 1);
    const skewY = parseTransformMatrix('skewY(45)');
    assert.ok(Math.abs(skewY.b - 1) < 1e-9);
    // 与 translate 组合时保持列表顺序语义：先 skew 后平移。
    const combined = parseTransformMatrix('translate(10 20) skewX(45)');
    const manual = multiplyMatrix({a: 1, b: 0, c: 0, d: 1, e: 10, f: 20}, skewX);
    const point = applyPoint(combined, [0, 10]);
    const expected = applyPoint(manual, [0, 10]);
    assert.ok(Math.abs(point[0] - expected[0]) < 1e-9);
    assert.ok(Math.abs(point[1] - expected[1]) < 1e-9);
});

test('CSS 清洗：@import、外链 url、expression、javascript: 被剥离', () => {
    assert.equal(
        sanitizeCssText('@import url(http://evil.com/x.css);.a{fill:red}'),
        '.a{fill:red}'
    );
    assert.equal(sanitizeCssText('@import "https://evil.com/x.css";.a{}'), '.a{}');
    assert.ok(!sanitizeCssText('fill:url(https://evil.com/i.png)').includes('evil.com'));
    assert.ok(!sanitizeCssText("background:url('//evil.com/i.png')").includes('//evil.com'));
    assert.ok(!sanitizeCssText('width:expression(alert(1))').includes('expression('));
    assert.ok(!sanitizeCssText('fill:url(javascript:alert(1))').includes('javascript:'));
    assert.ok(!sanitizeCssText('-moz-binding:url(http://e/x.xml)').includes('-moz-binding'));
});

test('CSS 清洗：同文档引用与 data: 保留', () => {
    const kept = sanitizeCssText('.a{fill:url(#grad1);clip-path:url(#c)}');
    assert.ok(kept.includes('url(#grad1)'));
    assert.ok(kept.includes('url(#c)'));
    const data = sanitizeCssText('mask:url(data:image/png;base64,AAAA)');
    assert.ok(data.includes('data:image/png;base64,AAAA'));
});

test('矩形工具：归一化与最小尺寸判定', () => {
    // 反向拖拽归一化为正矩形。
    const rect = normalizeRectDrag([50, 60], [20, 30]);
    assert.deepEqual(
        {x: rect.x, y: rect.y, width: rect.width, height: rect.height},
        {
            x: 20,
            y: 30,
            width: 30,
            height: 30
        }
    );
    // 拖出最小尺寸：ok。
    assert.equal(normalizeRectDrag([0, 0], [VECTOR_RECT_MIN_SIZE, VECTOR_RECT_MIN_SIZE]).ok, true);
    // 空拖（点击）：不 ok，不生成图元。
    assert.equal(normalizeRectDrag([10, 10], [10, 10]).ok, false);
    // 只拖出一个方向：不 ok。
    assert.equal(normalizeRectDrag([0, 0], [100, 1]).ok, false);
});

test('矩形工具：会话时序（空拖不入栈、生成后快照入栈）', () => {
    // 空拖：finish 返回 ok=false。
    const session = new RectDragSession();
    session.start([10, 10]);
    session.update([10.5, 10.5]);
    const empty = session.finish();
    assert.equal(empty?.ok, false);
    assert.equal(session.dragging, false);

    // 正常拖拽：finish 返回归一化矩形。
    const draw = new RectDragSession();
    draw.start([0, 0]);
    draw.update([80, 40]);
    const rect = draw.finish();
    assert.equal(rect?.ok, true);
    assert.deepEqual(
        {x: rect?.x, y: rect?.y, width: rect?.width, height: rect?.height},
        {
            x: 0,
            y: 0,
            width: 80,
            height: 40
        }
    );

    // 中断：cancel 后 finish 返回 null（等价没按过）。
    const cancelled = new RectDragSession();
    cancelled.start([1, 1]);
    cancelled.cancel();
    assert.equal(cancelled.finish(), null);
});

test('注册表：9 工具顺序与占位可用性', () => {
    assert.deepEqual(
        VECTOR_TOOLS.map(tool => tool.id),
        ['select', 'reshape', 'brush', 'eraser', 'fill', 'text', 'line', 'oval', 'rect']
    );
    // 绘制类七件（矩形/圆/线段/画笔/橡皮/填充/文本）已实现，注册为可用态；
    // 选择/变形的可用性归各自实现的测试管，这里只断言顺序与图标查询。
    const DRAW_TOOLS: ReadonlySet<string> = new Set([
        'rect',
        'oval',
        'line',
        'brush',
        'eraser',
        'fill',
        'text'
    ]);
    for (const tool of VECTOR_TOOLS) {
        if (DRAW_TOOLS.has(tool.id)) {
            assert.equal(tool.isAvailable(), true);
        }
    }
    assert.equal(vectorToolOf('rect')?.icon, 'vector-rect.svg');
    assert.equal(vectorToolOf('brush')?.icon, 'vector-brush.svg');
    assert.equal(vectorToolOf('nonexistent' as never), null);
});

test('图层顺序：前置/后置', () => {
    const {content} = makeContent(['p', 'a', 'b', 'q']);
    const selection = new Selection();
    selection.add('a');
    selection.add('b');
    const doc = {
        content,
        items: () => content.children
    } as never as Parameters<typeof bringToFront>[0];
    // 前置：a,b 整体到顶层，组内顺序保持。
    assert.equal(bringToFront(doc, selection), true);
    assert.deepEqual(
        content.children.map(node => node.tag),
        ['p', 'q', 'a', 'b']
    );
    // 后置：整体到底层。
    assert.equal(sendToBack(doc, selection), true);
    assert.deepEqual(
        content.children.map(node => node.tag),
        ['a', 'b', 'p', 'q']
    );
    // 无选中：返回 false 且不动。
    const empty = new Selection();
    assert.equal(bringToFront(doc, empty), false);
    assert.deepEqual(
        content.children.map(node => node.tag),
        ['a', 'b', 'p', 'q']
    );
});

test('图层顺序：上移/下移一层（跨一步，组内顺序保持）', () => {
    const {content} = makeContent(['p', 'a', 'b', 'q']);
    const selection = new Selection();
    selection.add('a');
    selection.add('b');
    const doc = {
        content,
        items: () => content.children
    } as never as Parameters<typeof bringForward>[0];
    assert.equal(canBringForward(doc, selection), true);
    // 上移一层：跨过 q，整组到 q 之后。
    assert.equal(bringForward(doc, selection), true);
    assert.deepEqual(
        content.children.map(node => node.tag),
        ['p', 'q', 'a', 'b']
    );
    // 已在顶层：canBringForward 为 false，再上移返回 false。
    assert.equal(canBringForward(doc, selection), false);
    assert.equal(bringForward(doc, selection), false);
    // 下移一层：跨过 q 回原位。
    assert.equal(canSendBackward(doc, selection), true);
    assert.equal(sendBackward(doc, selection), true);
    assert.deepEqual(
        content.children.map(node => node.tag),
        ['p', 'a', 'b', 'q']
    );
    // 再下移一层跨过 p 到底；此时选中组前没有未选中项，canSendBackward 为 false。
    assert.equal(sendBackward(doc, selection), true);
    assert.deepEqual(
        content.children.map(node => node.tag),
        ['a', 'b', 'p', 'q']
    );
    assert.equal(canSendBackward(doc, selection), false);
    assert.equal(sendBackward(doc, selection), false);
});

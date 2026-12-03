// 矢量选择配套操作单测：框选相交、手柄命中/拖拽矩阵、旋转吸附、翻转矩阵、
// 微移增量、path d 规范化解析、锚点联动、剪贴板往返与组合/拆散往返。
//
// selection-ops.ts 的上半部纯函数零 DOM 直接覆盖；下半部文档操作
// （剪贴板/组合/拆散/删除）只依赖 VectorDocument 的结构面，用极简 mock Element
// 覆盖（参照 tests/vector-tool.test.ts 的做法，jsdom-free）。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    applyPoint,
    bboxCenter,
    parseTransformMatrix,
    selectionHandlePoints
} from '../apps/ui/src/editor/paint/vector/geometry.ts';
import {Selection, type VectorDocument} from '../apps/ui/src/editor/paint/vector/document.ts';
import type {BBox} from '../apps/ui/src/editor/paint/vector/geometry.ts';
import {
    boxContainsPoint,
    boxesIntersect,
    HIT_BBOX_PADDING,
    canDeleteSelection,
    canGroupSelection,
    canPasteSelection,
    canCopySelection,
    canUngroupSelection,
    childrenIntersectingBox,
    clearClipboard,
    copySelection,
    deleteSelectionItems,
    flipMatrix,
    flipSelection,
    groupSelection,
    handleDragMatrixCentered,
    handleIndexAtPoint,
    ancestorMatrix,
    itemArtboardBBox,
    itemGlobalMatrix,
    itemsIntersectingBox,
    normalizeBox,
    nudgeDeltaFromKey,
    parsePathCommands,
    pasteSelection,
    ROTATE_HANDLE_INDEX,
    ROTATE_HANDLE_OFFSET,
    rotationHandlePoint,
    serializePathCommands,
    snapDegrees,
    snapDragDelta,
    topmostChildAtPoint,
    transformWithOp,
    ungroupSelection
} from '../apps/ui/src/editor/paint/vector/selection-ops.ts';
import {anchorLinkedSlots} from '../apps/ui/src/editor/paint/vector/tools/reshape-tool.ts';

/**
 * 极简 mock Element：children/insertBefore/appendChild/remove/cloneNode/ getBBox（局部 bbox
 * 桩），支撑剪贴板与组合/拆散的往返覆盖。
 */
class MockElement {
    /**
     * 标记（同时作为 localName，如 'rect'/'g'）。
     */
    readonly tag: string;

    /**
     * 父节点。
     */
    parent: MockElement | null = null;

    /**
     * 属性表。
     */
    attrs: Record<string, string> = {};

    /**
     * 子元素顺序表。
     */
    readonly children: MockElement[] = [];

    /**
     * GetBBox 桩（返回设定的局部包围盒，模拟布局测量）。
     */
    getBBox: (() => {x: number; y: number; width: number; height: number}) | null = null;

    /**
     * 构造。
     *
     * @param tag - 标记。
     */
    constructor(tag: string) {
        this.tag = tag;
    }

    /**
     * LocalName（tag 即局部名）。
     */
    get localName(): string {
        return this.tag;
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
     * 追加子元素。
     *
     * @param node - 待追加节点。
     * @returns 该节点。
     */
    appendChild(node: MockElement): MockElement {
        return this.insertBefore(node, null);
    }

    /**
     * 标准插入语义：reference 为 null 追加；否则插到 reference 前（先摘除自身）。
     *
     * @param node - 待插入节点。
     * @param reference - 参考节点；null 表示追加。
     * @returns 该节点。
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
     * 从父节点移除自身。
     */
    remove(): void {
        const siblings = this.parent?.children ?? [];
        const index = siblings.indexOf(this);
        if (index >= 0) {
            siblings.splice(index, 1);
        }
        this.parent = null;
    }

    /**
     * 深克隆（属性与子树复制，parent 不复制）。
     *
     * @param _deep - 深克隆标记（本实现恒深）。
     * @returns 克隆节点。
     */
    cloneNode(_deep?: boolean): MockElement {
        const clone = new MockElement(this.tag);
        clone.attrs = {...this.attrs};
        clone.getBBox = this.getBBox;
        for (const child of this.children) {
            clone.appendChild(child.cloneNode(true));
        }
        return clone;
    }
}

/**
 * Mock 文档：提供 selection-ops 需要的 content/items/getItem/createItem/removeItem 结构面。
 *
 * @param tags - 初始子元素标记序列（tag 同时写入 data-tesslo-id）。
 * @returns 文档桩、content 与节点表。
 */
function makeDoc(tags: string[]): {
    doc: VectorDocument;
    content: MockElement;
    nodes: Map<string, MockElement>;
} {
    const content = new MockElement('content');
    const nodes = new Map<string, MockElement>();
    for (const tag of tags) {
        const node = new MockElement(tag);
        node.setAttribute('data-tesslo-id', tag);
        nodes.set(tag, node);
        content.appendChild(node);
    }
    let counter = tags.length + 1;
    const doc = {
        content,
        items: () => content.children,
        getItem: (id: string): MockElement | null =>
            [...content.children].find(child => child.getAttribute('data-tesslo-id') === id) ??
            null,
        createItem: (element: MockElement, beforeId?: string) => {
            const id = `tesslo-${counter}`;
            counter += 1;
            element.setAttribute('data-tesslo-id', id);
            const anchor = beforeId === undefined ? null : doc.getItem(beforeId);
            content.insertBefore(element, anchor);
            return id;
        },
        removeItem: (id: string) => {
            const element = doc.getItem(id);
            if (element === null) {
                return false;
            }
            element.remove();
            return true;
        }
    } as never as VectorDocument;
    return {doc, content, nodes};
}

/**
 * 构造带局部 bbox 桩的矩形 mock（transform 可选；画板 bbox = 桩 × transform）。
 *
 * @param id - 图元 id。
 * @param width - 局部宽。
 * @param height - 局部高。
 * @param transform - Transform 属性。
 * @returns Mock 元素。
 */
function makeRectMock(id: string, width: number, height: number, transform?: string): MockElement {
    const node = new MockElement('rect');
    node.setAttribute('data-tesslo-id', id);
    if (transform !== undefined) {
        node.setAttribute('transform', transform);
    }
    node.getBBox = () => ({x: 0, y: 0, width, height});
    return node;
}

test('框选判定：归一化、包含与相交', () => {
    const box = normalizeBox([50, 60], [20, 30]);
    assert.deepEqual(
        {minX: box.minX, minY: box.minY, maxX: box.maxX, maxY: box.maxY},
        {minX: 20, minY: 30, maxX: 50, maxY: 60}
    );
    assert.equal(boxContainsPoint(box, [20, 30]), true);
    assert.equal(boxContainsPoint(box, [51, 40]), false);
    // 相交含贴边；相离为 false。
    assert.equal(boxesIntersect(box, box), true);
    assert.equal(boxesIntersect(box, {minX: 50, minY: 40, maxX: 80, maxY: 90}), true);
    assert.equal(boxesIntersect(box, {minX: 51, minY: 0, maxX: 80, maxY: 20}), false);
});

test('手柄命中：8 缩放柄 + 旋转柄按几何距离', () => {
    const box: BBox = {minX: 0, minY: 0, maxX: 100, maxY: 60};
    const handles = [...selectionHandlePoints(box), rotationHandlePoint(box)];
    // 顶点 NW 精确命中 0；SE 角命中 4。
    assert.equal(handleIndexAtPoint(handles, [0, 0], 6), 0);
    assert.equal(handleIndexAtPoint(handles, [99, 59], 6), 4);
    // 旋转柄在顶边中点上方 OFFSET 处，命中序号为 ROTATE_HANDLE_INDEX。
    const rotatePoint = rotationHandlePoint(box);
    assert.deepEqual(rotatePoint, [50, -ROTATE_HANDLE_OFFSET]);
    assert.equal(handleIndexAtPoint(handles, rotatePoint, 6), ROTATE_HANDLE_INDEX);
    // 框内部空白不命中。
    assert.equal(handleIndexAtPoint(handles, [80, 30], 6), null);
});

test('手柄拖拽矩阵：居中变体（Alt 语义）等比且支点为中心', () => {
    const box: BBox = {minX: 0, minY: 0, maxX: 100, maxY: 60};
    const center = bboxCenter(box);
    // 拖 SE 角（索引 4）到 (150, 90)：中心支点等比缩放 sx=sy=2（Alt 的 size×2 语义）。
    const result = handleDragMatrixCentered(box, 4, [150, 90], true);
    assert.ok(Math.abs(result.sx - 2) < 1e-9);
    assert.ok(Math.abs(result.sy - 2) < 1e-9);
    assert.deepEqual(result.pivot, center);
    // NW 角（原点）映射后翻转到 (−50,−30)：绕中心等比放大 2 倍。
    const mapped = applyPoint(result.matrix, [0, 0]);
    assert.ok(Math.abs(mapped[0] - -50) < 1e-9);
    assert.ok(Math.abs(mapped[1] - -30) < 1e-9);
});

test('角度吸附与拖动约束', () => {
    // 旋转吸附：40° → 45°，80° → 90°，-50° → -45°。
    assert.equal(snapDegrees(40), 45);
    assert.equal(snapDegrees(80), 90);
    assert.equal(snapDegrees(-50), -45);
    // 拖动约束到 45° 倍数：长度取原增量在吸附方向上的投影（对拍官方 snapDeltaToAngle）。
    const snapped = snapDragDelta([100, 8], 45);
    assert.ok(Math.abs(snapped[1]) < 1e-9);
    assert.ok(Math.abs(snapped[0] - 100) < 1e-9);
    // 近 45° 方向吸附到 45°（两分量相等）。
    const diagonal = snapDragDelta([50, 42], 45);
    assert.ok(Math.abs(diagonal[0] - diagonal[1]) < 1e-6);
});

test('方向键微移增量', () => {
    assert.deepEqual(nudgeDeltaFromKey('ArrowUp', false), [0, -1]);
    assert.deepEqual(nudgeDeltaFromKey('ArrowDown', false), [0, 1]);
    assert.deepEqual(nudgeDeltaFromKey('ArrowLeft', false), [-1, 0]);
    // Shift 大步长 = master NUDGE_MORE_MULTIPLIER 15（P3b 从任务书口径 10 对齐回 master）。
    assert.deepEqual(nudgeDeltaFromKey('ArrowRight', true), [15, 0]);
    assert.equal(nudgeDeltaFromKey('a', false), null);
});

test('翻转矩阵：水平/垂直镜像叠加 transform', () => {
    // 水平翻转（绕 x=cx）：点 (cx+d, y) → (cx-d, y)。
    const h = flipMatrix('horizontal', [50, 0]);
    assert.deepEqual(applyPoint(h, [60, 10]), [40, 10]);
    // 垂直翻转（绕 y=cy）：点 (x, cy+d) → (x, cy-d)。
    const v = flipMatrix('vertical', [0, 30]);
    assert.deepEqual(applyPoint(v, [10, 40]), [10, 20]);
    // 叠加到已有 transform：op ∘ own 的列表顺序语义（翻转在外层）。
    const parsed = parseTransformMatrix(transformWithOp('translate(10 0)', h));
    assert.deepEqual(applyPoint(parsed, [0, 0]), [90, 0]);
});

test('翻转操作：以选中整体 bbox 中心为轴改写各图元 transform', () => {
    const {doc, content} = makeDoc([]);
    // 两矩形整体画板 bbox (0..100, 0..50)，中心 (50, 25)。
    const a = makeRectMock('a', 40, 50);
    const b = makeRectMock('b', 40, 50, 'translate(60 0)');
    content.appendChild(a);
    content.appendChild(b);
    const selection = new Selection();
    selection.add('a');
    selection.add('b');
    assert.equal(flipSelection(doc, selection, 'horizontal'), true);
    // a 的左缘 0 翻到 100：translate(100)。
    const aMatrix = parseTransformMatrix(
        (content.children[0] as MockElement).getAttribute('transform')
    );
    assert.ok(Math.abs(aMatrix.e - 100) < 1e-9);
    assert.ok(Math.abs(aMatrix.a + 1) < 1e-9);
    // b 的左缘 60 翻到 40：净位移 e=40（翻转外层叠加原 translate(60)）。
    const bMatrix = parseTransformMatrix(
        (content.children[1] as MockElement).getAttribute('transform')
    );
    assert.ok(Math.abs(bMatrix.e - 40) < 1e-9);
    // 空选中：返回 false 不动。
    assert.equal(flipSelection(doc, new Selection(), 'vertical'), false);
});

test('点选命中：零高度/零宽度路径不被 bbox 快路径短路（P3b 冒烟实测缺陷）', () => {
    // 快路径外扩口径：描边半宽与最小余量取大者。
    assert.equal(HIT_BBOX_PADDING, 2);
    // 纯几何函数的边界：零高度 bbox 对 y 偏离 0.2 的点，未外扩时判负、外扩后判正。
    const flat: BBox = {minX: 60, minY: 150, maxX: 240, maxY: 150};
    assert.equal(boxContainsPoint(flat, [150, 150.2]), false);
    assert.equal(boxContainsPoint(flat, [150, 150]), true);
    const expanded: BBox = {
        minX: flat.minX - HIT_BBOX_PADDING,
        minY: flat.minY - HIT_BBOX_PADDING,
        maxX: flat.maxX + HIT_BBOX_PADDING,
        maxY: flat.maxY + HIT_BBOX_PADDING
    };
    assert.equal(boxContainsPoint(expanded, [150, 150.2]), true);
    // 零宽度（垂直线）同理。
    const upright: BBox = {minX: 120, minY: 0, maxX: 120, maxY: 200};
    const uprightExpanded: BBox = {
        minX: upright.minX - HIT_BBOX_PADDING,
        minY: upright.minY - HIT_BBOX_PADDING,
        maxX: upright.maxX + HIT_BBOX_PADDING,
        maxY: upright.maxY + HIT_BBOX_PADDING
    };
    assert.equal(boxContainsPoint(upright, [120.3, 100]), false);
    assert.equal(boxContainsPoint(uprightExpanded, [120.3, 100]), true);
});

test('框选操作：相交的顶层图元入选（bbox 口径）', () => {
    const {doc, content} = makeDoc([]);
    const a = makeRectMock('a', 40, 40);
    const b = makeRectMock('b', 40, 40, 'translate(200 200)');
    content.appendChild(a);
    content.appendChild(b);
    assert.deepEqual(itemsIntersectingBox(doc, {minX: 30, minY: 30, maxX: 60, maxY: 60}), ['a']);
    assert.deepEqual(itemsIntersectingBox(doc, {minX: -10, minY: -10, maxX: 400, maxY: 400}), [
        'a',
        'b'
    ]);
    assert.deepEqual(itemsIntersectingBox(doc, {minX: 150, minY: 150, maxX: 160, maxY: 160}), []);
});

test('path 解析：H/V/S/T 折算与 A 透传', () => {
    // H/V 折算为 L。
    const hv = parsePathCommands('M 10 10 H 30 V 40');
    assert.deepEqual(
        hv.map(command => command.kind),
        ['M', 'L', 'L']
    );
    assert.deepEqual(hv[1]?.points[0], [30, 10]);
    assert.deepEqual(hv[2]?.points[0], [30, 40]);
    // S 折算为 C 并反射前一 C 的第二控制点：当前点 (20,0) × 2 − (10,0) = (30,0)。
    const s = parsePathCommands('M 0 0 C 5 5 10 0 20 0 S 30 0 40 0');
    assert.equal(s.length, 3);
    assert.equal(s[2]?.kind, 'C');
    assert.deepEqual(s[2]?.points[0], [30, 0]);
    assert.deepEqual(s[2]?.points[2], [40, 0]);
    // T 折算为 Q 并反射：当前点 (20,0) × 2 − (10,0) = (30,0)。
    const t = parsePathCommands('M 0 0 Q 10 0 20 0 T 40 0');
    assert.equal(t.length, 3);
    assert.equal(t[2]?.kind, 'Q');
    assert.deepEqual(t[2]?.points[0], [30, 0]);
    // 相对命令与 m 的隐式 L 续对。
    const rel = parsePathCommands('m 10 10 20 0');
    assert.equal(rel.length, 2);
    assert.equal(rel[0]?.kind, 'M');
    assert.equal(rel[1]?.kind, 'L');
    assert.deepEqual(rel[1]?.points[0], [30, 10]);
    // A 原样透传（rawArgs 保留）。
    const arc = parsePathCommands('M 0 0 A 5 5 0 1 1 10 10');
    assert.equal(arc[1]?.kind, 'A');
    assert.equal(arc[1]?.rawArgs, '5 5 0 1 1 10 10');
    // 序列化往返：解析 → 序列化 → 再解析，逐命令一致。
    const round = parsePathCommands(serializePathCommands(arc));
    assert.deepEqual(round, arc);
    // Z 回到子路径起点（Z 之后的 L 继续从起点出发）。
    const closed = parsePathCommands('M 1 2 L 3 4 Z L 1 2');
    assert.equal(closed[2]?.kind, 'Z');
    assert.equal(closed[3]?.kind, 'L');
    assert.deepEqual(closed[3]?.points[0], [1, 2]);
});

test('path 锚点联动槽位：C 的进出柄与下命令出柄', () => {
    // 命令序号：0=M、1=C、2=C。
    const commands = parsePathCommands('M 0 0 C 5 0 10 5 20 10 C 25 15 30 20 40 30');
    // 首个 C 的终点锚点 (cmd=1, slot=2)：进柄 (1,1)，出柄 = 下一 C 的 (2,0)。
    const links = anchorLinkedSlots(commands, 1, 2);
    assert.deepEqual(
        links.map(link => [link.cmd, link.slot]),
        [
            [1, 2],
            [1, 1],
            [2, 0]
        ]
    );
    // 末个 C 的终点锚点 (cmd=2, slot=2)：进柄 (2,1)，无下一命令。
    const last = anchorLinkedSlots(commands, 2, 2);
    assert.deepEqual(
        last.map(link => [link.cmd, link.slot]),
        [
            [2, 2],
            [2, 1]
        ]
    );
    // M 锚点无进柄，出柄 = (1,0)。
    const start = anchorLinkedSlots(commands, 0, 0);
    assert.deepEqual(
        start.map(link => [link.cmd, link.slot]),
        [
            [0, 0],
            [1, 0]
        ]
    );
    // L 锚点无柄。
    const line = parsePathCommands('M 0 0 L 10 10');
    assert.deepEqual(anchorLinkedSlots(line, 0, 0), [{cmd: 0, slot: 0}]);
});

test('剪贴板：复制/粘贴往返（新 id、偏移、bbox 归一）', () => {
    const {doc, content} = makeDoc([]);
    // 两矩形整体画板 bbox (0..100, 0..50)；复制归一到左上角原点。
    const a = makeRectMock('a', 40, 50);
    const b = makeRectMock('b', 40, 50, 'translate(60 0)');
    content.appendChild(a);
    content.appendChild(b);
    const selection = new Selection();
    selection.add('a');
    selection.add('b');
    assert.equal(copySelection(doc, selection), true);
    assert.equal(canPasteSelection(), true);
    // 第一次粘贴：偏移 +10；a 局部 minX=0 归一不移位 → 净位移 10。
    const firstIds = pasteSelection(doc);
    assert.equal(firstIds.length, 2);
    assert.notEqual(firstIds[0], 'a');
    assert.notEqual(firstIds[1], 'b');
    const pastedA = doc.getItem(firstIds[0] as string) as unknown as MockElement;
    const pastedMatrix = parseTransformMatrix(pastedA.getAttribute('transform'));
    assert.ok(Math.abs(pastedMatrix.e - 10) < 1e-9);
    assert.ok(Math.abs(pastedMatrix.f - 10) < 1e-9);
    // b 保留自身 translate(60)：归一(0) + 自身(60) + 偏移(10) → e=70。
    const pastedB = doc.getItem(firstIds[1] as string) as unknown as MockElement;
    const bMatrix = parseTransformMatrix(pastedB.getAttribute('transform'));
    assert.ok(Math.abs(bMatrix.e - 70) < 1e-9);
    // 第二次粘贴偏移 +20（pasteOffset 递增，对拍官方 10 × pasteOffset）。
    const secondIds = pasteSelection(doc);
    const secondMatrix = parseTransformMatrix(
        (doc.getItem(secondIds[0] as string) as unknown as MockElement).getAttribute('transform')
    );
    assert.ok(Math.abs(secondMatrix.e - 20) < 1e-9);
    // 粘贴产物整体左上角在原选中 bbox 左上角 + 偏移处（结构保持两项）。
    assert.equal(content.children.length, 6);
});

test('剪贴板：无选中不可复制，清空后不可粘贴', () => {
    const {doc, content} = makeDoc(['a']);
    // 先造一次复制，再清空验证隔离。
    const selection = new Selection();
    selection.add('a');
    assert.equal(copySelection(doc, selection), true);
    assert.equal(canPasteSelection(), true);
    clearClipboard();
    assert.equal(canPasteSelection(), false);
    assert.deepEqual(pasteSelection(doc), []);
    // 空文档无选中：不可复制。
    const emptyDoc = makeDoc([]).doc;
    assert.equal(copySelection(emptyDoc, new Selection()), false);
    assert.equal(content.children.length, 1);
});

test('剪贴板：无选中复制 = 复制全部顶层图元（master copy-paste-hoc）', () => {
    const {doc, content} = makeDoc([]);
    const a = makeRectMock('a', 40, 50);
    const b = makeRectMock('b', 40, 50, 'translate(60 0)');
    content.appendChild(a);
    content.appendChild(b);
    // 无选中：复制全部（a/b 都进剪贴板），粘贴出全部副本。
    assert.equal(canCopySelection(new Selection(), doc), true);
    assert.equal(copySelection(doc, new Selection()), true);
    const ids = pasteSelection(doc);
    assert.equal(ids.length, 2);
    assert.equal(content.children.length, 4);
    // 副本含两组新 id。
    assert.notEqual(ids[0], 'a');
    assert.notEqual(ids[1], 'b');
    // 有选中时仍只复制被选项。
    const selection = new Selection();
    selection.add('a');
    assert.equal(copySelection(doc, selection), true);
    const onlyA = pasteSelection(doc);
    assert.equal(onlyA.length, 1);
    assert.equal(content.children.length, 5);
});

test('组合/拆散往返：层序保持、transform 下放、id 重新登记', () => {
    const {doc, content, nodes} = makeDoc(['a', 'b', 'c']);
    // a 带 transform，验证拆散时组合并进子元素。
    nodes.get('a')?.setAttribute('transform', 'scale(2 2)');
    const selection = new Selection();
    selection.add('a');
    selection.add('b');
    // 组合：新建 <g> 插到 a 的层序位置（c 之前），a/b 依序移入。
    const groupId = groupSelection(doc, selection, () => new MockElement('g'));
    assert.notEqual(groupId, null);
    assert.deepEqual(
        content.children.map(child => child.tag),
        ['g', 'c']
    );
    const group = content.children[0] as MockElement;
    assert.equal(group.localName, 'g');
    assert.deepEqual(
        group.children.map(child => child.tag),
        ['a', 'b']
    );
    // 组合后选中集只剩新组。
    assert.deepEqual(selection.ids(), [groupId]);
    // 拆散：子元素回到组的层序位置并拿到新 id，空组移除。
    const freed = ungroupSelection(doc, selection);
    assert.equal(freed.length, 2);
    assert.deepEqual(
        content.children.map(child => child.tag),
        ['a', 'b', 'c']
    );
    // 组无 transform：a 的 scale(2) 原样保留。
    const aAfter = content.children[0] as MockElement;
    assert.notEqual(aAfter.getAttribute('data-tesslo-id'), 'a');
    const merged = parseTransformMatrix(aAfter.getAttribute('transform'));
    assert.ok(Math.abs(merged.a - 2) < 1e-9);
    // 拆散后选中集为 freed 子元素。
    assert.deepEqual(selection.ids(), freed);
});

test('组合/拆散：组 transform 下放进子元素（避免跳位）', () => {
    const {doc, content, nodes} = makeDoc(['p', 'q']);
    // q 自带 translate(5 0)；p,q 组合后给组加 translate(100 50)，拆散应合并进子元素。
    nodes.get('q')?.setAttribute('transform', 'translate(5 0)');
    const selection = new Selection();
    selection.add('p');
    selection.add('q');
    groupSelection(doc, selection, () => new MockElement('g'));
    const group = content.children[0] as MockElement;
    group.setAttribute('transform', 'translate(100 50)');
    const freed = ungroupSelection(doc, selection);
    assert.equal(freed.length, 2);
    const q = content.children[1] as MockElement;
    assert.equal(q.tag, 'q');
    const matrix = parseTransformMatrix(q.getAttribute('transform'));
    // 合并语义 = 组 ∘ 自身：点 (0,0) → (105, 50)。
    const mapped = applyPoint(matrix, [0, 0]);
    assert.ok(Math.abs(mapped[0] - 105) < 1e-9);
    assert.ok(Math.abs(mapped[1] - 50) < 1e-9);
    // p 无自身 transform：拆散后直接继承组平移。
    const p = content.children[0] as MockElement;
    const pMatrix = parseTransformMatrix(p.getAttribute('transform'));
    const pMapped = applyPoint(pMatrix, [0, 0]);
    assert.ok(Math.abs(pMapped[0] - 100) < 1e-9);
    assert.ok(Math.abs(pMapped[1] - 50) < 1e-9);
});

test('组合/拆散可用性：≥2 项可组合、含非空 g 可拆散', () => {
    const {doc, content, nodes} = makeDoc(['a', 'b']);
    const selection = new Selection();
    selection.add('a');
    assert.equal(canGroupSelection(selection), false);
    selection.add('b');
    assert.equal(canGroupSelection(selection), true);
    // b 换成带子元素的 g：可拆散；选中项里没有 g 时不可。
    const g = new MockElement('g');
    g.setAttribute('data-tesslo-id', 'b');
    g.appendChild(new MockElement('rect'));
    content.insertBefore(g, nodes.get('b') as MockElement);
    nodes.get('b')?.remove();
    assert.equal(canUngroupSelection(doc, selection), true);
    // 只选中非组项：不可拆散。
    const plain = new Selection();
    plain.add('a');
    assert.equal(canUngroupSelection(doc, plain), false);
    // 空组不可拆散。
    const emptyGroup = new MockElement('g');
    emptyGroup.setAttribute('data-tesslo-id', 'empty');
    content.insertBefore(emptyGroup, null);
    const withEmpty = new Selection();
    withEmpty.add('empty');
    assert.equal(canUngroupSelection(doc, withEmpty), false);
});

test('删除接口：canDelete 与 deleteSelectionItems', () => {
    const {doc, content} = makeDoc(['a', 'b']);
    const selection = new Selection();
    selection.add('a');
    assert.equal(canDeleteSelection(selection), true);
    assert.equal(deleteSelectionItems(doc, selection), true);
    assert.equal(doc.getItem('a'), null);
    assert.deepEqual(
        content.children.map(child => child.tag),
        ['b']
    );
    const empty = new Selection();
    assert.equal(canDeleteSelection(empty), false);
    assert.equal(deleteSelectionItems(doc, empty), false);
});

test('组内子元素：全局矩阵 / 画板包围盒 / 组内框选（双击进组的几何基础）', () => {
    const {content} = makeDoc([]);
    // 组带 translate(100 50)，子矩形局部 (0,0,40,40)：画板 bbox 应为 (100,50)-(140,90)。
    const group = new MockElement('g');
    group.setAttribute('transform', 'translate(100 50)');
    const child = makeRectMock('child', 40, 40);
    group.appendChild(child);
    content.appendChild(group);
    const matrix = itemGlobalMatrix(child, content);
    assert.deepEqual(applyPoint(matrix, [0, 0]), [100, 50]);
    const box = itemArtboardBBox(child, content);
    assert.deepEqual(box, {minX: 100, minY: 50, maxX: 140, maxY: 90});
    // 组内框选：命中带 id 的子元素（含祖先矩阵口径）。
    assert.deepEqual(
        childrenIntersectingBox(group, content, {minX: 110, minY: 60, maxX: 130, maxY: 80}),
        ['child']
    );
    assert.deepEqual(
        childrenIntersectingBox(group, content, {minX: 300, minY: 300, maxX: 320, maxY: 320}),
        []
    );
    // 未登记 id 的子元素不参与框选。
    const anonymous = new MockElement('rect');
    group.appendChild(anonymous);
    assert.deepEqual(
        childrenIntersectingBox(group, content, {minX: 110, minY: 60, maxX: 130, maxY: 80}),
        ['child']
    );
    // 祖先矩阵不含自身：child 自身无 transform 时与全局矩阵同值。
    assert.deepEqual(applyPoint(ancestorMatrix(child, content), [0, 0]), [100, 50]);
});

test('组内点选命中：topmostChildAtPoint 按祖先链换算并跳过未登记子元素', () => {
    const {content} = makeDoc([]);
    const group = new MockElement('g');
    group.setAttribute('transform', 'translate(100 50)');
    // 子矩形自身再带 translate(10 5)：全局点 (115,60) 落在矩形内部 (0..40)。
    const child = makeRectMock('child', 40, 40, 'translate(10 5)');
    const other = makeRectMock('other', 20, 20);
    group.appendChild(child);
    group.appendChild(other);
    content.appendChild(group);
    // 祖先矩阵含组平移但不含子元素自身 translate。
    assert.deepEqual(applyPoint(ancestorMatrix(child, content), [0, 0]), [100, 50]);
    // 组内点选只返回子元素（不上浮到组本身）。
    // (130,60)：在 child 全局范围 (110..150) 内、other (100..120) 外 → child。
    assert.equal(topmostChildAtPoint(group, content, [130, 60]), 'child');
    // (115,60)：child 与 other 重叠，DOM 靠后的 other 胜出（上层优先）。
    assert.equal(topmostChildAtPoint(group, content, [115, 60]), 'other');
    // 组外点击不返回任何子元素。
    assert.equal(topmostChildAtPoint(group, content, [355, 60]), null);
    // 未登记 id 的子元素即使几何命中也不返回（无法寻址）。
    const anonymous = new MockElement('rect');
    anonymous.getBBox = () => ({x: 0, y: 0, width: 400, height: 400});
    group.appendChild(anonymous);
    assert.equal(topmostChildAtPoint(group, content, [300, 300]), null);
});

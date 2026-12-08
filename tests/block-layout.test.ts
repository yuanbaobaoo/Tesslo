// 积木布局两趟自举测试：文本收集与实测宽度表传递。
//
// 上游是逐字段实测文字宽度；本仓布局在 Rust 侧一次排完，所以要先把
// 「会量哪些文本」收集出来（第一趟的显示元素已经带齐），再把浏览器实测的
// advance 宽喂回第二趟。这里不碰浏览器，用桩函数验证两趟之间的传参。

import test from 'node:test';
import assert from 'node:assert/strict';

import type {BlockElement} from '../apps/ui/src/engine/wasm/blocks.ts';

import {layoutWithTextMetrics, translateBlockElement} from '../apps/ui/src/editor/block-layout.ts';

/**
 * 造一个只带文本的元素。
 *
 * @param text - 元素显示的文本
 * @returns 显示元素
 */
function element(text: string): BlockElement {
    return {
        kind: 'text',
        x: 0,
        y: 0,
        w: 0,
        h: 0,
        fill: 0,
        textColor: 0,
        fontSize: 16,
        text,
        scriptId: '',
        blockId: '',
        input: '',
        inputKind: '',
        inputType: 0,
        inputBlockId: '',
        icon: '',
        shape: '',
        cavities: []
    };
}

/**
 * 是否是全角字符（CJK 与全角标点）。
 *
 * @param char - 单个字符。
 * @returns 全角返回 true。
 */
function isWide(char: string): boolean {
    return /[\u2e80-\u9fff\uff00-\uffef]/.test(char);
}

/**
 * 按字形类别估算的文字宽度（Rust `text_width()` 的回落口径： CJK 1.0 × 字号、ASCII 0.56 × 字号）。
 *
 * @param text - 文本。
 * @returns 估算宽度。
 */
function estimateWidth(text: string): number {
    let width = 0;
    for (const char of text) {
        width += isWide(char) ? 16 : 16 * 0.56;
    }
    return width;
}

/**
 * 「真实」字体度量：CJK 全宽 1.0 × 字号、ASCII 半宽 0.52 × 字号。
 *
 * 与估算口径刻意不同（0.52 ≠ 0.56），第一趟的估算宽与实测宽才会不一样， 自举才有意义——否则「第二趟 = 第一趟」是巧合而不是收敛。
 *
 * @param text - 文本。
 * @returns 实测 advance 宽。
 */
function measureAdvanceWidth(text: string): number {
    let width = 0;
    for (const char of text) {
        width += isWide(char) ? 16 : 16 * 0.52;
    }
    return width;
}

/**
 * 按宽度表排一遍版：文字宽查表（查不到按估算），块的 X 按文字宽累加， 所以宽度一变几何就变。
 *
 * @param texts - 要排的文本分片。
 * @param metrics - 文本宽度表；缺省按估算。
 * @returns 显示元素。
 */
function layoutByWidth(
    texts: readonly string[],
    metrics?: Readonly<Record<string, number>>
): readonly BlockElement[] {
    let x = 0;
    return texts.map(text => {
        const width = metrics?.[text] ?? estimateWidth(text);
        const item: BlockElement = {...element(text), x, w: width};
        x += width + 8;
        return item;
    });
}

test('布局两趟自举：第一趟收集文本，第二趟拿到实测宽度表', () => {
    const calls: (Readonly<Record<string, number>> | undefined)[] = [];
    const layout = (metrics?: Readonly<Record<string, number>>): readonly BlockElement[] => {
        calls.push(metrics);
        return [element('移动 '), element('10'), element('')];
    };

    const result = layoutWithTextMetrics(layout, text => text.length * 10);

    assert.equal(calls.length, 2);
    // 第一趟不带宽度表（此时宽度只能按字形估算）。
    assert.equal(calls[0], undefined);
    // 第二趟带上实测宽度表，空文本不进表。
    assert.deepEqual(calls[1], {'移动 ': 30, '10': 20});
    assert.equal(result.length, 3);
});

test('布局两趟自举：没有可显示文本时只排一遍', () => {
    let count = 0;
    const layout = (): readonly BlockElement[] => {
        count += 1;
        return [element('')];
    };

    layoutWithTextMetrics(layout, () => 1);

    assert.equal(count, 1);
});

test('布局两趟自举：真实文字度量下第二趟即收敛（第三趟与第二趟逐字段一致）', () => {
    const texts = ['移动', '10', '步', '移动到随机位置'];
    const first = layoutByWidth(texts);
    const second = layoutWithTextMetrics(
        metrics => layoutByWidth(texts, metrics),
        measureAdvanceWidth
    );

    // 第二趟确实换成了实测宽（不是第一趟的估算宽），否则自举没生效。
    assert.notDeepEqual(
        second.map(item => item.w),
        first.map(item => item.w)
    );
    // 实测宽逐条等于度量函数的输出。
    for (const item of second) {
        assert.equal(item.w, measureAdvanceWidth(item.text));
    }

    // 第三趟：用第二趟的宽度表再排一次，应当与第二趟完全一致（收敛）。
    const table: Record<string, number> = {};
    for (const item of second) {
        if (item.text !== '') {
            table[item.text] = item.w;
        }
    }
    const third = layoutByWidth(texts, table);
    assert.deepEqual(third, second);
});

test('布局两趟自举：宽度表里的键就是显示文本（分片），不是整串', () => {
    const texts = ['移动', '10', '步'];
    const table: Record<string, number> = {};
    const layout = (metrics?: Readonly<Record<string, number>>): readonly BlockElement[] => {
        if (metrics !== undefined) {
            Object.assign(table, metrics);
        }
        return layoutByWidth(texts, metrics);
    };

    layoutWithTextMetrics(layout, measureAdvanceWidth);

    assert.deepEqual(Object.keys(table).sort(), ['10', '步', '移动'].sort());
});

/**
 * 造一个 C 形块本体元素（带一个内腔）。
 *
 * @param x - 块左上角 X。
 * @param y - 块左上角 Y。
 * @returns 显示元素。
 */
function cBlock(x: number, y: number): BlockElement {
    return {
        kind: 'block',
        x,
        y,
        w: 200,
        h: 104,
        fill: 0,
        textColor: 0,
        fontSize: 16,
        text: '',
        scriptId: 'top',
        blockId: 'top',
        input: '',
        inputKind: '',
        inputType: 0,
        inputBlockId: '',
        icon: '',
        shape: 'c',
        cavities: [{x: x + 16, y: y + 48, w: 184, h: 24, bottomNotch: true}]
    };
}

test('平移元素：内腔跟着块体一起搬（cavities 是绝对坐标）', () => {
    const block = cBlock(40, 60);
    const moved = translateBlockElement(block, 30, -12);
    const cavity = moved.cavities[0];
    assert.ok(cavity !== undefined);

    assert.equal(moved.x, 70);
    assert.equal(moved.y, 48);
    // 内腔相对块体的偏移不能变：轮廓路径同时用块体 x/y 与内腔绝对坐标，
    // 两者脱开就会自相交，整块塌成细线。
    assert.equal(cavity.x - moved.x, 16);
    assert.equal(cavity.y - moved.y, 48);
    // 尺寸与标记不参与平移。
    assert.equal(moved.w, block.w);
    assert.equal(moved.h, block.h);
    assert.equal(cavity.w, 184);
    assert.equal(cavity.h, 24);
    assert.equal(cavity.bottomNotch, true);
});

test('平移元素：位移为 0 时原样返回', () => {
    const block = cBlock(0, 0);

    assert.equal(translateBlockElement(block, 0, 0), block);
});

test('平移元素：不改写原元素（渲染列表是纯派生）', () => {
    const block = cBlock(10, 20);

    translateBlockElement(block, 5, 5);

    assert.equal(block.x, 10);
    assert.equal(block.y, 20);
    assert.equal(block.cavities[0]?.x, 26);
    assert.equal(block.cavities[0]?.y, 68);
});

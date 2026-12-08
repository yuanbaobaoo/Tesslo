// 积木配色单测：调色板颜色槽默认色、槽位底色与描边分类。
//
// 覆盖工作区与调色板预览两条渲染路径共用的判定（block-color.ts / block-slot.ts）：
// 调色板预览和工作区调用同一套函数，颜色必须一致。

import test from 'node:test';
import assert from 'node:assert/strict';

import type {BlockElement} from '../apps/ui/src/engine/wasm/blocks.ts';

import {
    blockFillStyle,
    blockPrimaryOf,
    blockSeparatorStyle,
    blockStrokeStyle,
    blockTokenNameOf,
    randomPaletteColours
} from '../apps/ui/src/editor/block-color.ts';
import {slotFillStyle, slotStrokeStyle} from '../apps/ui/src/editor/block-slot.ts';

/**
 * 造一个槽位元素（只填判定用到的字段）。
 *
 * @param overrides - 覆盖字段。
 * @returns 槽位元素。
 */
function slotElement(overrides: Partial<BlockElement>): BlockElement {
    return {
        kind: 'slot',
        x: 0,
        y: 0,
        w: 40,
        h: 32,
        fill: 0x3569b2ff,
        textColor: 0xffffffff,
        fontSize: 12,
        text: '',
        scriptId: 'script',
        blockId: 'block',
        input: 'VALUE',
        inputKind: 'literal',
        inputType: 4,
        inputBlockId: '',
        icon: '',
        shape: '',
        cavities: [],
        ...overrides
    };
}

/**
 * #rrggbb → 0xRRGGBBAA。
 *
 * @param hex - 十六进制颜色。
 * @returns 布局用的颜色数值。
 */
function colourValue(hex: string): number {
    return Number.parseInt(hex.slice(1), 16) << 8;
}

test('调色板颜色槽默认色：随机生成的 #rrggbb，且与分类主色无关', () => {
    const colours = randomPaletteColours();
    for (const [name, hex] of Object.entries(colours) as [string, string][]) {
        assert.equal(hex.length, 7, name + ' 应是 7 字符');
        assert.match(hex, /^#[0-9a-f]{6}$/, name + ' 应是 #rrggbb');
        // 分类主色都能反查到令牌；随机色反查不到，说明它不是任何分类的块体色。
        // 随机色恰好撞上某个分类主色的概率是 10/2^24（约 6e-7），此处按概率成立。
        assert.equal(blockTokenNameOf(colourValue(hex)), null, name + ' 不应是分类主色');
    }
});

test('调色板颜色槽默认色：三个槽各自独立随机', () => {
    // 上游是三个独立的影子块实例，各取各的随机色。
    const colours = randomPaletteColours();
    assert.notEqual(colours.touching, colours.first);
    assert.notEqual(colours.first, colours.second);
    assert.notEqual(colours.touching, colours.second);
});

test('调色板颜色槽默认色：多次调用重新随机（不是常量）', () => {
    const values: string[] = [];
    for (let index = 0; index < 32; index += 1) {
        values.push(...(Object.values(randomPaletteColours()) as string[]));
    }
    // 96 个随机值几乎不可能互相撞色（单次撞色概率 1/2^24），因此实际几乎全异。
    assert.ok(new Set(values).size >= 90, '多次调用应产出大量不同随机色');
});

test('数字槽底色：白色（上游 FIELD_BORDER_RECT_COLOUR = #fff）', () => {
    const element = slotElement({inputKind: 'literal', text: '10'});
    assert.equal(slotFillStyle(element), 'var(--t-block-slot-bg)');
    // 槽位描边走分类 tertiary。
    assert.equal(slotStrokeStyle(element), 'var(--t-block-motion-tertiary)');
});

test('槽位底色分类：菜单型 secondary、字段型下拉主色、报告器主色', () => {
    const menu = slotElement({inputKind: 'menu', fill: 0x4c97ffff});
    assert.equal(slotFillStyle(menu), 'var(--t-block-motion-secondary)');

    const dropdown = slotElement({inputKind: 'dropdown', fill: 0x4c97ffff});
    assert.equal(slotFillStyle(dropdown), 'var(--t-block-motion)');

    const reporter = slotElement({inputKind: 'reporter', fill: 0x4c97ffff});
    assert.equal(slotFillStyle(reporter), 'var(--t-block-motion)');
});

test('颜色槽描边：白色环（上游 colour_picker 的 field_colour.ts）', () => {
    const element = slotElement({inputKind: 'colour', fill: 0x4c97ffff});
    assert.equal(slotStrokeStyle(element), 'var(--t-ui-white)');
});

test('块填色与描边：主色底 + tertiary 描边', () => {
    assert.equal(blockFillStyle(0x4c97ffff), 'var(--t-block-motion)');
    assert.equal(blockStrokeStyle(0x4c97ffff), 'var(--t-block-motion-tertiary)');
    // 槽位元素带的是 darken 过的分类色，描边要还原成 primary 再查 tertiary。
    assert.equal(blockPrimaryOf(0x3569b2ff), 0x4c97ffff);
    assert.equal(blockStrokeStyle(0x3569b2ff), 'var(--t-block-motion-tertiary)');
});

test('扩展块图标分隔线：secondary（与块体描边的 tertiary 不同）', () => {
    assert.equal(blockSeparatorStyle(0x4c97ffff), 'var(--t-block-motion-secondary)');
    // 槽位元素带的是 darken 过的分类色，分隔线同样先还原成 primary。
    assert.equal(blockSeparatorStyle(0x3569b2ff), 'var(--t-block-motion-secondary)');
});

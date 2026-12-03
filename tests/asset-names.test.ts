// 素材改名纯逻辑单测：unusedName 顺延规则与积木字段引用同步。
//
// asset-names.ts 是纯模块（官方 scratch-vm StringUtil/Blocks 语义），node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    stripTrailingDigits,
    unusedName,
    syncAssetNameInBlocks,
    ASSET_FIELD_COSTUME,
    ASSET_FIELD_SOUND
} from '../apps/ui/src/editor/asset-names.ts';

test('stripTrailingDigits 去掉结尾数字并保留中间数字', () => {
    assert.equal(stripTrailingDigits('造型12'), '造型');
    assert.equal(stripTrailingDigits('太阳'), '太阳');
    assert.equal(stripTrailingDigits('Wang2x'), 'Wang2x');
    assert.equal(stripTrailingDigits(''), '');
});

test('unusedName：不冲突时原样返回', () => {
    assert.equal(unusedName('太阳', ['月亮', '星星']), '太阳');
    assert.equal(unusedName('太阳', []), '太阳');
});

test('unusedName：冲突时从 2 起顺延（官方StringUtil语义）', () => {
    assert.equal(unusedName('太阳', ['太阳']), '太阳2');
    assert.equal(unusedName('太阳', ['太阳', '太阳2']), '太阳3');
    assert.equal(unusedName('Wang2', ['Wang2']), 'Wang3');
});

test('unusedName：跳过已占用的顺延名', () => {
    assert.equal(unusedName('太阳', ['太阳', '太阳2', '太阳3']), '太阳4');
    // 去尾数字后回退到基名再顺延：太阳9 → 太阳2…太阳9 占用 → 太阳10
    assert.equal(unusedName('太阳9', ['太阳9', '太阳2', '太阳3']), '太阳4');
});

test('syncAssetNameInBlocks：只改命中旧名的字段第 0 项', () => {
    const fields = {
        COSTUME: ['太阳', 'id-1'],
        SOUND_MENU: ['Wang', 'id-2']
    };
    const blocks = {
        b1: {opcode: 'looks_costume', fields},
        b2: {opcode: 'looks_say', fields: undefined}
    };
    const touched = syncAssetNameInBlocks(
        blocks as unknown as Record<string, Record<string, unknown>>,
        '太阳',
        '月亮',
        [ASSET_FIELD_COSTUME]
    );
    assert.equal(touched, true);
    assert.deepEqual(fields['COSTUME'], ['月亮', 'id-1']);
    assert.deepEqual(fields['SOUND_MENU'], ['Wang', 'id-2']);
});

test('syncAssetNameInBlocks：不命中时不改动并返回 false', () => {
    const blocks = {
        b1: {fields: {[ASSET_FIELD_SOUND]: ['Wang', 'id-2']}}
    };
    const touched = syncAssetNameInBlocks(
        blocks as unknown as Record<string, Record<string, unknown>>,
        '太阳',
        '月亮',
        [ASSET_FIELD_COSTUME]
    );
    assert.equal(touched, false);
    assert.deepEqual(blocks['b1']?.['fields'], {[ASSET_FIELD_SOUND]: ['Wang', 'id-2']});
});

test('syncAssetNameInBlocks：blocks 缺失时安全返回 false', () => {
    assert.equal(syncAssetNameInBlocks(undefined, 'a', 'b', [ASSET_FIELD_COSTUME]), false);
});

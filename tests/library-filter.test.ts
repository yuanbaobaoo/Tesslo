// 素材库弹层纯函数单测：master 规则的筛选（分类 chips + 搜索）与无 tags 载荷。
//
// library-filter.ts / library-model.ts 是纯模块；library-model 经 libraryAssetUrl
// 间接用到 document.baseURI，这里用最小 stub 提供即可。

import test from 'node:test';
import assert from 'node:assert/strict';

import {filterLibraryItems} from '../apps/ui/src/editor/library/library-filter.ts';
import {
    buildLibraryItems,
    toCostumePayload,
    toSoundPayload,
    toSpritePayload
} from '../apps/ui/src/editor/library/library-model.ts';
import {LIBRARY_TAG_ALL} from '../apps/ui/src/editor/library/library-tags.ts';
import type {AssetLibraryItem} from '../apps/ui/src/editor/library/library-model.ts';
import type {
    LibraryCostume,
    LibrarySound,
    LibrarySprite
} from '../apps/ui/src/stage/media-library.ts';

// buildLibraryItems → libraryAssetUrl 需要 document.baseURI（node 下最小 stub）
(globalThis as {document?: Document}).document = {baseURI: 'http://localhost:5173/'} as Document;

const ITEMS: readonly AssetLibraryItem[] = [
    {key: 'a', name: 'Abby', tags: ['people', 'person', 'drawing']},
    {key: 'b', name: 'Ball', tags: ['sports', 'ball']},
    {key: 'c', name: 'apple', tags: ['food']}
];

test('筛选：所有 + 空搜索词返回全量', () => {
    assert.equal(filterLibraryItems(ITEMS, LIBRARY_TAG_ALL, '').length, 3);
    assert.equal(filterLibraryItems(ITEMS, LIBRARY_TAG_ALL, '   ').length, 3);
});

test('筛选：搜索命中名称（不区分大小写、去首尾空白）', () => {
    assert.deepEqual(
        filterLibraryItems(ITEMS, LIBRARY_TAG_ALL, ' ball ').map(item => item.key),
        ['b']
    );
    assert.deepEqual(
        filterLibraryItems(ITEMS, LIBRARY_TAG_ALL, 'ABBY').map(item => item.key),
        ['a']
    );
});

test('筛选：搜索同样命中标签（master 把 tags 拼进检索串）', () => {
    assert.deepEqual(
        filterLibraryItems(ITEMS, LIBRARY_TAG_ALL, 'food').map(item => item.key),
        ['c']
    );
    assert.deepEqual(
        filterLibraryItems(ITEMS, LIBRARY_TAG_ALL, 'ball').map(item => item.key),
        ['b']
    );
});

test('筛选：具体分类按标签精确匹配（不做子串匹配）', () => {
    // 'bal' 不是任何条目的完整标签：无命中（master 用 indexOf 全等比较）
    assert.deepEqual(filterLibraryItems(ITEMS, 'bal', ''), []);
    assert.deepEqual(
        filterLibraryItems(ITEMS, 'SPORTS', '').map(item => item.key),
        ['b']
    );
    // 分类激活时搜索词不参与过滤（master 切分类会清空搜索词）
    assert.deepEqual(
        filterLibraryItems(ITEMS, 'sports', 'abby').map(item => item.key),
        ['b']
    );
});

const COSTUME: LibraryCostume = {
    name: 'Abby-a',
    assetId: 'abc',
    md5ext: 'abc.svg',
    dataFormat: 'svg',
    bitmapResolution: 1,
    rotationCenterX: 31,
    rotationCenterY: 100,
    tags: ['people']
};

const SOUND: LibrarySound = {
    name: 'A Bass',
    md5ext: 'bass.wav',
    dataFormat: 'wav',
    rate: 44100,
    sampleCount: 56320,
    tags: ['music', 'instruments']
};

test('载荷：造型/声音剥掉 tags、保留清单字段', () => {
    const costume = toCostumePayload(COSTUME);
    assert.deepEqual(Object.keys(costume), [
        'name',
        'md5ext',
        'dataFormat',
        'bitmapResolution',
        'rotationCenterX',
        'rotationCenterY',
        'assetId'
    ]);
    const sound = toSoundPayload(SOUND);
    assert.equal('tags' in sound, false);
    assert.equal(sound.rate, 44100);
    // assetId 缺省时不生成 undefined 字段
    const soundNoAsset = toSoundPayload({...SOUND, assetId: undefined});
    assert.equal('assetId' in soundNoAsset, false);
});

test('载荷：角色连同嵌套造型/声音一并剥掉 tags', () => {
    const sprite: LibrarySprite = {
        name: 'Abby',
        tags: ['people'],
        costumes: [COSTUME],
        sounds: [SOUND]
    };
    const payload = toSpritePayload(sprite);
    assert.equal('tags' in payload, false);
    assert.equal('tags' in payload.costumes[0]!, false);
    assert.equal('tags' in payload.sounds[0]!, false);
});

test('条目：角色缩略图取第一个造型，声音条目无缩略图', () => {
    const library = {
        sprites: [
            {
                name: 'Abby',
                costumes: [COSTUME, {...COSTUME, md5ext: 'second.svg'}],
                sounds: []
            }
        ],
        backdrops: [],
        costumes: [COSTUME],
        sounds: [SOUND]
    };
    const sprites = buildLibraryItems(library, 'sprite');
    assert.equal(sprites[0]!.thumbnail, 'http://localhost:5173/library/assets/abc.svg');
    const sounds = buildLibraryItems(library, 'sound');
    assert.equal(sounds[0]!.thumbnail, undefined);
    assert.equal(sounds[0]!.sound!.md5ext, 'bass.wav');
});

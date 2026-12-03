// 字段菜单与分类名的纯逻辑单测：静态项 + 动态项拼接、分类 id → 显示名、
// STOP_OPTION 槽位过滤。不依赖 wasm/DOM。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    categoryNameMap,
    filterStopOptions,
    mergeFieldMenuItems,
    type FieldMenuOption
} from '../apps/ui/src/editor/field-menu.ts';

const STATIC: readonly FieldMenuOption[] = [
    {value: 'all', label: '全部脚本'},
    {value: 'this script', label: '这个脚本'},
    {value: 'other scripts in sprite', label: '该角色的其他脚本'}
];

test('mergeFieldMenuItems：静态项在前、动态项在后，且不改入参', () => {
    const dynamic: readonly FieldMenuOption[] = [
        {value: '角色A', label: '角色A'},
        {value: '_mouse_', label: '鼠标指针'}
    ];
    const merged = mergeFieldMenuItems(STATIC, dynamic);
    assert.deepEqual(
        merged.map(option => option.value),
        ['all', 'this script', 'other scripts in sprite', '角色A', '_mouse_']
    );
    assert.equal(STATIC.length, 3, '静态项入参不应被修改');
    assert.equal(dynamic.length, 2, '动态项入参不应被修改');
    // 空动态项只返回静态项副本
    const staticOnly = mergeFieldMenuItems(STATIC, []);
    assert.deepEqual(staticOnly, [...STATIC]);
    assert.notEqual(staticOnly, STATIC);
});

test('filterStopOptions：未接下一段保留全部；接了只保留 other scripts', () => {
    assert.deepEqual(filterStopOptions(STATIC, false), STATIC);
    assert.deepEqual(
        filterStopOptions(STATIC, true).map(option => option.value),
        ['other scripts in sprite']
    );
});

test('categoryNameMap：id → 当前语言显示名', () => {
    const map = categoryNameMap([
        {id: 'motion', name: 'Motion'},
        {id: 'my-blocks', name: 'My Blocks'}
    ]);
    assert.equal(map.get('motion'), 'Motion');
    assert.equal(map.get('my-blocks'), 'My Blocks');
    assert.equal(map.get('unknown'), undefined);
});

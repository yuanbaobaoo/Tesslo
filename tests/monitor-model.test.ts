// 监视器纯逻辑单测：列表快照合并、列表监视器记录读写、滑块范围解析。
//
// monitor-model.ts 是纯模块（不碰 DOM/播放器），node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    LIST_MONITOR_OPCODE,
    LIST_MONITOR_PARAM,
    listCacheKey,
    mergeListSnapshots,
    findListSnapshot,
    isListMonitored,
    isListMonitorRecord,
    selectVisibleListMonitors,
    toggleListMonitor,
    updateListMonitorGeometry,
    parseSliderRange,
    formatSliderInput,
    initialSliderRangeInputs
} from '../apps/ui/src/editor/monitors/monitor-model.ts';
import type {ListSnapshot} from '../apps/ui/src/engine/wasm/frame.ts';

/**
 * 造一条列表快照。
 *
 * @param targetId - 目标 ID。
 * @param listId - 列表 ID。
 * @param items - 条目。
 * @param truncated - 是否截断。
 * @returns 快照。
 */
function snapshot(
    targetId: string,
    listId: string,
    items: string[],
    truncated = false
): ListSnapshot {
    return {targetId, listId, name: `列表-${listId}`, items, truncated};
}

test('合并列表快照：全量帧整体重建（含空表）', () => {
    const cache = mergeListSnapshots(
        new Map<string, ListSnapshot>(),
        [snapshot('stage', 'a', ['1', '2']), snapshot('stage', 'b', [])],
        true
    );
    assert.equal(cache.size, 2);
    assert.deepEqual(cache.get(listCacheKey('stage', 'a'))?.items, ['1', '2']);
    // 空表保留
    assert.deepEqual(cache.get(listCacheKey('stage', 'b'))?.items, []);
});

test('合并列表快照：增量帧只覆盖帧内列表，其余保留', () => {
    const full = mergeListSnapshots(
        new Map<string, ListSnapshot>(),
        [snapshot('stage', 'a', ['1']), snapshot('stage', 'b', ['x'])],
        true
    );
    const merged = mergeListSnapshots(full, [snapshot('stage', 'a', ['1', '2'])], false);
    assert.equal(merged.size, 2);
    assert.deepEqual(merged.get(listCacheKey('stage', 'a'))?.items, ['1', '2']);
    // b 未在本帧出现，保持上次内容
    assert.deepEqual(merged.get(listCacheKey('stage', 'b'))?.items, ['x']);
});

test('合并列表快照：增量帧空数组不动缓存，truncated 透传', () => {
    const full = mergeListSnapshots(
        new Map<string, ListSnapshot>(),
        [snapshot('stage', 'a', ['1'])],
        true
    );
    const merged = mergeListSnapshots(full, [], false);
    assert.equal(merged.size, 1);
    const truncated = mergeListSnapshots(full, [snapshot('stage', 'a', ['1'], true)], false);
    assert.equal(truncated.get(listCacheKey('stage', 'a'))?.truncated, true);
});

test('合并列表快照：不修改传入缓存', () => {
    const original = new Map<string, ListSnapshot>([
        [listCacheKey('stage', 'a'), snapshot('stage', 'a', ['1'])]
    ]);
    mergeListSnapshots(original, [snapshot('stage', 'a', ['改'])], false);
    assert.deepEqual(original.get(listCacheKey('stage', 'a'))?.items, ['1']);
});

test('缓存键：targetId/listId 组合互不串键', () => {
    const cache = mergeListSnapshots(
        new Map<string, ListSnapshot>(),
        [snapshot('t1', 'same', ['a']), snapshot('t2', 'same', ['b'])],
        true
    );
    assert.deepEqual(cache.get(listCacheKey('t1', 'same'))?.items, ['a']);
    assert.deepEqual(cache.get(listCacheKey('t2', 'same'))?.items, ['b']);
});

test('查找快照：给了 targetId 优先精确匹配，缺省按 listId 兜底', () => {
    const cache = mergeListSnapshots(
        new Map<string, ListSnapshot>(),
        [snapshot('t1', 'same', ['a']), snapshot('t2', 'other', ['b'])],
        true
    );
    assert.deepEqual(findListSnapshot(cache, 'same', 't1')?.items, ['a']);
    assert.deepEqual(findListSnapshot(cache, 'other')?.items, ['b']);
    assert.equal(findListSnapshot(cache, 'missing'), undefined);
});

test('勾选列表监视器：新增记录字段齐全（opcode/params.LIST/mode/作用域）', () => {
    const result = toggleListMonitor([], {
        listId: 'list-1',
        listName: '成绩',
        spriteName: '角色1',
        checked: true,
        x: 5,
        y: 35
    });
    assert.equal(result.length, 1);
    const record = result[0];
    assert.equal(record?.id, 'list-1');
    assert.equal(record?.opcode, LIST_MONITOR_OPCODE);
    assert.equal(record?.params?.[LIST_MONITOR_PARAM], '成绩');
    assert.equal(record?.mode, 'list');
    assert.equal(record?.visible, true);
    assert.equal(record?.x, 5);
    assert.equal(record?.y, 35);
    assert.equal(record?.variable, '成绩');
    assert.equal(record?.spriteName, '角色1');
});

test('勾选列表监视器：取消只改 visible，不删记录；重勾保留几何', () => {
    const created = toggleListMonitor([], {
        listId: 'list-1',
        listName: '成绩',
        spriteName: null,
        checked: true,
        x: 5,
        y: 35
    });
    const hidden = toggleListMonitor(created, {
        listId: 'list-1',
        listName: '成绩',
        spriteName: null,
        checked: false,
        x: 0,
        y: 0
    });
    assert.equal(hidden.length, 1);
    assert.equal(hidden[0]?.visible, false);
    const geometry = updateListMonitorGeometry(hidden, 'list-1', {x: 40, width: 200, height: 300});
    const reshown = toggleListMonitor(geometry, {
        listId: 'list-1',
        listName: '成绩',
        spriteName: null,
        checked: true,
        x: 0,
        y: 0
    });
    assert.equal(reshown[0]?.visible, true);
    assert.equal(reshown[0]?.x, 40);
    assert.equal(reshown[0]?.width, 200);
});

test('勾选列表监视器：改名后 params.LIST 与 variable 同步更新', () => {
    const created = toggleListMonitor([], {
        listId: 'list-1',
        listName: '旧名',
        spriteName: null,
        checked: true,
        x: 5,
        y: 5
    });
    const renamed = toggleListMonitor(created, {
        listId: 'list-1',
        listName: '新名',
        spriteName: null,
        checked: true,
        x: 5,
        y: 5
    });
    assert.equal(renamed[0]?.params?.[LIST_MONITOR_PARAM], '新名');
    assert.equal(renamed[0]?.variable, '新名');
});

test('几何更新：只覆盖给定字段且不改入参数组', () => {
    const created = toggleListMonitor([], {
        listId: 'list-1',
        listName: '成绩',
        spriteName: null,
        checked: true,
        x: 5,
        y: 35
    });
    const moved = updateListMonitorGeometry(created, 'list-1', {x: 100});
    assert.equal(moved[0]?.x, 100);
    assert.equal(moved[0]?.y, 35);
    assert.equal(created[0]?.x, 5);
    // 记录缺失时原样返回
    assert.equal(updateListMonitorGeometry(created, 'nope', {x: 1}), created);
});

test('列表监视器判定与筛选：按 opcode+mode，隐藏的不进显示列表', () => {
    const listRecord = {
        id: 'l1',
        opcode: LIST_MONITOR_OPCODE,
        params: {[LIST_MONITOR_PARAM]: 'A'},
        mode: 'list',
        visible: true
    };
    const hiddenList = {...listRecord, id: 'l2', visible: false};
    const variableRecord = {id: 'v1', mode: 'default', visible: true};
    const monitors = [listRecord, hiddenList, variableRecord];
    assert.equal(isListMonitorRecord(listRecord), true);
    assert.equal(isListMonitorRecord(variableRecord), false);
    const visible = selectVisibleListMonitors(monitors);
    assert.deepEqual(
        visible.map(record => record.id),
        ['l1']
    );
    assert.equal(isListMonitored(monitors, 'l2'), false);
    assert.equal(isListMonitored(monitors, 'l1'), true);
    assert.equal(isListMonitored(undefined, 'l1'), false);
});

test('滑块范围解析：合法输入按大小归位并判断整数档', () => {
    assert.deepEqual(parseSliderRange('0', '100'), {min: 0, max: 100, discrete: true});
    // min > max 自动互换（master handleSliderPromptOk 的 Math.min/max）
    assert.deepEqual(parseSliderRange('50', '-10'), {min: -10, max: 50, discrete: true});
    assert.deepEqual(parseSliderRange('0.5', '2'), {min: 0.5, max: 2, discrete: false});
    assert.deepEqual(parseSliderRange('1.0', '0.25'), {min: 0.25, max: 1, discrete: false});
});

test('滑块范围解析：NaN/空串/无穷回退为 null（官方此时直接取消）', () => {
    assert.equal(parseSliderRange('', '100'), null);
    assert.equal(parseSliderRange('abc', '100'), null);
    assert.equal(parseSliderRange('0', ''), null);
    assert.equal(parseSliderRange('1e999', '2'), null);
});

test('滑块范围输入文本：整数档 toFixed(0)，小数档 toFixed(2)', () => {
    assert.equal(formatSliderInput(0, true), '0');
    assert.equal(formatSliderInput(100, true), '100');
    assert.equal(formatSliderInput(0, false), '0.00');
    assert.equal(formatSliderInput(12.345, false), '12.35');
});

test('对话框初始输入：缺省按 0..100 整数档（MonitorRecord 默认）', () => {
    assert.deepEqual(initialSliderRangeInputs({}), {minText: '0', maxText: '100'});
    assert.deepEqual(initialSliderRangeInputs({sliderMin: 0, sliderMax: 100, isDiscrete: true}), {
        minText: '0',
        maxText: '100'
    });
    assert.deepEqual(initialSliderRangeInputs({sliderMin: 0.5, sliderMax: 2, isDiscrete: false}), {
        minText: '0.50',
        maxText: '2.00'
    });
});

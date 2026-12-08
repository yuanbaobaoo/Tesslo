// 积木文案语言（BLOCK-L10N）：同一工程分别以 zh-cn / en 布局，骨架一致、
// 仅文案不同；监视器名 / 分类名 / 音乐菜单按 locale 出文案。
//
// wasm 产物不入库：缺失时整文件 skip（`node scripts/sync-core-wasm.mts` 重建）。
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

import {
    CoreSession,
    DEFAULT_LOCALE,
    type BlockElement,
    type CategoryName,
    type FieldMenuOption,
    type MusicMenuOption
} from '../apps/ui/src/engine/index.ts';

const repoRoot: string = dirname(dirname(fileURLToPath(import.meta.url)));
const wasmPath: string = join(
    repoRoot,
    'core',
    'target',
    'wasm32-unknown-unknown',
    'release',
    'tesslo_core.wasm'
);

// 代表积木：帽子 + 移动 + 旋转方式 + 侦测属性 + 列表删除（含官方 ICU 槽序差异）。
const BLOCKS = {
    hat: {
        opcode: 'event_whenflagclicked',
        next: 'move',
        parent: null,
        inputs: {},
        fields: {},
        topLevel: true,
        x: 0,
        y: 0
    },
    move: {
        opcode: 'motion_movesteps',
        next: null,
        parent: 'hat',
        inputs: {STEPS: [1, [4, '10']]},
        fields: {}
    },
    style: {
        opcode: 'motion_setrotationstyle',
        next: null,
        parent: null,
        inputs: {},
        fields: {STYLE: ['left-right', null]},
        topLevel: true,
        x: 0,
        y: 120
    },
    of: {
        opcode: 'sensing_of',
        next: null,
        parent: null,
        inputs: {},
        fields: {PROPERTY: ['x position', null], OBJECT: ['_stage_', null]},
        topLevel: true,
        x: 0,
        y: 180
    },
    del: {
        opcode: 'data_deleteoflist',
        next: null,
        parent: null,
        inputs: {INDEX: [1, [4, '1']]},
        fields: {LIST: ['清单', 'list-1']},
        topLevel: true,
        x: 0,
        y: 240
    }
} as const;

/**
 * 拼接一个积木的可见文本（文本与槽位按绘制顺序）。
 *
 * @param elements - 显示列表。
 * @param blockId - 积木 ID。
 * @returns 拼接文本。
 */
function joinedText(elements: readonly BlockElement[], blockId: string): string {
    // 用 `|` 分隔分片而不是直接相连：上游 `core/block.ts` 的 `stringToFieldJson()`
    // 会把每个消息分片 `trim()`，分片首尾空格不参与绘制，间隙由行内元素间距
    // （`MEDIUM_PADDING` = 8）承担。直接相连会把「分片被裁掉」与「分片被合并」
    // 混成同一种失败，分隔符让断言落在分词序列上。
    return elements
        .filter(
            element =>
                element.blockId === blockId && (element.kind === 'text' || element.kind === 'slot')
        )
        .map(element => element.text)
        .join('|');
}

test('同一工程 zh-cn / en 布局骨架一致，仅文案不同', async t => {
    if (!existsSync(wasmPath)) {
        return t.skip(`缺少 wasm 产物（node scripts/sync-core-wasm.mts 重建）：${wasmPath}`);
    }
    const session = await CoreSession.create(readFileSync(wasmPath));
    const blocksJson = JSON.stringify(BLOCKS);
    const zh = session.layoutBlocks(blocksJson);
    const en = session.layoutBlocks(blocksJson, 'en');
    // 骨架（块/槽/连接点）逐条一致：数量、类别、几何与归属。文本元素数
    // 可以不同（一侧分片为空时不产出文本元素），块宽也随文案长度变化。
    const skeletonOf = (elements: readonly BlockElement[]): BlockElement[] =>
        elements.filter(element => element.kind !== 'text');
    const zhSkeleton = skeletonOf(zh);
    const enSkeleton = skeletonOf(en);
    assert.equal(enSkeleton.length, zhSkeleton.length, '骨架元素数量应一致');
    // 槽位按（积木, 输入名）对齐：官方 ICU 槽序随语言不同（如 sensing_of 的
    // OBJECT / PROPERTY 顺序），同一个槽在显示列表里的下标会跟着换，但槽的
    // 类别与几何必须一致。
    const slotKey = (element: BlockElement): string => `${element.blockId}:${element.input}`;
    const slotsOf = (elements: readonly BlockElement[]): Map<string, BlockElement> =>
        new Map(
            elements
                .filter(element => element.kind === 'slot')
                .map(element => [slotKey(element), element])
        );
    const zhSlots = slotsOf(zhSkeleton);
    const enSlots = slotsOf(enSkeleton);
    assert.equal(enSlots.size, zhSlots.size, '槽位数量应一致');
    // 行结构按上游 `getInputsInline()` 启发式（blockly 12.5.1）：相邻两个哑
    // 输入 ⇒ 不内联；值输入后紧跟哑输入 ⇒ 内联；结尾是哑输入 ⇒ 内联。上游
    // master 的扩展块一律 `setInputsInline(true)` ⇒ 行数只由消息里的输入顺序
    // 决定。`sensing_of` 的 zh 消息 "%2 的 %1" 命中「值输入后跟哑输入」⇒ 内联；
    // en 消息 "%1 of %2" 以输入结尾 ⇒ 上游不补哑输入、只有一个输入 ⇒ 也是
    // 一行。行数按该块槽位出现的不同 y 计数。
    const rowCountOf = (elements: readonly BlockElement[], blockId: string): number =>
        new Set(
            elements
                .filter(element => element.kind === 'slot' && element.blockId === blockId)
                .map(element => element.y)
        ).size;
    for (const [key, a] of zhSlots) {
        const b = enSlots.get(key);
        assert.ok(b !== undefined, `槽位 ${key} 在 en 侧缺失`);
        const blockId = key.slice(0, key.lastIndexOf(':'));
        // 槽位 x 在同一行内随前缀文案宽度平移，只锁类别与 y/高。
        assert.equal(b.inputKind, a.inputKind, `槽位 ${key} 的类型应一致`);
        assert.equal(b.h, a.h, `槽位 ${key} 的高应一致`);
        if (rowCountOf(zh, blockId) === rowCountOf(en, blockId)) {
            assert.equal(b.y, a.y, `槽位 ${key} 的 y 应一致`);
        }
        // 相同文本的槽（字面量不翻译）宽度一致；字段槽的文案随语言变化。
        if (a.text === b.text) {
            assert.equal(b.w, a.w, `槽位 ${key} 相同文本的槽宽应一致`);
        }
    }
    // 非槽位的骨架元素（块 / 连接点）逐条一致：类别、几何与归属。
    const nonSlotOf = (elements: readonly BlockElement[]): BlockElement[] =>
        elements.filter(element => element.kind !== 'text' && element.kind !== 'slot');
    const zhNonSlot = nonSlotOf(zhSkeleton);
    const enNonSlot = nonSlotOf(enSkeleton);
    assert.equal(enNonSlot.length, zhNonSlot.length, '非槽位骨架元素数量应一致');
    for (let index = 0; index < zhNonSlot.length; index += 1) {
        const a = zhNonSlot[index]!;
        const b = enNonSlot[index]!;
        assert.equal(b.kind, a.kind, `第 ${index} 条骨架元素类别应一致`);
        // 行结构相同的块，其高与连接点 y 也应一致（见上）。
        if (rowCountOf(zh, a.blockId) === rowCountOf(en, b.blockId)) {
            assert.equal(b.y, a.y, `第 ${index} 条骨架元素 y 应一致`);
            assert.equal(b.h, a.h, `第 ${index} 条骨架元素高应一致`);
        }
        if (a.kind === 'block') {
            // 块本体 x 固定（顶层块坐标 / 缩进），宽随文案长度变化。
            assert.equal(b.x, a.x, `第 ${index} 条积木 x 应一致`);
            assert.equal(b.icon, a.icon, '图标名应一致');
        }
    }
    // 每个积木的槽名集合一致（输入/字段数一致；槽序可随官方 ICU 显示序
    // 不同，如 sensing_of / data_deleteoflist）。
    const slotNames = (elements: readonly BlockElement[], blockId: string): string[] =>
        elements
            .filter(element => element.kind === 'slot' && element.blockId === blockId)
            .map(element => element.input)
            .sort();
    for (const blockId of Object.keys(BLOCKS)) {
        assert.deepEqual(
            slotNames(en, blockId),
            slotNames(zh, blockId),
            `${blockId} 的槽名集合应一致`
        );
    }
    // 文案：zh 保持原文，en 是官方英文；槽位里的字面量不翻译。
    // 分片已按上游 `stringToFieldJson()` 裁掉首尾空格，分片内部的空格保留。
    assert.equal(joinedText(zh, 'move'), '移动|10|步');
    assert.equal(joinedText(en, 'move'), 'move|10|steps');
    assert.equal(joinedText(zh, 'style'), '将旋转方式设为|左右翻转');
    assert.equal(joinedText(en, 'style'), 'set rotation style|left-right');
    assert.equal(joinedText(zh, 'of'), '舞台|的|x 坐标');
    // sensing_of 英文是 PROPERTY 在前（官方 ICU 序）。
    assert.equal(joinedText(en, 'of'), 'x position|of|Stage');
    // 行结构按上游 `getInputsInline()` 启发式：zh 与 en 的 sensing_of 都是一行
    //（zh 是 OBJECT / 的 / PROPERTY，en 是 PROPERTY / of / OBJECT）。
    assert.equal(rowCountOf(zh, 'of'), 1, 'zh 的 sensing_of 应是一行');
    assert.equal(rowCountOf(en, 'of'), 1, 'en 的 sensing_of 应是一行');
    assert.equal(joinedText(zh, 'del'), '删除|清单|的第|1|项');
    // data_deleteoflist 英文是 INDEX 在前。
    assert.equal(joinedText(en, 'del'), 'delete|1|of|清单');
    // 缺省 locale = zh-cn，向后兼容既有调用点。
    const defaulted = session.layoutBlocks(blocksJson);
    assert.deepEqual(
        defaulted.map(element => element.text),
        zh.map(element => element.text)
    );
    assert.equal(DEFAULT_LOCALE, 'zh-cn');
});

test('监视器名与分类名按 locale 出文案', async t => {
    if (!existsSync(wasmPath)) {
        return t.skip(`缺少 wasm 产物（node scripts/sync-core-wasm.mts 重建）：${wasmPath}`);
    }
    const session = await CoreSession.create(readFileSync(wasmPath));
    assert.equal(session.monitorLabel('motion_xposition'), 'x 坐标');
    assert.equal(session.monitorLabel('motion_xposition', undefined, 'en'), 'x position');
    assert.equal(
        session.monitorLabel('looks_costumenumbername', {NUMBER_NAME: 'number'}, 'en'),
        'costume number'
    );
    assert.equal(session.monitorLabel('music_getTempo', {}, 'en'), 'tempo');
    // 变量监视器的名字是用户数据。
    assert.equal(session.monitorLabel('data_variable', {VARIABLE: '分数'}, 'en'), '分数');
    const categories = session.categories('en') as readonly CategoryName[];
    assert.equal(categories.length, 12);
    assert.deepEqual(categories[0], {id: 'motion', name: 'Motion'});
    assert.deepEqual(categories.at(-1), {id: 'music', name: 'Music'});
    const zhCategories = session.categories();
    assert.deepEqual(zhCategories[0], {id: 'motion', name: '运动'});
});

test('音乐下拉菜单按 locale 出文案', async t => {
    if (!existsSync(wasmPath)) {
        return t.skip(`缺少 wasm 产物（node scripts/sync-core-wasm.mts 重建）：${wasmPath}`);
    }
    const session = await CoreSession.create(readFileSync(wasmPath));
    const zh: readonly MusicMenuOption[] = await session.musicMenu(0);
    assert.equal(zh[0]?.label, '(1) 小军鼓');
    const en: readonly MusicMenuOption[] = await session.musicMenu(0, 'en');
    assert.equal(en.length, zh.length);
    assert.equal(en[0]?.label, '(1) Snare Drum');
    assert.equal(en.at(-1)?.label, '(18) Cuica');
    assert.equal((await session.musicMenu(1, 'en'))[0]?.label, '(1) Piano');
});

test('FIELD 菜单静态选项按 locale 出文案', async t => {
    if (!existsSync(wasmPath)) {
        return t.skip(`缺少 wasm 产物（node scripts/sync-core-wasm.mts 重建）：${wasmPath}`);
    }
    const session = await CoreSession.create(readFileSync(wasmPath));
    // KEY_OPTION 全量：6 特殊键 + a–z + 0–9 = 42，首尾与中段。
    const zh: readonly FieldMenuOption[] = session.fieldOptions('KEY_OPTION');
    assert.equal(zh.length, 42);
    assert.deepEqual(zh[0], {value: 'space', label: '空格'});
    assert.deepEqual(zh[5], {value: 'any', label: '任意'});
    assert.deepEqual(zh[6], {value: 'a', label: 'a'});
    assert.deepEqual(zh[41], {value: '9', label: '9'});
    const en = session.fieldOptions('KEY_OPTION', 'en');
    assert.equal(en.length, 42);
    assert.deepEqual(en[0], {value: 'space', label: 'space'});
    assert.deepEqual(en[5], {value: 'any', label: 'any'});
    // zh/en 项数与 value 序列一致，只有 label 不同。
    const enGreater = session.fieldOptions('WHENGREATERTHANMENU', 'en');
    assert.deepEqual(
        enGreater.map(option => option.value),
        ['LOUDNESS', 'TIMER'],
        '官方序：响度在前'
    );
    assert.equal(enGreater[0].label, 'loudness');
    // 任务清单用名 TOUCH_OBJECT_TOUCHING 与官方字段同表。
    assert.deepEqual(
        session.fieldOptions('TOUCH_OBJECT_TOUCHING'),
        session.fieldOptions('TOUCHINGOBJECTMENU')
    );
    // 未知字段返回空数组；缺省 locale = zh-cn。
    assert.deepEqual(session.fieldOptions('WHATEVER'), []);
    assert.equal(session.fieldOptions('EFFECT')[8].label, '左右平衡');
});

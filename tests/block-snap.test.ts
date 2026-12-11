// 吸附候选纯函数单测：候选覆盖（任意块底部 / 任意 C 形嘴 / 顶层脚本头顶部）、
// 排除集合、参照点（被拖段的连接点）、候选切换粘滞、槽位吸附。
//
// block-snap.ts 是纯模块（不碰 DOM），node:test 直接跑。

import test from 'node:test';
import assert from 'node:assert/strict';

import type {BlockElement, BlockCavity} from '../apps/ui/src/engine/wasm/blocks.ts';

import {
    HAT_ROLES,
    collectSnapCandidates,
    isEmbeddableSlot,
    nearestEmbeddableSlot,
    nearestSnapCandidate
} from '../apps/ui/src/editor/block-snap.ts';

/**
 * 造一个显示元素（只填关心的字段）。
 *
 * @param overrides - 覆盖字段。
 * @returns 显示元素。
 */
function element(overrides: Partial<BlockElement>): BlockElement {
    return {
        kind: 'block',
        x: 0,
        y: 0,
        w: 100,
        h: 48,
        fill: 0,
        textColor: 0,
        fontSize: 16,
        text: '',
        scriptId: '',
        blockId: '',
        input: '',
        inputKind: '',
        inputType: 0,
        inputBlockId: '',
        icon: '',
        shape: 'stack',
        cavities: [],
        ...overrides
    };
}

/**
 * 造一个内腔。
 *
 * @param x - 左缘 X。
 * @param y - 顶缘 Y。
 * @param w - 宽。
 * @param h - 高。
 * @returns 内腔。
 */
function cavity(x: number, y: number, w: number, h: number): BlockCavity {
    return {x, y, w, h, bottomNotch: false};
}

test('候选：堆叠中段的底部也是候选点（位置 = 块左缘 + 块底边）', () => {
    // a 是脚本头，b 是中段（有下家）：b 的底部同样要给出候选点。
    const elements = [
        element({blockId: 'a', scriptId: 'a', x: 40, y: 40, h: 48}),
        element({blockId: 'b', scriptId: 'a', x: 40, y: 88, h: 48})
    ];
    const candidates = collectSnapCandidates(elements, new Set<string>());
    const bottom = candidates.filter(candidate => candidate.role === 'next');
    assert.deepEqual(
        bottom.map(candidate => [candidate.blockId, candidate.x, candidate.y]),
        [
            ['a', 40, 88],
            ['b', 40, 136]
        ]
    );
});

test('候选：没有 next 连接能力的形状不给底部候选', () => {
    const elements = [
        element({blockId: 'end', shape: 'stack-end'}),
        element({blockId: 'forever', shape: 'c-end'}),
        element({blockId: 'rep', shape: 'reporter'}),
        element({blockId: 'ok', shape: 'stack'})
    ];
    const candidates = collectSnapCandidates(elements, new Set<string>());
    const ids = candidates
        .filter(candidate => candidate.role === 'next')
        .map(candidate => candidate.blockId);
    assert.deepEqual(ids, ['ok']);
});

test('候选：C 形块的嘴在内腔左上角，两个嘴分别对应 SUBSTACK / SUBSTACK2', () => {
    const elements = [
        element({
            blockId: 'branch',
            shape: 'c',
            cavities: [cavity(56, 88, 120, 48), cavity(56, 168, 120, 48)]
        })
    ];
    const candidates = collectSnapCandidates(elements, new Set<string>());
    const mouths = candidates.filter(candidate => candidate.role === 'substack');
    assert.deepEqual(
        mouths.map(candidate => [candidate.input, candidate.x, candidate.y]),
        [
            ['SUBSTACK', 56, 88],
            ['SUBSTACK2', 56, 168]
        ]
    );
});

test('候选：顶层脚本头块有顶部候选，帽子块没有', () => {
    const elements = [
        element({blockId: 'head', scriptId: 'head', x: 40, y: 40}),
        element({blockId: 'hat', scriptId: 'hat', x: 200, y: 40, shape: 'hat'}),
        element({blockId: 'mid', scriptId: 'head', x: 40, y: 88})
    ];
    const candidates = collectSnapCandidates(elements, new Set<string>());
    const tops = candidates.filter(candidate => candidate.role === 'before');
    assert.deepEqual(
        tops.map(candidate => [candidate.blockId, candidate.x, candidate.y]),
        [['head', 40, 40]]
    );
});

test('候选：帽子头块只看 before 候选（帽子只能接到别人脚本头上）', () => {
    const elements = [
        element({blockId: 'hat', scriptId: 'hat', x: 40, y: 40, shape: 'hat'}),
        element({blockId: 'plain', scriptId: 'plain', x: 200, y: 40})
    ];
    const hatCandidates = collectSnapCandidates(elements, new Set<string>(), HAT_ROLES);
    assert.deepEqual(
        hatCandidates.map(candidate => [candidate.blockId, candidate.role]),
        [['plain', 'before']]
    );
    const all = collectSnapCandidates(elements, new Set<string>());
    assert.deepEqual(
        all.map(candidate => [candidate.blockId, candidate.role]),
        [
            ['hat', 'next'],
            ['plain', 'next'],
            ['plain', 'before']
        ]
    );
});

test('候选：排除集合里的积木不产生候选（不吸自己）', () => {
    const elements = [
        element({blockId: 'a', scriptId: 'a', x: 40, y: 40}),
        element({blockId: 'b', scriptId: 'a', x: 40, y: 88})
    ];
    const candidates = collectSnapCandidates(elements, new Set(['a', 'b']));
    assert.deepEqual(candidates, []);
});

test('命中：半径内取最近的一个，半径外不命中', () => {
    const elements = [
        element({blockId: 'a', scriptId: 'a', x: 40, y: 40, h: 48}),
        element({blockId: 'b', scriptId: 'b', x: 200, y: 40, h: 48})
    ];
    const candidates = collectSnapCandidates(elements, new Set<string>());
    // 靠近 a 的底部（40, 88）
    const near = nearestSnapCandidate(candidates, {x: 45, y: 90}, {x: 45, y: 138}, 48);
    assert.equal(near?.blockId, 'a');
    assert.equal(near?.role, 'next');
    // 靠近 b 的底部（200, 88）
    const far = nearestSnapCandidate(candidates, {x: 205, y: 90}, {x: 205, y: 138}, 48);
    assert.equal(far?.blockId, 'b');
    // 两个都远：半径外不命中
    assert.equal(nearestSnapCandidate(candidates, {x: 120, y: 300}, {x: 120, y: 348}, 48), null);
    // 正好在半径边界上算命中
    const edge = nearestSnapCandidate(candidates, {x: 40, y: 136}, {x: 40, y: 184}, 48);
    assert.equal(edge?.blockId, 'a');
});

test('命中：参照点是被拖段的连接点（头块左上角 / 尾块左下角），不是指针位置', () => {
    const elements = [
        // 目标：顶层脚本头 —— 顶部候选 (200, 40)，底部候选 (200, 88)。
        element({blockId: 'target', scriptId: 'target', x: 200, y: 40, h: 48}),
        // 被拖段：头块 (40, 40)、尾块 (40, 88)。
        element({blockId: 'head', scriptId: 'head', x: 40, y: 40, h: 48}),
        element({blockId: 'tail', scriptId: 'head', x: 40, y: 88, h: 48})
    ];
    const candidates = collectSnapCandidates(elements, new Set(['head', 'tail']));
    // 参照点离目标太远：按参照点算就是吸不上（指针在哪不影响）。
    assert.equal(nearestSnapCandidate(candidates, {x: 40, y: 40}, {x: 40, y: 136}, 48), null);
    // 头块 previous 连接点挪到目标底部 ⇒ 命中目标的底部候选。
    const bottom = nearestSnapCandidate(candidates, {x: 200, y: 88}, {x: 200, y: 136}, 48);
    assert.equal(bottom?.blockId, 'target');
    assert.equal(bottom?.role, 'next');
    // 尾块 next 连接点挪到目标顶部 ⇒ 命中顶部候选。
    const top = nearestSnapCandidate(candidates, {x: 200, y: 40}, {x: 200, y: 40}, 48);
    assert.equal(top?.role, 'before');
});

test('命中：当前候选带粘滞，等距时保持当前', () => {
    // 两个底部候选：(10, 48) 与 (70, 48)，参照点 (40, 48) 时等距（各 30）。
    const elements = [
        element({blockId: 'a', scriptId: 'a', x: 10, y: 0, h: 48}),
        element({blockId: 'b', scriptId: 'b', x: 70, y: 0, h: 48})
    ];
    const candidates = collectSnapCandidates(elements, new Set<string>());
    const current = {blockId: 'a', role: 'next' as const, input: ''};
    const keep = nearestSnapCandidate(candidates, {x: 40, y: 48}, {x: 40, y: 96}, 48, current, 20);
    assert.equal(keep?.blockId, 'a');
});

test('命中：新的候选近 10 单位不切换，近 25 单位才切换', () => {
    const elements = [
        element({blockId: 'a', scriptId: 'a', x: 10, y: 0, h: 48}),
        element({blockId: 'b', scriptId: 'b', x: 70, y: 0, h: 48})
    ];
    const candidates = collectSnapCandidates(elements, new Set<string>());
    const current = {blockId: 'a', role: 'next' as const, input: ''};
    // 参照点 (45, 48)：a 远 35、b 近 25 —— b 只比 a 近 10 单位 ⇒ 不切换。
    const near = nearestSnapCandidate(candidates, {x: 45, y: 48}, {x: 45, y: 96}, 48, current, 20);
    assert.equal(near?.blockId, 'a');
    // 参照点 (52.5, 48)：a 远 42.5、b 近 17.5 —— b 比 a 近 25 单位 ⇒ 切换。
    const far = nearestSnapCandidate(
        candidates,
        {x: 52.5, y: 48},
        {x: 52.5, y: 96},
        48,
        current,
        20
    );
    assert.equal(far?.blockId, 'b');
});

test('槽位：只认数值/文本字面量槽，颜色槽不收', () => {
    const elements = [
        element({
            kind: 'slot',
            blockId: 'owner',
            input: 'NUM',
            inputKind: 'literal',
            inputType: 4,
            x: 60,
            y: 60,
            w: 48,
            h: 32
        }),
        element({
            kind: 'slot',
            blockId: 'owner',
            input: 'COLOUR',
            inputKind: 'colour',
            inputType: 9,
            x: 200,
            y: 60,
            w: 40,
            h: 32
        }),
        element({
            kind: 'slot',
            blockId: 'owner',
            input: 'MENU',
            inputKind: 'menu',
            inputType: 10,
            x: 300,
            y: 60,
            w: 60,
            h: 32
        })
    ];
    assert.equal(isEmbeddableSlot(elements[0]!), true);
    assert.equal(isEmbeddableSlot(elements[1]!), false);
    assert.equal(isEmbeddableSlot(elements[2]!), false);
    const hit = nearestEmbeddableSlot(elements, new Set<string>(), 64, 64, 68);
    assert.equal(hit?.input, 'NUM');
    assert.equal(hit?.inputType, 4);
    // 半径外：没有可嵌入槽位
    assert.equal(nearestEmbeddableSlot(elements, new Set<string>(), 64, 400, 68), null);
    // 颜色槽附近不吸附（附近没有别的可嵌入槽位）
    assert.equal(nearestEmbeddableSlot(elements, new Set<string>(), 204, 64, 20), null);
});

test('槽位：被拖报告器自己的槽位不参与（否则会嵌进自己的输入）', () => {
    const elements = [
        element({
            kind: 'slot',
            blockId: 'rep',
            input: 'NUM',
            inputKind: 'literal',
            inputType: 4,
            x: 60,
            y: 60,
            w: 48,
            h: 32
        }),
        element({
            kind: 'slot',
            blockId: 'other',
            input: 'NUM',
            inputKind: 'literal',
            inputType: 4,
            x: 200,
            y: 60,
            w: 48,
            h: 32
        })
    ];
    // 自己的槽位在半径内也不命中（否则松手会把它嵌进自己的输入）。
    assert.equal(nearestEmbeddableSlot(elements, new Set(['rep']), 64, 64, 68), null);
    const hit = nearestEmbeddableSlot(elements, new Set(['rep']), 204, 64, 68);
    assert.equal(hit?.blockId, 'other');
});

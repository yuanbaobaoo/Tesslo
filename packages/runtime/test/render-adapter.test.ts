// 渲染适配：帧差分 → drawable 调用。
import test from 'node:test';
import assert from 'node:assert/strict';

import {RenderAdapter, type RendererLike, type SkinResolver} from '../src/index.ts';
import type {Frame, FrameTarget} from '../src/wasm/frame.ts';

const target = (overrides: Partial<FrameTarget> & {id: string}): FrameTarget => ({
    name: 'Sprite1',
    x: 0,
    y: 0,
    direction: 90,
    size: 100,
    visible: true,
    isClone: false,
    isStage: false,
    costume: 0,
    say: '',
    costumeMd5: 'a.svg',
    variables: {},
    effects: {},
    layer: 1,
    rotationStyle: 'all around',
    pen: null,
    ...overrides
});

const frameOf = (...targets: FrameTarget[]): Frame => ({version: 8, threadCount: 0, targets, commands: [], threads: []});

// 记录调用的假渲染器；drawable 从 1 开始递增。
class FakeRenderer implements RendererLike {
    public log: string[] = [];
    public nextDrawable = 1;

    public createDrawable(group?: string): number {
        const id = this.nextDrawable;
        this.nextDrawable += 1;
        this.log.push(`create:${id}:${group ?? ''}`);
        return id;
    }

    public destroyDrawable(drawableId: number): void {
        this.log.push(`destroy:${drawableId}`);
    }

    public setDrawableOrder(drawableId: number, order: number): void {
        this.log.push(`order:${drawableId}:${order}`);
    }

    public updateDrawableSkinId(drawableId: number, skinId: number): void {
        this.log.push(`skin:${drawableId}:${skinId}`);
    }

    public updateDrawablePosition(drawableId: number, position: [number, number]): void {
        this.log.push(`pos:${drawableId}:${position[0]},${position[1]}`);
    }

    public updateDrawableDirectionScale(drawableId: number, direction: number, scale: [number, number]): void {
        this.log.push(`dir:${drawableId}:${direction}:${scale[0]}`);
    }

    public updateDrawableVisible(drawableId: number, visible: boolean): void {
        this.log.push(`vis:${drawableId}:${visible}`);
    }

    public updateDrawableEffect(drawableId: number, effect: string, value: number): void {
        this.log.push(`fx:${drawableId}:${effect}:${value}`);
    }

    public createPenSkin(): number {
        this.log.push('pen-skin');
        return 99;
    }

    public penPoint(skinId: number, attributes: {diameter: number}, x: number, y: number): void {
        this.log.push(`pen-dot:${skinId}:${attributes.diameter}:${x},${y}`);
    }

    public penLine(skinId: number, attributes: {diameter: number}, x1: number, y1: number, x2: number, y2: number): void {
        this.log.push(`pen-line:${skinId}:${attributes.diameter}:${x1},${y1}->${x2},${y2}`);
    }

    public clearPenSkin(skinId: number): void {
        this.log.push(`pen-clear:${skinId}`);
    }

    public draw(): void {
        this.log.push('draw');
    }
}

// 固定映射：a.svg → 7，b.svg → 9。
const resolver: SkinResolver = {
    resolve: (md5ext: string): number | null => (md5ext === 'a.svg' ? 7 : md5ext === 'b.svg' ? 9 : null)
};

test('首帧：建 drawable 并写全量状态，最后 draw 一次', () => {
    const renderer = new FakeRenderer();
    const adapter = new RenderAdapter(renderer, resolver);
    adapter.apply(frameOf(target({id: 's1', x: 10, y: 20})));
    assert.deepEqual(renderer.log, [
        'create:1:sprite',
        'skin:1:7',
        'pos:1:10,20',
        'dir:1:90:100',
        'vis:1:true',
        'order:1:1',
        'draw'
    ]);
    assert.equal(adapter.drawableOf('s1'), 1);
});

test('第二帧：只发变化的字段', () => {
    const renderer = new FakeRenderer();
    const adapter = new RenderAdapter(renderer, resolver);
    adapter.apply(frameOf(target({id: 's1'})));
    renderer.log = [];
    adapter.apply(frameOf(target({id: 's1', x: 30})));
    assert.deepEqual(renderer.log, ['pos:1:30,0', 'draw']);
});

test('造型/方向/可见变化各自触发对应调用', () => {
    const renderer = new FakeRenderer();
    const adapter = new RenderAdapter(renderer, resolver);
    adapter.apply(frameOf(target({id: 's1'})));
    renderer.log = [];
    adapter.apply(frameOf(target({id: 's1', direction: 0, size: 50, visible: false, costumeMd5: 'b.svg'})));
    assert.deepEqual(renderer.log, [
        'dir:1:0:50',
        'vis:1:false',
        'skin:1:9',
        'draw'
    ]);
});

test('克隆体：新目标按序建 drawable，删除时 destroy', () => {
    const renderer = new FakeRenderer();
    const adapter = new RenderAdapter(renderer, resolver);
    adapter.apply(frameOf(target({id: 's1'})));
    renderer.log = [];
    adapter.apply(frameOf(
        target({id: 's1'}),
        target({id: 'clone-1', isClone: true, x: 5, costumeMd5: 'b.svg', layer: 2})
    ));
    assert.ok(renderer.log.includes('create:2:sprite'));
    assert.ok(renderer.log.includes('order:2:2'), '克隆体按自己的 layer 排序');
    renderer.log = [];
    adapter.apply(frameOf(target({id: 's1'})));
    assert.deepEqual(renderer.log, ['destroy:2', 'draw']);
    assert.equal(adapter.drawableOf('clone-1'), undefined);
});

test('图形效果：首帧只下发非零项，变化时只发变化的项', () => {
    const renderer = new FakeRenderer();
    const adapter = new RenderAdapter(renderer, resolver);
    adapter.apply(frameOf(target({id: 's1', effects: {ghost: 50}})));
    assert.ok(renderer.log.includes('fx:1:ghost:50'));
    assert.ok(!renderer.log.some(entry => entry.startsWith('fx:1:color')));
    renderer.log = [];
    adapter.apply(frameOf(target({id: 's1', effects: {ghost: 50}})));
    assert.deepEqual(renderer.log, ['draw'], '没有变化就不该再发效果');
    adapter.apply(frameOf(target({id: 's1', effects: {ghost: 0}})));
    assert.ok(renderer.log.includes('fx:1:ghost:0'), '归零也要下发');
});

test('画笔命令：先建皮肤，再按顺序画点 / 线 / 清空', () => {
    const renderer = new FakeRenderer();
    const adapter = new RenderAdapter(renderer, resolver);
    const commands: Frame['commands'] = [
        {kind: 'dot', targetId: 's1', x1: 1, y1: 2, x2: 1, y2: 2, diameter: 3, color: [1, 0, 0, 1]},
        {kind: 'line', targetId: 's1', x1: 1, y1: 2, x2: 5, y2: 6, diameter: 3, color: [1, 0, 0, 1]},
        {kind: 'clear', targetId: 's1', x1: 0, y1: 0, x2: 0, y2: 0, diameter: 0, color: [0, 0, 0, 0]}
    ];
    adapter.apply({version: 8, threadCount: 0, targets: [target({id: 's1'})], commands, threads: []});
    assert.deepEqual(renderer.log.filter(entry => entry.startsWith('pen')), [
        'pen-skin',
        'pen-dot:99:3:1,2',
        'pen-line:99:3:1,2->5,6',
        'pen-clear:99'
    ]);
    // 没有命令时不该再建皮肤。
    renderer.log = [];
    adapter.apply({version: 8, threadCount: 0, targets: [target({id: 's1'})], commands: [], threads: []});
    assert.ok(!renderer.log.some(entry => entry.startsWith('pen')));
});

test('舞台不建 drawable；解析不到皮肤时跳过 skin 调用', () => {
    const renderer = new FakeRenderer();
    const adapter = new RenderAdapter(renderer, resolver);
    adapter.apply(frameOf(
        target({id: 'stage', isStage: true, name: 'Stage', costumeMd5: ''}),
        target({id: 's1', costumeMd5: 'unknown.svg'})
    ));
    assert.equal(adapter.drawableOf('stage'), undefined);
    assert.ok(!renderer.log.some(entry => entry.startsWith('skin:')));
});

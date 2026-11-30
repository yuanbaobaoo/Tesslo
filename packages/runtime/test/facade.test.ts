// VmFacade：事件、编辑目标、目标视图刷新。
//
// 用假核心（实现 `VmCore`）验证门面行为，不依赖 wasm。
import test from 'node:test';
import assert from 'node:assert/strict';

import {signatureOfTargets, VmFacade, type VmCore} from '../src/index.ts';
import type {Frame, FrameTarget} from '../src/wasm/frame.ts';

// 一个可变的目标快照工厂。
const target = (overrides: Partial<FrameTarget> & {id: string; name: string}): FrameTarget => ({
    x: 0,
    y: 0,
    direction: 90,
    size: 100,
    visible: true,
    isClone: false,
    isStage: false,
    costume: 0,
    say: '',
    costumeMd5: '',
    variables: {},
    effects: {},
    layer: 1,
    rotationStyle: 'all around',
    pen: null,
    ...overrides
});

// 假核心：记录调用次数，帧内容由测试直接改。
class FakeCore implements VmCore {
    public targets: FrameTarget[] = [];
    public loaded = '';
    public ticks = 0;
    public greenFlags = 0;
    public stops = 0;
    public turbo = false;

    public loadProject(projectJson: string): void {
        this.loaded = projectJson;
    }

    public greenFlag(): void {
        this.greenFlags += 1;
    }

    public stopAll(): void {
        this.stops += 1;
    }

    public setTurbo(on: boolean): void {
        this.turbo = on;
    }

    public tick(nowMs: number): void {
        void nowMs;
        this.ticks += 1;
    }

    public frame(): Frame {
        return {version: 8, threadCount: 0, targets: this.targets, commands: [], threads: []};
    }
}

const makeFacade = (core: FakeCore): VmFacade => new VmFacade(core, {now: (): number => 123});

test('加载作品：选中第一个非舞台目标，并派发 targetsUpdate', () => {
    const core = new FakeCore();
    core.targets = [
        target({id: 'stage', name: 'Stage', isStage: true}),
        target({id: 'sprite1', name: 'Sprite1'})
    ];
    const facade = makeFacade(core);
    let updates = 0;
    facade.on('targetsUpdate', () => {
        updates += 1;
    });
    facade.loadProject('{"targets":[]}');
    assert.equal(core.loaded, '{"targets":[]}');
    assert.equal(facade.editingTarget?.name, 'Sprite1');
    assert.equal(facade.runtime.targets.length, 2);
    assert.equal(facade.runtime.getTargetById('stage')?.isStage, true);
    assert.equal(updates, 1);
});

test('只有结构变化才派发 targetsUpdate；坐标变化不派发', () => {
    const core = new FakeCore();
    core.targets = [target({id: 'sprite1', name: 'Sprite1', x: 0})];
    const facade = makeFacade(core);
    let updates = 0;
    facade.on('targetsUpdate', () => {
        updates += 1;
    });
    facade.loadProject('{}');
    assert.equal(updates, 1);

    const first = core.targets[0];
    assert.ok(first, '假核心应当有一个目标');
    core.targets = [{...first, x: 50}];
    facade.tickOnce(0);
    assert.equal(facade.runtime.targets[0]?.x, 50, '视图应当每拍刷新');
    assert.equal(updates, 1, '只是坐标变化，不该重发 targetsUpdate');

    core.targets = [{...first, x: 50, visible: false}];
    facade.tickOnce(16);
    assert.equal(updates, 2, '可见性变化应当重发');
});

test('绿旗 / 停止 / turbo 转发到核心并派发相应事件', () => {
    const core = new FakeCore();
    const facade = makeFacade(core);
    let flags = 0;
    let stops = 0;
    facade.on('greenFlag', () => {
        flags += 1;
    });
    facade.on('stopAll', () => {
        stops += 1;
    });
    facade.greenFlag();
    facade.stopAll();
    facade.setTurboMode(true);
    assert.equal(core.greenFlags, 1);
    assert.equal(core.stops, 1);
    assert.equal(core.turbo, true);
    assert.equal(flags, 1);
    assert.equal(stops, 1);
});

test('没有非舞台目标时 editingTarget 为空；可显式切换', () => {
    const core = new FakeCore();
    core.targets = [target({id: 'stage', name: 'Stage', isStage: true})];
    const facade = makeFacade(core);
    facade.loadProject('{}');
    const before = facade.editingTarget;
    assert.equal(before, null);
    facade.setEditingTarget('stage');
    const after = facade.editingTarget;
    assert.ok(after, '切换后应当能取到目标');
    assert.equal(after.id, 'stage');
});

test('addListener / removeListener 与 on / off 等价', () => {
    const core = new FakeCore();
    const facade = makeFacade(core);
    let count = 0;
    const listener = (): void => {
        count += 1;
    };
    facade.addListener('custom', listener);
    facade.emit('custom');
    assert.equal(count, 1);
    facade.removeListener('custom', listener);
    facade.emit('custom');
    assert.equal(count, 1);
});

test('签名对克隆体与造型敏感', () => {
    const base = target({id: 's1', name: 'Sprite1'});
    const clone = target({id: 'clone-1', name: 'Sprite1', isClone: true});
    assert.notEqual(signatureOfTargets([base]), signatureOfTargets([clone]));
    assert.notEqual(
        signatureOfTargets([base]),
        signatureOfTargets([{...base, costume: 2}])
    );
});

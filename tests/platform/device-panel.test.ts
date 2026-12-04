// 设备面板状态机单测：打开即扫描、扫描结果、空态、权限拒绝、连接成功与关闭。
//
// 说明：node:test 无法编译 .vue，组件本体（DevicePanel.vue）的渲染与交互由视觉
// 回归状态覆盖（tests/visual/capture.mjs 的 device 组）；这里覆盖与宿主无关的
// 状态机（apps/ui/src/components/device-panel-model.ts）。
//
// 放置位置：本目录是 test:unit 脚本里已登记的通配目录，新增单测放这里即可随
// pnpm test:unit 一起执行。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    classifyConnectFailure,
    classifyScanFailure,
    createDevicePanelController,
    DEVICE_PERMISSION_DENIED_KEY
} from '../../apps/ui/src/components/device-panel-model.ts';
import type {
    DevicePanelHost,
    DevicePanelPreferences
} from '../../apps/ui/src/components/device-panel-model.ts';
import type {LinkDevice} from '../../apps/ui/src/platform/desktop.ts';

// 样例外设：两条广播名与信号强度。
const DEVICES: readonly LinkDevice[] = [
    {peripheralId: 'mock-ble-1', name: 'micro:bit (mock)', rssi: -42},
    {peripheralId: 'mock-ble-2', name: 'micro:bit (mock 2)', rssi: -61}
];

/**
 * 假宿主的回放脚本。
 */
interface FakeHostScript {
    /**
     * 扫描结果；Error 表示扫描抛错。
     */
    discover?: readonly LinkDevice[] | Error;
    /**
     * 连接结果；Error 表示连接抛错。
     */
    connect?: Record<string, readonly string[]> | Error;
}

/**
 * 假宿主：记录调用并按脚本回放结果。
 */
interface FakeHost extends DevicePanelHost {
    /**
     * 扫描调用次数。
     */
    discoverCalls: number;
    /**
     * 连接调用的外设 ID 列表。
     */
    connectCalls: string[];
}

/**
 * 造一个假宿主。
 *
 * @param script - 回放脚本。
 * @returns 假宿主。
 */
function createFakeHost(script: FakeHostScript): FakeHost {
    const host: FakeHost = {
        discoverCalls: 0,
        connectCalls: [],
        discover: async () => {
            host.discoverCalls += 1;
            if (script.discover instanceof Error) {
                throw script.discover;
            }
            return script.discover ?? [];
        },
        connect: async peripheralId => {
            host.connectCalls.push(peripheralId);
            if (script.connect instanceof Error) {
                throw script.connect;
            }
            return script.connect ?? {};
        }
    };
    return host;
}

/**
 * 假偏好层：内存键值表。
 */
interface FakePreferences extends DevicePanelPreferences {
    /**
     * 当前键值。
     */
    values: Map<string, string>;
}

/**
 * 造一个假偏好层。
 *
 * @returns 假偏好层。
 */
function createFakePreferences(): FakePreferences {
    const values = new Map<string, string>();
    return {
        values,
        get: key => values.get(key) ?? '',
        set: (key, value) => {
            values.set(key, value);
        },
        remove: key => {
            values.delete(key);
        }
    };
}

test('打开即扫描：扫描一次并渲染扫描结果', async () => {
    const host = createFakeHost({discover: DEVICES});
    const controller = createDevicePanelController(host, createFakePreferences());
    await controller.open();
    assert.equal(host.discoverCalls, 1);
    assert.equal(controller.state.scanPhase, 'ready');
    assert.equal(controller.state.devices.length, 2);
    assert.equal(controller.state.devices[0]?.peripheralId, 'mock-ble-1');
    assert.deepEqual(controller.state.connectPhase, {kind: 'idle'});
});

test('扫描中：扫描未返回时处于扫描中阶段', async () => {
    // 手动控制扫描完成时机，用来看中间态。
    const gate: {release: (devices: readonly LinkDevice[]) => void} = {
        release: () => undefined
    };
    const host: FakeHost = {
        discoverCalls: 0,
        connectCalls: [],
        discover: async () => {
            host.discoverCalls += 1;
            return await new Promise<readonly LinkDevice[]>(resolve => {
                gate.release = resolve;
            });
        },
        connect: async () => ({})
    };
    const controller = createDevicePanelController(host, createFakePreferences());
    const opening = controller.open();
    assert.equal(controller.state.scanPhase, 'scanning');
    gate.release(DEVICES);
    await opening;
    assert.equal(controller.state.scanPhase, 'ready');
});

test('空态：扫描完成但没有设备', async () => {
    const host = createFakeHost({discover: []});
    const controller = createDevicePanelController(host, createFakePreferences());
    await controller.open();
    assert.equal(controller.state.scanPhase, 'empty');
    assert.deepEqual(controller.state.devices, []);
});

test('权限拒绝：进入拒绝态并记住，重开不再自动扫描', async () => {
    const host = createFakeHost({discover: new Error('[E_NO_AUTH] 没有蓝牙权限')});
    const preferences = createFakePreferences();
    const controller = createDevicePanelController(host, preferences);
    await controller.open();
    assert.equal(controller.state.scanPhase, 'denied');
    assert.equal(preferences.values.get(DEVICE_PERMISSION_DENIED_KEY), '1');

    // 再次打开不再扫描（避免反复弹系统授权框）。
    await controller.open();
    assert.equal(host.discoverCalls, 1);
    assert.equal(controller.state.scanPhase, 'denied');
});

test('重新扫描：清掉权限拒绝记忆后再扫一次', async () => {
    const host = createFakeHost({discover: new Error('[E_NO_AUTH] 没有蓝牙权限')});
    const preferences = createFakePreferences();
    const controller = createDevicePanelController(host, preferences);
    await controller.open();
    await controller.rescan();
    assert.equal(host.discoverCalls, 2);
    assert.equal(preferences.values.get(DEVICE_PERMISSION_DENIED_KEY), '1');
});

test('权限拒绝（自由文本）：宿主以文本回执时同样进入拒绝态', async () => {
    const host = createFakeHost({discover: new Error('bluetooth permission denied')});
    const controller = createDevicePanelController(host, createFakePreferences());
    await controller.open();
    assert.equal(controller.state.scanPhase, 'denied');
});

test('不支持：宿主回报 E_UNSUPPORTED 时进入不支持态', async () => {
    const host = createFakeHost({discover: new Error('[E_UNSUPPORTED] 当前不在 Tauri 壳里')});
    const controller = createDevicePanelController(host, createFakePreferences());
    await controller.open();
    assert.equal(controller.state.scanPhase, 'unsupported');
});

test('扫描其它失败：进入失败态且不记住权限拒绝', async () => {
    const host = createFakeHost({discover: new Error('[E_IO] 蓝牙不可用')});
    const preferences = createFakePreferences();
    const controller = createDevicePanelController(host, preferences);
    await controller.open();
    assert.equal(controller.state.scanPhase, 'failed');
    assert.equal(preferences.values.get(DEVICE_PERMISSION_DENIED_KEY), undefined);
});

test('连接成功：进入已连接态并带回服务数量', async () => {
    const host = createFakeHost({
        discover: DEVICES,
        connect: {1801: ['2a05', '2a06'], '180f': ['2af1']}
    });
    const controller = createDevicePanelController(host, createFakePreferences());
    await controller.open();
    await controller.connect('mock-ble-1');
    assert.deepEqual(host.connectCalls, ['mock-ble-1']);
    assert.deepEqual(controller.state.connectPhase, {
        kind: 'connected',
        peripheralId: 'mock-ble-1',
        serviceCount: 2
    });
});

test('连接失败（权限被拒）：提示失败并记住权限拒绝', async () => {
    const host = createFakeHost({
        discover: DEVICES,
        connect: new Error('[E_NO_AUTH] 没有蓝牙权限')
    });
    const preferences = createFakePreferences();
    const controller = createDevicePanelController(host, preferences);
    await controller.open();
    await controller.connect('mock-ble-1');
    assert.deepEqual(controller.state.connectPhase, {
        kind: 'failed',
        peripheralId: 'mock-ble-1',
        reason: 'denied'
    });
    assert.equal(preferences.values.get(DEVICE_PERMISSION_DENIED_KEY), '1');
});

test('连接取消：不算错误，状态回到未连接', async () => {
    const host = createFakeHost({
        discover: DEVICES,
        connect: new Error('[E_CANCELLED] 用户取消')
    });
    const controller = createDevicePanelController(host, createFakePreferences());
    await controller.open();
    await controller.connect('mock-ble-1');
    assert.deepEqual(controller.state.connectPhase, {kind: 'idle'});
});

test('连接中：第二次连接被忽略（防重复提交）', async () => {
    // 手动控制连接完成时机，用来看连接中阶段。
    const gate: {release: () => void} = {release: () => undefined};
    const host: FakeHost = {
        discoverCalls: 0,
        connectCalls: [],
        discover: async () => DEVICES,
        connect: async peripheralId => {
            host.connectCalls.push(peripheralId);
            await new Promise<void>(resolve => {
                gate.release = resolve;
            });
            return {1801: ['2a05']};
        }
    };
    const controller = createDevicePanelController(host, createFakePreferences());
    await controller.open();
    const connecting = controller.connect('mock-ble-1');
    assert.deepEqual(controller.state.connectPhase, {
        kind: 'connecting',
        peripheralId: 'mock-ble-1'
    });
    await controller.connect('mock-ble-2');
    assert.deepEqual(host.connectCalls, ['mock-ble-1']);
    gate.release();
    await connecting;
    assert.equal(controller.state.connectPhase.kind, 'connected');
});

test('关闭：在途扫描的迟到结果不写回状态', async () => {
    const gate: {release: (devices: readonly LinkDevice[]) => void} = {
        release: () => undefined
    };
    const host: FakeHost = {
        discoverCalls: 0,
        connectCalls: [],
        discover: async () =>
            await new Promise<readonly LinkDevice[]>(resolve => {
                gate.release = resolve;
            }),
        connect: async () => ({})
    };
    const controller = createDevicePanelController(host, createFakePreferences());
    const opening = controller.open();
    controller.close();
    gate.release(DEVICES);
    await opening;
    assert.deepEqual(controller.state.devices, []);
    assert.equal(controller.state.scanPhase, 'scanning');
});

test('失败分类：稳定错误码优先于文本兜底', () => {
    assert.equal(classifyScanFailure(new Error('[E_NO_AUTH] x')), 'denied');
    assert.equal(classifyScanFailure(new Error('[E_UNSUPPORTED] x')), 'unsupported');
    assert.equal(classifyScanFailure(new Error('[E_CANCELLED] x')), 'empty');
    assert.equal(classifyScanFailure(new Error('bluetooth permission denied')), 'denied');
    assert.equal(classifyScanFailure(new Error('其它错误')), 'failed');

    assert.equal(classifyConnectFailure(new Error('[E_NO_AUTH] x')), 'denied');
    assert.equal(classifyConnectFailure(new Error('[E_UNSUPPORTED] x')), 'unsupported');
    assert.equal(classifyConnectFailure(new Error('[E_CANCELLED] x')), 'cancelled');
    assert.equal(classifyConnectFailure(new Error('bluetooth permission denied')), 'denied');
    assert.equal(classifyConnectFailure(new Error('其它错误')), 'unknown');
});

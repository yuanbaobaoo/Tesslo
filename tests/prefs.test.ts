// 偏好层（PREFS）单测：浏览器 / 宿主两种模式的合并、迁移与失败降级，
// 以及 mock 宿主 prefs_read / prefs_write 的命令形状。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    createPreferenceLayer,
    type PreferenceHostBridge,
    type PreferenceMap,
    type PreferenceStorage
} from '../apps/ui/src/platform/prefs.ts';
import {MOCK_TAURI_HOST_COMMANDS, MOCK_TAURI_HOST_SOURCE} from './support/mock-tauri-host.mjs';

/**
 * 假本地存储与它的后备 Map（断言写入用）。
 */
interface FakeStorage {
    storage: PreferenceStorage;
    backing: Map<string, string>;
}

/**
 * 构造内存版本地存储。
 *
 * @param initial - 初始键值。
 * @returns 存储桥与后备 Map。
 */
function createFakeStorage(initial: PreferenceMap = {}): FakeStorage {
    const backing = new Map<string, string>(Object.entries(initial));
    return {
        backing,
        storage: {
            entries: () => Object.fromEntries(backing),
            get: key => backing.get(key) ?? null,
            set: (key, value) => {
                backing.set(key, value);
            },
            remove: key => {
                backing.delete(key);
            }
        }
    };
}

/**
 * 假宿主状态与写入记录。
 */
interface FakeHost {
    bridge: PreferenceHostBridge;
    writes: PreferenceMap[];
}

/**
 * 构造内存版宿主偏好桥。
 *
 * @param options - 可用性、初始偏好与读 / 写错误注入。
 * @returns 宿主桥与写入记录。
 */
function createFakeHost(options: {
    available?: boolean;
    prefs?: PreferenceMap | null;
    readError?: Error;
    writeError?: Error;
}): FakeHost {
    const writes: PreferenceMap[] = [];
    let current: PreferenceMap | null = options.prefs ?? null;
    return {
        writes,
        bridge: {
            available: () => options.available !== false,
            read: async () => {
                if (options.readError !== undefined) {
                    throw options.readError;
                }
                return current === null ? null : {...current};
            },
            write: async prefs => {
                if (options.writeError !== undefined) {
                    throw options.writeError;
                }
                writes.push({...prefs});
                current = {...prefs};
            }
        }
    };
}

/**
 * 临时静音 console.warn（失败降级路径会记录诊断）。
 *
 * @param run - 要执行的异步逻辑。
 */
async function withoutWarnings(run: () => Promise<void>): Promise<void> {
    const original = console.warn;
    console.warn = () => {};
    try {
        await run();
    } finally {
        console.warn = original;
    }
}

test('浏览器模式：水合只读本地存储，读写不触发宿主', async () => {
    const local = createFakeStorage({'tesslo.locale': 'en'});
    const host = createFakeHost({available: false});
    const layer = createPreferenceLayer({storage: local.storage, host: host.bridge});
    await layer.hydrate();
    assert.equal(layer.get('tesslo.locale'), 'en');
    layer.set('tesslo.color-mode', 'high-contrast');
    assert.equal(local.backing.get('tesslo.color-mode'), 'high-contrast');
    assert.equal(host.writes.length, 0);
});

test('宿主模式：宿主优先，本地旧键补齐并全量写回（迁移）', async () => {
    const local = createFakeStorage({'tesslo.locale': 'zh-cn', 'tesslo.touch': 'on'});
    const host = createFakeHost({prefs: {'tesslo.locale': 'en'}});
    const layer = createPreferenceLayer({storage: local.storage, host: host.bridge});
    await layer.hydrate();
    // 冲突键宿主优先；宿主没有的键从本地补齐
    assert.equal(layer.get('tesslo.locale'), 'en');
    assert.equal(layer.get('tesslo.touch'), 'on');
    // 迁移：合并后的全量映射写回宿主
    assert.deepEqual(host.writes, [{'tesslo.touch': 'on', 'tesslo.locale': 'en'}]);
});

test('宿主没有偏好文件：全量采用本地并迁移回宿主', async () => {
    const local = createFakeStorage({'tesslo.locale': 'en', 'tesslo.touch': 'off'});
    const host = createFakeHost({prefs: null});
    const layer = createPreferenceLayer({storage: local.storage, host: host.bridge});
    await layer.hydrate();
    assert.deepEqual(layer.snapshot(), {'tesslo.locale': 'en', 'tesslo.touch': 'off'});
    assert.deepEqual(host.writes, [{'tesslo.locale': 'en', 'tesslo.touch': 'off'}]);
});

test('宿主读取失败：降级本地缓存且不抛错', async () => {
    await withoutWarnings(async () => {
        const local = createFakeStorage({'tesslo.locale': 'en'});
        const host = createFakeHost({readError: new Error('boom')});
        const layer = createPreferenceLayer({storage: local.storage, host: host.bridge});
        await layer.hydrate();
        assert.equal(layer.get('tesslo.locale'), 'en');
        assert.equal(host.writes.length, 0);
    });
});

test('宿主写入失败：set 不抛错，缓存与本地仍更新', async () => {
    await withoutWarnings(async () => {
        const local = createFakeStorage();
        const host = createFakeHost({writeError: new Error('disk full')});
        const layer = createPreferenceLayer({storage: local.storage, host: host.bridge});
        layer.set('tesslo.locale', 'en');
        await new Promise(resolve => setTimeout(resolve, 0));
        assert.equal(layer.get('tesslo.locale'), 'en');
        assert.equal(local.backing.get('tesslo.locale'), 'en');
    });
});

test('水合前同步读取：回退本地存储', () => {
    const local = createFakeStorage({'tesslo.color-mode': 'high-contrast'});
    const host = createFakeHost({available: false});
    const layer = createPreferenceLayer({storage: local.storage, host: host.bridge});
    assert.equal(layer.get('tesslo.color-mode'), 'high-contrast');
});

test('删除偏好：缓存、本地与宿主全量映射同步', async () => {
    const local = createFakeStorage({'tesslo.touch': 'on'});
    const host = createFakeHost({prefs: {'tesslo.touch': 'on'}, available: true});
    const layer = createPreferenceLayer({storage: local.storage, host: host.bridge});
    await layer.hydrate();
    layer.remove('tesslo.touch');
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.equal(layer.get('tesslo.touch'), '');
    assert.equal(local.backing.has('tesslo.touch'), false);
    assert.deepEqual(host.writes.at(-1), {});
});

test('宿主返回非字符串值：按忽略处理', async () => {
    const local = createFakeStorage();
    const host = createFakeHost({available: true, prefs: {'tesslo.locale': 'en'}});
    // 绕过类型：模拟旧版本 / 损坏内容混入数字
    const bridge = {
        ...host.bridge,
        read: async () => ({'tesslo.locale': 'en', 'tesslo.touch': 1, bad: null})
    };
    const layer = createPreferenceLayer({storage: local.storage, host: bridge});
    await layer.hydrate();
    assert.deepEqual(layer.snapshot(), {'tesslo.locale': 'en'});
});

test('mock 宿主：prefs_read / prefs_write 与 setPrefs 钩子', async () => {
    assert.ok(MOCK_TAURI_HOST_COMMANDS.includes('prefs_read'));
    assert.ok(MOCK_TAURI_HOST_COMMANDS.includes('prefs_write'));
    interface MockWindow {
        __TAURI_INTERNALS__?: {
            invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
        };
        __TESSLO_MOCK__?: {
            setPrefs: (prefs: PreferenceMap | null) => void;
            prefs: () => PreferenceMap;
            lastPrefsWrite: () => PreferenceMap | null;
            clear: () => void;
        };
    }
    const fakeWindow: MockWindow = {};
    // 源码是 IIFE，用 Function 注入 window 隔离真实全局。
    new Function('window', MOCK_TAURI_HOST_SOURCE)(fakeWindow);
    const internals = fakeWindow.__TAURI_INTERNALS__;
    const control = fakeWindow.__TESSLO_MOCK__;
    assert.ok(internals !== undefined);
    assert.ok(control !== undefined);
    // 空偏好按「没有文件」返回 null（与真宿主同形）
    assert.equal(await internals.invoke('prefs_read'), null);
    await internals.invoke('prefs_write', {
        prefs: {'tesslo.locale': 'en', 'tesslo.touch': 'on'}
    });
    assert.deepEqual(control.lastPrefsWrite(), {
        'tesslo.locale': 'en',
        'tesslo.touch': 'on'
    });
    assert.deepEqual(await internals.invoke('prefs_read'), {
        'tesslo.locale': 'en',
        'tesslo.touch': 'on'
    });
    control.setPrefs({'tesslo.locale': 'zh-cn'});
    assert.deepEqual(await internals.invoke('prefs_read'), {'tesslo.locale': 'zh-cn'});
    control.clear();
    assert.equal(await internals.invoke('prefs_read'), null);
});

// 设备权限出口单测：ensurePermission 的三分支（浏览器 / 桌面 E_UNSUPPORTED /
// 鸿蒙宿主）与 classifyMediaError 的每一类失败分类。
//
// 放置位置：本目录是 test:unit 脚本里已登记的通配目录，新增单测放这里即可随
// pnpm test:unit 一起执行。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    classifyMediaError,
    ensurePermission,
    type PermissionOutcome
} from '../../apps/ui/src/platform/permissions.ts';

// Tauri 的 invoke 读 window.__TAURI_INTERNALS__；Node 里让 window 指回 globalThis。
const globals = globalThis as {window?: unknown; __TAURI_INTERNALS__?: unknown};
globals.window = globalThis;

/**
 * 假宿主的命令处理（记录调用，回放指定结果或错误）。
 */
interface FakeHost {
    /**
     * 收到的调用记录（命令名 + 参数）。
     */
    readonly calls: Array<{command: string; args: Record<string, unknown>}>;
    /**
     * 卸载假宿主（恢复原状态）。
     */
    restore(): void;
}

/**
 * 挂一个假 Tauri 宿主（invoke 按 handler 回放）。
 *
 * @param handler - 命令处理；抛错即模拟宿主失败。
 * @returns 假宿主句柄。
 */
function installFakeHost(
    handler: (command: string, args: Record<string, unknown>) => Promise<unknown>
): FakeHost {
    const original = globals.__TAURI_INTERNALS__;
    const calls: Array<{command: string; args: Record<string, unknown>}> = [];
    Object.defineProperty(globals, '__TAURI_INTERNALS__', {
        value: {
            invoke: async (command: string, args: Record<string, unknown> = {}) => {
                calls.push({command, args});
                return await handler(command, args);
            }
        },
        configurable: true,
        writable: true
    });
    return {
        calls,
        restore: () => {
            if (original === undefined) {
                delete globals.__TAURI_INTERNALS__;
                return;
            }
            Object.defineProperty(globals, '__TAURI_INTERNALS__', {
                value: original,
                configurable: true,
                writable: true
            });
        }
    };
}

/**
 * 造一个 DOM 风格错误（浏览器里 getUserMedia 抛的是 DOMException）。
 *
 * @param name - 错误名（如 `NotAllowedError`）。
 * @returns 错误对象。
 */
function domError(name: string): Error {
    const error = new Error(name);
    error.name = name;
    return error;
}

/**
 * 判定宿主是否在位（无宿主即纯浏览器）。
 *
 * @returns 在位时为 true。
 */
function hostInstalled(): boolean {
    return globals.__TAURI_INTERNALS__ !== undefined;
}

test('纯浏览器：不调宿主命令，直接交给浏览器', async () => {
    const original = globals.__TAURI_INTERNALS__;
    delete globals.__TAURI_INTERNALS__;
    try {
        const outcome = await ensurePermission('microphone');
        assert.deepEqual(outcome, {granted: true, prompted: false});
    } finally {
        if (original !== undefined) {
            Object.defineProperty(globals, '__TAURI_INTERNALS__', {
                value: original,
                configurable: true,
                writable: true
            });
        }
    }
});

test('桌面壳：宿主回 E_UNSUPPORTED 时按「交给浏览器」处理，不报错', async () => {
    const host = installFakeHost(async () => {
        throw new Error('[E_UNSUPPORTED] 当前平台不支持设备权限申请');
    });
    try {
        const outcome = await ensurePermission('microphone');
        assert.deepEqual(outcome, {granted: true, prompted: false});
        assert.equal(host.calls.length, 1);
        assert.equal(host.calls[0]?.command, 'device_permission_request');
        assert.deepEqual(host.calls[0]?.args, {scope: 'microphone'});
    } finally {
        host.restore();
    }
});

test('鸿蒙宿主：授权成功时透传 granted / prompted', async () => {
    const host = installFakeHost(async () => ({granted: true, prompted: true}));
    try {
        const outcome = await ensurePermission('microphone');
        assert.deepEqual(outcome, {granted: true, prompted: true});
    } finally {
        host.restore();
    }
});

test('鸿蒙宿主：用户拒绝时返回 granted=false（不抛错，由调用方分类）', async () => {
    const host = installFakeHost(async () => ({granted: false, prompted: true}));
    try {
        const outcome = await ensurePermission('microphone');
        assert.deepEqual(outcome, {granted: false, prompted: true});
    } finally {
        host.restore();
    }
});

test('鸿蒙宿主：返回形状非法时按未授权处理', async () => {
    const host = installFakeHost(async () => 'not-an-object');
    try {
        const outcome = await ensurePermission('camera');
        assert.deepEqual(outcome, {granted: false, prompted: false});
    } finally {
        host.restore();
    }
});

test('鸿蒙宿主：E_BUSY / E_IO / E_INVALID 抛给调用方分类', async () => {
    for (const code of ['E_BUSY', 'E_IO', 'E_INVALID']) {
        const host = installFakeHost(async () => {
            throw new Error(`[${code}] mock: 设备权限申请失败`);
        });
        try {
            await assert.rejects(ensurePermission('microphone'), (cause: unknown) => {
                assert.ok(cause instanceof Error);
                assert.ok(cause.message.includes(code));
                return true;
            });
        } finally {
            host.restore();
        }
    }
});

test('安装假宿主后宿主在位（前置自检）', () => {
    const host = installFakeHost(async () => null);
    try {
        assert.equal(hostInstalled(), true);
    } finally {
        host.restore();
    }
});

test('失败分类：宿主稳定码', () => {
    assert.equal(classifyMediaError(new Error('[E_NO_AUTH] 没有权限')), 'permission');
    assert.equal(classifyMediaError(new Error('[E_UNSUPPORTED] 不支持')), 'unsupported');
    assert.equal(classifyMediaError(new Error('[E_BUSY] 已有申请在途')), 'host');
    assert.equal(classifyMediaError(new Error('[E_IO] 通道故障')), 'host');
    assert.equal(classifyMediaError('[E_IO] 通道故障'), 'host');
});

test('失败分类：getUserMedia 的错误名', () => {
    assert.equal(classifyMediaError(domError('NotAllowedError')), 'permission');
    assert.equal(classifyMediaError(domError('NotFoundError')), 'no-device');
    assert.equal(classifyMediaError(domError('OverconstrainedError')), 'no-device');
    assert.equal(classifyMediaError(domError('NotReadableError')), 'occupied');
    assert.equal(classifyMediaError(domError('AbortError')), 'occupied');
    assert.equal(classifyMediaError(domError('SecurityError')), 'insecure');
    assert.equal(classifyMediaError(domError('NotSupportedError')), 'unsupported');
    // 未识别的错误名按「其它失败」处理（可重试）。
    assert.equal(classifyMediaError(domError('SomeOtherError')), 'unknown');
    assert.equal(classifyMediaError(new Error('普通错误')), 'unknown');
});

test('失败分类：DOMException 的 code 字段不干扰稳定码解析', () => {
    const denied = new DOMException('Permission denied', 'NotAllowedError');
    assert.equal(classifyMediaError(denied), 'permission');
    const missing = new DOMException('Requested device not found', 'NotFoundError');
    assert.equal(classifyMediaError(missing), 'no-device');
});

test('权限结果类型：字段只读且布尔', async () => {
    const host = installFakeHost(async () => ({granted: true, prompted: false}));
    try {
        const outcome: PermissionOutcome = await ensurePermission('camera');
        assert.equal(typeof outcome.granted, 'boolean');
        assert.equal(typeof outcome.prompted, 'boolean');
        assert.equal(host.calls[0]?.args.scope, 'camera');
    } finally {
        host.restore();
    }
});

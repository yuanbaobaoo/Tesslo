// 分块导出宿主 API 单测（纯 Node，不起浏览器）。
// A. mock 宿主（tests/support/mock-tauri-host.mjs）注入到 window 桩后验证
//    4 个导出命令的语义、累计字节与失败钩子；
// B. desktop.ts 的 exportBytes 便捷函数对着记录型假桥验证
//    begin → 分块（≤ EXPORT_CHUNK_BYTES）→ commit / 失败 discard 的时序；
// C. exportBytesWithSaveDialog 的系统保存框分流（取消 / 设备不支持回退）
//    与 openExternalWithFallback 的环境分流（宿主 E_UNSUPPORTED 直接兜底、
//    纯浏览器模式 window.open 不校验返回值）。
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

import {
    EXPORT_CHUNK_BYTES,
    exportBytes,
    exportBytesWithSaveDialog,
    openExternalWithFallback
} from '../apps/ui/src/platform/desktop.ts';
import {MOCK_TAURI_HOST_COMMANDS, MOCK_TAURI_HOST_SOURCE} from './support/mock-tauri-host.mjs';

// mock 注入源码在 window 上挂桥；Node 里让 window 指回 globalThis，
// desktop.ts 的 isTauriHost() / Tauri invoke 读的也是同一个全局。
const globals = globalThis as {window?: unknown; __TAURI_INTERNALS__?: unknown};
globals.window = globalThis;

/**
 * Mock 注入桥的 invoke 面（与真实 Tauri internals 同形）。
 */
interface MockInternals {
    invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

/**
 * Mock 的 `__TESSLO_MOCK__` 控制面（本测试用到的部分）。
 */
interface MockControl {
    setExportFailure(stage: string): void;
    exportSessions(): Array<{handle: string; total: number; chunks: number}>;
    lastExport(): {fileName: string; bytes: Uint8Array; chunkCount: number} | null;
}

/**
 * 挂载 / 替换全局 Tauri 桥（mock 注入用 defineProperty 挂的只读属性，直接赋值会抛）。
 *
 * @param value - 桥对象。
 */
function setInternals(value: unknown): void {
    Object.defineProperty(globals, '__TAURI_INTERNALS__', {
        value,
        configurable: true,
        writable: true
    });
}

/**
 * 重新执行注入源码，得到一份全新的 mock 宿主（全新内存库）。
 *
 * @returns Tauri 桥与测试控制面。
 */
function freshMock(): {internals: MockInternals; control: MockControl} {
    vm.runInThisContext(MOCK_TAURI_HOST_SOURCE);
    return {
        internals: globals.__TAURI_INTERNALS__ as MockInternals,
        control: globals.__TESSLO_MOCK__ as MockControl
    };
}

/**
 * 把字节转成 base64（mock 命令 dataBase64 的入参格式）。
 *
 * @param bytes - 字节。
 * @returns Base64 文本。
 */
function bytesToBase64(bytes: Uint8Array): string {
    const parts: string[] = [];
    const size = 0x8000;
    for (let offset = 0; offset < bytes.length; offset += size) {
        parts.push(String.fromCharCode(...bytes.subarray(offset, offset + size)));
    }
    return btoa(parts.join(''));
}

/**
 * Base64 解回字节（断言用）。
 *
 * @param text - Base64 文本。
 * @returns 字节。
 */
function base64ToBytes(text: string): Uint8Array {
    return Uint8Array.from(atob(text), ch => ch.charCodeAt(0));
}

// ==================== A. mock 宿主的 4 个导出命令 ====================

test('mock 命令清单包含 4 个分块导出命令', () => {
    for (const command of [
        'project_export_begin',
        'project_export_chunk',
        'project_export_commit',
        'project_export_discard'
    ]) {
        assert.ok(MOCK_TAURI_HOST_COMMANDS.includes(command), command);
    }
});

test('begin → chunk → commit：句柄流程、累计字节与提交记录', async () => {
    const {internals, control} = freshMock();
    const handle = (await internals.invoke('project_export_begin', {})) as string;
    assert.ok(handle.length > 0);
    assert.equal(
        await internals.invoke('project_export_chunk', {handle, dataBase64: btoa('hello ')}),
        6
    );
    assert.equal(
        await internals.invoke('project_export_chunk', {handle, dataBase64: btoa('world')}),
        11
    );
    const sessions = control.exportSessions();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].total, 11);
    assert.equal(sessions[0].chunks, 2);
    const path = (await internals.invoke('project_export_commit', {
        handle,
        fileName: '作品?.sb3'
    })) as string;
    assert.ok(path.includes('作品_.sb3'), path);
    const last = control.lastExport();
    assert.equal(last?.fileName, '作品_.sb3');
    assert.equal(last?.chunkCount, 2);
    assert.equal(Buffer.from(last?.bytes ?? []).toString(), 'hello world');
    // 提交后句柄消失，再写报 E_INVALID
    await assert.rejects(
        internals.invoke('project_export_chunk', {handle, dataBase64: btoa('x')}),
        /E_INVALID/
    );
});

test('超限分块拒绝且会话保留', async () => {
    const {internals, control} = freshMock();
    const handle = (await internals.invoke('project_export_begin', {})) as string;
    const oversize = new Uint8Array(EXPORT_CHUNK_BYTES + 1);
    await assert.rejects(
        internals.invoke('project_export_chunk', {
            handle,
            dataBase64: bytesToBase64(oversize)
        }),
        /E_INVALID/
    );
    const sessions = control.exportSessions();
    assert.equal(sessions.length, 1);
    assert.equal(sessions[0].total, 0);
});

test('discard 幂等且会话消失，提交不存在的句柄报 E_INVALID', async () => {
    const {internals, control} = freshMock();
    const handle = (await internals.invoke('project_export_begin', {})) as string;
    await internals.invoke('project_export_discard', {handle});
    assert.equal(control.exportSessions().length, 0);
    // 幂等：重复丢弃按成功处理
    await internals.invoke('project_export_discard', {handle});
    await assert.rejects(
        internals.invoke('project_export_commit', {handle, fileName: 'x.sb3'}),
        /E_INVALID/
    );
});

test('失败钩子：命中阶段抛错（一次有效），失败后可 discard 清理', async () => {
    const {internals, control} = freshMock();
    control.setExportFailure('chunk');
    const handle = (await internals.invoke('project_export_begin', {})) as string;
    await assert.rejects(
        internals.invoke('project_export_chunk', {handle, dataBase64: btoa('x')}),
        /forced export failure at chunk/
    );
    // 一次有效：第二次同命令正常
    assert.equal(
        await internals.invoke('project_export_chunk', {handle, dataBase64: btoa('x')}),
        1
    );
    await internals.invoke('project_export_discard', {handle});
    assert.equal(control.exportSessions().length, 0);
    // begin 阶段失败：连句柄都拿不到
    control.setExportFailure('begin');
    await assert.rejects(
        internals.invoke('project_export_begin', {}),
        /forced export failure at begin/
    );
});

// ==================== B. desktop.ts 的 exportBytes 便捷函数 ====================

/**
 * 一条假桥调用记录。
 */
interface RecorderCall {
    command: string;
    args: Record<string, unknown>;
}

/**
 * 装一个记录型假桥：begin 返回固定句柄、chunk 返回累计字节、commit 返回假路径。
 *
 * @param failOn - 该命令被调用时抛错（缺省不抛）。
 * @param failMessage - 命中 failOn 时的错误文本（缺省 E_IO）。
 * @returns 调用记录数组（共享引用，实时可读）。
 */
function installRecorderBridge(
    failOn?: string,
    failMessage = '[E_IO] recorder: forced failure'
): RecorderCall[] {
    const calls: RecorderCall[] = [];
    let total = 0;
    setInternals({
        transformCallback: () => 1,
        invoke: async (command: string, args?: Record<string, unknown>) => {
            const call: RecorderCall = {command, args: args ?? {}};
            calls.push(call);
            if (command === failOn) {
                throw new Error(failMessage);
            }
            if (command === 'project_export_begin') {
                total = 0;
                return 'handle-1';
            }
            if (command === 'project_export_chunk') {
                const decoded = base64ToBytes(String(call.args.dataBase64));
                total += decoded.byteLength;
                return total;
            }
            if (command === 'project_export_commit') {
                return '/mock/exports/final.sb3';
            }
            throw new Error(`recorder: unexpected command ${command}`);
        }
    });
    return calls;
}

test('exportBytes：小文件单块写完即提交', async () => {
    const calls = installRecorderBridge();
    const payload = new Uint8Array([1, 2, 3]);
    const path = await exportBytes('作品.sb3', payload);
    assert.equal(path, '/mock/exports/final.sb3');
    assert.deepEqual(
        calls.map(call => call.command),
        ['project_export_begin', 'project_export_chunk', 'project_export_commit']
    );
    assert.equal(calls[2].args.fileName, '作品.sb3');
    assert.deepEqual(base64ToBytes(String(calls[1].args.dataBase64)), payload);
});

test('exportBytes：超过 3MB 按 EXPORT_CHUNK_BYTES 分块且内容不丢', async () => {
    const calls = installRecorderBridge();
    const total = EXPORT_CHUNK_BYTES * 2 + 5;
    const payload = new Uint8Array(total);
    for (let index = 0; index < total; index++) {
        payload[index] = index % 251;
    }
    await exportBytes('大文件.sb3', payload);
    const chunks = calls.filter(call => call.command === 'project_export_chunk');
    assert.equal(chunks.length, 3);
    let offset = 0;
    for (const chunk of chunks) {
        const decoded = base64ToBytes(String(chunk.args.dataBase64));
        assert.ok(decoded.byteLength <= EXPORT_CHUNK_BYTES);
        assert.deepEqual(decoded, payload.subarray(offset, offset + decoded.byteLength));
        offset += decoded.byteLength;
    }
    assert.equal(offset, total);
});

test('exportBytes：失败时 discard 再抛原始错误', async () => {
    // chunk 失败 → begin、chunk、discard，commit 不出现
    const chunkFailure = installRecorderBridge('project_export_chunk');
    await assert.rejects(
        exportBytes('作品.sb3', new Uint8Array([1])),
        /\[E_IO\] recorder: forced failure/
    );
    assert.deepEqual(
        chunkFailure.map(call => call.command),
        ['project_export_begin', 'project_export_chunk', 'project_export_discard']
    );
    // commit 失败同样先 discard 再抛（payload 仍会先写完分块）
    const commitFailure = installRecorderBridge('project_export_commit');
    await assert.rejects(exportBytes('作品.sb3', new Uint8Array([1])));
    assert.deepEqual(
        commitFailure.map(call => call.command),
        [
            'project_export_begin',
            'project_export_chunk',
            'project_export_commit',
            'project_export_discard'
        ]
    );
});

test('exportBytes：空字节直接 begin + commit，不发 chunk', async () => {
    const calls = installRecorderBridge();
    await exportBytes('空文件.sb3', new Uint8Array(0));
    assert.deepEqual(
        calls.map(call => call.command),
        ['project_export_begin', 'project_export_commit']
    );
});

// ==================== C. exportBytesWithSaveDialog：保存框先于落盘 ====================

/**
 * 装一个带系统保存框语义的记录型假桥。
 *
 * @param saveFile - Save_file 命令的行为（返回路径或抛错）。
 * @returns 调用记录数组（共享引用，实时可读）。
 */
function installSaveRecorderBridge(saveFile: () => Promise<string>): RecorderCall[] {
    const calls: RecorderCall[] = [];
    let total = 0;
    setInternals({
        transformCallback: () => 1,
        invoke: async (command: string, args?: Record<string, unknown>) => {
            const call: RecorderCall = {command, args: args ?? {}};
            calls.push(call);
            if (command === 'save_file') {
                return await saveFile();
            }
            if (command === 'project_export_begin') {
                total = 0;
                return 'handle-1';
            }
            if (command === 'project_export_chunk') {
                total += base64ToBytes(String(call.args.dataBase64)).byteLength;
                return total;
            }
            if (command === 'project_export_commit') {
                return String(call.args.targetPath ?? '/mock/exports/final.sb3');
            }
            throw new Error(`recorder: unexpected command ${command}`);
        }
    });
    return calls;
}

test('exportBytesWithSaveDialog：先弹保存框再 begin/chunk/commit(targetPath)', async () => {
    const calls = installSaveRecorderBridge(async () => '/Users/me/Desktop/选定.tess');
    const stages: string[] = [];
    const delivery = await exportBytesWithSaveDialog(
        '作品.tess',
        new Uint8Array([7, 8]),
        '选择位置',
        stage => stages.push(stage)
    );
    assert.equal(delivery.path, '/Users/me/Desktop/选定.tess');
    assert.equal(delivery.fallback, false);
    // 时序：保存框 → begin → chunk → commit；commit 带保存框路径
    assert.deepEqual(
        calls.map(call => call.command),
        ['save_file', 'project_export_begin', 'project_export_chunk', 'project_export_commit']
    );
    assert.equal(calls[3].args.targetPath, '/Users/me/Desktop/选定.tess');
    // 阶段回调：等待保存框 → 写盘（busy 文案事件驱动）
    assert.deepEqual(stages, ['pick-location', 'writing']);
});

test('exportBytesWithSaveDialog：保存框取消 → 直接中止，不开导出会话', async () => {
    const calls = installSaveRecorderBridge(
        async () => await Promise.reject(new Error('[E_CANCELLED] 用户取消'))
    );
    await assert.rejects(
        exportBytesWithSaveDialog('作品.tess', new Uint8Array([1]), '选择位置'),
        /\[E_CANCELLED\]/
    );
    // 取消发生在 begin 之前：无需 discard，导出完全中止
    assert.deepEqual(
        calls.map(call => call.command),
        ['save_file']
    );
});

test('exportBytesWithSaveDialog：保存框 E_UNSUPPORTED → 回退库导出目录（无 targetPath）', async () => {
    const calls = installSaveRecorderBridge(
        async () => await Promise.reject(new Error('[E_UNSUPPORTED] 当前平台不支持保存对话框'))
    );
    const stages: string[] = [];
    const delivery = await exportBytesWithSaveDialog(
        '作品.tess',
        new Uint8Array([9, 9, 9]),
        '选择位置',
        stage => stages.push(stage)
    );
    // 回退链路与旧版一致：begin → chunk → commit(默认目录)，不带 targetPath
    assert.equal(delivery.path, '/mock/exports/final.sb3');
    assert.equal(delivery.fallback, true);
    assert.deepEqual(
        calls.map(call => call.command),
        ['save_file', 'project_export_begin', 'project_export_chunk', 'project_export_commit']
    );
    assert.equal(calls[3].args.targetPath, null);
    // busy 文案照常走「等待保存框 → 写盘」两段
    assert.deepEqual(stages, ['pick-location', 'writing']);
});

/**
 * 临时移除 Tauri 桥（模拟纯浏览器模式）。
 *
 * @returns 恢复函数。
 */
function withoutTauriHost(): () => void {
    const original = globals.__TAURI_INTERNALS__;
    setInternals(undefined);
    return () => setInternals(original);
}

test('openExternalWithFallback：宿主 E_UNSUPPORTED → 直接兜底，不依赖 window.open', async () => {
    const calls = installRecorderBridge('open_external', '[E_UNSUPPORTED] 当前平台不支持系统外链');
    const opened: string[] = [];
    const globalsForOpen = globalThis as unknown as {open?: unknown};
    const originalOpen = globalsForOpen.open;
    globalsForOpen.open = (url: string) => {
        opened.push(url);
        return {};
    };
    try {
        assert.equal(await openExternalWithFallback('https://example.com/a'), false);
        // 宿主模式不尝试新标签页：由调用方直接弹「复制链接」兜底
        assert.deepEqual(opened, []);
        assert.deepEqual(
            calls.map(call => call.command),
            ['open_external']
        );
    } finally {
        if (originalOpen === undefined) {
            delete globalsForOpen.open;
        } else {
            globalsForOpen.open = originalOpen;
        }
    }
});

test('openExternalWithFallback：宿主其它错误 → 仍降级新标签页（不校验返回值）', async () => {
    installRecorderBridge('open_external', '[E_PICKER_FAILED] 打开器启动失败');
    const opened: string[] = [];
    const globalsForOpen = globalThis as unknown as {open?: unknown};
    const originalOpen = globalsForOpen.open;
    globalsForOpen.open = (url: string) => {
        opened.push(url);
        return null;
    };
    try {
        assert.equal(await openExternalWithFallback('https://example.com/c'), true);
        assert.deepEqual(opened, ['https://example.com/c']);
    } finally {
        if (originalOpen === undefined) {
            delete globalsForOpen.open;
        } else {
            globalsForOpen.open = originalOpen;
        }
    }
});

test('openExternalWithFallback：纯浏览器模式 window.open 返回 null 视为成功', async () => {
    const restoreHost = withoutTauriHost();
    const opened: string[] = [];
    const globalsForOpen = globalThis as unknown as {open?: unknown};
    const originalOpen = globalsForOpen.open;
    globalsForOpen.open = (url: string) => {
        opened.push(url);
        return null;
    };
    try {
        assert.equal(await openExternalWithFallback('https://example.com/b'), true);
        assert.deepEqual(opened, ['https://example.com/b']);
    } finally {
        if (originalOpen === undefined) {
            delete globalsForOpen.open;
        } else {
            globalsForOpen.open = originalOpen;
        }
        restoreHost();
    }
});

test('openExternalWithFallback：纯浏览器模式 window.open 抛错 → 返回 false', async () => {
    const restoreHost = withoutTauriHost();
    const globalsForOpen = globalThis as unknown as {open?: unknown};
    const originalOpen = globalsForOpen.open;
    globalsForOpen.open = () => {
        throw new Error('popup blocked');
    };
    try {
        assert.equal(await openExternalWithFallback('https://example.com/d'), false);
    } finally {
        if (originalOpen === undefined) {
            delete globalsForOpen.open;
        } else {
            globalsForOpen.open = originalOpen;
        }
        restoreHost();
    }
});

// 鸿蒙文件桥的前端侧单测（纯 Node，不起浏览器）：
// A. 落盘位置展示：鸿蒙宿主返回的是系统选择器给的 URI（SDK 没有 URI→路径的
//    接口），展示时取文件名；桌面绝对路径原样展示；
// B. 导出链路：宿主给出的保存目标（鸿蒙为保存目标令牌）对前端是不透明串，
//    前端原样透传给 commit，不做路径解析；
// C. 出口纪律：文件桥的宿主地址与端口只允许出现在 apps/ui/src/platform，
//    前端其它位置不得出现回环地址 / 端口字面量。
//
// 放置位置：本目录是 test:unit 脚本里已登记的通配目录，新增单测放这里即可随
// pnpm test:unit 一起执行。

import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync, statSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {exportBytesWithSaveDialog, exportTargetLabel} from '../../apps/ui/src/platform/desktop.ts';
import {exportSavedMessage} from '../../apps/ui/src/library/export-dialog-model.ts';

// Tauri 的 invoke 读 window.__TAURI_INTERNALS__；Node 里让 window 指回 globalThis。
const globals = globalThis as {window?: unknown; __TAURI_INTERNALS__?: unknown};
globals.window = globalThis;

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// ==================== A. 落盘位置展示 ====================

test('exportTargetLabel：绝对路径原样返回（桌面不变）', () => {
    assert.equal(exportTargetLabel('/Users/me/Desktop/作品.tess'), '/Users/me/Desktop/作品.tess');
    assert.equal(exportTargetLabel('/mock/exports/final.sb3'), '/mock/exports/final.sb3');
    // Windows 盘符路径不是 URI。
    assert.equal(exportTargetLabel('C:\\Users\\me\\a.tess'), 'C:\\Users\\me\\a.tess');
});

test('exportTargetLabel：URI 取最后一段（鸿蒙选择器给的落盘位置）', () => {
    assert.equal(exportTargetLabel('file://docs/Users/public/Download/作品.tess'), '作品.tess');
    assert.equal(exportTargetLabel('datashare:///media/100/../files/作品.sb3'), '作品.sb3');
    // 百分号转义解码成可读文本。
    assert.equal(exportTargetLabel('file://docs/%E4%BD%9C%E5%93%81.tess'), '作品.tess');
    // 查询串与片段不参与文件名。
    assert.equal(exportTargetLabel('file://docs/a.tess?x=1'), 'a.tess');
});

test('exportTargetLabel：退化输入不抛错', () => {
    // 空串与纯 scheme 都按原样返回。
    assert.equal(exportTargetLabel(''), '');
    assert.equal(exportTargetLabel('file://'), 'file://');
    // 非法百分号转义按原样展示，不抛。
    assert.equal(exportTargetLabel('file://docs/100%.tess'), '100%.tess');
});

test('exportSavedMessage：鸿蒙 URI 展示文件名，不把 URI 串丢给用户', () => {
    const message = exportSavedMessage('UITEST-01', 'tess', 'file://docs/Download/UITEST-01.tess');
    assert.ok(message.includes('UITEST-01.tess'), message);
    assert.ok(!message.includes('file://'), message);
});

// ==================== B. 导出链路：保存目标不透明透传 ====================

/**
 * 挂一个记录型假宿主：save_file 回放给定结果，导出命令按固定语义回应。
 *
 * @param saveFileResult - Save_file 的返回值或抛出的错误。
 * @returns 调用记录数组（共享引用，实时可读）。
 */
function installRecorderBridge(saveFileResult: string | Error): Array<{
    command: string;
    args: Record<string, unknown>;
}> {
    const calls: Array<{command: string; args: Record<string, unknown>}> = [];
    Object.defineProperty(globals, '__TAURI_INTERNALS__', {
        value: {
            transformCallback: () => 1,
            invoke: async (command: string, args: Record<string, unknown> = {}) => {
                calls.push({command, args});
                if (command === 'save_file') {
                    if (saveFileResult instanceof Error) {
                        throw saveFileResult;
                    }
                    return saveFileResult;
                }
                if (command === 'project_export_begin') {
                    return 'handle-1';
                }
                if (command === 'project_export_chunk') {
                    return 1;
                }
                if (command === 'project_export_commit') {
                    return String(args.targetPath ?? '/mock/exports/final.sb3');
                }
                throw new Error(`recorder: unexpected command ${command}`);
            }
        },
        configurable: true,
        writable: true
    });
    return calls;
}

test('导出链路：宿主给的保存目标原样透传给 commit（鸿蒙令牌不被前端解析）', async () => {
    const token = 'ohos-save://S1';
    const calls = installRecorderBridge(token);
    const delivery = await exportBytesWithSaveDialog(
        '作品.tess',
        new Uint8Array([1, 2]),
        '选择位置'
    );
    // 前端不解析目标串：原样交给宿主，由宿主决定怎么落盘。
    const commit = calls.find(call => call.command === 'project_export_commit');
    assert.ok(commit, '应有 commit 调用');
    assert.equal(commit?.args.targetPath, token);
    // 交付结果保留宿主回的位置标识（鸿蒙为 URI）。
    assert.equal(delivery.path, token);
    assert.equal(delivery.fallback, false);
});

test('导出链路：宿主报不支持时仍回退作品库导出目录', async () => {
    const calls = installRecorderBridge(new Error('[E_UNSUPPORTED] 当前平台不支持保存对话框'));
    const delivery = await exportBytesWithSaveDialog('作品.tess', new Uint8Array([1]), '选择位置');
    assert.equal(delivery.fallback, true);
    const commit = calls.find(call => call.command === 'project_export_commit');
    assert.equal(commit?.args.targetPath, null);
});

// ==================== C. 出口纪律 ====================

/**
 * 递归收集目录下的源码文件。
 *
 * @param dir - 目录绝对路径。
 * @returns 文件绝对路径列表。
 */
function collectSourceFiles(dir: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = path.join(dir, entry);
        if (statSync(full).isDirectory()) {
            found.push(...collectSourceFiles(full));
        } else if (/\.(ts|vue|scss|css)$/.test(entry)) {
            found.push(full);
        }
    }
    return found;
}

test('出口纪律：回环地址与文件桥端口不出现在 apps/ui/src/platform 之外', () => {
    const platformDir = path.join(REPO_ROOT, 'apps/ui/src/platform');
    const offenders: string[] = [];
    for (const file of collectSourceFiles(path.join(REPO_ROOT, 'apps/ui/src'))) {
        if (file.startsWith(platformDir)) {
            continue;
        }
        const text = readFileSync(file, 'utf8');
        if (text.includes('127.0.0.1') || text.includes('20114')) {
            offenders.push(path.relative(REPO_ROOT, file));
        }
    }
    assert.deepEqual(offenders, []);
});

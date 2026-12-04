// 设备侧蓝牙权限判定契约测试（apps/ohos/entry/src/main/ets/ble/BleTcpBridge.ets）。
//
// ArkTS 没法被 node:test 编译，所以这里做源码文本契约检查，锁住两个已经踩过
// 的坑：
//   1. 不先查自身权限状态就无条件 requestPermissionsFromUser → 拒绝后再次
//      扫描又弹一次框（「拒绝后不重复弹框」完全依赖 OS 的弹框节流行为）；
//   2. `authResults.every(...)` 对空数组返回 true → 未授权被误判成已授权。
//
// 同时守住宿主侧依赖的错误文本：`core/src/host/link/ohos.rs` 按
// `permission denied` 标记把桥错误分类成 `E_NO_AUTH`，改文本就会破坏分流。

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

// 仓库根目录（tests/platform/ 的上两级）。
const REPO_ROOT = join(import.meta.dirname ?? '.', '..', '..');

// 设备侧 BLE 桥源码。
const BRIDGE_PATH = join(REPO_ROOT, 'apps/ohos/entry/src/main/ets/ble/BleTcpBridge.ets');

// 桥源码全文。
const source = readFileSync(BRIDGE_PATH, 'utf8');

/**
 * 截出 `ensureBlePermission` 的函数体（不含函数外的内容）。
 *
 * @returns 函数体文本。
 */
function ensureBlePermissionBody(): string {
    const start = source.indexOf('async function ensureBlePermission');
    assert.notEqual(start, -1, '应能找到 ensureBlePermission');
    const end = source.indexOf('\n}\n', start);
    assert.notEqual(end, -1, '应能找到 ensureBlePermission 的结尾');
    return source.slice(start, end);
}

test('蓝牙权限：先查自身权限状态，再决定要不要弹框', () => {
    const body = ensureBlePermissionBody();
    assert.ok(body.includes('getSelfPermissionStatus'), '必须先读自身权限状态');
    const queryAt = body.indexOf('getSelfPermissionStatus');
    const requestAt = body.indexOf('requestPermissionsFromUser');
    assert.ok(queryAt >= 0 && requestAt > queryAt, '查询状态必须早于申请弹框');
});

test('蓝牙权限：只有 NOT_DETERMINED 才弹框（拒绝/无效/受限直接拒）', () => {
    const body = ensureBlePermissionBody();
    assert.ok(body.includes('PERMISSION_STATUS_GRANTED'), '已授权要直接放行');
    assert.ok(body.includes('PERMISSION_STATUS_NOT_DETERMINED'), '未询问过才弹框');
    // 非 NOT_DETERMINED 的分支必须直接返回拒绝，不能落到弹框路径。
    assert.ok(
        /status !== PERMISSION_STATUS_NOT_DETERMINED[\s\S]{0,200}return false/.test(body),
        'DENIED / INVALID / RESTRICTED 必须不弹框直接拒绝'
    );
    assert.ok(body.includes('if (needPrompt)'), '弹框必须被 needPrompt 闸门包住');
});

test('蓝牙权限：空 authResults 按未授权处理（[].every() 是陷阱）', () => {
    const body = ensureBlePermissionBody();
    assert.ok(
        body.includes('authResults.length > 0'),
        '空数组必须按未授权处理，不能让 every() 直接返回 true'
    );
    assert.ok(
        !/authResults\.every\(status => status === 0\)/.test(body),
        '不得出现无长度守卫的 every() 写法'
    );
});

test('蓝牙权限：宿主侧依赖的错误文本与日志保持不变', () => {
    const body = ensureBlePermissionBody();
    assert.ok(
        body.includes("log('bluetooth permission denied by user')"),
        '拒绝日志文本不能变（宿主侧按标记分类）'
    );
    assert.ok(body.includes('bluetooth permission request failed'), '申请异常日志文本不能变');
    // 桥回给客户端的错误文本：宿主按 `permission denied` 子串分类成 E_NO_AUTH。
    assert.ok(
        source.includes("error: 'bluetooth permission denied'"),
        '桥错误文本必须保留 `permission denied` 标记'
    );
});

test('蓝牙权限：授权后缓存，重复扫描不再走状态查询', () => {
    const body = ensureBlePermissionBody();
    assert.ok(body.includes('blePermissionGranted'), '授权结果必须缓存');
    assert.ok(body.includes('if (blePermissionGranted) return true;'), '已授权直接放行');
});

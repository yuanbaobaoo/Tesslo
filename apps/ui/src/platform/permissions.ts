// 设备权限申请：媒体能力（麦克风 / 相机）先经宿主系统授权框，再交给浏览器。
//
// 鸿蒙 ArkWeb 的 WebView 权限回调必须由宿主显式表态，否则 `getUserMedia` 抛
// `NotAllowedError`，且拒绝后权限态被钉成 denied（ArkWeb 没有清理媒体权限
// 存储的 API，只能卸载重装）。因此调用顺序必须是「先申请系统权限 → 再调
// `getUserMedia`」，未拿到授权时不得碰 `getUserMedia`。
//
// 宿主契约（`device_permission_request`）：
//   入参 `{scope: 'microphone' | 'camera'}`
//   返回 `{granted: boolean, prompted: boolean}`（prompted = 本次是否弹了系统框）
//   错误码（实际产出范围）：
//     `E_UNSUPPORTED`——非鸿蒙平台（桌面壳）不支持；
//     `E_INVALID`——`scope` 不是 `microphone` / `camera`；
//     `E_IO`——鸿蒙通道不可用或等待系统授权框超时（60 秒）。
//   宿主不会产出其它码；出现未知码时按「宿主侧没给出可用结论」处理（可重试）。

import {invoke} from '@tauri-apps/api/core';

import {isTauriHost} from './desktop.ts';
import {parsePlatformErrorCode} from './errors.ts';

/**
 * 可申请的设备权限范围。
 */
export type PermissionScope = 'microphone' | 'camera';

/**
 * 权限申请结果。
 */
export interface PermissionOutcome {
    /**
     * 是否已获授权。
     */
    readonly granted: boolean;
    /**
     * 本次申请是否弹出了系统授权框（未弹框 = 之前已拒绝过）。
     */
    readonly prompted: boolean;
}

/**
 * 媒体失败分类：把宿主稳定码与 `getUserMedia` 的 `err.name` 统一成一档， 供界面给出可操作提示与恢复动作。
 */
export type MediaFailure =
    /**
     * 权限未开启（去系统设置开启后可重试）。
     */
    | 'permission'
    /**
     * 当前设备 / 宿主不支持该能力（重试无用）。
     */
    | 'unsupported'
    /**
     * 宿主通信异常（可重试）。
     */
    | 'host'
    /**
     * 未检测到可用麦克风（插入设备后可重试）。
     */
    | 'no-device'
    /**
     * 麦克风被其它应用占用或不可用（可重试）。
     */
    | 'occupied'
    /**
     * 非安全上下文（页面不在 https / localhost 下）。
     */
    | 'insecure'
    /**
     * 其它未分类失败（可重试）。
     */
    | 'unknown';

/**
 * 把宿主返回值收敛成权限结果；形状非法时按「未授权」处理。
 *
 * @param raw - 宿主 `device_permission_request` 的返回值。
 * @returns 权限结果。
 */
function normalizeOutcome(raw: unknown): PermissionOutcome {
    if (typeof raw !== 'object' || raw === null) {
        return {granted: false, prompted: false};
    }
    const record = raw as {granted?: unknown; prompted?: unknown};
    return {granted: record.granted === true, prompted: record.prompted === true};
}

/**
 * 取异常的错误名（DOMException 的 `name` 才是媒体 API 的分类依据）。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 错误名；取不到时为空串。
 */
function errorName(cause: unknown): string {
    if (typeof cause === 'string') {
        return cause;
    }
    if (typeof cause === 'object' && cause !== null) {
        const name = (cause as {name?: unknown}).name;
        if (typeof name === 'string') {
            return name;
        }
    }
    return '';
}

/**
 * 把宿主稳定码归类成媒体失败。
 *
 * @param code - 宿主稳定错误码。
 * @returns 失败分类。
 */
function classifyPlatformCode(code: string): MediaFailure {
    if (code === 'E_NO_AUTH') {
        return 'permission';
    }
    if (code === 'E_UNSUPPORTED') {
        return 'unsupported';
    }
    // E_IO / E_INVALID 等都属「宿主侧没给出可用结论」，按可重试处理。
    return 'host';
}

/**
 * 把 `getUserMedia` 的错误名归类成媒体失败。
 *
 * @param name - 错误名（如 `NotAllowedError`）。
 * @returns 失败分类。
 */
function classifyErrorName(name: string): MediaFailure {
    switch (name) {
        case 'NotAllowedError':
        case 'PermissionDeniedError':
            return 'permission';
        case 'NotFoundError':
        case 'DevicesNotFoundError':
        case 'OverconstrainedError':
        case 'ConstraintNotSatisfiedError':
            return 'no-device';
        case 'NotReadableError':
        case 'TrackStartError':
        case 'AbortError':
            return 'occupied';
        case 'SecurityError':
            return 'insecure';
        case 'NotSupportedError':
            return 'unsupported';
        default:
            return 'unknown';
    }
}

/**
 * 申请设备权限（麦克风 / 相机）。
 *
 * 纯浏览器与桌面壳不在这里干预：浏览器自己会弹授权框，桌面壳也没有系统权限桥（宿主回 `E_UNSUPPORTED`），两种情况都按「交给浏览器」处理，不弹错误提示。
 *
 * @param scope - 权限范围。
 * @returns 权限结果；宿主通信异常（如 `E_IO`）以异常抛出，由调用方分类。
 */
export async function ensurePermission(scope: PermissionScope): Promise<PermissionOutcome> {
    // 没有宿主能力可调：浏览器自己弹框，前端不干预。
    if (!isTauriHost()) {
        return {granted: true, prompted: false};
    }
    try {
        const raw = await invoke<unknown>('device_permission_request', {scope});
        return normalizeOutcome(raw);
    } catch (cause) {
        // 桌面壳没有系统权限桥：宿主明确不支持，交给浏览器自己弹框，不算错误。
        if (parsePlatformErrorCode(cause) === 'E_UNSUPPORTED') {
            return {granted: true, prompted: false};
        }
        throw cause;
    }
}

/**
 * 归类媒体失败：宿主稳定码优先，其次看 `getUserMedia` 的错误名。
 *
 * 桌面壳的 `E_UNSUPPORTED` 由 `ensurePermission` 先一步吞掉（交给浏览器自弹框），不会流到这里；因此这里的 `unsupported`
 * 指「宿主明确不支持且非桌面」。
 *
 * @param cause - 任意捕获到的异常。
 * @returns 失败分类。
 */
export function classifyMediaError(cause: unknown): MediaFailure {
    const code = parsePlatformErrorCode(cause);
    if (code !== null) {
        return classifyPlatformCode(code);
    }
    return classifyErrorName(errorName(cause));
}

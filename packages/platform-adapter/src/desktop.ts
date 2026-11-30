// 桌面（Tauri）平台的壳服务出口：组件不直接 import Tauri API（规范 §10.2），
// 一律经本模块。当前只做启动握手，素材与项目服务在 D1/D2 迁入。
import {invoke} from '@tauri-apps/api/core';

// 宿主握手结果（与 apps/desktop 的 `host_info` 命令同形）
export interface HostInfo {
    readonly name: string;
    readonly version: string;
    readonly protocol: number;
}

/**
 * 判断当前是否运行在 Tauri 壳里。
 *
 * @returns Tauri 注入了内部桥时为 true。
 */
export function isTauriHost(): boolean {
    return (globalThis as {__TAURI_INTERNALS__?: unknown}).__TAURI_INTERNALS__ !== undefined;
}

/**
 * 读取宿主信息。
 *
 * @returns 宿主名称、版本与壳协议版本。
 */
export async function hostInfo(): Promise<HostInfo> {
    return await invoke<HostInfo>('host_info');
}

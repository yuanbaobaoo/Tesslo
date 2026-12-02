// 桌面（Tauri）平台的壳服务出口：组件不直接 import Tauri API（adapter 是唯一出口），
// 一律经本模块。当前只做启动握手，素材与项目服务在 D1/D2 迁入。
import {invoke} from '@tauri-apps/api/core';

import {platformError} from './errors.ts';

// 宿主握手结果（与 Tauri 壳 apps/src 的 `host_info` 命令同形）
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

/**
 * 项目摘要（与 Rust `ProjectSummary` 同形）。
 */
export interface DesktopProjectSummary {
    readonly id: string;
    readonly name: string;
    readonly updatedAt: string;
    readonly location: string;
    readonly missing: boolean;
    readonly favorite: boolean;
    readonly thumbnail?: string | null;
    /**
     * 角色数（targets 去舞台；工程缺失时缺省，列表页"N 个角色"用）。
     */
    readonly spriteCount?: number | null;
}

/**
 * 项目元数据（`tesslo.json`）。
 */
export interface DesktopProjectMeta {
    readonly formatVersion: number;
    readonly projectId: string;
    readonly name: string;
    readonly createdAt: string;
    readonly updatedAt: string;
    readonly thumbnail?: string | null;
    readonly author?: string;
    /**
     * 操作说明（详情页"说明"tab；旧项目缺省）。
     */
    readonly instructions?: string | null;
    /**
     * 是否点赞（本地状态）。
     */
    readonly liked?: boolean;
    /**
     * 本地浏览计数。
     */
    readonly views?: number;
    /**
     * 母项目 ID（由复制而来；原创作品缺省）。
     */
    readonly remixOf?: string | null;
    /**
     * 由本作品复制（改编）出的作品数。
     */
    readonly remixCount?: number;
}

/**
 * 读到的工程内容（不含素材字节）。
 */
export interface DesktopProjectBundle {
    readonly meta: DesktopProjectMeta;
    readonly project: Record<string, unknown>;
}

/**
 * 快照条目。
 */
/**
 * 发现到的 BLE 外设。
 */
export interface LinkDevice {
    /**
     * 平台外设 ID。
     */
    readonly peripheralId: string;
    /**
     * 广播名。
     */
    readonly name: string;
    /**
     * 信号强度。
     */
    readonly rssi?: number;
}

export interface DesktopProjectSnapshot {
    readonly id: string;
    readonly updatedAt: string;
}

/**
 * 桌面壳的项目库能力（UI 唯一入口）。
 */
export interface DesktopProjectHost {
    storageRoot(): Promise<string>;
    list(): Promise<DesktopProjectSummary[]>;
    create(name: string, project: Record<string, unknown>): Promise<DesktopProjectSummary>;
    read(id: string): Promise<DesktopProjectBundle>;
    save(
        id: string,
        project: Record<string, unknown>,
        thumbnail?: string | null
    ): Promise<DesktopProjectSummary>;
    asset(id: string, md5ext: string): Promise<ArrayBuffer>;
    writeAsset(id: string, md5ext: string, bytes: ArrayBuffer): Promise<void>;
    assets(id: string): Promise<string[]>;
    rename(id: string, name: string): Promise<DesktopProjectSummary>;
    duplicate(id: string, name: string): Promise<DesktopProjectSummary>;
    remove(id: string): Promise<void>;
    setFavorite(id: string, favorite: boolean): Promise<DesktopProjectSummary>;
    setLiked(id: string, liked: boolean): Promise<DesktopProjectMeta>;
    recordView(id: string): Promise<DesktopProjectMeta>;
    meta(id: string): Promise<DesktopProjectMeta>;
    snapshots(id: string): Promise<DesktopProjectSnapshot[]>;
    readSnapshot(id: string, snapshot: string): Promise<Record<string, unknown>>;
    exportSb3(id: string, bytes: ArrayBuffer): Promise<string>;
    exportHtml(id: string, html: string): Promise<string>;
    discoverLinkDevices(prefix?: string): Promise<LinkDevice[]>;
    connectLinkDevice(peripheralId: string): Promise<Record<string, string[]>>;
}

/**
 * 没有 Tauri 桥时给统一错误，避免 UI 分支散落。
 *
 * @returns 永不停息的 Promise。
 */
const unsupported = (): never => {
    throw platformError('E_UNSUPPORTED', '当前不在 Tauri 壳里');
};

/**
 * 把 ArrayBuffer 转成 base64（分块，避免大数组展开爆栈）。
 *
 * @param bytes - 字节。
 * @returns Base64 文本。
 */
const toBase64 = (bytes: ArrayBuffer): string => {
    const view = new Uint8Array(bytes);
    const chunks: string[] = [];
    const size = 0x8000;
    for (let offset = 0; offset < view.length; offset += size) {
        chunks.push(String.fromCharCode(...view.subarray(offset, offset + size)));
    }
    return btoa(chunks.join(''));
};

/**
 * Tauri 壳的项目库实现。
 */
export const desktopProjects: DesktopProjectHost = {
    storageRoot: async () => {
        if (!isTauriHost()) return unsupported();
        return await invoke<string>('storage_root');
    },
    list: async () => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary[]>('project_list');
    },
    create: async (name, project) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_create', {name, project});
    },
    read: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectBundle>('project_read', {id});
    },
    save: async (id, project, thumbnail) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_save', {
            id,
            project,
            thumbnail: thumbnail ?? null
        });
    },
    asset: async (id, md5ext) => {
        if (!isTauriHost()) return unsupported();
        const raw = await invoke<ArrayBuffer | number[]>('project_asset', {id, md5ext});
        if (raw instanceof ArrayBuffer) {
            return raw;
        }
        return new Uint8Array(raw).buffer;
    },
    writeAsset: async (id, md5ext, bytes) => {
        if (!isTauriHost()) return unsupported();
        await invoke('project_write_asset', {id, md5ext, bytesBase64: toBase64(bytes)});
    },
    assets: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<string[]>('project_assets', {id});
    },
    rename: async (id, name) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_rename', {id, name});
    },
    duplicate: async (id, name) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_duplicate', {id, name});
    },
    remove: async id => {
        if (!isTauriHost()) return unsupported();
        await invoke('project_delete', {id});
    },
    setFavorite: async (id, favorite) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSummary>('project_set_favorite', {id, favorite});
    },
    setLiked: async (id, liked) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectMeta>('project_set_liked', {id, liked});
    },
    recordView: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectMeta>('project_record_view', {id});
    },
    meta: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectMeta>('project_meta', {id});
    },
    snapshots: async id => {
        if (!isTauriHost()) return unsupported();
        return await invoke<DesktopProjectSnapshot[]>('project_snapshots', {id});
    },
    readSnapshot: async (id, snapshot) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<Record<string, unknown>>('project_snapshot_read', {id, snapshot});
    },
    exportSb3: async (id, bytes) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<string>('project_export_sb3', {id, bytesBase64: toBase64(bytes)});
    },
    exportHtml: async (id, html) => {
        if (!isTauriHost()) return unsupported();
        return await invoke<string>('project_export_html', {id, html});
    },
    discoverLinkDevices: async prefix => {
        if (!isTauriHost()) return unsupported();
        const result = await invoke<{peripherals: LinkDevice[]}>('link_discover', {
            prefix: prefix ?? null
        });
        return result.peripherals;
    },
    connectLinkDevice: async peripheralId => {
        if (!isTauriHost()) return unsupported();
        const result = await invoke<{services: Record<string, string[]>}>('link_connect', {
            peripheralId
        });
        return result.services;
    }
};

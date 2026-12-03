// 偏好层：宿主 prefs.json 与浏览器 localStorage 的统一读写。
//
// 鸿蒙 dev 包的 WebView 关闭了 localStorage（`domStorageAccess` 默认 false 且
// 无字段可配），语言 / 颜色模式 / 触屏档位会随重启丢失。宿主模式下偏好全量
// 落在 `<应用数据目录>/prefs.json`；浏览器模式仍用 localStorage，行为不变。
// 启动时先水合（宿主优先，本地只补宿主没有的键），模块加载期的同步读取则
// 回退 localStorage，保证首屏不闪默认主题。

import {invoke} from '@tauri-apps/api/core';

import {isTauriHost} from './desktop.ts';

// 宿主写失败时的诊断前缀（只记录，不影响界面）。
const PREFS_WARN_PREFIX = '[prefs]';

/**
 * 偏好键值映射（键与值都是字符串；宿主 prefs.json 同形）。
 */
export type PreferenceMap = Record<string, string>;

/**
 * 本地存储桥：浏览器 localStorage 或测试替身。
 */
export interface PreferenceStorage {
    /**
     * 读取全部已有键值（启动迁移用）。
     */
    entries(): PreferenceMap;
    /**
     * 读取单个键；不存在或不可用时为 null。
     */
    get(key: string): string | null;
    /**
     * 写入单个键；失败按尽力而为处理。
     */
    set(key: string, value: string): void;
    /**
     * 删除单个键；失败按尽力而为处理。
     */
    remove(key: string): void;
}

/**
 * 宿主偏好桥：Tauri command 或测试替身。
 */
export interface PreferenceHostBridge {
    /**
     * 当前是否运行在宿主里。
     */
    available(): boolean;
    /**
     * 读取宿主偏好；没有文件时为 null。
     */
    read(): Promise<unknown>;
    /**
     * 全量写入宿主偏好。
     */
    write(prefs: PreferenceMap): Promise<void>;
}

/**
 * 偏好层实例（生产用模块级单例；测试可注入独立依赖）。
 */
export interface PreferenceLayer {
    /**
     * 启动水合：宿主偏好优先，再用本地存储补齐宿主没有的键（迁移旧数据）。
     */
    hydrate(): Promise<void>;
    /**
     * 同步读取偏好缓存；缺失时回退本地存储。
     */
    get(key: string): string;
    /**
     * 写入偏好：更新缓存 + 尽力写本地存储 + 宿主模式下全量写回。
     */
    set(key: string, value: string): void;
    /**
     * 删除偏好（「未设置」语义，如触屏 auto 档）。
     */
    remove(key: string): void;
    /**
     * 当前全量映射快照（宿主写入用）。
     */
    snapshot(): PreferenceMap;
}

/**
 * 偏好层依赖；缺省用浏览器 localStorage 与当前宿主。
 */
export interface PreferenceLayerOptions {
    storage?: PreferenceStorage;
    host?: PreferenceHostBridge;
}

/**
 * 把宿主返回值收敛成字符串映射；非法形状或非字符串值按忽略处理。
 *
 * @param raw - 宿主 `prefs_read` 的返回值。
 * @returns 只含字符串值的新映射。
 */
function normalizePreferenceMap(raw: unknown): PreferenceMap {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
        return {};
    }
    const output: PreferenceMap = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
        if (typeof value === 'string') {
            output[key] = value;
        }
    }
    return output;
}

/**
 * 合并宿主与本地偏好：宿主是上次写入的全量事实源，本地只补宿主没有的键。
 *
 * @param hostPrefs - 宿主偏好。
 * @param localPrefs - 本地存储偏好。
 * @returns 合并后的映射（冲突时宿主优先）。
 */
function mergePreferences(hostPrefs: PreferenceMap, localPrefs: PreferenceMap): PreferenceMap {
    return {...localPrefs, ...hostPrefs};
}

/**
 * 判断本地存储里是否有宿主没有的键（需要迁移回宿主）。
 *
 * @param hostPrefs - 宿主偏好。
 * @param localPrefs - 本地存储偏好。
 * @returns 存在待迁移键时为 true。
 */
function hasLocalOnlyKeys(hostPrefs: PreferenceMap, localPrefs: PreferenceMap): boolean {
    return Object.keys(localPrefs).some(key => !Object.hasOwn(hostPrefs, key));
}

/**
 * 浏览器 localStorage 实现：每次访问都做可用性兜底。
 *
 * @returns 本地存储桥。
 */
function createBrowserStorage(): PreferenceStorage {
    return {
        entries: () => {
            const output: PreferenceMap = {};
            if (typeof window === 'undefined') {
                return output;
            }
            try {
                const local = window.localStorage;
                for (let index = 0; index < local.length; index += 1) {
                    const key = local.key(index);
                    if (key === null) {
                        continue;
                    }
                    const value = local.getItem(key);
                    if (value !== null) {
                        output[key] = value;
                    }
                }
            } catch {
                // 隐私模式 / 鸿蒙 ArkWeb：localStorage 不可用时没有可迁移数据。
            }
            return output;
        },
        get: key => {
            if (typeof window === 'undefined') {
                return null;
            }
            try {
                return window.localStorage.getItem(key);
            } catch {
                // 存储不可用按未设置处理。
                return null;
            }
        },
        set: (key, value) => {
            if (typeof window === 'undefined') {
                return;
            }
            try {
                window.localStorage.setItem(key, value);
            } catch {
                // 写失败只丢失本地副本，宿主偏好仍是事实源。
            }
        },
        remove: key => {
            if (typeof window === 'undefined') {
                return;
            }
            try {
                window.localStorage.removeItem(key);
            } catch {
                // 删除失败不影响内存缓存与宿主写入。
            }
        }
    };
}

/**
 * Tauri 宿主实现：经 `prefs_read` / `prefs_write` 读写 prefs.json。
 *
 * @returns 宿主偏好桥。
 */
function createTauriHostBridge(): PreferenceHostBridge {
    return {
        available: () => isTauriHost(),
        read: async () => await invoke<unknown>('prefs_read'),
        write: async prefs => {
            await invoke('prefs_write', {prefs});
        }
    };
}

/**
 * 创建偏好层（内存缓存 + 本地存储 + 宿主桥）。
 *
 * @param options - 依赖注入；缺省用浏览器与 Tauri 实现。
 * @returns 偏好层实例。
 */
export function createPreferenceLayer(options: PreferenceLayerOptions = {}): PreferenceLayer {
    const storage = options.storage ?? createBrowserStorage();
    const host = options.host ?? createTauriHostBridge();
    const cache = new Map<string, string>();
    // 宿主写入串行化：连续切换偏好时后一次快照不会先落盘被前一次覆盖。
    let hostWriteChain: Promise<void> = Promise.resolve();

    /**
     * 把一次全量写入排进宿主队列。
     *
     * @param prefs - 调用时刻的全量快照。
     * @returns 本次写入的完成信号（失败也只在调用方处理）。
     */
    function enqueueHostWrite(prefs: PreferenceMap): Promise<void> {
        const next = hostWriteChain.then(async () => {
            await host.write(prefs);
        });
        // 队列本身吞掉失败，避免一次写失败阻断后续写入。
        hostWriteChain = next.catch(() => {});
        return next;
    }

    /**
     * 用映射整体替换内存缓存。
     *
     * @param prefs - 新的全量偏好。
     */
    function replaceCache(prefs: PreferenceMap): void {
        cache.clear();
        for (const [key, value] of Object.entries(prefs)) {
            cache.set(key, value);
        }
    }

    /**
     * 当前缓存快照。
     *
     * @returns 全量字符串映射。
     */
    function snapshot(): PreferenceMap {
        return Object.fromEntries(cache);
    }

    /**
     * 宿主模式下把全量缓存写回；失败只记录，不影响界面。
     */
    function persistHost(): void {
        if (!host.available()) {
            return;
        }
        // 不等待写盘：偏好是尽力持久化，界面操作不能被慢磁盘阻塞。
        void enqueueHostWrite(snapshot()).catch(cause => {
            console.warn(`${PREFS_WARN_PREFIX} 写入宿主偏好失败`, cause);
        });
    }

    async function hydrate(): Promise<void> {
        const localPrefs = storage.entries();
        if (!host.available()) {
            replaceCache(localPrefs);
            return;
        }
        try {
            const hostPrefs = normalizePreferenceMap(await host.read());
            const merged = mergePreferences(hostPrefs, localPrefs);
            replaceCache(merged);
            if (hasLocalOnlyKeys(hostPrefs, localPrefs)) {
                // 旧版本只写过 localStorage：合并后写回宿主，完成迁移。
                try {
                    await enqueueHostWrite(merged);
                } catch (cause) {
                    console.warn(`${PREFS_WARN_PREFIX} 迁移本地偏好到宿主失败`, cause);
                }
            }
        } catch (cause) {
            // 宿主不可读时退回本地存储：启动继续，偏好按旧数据或默认值呈现。
            replaceCache(localPrefs);
            console.warn(`${PREFS_WARN_PREFIX} 读取宿主偏好失败，已降级为本地缓存`, cause);
        }
    }

    function get(key: string): string {
        const cached = cache.get(key);
        if (cached !== undefined) {
            return cached;
        }
        // 水合前（模块加载期）也能读到浏览器偏好；宿主模式下存储不可用则为空。
        const local = storage.get(key);
        if (local !== null) {
            cache.set(key, local);
            return local;
        }
        return '';
    }

    function set(key: string, value: string): void {
        cache.set(key, value);
        storage.set(key, value);
        persistHost();
    }

    function remove(key: string): void {
        cache.delete(key);
        storage.remove(key);
        persistHost();
    }

    return {hydrate, get, set, remove, snapshot};
}

// 生产单例：模块加载时创建，窗口 / 宿主可用性在每次调用时判断。
const _defaultLayer = createPreferenceLayer();

/**
 * 启动水合偏好：宿主模式读 prefs.json，浏览器模式读 localStorage。
 *
 * 任何失败都在内部降级，不会阻塞应用启动。
 */
export async function hydratePreferences(): Promise<void> {
    await _defaultLayer.hydrate();
}

/**
 * 同步读取偏好（优先内存缓存，缺失时回退 localStorage）。
 *
 * @param key - 偏好键。
 * @returns 偏好值；未设置或不可读时为空串。
 */
export function getPreference(key: string): string {
    return _defaultLayer.get(key);
}

/**
 * 写入偏好并尽力持久化（宿主模式全量写回 prefs.json）。
 *
 * @param key - 偏好键。
 * @param value - 偏好值。
 */
export function setPreference(key: string, value: string): void {
    _defaultLayer.set(key, value);
}

/**
 * 删除偏好并尽力持久化。
 *
 * @param key - 偏好键。
 */
export function removePreference(key: string): void {
    _defaultLayer.remove(key);
}

/**
 * 当前全量偏好快照（诊断与测试用）。
 *
 * @returns 全量字符串映射。
 */
export function preferenceSnapshot(): PreferenceMap {
    return _defaultLayer.snapshot();
}

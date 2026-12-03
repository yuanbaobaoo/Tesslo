// 触屏模式运行时开关（N2-A §9.3）：所有触屏交互改动挂在本开关后，可整体摘除。
// 解析顺序：`?touch=on|off`（URL）> 偏好层 `tesslo.touch`（宿主 prefs.json，
// 浏览器回退 localStorage；on/off/auto）> 媒体查询
// `(hover: none) and (pointer: coarse)`。
// 开关关闭时一切与鼠标现状一致：所有触屏新样式挂 `.editor--touch` 根类，
// 所有触屏逻辑先判断本开关。本模块不碰 Vue 组件之外的 DOM，纯函数可被 node:test 直接引用。

import {computed, ref, type ComputedRef} from 'vue';

import {getPreference, removePreference, setPreference} from '../../platform/prefs.ts';

// URL 查询参数键（?touch=on|off）
const TOUCH_QUERY_KEY = 'touch';
// 偏好键（与 tesslo.locale 同前缀约定；宿主 prefs.json 与 localStorage 共用）
const TOUCH_STORAGE_KEY = 'tesslo.touch';
// 触屏判定媒体查询：无悬停能力 + 粗指针（手指/触控笔）
const TOUCH_MEDIA_QUERY = '(hover: none) and (pointer: coarse)';
// 开关字符串取值（魔法字符串集中抽常量）
const TOUCH_ON = 'on';
const TOUCH_OFF = 'off';
const TOUCH_AUTO = 'auto';
// 同标签页内的开关变更通知（storage 事件只在跨标签页触发）
const TOUCH_CHANGE_EVENT = 'tesslo:touch-change';

/**
 * 触屏开关的手动档位。
 */
export type TouchModeSetting = typeof TOUCH_AUTO | typeof TOUCH_ON | typeof TOUCH_OFF;

/**
 * 把 URL/存储里的原始字符串解析成档位；非法或缺省返回 null（交给下一优先级）。
 *
 * @param raw - 原始字符串（可能为 null/undefined）。
 * @returns 合法档位；无法解析为 null。
 */
export function parseTouchSetting(raw: string | null | undefined): TouchModeSetting | null {
    if (raw === TOUCH_ON || raw === TOUCH_OFF || raw === TOUCH_AUTO) {
        return raw;
    }
    return null;
}

/**
 * 从 URL 查询串解析触屏档位（取第一个 `touch` 参数）。
 *
 * @param search - URL 查询串（含或不含开头 `?` 均可）。
 * @returns 合法档位；无参数或非法为 null。
 */
export function readTouchQuery(search: string): TouchModeSetting | null {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    return parseTouchSetting(params.get(TOUCH_QUERY_KEY));
}

/**
 * 按优先级合成最终开关：URL 档 > 存储档 > 媒体查询。 媒体查询为 null 表示环境不可判定（如 node 测试），按关闭处理。
 *
 * @param querySetting - URL 档（null = 未指定）。
 * @param storedSetting - 存储档（null = 未指定）。
 * @param mediaMatches - 媒体查询结果；null = 不可判定。
 * @returns 触屏模式是否开启。
 */
export function resolveTouchEnabled(
    querySetting: TouchModeSetting | null,
    storedSetting: TouchModeSetting | null,
    mediaMatches: boolean | null
): boolean {
    const setting = querySetting ?? storedSetting;
    if (setting === TOUCH_ON) {
        return true;
    }
    if (setting === TOUCH_OFF) {
        return false;
    }
    return mediaMatches === true;
}

// 当前 URL 查询串；无 window（node 测试）时为空串。
function currentSearch(): string {
    if (typeof window === 'undefined') {
        return '';
    }
    return window.location?.search ?? '';
}

// 当前存储档：读偏好层缓存（宿主 prefs.json / 浏览器 localStorage）；未设置为 null。
function currentStored(): TouchModeSetting | null {
    return parseTouchSetting(getPreference(TOUCH_STORAGE_KEY));
}

// 当前媒体查询结果；无 window 或 matchMedia 缺失时为 null（不可判定）。
function currentMediaMatches(): boolean | null {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
        return null;
    }
    return window.matchMedia(TOUCH_MEDIA_QUERY).matches;
}

/**
 * 非响应式快照：按解析顺序读一次当前环境（URL > 存储 > 媒体查询）。
 *
 * @returns 触屏模式是否开启。
 */
export function isTouchModeEnabled(): boolean {
    return resolveTouchEnabled(
        readTouchQuery(currentSearch()),
        currentStored(),
        currentMediaMatches()
    );
}

// 手动档位（URL 档是会话级覆盖，不进存储）；初值按解析顺序读一次。
const manualSetting = ref<TouchModeSetting>(
    readTouchQuery(currentSearch()) ?? currentStored() ?? TOUCH_AUTO
);
// 媒体查询当前匹配态；初始化在浏览器里做（见 useTouchMode 的懒注册）。
const mediaMatches = ref(currentMediaMatches() === true);
// 媒体查询监听是否已注册（useTouchMode 首次调用时注册一次）。
let mediaListenerBound = false;

/**
 * 当前手动档位（响应式）：设置菜单的单选状态；auto 表示跟随媒体查询。
 */
const touchSetting = computed<TouchModeSetting>(() => manualSetting.value);

/**
 * 最终开关（响应式）：手动档 on/off 直接生效；auto 跟随媒体查询。
 */
const touchEnabled = computed(() => {
    if (manualSetting.value === TOUCH_ON) {
        return true;
    }
    if (manualSetting.value === TOUCH_OFF) {
        return false;
    }
    return mediaMatches.value;
});

/**
 * 媒体查询变化同步进响应式状态。
 */
function onMediaChange(): void {
    mediaMatches.value = currentMediaMatches() === true;
}

/**
 * 跨标签页 storage 变化同步（同标签页由 setTouchMode 直接写 ref）。
 */
function onStorageChange(event: StorageEvent): void {
    if (event.key !== TOUCH_STORAGE_KEY) {
        return;
    }
    manualSetting.value = parseTouchSetting(event.newValue) ?? TOUCH_AUTO;
}

/**
 * 同标签页开关变更通知（setTouchMode 派发）。
 *
 * 档位从事件 detail 取，**不回读偏好存储**：存储不可用（鸿蒙 ArkWeb 实测） 时回读得到空值，会把刚设置的「开 / 关」立即打回「自动」。
 *
 * @param event - SetTouchMode 派发的自定义事件。
 */
function onLocalChange(event: Event): void {
    const detail = (event as CustomEvent<unknown>).detail;
    const next = typeof detail === 'string' ? parseTouchSetting(detail) : null;
    if (next !== null) {
        manualSetting.value = next;
    }
}

/**
 * 触屏开关的响应式入口（组件用）：返回开关、当前档位与档位设置器。 首次调用时注册媒体查询/storage/本地变更监听（懒注册，避免 SSR/测试环境副作用）。
 *
 * @returns TouchEnabled 开关、touchSetting 当前档位与 setTouchMode 设置器。
 */
export function useTouchMode(): {
    touchEnabled: ComputedRef<boolean>;
    touchSetting: ComputedRef<TouchModeSetting>;
    setTouchMode: (mode: TouchModeSetting) => void;
} {
    if (!mediaListenerBound && typeof window !== 'undefined') {
        mediaListenerBound = true;
        const query =
            typeof window.matchMedia === 'function' ? window.matchMedia(TOUCH_MEDIA_QUERY) : null;
        query?.addEventListener?.('change', onMediaChange);
        window.addEventListener?.('storage', onStorageChange);
        window.addEventListener?.(TOUCH_CHANGE_EVENT, onLocalChange);
    }
    return {touchEnabled, touchSetting, setTouchMode};
}

/**
 * 设置手动档位并持久化（auto 清除偏好）；同/跨标签页经事件同步。
 *
 * @param mode - 档位：auto 跟随媒体查询，on/off 强制开关。
 */
export function setTouchMode(mode: TouchModeSetting): void {
    manualSetting.value = mode;
    if (mode === TOUCH_AUTO) {
        removePreference(TOUCH_STORAGE_KEY);
    } else {
        setPreference(TOUCH_STORAGE_KEY, mode);
    }
    if (typeof window === 'undefined') {
        return;
    }
    window.dispatchEvent?.(new CustomEvent(TOUCH_CHANGE_EVENT, {detail: mode}));
}

/**
 * 从偏好层重新同步手动档位（启动时偏好水合完成后调用）。
 *
 * URL 档是会话级覆盖，存在时保持不动；否则按偏好缓存恢复，未设置为 auto。
 */
export function syncTouchFromPreferences(): void {
    if (readTouchQuery(currentSearch()) !== null) {
        return;
    }
    manualSetting.value = currentStored() ?? TOUCH_AUTO;
}

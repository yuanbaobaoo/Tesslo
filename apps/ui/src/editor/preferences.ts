import {ref} from 'vue';

/**
 * 颜色模式：默认主题与高对比主题。
 */
export type ColorMode = 'default' | 'high-contrast';

/**
 * 界面语言；壳层文案经 apps/ui/src/i18n 本地化（编辑器文案接入由 L10N-EDITOR 接线）， 偏好存储与 i18n 共用（键 tesslo.locale）。
 */
export type Locale = 'zh-cn' | 'en';

/**
 * 当前生效的颜色模式（响应式）。`data-theme` 只是 DOM 属性，读它不会驱动 重渲染；积木里的 SVG `<image href>` 图标必须随主题换文件，所以额外提供 一个可被
 * computed 依赖的响应式副本。
 */
export const activeColorMode = ref<ColorMode>('default');

export const COLOR_MODE_STORAGE_KEY = 'tesslo.color-mode';
export const LOCALE_STORAGE_KEY = 'tesslo.locale';

/**
 * 读取本地存储；隐私模式等不可用场景按缺省值处理。
 *
 * @param key - 存储键。
 * @returns 已保存的文本；不可用时为空串。
 */
function readStorage(key: string): string {
    if (typeof window === 'undefined') {
        return '';
    }
    try {
        return window.localStorage.getItem(key) ?? '';
    } catch {
        // localStorage 被禁用时不影响编辑，回退到默认值。
        return '';
    }
}

/**
 * 写入本地存储；写入失败不阻塞界面操作。
 *
 * @param key - 存储键。
 * @param value - 要保存的文本。
 */
function writeStorage(key: string, value: string): void {
    if (typeof window === 'undefined') {
        return;
    }
    try {
        window.localStorage.setItem(key, value);
    } catch {
        // 隐私模式/配额满时只丢失偏好持久化，不打断当前会话。
    }
}

/**
 * 读取已保存的颜色模式。
 *
 * @returns 颜色模式；未保存或非法值回退默认主题。
 */
export function loadColorMode(): ColorMode {
    return readStorage(COLOR_MODE_STORAGE_KEY) === 'high-contrast' ? 'high-contrast' : 'default';
}

/**
 * 把颜色模式落到页面根节点，CSS 令牌据此切换主题。
 *
 * @param mode - 颜色模式。
 */
export function applyColorMode(mode: ColorMode): void {
    activeColorMode.value = mode;
    if (typeof document === 'undefined') {
        return;
    }
    document.documentElement.dataset.theme = mode === 'high-contrast' ? 'high-contrast' : '';
}

/**
 * 保存颜色模式并立即应用。
 *
 * @param mode - 颜色模式。
 */
export function saveColorMode(mode: ColorMode): void {
    writeStorage(COLOR_MODE_STORAGE_KEY, mode);
    applyColorMode(mode);
}

/**
 * 读取已保存的界面语言。
 *
 * @returns 语言代码；未保存或非法值回退简体中文。
 */
export function loadLocale(): Locale {
    return readStorage(LOCALE_STORAGE_KEY) === 'en' ? 'en' : 'zh-cn';
}

/**
 * 保存界面语言选择。
 *
 * @param locale - 语言代码。
 */
export function saveLocale(locale: Locale): void {
    writeStorage(LOCALE_STORAGE_KEY, locale);
}

/**
 * 启动时应用已保存的颜色模式，避免首屏先闪默认主题。
 */
export function applyStoredColorMode(): void {
    applyColorMode(loadColorMode());
}

import {ref} from 'vue';

import {getPreference, setPreference} from '../platform/prefs.ts';

import {
    normalizeWorkspaceLayout,
    parseWorkspaceLayout,
    serializeWorkspaceLayout,
    type WorkspaceLayout
} from './workspace-layout.ts';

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
 * 工作区布局偏好键（调色板宽、代码宽与两列的折叠状态）。
 */
export const WORKSPACE_LAYOUT_STORAGE_KEY = 'tesslo.workspace-layout';

// 存储不可用时的内存兜底：鸿蒙 ArkWeb 关闭了 localStorage，宿主偏好尚未
// 落盘时至少保证本会话内布局不丢。
let workspaceLayoutMemory: string | null = null;

/**
 * 读取已保存的颜色模式。
 *
 * @returns 颜色模式；未保存或非法值回退默认主题。
 */
export function loadColorMode(): ColorMode {
    return getPreference(COLOR_MODE_STORAGE_KEY) === 'high-contrast' ? 'high-contrast' : 'default';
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
    setPreference(COLOR_MODE_STORAGE_KEY, mode);
    applyColorMode(mode);
}

/**
 * 读取已保存的界面语言。
 *
 * @returns 语言代码；未保存或非法值回退简体中文。
 */
export function loadLocale(): Locale {
    return getPreference(LOCALE_STORAGE_KEY) === 'en' ? 'en' : 'zh-cn';
}

/**
 * 保存界面语言选择。
 *
 * @param locale - 语言代码。
 */
export function saveLocale(locale: Locale): void {
    setPreference(LOCALE_STORAGE_KEY, locale);
}

/**
 * 启动时应用已保存的颜色模式，避免首屏先闪默认主题。
 */
export function applyStoredColorMode(): void {
    applyColorMode(loadColorMode());
}

/**
 * 读取已保存的工作区布局。
 *
 * @returns 工作区布局；未保存或内容非法时回退默认布局。
 */
export function loadWorkspaceLayout(): WorkspaceLayout {
    const raw = getPreference(WORKSPACE_LAYOUT_STORAGE_KEY);
    // 偏好层读不到（存储不可用）时用本会话内存态兜底。
    if (raw === '' && workspaceLayoutMemory !== null) {
        return parseWorkspaceLayout(workspaceLayoutMemory);
    }
    return parseWorkspaceLayout(raw);
}

/**
 * 保存工作区布局：先规范化再写入偏好层，同时留一份内存态。
 *
 * @param layout - 工作区布局。
 */
export function saveWorkspaceLayout(layout: WorkspaceLayout): void {
    const serialized = serializeWorkspaceLayout(normalizeWorkspaceLayout(layout));
    workspaceLayoutMemory = serialized;
    setPreference(WORKSPACE_LAYOUT_STORAGE_KEY, serialized);
}

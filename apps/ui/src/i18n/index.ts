// 界面文案本地化基座：响应式 locale（单一来源）+ 轻量 t() 查表与插值。
// 不引入第三方 i18n 库；持久化经 platform/prefs 偏好层，与编辑器设置菜单
// 共用 editor/preferences 的 loadLocale / saveLocale（存储键 tesslo.locale），
// 保证两处读到同一偏好。命名空间与键位见 messages/zh-cn.ts（MessageKey 的
// 来源）；编辑器侧接线由 L10N-EDITOR 任务调用本模块的 setLocale。

import {computed, ref, type ComputedRef, type Ref} from 'vue';

import {loadLocale, saveLocale, type Locale} from '../editor/preferences.ts';

import {EN_MESSAGES} from './messages/en.ts';
import {ZH_CN_MESSAGES} from './messages/zh-cn.ts';
import type {MessageKey} from './tree.ts';

export type {Locale} from '../editor/preferences.ts';
export type {MessageKey} from './tree.ts';

/**
 * 插值参数：占位符名称 → 文本（数字转字符串）。
 */
export type InterpolationParams = Record<string, string | number>;

/**
 * 扁平文案表：点路径 → 文本。
 */
type FlatMessages = Readonly<Record<string, string>>;

// 占位符匹配规则：{name} 风格，名称限字母数字下划线。
const PLACEHOLDER_PATTERN = /\{(\w+)\}/g;

// 两种语言的扁平查找表；模块加载时由嵌套文案表展平一次。
const FLAT_TABLES: Record<Locale, FlatMessages> = {
    'zh-cn': flattenMessages(ZH_CN_MESSAGES),
    en: flattenMessages(EN_MESSAGES)
};

// 当前语言（响应式单一来源）；初值取偏好缓存或浏览器存储，宿主偏好水合后
// 由 initLocale 再对齐一次，非法值由 loadLocale 回退 zh-cn。
const locale = ref<Locale>(loadLocale());

/**
 * 把嵌套文案表展平成 `a.b.c` 点路径查找表。
 *
 * @param source - 嵌套的文案对象（叶子为字符串）。
 * @returns 扁平查找表。
 */
function flattenMessages(source: unknown): FlatMessages {
    const output: Record<string, string> = {};
    visit('', source, output);
    return output;
}

/**
 * 深度优先遍历文案树并写入扁平表。
 *
 * @param prefix - 当前路径前缀（根为空串）。
 * @param node - 当前子树。
 * @param output - 收集目标。
 */
function visit(prefix: string, node: unknown, output: Record<string, string>): void {
    if (node === null || typeof node !== 'object') {
        return;
    }
    for (const [key, value] of Object.entries(node)) {
        const path = prefix === '' ? key : `${prefix}.${key}`;
        if (typeof value === 'string') {
            output[path] = value;
            continue;
        }
        visit(path, value, output);
    }
}

/**
 * 判断当前是否开发态（Vite dev server）；node:test 等非 Vite 环境按非开发态处理。
 *
 * @returns 开发态时为 true。
 */
function isDevMode(): boolean {
    const env = (import.meta as {env?: {DEV?: boolean}}).env;
    return env?.DEV === true;
}

/**
 * 把语言落到页面根节点（CSS/系统朗读等按 lang 属性工作）。
 *
 * @param next - 语言代码。
 */
function applyDocumentLang(next: Locale): void {
    if (typeof document === 'undefined') {
        return;
    }
    document.documentElement.lang = next === 'en' ? 'en' : 'zh-CN';
}

/**
 * 查文案表：当前语言优先，缺失时回退 zh-cn（键对齐由类型与测试双守卫）。
 *
 * @param key - 文案键。
 * @returns 文本模板；两表都缺失时为 undefined。
 */
function lookup(key: MessageKey): string | undefined {
    return FLAT_TABLES[locale.value][key] ?? FLAT_TABLES['zh-cn'][key];
}

/**
 * 翻译文案键并做 {name} 插值；读 locale.value，模板里的 t() 随语言切换实时重渲染。
 *
 * @param key - 文案键（MessageKey 联合，编译期限定合法键）。
 * @param params - 插值参数；占位符缺失时保留原样。
 * @returns 当前语言文本；未知键返回键名（开发态并 console.warn）。
 */
export function t(key: MessageKey, params?: InterpolationParams): string {
    const template = lookup(key);
    if (template === undefined) {
        if (isDevMode()) {
            console.warn(`[i18n] 未知的文案键：${key}`);
        }
        return key;
    }
    return interpolate(template, params);
}

/**
 * 对文本模板做 {name} 风格插值。
 *
 * @param template - 文本模板。
 * @param params - 插值参数；缺省时原样返回。
 * @returns 插值后的文本。
 */
function interpolate(template: string, params?: InterpolationParams): string {
    if (params === undefined) {
        return template;
    }
    return template.replace(PLACEHOLDER_PATTERN, (match, name: string) => {
        const value = params[name];
        return value === undefined ? match : String(value);
    });
}

/**
 * 设置界面语言：写偏好存储、更新响应式 locale 并同步 document lang。
 *
 * @param next - 目标语言（zh-cn / en）。
 */
export function setLocale(next: Locale): void {
    saveLocale(next);
    applyDocumentLang(next);
    // ref 最后更新：模板重渲染时查表已用新语言。
    locale.value = next;
}

/**
 * 从偏好层重新同步 locale（编辑器设置菜单只经偏好层写入、不通知 i18n 的过渡 兜底；EditorView 接线 setLocale 后仍保留，作为其它写入方的兜底）。
 */
export function syncLocaleFromStorage(): void {
    const stored = loadLocale();
    if (stored !== locale.value) {
        applyDocumentLang(stored);
        locale.value = stored;
    }
}

/**
 * 启动时按偏好层里已保存的语言初始化：把 ref 对齐偏好并把 lang 落到页面根节点。
 *
 * 偏好水合（`hydratePreferences`）在 `main.ts` 里先于本函数执行；宿主模式下 localStorage 不可用时也能读到 prefs.json 里的语言。
 */
export function initLocale(): void {
    const stored = loadLocale();
    locale.value = stored;
    applyDocumentLang(stored);
}

/**
 * UseI18n：组件内取 {locale, t} 的统一入口。
 *
 * @returns 当前语言（响应式）与翻译函数。
 */
export function useI18n(): {locale: Ref<Locale>; t: typeof t} {
    return {locale, t};
}

/**
 * UseLocale：只读当前语言，供按语言传参的调用方（积木布局等）使用。
 *
 * @returns 当前语言的只读响应式引用。
 */
export function useLocale(): ComputedRef<Locale> {
    return computed(() => locale.value);
}

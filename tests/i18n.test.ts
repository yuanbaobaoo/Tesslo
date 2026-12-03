// 界面文案本地化（i18n）契约测试：zh-cn/en 键深度对齐、占位符对齐、
// t() 插值与未知键行为、setLocale 持久化与 document lang 同步、
// friendly-time 双语相对时间，以及壳层模板的硬编码 CJK 扫描守卫。
//
// 说明：node:test 无法编译 .vue；扫描守卫只做源码文本检查（模板文本节点与
// title/aria-label/placeholder/alt 属性），组件渲染行为由调试页冒烟承担。

import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

// 壳层 vue 文件的模板里禁止出现的 CJK 字符范围（含中文标点/假名/汉字/全角形式）。
const CJK_PATTERN =
    /[\u2e80-\u2eff\u3000-\u303f\u3040-\u9fff\uf900-\ufaff\ufe30-\ufe4f\uff01-\uff5e]/;

// 扫描守卫的显式白名单：文件路径 → 允许的文本片段（保留机制；当前壳层无保留项）。
const CJK_WHITELIST: Readonly<Record<string, readonly string[]>> = {};

// 扫描范围：App 壳 + 作品库 + 通用组件 + 编辑器（含 paint/sound/asset-panel）。
const SCAN_DIRECTORIES = ['apps/ui/src/library', 'apps/ui/src/components', 'apps/ui/src/editor'];
// 显式排除的编辑器子目录（当前无：三个编辑器子目录已由 L10N-PAINT-SOUND 接入文案）。
const SCAN_EXCLUDED_DIRECTORIES: string[] = [];
const SCAN_ROOT_FILES = ['apps/ui/src/App.vue'];

// 仓库根目录（tests/ 的上一级）。
const REPO_ROOT = join(import.meta.dirname ?? '.', '..');

/**
 * 内存版 localStorage + document stub：在动态 import i18n 之前安装， 让模块加载期的 loadLocale 读到可控存储。
 *
 * @returns 存储后端（断言用）。
 */
function installBrowserStubs(): Map<string, string> {
    const backing = new Map<string, string>();
    const storage = {
        getItem: (key: string) => backing.get(key) ?? null,
        setItem: (key: string, value: string) => {
            backing.set(key, value);
        }
    };
    (globalThis as unknown as {window: unknown}).window = {localStorage: storage};
    // createElement 假元素：@vue/runtime-dom 在模块加载期会创建 template 元素。
    (globalThis as unknown as {document: unknown}).document = {
        documentElement: {lang: ''},
        createElement: () => ({innerHTML: ''})
    };
    return backing;
}

// 先装 stub 再动态导入 i18n（locale ref 在模块加载时读一次偏好）。
const storage = installBrowserStubs();
const i18nModule = await import('../apps/ui/src/i18n/index.ts');
const prefsModule = await import('../apps/ui/src/platform/prefs.ts');
const friendlyTimeModule = await import('../apps/ui/src/library/friendly-time.ts');
const projectNameModule = await import('../apps/ui/src/library/project-name.ts');
const zhModule = await import('../apps/ui/src/i18n/messages/zh-cn.ts');
const enModule = await import('../apps/ui/src/i18n/messages/en.ts');

/**
 * 提取文本模板里的占位符名称集合。
 *
 * @param template - 文案模板（含 {name} 占位符）。
 * @returns 排序后的占位符名列表。
 */
function placeholderNames(template: string): string[] {
    const names: string[] = [];
    for (const match of template.matchAll(/\{(\w+)\}/g)) {
        names.push(match[1] ?? '');
    }
    return names.sort();
}

/**
 * 递归比较两份文案树的键结构与占位符集合；差异写入违规列表。
 *
 * @param zh - Zh-cn 子树。
 * @param en - En 子树。
 * @param path - 当前点路径（根为空串）。
 * @param issues - 违规收集目标。
 */
function compareTrees(zh: unknown, en: unknown, path: string, issues: string[]): void {
    if (typeof zh === 'string' || typeof en === 'string') {
        if (typeof zh !== 'string' || typeof en !== 'string') {
            issues.push(`${path}: 键类型不一致（zh=${typeof zh}, en=${typeof en}）`);
            return;
        }
        const zhPlaceholders = placeholderNames(zh);
        const enPlaceholders = placeholderNames(en);
        assert.deepEqual(
            enPlaceholders,
            zhPlaceholders,
            `${path}: 占位符集合不一致（zh=${zhPlaceholders.join(',')} en=${enPlaceholders.join(',')})`
        );
        return;
    }
    if (zh === null || en === null || typeof zh !== 'object' || typeof en !== 'object') {
        issues.push(`${path}: 子树缺失或类型非法`);
        return;
    }
    const zhKeys = Object.keys(zh).sort();
    const enKeys = Object.keys(en).sort();
    assert.deepEqual(
        enKeys,
        zhKeys,
        `${path || '(root)'}: en 键集合与 zh-cn 不一致（zh 多=${zhKeys.filter(k => !(enKeys as string[]).includes(k)).join(',')} en 多=${enKeys.filter(k => !(zhKeys as string[]).includes(k)).join(',')})`
    );
    for (const key of zhKeys) {
        const zhChild = (zh as Record<string, unknown>)[key];
        const enChild = (en as Record<string, unknown>)[key];
        compareTrees(zhChild, enChild, path === '' ? key : `${path}.${key}`, issues);
    }
}

test('键深度对齐：en 与 zh-cn 的嵌套键结构完全一致', () => {
    const issues: string[] = [];
    compareTrees(zhModule.ZH_CN_MESSAGES, enModule.EN_MESSAGES, '', issues);
    assert.deepEqual(issues, []);
});

test('t()：当前语言查表与 {name} 插值', () => {
    i18nModule.setLocale('zh-cn');
    assert.equal(i18nModule.t('common.ok'), '知道了');
    assert.equal(
        i18nModule.t('app.duplicateText', {name: '示例'}),
        '作品「示例」已经在作品库中，不能重复导入。'
    );
    i18nModule.setLocale('en');
    assert.equal(i18nModule.t('common.ok'), 'Got it');
    assert.equal(i18nModule.t('library.card.ariaOpen', {name: 'My Game'}), 'Open project My Game');
    // 未知占位符保留原样
    assert.equal(
        i18nModule.t('dialog.delete.confirm'),
        'Are you sure you want to delete “{name}”?'
    );
});

test('t()：未知键返回键名（编译期联合类型用断言绕过）', () => {
    const unknownKey = 'no.such.key' as Parameters<typeof i18nModule.t>[0];
    assert.equal(i18nModule.t(unknownKey), 'no.such.key');
});

test('setLocale：写入 tesslo.locale 并同步 document lang', () => {
    i18nModule.setLocale('en');
    assert.equal(storage.get('tesslo.locale'), 'en');
    assert.equal(
        (globalThis as unknown as {document: {documentElement: {lang: string}}}).document
            .documentElement.lang,
        'en'
    );
    i18nModule.setLocale('zh-cn');
    assert.equal(storage.get('tesslo.locale'), 'zh-cn');
    assert.equal(
        (globalThis as unknown as {document: {documentElement: {lang: string}}}).document
            .documentElement.lang,
        'zh-CN'
    );
});

test('initLocale：按偏好层已保存语言重新对齐（宿主水合后）', () => {
    prefsModule.setPreference('tesslo.locale', 'en');
    i18nModule.initLocale();
    assert.equal(i18nModule.t('library.title'), 'My Stuff');
    prefsModule.setPreference('tesslo.locale', 'zh-cn');
    i18nModule.initLocale();
    assert.equal(i18nModule.t('library.title'), '我的作品');
});

test('syncLocaleFromStorage：偏好层直改（模拟编辑器设置菜单）后壳层跟随', () => {
    i18nModule.setLocale('zh-cn');
    // 其它写入方经偏好层改 locale，不通知 i18n
    prefsModule.setPreference('tesslo.locale', 'en');
    assert.equal(i18nModule.t('library.title'), '我的作品');
    i18nModule.syncLocaleFromStorage();
    assert.equal(i18nModule.t('library.title'), 'My Stuff');
    i18nModule.syncLocaleFromStorage();
    prefsModule.setPreference('tesslo.locale', 'zh-cn');
    i18nModule.syncLocaleFromStorage();
    assert.equal(i18nModule.t('library.title'), '我的作品');
});

test('useLocale：只读响应式语言随 setLocale 更新', () => {
    i18nModule.setLocale('en');
    const locale = i18nModule.useLocale();
    assert.equal(locale.value, 'en');
    i18nModule.setLocale('zh-cn');
    assert.equal(locale.value, 'zh-cn');
});

test('friendly-time：英文相对时间（含单复数与本地日期回退）', () => {
    i18nModule.setLocale('en');
    const now = Date.UTC(2026, 0, 15, 12, 0, 0);
    const {friendlyTime} = friendlyTimeModule;
    assert.equal(friendlyTime(new Date(now - 30_000).toISOString(), now), 'Just now');
    assert.equal(friendlyTime(new Date(now - 60_000).toISOString(), now), '1 minute ago');
    assert.equal(friendlyTime(new Date(now - 5 * 60_000).toISOString(), now), '5 minutes ago');
    assert.equal(friendlyTime(new Date(now - 3_600_000).toISOString(), now), '1 hour ago');
    assert.equal(friendlyTime(new Date(now - 3 * 3_600_000).toISOString(), now), '3 hours ago');
    assert.equal(friendlyTime(new Date(now - 86_400_000).toISOString(), now), 'Yesterday');
    assert.equal(friendlyTime(new Date(now - 3 * 86_400_000).toISOString(), now), '3 days ago');
    // 无法解析时原样返回
    assert.equal(friendlyTime('not-a-date', now), 'not-a-date');
});

test('friendly-time：中文相对时间', () => {
    i18nModule.setLocale('zh-cn');
    const now = Date.UTC(2026, 0, 15, 12, 0, 0);
    const {friendlyTime} = friendlyTimeModule;
    assert.equal(friendlyTime(new Date(now - 30_000).toISOString(), now), '刚刚');
    assert.equal(friendlyTime(new Date(now - 5 * 60_000).toISOString(), now), '5 分钟前');
    assert.equal(friendlyTime(new Date(now - 3 * 3_600_000).toISOString(), now), '3 小时前');
    assert.equal(friendlyTime(new Date(now - 3 * 86_400_000).toISOString(), now), '3 天前');
});

test('project-name：校验文案随语言切换', () => {
    i18nModule.setLocale('zh-cn');
    assert.deepEqual(projectNameModule.validateProjectName('   '), {
        ok: false,
        message: '作品名称不能为空'
    });
    i18nModule.setLocale('en');
    assert.deepEqual(projectNameModule.validateProjectName('   '), {
        ok: false,
        message: 'The project name cannot be empty'
    });
    i18nModule.setLocale('zh-cn');
});

/**
 * 判断文本是否命中白名单（当前白名单为空，机制留给后续任务）。
 *
 * @param file - 相对仓库根的文件路径。
 * @param text - 候选文本（已 trim）。
 * @returns 命中白名单时为 true。
 */
function isWhitelisted(file: string, text: string): boolean {
    const allowed = CJK_WHITELIST[file] ?? [];
    return allowed.some(fragment => text.includes(fragment));
}

/**
 * 扫描一个 vue 文件的模板：文本节点与 title/aria-label/placeholder/alt 字面属性 出现 CJK 即记为违规。
 *
 * @param file - 相对仓库根的文件路径。
 * @returns 违规明细（空数组 = 通过）。
 */
function scanVueTemplate(file: string): string[] {
    const source = readFileSync(join(REPO_ROOT, file), 'utf8');
    const templateMatch = /<template>([\s\S]*)<\/template>/.exec(source);
    if (templateMatch === null) {
        return [];
    }
    const template = templateMatch[1]?.replace(/<!--[\s\S]*?-->/g, '') ?? '';
    const violations: string[] = [];
    // 文本节点（含插值内容，整体检查更严格）
    for (const match of template.matchAll(/>([^<]+)</g)) {
        const text = (match[1] ?? '').trim();
        if (text !== '' && CJK_PATTERN.test(text) && !isWhitelisted(file, text)) {
            violations.push(`${file}: 模板文本含 CJK「${text}」`);
        }
    }
    // 字面属性（排除 :title / @x / v-bind:x 等动态绑定）
    for (const match of template.matchAll(
        /(?<![\w:@-])(title|aria-label|placeholder|alt)\s*=\s*"([^"]*)"/g
    )) {
        const value = (match[2] ?? '').trim();
        if (value !== '' && CJK_PATTERN.test(value) && !isWhitelisted(file, value)) {
            violations.push(`${file}: 属性 ${match[1]} 含 CJK「${value}」`);
        }
    }
    return violations;
}

/**
 * 枚举一个目录下全部 .vue 文件（相对仓库根路径；递归子目录，跳过显式排除项）。
 *
 * @param dir - 相对仓库根的目录。
 * @returns 文件路径列表。
 */
function listVueFiles(dir: string): string[] {
    const output: string[] = [];
    for (const entry of readdirSync(join(REPO_ROOT, dir), {withFileTypes: true})) {
        const relative = join(dir, entry.name);
        if (SCAN_EXCLUDED_DIRECTORIES.some(excluded => relative === excluded)) {
            continue;
        }
        if (entry.isDirectory()) {
            output.push(...listVueFiles(relative));
            continue;
        }
        if (entry.name.endsWith('.vue')) {
            output.push(relative);
        }
    }
    return output;
}

test('硬编码扫描守卫：壳层模板无 CJK 文本与字面属性', () => {
    const files = [...SCAN_ROOT_FILES, ...SCAN_DIRECTORIES.flatMap(dir => listVueFiles(dir))];
    const violations = files.flatMap(file => scanVueTemplate(file));
    assert.deepEqual(violations, []);
});

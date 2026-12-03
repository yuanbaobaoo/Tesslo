// 导出对话框纯逻辑单测：三格式清单与默认项、busy 两段文案切换时间点、
// 成功 Toast 文案（含 sanitizeExportFileName 文件名清洗口径）。
// 文案断言走 i18n（zh-cn 为基准语言；英文键位对齐由 i18n.test.ts 守卫）。

import test from 'node:test';
import assert from 'node:assert/strict';

// node:test 下 window/document 不存在；装最小 stub 再导入（i18n 模块加载期读偏好）。
const backingStorage = new Map<string, string>();
(globalThis as unknown as {window: unknown}).window = {
    localStorage: {
        getItem: (key: string) => backingStorage.get(key) ?? null,
        setItem: (key: string, value: string) => {
            backingStorage.set(key, value);
        }
    }
};
(globalThis as unknown as {document: unknown}).document = {
    documentElement: {lang: ''},
    createElement: () => ({innerHTML: ''})
};

const {setLocale} = await import('../apps/ui/src/i18n/index.ts');
const model = await import('../apps/ui/src/library/export-dialog-model.ts');

test.beforeEach(() => {
    setLocale('zh-cn');
});

test('格式清单：tess/sb3/html 三项，顺序与扩展名固定', () => {
    assert.deepEqual(
        model.EXPORT_FORMATS.map(format => format.id),
        ['tess', 'sb3', 'html']
    );
    assert.deepEqual(
        model.EXPORT_FORMATS.map(format => format.extension),
        ['tess', 'sb3', 'html']
    );
    // 每项都有名称与说明文案（对话框两行展示）
    for (const format of model.EXPORT_FORMATS) {
        assert.ok(format.labelKey.length > 0);
        assert.ok(format.descriptionKey.length > 0);
    }
});

test('格式清单：默认项是首位 .tess（master 口径）', () => {
    assert.equal(model.DEFAULT_EXPORT_FORMAT_ID, 'tess');
    assert.equal(model.EXPORT_FORMATS[0]?.id, model.DEFAULT_EXPORT_FORMAT_ID);
});

test('busy 文案：组装与写入阶段显示「正在准备导出…」', () => {
    assert.equal(model.busyTextForStage('prepare'), '正在准备导出…');
    assert.equal(model.busyTextForStage('writing'), '正在准备导出…');
});

test('busy 文案：只有等待保存框阶段显示「请在弹出的保存窗口中选择位置…」', () => {
    assert.equal(model.busyTextForStage('pick-location'), '请在弹出的保存窗口中选择位置…');
});

test('Toast 文案：已导出「{名}」.{扩展名}', () => {
    assert.equal(model.exportSuccessMessage('UITEST-01', 'tess'), '已导出「UITEST-01」.tess');
    assert.equal(model.exportSuccessMessage('我的作品', 'sb3'), '已导出「我的作品」.sb3');
    assert.equal(model.exportSuccessMessage('我的作品', 'html'), '已导出「我的作品」.html');
});

test('Toast 文案：宿主保存框路径带入成功提示；锚点下载沿用旧文案', () => {
    assert.equal(
        model.exportSavedMessage('UITEST-01', 'tess', '/Users/me/Desktop/UITEST-01.tess'),
        '已导出「UITEST-01」到 /Users/me/Desktop/UITEST-01.tess'
    );
    assert.equal(model.exportSavedMessage('UITEST-01', 'tess', null), '已导出「UITEST-01」.tess');
});

test('Toast 文案：保存框不可用的回退说明带实际落盘路径', () => {
    assert.equal(
        model.exportDeliveryMessage('UITEST-01', 'tess', {
            path: '/mock/library/exports/UITEST-01.tess',
            fallback: true
        }),
        '当前设备不支持选择保存位置，已导出到作品库导出目录：/mock/library/exports/UITEST-01.tess'
    );
    assert.equal(
        model.exportDeliveryMessage('UITEST-01', 'tess', {
            path: '/Users/me/Desktop/UITEST-01.tess',
            fallback: false
        }),
        '已导出「UITEST-01」到 /Users/me/Desktop/UITEST-01.tess'
    );
    assert.equal(
        model.exportDeliveryMessage('UITEST-01', 'tess', null),
        '已导出「UITEST-01」.tess'
    );
});

test('Toast 文案：文件名经清洗（非法字符/结尾点/Windows 保留名/空名兜底）', () => {
    assert.equal(model.exportSuccessMessage('My/Project:*?', 'sb3'), '已导出「MyProject」.sb3');
    assert.equal(model.exportSuccessMessage('名字…', 'tess'), '已导出「名字…」.tess');
    assert.equal(model.exportSuccessMessage('name...', 'sb3'), '已导出「name」.sb3');
    assert.equal(model.exportSuccessMessage('CON', 'html'), '已导出「_CON」.html');
    assert.equal(model.exportSuccessMessage('', 'tess'), '已导出「未命名作品」.tess');
});

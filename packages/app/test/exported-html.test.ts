// 导出 HTML 组装协议单测（纯字符串逻辑，node:test）。
import test from 'node:test';
import assert from 'node:assert/strict';
// 深路径 import：barrel（index.ts）引到 .tsx，node 原生 strip-types 不支持
import {assetsToDataUriMap, buildExportedHtml, PLAYER_DATA_ELEMENT_ID,
    PLAYER_PLACEHOLDER_DATA, PLAYER_PLACEHOLDER_ICON, PLAYER_PLACEHOLDER_TITLE} from '../src/export/exported-html.ts';

// 最小模板（模拟 inline-player-template 产物的占位结构：标题 / favicon 在 <head>，
// 数据块在 <body>，之后是 bundle）
const sampleTemplate: string =
    `<!DOCTYPE html><html><head><title>${PLAYER_PLACEHOLDER_TITLE}</title>\n` +
    `${PLAYER_PLACEHOLDER_ICON}\n<style>body{margin:0}</style></head>` +
    `<body><div id="app"></div>` +
    `<script type="application/json" id="${PLAYER_DATA_ELEMENT_ID}">${PLAYER_PLACEHOLDER_DATA}</script>` +
    `<script>console.log('player-bundle');</script></body></html>`;

// 合法的封面 dataURI（JPEG 头几个字节的 base64）
const JPEG_ICON = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';

// 数据块正则（与各用例内联写法一致，抽成常量供新增用例复用）
const DATA_BLOCK_PATTERN = new RegExp(
    `<script type="application/json" id="${PLAYER_DATA_ELEMENT_ID}">(.*?)</script>`, 's');

/**
 * 取出导出产物内嵌数据块并解析（等价于 player 端 readEmbeddedData）。
 *
 * @param html - 组装后的 HTML。
 * @returns 解析后的内嵌数据。
 */
const readEmbedded = (html: string): {meta: {name: string}; project: Record<string, unknown>} =>
    JSON.parse(html.match(DATA_BLOCK_PATTERN)?.[1] ?? 'null') as
        {meta: {name: string}; project: Record<string, unknown>};

test('buildExportedHtml：占位符替换 + 数据内嵌', () => {
    const html = buildExportedHtml(sampleTemplate, {
        meta: {name: '我的游戏', projectId: 'p-1'},
        project: {targets: []},
        assets: {}
    });
    assert.ok(html.includes('<title>我的游戏</title>'), 'title 注入');
    assert.ok(!html.includes(PLAYER_PLACEHOLDER_DATA), '数据占位符已消费');
    assert.ok(!html.includes(PLAYER_PLACEHOLDER_TITLE), '标题占位符已消费');
    // 数据块可被 player 端 JSON.parse 等价还原
    const match = html.match(new RegExp(
        `<script type="application/json" id="${PLAYER_DATA_ELEMENT_ID}">(.*?)</script>`, 's'));
    assert.ok(match, '数据块存在');
    const parsed = JSON.parse(match[1] ?? '');
    assert.equal(parsed.meta.projectId, 'p-1');
});

test('buildExportedHtml：内容含 </script> 不截断数据块', () => {
    const html = buildExportedHtml(sampleTemplate, {
        meta: {name: 'x</title><script>alert(1)</script>', projectId: 'p-2'},
        project: {evil: '</script><script>alert(1)</script>'},
        assets: {}
    });
    // 数据块必须完整闭合且 parse 后原样保留恶意串（作为数据而非标签）
    const match = html.match(new RegExp(
        `<script type="application/json" id="${PLAYER_DATA_ELEMENT_ID}">(.*?)</script>`, 's'));
    assert.ok(match, '数据块存在且未被内容截断');
    const parsed = JSON.parse(match[1] ?? '');
    assert.equal(parsed.project.evil, '</script><script>alert(1)</script>');
    // title 注入被转义
    assert.ok(!html.includes('<title>x</title><script>alert(1)</script></title>'));
});

test('assetsToDataUriMap：字节 → dataURI（base64 往返）', () => {
    const bytes = new Uint8Array([60, 63, 120, 109, 108]); // "<?xml"
    const map = assetsToDataUriMap(new Map([['a'.repeat(32) + '.svg', bytes]]));
    const dataUri: string = map['a'.repeat(32) + '.svg'] ?? '';
    assert.ok(dataUri.startsWith('data:image/svg+xml;base64,'));
    const decoded: string = Buffer.from(dataUri.split(',')[1] ?? '', 'base64').toString('binary');
    assert.equal(decoded, '<?xml');
});

test('assetsToDataUriMap：未知扩展名回退 octet-stream', () => {
    const map = assetsToDataUriMap(new Map([['b'.repeat(32) + '.xyz', new Uint8Array([1])]]));
    assert.ok((map['b'.repeat(32) + '.xyz'] ?? '').startsWith('data:application/octet-stream;base64,'));
});

test('buildExportedHtml：封面为合法位图 dataURI 时在 <head> 注入 favicon', () => {
    const html = buildExportedHtml(sampleTemplate, {
        meta: {name: '我的游戏', projectId: 'p-4'},
        project: {targets: []},
        assets: {}
    }, JPEG_ICON);
    assert.ok(html.includes(`<link rel="icon" href="${JPEG_ICON}">`), 'favicon link 注入');
    assert.ok(!html.includes(PLAYER_PLACEHOLDER_ICON), 'favicon 占位符已消费');
    assert.ok(html.indexOf('<link rel="icon"') < html.indexOf('</head>'), '图标位于 <head> 内');
});

test('buildExportedHtml：封面非法或缺省时不输出图标（导入文件的 thumbnail 不可信）', () => {
    const rejected: ReadonlyArray<string | null | undefined> = [
        'data:image/jpeg;base64,abc" onerror="alert(1)',
        'javascript:alert(1)',
        'https://example.com/a.png',
        `data:image/png;base64,${'A'.repeat(262145)}`,
        null,
        undefined
    ];
    for (const thumbnail of rejected) {
        const html = buildExportedHtml(sampleTemplate, {
            meta: {name: 'x', projectId: 'p-5'},
            project: {targets: []},
            assets: {}
        }, thumbnail);
        assert.ok(!html.includes('<link'), `不应注入图标：${String(thumbnail).slice(0, 40)}`);
        assert.ok(!html.includes(PLAYER_PLACEHOLDER_ICON), '占位符已移除');
    }
});

test('buildExportedHtml：项目内容含占位符串不被误替换', () => {
    const name = `x${PLAYER_PLACEHOLDER_ICON}y`;
    const html = buildExportedHtml(sampleTemplate, {
        meta: {name, projectId: 'p-6'},
        project: {comment: PLAYER_PLACEHOLDER_DATA, label: PLAYER_PLACEHOLDER_TITLE},
        assets: {}
    }, JPEG_ICON);
    const parsed = readEmbedded(html);
    // 数据块内的占位符串原样保留（旧的全串替换会把它们换成真实内容）
    assert.equal(parsed.project.comment, PLAYER_PLACEHOLDER_DATA);
    assert.equal(parsed.project.label, PLAYER_PLACEHOLDER_TITLE);
    assert.equal(parsed.meta.name, name);
    // 图标与标题只作用于 <head>：整个文档恰好一个图标，标题里的占位符串只是字面文本
    assert.equal(html.split('<link rel="icon"').length - 1, 1);
    assert.ok(html.includes(`<title>${name}</title>`));
});

test('buildExportedHtml：模板缺少数据占位符时抛错（模板与协议不匹配）', () => {
    assert.throws(() => buildExportedHtml('<html><body></body></html>', {
        meta: {name: 'x', projectId: 'p-7'},
        project: {},
        assets: {}
    }), /data placeholder/);
});

// 导出 HTML 组装协议单测（engine/formats/exported-html.ts）。
// 覆盖：占位符定位与抛错、`</` 转义与 JSON 还原、title 清洗、favicon
// 白名单、占位符串在数据中的安全性、replace 特殊语义（$）不生效。
import test from 'node:test';
import assert from 'node:assert/strict';

import {
    assetsToDataUriMap,
    buildExportedHtml,
    buildIconLink,
    PLAYER_PLACEHOLDER_DATA,
    PLAYER_PLACEHOLDER_ICON,
    PLAYER_PLACEHOLDER_TITLE,
    type EmbeddedProjectData
} from '../apps/ui/src/engine/formats/exported-html.ts';

// 与播放器模板骨架同形的测试模板（占位符齐备）
const TEMPLATE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<title>${PLAYER_PLACEHOLDER_TITLE}</title>
${PLAYER_PLACEHOLDER_ICON}
</head>
<body>
<script type="application/json" id="tesslo-player-data">${PLAYER_PLACEHOLDER_DATA}</script>
</body>
</html>`;

/**
 * 造一份内嵌数据。
 *
 * @param name - 作品名。
 * @param extra - 附加字段。
 * @returns 内嵌数据。
 */
function makeData(name: string, extra: Partial<EmbeddedProjectData> = {}): EmbeddedProjectData {
    return {
        meta: {name, projectId: 'p-1'},
        project: {targets: []},
        assets: {},
        ...extra
    };
}

/**
 * 取导出 HTML 里数据块的 JSON 原文。
 *
 * @param html - 导出 HTML。
 * @returns 数据块文本（未解析）。
 */
function dataBlockOf(html: string): string {
    const marker = html.indexOf('tesslo-player-data');
    const start = html.indexOf('>', marker) + 1;
    const end = html.indexOf('</script>', start);
    return html.slice(start, end);
}

test('缺数据占位符的模板抛错', () => {
    assert.throws(() => buildExportedHtml('<html>没有占位符</html>', makeData('作品')), {
        message: 'player template lacks the data placeholder'
    });
});

test('数据注入数据块原位，`</` 被转义且 JSON.parse 后还原', () => {
    const data = makeData('关闭</script><b>注入</b>');
    const html = buildExportedHtml(TEMPLATE, data);
    // JSON 文本里的 `</` 全部变成 `<\/`，不会提前闭合标签
    assert.ok(!html.includes('</b>'));
    assert.ok(html.includes('<\\/b>'));
    assert.ok(html.includes('<\\/script>'));
    // 数据块原文可通过 JSON.parse 还原（`\/` 是 JSON 合法转义）
    const parsed = JSON.parse(dataBlockOf(html)) as EmbeddedProjectData;
    assert.equal(parsed.meta.name, '关闭</script><b>注入</b>');
});

test('title 剥掉 < > & 字符，数据块里的原名不清洗', () => {
    const html = buildExportedHtml(TEMPLATE, makeData('a<b>&c'));
    assert.ok(html.includes('<title>abc</title>'));
    // 数据块保留原名（JSON.stringify 不转义 < >）
    const parsed = JSON.parse(dataBlockOf(html)) as EmbeddedProjectData;
    assert.equal(parsed.meta.name, 'a<b>&c');
});

test('head 段替换用 split/join，$ 特殊语义不生效', () => {
    // $' / $$ 是 String.replace 的特殊替换模式；若实现误用 replace 会被展开
    const html = buildExportedHtml(TEMPLATE, makeData("a$'b$$c"));
    assert.ok(html.includes("<title>a$'b$$c</title>"));
});

test('标题里出现占位符串只作为字面文本保留', () => {
    const html = buildExportedHtml(TEMPLATE, makeData(`作品${PLAYER_PLACEHOLDER_DATA}名`));
    // 标题清洗只剥 [<>&]，占位符串字面保留；数据块已按 indexOf 定位注入，
    // 标题里的占位符串不会引发二次替换
    assert.ok(html.includes(`<title>作品${PLAYER_PLACEHOLDER_DATA}名</title>`));
    // 数据块位置仍是模板原本的数据占位处，数据是完整对象
    const parsed = JSON.parse(dataBlockOf(html)) as EmbeddedProjectData;
    assert.equal(parsed.meta.name, `作品${PLAYER_PLACEHOLDER_DATA}名`);
});

test('favicon：白名单 dataURI 注入 link', () => {
    const icon = `data:image/png;base64,${'A'.repeat(64)}`;
    const html = buildExportedHtml(TEMPLATE, makeData('作品'), icon);
    assert.ok(html.includes(`<link rel="icon" href="${icon}">`));
});

test('favicon：非白名单 mime 拒绝', () => {
    assert.equal(buildIconLink(`data:text/html;base64,${'A'.repeat(16)}`), '');
    assert.equal(buildIconLink(`data:image/svg;base64,${'A'.repeat(16)}`), '');
});

test('favicon：含引号或尖括号拒绝', () => {
    assert.equal(buildIconLink('data:image/png;base64,AAAA"onerror="x'), '');
    assert.equal(buildIconLink('data:image/png;base64,AA<>AA'), '');
    assert.equal(buildIconLink('data:image/png;base64,AA AA'), '');
});

test('favicon：超长（> 262144）拒绝，恰在上限的合法值通过', () => {
    // 整串长度 262145（超出上限 1）
    const tooLong = `data:image/png;base64,${'A'.repeat(262145 - 22)}`;
    assert.equal(tooLong.length, 262145);
    assert.equal(buildIconLink(tooLong), '');
    // 整串长度恰好 262144
    const atLimit = `data:image/jpeg;base64,${'A'.repeat(262144 - 23)}`;
    assert.equal(atLimit.length, 262144);
    assert.equal(buildIconLink(atLimit), `<link rel="icon" href="${atLimit}">`);
});

test('favicon：非字符串（null / 数字）拒绝', () => {
    assert.equal(buildIconLink(null), '');
    assert.equal(buildIconLink(undefined), '');
    // 运行时脏数据可能是任意类型
    assert.equal(buildIconLink(123 as unknown as string), '');
});

test('assetsToDataUriMap：扩展名映射 MIME 与 base64 编码', () => {
    // "hi" 的 base64 是 aGk=；"abc" 是 YWJj
    const map = assetsToDataUriMap(
        new Map([
            ['abc.png', Uint8Array.from([0x61, 0x62, 0x63])],
            ['noext', Uint8Array.from([0x68, 0x69])]
        ])
    );
    assert.equal(map['abc.png'], 'data:image/png;base64,YWJj');
    assert.equal(map['noext'], 'data:application/octet-stream;base64,aGk=');
});

// 舞台盒尺寸的回归断言（GAP-R02 / GAP-R03 / FB-1）。
//
// 背景：≤1200 断点曾把舞台列锁死 25rem(400px)，而 1096–1200 段舞台仍是 480 档，
// 舞台横向溢出列宽（右侧被裁、左侧压到积木区）；同断点的
// `.scratch-stage { width: 23rem; height: 17.25rem }` 在全屏时反而生效，
// 把 fixed 铺满的舞台压成 368×276。
//
// 做法沿用 tests/ui-fallback-assertions.test.ts：直接读源文本，
// 断言「舞台恒 4:3、不溢出列宽、缩放档只给上限」这些关键声明仍然成立。

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * 读仓库内的源文件文本。
 *
 * @param relativePath - 相对仓库根的路径。
 * @returns 文件文本。
 */
async function readSource(relativePath: string): Promise<string> {
    return readFile(path.join(REPO_ROOT, relativePath), 'utf8');
}

/**
 * 取出命中某个选择器的规则声明（选择器按逗号分项后逐项精确匹配）。
 *
 * @param source - Scss 源文本。
 * @param selector - 选择器（如 `.scratch-stage`）。
 * @returns 命中的声明文本；多条规则以换行拼接，没有命中时返回空串。
 */
function sliceRuleDeclarations(source: string, selector: string): string {
    const hits: string[] = [];
    for (const block of source.split('}')) {
        const brace = block.indexOf('{');
        if (brace === -1) {
            continue;
        }
        const head = block.slice(0, brace).replace(/\/\*[\s\S]*?\*\//g, '');
        // @use 等语句可能夹在选择器之前：选择器取最后一个分号之后的部分。
        const selectorStart = Math.max(head.lastIndexOf(';'), head.lastIndexOf('}')) + 1;
        const selectors = head
            .slice(selectorStart)
            .split(',')
            .map(part => part.trim());
        if (selectors.includes(selector)) {
            hits.push(block.slice(brace + 1));
        }
    }
    return hits.join('\n');
}

test('GAP-R02 / GAP-R03：响应式断点不再覆盖舞台盒尺寸、不再锁死舞台列宽', async () => {
    const responsive = await readSource('apps/ui/src/styles/_responsive.scss');
    // 断点内不得出现舞台盒的 width/height 覆盖：会压扁舞台、破坏 4:3。
    assert.ok(!/\.scratch-stage\s*\{[^}]*\b(?:width|height)\s*:/.test(responsive));
    // 舞台列不得锁死 25rem(400px)：480 档舞台会横向溢出列宽。
    assert.ok(
        !/\.scratch-stage-column\s*\{[^}]*\b(?:width|flex-basis)\s*:\s*25rem/.test(responsive)
    );
});

test('FB-1：舞台恒 4:3 且不溢出舞台列内容宽（max-width + aspect-ratio + 显式盒模型）', async () => {
    const stageStyles = await readSource('apps/ui/src/styles/_stage.scss');
    const rule = sliceRuleDeclarations(stageStyles, '.scratch-stage');
    assert.ok(rule.includes('box-sizing: content-box;'));
    assert.ok(rule.includes('max-width: 100%;'));
    assert.ok(rule.includes('height: auto;'));
    assert.ok(/aspect-ratio\s*:\s*4\s*\/\s*3/.test(rule));
});

test('GAP-R02：舞台列可收缩（flex: 0 1 auto + min-width: 0）', async () => {
    const stageStyles = await readSource('apps/ui/src/styles/_stage.scss');
    const rule = sliceRuleDeclarations(stageStyles, '.scratch-stage-column');
    assert.ok(rule.includes('flex: 0 1 auto;'));
    assert.ok(rule.includes('min-width: 0;'));
    assert.ok(!rule.includes('flex-shrink: 0;'));
});

test('GAP-R03：全屏舞台由 fixed inset 铺满视口（不再被断点尺寸压扁）', async () => {
    const stageStyles = await readSource('apps/ui/src/styles/_stage.scss');
    const rule = sliceRuleDeclarations(stageStyles, '.scratch-stage--fullscreen');
    assert.ok(rule.includes('position: fixed;'));
    assert.ok(rule.includes('left: 0;'));
    assert.ok(rule.includes('right: 0;'));
    assert.ok(rule.includes('bottom: 0;'));
    // 全屏必须重置基类的等比约束与宽度上限：基类的 aspect-ratio: 4/3 叠加全屏的
    // 显式高度，会把 used 宽度顶成「高度 × 4/3」，容器不再按 inset 拉伸铺满视口。
    assert.ok(/aspect-ratio\s*:\s*auto/.test(rule));
    assert.ok(/max-width\s*:\s*none/.test(rule));
});

test('FB-1：缩放档阶梯与断点不变（1096 / 1 / 0.85 / 0.5）', async () => {
    const editorView = await readSource('apps/ui/src/editor/EditorView.vue');
    assert.ok(editorView.includes('const FULL_SIZE_MIN_WIDTH = 1096;'));
    assert.ok(editorView.includes('const STAGE_SCALE_LARGE = 1;'));
    assert.ok(editorView.includes('const STAGE_SCALE_LARGE_CONSTRAINED = 0.85;'));
    assert.ok(editorView.includes('const STAGE_SCALE_SMALL = 0.5;'));
});

test('GAP-R02 / GAP-R03：stageBoxStyle 只给宽度上限，不写死高度；全屏不再返回内联宽高', async () => {
    const editorView = await readSource('apps/ui/src/editor/EditorView.vue');
    const start = editorView.indexOf('const stageBoxStyle = computed(');
    assert.ok(start !== -1);
    const block = editorView.slice(start, editorView.indexOf('});', start));
    // 非全屏分支只写宽度：高度交给 aspect-ratio，列宽收窄时比例才不会被破坏。
    assert.ok(block.includes('width: `${STAGE_UNIT_WIDTH * stageScale.value}px`'));
    assert.ok(!block.includes('height:'));
    // 全屏分支返回空对象：容器尺寸由 .scratch-stage--fullscreen 的 fixed inset 决定。
    assert.ok(block.includes('if (stageFullscreen.value) {'));
    assert.ok(block.includes('return {};'));
});

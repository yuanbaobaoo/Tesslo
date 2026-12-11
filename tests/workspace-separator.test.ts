// 分隔条（WorkspaceSeparator）的实现层回归断言。
//
// 做法沿用 tests/ui-fallback-assertions.test.ts：直接读源文本，断言
// 「层级高于覆盖态代码面板 / 命中区不居中 / 触屏命中区不侵占画布」这些关键声明
// 仍然成立，防止后续改动把分隔条改回居中命中区或被面板盖住。

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEPARATOR_RELATIVE = 'apps/ui/src/editor/WorkspaceSeparator.vue';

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
 * 取出分隔条源文本里某一段（从标记到下一个标记之前）。
 *
 * @param source - 源文本。
 * @param from - 起始标记。
 * @param to - 结束标记。
 * @returns 该段文本。
 */
function sliceBetween(source: string, from: string, to: string): string {
    const start = source.indexOf(from);
    if (start === -1) {
        return '';
    }
    const end = source.indexOf(to, start + from.length);
    return end === -1 ? source.slice(start) : source.slice(start, end);
}

test('分隔条层级高于覆盖态代码面板（面板用 --t-z-popover）', async () => {
    const separator = await readSource(SEPARATOR_RELATIVE);
    assert.ok(separator.includes('z-index: calc(var(--t-z-popover) + 1);'));
    // 旧层级（--t-z-sticky = 10）低于面板（200），整条会被盖住抓不到。
    assert.ok(!separator.includes('z-index: var(--t-z-sticky);'));
});

test('命中区不再居中：左右占比用两个自定义属性表达', async () => {
    const separator = await readSource(SEPARATOR_RELATIVE);
    assert.ok(separator.includes('--workspace-separator-pad-left: 2px;'));
    assert.ok(
        separator.includes(
            '--workspace-separator-pad-right: calc(var(--workspace-separator-hit) - 2px);'
        )
    );
    // 居中写法会让 1px 线落在半像素上发虚。
    assert.ok(!separator.includes('left: 50%;'));
    assert.ok(!separator.includes('translateX(-50%)'));
});

test('鼠标态调色板分隔条只压调色板 2px，不盖住 8px 滚动条', async () => {
    const separator = await readSource(SEPARATOR_RELATIVE);
    const base = sliceBetween(
        separator,
        '.workspace-separator {',
        '.workspace-separator--palette {'
    );
    // 鼠标态命中区在调色板一侧只留 2px（压住边界线），其余铺在画布侧。
    assert.ok(base.includes('--workspace-separator-pad-left: 2px;'));
    const palette = sliceBetween(
        separator,
        '.workspace-separator--palette {',
        '.workspace-separator--code {'
    );
    assert.ok(
        palette.includes(
            'left: calc(3.75rem + var(--palette-track) - var(--workspace-separator-pad-left));'
        )
    );
});

test('1px 视觉线贴着列边界落位（整数像素）', async () => {
    const separator = await readSource(SEPARATOR_RELATIVE);
    // 调色板线占右边框那 1px，代码线占面板左边框那 1px。
    assert.ok(separator.includes('.workspace-separator--palette::before {'));
    assert.ok(separator.includes('left: calc(var(--workspace-separator-pad-left) - 1px);'));
    assert.ok(separator.includes('.workspace-separator--code::before {'));
    assert.ok(separator.includes('right: calc(var(--workspace-separator-pad-right) - 1px);'));
});

test('触屏态：命中区 3rem，调色板变体画布侧只占 2px，shared 变体左右各半', async () => {
    const separator = await readSource(SEPARATOR_RELATIVE);
    assert.ok(separator.includes('--workspace-separator-hit: var(--t-touch-float);'));
    // 触屏调色板分隔条：命中区铺在调色板一侧，画布左缘 2px。
    assert.ok(separator.includes('.editor--touch .workspace-separator--palette {'));
    assert.ok(
        separator.includes(
            '--workspace-separator-pad-left: calc(var(--workspace-separator-hit) - 2px);'
        )
    );
    assert.ok(separator.includes('--workspace-separator-pad-right: 2px;'));
    // 与另一条分隔条共边界：命中区居中好抓。
    assert.ok(separator.includes('.editor--touch .workspace-separator--shared {'));
    assert.ok(
        separator.includes(
            '--workspace-separator-pad-left: calc(var(--workspace-separator-hit) / 2);'
        )
    );
    assert.ok(
        separator.includes(
            '--workspace-separator-pad-right: calc(var(--workspace-separator-hit) / 2);'
        )
    );
});

test('shared 属性与 workspace-separator--shared class 都在', async () => {
    const separator = await readSource(SEPARATOR_RELATIVE);
    assert.ok(separator.includes('shared?: boolean;'));
    assert.ok(separator.includes('shared: false,'));
    assert.ok(separator.includes("'workspace-separator--shared': props.shared"));
});

test('拖拽期间不依赖父级响应式状态：aria-valuenow 走本地 currentValue', async () => {
    const separator = await readSource(SEPARATOR_RELATIVE);
    assert.ok(separator.includes('const currentValue = ref(props.value);'));
    assert.ok(separator.includes(':aria-valuenow="Math.round(currentValue)"'));
    // resize 事件的约定写进注释：父级只写容器样式，状态在 commit 才落。
    assert.ok(separator.includes('父级只写容器自定义属性，不要落响应式状态'));
});

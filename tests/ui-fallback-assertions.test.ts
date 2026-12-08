// UI 兜底条目的实现层回归断言（FB-2 / FB-4 / FB-11）。
//
// 仓库没有 CSS 断言基建，这里沿用 scripts/check-styles.mts 的做法：直接读源文本，
// 断言「实现与窗口宽度无关」的关键声明仍然成立，防止后续改动悄悄引入
// 「按窗口宽改比例 / 裁切画布 / 固定列数」这类回归。
//
// 边界：FB-11 的 640 档结论要等 3C-0 按精确 640px 重采后才能签收
// （实测 641px 不触发 ≤640，走的是 clamp(13rem, 21vw, 17rem) 分支），
// 本文件只锁实现侧的两个分支都在，不对「哪个分支生效」下结论。

import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {ZOOM_BASE} from '../apps/ui/src/editor/workspace-model.ts';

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
 * 取出某个 @media 条件块内的文本（到下一个 @media 或文件末尾为止）。
 *
 * @param source - Scss 源文本。
 * @param condition - Media 条件文本。
 * @returns 该条件块内的文本；找不到时返回空串。
 */
function sliceMediaBlock(source: string, condition: string): string {
    const start = source.indexOf(condition);
    if (start === -1) {
        return '';
    }
    const rest = source.slice(start + condition.length);
    const next = rest.indexOf('@media');
    return next === -1 ? rest : rest.slice(0, next);
}

/**
 * 判断 grid-template-columns 是否写成固定列数（repeat 后面跟数字）。
 *
 * @param rule - 一条 CSS 声明文本。
 * @returns 出现固定列数时为 true。
 */
function hasFixedColumnCount(rule: string): boolean {
    const marker = 'repeat(';
    for (let index = rule.indexOf(marker); index !== -1; index = rule.indexOf(marker, index + 1)) {
        const first = rule
            .slice(index + marker.length)
            .trimStart()
            .charAt(0);
        if (first >= '0' && first <= '9') {
            return true;
        }
    }
    return false;
}

test('FB-2：积木比例恒为 0.675，缩放系数只有一个且不随窗口宽变化', async () => {
    assert.equal(ZOOM_BASE, 0.675);
    const blockCanvas = await readSource('apps/ui/src/editor/BlockCanvas.vue');
    // 宽高用同一个缩放系数：不存在独立的横向/纵向拉伸因子。
    assert.ok(blockCanvas.includes(':width="Math.round(bounds.width * scale)"'));
    assert.ok(blockCanvas.includes(':height="Math.round(bounds.height * scale)"'));
    // 初始缩放就是基准比例，不是按窗口宽算出来的。
    assert.ok(blockCanvas.includes('const scale = ref(ZOOM_BASE);'));
    // 组件内不读窗口宽：缩放只由用户操作驱动。
    assert.ok(!blockCanvas.includes('innerWidth'));
});

test('FB-2：viewBox 只由积木外接范围决定，不含缩放与窗口宽', async () => {
    const blockCanvas = await readSource('apps/ui/src/editor/BlockCanvas.vue');
    const start = blockCanvas.indexOf('const viewBox = computed(');
    assert.ok(start !== -1);
    const block = blockCanvas.slice(start, blockCanvas.indexOf(');', start));
    assert.ok(block.includes('bounds.value'));
    assert.ok(!block.includes('scale'));
    assert.ok(!block.includes('window'));
});

test('FB-2：调色板预览与工作区同比例', async () => {
    const blockPreview = await readSource('apps/ui/src/editor/BlockPreview.vue');
    assert.ok(blockPreview.includes(':width="bounds.width * ZOOM_BASE"'));
    assert.ok(blockPreview.includes(':height="bounds.height * ZOOM_BASE"'));
});

test('FB-4：画布按积木外接范围延伸且视口可滚动', async () => {
    const blockCanvas = await readSource('apps/ui/src/editor/BlockCanvas.vue');
    // 画布范围跟着积木外接框走：内容超出时画布跟着变大，不裁切。
    assert.ok(blockCanvas.includes('maxX = Math.max(maxX, element.x + element.w);'));
    assert.ok(blockCanvas.includes('maxY = Math.max(maxY, element.y + element.h);'));
    const canvasStyles = await readSource('apps/ui/src/styles/_canvas.scss');
    const viewport = canvasStyles.slice(
        canvasStyles.indexOf('.block-canvas__viewport {'),
        canvasStyles.indexOf('.block-canvas__content {')
    );
    assert.ok(viewport.includes('overflow: auto;'));
});

test('FB-11：作品库网格按视口自适应列数，不固定列数', async () => {
    const tokens = await readSource('apps/ui/src/styles/_tokens.scss');
    assert.ok(tokens.includes('--t-library-grid-min: clamp(13rem, 21vw, 17rem);'));
    const libraryStyles = await readSource('apps/ui/src/styles/_library.scss');
    const gridStart = libraryStyles.indexOf('.library__grid {');
    assert.ok(gridStart !== -1);
    const gridRule = libraryStyles.slice(gridStart, libraryStyles.indexOf('}', gridStart));
    assert.ok(gridRule.includes('repeat(auto-fill, minmax(var(--t-library-grid-min), 1fr))'));
    // 禁止固定列数（FB-11 明确禁止）。
    assert.ok(!hasFixedColumnCount(gridRule));
});

test('FB-11：窄档单列下限 11rem，与宽档 clamp 分支并存', async () => {
    const libraryStyles = await readSource('apps/ui/src/styles/_library.scss');
    const narrow = sliceMediaBlock(libraryStyles, '@media (max-width: 640px)');
    assert.ok(narrow.includes('repeat(auto-fill, minmax(11rem, 1fr))'));
    const gridStart = narrow.indexOf('.library__grid {');
    assert.ok(gridStart !== -1);
    const gridRule = narrow.slice(gridStart, narrow.indexOf('}', gridStart));
    assert.ok(!hasFixedColumnCount(gridRule));
});

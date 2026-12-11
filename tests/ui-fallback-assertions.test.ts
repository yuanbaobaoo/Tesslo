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

/**
 * 取出命中某个选择器的规则声明（选择器按逗号分项后逐项精确匹配）。
 *
 * @param source - Scss 源文本。
 * @param selector - 选择器（如 `.scratch-stop`）。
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
        const selectors = head.split(',').map(part => part.trim());
        if (selectors.includes(selector)) {
            hits.push(block.slice(brace + 1));
        }
    }
    return hits.join('\n');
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

test('GAP-S01：绿旗/停止绑定激活态 class，停止常态 opacity .5、激活态恢复不透明', async () => {
    const editorView = await readSource('apps/ui/src/editor/EditorView.vue');
    const stageStyles = await readSource('apps/ui/src/styles/_stage.scss');
    // 模板：绿旗与停止都绑激活态 class；绿旗另带 aria-pressed（停止不是开关，不带）。
    assert.ok(editorView.includes("'scratch-flag--active': controlState.flagActive"));
    assert.ok(editorView.includes("'scratch-stop--active': controlState.stopActive"));
    assert.ok(editorView.includes(':aria-pressed="controlState.flagActive"'));
    // 样式：停止常态半透明，激活态恢复不透明。
    const stopRule = sliceRuleDeclarations(stageStyles, '.scratch-stop');
    assert.ok(stopRule.includes('opacity: 0.5;'));
    const stopActiveRule = sliceRuleDeclarations(stageStyles, '.scratch-stop--active');
    assert.ok(stopActiveRule.includes('opacity: 1;'));
    // 绿旗激活底色用 looks-transparent；两按钮悬停底色用 looks-light。
    const flagActiveRule = sliceRuleDeclarations(stageStyles, '.scratch-flag--active');
    assert.ok(flagActiveRule.includes('background-color: var(--t-looks-transparent);'));
    assert.ok(stageStyles.includes('background-color: var(--t-looks-light-transparent);'));
});

test('工作区布局：三条栅格模板都走 --palette-track / --code-width（宽档与窄档同口径）', async () => {
    const editorStyles = await readSource('apps/ui/src/styles/_editor.scss');
    const responsiveStyles = await readSource('apps/ui/src/styles/_responsive.scss');
    const narrow = sliceMediaBlock(responsiveStyles, '@media (max-width: 1200px)');
    // 变量在基线规则里定义（窄档继承同一组变量，只改栅格模板）。
    assert.ok(editorStyles.includes('--palette-track: max(250px, var(--palette-width));'));
    assert.ok(editorStyles.includes('--code-track: minmax(18rem, var(--code-width));'));
    for (const source of [editorStyles, narrow]) {
        // 调色板轨道走变量，下限仍是 250px（1:1 恒定量）。
        assert.ok(
            source.includes('grid-template-columns: 3.75rem var(--palette-track) minmax(0, 1fr);')
        );
        // 代码列走 --code-track（18rem 下限 + --code-width 上限）。
        assert.ok(source.includes('var(--code-track)'));
    }
    // 旧的写死轨道要清干净：窄档必须跟着变量走，否则会退回「代码列丢失」的老 bug。
    assert.ok(!/grid-template-columns:[^;]*minmax\(250px, 15\.625rem\)/.test(editorStyles));
    assert.ok(!/grid-template-columns:[^;]*minmax\(18rem, 38%\)/.test(editorStyles));
    assert.ok(!/grid-template-columns:[^;]*15\.625rem/.test(narrow));
});

test('工作区布局：列位固定，调色板收起后其余列不挪位', async () => {
    const editorStyles = await readSource('apps/ui/src/styles/_editor.scss');
    assert.ok(/\.scratch-categories\s*\{[^}]*grid-column:\s*1;/.test(editorStyles));
    assert.ok(/\.scratch-palette\s*\{[^}]*grid-column:\s*2;/.test(editorStyles));
    assert.ok(/\.scratch-workspace\s*\{[^}]*grid-column:\s*3;/.test(editorStyles));
    const codePanel = await readSource('apps/ui/src/codeview/CodePanel.vue');
    assert.ok(/&--split\s*\{\s*grid-column:\s*4;/.test(codePanel));
});

test('工作区布局：分隔条是真实 DOM 元素（role=separator + 指针捕获 + 触屏不被平移抢走）', async () => {
    const separator = await readSource('apps/ui/src/editor/WorkspaceSeparator.vue');
    assert.ok(separator.includes('role="separator"'));
    assert.ok(separator.includes('aria-orientation="vertical"'));
    assert.ok(separator.includes('setPointerCapture'));
    assert.ok(separator.includes('touch-action: none;'));
    // 命中区在触屏模式下放大到 B26 的 48px 下限。
    assert.ok(separator.includes('--workspace-separator-hit: var(--t-touch-float);'));
});

test('工作区布局：代码面板覆盖模式跟随 --palette-width / --code-width，不再写死 15.625rem', async () => {
    const codePanel = await readSource('apps/ui/src/codeview/CodePanel.vue');
    assert.ok(!codePanel.includes('calc(3.75rem + 15.625rem)'));
    assert.ok(codePanel.includes('width: var(--code-width);'));
    assert.ok(codePanel.includes('max-width: calc(100% - 3.75rem - var(--palette-track));'));
});

test('工作区布局：收起是整列隐藏，不压窄也不改舞台列的 flex', async () => {
    const editorStyles = await readSource('apps/ui/src/styles/_editor.scss');
    assert.ok(editorStyles.includes('--palette-track: 0px;'));
    const start = editorStyles.indexOf('.scratch-stage-column--collapsed');
    assert.ok(start !== -1);
    const rule = editorStyles.slice(start, editorStyles.indexOf('}', start));
    assert.ok(rule.includes('display: none;'));
    // 舞台列的折叠规则不得写宽度或 flex：会撞舞台尺寸门禁与 stage-size-guard。
    assert.ok(!/width\s*:|flex\s*:|flex-basis\s*:/.test(rule));
});

/**
 * 取出某个函数体的文本（按花括号配对）。
 *
 * @param source - 源文本。
 * @param name - 函数名。
 * @returns 函数体（含首尾花括号）；找不到时返回空串。
 */
function sliceFunctionBody(source: string, name: string): string {
    const start = source.indexOf(`function ${name}(`);
    if (start === -1) {
        return '';
    }
    const open = source.indexOf('{', start);
    if (open === -1) {
        return '';
    }
    let depth = 0;
    for (let index = open; index < source.length; index += 1) {
        const char = source[index];
        if (char === '{') {
            depth += 1;
        } else if (char === '}') {
            depth -= 1;
            if (depth === 0) {
                return source.slice(open, index + 1);
            }
        }
    }
    return '';
}

test('工作区布局：EditorView 接入了分隔条组件与共享边界判定', async () => {
    const editorView = await readSource('apps/ui/src/editor/EditorView.vue');
    assert.ok(editorView.includes("import WorkspaceSeparator from './WorkspaceSeparator.vue';"));
    // 调色板 ↔ 画布、画布 ↔ 代码列各一条。
    const separators = editorView.match(/<WorkspaceSeparator/g) ?? [];
    assert.ok(separators.length >= 2, `模板里应有两处分隔条，实际 ${separators.length}`);
    assert.ok(editorView.includes('const codeBoundaryShared = computed('));
    assert.ok(editorView.includes('effectivePaletteWidth('));
    // 共享边界时调色板分隔条让位给代码分隔条。
    const paletteStart = editorView.indexOf('<WorkspaceSeparator');
    const paletteTag = editorView.slice(paletteStart, editorView.indexOf('/>', paletteStart));
    assert.ok(paletteTag.includes('v-if="!paletteCollapsed && !codeBoundaryShared"'));
    // 导航栏「布局」下拉是折叠入口。
    assert.ok(editorView.includes("toggleNavMenu('layout')"));
});

test('工作区布局：窗口尺寸变化不写偏好，折叠切换要重算内联宽度', async () => {
    const editorView = await readSource('apps/ui/src/editor/EditorView.vue');
    const resize = sliceFunctionBody(editorView, 'onEditorMainResize');
    assert.ok(resize.includes('applyWorkspaceLayout()'));
    // 临时夹紧的值不该盖掉用户拖出来的宽度。
    assert.ok(!resize.includes('saveWorkspaceLayout'));
    const toggle = sliceFunctionBody(editorView, 'togglePaletteCollapsed');
    assert.ok(toggle.includes('applyWorkspaceLayout()'));
    assert.ok(toggle.includes('saveWorkspaceLayout'));
    // 挂载时读一次偏好。
    assert.ok(editorView.includes('loadWorkspaceLayout()'));
});

test('工作区布局：舞台列收起走 --collapsed class', async () => {
    const editorView = await readSource('apps/ui/src/editor/EditorView.vue');
    assert.ok(editorView.includes("'scratch-stage-column--collapsed': stageCollapsed"));
});

test('工作区布局：舞台列收起要真的隐藏（class 里的 display:none 会被 _stage.scss 盖回 flex）', async () => {
    const editorView = await readSource('apps/ui/src/editor/EditorView.vue');
    const marker = editorView.indexOf("'scratch-stage-column--collapsed': stageCollapsed");
    assert.ok(marker > 0, '舞台列应带 --collapsed class');
    const start = editorView.lastIndexOf('<section', marker);
    const tag = editorView.slice(start, editorView.indexOf('>', start));
    // .scratch-stage-column--collapsed 的 display:none 写在 _editor.scss，
    // 而 _stage.scss 的 display:flex 引入更晚（同优先级后写者胜），
    // 只靠 class 收起不生效，所以收起必须走 v-show 的内联 display:none。
    assert.ok(tag.includes('v-show="!stageCollapsed"'), '舞台列收起应走 v-show 内联隐藏');
});

test('工作区布局：代码列宽与共享边界按实际落下的调色板宽度算', async () => {
    const editorView = await readSource('apps/ui/src/editor/EditorView.vue');
    // 用户拖出来的宽度可能大于编辑列宽的 40% 上限：布局用的是夹紧后落下的宽度，
    // 拿用户想要的宽度算会让代码面板算窄、把共享边界误判成重合。
    assert.ok(!editorView.includes('effectivePaletteWidth(paletteWidth.value'));
    assert.ok(editorView.includes('const paletteWidthEffective = computed('));
    // 三个代码宽度 computed 都用实际落下的调色板宽度。
    for (const name of ['codeWidthApplied', 'codeWidthMax', 'codeWidthCurrent']) {
        const start = editorView.indexOf(`const ${name} = computed(`);
        assert.ok(start !== -1, `应存在 ${name} computed`);
        const end = editorView.indexOf(');', start);
        const block = editorView.slice(start, end === -1 ? undefined : end);
        assert.ok(
            block.includes('paletteWidthEffective.value'),
            `${name} 应按实际落下的调色板宽度算`
        );
    }
    // 共享边界判定也用实际落下的调色板宽度。
    const sharedStart = editorView.indexOf('const codeBoundaryShared = computed(');
    assert.ok(sharedStart !== -1);
    const sharedEnd = editorView.indexOf('\nconst ', sharedStart);
    const sharedBlock = editorView.slice(sharedStart, sharedEnd === -1 ? undefined : sharedEnd);
    assert.ok(sharedBlock.includes('paletteWidth: paletteWidthApplied.value'));
});

test('工作区布局：导航下拉按菜单身份打钩，测试不依赖 DOM 顺序', async () => {
    const editorView = await readSource('apps/ui/src/editor/EditorView.vue');
    assert.ok(editorView.includes('data-nav-menu="settings"'));
    assert.ok(editorView.includes('data-nav-menu="layout"'));
});

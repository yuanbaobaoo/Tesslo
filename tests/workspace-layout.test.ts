// 工作区布局偏好（列宽拖拽 + 列折叠）的纯逻辑单测。
//
// 覆盖四件事：宽度夹紧（调色板 250px 下限、代码列 18rem 下限与各自上限）、
// 持久化 JSON 的解析与非法输入兜底、折叠状态解析、存储不可用时的内存降级。

import test from 'node:test';
import assert from 'node:assert/strict';

import {
    CATEGORY_COLUMN_WIDTH,
    CODE_MIN_WIDTH,
    MIN_CANVAS_WIDTH,
    PALETTE_DEFAULT_WIDTH,
    PALETTE_MAX_RATIO,
    PALETTE_MIN_WIDTH,
    clampWidth,
    BOUNDARY_SHARED_TOLERANCE_PX,
    codeWidthLimit,
    createDefaultWorkspaceLayout,
    effectivePaletteWidth,
    isCodeBoundaryShared,
    normalizeWorkspaceLayout,
    paletteWidthLimit,
    parseCollapsedFlag,
    parseWorkspaceLayout,
    resolveCodeWidth,
    resolveCurrentCodeWidth,
    resolvePaletteWidth,
    serializeWorkspaceLayout
} from '../apps/ui/src/editor/workspace-layout.ts';
import {
    WORKSPACE_LAYOUT_STORAGE_KEY,
    loadWorkspaceLayout,
    saveWorkspaceLayout
} from '../apps/ui/src/editor/preferences.ts';
import {removePreference} from '../apps/ui/src/platform/prefs.ts';

test('clampWidth：低于下限取下限，高于上限取上限，非法值取下限', () => {
    assert.equal(clampWidth(120, 250, 600), 250);
    assert.equal(clampWidth(400, 250, 600), 400);
    assert.equal(clampWidth(900, 250, 600), 600);
    assert.equal(clampWidth(Number.NaN, 250, 600), 250);
});

test('clampWidth：上限小于下限时以空间约束为准（窗口太窄宁可窄也不能溢出）', () => {
    assert.equal(clampWidth(300, 288, 120), 120);
});

test('resolvePaletteWidth：下限 250px 是 1:1 恒定量，上限为编辑列宽的 40%', () => {
    // 拖到比 250px 还窄要被拉回 250px。
    assert.equal(resolvePaletteWidth(120, 1200), PALETTE_MIN_WIDTH);
    // 40% 上限：1200 × 0.4 = 480。
    assert.equal(resolvePaletteWidth(900, 1200), 480);
    // 上限之下按用户值走。
    assert.equal(resolvePaletteWidth(320, 1200), 320);
    // 编辑列宽远小于 250px×2.5 时，上限也不能低于下限。
    assert.equal(resolvePaletteWidth(400, 400), PALETTE_MIN_WIDTH);
});

test('resolvePaletteWidth：编辑列宽未知时只保下限，不按比例收窄', () => {
    assert.equal(resolvePaletteWidth(320, 0), 320);
});

test('resolveCodeWidth：下限 18rem，上限为编辑列宽减去分类栏、调色板与最小画布', () => {
    // 1200 列：1200 − 60 − 250 − 288 = 602 是上限。
    assert.equal(resolveCodeWidth(900, 1200, 250, MIN_CANVAS_WIDTH), 602);
    // 下限 18rem。
    assert.equal(resolveCodeWidth(100, 1200, 250, MIN_CANVAS_WIDTH), CODE_MIN_WIDTH);
    // 区间内按用户值走。
    assert.equal(resolveCodeWidth(400, 1200, 250, MIN_CANVAS_WIDTH), 400);
});

test('resolveCodeWidth：空间放不下 18rem 时下限随空间一起收紧', () => {
    // 700 列：700 − 60 − 250 = 390 全部可用（画布下限传 0）。
    assert.equal(resolveCodeWidth(400, 700, 250, 0), 390);
    // 空间小于 18rem 时不能撑出列宽：返回可用空间本身。
    assert.equal(resolveCodeWidth(400, 500, 250, 0), 190);
});

test('resolveCodeWidth：编辑列宽未知时只保下限', () => {
    assert.equal(resolveCodeWidth(400, 0, 250, MIN_CANVAS_WIDTH), 400);
});

test('parseWorkspaceLayout：合法 JSON 逐字段读入', () => {
    const layout = parseWorkspaceLayout(
        JSON.stringify({
            paletteWidth: 320,
            codeWidth: 400,
            paletteCollapsed: true,
            stageCollapsed: false
        })
    );
    assert.equal(layout.paletteWidth, 320);
    assert.equal(layout.codeWidth, 400);
    assert.equal(layout.paletteCollapsed, true);
    assert.equal(layout.stageCollapsed, false);
});

test('parseWorkspaceLayout：非法输入一律回退默认布局', () => {
    const fallback = createDefaultWorkspaceLayout();
    // 空串、null、非法 JSON、数组、标量都不是合法布局。
    assert.deepEqual(parseWorkspaceLayout(''), fallback);
    assert.deepEqual(parseWorkspaceLayout(null), fallback);
    assert.deepEqual(parseWorkspaceLayout('{不是 JSON'), fallback);
    assert.deepEqual(parseWorkspaceLayout('[]'), fallback);
    assert.deepEqual(parseWorkspaceLayout('42'), fallback);
});

test('parseWorkspaceLayout：字段缺失或类型不对时取默认值', () => {
    const layout = parseWorkspaceLayout(JSON.stringify({paletteCollapsed: '是'}));
    assert.equal(layout.paletteWidth, PALETTE_DEFAULT_WIDTH);
    assert.equal(layout.codeWidth, null);
    // 折叠字段不是布尔 → 按未折叠处理。
    assert.equal(layout.paletteCollapsed, false);
    assert.equal(layout.stageCollapsed, false);
});

test('parseWorkspaceLayout：读入的宽度按绝对下限夹紧', () => {
    const layout = parseWorkspaceLayout(JSON.stringify({paletteWidth: 10, codeWidth: 10}));
    assert.equal(layout.paletteWidth, PALETTE_MIN_WIDTH);
    assert.equal(layout.codeWidth, CODE_MIN_WIDTH);
});

test('parseCollapsedFlag：只认布尔值，其它取值回落缺省', () => {
    assert.equal(parseCollapsedFlag(true, false), true);
    assert.equal(parseCollapsedFlag(false, true), false);
    assert.equal(parseCollapsedFlag('true', true), true);
    assert.equal(parseCollapsedFlag(undefined, true), true);
});

test('serializeWorkspaceLayout：与解析往返一致，代码宽为 null 时保持 null', () => {
    const layout = {
        paletteWidth: 320.4,
        codeWidth: 400.6,
        paletteCollapsed: true,
        stageCollapsed: true
    };
    const parsed = parseWorkspaceLayout(serializeWorkspaceLayout(layout));
    assert.equal(parsed.paletteWidth, 320);
    assert.equal(parsed.codeWidth, 401);
    assert.equal(parsed.paletteCollapsed, true);
    assert.equal(parsed.stageCollapsed, true);
    // 未拖过代码列时写 null，读回来仍是 null（沿用样式表默认宽度）。
    const untouched = parseWorkspaceLayout(serializeWorkspaceLayout({...layout, codeWidth: null}));
    assert.equal(untouched.codeWidth, null);
});

test('normalizeWorkspaceLayout：取整并按绝对下限夹紧', () => {
    const layout = normalizeWorkspaceLayout({
        paletteWidth: 100,
        codeWidth: 10,
        paletteCollapsed: false,
        stageCollapsed: true
    });
    assert.equal(layout.paletteWidth, PALETTE_MIN_WIDTH);
    assert.equal(layout.codeWidth, CODE_MIN_WIDTH);
    assert.equal(layout.stageCollapsed, true);
});

test('偏好存取：保存后能读回同一份布局', () => {
    const layout = {
        paletteWidth: 300,
        codeWidth: 420,
        paletteCollapsed: true,
        stageCollapsed: false
    };
    saveWorkspaceLayout(layout);
    const loaded = loadWorkspaceLayout();
    assert.equal(loaded.paletteWidth, 300);
    assert.equal(loaded.codeWidth, 420);
    assert.equal(loaded.paletteCollapsed, true);
    assert.equal(loaded.stageCollapsed, false);
});

test('偏好存取：存储不可用（偏好层读不到值）时降级为本会话内存态', () => {
    saveWorkspaceLayout({
        paletteWidth: 330,
        codeWidth: null,
        paletteCollapsed: false,
        stageCollapsed: true
    });
    // 模拟存储不可用：偏好层里读不到这个键。
    removePreference(WORKSPACE_LAYOUT_STORAGE_KEY);
    const loaded = loadWorkspaceLayout();
    assert.equal(loaded.paletteWidth, 330);
    assert.equal(loaded.stageCollapsed, true);
});

test('paletteWidthLimit：上限是编辑列宽的 40%，编辑列宽未知时不限', () => {
    assert.equal(paletteWidthLimit(1200), 480);
    assert.equal(paletteWidthLimit(400), PALETTE_MIN_WIDTH);
    assert.equal(paletteWidthLimit(0), Number.POSITIVE_INFINITY);
});

test('codeWidthLimit：上限扣掉分类栏、调色板与画布最小宽', () => {
    assert.equal(codeWidthLimit(1200, 250, MIN_CANVAS_WIDTH), 602);
    // 覆盖模式：画布最小宽传 0，面板可以占满画布区。
    assert.equal(codeWidthLimit(700, 250, 0), 390);
    assert.equal(codeWidthLimit(0, 250, MIN_CANVAS_WIDTH), Number.POSITIVE_INFINITY);
});

test('resolveCurrentCodeWidth：没拖过时按样式表默认换算（分栏 38% / 覆盖整块画布区）', () => {
    // 分栏模式：编辑列宽的 38%。
    assert.equal(resolveCurrentCodeWidth(null, 1200, 250, false), 456);
    // 覆盖模式：盖住分类栏与调色板之外的画布区。
    assert.equal(resolveCurrentCodeWidth(null, 700, 250, true), 390);
    // 拖过之后用拖出来的值。
    assert.equal(resolveCurrentCodeWidth(420, 1200, 250, false), 420);
    // 编辑列宽未知时给下限。
    assert.equal(resolveCurrentCodeWidth(null, 0, 250, false), CODE_MIN_WIDTH);
});

test('effectivePaletteWidth：调色板收起后整列不占位，按 0 参与布局计算', () => {
    assert.equal(effectivePaletteWidth(320, false), 320);
    assert.equal(effectivePaletteWidth(320, true), 0);
});

test('isCodeBoundaryShared：分栏模式永不重合（代码列是独立的一列）', () => {
    assert.equal(
        isCodeBoundaryShared({
            editorWidth: 1200,
            codeWidthCurrent: 456,
            paletteWidth: 250,
            paletteCollapsed: false,
            codeOpen: true,
            overlay: false
        }),
        false
    );
});

test('isCodeBoundaryShared：覆盖模式下面板盖满画布区 → 与调色板右缘重合', () => {
    const editorWidth = 700;
    const paletteWidth = 250;
    // 面板默认盖住分类栏与调色板之外的整块画布区。
    const codeWidthCurrent = resolveCurrentCodeWidth(null, editorWidth, paletteWidth, true);
    assert.equal(codeWidthCurrent, 390);
    assert.equal(
        isCodeBoundaryShared({
            editorWidth,
            codeWidthCurrent,
            paletteWidth,
            paletteCollapsed: false,
            codeOpen: true,
            overlay: true
        }),
        true
    );
});

test('isCodeBoundaryShared：覆盖模式下面板被拖窄 → 不重合', () => {
    assert.equal(
        isCodeBoundaryShared({
            editorWidth: 700,
            codeWidthCurrent: 300,
            paletteWidth: 250,
            paletteCollapsed: false,
            codeOpen: true,
            overlay: true
        }),
        false
    );
});

test('isCodeBoundaryShared：容差内算重合，超出容差不算', () => {
    const base = {
        editorWidth: 700,
        paletteWidth: 250,
        paletteCollapsed: false,
        codeOpen: true,
        overlay: true
    };
    // 面板刚好等于可用宽度：两条边界完全重合。
    assert.equal(isCodeBoundaryShared({...base, codeWidthCurrent: 390}), true);
    // 差 1px：仍在容差内，按重合处理。
    assert.equal(isCodeBoundaryShared({...base, codeWidthCurrent: 389}), true);
    // 差 2px：超出容差，两条分隔条各管各的。
    assert.equal(isCodeBoundaryShared({...base, codeWidthCurrent: 388}), false);
});

test('isCodeBoundaryShared：调色板收起 / 代码面板没开 / 编辑列宽未知 → 都不重合', () => {
    const base = {
        editorWidth: 700,
        codeWidthCurrent: 390,
        paletteWidth: 250,
        paletteCollapsed: false,
        codeOpen: true,
        overlay: true
    };
    // 调色板收起：没有调色板分隔条，代码分隔条不需要居中。
    assert.equal(isCodeBoundaryShared({...base, paletteCollapsed: true}), false);
    // 代码面板没开：没有代码分隔条。
    assert.equal(isCodeBoundaryShared({...base, codeOpen: false}), false);
    // 编辑列宽还没实测出来：首帧不能误判成重合。
    assert.equal(isCodeBoundaryShared({...base, editorWidth: 0}), false);
});

test('分类栏与调色板占位常量与样式表口径一致', () => {
    // 3.75rem = 60px：分类栏固定列宽。
    assert.equal(CATEGORY_COLUMN_WIDTH, 60);
    assert.equal(PALETTE_MAX_RATIO, 0.4);
    // 两条分隔条抢同一条边界时的判定容差。
    assert.equal(BOUNDARY_SHARED_TOLERANCE_PX, 2);
});

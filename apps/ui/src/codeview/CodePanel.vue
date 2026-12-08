<script setup lang="ts">
import {computed, nextTick, onBeforeUnmount, onMounted, ref, watch} from 'vue';

import {useI18n} from '@/i18n';

import {buildLineMap, glowLines} from './line-map.ts';

/**
 * 行高（px）：虚拟化的固定行盒，行号与正文共用。
 */
const LINE_HEIGHT = 20;

/**
 * 视口外多渲染的行数（上下各留，滚动不露白）。
 */
const OVERSCAN_ROWS = 12;

/**
 * 复制成功的提示停留时长（毫秒）。
 */
const COPIED_RESET_MS = 1600;

const props = defineProps<{
    /**
     * 面板头显示名（角色名或「舞台」）。
     */
    fileLabel: string;
    /**
     * 文件名（slug.ts）。
     */
    fileName: string;
    /**
     * 生成文本（含固定头）。
     */
    code: string;
    /**
     * 正在发光的块 ID（运行高亮来源）。
     */
    glowBlockIds: ReadonlySet<string>;
    /**
     * 窄屏覆盖模式。
     */
    overlay: boolean;
}>();

const emit = defineEmits<{
    (e: 'collapse'): void;
}>();

const {t} = useI18n();

// 滚动容器与当前滚动位置（虚拟化窗口的依据）
const bodyEl = ref<HTMLElement | null>(null);
// 滚动位置（px）
const scrollTop = ref(0);
// 视口高度（px）；挂载后按容器实测
const viewportHeight = ref(360);
// 「行内提示」显示开关（锚点行里 @b: 后面的文案）
const showHints = ref(true);
// 「块 ID」显示开关（锚点行里 @b: 编码）
const showBlockIds = ref(true);
// 复制成功的瞬态提示
const copied = ref(false);
// 复制提示的复位定时器
let copiedTimer: ReturnType<typeof setTimeout> | null = null;
// 视口尺寸观察器（卸载时断开）
let resizeObserver: ResizeObserver | null = null;
// 已经定位过的文件名：每个文件只在「首次拿到脚本」时定位一次，避免编辑时乱跳
let anchoredFile: string | null = null;

// 行号 → 块 ID 双向映射（发光行与锚点渲染都用它）
const lineMap = computed(() => buildLineMap(props.code));

// 全部行文本
const lines = computed(() => props.code.split('\n'));

// 空态：发射器给每一段脚本都打锚点（帽子事件 / 自定义积木 / 独立积木堆），
// 所以锚点数为 0 就等于「这个角色确实没有任何积木脚本」。
const isEmpty = computed(() => lineMap.value.blockToLine.size === 0);

// 发光行集合（块 ID → 锚点行）
const glowing = computed(() => glowLines(lineMap.value, props.glowBlockIds));

// 总高度（px）：撑出滚动条
const totalHeight = computed(() => lines.value.length * LINE_HEIGHT);

// 可见窗口：首行下标（含 over-scan）
const firstVisible = computed(() =>
    Math.max(0, Math.floor(scrollTop.value / LINE_HEIGHT) - OVERSCAN_ROWS)
);

// 可见窗口：末行下标（含 over-scan）
const lastVisible = computed(() =>
    Math.min(
        lines.value.length,
        Math.ceil((scrollTop.value + viewportHeight.value) / LINE_HEIGHT) + OVERSCAN_ROWS
    )
);

// 一行的锚点解析结果（渲染模式过滤用）
interface AnchorParts {
    /**
     * 编码后的块 ID（无锚点为 null）。
     */
    encoded: string | null;
    /**
     * 行内提示文本。
     */
    hint: string;
}

/**
 * 解析锚点行：`// @b:<编码 ID> <提示>`。
 *
 * @param line - 行文本。
 * @returns 锚点部件。
 */
function parseAnchor(line: string): AnchorParts {
    const match = /^\s*\/\/\s@b:(\S+)(?:\s(.*))?$/.exec(line);
    if (match === null) {
        return {encoded: null, hint: ''};
    }
    return {encoded: match[1] ?? null, hint: (match[2] ?? '').trim()};
}

// 可见窗口的渲染行：行号 + 高亮 token
interface RenderRow {
    /**
     * 1 基行号。
     */
    readonly lineNo: number;
    /**
     * 距容器顶的像素偏移。
     */
    readonly top: number;
    /**
     * 是否发光行。
     */
    readonly glow: boolean;
    /**
     * 渲染 token 列表（空串行只有一个空 token）。
     */
    readonly tokens: readonly {readonly text: string; readonly cls: string}[];
}

/**
 * 关键字集合（本方言固定写法里会出现的那批）。
 */
const KEYWORDS: ReadonlySet<string> = new Set([
    'async',
    'await',
    'boolean',
    'const',
    'declare',
    'else',
    'export',
    'false',
    'for',
    'function',
    'if',
    'interface',
    'let',
    'number',
    'readonly',
    'return',
    'string',
    'true',
    'type',
    'void',
    'while',
    'do',
    'null'
]);

/**
 * 类型名集合（Value / TessloRuntime / Promise）。
 */
const TYPE_NAMES: ReadonlySet<string> = new Set(['Value', 'TessloRuntime', 'Promise']);

/**
 * 把一行切成高亮 token：注释 / 字符串 / 数字 / 关键字 / 函数名。
 *
 * @param line - 行文本。
 * @returns Token 列表。
 */
function tokenize(line: string): {text: string; cls: string}[] {
    const trimmed = line.trimStart();
    if (trimmed.startsWith('//') || trimmed.startsWith('/*')) {
        return [{text: line, cls: 'code-tok-comment'}];
    }
    const tokens: {text: string; cls: string}[] = [];
    let plain = '';
    let index = 0;
    /**
     * 落一段普通文本。
     */
    const flush = (): void => {
        if (plain !== '') {
            tokens.push(...tokenizePlain(plain));
            plain = '';
        }
    };
    while (index < line.length) {
        const char = line[index] ?? '';
        if (char === '"') {
            // 字符串字面量：生成器用 JSON 转义，读到未转义引号收尾。
            flush();
            let end = index + 1;
            while (end < line.length) {
                const current = line[end] ?? '';
                if (current === '\\') {
                    end += 2;
                    continue;
                }
                if (current === '"') {
                    end += 1;
                    break;
                }
                end += 1;
            }
            tokens.push({text: line.slice(index, end), cls: 'code-tok-string'});
            index = end;
            continue;
        }
        plain += char;
        index += 1;
    }
    flush();
    return tokens.length === 0 ? [{text: '', cls: ''}] : tokens;
}

/**
 * 切普通文本：标识符 / 数字按类上色，其余保持普通。
 *
 * @param text - 普通文本段。
 * @returns Token 列表。
 */
function tokenizePlain(text: string): {text: string; cls: string}[] {
    const tokens: {text: string; cls: string}[] = [];
    const pattern = /([A-Za-z_$][\w$]*)|(\d+(?:\.\d+)?)|(\s+)|([^\sA-Za-z0-9_$]+)/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
        const ident = match[1];
        const num = match[2];
        const space = match[3];
        const other = match[4];
        if (ident !== undefined) {
            const isCall = text[match.index + ident.length] === '(';
            if (KEYWORDS.has(ident)) {
                tokens.push({text: ident, cls: 'code-tok-keyword'});
            } else if (TYPE_NAMES.has(ident)) {
                tokens.push({text: ident, cls: 'code-tok-keyword'});
            } else if (isCall) {
                tokens.push({text: ident, cls: 'code-tok-function'});
            } else {
                tokens.push({text: ident, cls: ''});
            }
            continue;
        }
        if (num !== undefined) {
            tokens.push({text: num, cls: 'code-tok-number'});
            continue;
        }
        if (space !== undefined) {
            tokens.push({text: space, cls: ''});
            continue;
        }
        tokens.push({text: other ?? '', cls: ''});
    }
    return tokens;
}

/**
 * 一行按显示开关渲染成 token；锚点行按开关拆分 ID 与提示。
 *
 * @param lineNo - 1 基行号。
 * @returns 渲染行。
 */
function renderRow(lineNo: number): RenderRow {
    const line = lines.value[lineNo - 1] ?? '';
    const glow = glowing.value.has(lineNo);
    const anchor = parseAnchor(line);
    let content = line;
    if (anchor.encoded !== null) {
        const parts: string[] = [];
        if (showBlockIds.value) {
            parts.push(`// @b:${anchor.encoded}`);
        }
        if (showHints.value && anchor.hint !== '') {
            parts.push(parts.length === 0 ? `// ${anchor.hint}` : anchor.hint);
        }
        content = parts.join(' ');
    }
    return {lineNo, top: (lineNo - 1) * LINE_HEIGHT, glow, tokens: tokenize(content)};
}

// 可见窗口的行列表
const visibleRows = computed(() => {
    const rows: RenderRow[] = [];
    for (let lineNo = firstVisible.value + 1; lineNo <= lastVisible.value; lineNo += 1) {
        rows.push(renderRow(lineNo));
    }
    return rows;
});

// 首个脚本锚点行（1 基）：固定头很长，打开面板要直接看到用户代码
const firstAnchorLine = computed(() => {
    let min = Number.POSITIVE_INFINITY;
    for (const line of lineMap.value.blockToLine.values()) {
        if (line < min) {
            min = line;
        }
    }
    return Number.isFinite(min) ? min : 1;
});

/**
 * 滚动到指定行（留一行上下文）。
 *
 * @param lineNo - 1 基行号。
 */
function scrollToLine(lineNo: number): void {
    const element = bodyEl.value;
    if (element === null) {
        return;
    }
    const top = Math.max(0, (lineNo - 2) * LINE_HEIGHT);
    element.scrollTop = top;
    scrollTop.value = top;
}

// 待定位目标（px）：内容高度还没布局完时滚动会被夹住，等高度更新后补滚
let pendingAnchorTop: number | null = null;

/**
 * 定位到第一段脚本：记下目标位置，内容高度就绪后由 applyPendingAnchor 落地。
 */
function scrollToFirstAnchor(): void {
    pendingAnchorTop = Math.max(0, (firstAnchorLine.value - 2) * LINE_HEIGHT);
    if (pendingAnchorTop === 0) {
        pendingAnchorTop = null;
        return;
    }
    void nextTick(() => {
        window.requestAnimationFrame(() => applyPendingAnchor());
    });
}

/**
 * 把待定位目标落到滚动位置；到达后清除（高度不足时等下一次高度更新）。
 */
function applyPendingAnchor(): void {
    const target = pendingAnchorTop;
    const element = bodyEl.value;
    if (target === null || element === null) {
        return;
    }
    element.scrollTop = target;
    scrollTop.value = element.scrollTop;
    // 到达目标，或已经滚到底（目标行离文件末尾不足一屏）都算完成。
    const atBottom = element.scrollTop + element.clientHeight >= element.scrollHeight - 2;
    if (element.scrollTop + 2 >= target || atBottom) {
        pendingAnchorTop = null;
    }
}

/**
 * 必要时定位：每个文件第一次拿到脚本时才滚一次（切角色会重新触发）。 挂载时 props.code 可能还是空串，等 watcher 拿到内容再定位。
 */
function anchorIfNeeded(): void {
    if (firstAnchorLine.value <= 1 || anchoredFile === props.fileName) {
        return;
    }
    anchoredFile = props.fileName;
    scrollToFirstAnchor();
}

/**
 * 滚动时记录位置（虚拟化窗口随之移动）。
 *
 * @param event - 滚动事件。
 */
function onScroll(event: Event): void {
    const target = event.target as HTMLElement | null;
    scrollTop.value = target?.scrollTop ?? 0;
}

/**
 * 复制全部文本到剪贴板；失败静默（剪贴板在部分环境不可用）。
 */
async function handleCopy(): Promise<void> {
    try {
        await navigator.clipboard.writeText(props.code);
        copied.value = true;
        if (copiedTimer !== null) {
            clearTimeout(copiedTimer);
        }
        copiedTimer = setTimeout(() => {
            copied.value = false;
        }, COPIED_RESET_MS);
    } catch {
        copied.value = false;
    }
}

/**
 * 收起面板。
 */
function handleCollapse(): void {
    emit('collapse');
}

/**
 * 挂载：量一次视口高度，窗口尺寸变化时跟随。
 */
onMounted(() => {
    const element = bodyEl.value;
    if (element === null) {
        return;
    }
    resizeObserver = new ResizeObserver(entries => {
        for (const entry of entries) {
            viewportHeight.value = entry.contentRect.height;
        }
    });
    resizeObserver.observe(element);
    // 打开即定位到第一段用户代码：固定头只作为文件完整性的一部分。
    anchorIfNeeded();
});

// 文件内容变化：换角色（文件名变化）时定位到新文件的第一段脚本；
// 同一角色的防抖重算保持阅读位置，避免编辑积木时面板乱跳。
watch(
    () => props.code,
    () => {
        anchorIfNeeded();
    }
);

// 内容总高度变化（字体/布局完成）时补上未完成的定位。
watch(
    () => totalHeight.value,
    () => {
        applyPendingAnchor();
    },
    {flush: 'post'}
);

// 运行高亮跟随：发光行滚出视口时把它带回视野（只读面板的运行演示）。
watch(
    () => props.glowBlockIds,
    () => {
        const lines = [...glowing.value];
        if (lines.length === 0) {
            return;
        }
        const first = Math.min(...lines);
        if (first < firstVisible.value + 1 || first > lastVisible.value) {
            scrollToLine(first);
        }
    }
);

/**
 * 卸载：清掉提示定时器并断开尺寸观察。
 */
onBeforeUnmount(() => {
    if (copiedTimer !== null) {
        clearTimeout(copiedTimer);
    }
    resizeObserver?.disconnect();
    resizeObserver = null;
});
</script>

<template>
    <section
        :class="['code-panel', {'code-panel--overlay': props.overlay}]"
        :aria-label="t('codeView.panelAria')"
    >
        <header class="code-panel__head">
            <span class="code-panel__file" :title="props.fileName">{{ props.fileLabel }}</span>
            <span class="code-panel__tools">
                <button
                    type="button"
                    class="code-panel__tool"
                    :class="{'code-panel__tool--on': showHints}"
                    :aria-pressed="showHints"
                    @click="showHints = !showHints"
                >
                    {{ t('codeView.toggleHints') }}
                </button>
                <button
                    type="button"
                    class="code-panel__tool"
                    :class="{'code-panel__tool--on': showBlockIds}"
                    :aria-pressed="showBlockIds"
                    @click="showBlockIds = !showBlockIds"
                >
                    {{ t('codeView.toggleBlockIds') }}
                </button>
                <button
                    type="button"
                    class="code-panel__tool"
                    :aria-label="t('codeView.copy')"
                    @click="handleCopy"
                >
                    {{ copied ? t('codeView.copied') : t('codeView.copy') }}
                </button>
                <button
                    type="button"
                    class="code-panel__tool"
                    :aria-label="t('codeView.collapse')"
                    @click="handleCollapse"
                >
                    {{ t('codeView.collapse') }}
                </button>
            </span>
        </header>
        <div ref="bodyEl" class="code-panel__body" @scroll="onScroll">
            <!-- 空态提示占正文区顶部一条，不叠在代码行上（叠字会让两行都读不清） -->
            <p v-if="isEmpty" class="code-panel__empty">{{ t('codeView.empty') }}</p>
            <div class="code-panel__canvas" :style="{height: `${totalHeight}px`}">
                <div
                    v-for="row in visibleRows"
                    :key="row.lineNo"
                    :class="['code-panel__row', {'code-panel__row--glow': row.glow}]"
                    :style="{top: `${row.top}px`}"
                >
                    <span class="code-panel__gutter">{{ row.lineNo }}</span>
                    <span class="code-panel__text">
                        <span
                            v-for="(token, index) in row.tokens"
                            :key="index"
                            :class="token.cls !== '' ? token.cls : undefined"
                            >{{ token.text }}</span
                        >
                    </span>
                </div>
            </div>
        </div>
    </section>
</template>

<style lang="scss" scoped>
.code-panel {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    background: var(--t-ui-white);
    border-left: 1px solid var(--t-ui-black-transparent);

    /* 覆盖模式：只盖住工作区列（画布 ↔ 代码二选一），调色板保持可见；
       3.75rem + 15.625rem 是分类栏 + flyout 的固定宽度（_editor.scss）。 */
    &--overlay {
        position: absolute;
        z-index: var(--t-z-popover);
        top: 0;
        right: 0;
        bottom: 0;
        left: calc(3.75rem + 15.625rem);
        border-left: none;
        box-shadow: var(--t-shadow-card);
    }
}

.code-panel__head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: var(--t-space);
    padding: var(--t-space) var(--t-space-md);
    border-bottom: 1px solid var(--t-ui-black-transparent);
    background: var(--t-ui-secondary);
}

.code-panel__file {
    margin-right: auto;
    overflow: hidden;
    color: var(--t-text-primary);
    font-weight: 700;
    font-size: var(--t-font-size-sm);
    text-overflow: ellipsis;
    white-space: nowrap;
}

.code-panel__tools {
    display: flex;
    flex-wrap: wrap;
    gap: var(--t-space-sm);
}

.code-panel__tool {
    padding: 0.125rem var(--t-space);
    border: 1px solid var(--t-ui-black-transparent);
    border-radius: var(--t-radius);
    background: var(--t-ui-white);
    color: var(--t-text-primary);
    font: inherit;
    font-size: var(--t-font-size-sm);
    cursor: pointer;
    user-select: none;

    &:hover {
        filter: brightness(0.97);
    }

    &:focus-visible {
        outline: 2px solid var(--t-motion-primary);
        outline-offset: 1px;
    }

    &--on {
        background: var(--t-motion-transparent);
        border-color: var(--t-motion-primary);
    }
}

.code-panel__body {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: auto;
    background: var(--t-ui-white);
}

/* 代码正文滚动条：窄档一行代码比面板宽，横向可滚；滚动条常显，
   免得「行被切在面板边缘」被看成截断（滚动是这一处的兜底办法）。 */
.code-panel__body::-webkit-scrollbar {
    width: 8px;
    height: 8px;
    border-radius: 4px;
}

.code-panel__body::-webkit-scrollbar-thumb {
    background: var(--t-paint-scrollbar);
    border-radius: 4px;
}

.code-panel__canvas {
    position: relative;
    min-width: max-content;
}

.code-panel__row {
    position: absolute;
    display: flex;
    align-items: center;
    height: 20px;
    padding-right: var(--t-space-md);
    white-space: pre;
}

.code-panel__row--glow {
    background: var(--t-code-glow);
    box-shadow: inset 3px 0 0 var(--t-motion-primary);
}

.code-panel__gutter {
    flex: none;
    min-width: 3rem;
    padding-right: var(--t-space);
    color: var(--t-code-comment);
    font-size: 0.75rem;
    text-align: right;
    user-select: none;
}

.code-panel__text {
    font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
    font-size: 0.8125rem;
    line-height: 20px;
    color: var(--t-text-primary);
}

/* 空态提示：占正文区顶部一条（不叠在代码行上）。 */
.code-panel__empty {
    margin: 0;
    padding: var(--t-space-sm) var(--t-space-md);
    color: var(--t-text-secondary);
    font-size: var(--t-font-size-md);
}

.code-tok-comment {
    color: var(--t-code-comment);
}

.code-tok-string {
    color: var(--t-code-string);
}

.code-tok-number {
    color: var(--t-code-number);
}

.code-tok-keyword {
    color: var(--t-code-keyword);
}

.code-tok-function {
    color: var(--t-code-function);
}
</style>

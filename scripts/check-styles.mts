#!/usr/bin/env node
// 样式门禁：只读扫描 apps/ui/src，检查颜色字面量、!important、新增 .css、
// 未定义 CSS 变量与死令牌。ERROR 以非零码退出，作为 test/CI 的样式门禁。
import {readdir, readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

// 仓库根与默认扫描根；--root 仅供脚本自测指向临时目录，不改变仓库文件。
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_SCAN_ROOT = path.join(REPO_ROOT, 'apps/ui/src');
const TOKENS_RELATIVE = path.join('styles', '_tokens.scss');
// 预留层级：目前没有组件使用，但属于已约定的 z-index 六层体系。
const RESERVED_TOKENS = new Set(['--t-z-base', '--t-z-toast']);

// 颜色只在 _tokens.scss 中定义；block-color.ts 持有 Rust 0xRRGGBBAA 的只读映射。
const COLOR_WHITELIST = new Set(['editor/block-color.ts']);
const COLOR_EXTENSIONS = new Set(['.vue', '.scss', '.ts']);
// 遗留文本文件（若有）同样会消费令牌，死令牌统计必须把它们算作引用。
const TEXT_EXTENSIONS = new Set(['.vue', '.scss', '.ts', '.css']);

const COLOR_LITERAL_RE =
    /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgb|rgba|hsl|hsla)\(/;
const IMPORTANT_RE = /!important\b/;
const TOKEN_DEFINITION_RE = /^\s*(--t-[a-z0-9-]+)\s*:/gm;
const TOKEN_REFERENCE_RE = /var\(\s*(--t-[a-z0-9-]+)\s*[,)]/g;
// Canvas/WebGL 通过 readTokenColor('--t-*') 读取，不能只统计 var()。
const TOKEN_READ_RE = /readTokenColor\(\s*['"](--t-[a-z0-9-]+)['"]\s*\)/g;
// block-color.ts 通过字符串拼接 var(${token})，裸令牌名也要算引用。
const BLOCK_TOKEN_RE = /--t-block-[a-z]+/g;

// —— 舞台尺寸门禁（FB-1 / GAP-R02 / GAP-R03）——
// ≤1200 断点曾把舞台列锁死 25rem、把 .scratch-stage 写死 23rem×17.25rem：
// 前者让 480 档舞台横向溢出列宽（右侧被裁、左侧压到积木区），后者在全屏时
// 反而生效，把 fixed 铺满的舞台压成 368×276。
const STAGE_RESPONSIVE_RELATIVE = path.join('styles', '_responsive.scss');
const STAGE_RELATIVE = path.join('styles', '_stage.scss');
// 舞台列的历史锁宽值（25rem = 400px）。
const LEGACY_STAGE_COLUMN_BASIS = '25rem';
// 舞台本体必须声明的等比约束与盒模型。
const STAGE_ASPECT_RATIO_RE = /aspect-ratio\s*:\s*4\s*\/\s*3/;
const STAGE_MAX_WIDTH_RE = /max-width\s*:\s*100%/;
const STAGE_BOX_SIZING_RE = /box-sizing\s*:\s*(?:content-box|border-box)/;
// 全屏舞台必须重置基类的等比约束与宽度上限：基类 4/3 叠加全屏显式高度会把
// used 宽度顶成「高度 × 4/3」，容器不再按 fixed inset 铺满视口。
const FULLSCREEN_ASPECT_RATIO_RESET_RE = /aspect-ratio\s*:\s*auto/;
const FULLSCREEN_MAX_WIDTH_RESET_RE = /max-width\s*:\s*none/;

/**
 * 一条门禁结果。
 */
interface Finding {
    readonly line: number;
    readonly message: string;
    readonly snippet: string;
}

/**
 * 解析命令行里的扫描根；缺省为 apps/ui/src。
 *
 * @returns 绝对扫描根。
 */
function parseScanRoot(): string {
    const index = process.argv.indexOf('--root');
    const inline = process.argv.find(argument => argument.startsWith('--root='));
    const value =
        inline?.slice('--root='.length) ?? (index >= 0 ? process.argv[index + 1] : undefined);
    return value === undefined ? DEFAULT_SCAN_ROOT : path.resolve(value);
}

/**
 * 递归枚举目录文件，跳过目录符号链接以避免扫描到仓库外。
 *
 * @param dir - 当前目录。
 * @returns 文件绝对路径列表。
 */
async function listFiles(dir: string): Promise<string[]> {
    const entries = await readdir(dir, {withFileTypes: true});
    const files: string[] = [];
    for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
            files.push(...(await listFiles(full)));
        } else if (entry.isFile()) {
            files.push(full);
        }
    }
    return files.sort();
}

/**
 * 输出路径：仓库内用相对路径，临时扫描根保留绝对路径便于定位。
 *
 * @param file - 文件绝对路径。
 * @returns 展示路径。
 */
function displayPath(file: string): string {
    const relative = path.relative(process.cwd(), file);
    return relative.startsWith('..') ? file : relative;
}

/**
 * 把发现按文件分组，输出时同一文件的问题集中展示。
 *
 * @param groups - 已累积的分组。
 * @param file - 文件绝对路径。
 * @param finding - 门禁结果。
 */
function addFinding(groups: Map<string, Finding[]>, file: string, finding: Finding): void {
    const list = groups.get(file) ?? [];
    list.push(finding);
    groups.set(file, list);
}

/**
 * 去掉注释后再做门禁判断：注释里的色值不会进入渲染，且文档性注释会误报。 块注释用空格保留换行，行号与原文保持一致。
 *
 * @param text - 文件原文。
 * @returns 注释替换为空格后的文本。
 */
function stripComments(text: string): string {
    return text
        .replace(/\/\*[\s\S]*?\*\//g, block => block.replace(/[^\n]/g, ' '))
        .replace(/<!--[\s\S]*?-->/g, block => block.replace(/[^\n]/g, ' '))
        .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/**
 * 逐行检查颜色与 !important，并收集令牌引用。
 *
 * @param file - 文件绝对路径。
 * @param content - 文件文本。
 * @param scanRoot - 扫描根。
 * @param colorErrors - 颜色错误分组。
 * @param importantErrors - !important 错误分组。
 * @param references - 令牌引用集合。
 */
function scanTextFile(
    file: string,
    content: string,
    scanRoot: string,
    colorErrors: Map<string, Finding[]>,
    importantErrors: Map<string, Finding[]>,
    references: Set<string>
): void {
    const extension = path.extname(file);
    const relative = path.relative(scanRoot, file);
    const colorAllowed = relative === TOKENS_RELATIVE || COLOR_WHITELIST.has(relative);
    const sourceLines = content.split(/\r?\n/);
    const code = stripComments(content);
    const codeLines = code.split(/\r?\n/);
    for (const [index, line] of codeLines.entries()) {
        const snippet = (sourceLines[index] ?? line).trim().slice(0, 160);
        if (COLOR_EXTENSIONS.has(extension) && !colorAllowed && COLOR_LITERAL_RE.test(line)) {
            addFinding(colorErrors, file, {
                line: index + 1,
                message: '颜色字面量只允许出现在 _tokens.scss',
                snippet
            });
        }
        if (IMPORTANT_RE.test(line)) {
            addFinding(importantErrors, file, {
                line: index + 1,
                message: '禁止使用 !important',
                snippet
            });
        }
    }
    for (const match of code.matchAll(TOKEN_REFERENCE_RE)) {
        const token = match[1];
        if (token !== undefined) {
            references.add(token);
        }
    }
    for (const match of code.matchAll(TOKEN_READ_RE)) {
        const token = match[1];
        if (token !== undefined) {
            references.add(token);
        }
    }
    if (path.basename(file) === 'block-color.ts') {
        for (const match of code.matchAll(BLOCK_TOKEN_RE)) {
            references.add(match[0]);
        }
    }
}

/**
 * 打印一个分组；没有结果时不输出。
 *
 * @param groups - 文件分组。
 * @param level - ERROR 或 WARN。
 */
function printGroups(groups: Map<string, Finding[]>, level: 'ERROR' | 'WARN'): void {
    for (const [file, findings] of groups) {
        console.log(displayPath(file));
        for (const finding of findings) {
            console.log(`  ${level} ${finding.line}: ${finding.snippet}  (${finding.message})`);
        }
    }
}

/**
 * 合并多个错误分组，保证同一文件的问题只出现一次。
 *
 * @param groups - 待合并的分组列表。
 * @returns 合并后的分组。
 */
function mergeGroups(groups: readonly Map<string, Finding[]>[]): Map<string, Finding[]> {
    const merged = new Map<string, Finding[]>();
    for (const group of groups) {
        for (const [file, findings] of group) {
            const list = merged.get(file) ?? [];
            list.push(...findings);
            merged.set(file, list);
        }
    }
    return merged;
}

/**
 * 一条样式规则（选择器列表 + 声明文本）。
 */
interface StyleRule {
    /**
     * 规则头在源文本中的起始偏移。
     */
    readonly offset: number;
    /**
     * 选择器列表（逗号分隔后逐项 trim）。
     */
    readonly selectors: readonly string[];
    /**
     * 声明文本（已去注释）。
     */
    readonly declarations: string;
}

/**
 * 读文件；文件不存在时返回 null（自测用的临时扫描根可能缺文件）。
 *
 * @param file - 文件绝对路径。
 * @returns 文件文本；不存在时返回 null。
 */
async function readOptionalFile(file: string): Promise<string | null> {
    try {
        return await readFile(file, 'utf8');
    } catch (error) {
        const code = (error as {code?: string}).code;
        if (code === 'ENOENT') {
            return null;
        }
        throw error;
    }
}

/**
 * 找到与开括号配对的闭括号位置。
 *
 * @param source - 源文本。
 * @param open - 开括号下标。
 * @returns 闭括号下标；找不到时返回 -1。
 */
function findClosingBrace(source: string, open: number): number {
    let depth = 0;
    for (let index = open; index < source.length; index++) {
        const char = source[index];
        if (char === '{') {
            depth++;
        } else if (char === '}') {
            depth--;
            if (depth === 0) {
                return index;
            }
        }
    }
    return -1;
}

/**
 * 解析源文本中的规则块（含 @media 内与嵌套层的规则）。
 *
 * @param source - 已去注释的源文本。
 * @param base - 当前文本在整份文件中的起始偏移。
 * @returns 规则列表。
 */
function parseStyleRules(source: string, base = 0): StyleRule[] {
    const rules: StyleRule[] = [];
    let cursor = 0;
    while (cursor < source.length) {
        const open = source.indexOf('{', cursor);
        if (open === -1) {
            break;
        }
        const close = findClosingBrace(source, open);
        if (close === -1) {
            break;
        }
        const head = source.slice(cursor, open);
        // 声明里可能夹着嵌套规则：选择器从最后一个分号/闭括号之后开始取。
        const selectorStart = Math.max(head.lastIndexOf(';'), head.lastIndexOf('}')) + 1;
        const selector = head.slice(selectorStart).trim();
        const inner = source.slice(open + 1, close);
        if (selector !== '' && !selector.startsWith('@')) {
            rules.push({
                offset: base + cursor + selectorStart,
                selectors: selector.split(',').map(part => part.trim()),
                declarations: inner
            });
        }
        rules.push(...parseStyleRules(inner, base + open + 1));
        cursor = close + 1;
    }
    return rules;
}

/**
 * 计算文本偏移所在行号（1 起）。
 *
 * @param text - 源文本。
 * @param offset - 字符偏移。
 * @returns 行号。
 */
function lineOfOffset(text: string, offset: number): number {
    let line = 1;
    for (let index = 0; index < offset && index < text.length; index++) {
        if (text[index] === '\n') {
            line++;
        }
    }
    return line;
}

/**
 * 舞台尺寸门禁：断点不得覆盖舞台盒尺寸、不得锁死舞台列宽；舞台本体必须声明等比约束。
 *
 * @param scanRoot - 扫描根。
 * @param errors - 错误分组（按文件）。
 */
async function checkStageSizes(scanRoot: string, errors: Map<string, Finding[]>): Promise<void> {
    const responsiveFile = path.join(scanRoot, STAGE_RESPONSIVE_RELATIVE);
    const stageFile = path.join(scanRoot, STAGE_RELATIVE);
    const responsive = await readOptionalFile(responsiveFile);
    if (responsive !== null) {
        const code = stripComments(responsive);
        const lines = code.split(/\r?\n/);
        const legacyColumnRe = new RegExp(
            `(?:width|flex-basis)\\s*:\\s*${LEGACY_STAGE_COLUMN_BASIS}`
        );
        for (const rule of parseStyleRules(code)) {
            const line = lineOfOffset(code, rule.offset);
            const snippet = (lines[line - 1] ?? '').trim().slice(0, 160);
            if (rule.selectors.includes('.scratch-stage')) {
                if (/(?:^|;)\s*(?:width|height)\s*:/.test(rule.declarations)) {
                    addFinding(errors, responsiveFile, {
                        line,
                        message:
                            '响应式断点不得覆盖舞台盒尺寸（宽度上限由缩放档给出，高度由 aspect-ratio 决定）',
                        snippet
                    });
                }
            }
            if (rule.selectors.includes('.scratch-stage-column')) {
                if (legacyColumnRe.test(rule.declarations)) {
                    addFinding(errors, responsiveFile, {
                        line,
                        message: '舞台列宽不得锁死（应随舞台盒自适应）',
                        snippet
                    });
                }
            }
        }
    }
    const stage = await readOptionalFile(stageFile);
    if (stage !== null) {
        const code = stripComments(stage);
        const lines = code.split(/\r?\n/);
        const stageRules = parseStyleRules(code);
        const rule = stageRules.find(item => item.selectors.includes('.scratch-stage'));
        if (rule === undefined) {
            addFinding(errors, stageFile, {
                line: 1,
                message: '缺少 .scratch-stage 规则（舞台盒必须声明等比约束）',
                snippet: '.scratch-stage'
            });
            return;
        }
        const line = lineOfOffset(code, rule.offset);
        const snippet = (lines[line - 1] ?? '').trim().slice(0, 160);
        const missing = (message: string): void => {
            addFinding(errors, stageFile, {line, message, snippet});
        };
        if (!STAGE_ASPECT_RATIO_RE.test(rule.declarations)) {
            missing('.scratch-stage 必须声明 aspect-ratio: 4 / 3（舞台恒 4:3）');
        }
        if (!STAGE_MAX_WIDTH_RE.test(rule.declarations)) {
            missing('.scratch-stage 必须声明 max-width: 100%（不溢出舞台列内容宽）');
        }
        if (!STAGE_BOX_SIZING_RE.test(rule.declarations)) {
            missing('.scratch-stage 必须显式声明盒模型（content-box / border-box）');
        }
        // 全屏规则必须重置等比与宽度上限，否则固定高度的容器不再按 inset 铺满视口。
        const fullscreenRule = stageRules.find(item =>
            item.selectors.includes('.scratch-stage--fullscreen')
        );
        if (fullscreenRule === undefined) {
            addFinding(errors, stageFile, {
                line: 1,
                message: '缺少 .scratch-stage--fullscreen 规则（全屏舞台必须重置等比约束）',
                snippet: '.scratch-stage--fullscreen'
            });
        } else {
            const fullscreenLine = lineOfOffset(code, fullscreenRule.offset);
            const fullscreenSnippet = (lines[fullscreenLine - 1] ?? '').trim().slice(0, 160);
            if (!FULLSCREEN_ASPECT_RATIO_RESET_RE.test(fullscreenRule.declarations)) {
                addFinding(errors, stageFile, {
                    line: fullscreenLine,
                    message:
                        '.scratch-stage--fullscreen 必须重置 aspect-ratio: auto（否则显式高度把宽度顶成 4:3，容器不铺满视口）',
                    snippet: fullscreenSnippet
                });
            }
            if (!FULLSCREEN_MAX_WIDTH_RESET_RE.test(fullscreenRule.declarations)) {
                addFinding(errors, stageFile, {
                    line: fullscreenLine,
                    message:
                        '.scratch-stage--fullscreen 必须重置 max-width: none（否则宽度上限拦不住铺满视口）',
                    snippet: fullscreenSnippet
                });
            }
        }
    }
}

/**
 * 主流程：扫描、比对令牌、输出汇总并设置退出码。
 */
async function main(): Promise<void> {
    const scanRoot = parseScanRoot();
    const colors = new Map<string, Finding[]>();
    const importants = new Map<string, Finding[]>();
    const cssErrors = new Map<string, Finding[]>();
    const undefinedErrors = new Map<string, Finding[]>();
    const stageErrors = new Map<string, Finding[]>();
    const deadWarnings = new Map<string, Finding[]>();
    const references = new Set<string>();
    const allFiles = await listFiles(scanRoot);
    const scannedFiles = allFiles.filter(file => TEXT_EXTENSIONS.has(path.extname(file)));
    const tokensFile = path.join(scanRoot, TOKENS_RELATIVE);

    for (const file of scannedFiles) {
        const extension = path.extname(file);
        if (extension === '.css') {
            addFinding(cssErrors, file, {
                line: 1,
                message: '禁止新增 .css；样式统一使用 SCSS',
                snippet: path.basename(file)
            });
        }
        const content = await readFile(file, 'utf8');
        scanTextFile(file, content, scanRoot, colors, importants, references);
    }

    await checkStageSizes(scanRoot, stageErrors);

    const tokenContent = await readFile(tokensFile, 'utf8');
    const definitions = new Set<string>();
    for (const match of tokenContent.matchAll(TOKEN_DEFINITION_RE)) {
        const token = match[1];
        if (token !== undefined) {
            definitions.add(token);
        }
    }
    for (const token of [...references].sort()) {
        if (!definitions.has(token)) {
            addFinding(undefinedErrors, tokensFile, {
                line: 1,
                message: `未定义 CSS 变量 ${token}`,
                snippet: token
            });
        }
    }
    for (const token of [...definitions].sort()) {
        if (!references.has(token) && !RESERVED_TOKENS.has(token)) {
            addFinding(deadWarnings, tokensFile, {
                line: 1,
                message: '死令牌（未引用）',
                snippet: token
            });
        }
    }

    const colorCount = [...colors.values()].reduce((sum, list) => sum + list.length, 0);
    const importantCount = [...importants.values()].reduce((sum, list) => sum + list.length, 0);
    const cssCount = [...cssErrors.values()].reduce((sum, list) => sum + list.length, 0);
    const undefinedCount = [...undefinedErrors.values()].reduce(
        (sum, list) => sum + list.length,
        0
    );
    const stageCount = [...stageErrors.values()].reduce((sum, list) => sum + list.length, 0);
    const errorCount = colorCount + importantCount + cssCount + undefinedCount + stageCount;
    const deadCount = [...deadWarnings.values()].reduce((sum, list) => sum + list.length, 0);

    if (errorCount === 0) {
        const names = [...deadWarnings.values()].flat().map(finding => finding.snippet);
        const suffix = names.length === 0 ? '' : `（${names.join('、')}）`;
        console.log(
            `扫描 ${scannedFiles.length} 个文件：颜色 0，未定义 0，舞台尺寸 0，` +
                `死令牌 ${deadCount} 个 WARN${suffix}`
        );
        return;
    }

    printGroups(
        mergeGroups([colors, importants, cssErrors, undefinedErrors, stageErrors]),
        'ERROR'
    );
    printGroups(deadWarnings, 'WARN');
    console.log('');
    console.log(
        `扫描 ${scannedFiles.length} 个文件：ERROR ${errorCount} 处（颜色 ${colorCount}，` +
            `!important ${importantCount}，非法 .css ${cssCount}，未定义 ${undefinedCount}，` +
            `舞台尺寸 ${stageCount}），WARN ${deadCount} 处`
    );
    process.exitCode = 1;
}

await main();

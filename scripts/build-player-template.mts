// 播放器模板内联：apps/ui/dist/player-build（播放器单入口构建产物）→
// dist/player.html 单文件模板。
// 模板结构 = 骨架 + 占位数据块 + 内联 bundle；导出装配侧替换占位符（标题、
// 数据块、favicon），协议见 apps/ui/src/engine/formats/exported-html.ts。
//
// 为什么不用主构建（多页）产物直接内联：多页构建会为 index / player 两个入口
// 抽出共享 chunk，chunk 间的 import 别名与共享 chunk 内部顶层变量同名，正则
// 拼接去 import 会破坏绑定语义。这里用 apps/ui 依赖树里的 vite 编程 API 再跑
// 一次「仅播放器」单入口构建（codeSplitting: false），得到天然单 chunk 产物。
//
// 运行：node scripts/build-player-template.mts（build:ui 链自动调用）
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

// 仓库根（本脚本在 scripts/ 下）
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// UI 包根（vite / plugin-vue 从它的依赖树解析，不新增依赖）
const uiRoot = path.join(repoRoot, 'apps', 'ui');
// 播放器单入口构建的输出目录（模板生成后删除）
const playerBuildDir = path.join(uiRoot, 'dist', 'player-build');
// 最终模板输出（覆盖即模板）
const templatePath = path.join(uiRoot, 'dist', 'player.html');
// wasm 静态文件（build:ui 第一步已同步到 public/，构建后位于 dist/）
const wasmPath = path.join(uiRoot, 'dist', 'wasm', 'tesslo_core.wasm');

// 模板占位符（与协议库同源；脚本环境无法直接 import src 下的 .ts，这里按
// 协议常量字面量核对，协议库的单测保证两边一致）
const PLACEHOLDER_DATA = '/*__TESSLO_PLAYER_DATA__*/';
const PLACEHOLDER_TITLE = '__TESSLO_PLAYER_TITLE__';
const PLACEHOLDER_ICON = '__TESSLO_PLAYER_ICON__';

// 产物 HTML 里的资源引用（Vite base './'，路径都是 ./assets/* 相对形态）
const ENTRY_SCRIPT_RE = /<script type="module"[^>]*src="(\.\/[^"]+\.js)"[^>]*><\/script>/;
const STYLESHEET_RE = /<link rel="stylesheet"[^>]*href="(\.\/[^"]+\.css)"[^>]*>/;
// modulepreload 预载链接：内联后不再需要，整行删除
const MODULEPRELOAD_RE = /<link rel="modulepreload"[^>]*>\n?/g;

/**
 * 编程式调用的最小接口（只用到 build；避免给脚本引入完整 vite 类型）。
 */
interface ViteLike {
    build(options: Record<string, unknown>): Promise<unknown>;
}

/**
 * Plugin-vue 的最小接口（默认导出的插件工厂）。
 */
interface VuePluginLike {
    default(): Record<string, unknown>;
}

/**
 * 从 apps/ui 的依赖树解析 ESM 模块（pnpm 隔离目录，根脚本无法裸 import）。
 *
 * @param specifier - 包名。
 * @returns 模块命名空间（形状由调用方收敛）。
 */
async function importFromUi(specifier: string): Promise<unknown> {
    const uiRequire = createRequire(path.join(uiRoot, 'package.json'));
    const resolved = uiRequire.resolve(specifier);
    return await import(pathToFileURL(resolved).href);
}

/**
 * JS 文本内联进 <script> 前的 `</` 转义（含 `</script>`），避免提前闭合标签； 在字符串 / 正则 / 模板字面量里 `<\/` 与 `</` 等价，不改变语义。
 *
 * @param source - 待内联 JS。
 * @returns 转义后文本。
 */
function escapeClosingTag(source: string): string {
    return source.replace(/<\//g, '<\\/');
}

/**
 * 把文件以 UTF-8 读出。
 *
 * @param filePath - 文件路径。
 * @returns 文本。
 */
function readText(filePath: string): string {
    return fs.readFileSync(filePath, 'utf8');
}

/**
 * 构建播放器单入口产物（单 chunk + 单 CSS，天然可内联）。
 */
async function buildPlayerBundle(): Promise<void> {
    const vite = (await importFromUi('vite')) as ViteLike;
    const vuePlugin = (await importFromUi('@vitejs/plugin-vue')) as VuePluginLike;
    await vite.build({
        root: uiRoot,
        // 不读 vite.config.ts：播放器构建自带单入口配置，避免多页配置干扰
        configFile: false,
        plugins: [vuePlugin.default()],
        base: './',
        resolve: {
            alias: {
                '@': path.join(uiRoot, 'src')
            }
        },
        css: {
            preprocessorOptions: {
                scss: {
                    additionalData: '@use "@/styles/mixins" as *;\n'
                }
            }
        },
        logLevel: 'warn',
        build: {
            target: 'es2022',
            outDir: playerBuildDir,
            emptyOutDir: true,
            rollupOptions: {
                input: {
                    player: path.join(uiRoot, 'player.html')
                },
                output: {
                    // 单入口全部打进一个 chunk（Rolldown 新选项；旧名
                    // inlineDynamicImports 已弃用）
                    codeSplitting: false
                }
            }
        }
    });
}

/**
 * 组装单文件模板并覆盖 dist/player.html。
 */
function writeTemplate(): void {
    const builtHtml = readText(path.join(playerBuildDir, 'player.html'));
    const entryMatch = builtHtml.match(ENTRY_SCRIPT_RE);
    const cssMatch = builtHtml.match(STYLESHEET_RE);
    if (entryMatch === null) {
        throw new Error('播放器构建产物缺少入口 script 引用');
    }
    if (cssMatch === null) {
        throw new Error('播放器构建产物缺少 stylesheet 引用');
    }
    // 入口 JS（单 chunk）：删除引用标签、替换为内联 module script。
    // replace 一律用函数 replacer：replaceValue 里的 `$`（bundle 代码里很常见）
    // 会触发 `$&` / `$\`` 等特殊替换语义，把文档其它部分吞进产物。
    const bundle = escapeClosingTag(readText(path.join(playerBuildDir, entryMatch[1] ?? '')));
    const css = readText(path.join(playerBuildDir, cssMatch[1] ?? ''));
    // wasm 以 base64 内嵌：Player.load 优先读 window.__TESSLO_WASM_B64__，零网络
    const wasmBase64 = fs.readFileSync(wasmPath).toString('base64');
    const injected =
        `<script>window.__TESSLO_WASM_B64__="${wasmBase64}";</script>\n` +
        `<script type="module">${bundle}</script>\n`;
    const template = builtHtml
        .replace(ENTRY_SCRIPT_RE, () => '')
        .replace(MODULEPRELOAD_RE, () => '')
        .replace(STYLESHEET_RE, () => `<style>${css.replace(/<\/style/gi, '<\\/style')}</style>`)
        .replace(
            // wasm 与 bundle 注入原 entry script 位置之前（</head> 前）：
            // module script 总在文档解析完后执行，顺序由数据块在前保证
            '</head>',
            () => `${injected}</head>`
        );
    // 占位符核对：协议库缺一不可
    for (const placeholder of [PLACEHOLDER_DATA, PLACEHOLDER_TITLE, PLACEHOLDER_ICON]) {
        if (!template.includes(placeholder)) {
            throw new Error(`模板缺少协议占位符：${placeholder}`);
        }
    }
    fs.writeFileSync(templatePath, template);
    const sizeMb = fs.statSync(templatePath).size / 1024 / 1024;
    console.log(
        `[player-template] ${path.relative(repoRoot, templatePath)} (${sizeMb.toFixed(1)} MB)`
    );
}

fs.rmSync(playerBuildDir, {recursive: true, force: true});
await buildPlayerBundle();
writeTemplate();
fs.rmSync(playerBuildDir, {recursive: true, force: true});
